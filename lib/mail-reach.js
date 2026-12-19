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
 *   - the name is looked up by the site (the system's resolver and two
 *     public ones, so one resolver's stale answer is not the only answer);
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
const MAX_ADDRESSES = 5;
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

function via(servers, host) {
  const resolver = new dns.promises.Resolver({ timeout: LOOKUP_MS, tries: 1 });
  resolver.setServers(servers);
  return resolver.resolve4(host);
}

let lookup = async (host) => {
  const asked = [
    dns.promises.resolve4(host),
    via(['8.8.8.8', '8.8.4.4'], host),
    via(['1.1.1.1', '1.0.0.1'], host)
  ].map((p) => capped(p, LOOKUP_MS).catch(() => []));
  const found = [];
  for (const list of await Promise.all(asked)) {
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
  _setOutbound: (fn) => { const was = outbound; outbound = fn || was; return was; },
  _reset: () => good.clear()
};
