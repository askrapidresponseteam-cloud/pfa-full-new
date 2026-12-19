'use strict';

/* The donors, for the certificate of appreciation (owner, 1 Dec 2026, of the
   panel's Certificates with Donor appreciation chosen: "improve the UI so
   that this page also lists the donors, and automatically fills the required
   details so that send can be made simpler, either 1 by 1 or by batch.
   preview letter also should be there").

   Who a donor is: someone with a paid donation on record. A donation is
   filed only once the bank confirms it (lib/submissions.js, kind PFA-DON),
   so this reads those records and nothing else: one query. The site's
   testing and anything removed or marked as spam stay out, and two
   donations from one person are one donor, by the People directory's own
   rules (lib/people-directory.js: the same mobile or email, whatever the
   names, since 19 Dec 2026), so nobody is listed or thanked twice.

   What is filled in for each donor:
     name    as the directory has it, the latest they gave
     email   the latest they gave
     for     "A generous gift of ₹5000 to the animals", or without the
             amount, "A generous gift to the animals" (the panel chooses);
             several gifts not yet thanked are thanked together, as one sum
     date    the day of the latest of those gifts, in India

   Who has been thanked: a donor certificate issued from the list keeps the
   donations it thanks (`gifts`, lib/routes/admin/certificates.js), so a
   donor with every gift on a certificate that still stands is Thanked, and
   one who gives again is To thank again, for the new gift alone. A donor
   certificate made by hand before this, with no gifts kept, counts for the
   donor with its email (or, with no email, its exact name), for every gift
   up to the day it was issued. A withdrawn certificate thanks nothing.

   The Letter studio lists the same donors for its certificate of
   appreciation on PFA's letterhead (1 Dec 2026: "this as well"), thanked
   there by a letter that names their donation and has not been withdrawn.
   The two are told apart: a certificate does not count as that letter, nor
   the letter as a certificate.

   Read only: nothing here writes anything. */

const D = require('./people-directory');
const RULES = require('../assets/field-rules.js');

const KIND = 'PFA-DON';
const GIFT_REF = /^PFA-DON-[A-Z0-9-]{4,24}$/;
const LINE_MAX = 70;
const NAME_MAX = 48;
const PLAIN = 'A generous gift to the animals';

/* ₹5000, US$25.50: no separators, as the site writes money everywhere */
function moneyOf(amount, currency) {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return '';
  const usd = String(currency || 'inr').toLowerCase() === 'usd';
  const whole = Math.round(n * 100) % 100 === 0;
  return `${usd ? 'US$' : '₹'}${n.toLocaleString('en-US', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2, useGrouping: false })}`;
}

function millis(v) {
  if (!v) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') { const t = Date.parse(v); return Number.isFinite(t) ? t : 0; }
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v.seconds === 'number') return v.seconds * 1000;
  if (typeof v._seconds === 'number') return v._seconds * 1000;
  return 0;
}
/* the calendar day in India */
function dayIst(ms) { return ms ? new Date(ms + 330 * 60000).toISOString().slice(0, 10) : ''; }
const clean = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n || 120);

/* The line for the certificate, from the gifts it thanks. */
function lineFor(gifts, withAmount) {
  const list = gifts || [];
  if (!withAmount || !list.length) return PLAIN;
  const currency = list[0].currency;
  const same = list.filter((g) => g.currency === currency);
  const money = moneyOf(same.reduce((n, g) => n + g.amount, 0), currency);
  if (!money) return PLAIN;
  const line = same.length > 1 ? `Generous gifts of ${money} to the animals` : `A generous gift of ${money} to the animals`;
  return line.length <= LINE_MAX ? line : PLAIN;
}

/* Why this name cannot go on a certificate as it is, or ''. */
function nameProblem(name) {
  if (!name) return 'No name on record';
  const error = RULES.checkField('name', name, { required: true });
  if (error) return error;
  if (RULES.normaliseField('name', name).length > NAME_MAX) return `The name is over ${NAME_MAX} letters and would not fit`;
  return '';
}

/* The donor certificates that stand, of the certificates collection, as
   thanks: [{ number, gifts, email, name, issuedAt, issuedOn, sends }]. */
function thanksOfCertificates(certificates) {
  return (certificates || []).map((c) => Object.assign({ number: c.id }, c.data || {}))
    .filter((c) => !c.revoked && (c.kind === 'donor' || /^PFA-DNR-/.test(c.number)));
}

/* `donations`: [{ id, data }] of PFA-DON records; `standing`: the thanks
   already given and still standing (thanksOfCertificates above, or the
   Letter studio's certificates of appreciation, lib/routes/admin/letters.js).
   Returns the donors, those to thank first, the latest gift first. */
function build(donations, standing) {
  const byId = new Map();
  const entries = [];
  for (const doc of donations || []) {
    const d = doc.data || {};
    if (d.kind !== KIND) continue;
    const pay = d.payment || {};
    if (!(Number(pay.amount) > 0)) continue;
    const entry = D.entryOf(doc.id, d);
    if (!entry) continue;
    byId.set(doc.id, d);
    entries.push(entry);
  }
  standing = standing || [];
  const thankedBy = new Map();
  for (const c of standing) for (const ref of Array.isArray(c.gifts) ? c.gifts : []) if (!thankedBy.has(ref)) thankedBy.set(ref, c);
  const loose = standing.filter((c) => !Array.isArray(c.gifts) || !c.gifts.length);

  const donors = [];
  for (const p of D.merge(entries)) {
    const gifts = p.records.map((r) => {
      const d = byId.get(r.id) || {};
      const pay = d.payment || {};
      const f = d.fields || {};
      const at = millis(pay.paidAt) || Number(d.receivedAtMs) || millis(d.createdAt) || r.at || 0;
      const currency = String(pay.currency || 'inr').toLowerCase() === 'usd' ? 'usd' : 'inr';
      return { reference: r.id, amount: Number(pay.amount), currency, money: moneyOf(pay.amount, currency), at, day: dayIst(at), cause: clean(f.cause, 80) };
    }).filter((g) => g.amount > 0).sort((a, b) => b.at - a.at || a.reference.localeCompare(b.reference));
    if (!gifts.length) continue;
    const emails = [p.email].concat(p.otherEmails || []).filter(Boolean).map((e) => e.toLowerCase());
    const mine = loose.filter((c) => (c.email ? emails.includes(String(c.email).toLowerCase()) : D.nameKey(c.name) && D.nameKey(c.name) === D.nameKey(p.name)));
    const certs = new Map();
    const open = [];
    for (const g of gifts) {
      const by = thankedBy.get(g.reference) || mine.find((c) => millis(c.issuedAt) >= g.at) || null;
      if (by) certs.set(by.number, by); else open.push(g);
    }
    mine.forEach((c) => certs.set(c.number, c));
    const issued = [...certs.values()].sort((a, b) => String(b.issuedAt || '').localeCompare(String(a.issuedAt || ''))).map((c) => {
      const last = Array.isArray(c.sends) && c.sends.length ? c.sends[c.sends.length - 1] : null;
      return { number: c.number, issuedOn: c.issuedOn || '', sentTo: last ? last.to || '' : '', sentAt: last ? last.at || '' : '' };
    });
    /* what a new certificate would thank: the gifts not yet thanked, in the
       latest one's currency; for someone already thanked, nothing */
    const thanks = open.filter((g) => g.currency === (open[0] || {}).currency);
    donors.push({
      key: gifts[gifts.length - 1].reference,
      name: p.name || '',
      nameProblem: nameProblem(p.name || ''),
      email: p.email || '',
      mobile: p.mobile || '',
      place: [p.district, p.state].filter(Boolean).join(', '),
      address: p.address || '', district: p.district || '', state: p.state || '',
      gifts,
      latest: gifts[0],
      status: open.length ? 'due' : 'thanked',
      thanks: thanks.map((g) => g.reference),
      date: thanks.length ? thanks[0].day : '',
      /* the sum those gifts come to, as a letter says it */
      amount: thanks.length ? moneyOf(thanks.reduce((n, g) => n + g.amount, 0), thanks[0].currency) : '',
      line: lineFor(thanks, true),
      linePlain: PLAIN,
      certificates: issued
    });
  }
  return donors.sort((a, b) => (a.status === 'due' ? 0 : 1) - (b.status === 'due' ? 0 : 1) || b.latest.at - a.latest.at || a.name.localeCompare(b.name));
}

async function read(db, certificateDocs) {
  const snap = await db.collection('submissions').where('kind', '==', KIND).get();
  const certs = certificateDocs || (await db.collection('certificates').get()).docs.map((doc) => ({ id: doc.id, data: doc.data() || {} }));
  return build((snap.docs || []).map((doc) => ({ id: doc.id, data: doc.data() || {} })), thanksOfCertificates(certs));
}
/* the same donors, against thanks of another kind (the Letter studio's) */
async function readWith(db, standing) {
  const snap = await db.collection('submissions').where('kind', '==', KIND).get();
  return build((snap.docs || []).map((doc) => ({ id: doc.id, data: doc.data() || {} })), standing);
}

/* Who it has been sent to (owner, 1 Dec 2026: "there has to be audit trail
   of to who it has been sent"): every email of every donor certificate or
   letter, one line each, the latest first: when, to whom and at which
   address, which certificate, who in the panel sent it, and whether it went
   or is waiting to be tried again. Read from what each certificate keeps of
   its own sends (never deleted, a withdrawn one included and marked), so it
   agrees with the audit log, which has a line for each as well.
   `records`: [{ number, name, sends, withdrawn }]. */
function trailOf(records) {
  const out = [];
  for (const r of records || []) {
    for (const x of Array.isArray(r.sends) ? r.sends : []) {
      if (!x || !x.to) continue;
      out.push({ at: String(x.at || ''), to: String(x.to), state: x.state === 'sent' ? 'sent' : 'queued', by: String(x.by || ''), number: r.number, name: r.name || '', withdrawn: Boolean(r.withdrawn) });
    }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at) || a.number.localeCompare(b.number));
}

/* The donations a certificate says it thanks, as the panel sent them: real
   donation numbers, each once, at most 60. null when one is not a number. */
function giftsOf(value) {
  if (value == null || value === '') return [];
  if (!Array.isArray(value) || value.length > 60) return null;
  const out = [];
  for (const v of value) {
    const ref = String(v || '').trim().toUpperCase();
    if (!GIFT_REF.test(ref)) return null;
    if (!out.includes(ref)) out.push(ref);
  }
  return out;
}

module.exports = { KIND, PLAIN, GIFT_REF, build, read, readWith, thanksOfCertificates, trailOf, lineFor, moneyOf, nameProblem, giftsOf, dayIst };
