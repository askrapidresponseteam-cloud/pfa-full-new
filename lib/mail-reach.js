'use strict';

/* Reaching GoDaddy's mail servers from Google's network: which addresses to
 * try, in which order, and what to say when none answers.
 *
 * Owner, 19 Dec 2026, with the panel saying "did not answer the site in
 * time, on either port" for the third time in a day, the password proven
 * from the Mac: "this was working till 16 dec. something else is causing
 * issue and issue keep resolving and coming back up".
 *
 * What the messages showed. Every failure was "Failed to establish
 * connection in required time", on 993 and on 143: no connection made at
 * all, not a refused login, while the same server opened from the Mac and
 * Titan's server answered the site in the same minute. So GoDaddy's side
 * was not taking the site's connections, some of the time.
 *
 * Why some of the time. imap.secureserver.net is not one machine: the name
 * stands for several addresses, and Google's servers call from a shared
 * pool of addresses that changes from run to run. The site handed the bare
 * name to Node, which picks among the addresses by itself and can wait on
 * one of them for the whole 30 seconds. One address that drops the site's
 * connection (a machine out of service, or GoDaddy's guard against repeated
 * failed logins, which two days of a stale reading password from 17 Dec had
 * been feeding from Google's addresses) fails the whole reading on one run
 * and not the next. The guard cannot be seen from here: it is the likely
 * cause, not a proven one, and the message below settles it either way.
 *
 * What is done here instead:
 *   - the name is looked up by the site, with its regional name and a
 *     public resolver beside the system's, so the one answer Google's
 *     resolver is dealt is not the only one (see `also` below);
 *   - every address is tried on its own, by number, with the server's name
 *     still checked on its certificate, each given a few seconds, not 30;
 *   - the address that last worked is tried first;
 *   - when none answers, the message names each address and how long it was
 *     waited on, and the address the site itself was calling from, which is
 *     what GoDaddy's support needs to lift a block.
 *
 * PFA_MAIL_DIRECT=off hands the bare name to the mail library as before
 * (the tests run that way, so nothing is looked up on the internet).
 */

const dns = require('dns');
const net = require('net');

const LOOKUP_MS = 3000;
const MAX_ADDRESSES = 6;
/* what one address gets to accept the connection and greet: a healthy one
   answers in well under two seconds from Mumbai */
const ATTEMPT_MS = 8000;

const good = new Map();   // host -> the address that last worked, on this instance

function direct() {
  return !/^off$/i.test(String(process.env.PFA_MAIL_DIRECT || '').trim());
}

function capped(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('no answer')), ms); })
  ]).finally(() => clearTimeout(timer));
}

/* GoDaddy's own regional names behind each server, and the addresses they
   had on 19 Dec 2026.

   That evening, with v1.726 live, the panel named what the site had been
   dealt: "imap.secureserver.net at 148.72.44.1 ... (its one address was
   tried)", silent on both ports. Asked from anywhere else, the same name
   answers imap.us-phx.vox.secureserver.net with three addresses, and
   148.72.44.1 is not among them. GoDaddy's name service was handing
   Google's Mumbai servers a regional address that does not take their
   connections, on and off: that is the "resolving and coming back".

   So the site no longer depends on which answer it is dealt: the regional
   name is looked up as well, a public resolver is asked over HTTPS, and
   the addresses below are tried when nothing else is found. The name on
   the certificate is checked on every one, so an address that has since
   moved to someone else is refused, never trusted. */
let also = {
  'imap.secureserver.net': { names: ['imap.us-phx.vox.secureserver.net'], known: ['216.69.141.86', '216.69.141.90', '68.178.176.1'] },
  'smtpout.secureserver.net': { names: ['smtpout.us-phx.vox.secureserver.net'], known: ['216.69.141.32', '216.69.141.185'] }
};

/* a public resolver, asked over HTTPS (its answer does not depend on where
   Google's own resolver thinks the site is) */
async function overHttps(host) {
  if (typeof fetch !== 'function') return [];
  const response = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(host)}&type=A`, { signal: globalThis.AbortSignal.timeout(LOOKUP_MS), headers: { accept: 'application/dns-json' } });
  if (!response.ok) return [];
  const body = await response.json();
  return (Array.isArray(body && body.Answer) ? body.Answer : []).filter((r) => r && r.type === 1).map((r) => String(r.data || '').trim());
}

let ask = async (host) => {
  const asked = [dns.promises.resolve4(host), overHttps(host)].map((p) => capped(p, LOOKUP_MS).catch(() => []));
  const found = [];
  for (const list of await Promise.all(asked)) {
    for (const a of (Array.isArray(list) ? list : [])) {
      if (net.isIPv4(a) && !found.includes(a)) found.push(a);
    }
  }
  return found;
};

/* Everything worth trying for `host`: what the name answers here, what its
   regional names answer, then the addresses known for it. */
let lookup = async (host) => {
  const extra = also[host] || { names: [], known: [] };
  const lists = await Promise.all([host].concat(extra.names || []).map((n) => Promise.resolve().then(() => ask(n)).catch(() => [])));
  const found = [];
  for (const list of lists.concat([extra.known || []])) {
    for (const a of (Array.isArray(list) ? list : [])) {
      if (net.isIPv4(a) && !found.includes(a)) found.push(a);
    }
  }
  return found;
};

/* The addresses to try for `host`, best first. Resolves to [host] itself
   when the name could not be looked up, when it already is an address, or
   when PFA_MAIL_DIRECT is off: the caller then connects by name as before. */
async function addresses(host, options) {
  const o = options || {};
  const name = String(host || '').trim();
  if (!name || net.isIP(name) || !direct()) return [name];
  let found = [];
  try { found = await lookup(name); } catch (_) { found = []; }
  found = (Array.isArray(found) ? found : []).filter((a) => net.isIPv4(a));
  const first = [o.prefer, good.get(name)].filter((a) => a && net.isIPv4(String(a)));
  const out = [];
  for (const a of first.concat(found)) if (!out.includes(a)) out.push(a);
  return out.length ? out.slice(0, MAX_ADDRESSES) : [name];
}

function remember(host, address) {
  if (host && address && net.isIPv4(String(address))) good.set(String(host), String(address));
}
function forget(host, address) {
  if (good.get(String(host)) === String(address)) good.delete(String(host));
}

/* The address the site's own calls leave from, as Google's name servers see
   it. Only asked when a mail server did not answer; '' when it cannot be
   told. Nothing is sent but one DNS question. */
let outbound = async () => {
  if (!direct()) return '';
  try {
    const resolver = new dns.promises.Resolver({ timeout: 2000, tries: 1 });
    resolver.setServers(['216.239.32.10', '216.239.34.10']);
    const rows = await capped(resolver.resolveTxt('o-o.myaddr.l.google.com'), 2500);
    const text = String((rows[0] || [])[0] || '').trim();
    return net.isIP(text) ? text : '';
  } catch (_) {
    return '';
  }
};
function outboundAddress() { return outbound(); }

/* "imap.secureserver.net at 198.51.100.7:993" or, by name, "imap.secureserver.net:993" */
function label(host, address, port, showPort) {
  const at = address && address !== host ? ` at ${address}` : '';
  return `${host}${at}${showPort ? `:${port}` : ''}`;
}

module.exports = {
  ATTEMPT_MS, MAX_ADDRESSES, direct, addresses, remember, forget, outboundAddress, label,
  _setLookup: (fn) => { const was = lookup; lookup = fn || was; return was; },
  _setAsk: (fn) => { const was = ask; ask = fn || was; return was; },
  _also: () => also,
  _setOutbound: (fn) => { const was = outbound; outbound = fn || was; return was; },
  _reset: () => good.clear()
};
