'use strict';

/* Opening PFA's mailbox over IMAP: one way, for everything that reads it
 * (lib/inbound-mail.js, the replies) or writes to it (lib/sent-copy.js, the
 * Sent folder).
 *
 * Which server. GoDaddy's own settings for this mailbox (Professional Email
 * powered by Titan, help article 32204) are imap.secureserver.net on 993 and
 * smtpout.secureserver.net on 465. Sending already tried GoDaddy's server
 * first and worked; reading tried imap.titan.email first, which refused the
 * login, and stopped there. On 8 Oct 2026 the panel showed "Mailbox could
 * not be read: Command failed" and nothing more. So now:
 *
 *   - GoDaddy's server first, Titan's second, unless PFA_IMAP_HOST names one;
 *   - a server that refuses the login is not the end: the next is tried,
 *     because a mailbox lives on one of them and the other turns it away;
 *   - what each server actually answered is kept and reported, so the panel
 *     says "imap.secureserver.net: [AUTHENTICATIONFAILED] ..." rather than
 *     "Command failed".
 *
 * Only opening is retried on another server. Anything that goes wrong once
 * the mailbox is open is that mailbox's answer, and is reported as it is.
 */

/* GoDaddy's server only. The owner's own Mac, 19 Dec 2026, with the right
   password: imap.secureserver.net opened the INBOX, imap.titan.email
   answered "[ALERT] invalid jwt". This mailbox is not on Titan's own
   servers, and asking them turned "GoDaddy did not answer in time" into a
   false "GoDaddy did not accept the login". PFA_IMAP_HOST can still name
   another. Each host on port 993 (TLS from the start), then 143
   (STARTTLS) when 993 did not answer. */
const REACH = require('./mail-reach');
const PROVIDER = require('./mail-provider');

const DEFAULT_HOSTS = ['imap.secureserver.net'];

/* Owner, 19 Dec 2026, with the webmail opening on the same password: "pw
   correct. still failing. pls fix properly". A Titan mailbox (GoDaddy's
   Professional Email is Titan) turns every other app away, the site
   included, until "Enable Titan on other apps" is switched on for that one
   mailbox in its webmail, and while two-step sign-in is on: the right
   password is then answered AUTHENTICATIONFAILED, as a wrong one is. Sending
   can still work, so the panel says this first, not "check the password". */
const OTHER_APPS = 'Run the deploy command with the mailbox check (npm run check:mailbox): it tries this password from your own computer, and the deploy stores it only if GoDaddy takes it.';

function hosts() {
  if (PROVIDER.onGoogle()) return [PROVIDER.GOOGLE.imap];
  const named = String(process.env.PFA_IMAP_HOST || '').trim();
  return named ? [named] : DEFAULT_HOSTS.slice();
}

function login() {
  const user = String(process.env.PFA_IMAP_USER || process.env.PFA_SMTP_USER || '').trim();
  if (PROVIDER.onGoogle()) return { user, pass: PROVIDER.appPassword() };
  return {
    user,
    /* a line break at the end is never part of a password: a secret stored
       from a file or `echo` carries one, and GoDaddy then answers 535 */
    pass: String(process.env.PFA_IMAP_PASS || process.env.PFA_SMTP_PASS || '').replace(/[\r\n]+$/, '')
  };
}

/* Every password worth trying for the mailbox, the reading one first. On
   19 Dec 2026 the panel said "GoDaddy did not accept the login" for two
   days while the same mailbox was sending perfectly and its webmail opened
   ("why same issue. email box is fine"): a separate reading password,
   PFA_IMAP_PASS, was still set from before and still the old one, while
   PFA_SMTP_PASS had been brought up to date. The sending password is proven
   by every email that goes out, so a refused reading password is not the
   end: the sending one is tried next. */
function passwords() {
  if (PROVIDER.onGoogle()) return [{ pass: PROVIDER.appPassword(), from: 'PFA_GMAIL_APP_PASS' }];
  const clean = (v) => String(v || '').replace(/[\r\n]+$/, '');
  const out = [];
  for (const [pass, from] of [[clean(process.env.PFA_IMAP_PASS), 'PFA_IMAP_PASS'], [clean(process.env.PFA_SMTP_PASS), 'PFA_SMTP_PASS']]) {
    if (pass && !out.some((x) => x.pass === pass)) out.push({ pass, from });
  }
  return out;
}

function configured() {
  const { user, pass } = login();
  return Boolean(user && pass);
}

/* The server's own words, short: its response code and text, or the
   library's message when the server said nothing (a timeout, a refusal). */
function said(error) {
  if (!error) return 'no answer';
  const code = error.serverResponseCode ? `[${error.serverResponseCode}] ` : '';
  const text = String(error.responseText || error.message || error.code || 'no answer').replace(/\s+/g, ' ').trim();
  return (code + text).slice(0, 160);
}

/* The whole of one opening, every address and port together: the panel's
   "Check now" runs inside a 60-second request, and the schedule inside 110. */
const BUDGET_MS = 40000;

/* Connects to the first server that takes the login. Resolves to
   { client, host, port, address, passwordFrom, ms }; the caller logs out.
   Rejects with every answer, and `authentication: true` when a server
   refused the login itself.

   Each of the server's addresses is tried on its own (lib/mail-reach.js),
   the one that last worked first: `options.prefer` is { address,
   passwordFrom } from the last good opening, kept by the caller. */
async function open(makeClient, options) {
  const o = options || {};
  const prefer = o.prefer || {};
  const { user } = login();
  /* the password that last opened the mailbox goes first, so a stale one
     beside it is not offered (and refused) on every run */
  const keys = passwords().sort((a, b) => (b.from === prefer.passwordFrom) - (a.from === prefer.passwordFrom));
  const google = PROVIDER.onGoogle();
  const ports = google ? [993] : Number(process.env.PFA_IMAP_PORT) ? [Number(process.env.PFA_IMAP_PORT)] : [993, 143];
  /* o.quick (20 Dec 2026): the server has been silent, so a scheduled try is
     one connection, to one address, on 993, and nothing more; knocking on every address and port is what its guard counts */
  if (o.quick) ports.splice(1);
  const started = Date.now();
  const budget = Number(o.budgetMs) || BUDGET_MS;
  const left = () => budget - (Date.now() - started);
  const answers = [];
  let authentication = false;
  let byNumber = false;
  const reached = new Set();
  for (const host of (o.hosts || hosts()).slice(0, o.quick ? 1 : undefined)) {
    const all = await REACH.addresses(host, { prefer: prefer.address });
    /* one address per quiet try, a different one each time, so a block on
       one of GoDaddy's servers does not hide that another has opened */
    const list = o.quick ? [all[(Number(o.quickTurn) || 0) % all.length]] : all;
    const numbered = list.some((a) => a !== host);
    if (numbered) byNumber = true;
    portLoop:
    for (const port of ports) {
      for (const address of list) {
        /* by number, an address gets a few seconds; by name the library
           picks among the addresses itself and needs the longer wait */
        const wait = numbered ? REACH.ATTEMPT_MS : 30000;
        if (left() < Math.min(wait, 4000)) break portLoop;
        for (let k = 0; k < Math.max(1, keys.length); k += 1) {
          const key = keys[k] || { pass: '', from: '' };
          const each = Math.max(2000, Math.min(wait, left()));
          const client = makeClient(Object.assign({
            host: address, port, secure: port === 993, doSTARTTLS: port === 993 ? undefined : true,
            auth: { user, pass: key.pass }, logger: false,
            connectionTimeout: each, greetingTimeout: each, socketTimeout: 60000
          }, address !== host ? { servername: host } : {}));
          const at = Date.now();
          try {
            await client.connect();
            REACH.remember(host, address);
            return { client, host, port, address: address !== host ? address : '', passwordFrom: key.from, ms: Date.now() - at };
          } catch (error) {
            const refused = Boolean(error && (error.authenticationFailed || error.serverResponseCode === 'AUTHENTICATIONFAILED' || /auth/i.test(String(error.responseText || ''))));
            if (refused) authentication = true; else { reached.add(address); REACH.forget(host, address); }
            const took = refused ? '' : ` (after ${Math.max(1, Math.round((Date.now() - at) / 1000))} s)`;
            answers.push(`${REACH.label(host, address, port, ports.length > 1)}${keys.length > 1 ? ` (${key.from})` : ''}: ${said(error)}${took}`);
            try { await client.logout(); } catch (_) { /* never opened */ }
            /* a server that refused the login refuses it on every port and
               address; one that did not answer at all will not answer the
               next password */
            if (refused && k === keys.length - 1) break portLoop;
            if (!refused) break;
          }
        }
      }
    }
  }
  const names = keys.map((x) => x.from).join(' or ') || 'PFA_SMTP_PASS';
  let lead;
  if (authentication && google) {
    lead = `Google did not accept the login for ${user || 'the mailbox'}. It needs an app password made in that mailbox's own Google account (2-Step Verification on), not the everyday password. Changing the account's password cancels its app passwords: make a new one and deploy with PFA_MOVE_TO_GOOGLE=1.`;
  } else if (authentication) {
    lead = `GoDaddy did not accept the login for ${user || 'the mailbox'}. ${OTHER_APPS} If the password itself was changed, deploy again with it (${names}).`;
  } else {
    const from = await REACH.outboundAddress();
    const count = reached.size;
    const expected = String(process.env.PFA_MAIL_EXPECTED_IP || '').trim();
    lead = `${google ? 'Google' : 'GoDaddy'}'s mail server is not answering the website's server${byNumber ? ` (${count === 1 ? 'its one address was tried' : `all ${count} of its addresses were tried, each by itself`})` : ''}. No authentication response was received; the site will retry. Check the mailbox in webmail while sync is unavailable.${from ? ` DNS egress probe observed ${from}.` : ''}`;
    if (expected) lead += ` Reserved egress: ${expected}. ${from && from !== expected ? 'Probe mismatch: verify the live VPC/NAT configuration.' : from === expected ? `Probe matches reserved IP; ask ${google ? 'Google' : 'GoDaddy'} to check IMAP reachability from this IP.` : 'Live egress not confirmed.'}`;
  }
  const error = new Error(`${lead} ${answers.join('; ')}`.slice(0, 1200));
  error.code = authentication ? 'IMAP_AUTH' : 'IMAP_UNREACHABLE';
  error.authentication = authentication;
  error.answers = answers;
  throw error;
}

module.exports = { BUDGET_MS, OTHER_APPS, DEFAULT_HOSTS, hosts, login, passwords, configured, said, open };
