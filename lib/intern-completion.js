'use strict';

/* The end of an internship, by a super administrator's hand (owner, 2 Dec
   2026: "Super admin to know when the intern started working and till when
   and issue internship completion certificate and letter").

   The panel shows, from the intern's own submitted timesheets, the first
   and last day they worked, the days and the hours. From there a super
   administrator can issue:

     the certificate  a PFA-INT certificate for those dates (or the dates
                      they correct them to), kept beside every other
                      certificate, live at /certificate?n=, emailed to the
                      intern. One per intern: if the intern already has one
                      (issued automatically when their tasks were all
                      signed off, lib/intern-certificate.js) that one is
                      returned and nothing new is made.
     the letter       a completion letter on PFA's letterhead, issued and
                      emailed by the Letter studio's own route, so it has
                      its reference, sits under Letters issued and can be
                      checked online like any other.

   Both are in the audit log (the route records them). */

const CERT = require('./intern-certificate');
const T = require('./intern-timesheets');
const S = require('./intern-store');

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDay = (d) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
const byOf = (who) => ({ email: (who && who.email) || '', name: (who && (who.name || who.email)) || 'PFA' });

function nameOf(intern) {
  const raw = String((intern && intern.name) || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  try { return require('../assets/field-rules.js').normaliseField('name', raw) || raw; } catch (_) { return raw; }
}

/* The dates and hours an intern's submitted timesheets show. */
async function worked(db, internId) {
  const all = (await T.listFor(db, internId)).filter((e) => (e.status === 'submitted' || e.status === 'approved') && (Number(e.minutes) || 0) > 0);
  const days = all.map((e) => e.date).sort();
  return { firstDay: days[0] || '', lastDay: days[days.length - 1] || '', days: days.length, minutes: all.reduce((s, e) => s + e.minutes, 0), approved: all.filter((e) => e.status === 'approved').reduce((s, e) => s + e.minutes, 0) };
}

function datesOf(input, w, nowMs) {
  const startDate = T.isDay(input && input.startDate) ? input.startDate : w.firstDay;
  const endDate = T.isDay(input && input.endDate) ? input.endDate : w.lastDay;
  if (!startDate || !endDate) throw S.fail('NO_DATES', 'Give the day the internship began and the day it ended; this intern has no submitted timesheet to take them from.');
  if (endDate < startDate) throw S.fail('BAD_DATES', 'The internship cannot end before it began.');
  if (endDate > T.todayOf(nowMs)) throw S.fail('BAD_DATES', 'The last day cannot be in the future.');
  return { startDate, endDate };
}

async function issueCertificate(db, internId, input, who, nowMs = Date.now(), deps = {}) {
  const intern = await S.getIntern(db, internId);
  if (!intern || intern.status === 'reserving') throw S.fail('NOT_FOUND', 'That intern is not on record.', 404);
  if (intern.certificateNumber) return { issued: false, already: true, number: intern.certificateNumber, url: CERT.certificateUrl(intern.certificateNumber) };
  const name = nameOf(intern);
  if (!name) throw S.fail('NO_NAME', 'This intern has no name on record to put on a certificate.');
  const w = await worked(db, internId);
  const { startDate, endDate } = datesOf(input, w, nowMs);
  const at = new Date(nowMs).toISOString();
  const email = String(intern.email || '').trim().toLowerCase();
  const internRef = db.collection('interns').doc(intern.internId);
  let made = null;
  for (let tries = 0; tries < 6 && !made; tries += 1) {
    const number = (deps.makeNumber || CERT.newNumber)();
    const doc = { number, kind: 'internship', name, startDate, endDate, issuedOn: T.todayOf(nowMs), email, internId: intern.internId, batchId: intern.batchId || '', auto: false, issuedAt: at, issuedBy: byOf(who), revoked: false, hours: T.hoursOf(w.minutes), days: w.days };
    made = await db.runTransaction(async (tx) => {
      const now = await tx.get(internRef);
      const had = now.exists ? (now.data() || {}).certificateNumber : '';
      if (had) return { number: had, already: true };
      if ((await tx.get(db.collection('certificates').doc(number))).exists) return null;
      tx.set(db.collection('certificates').doc(number), doc);
      tx.set(internRef, { certificateNumber: number, certificateAt: at }, { merge: true });
      return { number, doc };
    });
  }
  if (!made) throw S.fail('NO_NUMBER', 'A certificate number could not be made just now. Try again.', 503);
  if (made.already) return { issued: false, already: true, number: made.number, url: CERT.certificateUrl(made.number) };
  let mailed = { sent: false, queued: false };
  if (email) {
    mailed = await S.mailNow({ template: 'internship_certificate', to: email, dedupeKey: `${made.number}:by-hand`, mail: deps.mail, queue: deps.queue,
      payload: { name, number: made.number, startDate, endDate, issuedOn: made.doc.issuedOn, certificateUrl: CERT.certificateUrl(made.number), verifyUrl: CERT.verifyUrl(made.number), siteUrl: CERT.siteUrl(), attached: false } });
    await db.collection('certificates').doc(made.number).set({ sends: [{ at, by: byOf(who).name, to: email, state: mailed.sent ? 'sent' : 'queued', emailId: mailed.emailId || '' }] }, { merge: true });
  }
  const closed = await S.finish(db, internId, byOf(who).name, nowMs, `certificate ${made.number} issued`);
  return { issued: true, number: made.number, url: CERT.certificateUrl(made.number), name, startDate, endDate, emailed: Boolean(mailed.queued), email, closed: closed.changed };
}

/* One call of the Letter studio's own route, as this administrator. */
function ask(handler, body) {
  return new Promise((resolve, reject) => {
    const out = { status: 200, json: null };
    const response = { get statusCode() { return out.status; }, set statusCode(v) { out.status = v; }, setHeader() {}, end(raw) { try { out.json = JSON.parse(String(raw || '{}')); } catch (_) { out.json = {}; } resolve(out); } };
    Promise.resolve(handler({ method: 'POST', url: '/api/admin/letters', query: {}, body, headers: {} }, response)).catch(reject);
  });
}

async function issueLetter(db, internId, input, who, nowMs = Date.now(), deps = {}) {
  const intern = await S.getIntern(db, internId);
  if (!intern || intern.status === 'reserving') throw S.fail('NOT_FOUND', 'That intern is not on record.', 404);
  if (intern.completionLetter) return { issued: false, already: true, number: intern.completionLetter };
  const name = nameOf(intern);
  if (!name) throw S.fail('NO_NAME', 'This intern has no name on record to put on a letter.');
  const w = await worked(db, internId);
  const { startDate, endDate } = datesOf(input, w, nowMs);
  const L = require('./letters');
  const base = L.TEMPLATES.general || {};
  const hours = w.minutes ? ` Their timesheets record ${T.hoursOf(w.minutes)} of work over ${w.days} ${w.days === 1 ? 'day' : 'days'}.` : '';
  const letter = {
    kind: 'general', date: T.todayOf(nowMs), recipient: name, subject: 'COMPLETION OF INTERNSHIP', salutation: 'To whom it may concern,',
    body: `This is to certify that ${name} (Intern ID ${intern.internId}) completed a remote internship with People for Animals from ${longDay(startDate)} to ${longDay(endDate)}.${hours}\n\nDuring the internship they worked on the tasks set by People for Animals for the animals of their own town, and reported their work each week.\n\nWe thank them for their work and wish them well.`,
    closing: base.closing || 'Yours sincerely,', signed: true, sealed: true,
    person: { id: '', name, email: intern.email || '', mobile: intern.mobile || '' }, name, email: intern.email || ''
  };
  const ROUTE = deps.route || require('./routes/admin/letters');
  const handler = ROUTE.createHandler(Object.assign({}, deps.routeDeps || {}, { getDb: () => db, requireAdmin: async () => who, now: () => nowMs }));
  const issued = await ask(handler, { action: 'issue', letter });
  if (issued.status !== 200) throw S.fail('NOT_ISSUED', (issued.json && issued.json.message) || 'The letter could not be made.', issued.status >= 400 && issued.status < 500 ? issued.status : 503);
  const number = issued.json.letter.number;
  await db.collection('interns').doc(intern.internId).set({ completionLetter: number, completionLetterAt: new Date(nowMs).toISOString() }, { merge: true });
  let emailed = false; let why = '';
  if (intern.email) {
    const mailed = await ask(handler, { action: 'email', number, email: intern.email });
    emailed = mailed.status === 200;
    if (!emailed) why = (mailed.json && mailed.json.message) || 'it could not be emailed';
  }
  const closed = await S.finish(db, intern.internId, byOf(who).name, nowMs, `completion letter ${number} issued`);
  return { issued: true, number, name, startDate, endDate, emailed, why, email: intern.email || '', closed: closed.changed };
}

module.exports = { worked, issueCertificate, issueLetter, longDay, ask };
