'use strict';

/* On-site interns: people who intern in person at a PFA shelter, hospital
   or office. Owner, 2 Dec 2026: "this is online/remote internship. let it
   be named so. and then let there be a on-site internship section as well
   to manage onsite".

   They have no login: PFA keeps the register. One record each in
   `onsite_interns/{PFA-OS-XXXXXX}`:
     who they are, where they work and under whom, the dates,
     the days they came (attendance, entered by PFA), notes,
     status: active | completed | withdrawn,
     and the completion letter, which a super administrator issues. */

const crypto = require('crypto');
const I = require('./internship');
const T = require('./intern-timesheets');

const COLLECTION = 'onsite_interns';
const ID = /^PFA-OS-[A-HJ-NP-Z2-9]{6}$/;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const STATUSES = ['active', 'completed', 'withdrawn'];
const STATUS_WORDS = { active: 'Interning now', completed: 'Completed', withdrawn: 'Left early' };
const DAYS_KEPT = 400;
const DAY_MINUTES = 16 * 60;

function fail(code, message, status) { const e = new Error(message); e.code = code; e.status = status || 400; return e; }
function newId() { let out = ''; while (out.length < 6) out += ALPHABET[crypto.randomInt(0, ALPHABET.length)]; return `PFA-OS-${out}`; }
const iso = (ms) => new Date(ms).toISOString();
const nameCase = (v) => require('../assets/field-rules.js').nameCase(I.clean(v, 120));

function totals(d) {
  const days = (d.attendance || []).slice().sort((a, b) => a.date.localeCompare(b.date));
  return { days: days.length, minutes: days.reduce((s, x) => s + (Number(x.minutes) || 0), 0), firstDay: days.length ? days[0].date : '', lastDay: days.length ? days[days.length - 1].date : '' };
}
function viewOf(d) {
  const t = totals(d);
  return {
    id: d.id, name: d.name || '', email: d.email || '', mobile: d.mobile || '', place: d.place || '', supervisor: d.supervisor || '', work: d.work || '',
    institution: d.institution || '', startDate: d.startDate || '', endDate: d.endDate || '', notes: d.notes || '',
    status: STATUSES.includes(d.status) ? d.status : 'active', statusWord: STATUS_WORDS[d.status] || STATUS_WORDS.active,
    attendance: (d.attendance || []).slice().sort((a, b) => b.date.localeCompare(a.date)),
    days: t.days, minutes: t.minutes, hours: T.hoursOf(t.minutes), firstDay: t.firstDay, lastDay: t.lastDay,
    completionLetter: d.completionLetter || '', completedAt: d.completedAt || '', createdAt: d.createdAt || '', createdBy: d.createdBy || '', updatedAt: d.updatedAt || ''
  };
}

async function get(db, id) {
  const key = String(id || '').toUpperCase();
  if (!ID.test(key)) return null;
  const snap = await db.collection(COLLECTION).doc(key).get();
  return snap.exists ? Object.assign({ id: key }, snap.data() || {}) : null;
}
async function list(db) {
  const snap = await db.collection(COLLECTION).get();
  const rows = (snap.docs || []).map((x) => viewOf(Object.assign({ id: x.id }, x.data() || {})));
  rows.sort((a, b) => (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1) || b.startDate.localeCompare(a.startDate) || a.name.localeCompare(b.name));
  return {
    rows,
    places: Array.from(new Set(rows.map((r) => r.place).filter(Boolean))).sort(),
    totals: { active: rows.filter((r) => r.status === 'active').length, completed: rows.filter((r) => r.status === 'completed').length, withdrawn: rows.filter((r) => r.status === 'withdrawn').length, minutes: rows.reduce((s, r) => s + r.minutes, 0) }
  };
}

/* Add someone, or correct their details. */
async function save(db, input, by, nowMs = Date.now()) {
  const p = input || {};
  const was = p.id ? await get(db, p.id) : null;
  if (p.id && !was) throw fail('NOT_FOUND', 'That on-site intern is not on record.', 404);
  const name = nameCase(p.name);
  const place = I.clean(p.place, 120);
  const email = String(p.email || '').trim() ? I.emailOf(p.email) : '';
  const mobile = String(p.mobile || '').trim() ? I.mobileOf(p.mobile) : '';
  if (!name) throw fail('BAD_INTERN', 'Add the intern\'s name.');
  if (!place) throw fail('BAD_INTERN', 'Say where they are interning: the shelter, hospital or office.');
  if (String(p.email || '').trim() && !email) throw fail('BAD_INTERN', 'That email does not look right.');
  if (String(p.mobile || '').trim() && !mobile) throw fail('BAD_INTERN', 'The mobile number needs 10 digits.');
  if (!T.isDay(p.startDate)) throw fail('BAD_INTERN', 'Give the day they start.');
  if (p.endDate && !T.isDay(p.endDate)) throw fail('BAD_INTERN', 'The last day is not a date.');
  if (p.endDate && p.endDate < p.startDate) throw fail('BAD_INTERN', 'The last day is before the first.');
  const fields = { name, email, mobile, place, supervisor: I.clean(p.supervisor, 120), work: I.clean(p.work, 300), institution: I.clean(p.institution, 160), startDate: p.startDate, endDate: p.endDate || '', notes: I.clean(p.notes, 1200), updatedAt: iso(nowMs), updatedBy: by };
  if (was) {
    await db.collection(COLLECTION).doc(was.id).set(fields, { merge: true });
    return { created: false, intern: viewOf(Object.assign({}, was, fields)) };
  }
  for (let tries = 0; tries < 6; tries += 1) {
    const id = newId();
    const doc = Object.assign({ status: 'active', attendance: [], createdAt: iso(nowMs), createdBy: by }, fields);
    try { await db.collection(COLLECTION).doc(id).create(doc); return { created: true, intern: viewOf(Object.assign({ id }, doc)) }; } catch (error) {
      if (!/already exists|ALREADY_EXISTS|code 6/i.test(String((error && (error.message || error.code)) || ''))) throw error;
    }
  }
  throw fail('NO_NUMBER', 'A number could not be made just now. Try again.', 503);
}

/* One day they came: marked, corrected (the same day again) or taken off. */
async function mark(db, id, input, by, nowMs = Date.now()) {
  const p = input || {};
  if (!T.isDay(p.date)) throw fail('BAD_DAY', 'Choose the day.');
  if (p.date > T.todayOf(nowMs)) throw fail('BAD_DAY', 'That day has not come yet.');
  const minutes = Math.round(Number(p.minutes));
  if (!p.remove && (!Number.isFinite(minutes) || minutes <= 0 || minutes > DAY_MINUTES)) throw fail('BAD_DAY', 'Give the time they were there that day, up to 16 hours.');
  const ref = db.collection(COLLECTION).doc(String(id || '').toUpperCase());
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw fail('NOT_FOUND', 'That on-site intern is not on record.', 404);
    const d = snap.data() || {};
    if (d.startDate && p.date < d.startDate) throw fail('BAD_DAY', `That is before they started (${d.startDate}).`);
    const rest = (d.attendance || []).filter((x) => x.date !== p.date);
    const had = rest.length !== (d.attendance || []).length;
    if (p.remove && !had) return { changed: false, intern: viewOf(Object.assign({ id: ref.id }, d)) };
    const attendance = p.remove ? rest : rest.concat([{ date: p.date, minutes, note: I.clean(p.note, 200), by, at: iso(nowMs) }]);
    if (attendance.length > DAYS_KEPT) throw fail('TOO_MANY', `At most ${DAYS_KEPT} days are kept for one intern.`);
    tx.set(ref, { attendance, updatedAt: iso(nowMs), updatedBy: by }, { merge: true });
    return { changed: true, corrected: had && !p.remove, intern: viewOf(Object.assign({ id: ref.id }, d, { attendance })) };
  });
}

async function setStatus(db, id, to, by, nowMs = Date.now(), note = '') {
  if (!STATUSES.includes(to)) throw fail('BAD_STATUS', 'Choose: interning now, completed or left early.');
  const ref = db.collection(COLLECTION).doc(String(id || '').toUpperCase());
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw fail('NOT_FOUND', 'That on-site intern is not on record.', 404);
    const d = snap.data() || {};
    if ((d.status || 'active') === to) return { changed: false, intern: viewOf(Object.assign({ id: ref.id }, d)) };
    const patch = { status: to, completedAt: to === 'completed' ? iso(nowMs) : '', updatedAt: iso(nowMs), updatedBy: by, log: (d.log || []).slice(-40).concat([{ at: iso(nowMs), by, what: to, note: I.clean(note, 200) }]) };
    if (to === 'completed' && !d.endDate) patch.endDate = totals(d).lastDay || T.todayOf(nowMs);
    tx.set(ref, patch, { merge: true });
    return { changed: true, intern: viewOf(Object.assign({ id: ref.id }, d, patch)) };
  });
}

/* The completion letter, on letterhead, through the Letter studio's own
   route: numbered, signed, checkable online, and emailed if there is an
   email. One for each intern; issuing it marks them completed. */
async function issueLetter(db, id, input, who, nowMs = Date.now(), deps = {}) {
  const DONE = require('./intern-completion');
  const d = await get(db, id);
  if (!d) throw fail('NOT_FOUND', 'That on-site intern is not on record.', 404);
  if (d.completionLetter) return { issued: false, already: true, number: d.completionLetter };
  const t = totals(d);
  const startDate = T.isDay(input && input.startDate) ? input.startDate : d.startDate;
  const endDate = T.isDay(input && input.endDate) ? input.endDate : (d.endDate || t.lastDay);
  if (!startDate || !endDate) throw fail('NO_DATES', 'Give the day the internship began and the day it ended.');
  if (endDate < startDate) throw fail('NO_DATES', 'The last day is before the first.');
  const L = require('./letters');
  const base = L.TEMPLATES.general || {};
  const attended = t.days ? ` Our register records ${t.days} ${t.days === 1 ? 'day' : 'days'} of attendance, ${T.hoursOf(t.minutes)} in all.` : '';
  const letter = {
    kind: 'general', date: T.todayOf(nowMs), recipient: d.name, subject: 'COMPLETION OF ON-SITE INTERNSHIP', salutation: 'To whom it may concern,',
    body: `This is to certify that ${d.name}${d.institution ? `, of ${d.institution},` : ''} completed an on-site internship with People for Animals at ${d.place} from ${DONE.longDay(startDate)} to ${DONE.longDay(endDate)}.${attended}\n\n${d.work ? `During the internship they worked on: ${d.work.replace(/\.+$/, '')}.` : 'During the internship they worked with our team in the daily care of the animals.'}${d.supervisor ? ` They worked under ${d.supervisor}.` : ''}\n\nWe thank them for their work and wish them well.`,
    closing: base.closing || 'Yours sincerely,', signed: true, sealed: true,
    person: { id: '', name: d.name, email: d.email || '', mobile: d.mobile || '' }, name: d.name, email: d.email || ''
  };
  const ROUTE = deps.route || require('./routes/admin/letters');
  const handler = ROUTE.createHandler(Object.assign({}, deps.routeDeps || {}, { getDb: () => db, requireAdmin: async () => who, now: () => nowMs }));
  const issued = await DONE.ask(handler, { action: 'issue', letter });
  if (issued.status !== 200) throw fail('NOT_ISSUED', (issued.json && issued.json.message) || 'The letter could not be made.', issued.status >= 400 && issued.status < 500 ? issued.status : 503);
  const number = issued.json.letter.number;
  const by = (who && (who.name || who.email)) || 'PFA';
  await db.collection(COLLECTION).doc(d.id).set({ completionLetter: number, completionLetterAt: iso(nowMs), startDate, endDate }, { merge: true });
  await setStatus(db, d.id, 'completed', by, nowMs, `completion letter ${number} issued`);
  let emailed = false; let why = d.email ? '' : 'no email is on record';
  if (d.email) {
    const mailed = await DONE.ask(handler, { action: 'email', number, email: d.email });
    emailed = mailed.status === 200;
    if (!emailed) why = (mailed.json && mailed.json.message) || 'it could not be emailed';
  }
  return { issued: true, number, name: d.name, startDate, endDate, emailed, why, email: d.email || '' };
}

function csvOf(rows) {
  const cell = (v) => { let s = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const head = ['Number', 'Name', 'Email', 'Mobile', 'Place', 'Supervisor', 'Work', 'College or institution', 'First day', 'Last day', 'Status', 'Days attended', 'Hours', 'Minutes', 'Completion letter', 'Notes'];
  const lines = rows.map((r) => [r.id, r.name, r.email, r.mobile, r.place, r.supervisor, r.work, r.institution, r.startDate, r.endDate, r.statusWord, r.days, (r.minutes / 60).toFixed(2), r.minutes, r.completionLetter, r.notes].map(cell).join(','));
  return `\ufeff${[head.join(',')].concat(lines).join('\r\n')}\r\n`;
}

module.exports = { COLLECTION, ID, STATUSES, STATUS_WORDS, DAYS_KEPT, fail, get, list, save, mark, setStatus, issueLetter, csvOf, viewOf, totals };
