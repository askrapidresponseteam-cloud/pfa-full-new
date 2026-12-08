'use strict';

/* Can this email address's domain receive mail at all? (owner, 7 Dec 2026:
   "a domain that does not exist or cannot receive mail ... only that costs
   pfa nothing").

   The internet's own directory (DNS) is asked which servers take mail for
   the domain (its MX records). Free, about a second, and no message is
   sent to anyone. The answer is one of:

     ok       the domain has mail servers, or (as the mail standard allows)
              no mail record but an address of its own, which takes mail
     none     the domain does not exist, has neither, or says outright that
              it takes no mail (a "null MX")
     unknown  the directory did not answer in time, or failed: the address
              is let through, because a slow lookup must never turn away a
              real person reporting an animal in trouble

   Only "none" refuses. Answers are kept for six hours, so one domain is
   asked once however many people use it.

   The test suite switches this off (test/_isolate-env.js);
   test/fake-contacts.test.js turns it on with a stand-in directory. */

const dns = require('dns');

const TIMEOUT_MS = 2500;
const KEEP_MS = 6 * 60 * 60 * 1000;
const MAX_KEPT = 5000;
const MESSAGE = 'This email address cannot receive mail: its domain does not exist or takes no email. Give your own working email, or PFA cannot reach you or act on this.';

const kept = new Map();
let resolver = null;

function lookup() {
  if (resolver) return resolver;
  const r = new dns.promises.Resolver({ timeout: TIMEOUT_MS, tries: 2 });
  return {
    mx: (d) => r.resolveMx(d),
    a: (d) => r.resolve4(d),
    aaaa: (d) => r.resolve6(d)
  };
}

const NOT_THERE = new Set(['ENOTFOUND', 'ENODATA', 'NXDOMAIN']);

function inTime(promise) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((resolve, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('timed out'), { code: 'ETIMEOUT' })), TIMEOUT_MS * 2); })
  ]);
}

async function hasAddress(r, domain) {
  for (const ask of [r.a, r.aaaa]) {
    try {
      const list = await inTime(ask(domain));
      if (Array.isArray(list) && list.length) return 'ok';
    } catch (error) {
      if (!NOT_THERE.has(error && error.code)) return 'unknown';
    }
  }
  return 'none';
}

/* 'ok' | 'none' | 'unknown' for one domain */
async function verdict(domain, nowMs = Date.now()) {
  const d = String(domain || '').trim().toLowerCase().replace(/\.$/, '');
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)) return 'none';
  const was = kept.get(d);
  if (was && was.until > nowMs) return was.answer;
  const r = lookup();
  let answer;
  try {
    const mx = await inTime(r.mx(d));
    const real = (mx || []).filter((m) => m && String(m.exchange || '').replace(/\.$/, ''));
    /* a single MX of "." is the domain saying it takes no mail (RFC 7505) */
    answer = real.length ? 'ok' : ((mx || []).length ? 'none' : await hasAddress(r, d));
  } catch (error) {
    const code = error && error.code;
    if (code === 'ENOTFOUND' || code === 'NXDOMAIN') answer = 'none';
    else if (code === 'ENODATA') answer = await hasAddress(r, d);
    else answer = 'unknown';
  }
  if (answer !== 'unknown') {
    if (kept.size >= MAX_KEPT) kept.delete(kept.keys().next().value);
    kept.set(d, { answer, until: nowMs + KEEP_MS });
  }
  return answer;
}

function on() {
  return process.env.PFA_EMAIL_DOMAIN_CHECK !== 'off';
}

/* null when the address may receive mail; otherwise what to tell the person */
async function check(email) {
  if (!on()) return null;
  const e = String(email || '').trim().toLowerCase();
  const at = e.lastIndexOf('@');
  if (at < 1) return null;
  return (await verdict(e.slice(at + 1))) === 'none' ? MESSAGE : null;
}

/* For tests: a stand-in directory { mx, a, aaaa }, or null for the real one. */
function _setResolver(r) { resolver = r; kept.clear(); }

module.exports = { check, verdict, MESSAGE, TIMEOUT_MS, _setResolver };
