'use strict';

/* Intern timesheets (owner, 2 Dec 2026: "Create an integrated Intern
   Timesheet and Assessment module within the existing PFA internship
   portal ... use the existing intern accounts and admin permissions").

   WHAT AN INTERN KEEPS. One entry for each day they worked:
     intern_timesheets/{internId}__{YYYY-MM-DD}
   with its tasks (task or project, what was done, time spent, outcome,
   what is pending or blocked), links and files. One entry a day, keyed by
   the day, so a day can never be entered twice and its hours never counted
   twice. The week (Monday to Sunday, India time) is those seven entries
   side by side, each still its own.

   STATUS. Draft (the intern is still writing; nobody is emailed),
   Submitted (locked, with PFA), Changes requested (PFA sent it back with a
   comment; the intern edits and sends it again) and Approved. Only PFA can
   unlock a submitted or approved day (reopen). Every save and every send is
   stamped (revisions, submissions), and so is every review.

   LIMITS, checked here whatever the page did: FILES_PER_DAY files a day,
   FILE_BYTES each; photographs, PDFs and Office documents only, each
   checked against its own first bytes; a day's time is whole minutes and
   cannot pass 24 hours; a day must be inside the internship and not in the
   future.

   Settings are one document, siteSettings/internWork (the deadline, the
   reminders, how PFA is told, and the examination's own settings, which
   lib/intern-exam.js reads). */

const crypto = require('crypto');
const I = require('./internship');
const S = require('./intern-store');

const COLLECTION = 'intern_timesheets';
const SETTINGS = ['siteSettings', 'internWork'];
const FILE_BYTES = 4 * 1024 * 1024;
const FILES_PER_DAY = 10;
const FILES_PER_INTERN = 400;
const TASKS_PER_DAY = 20;
const LINKS_PER_DAY = 8;
const BACK_DAYS = 28;
const IST = 330 * 60000;
const DAY = 86400000;
const STATUSES = ['draft', 'submitted', 'changes', 'approved'];
const STATUS_WORDS = { draft: 'Draft', submitted: 'Submitted', changes: 'Changes requested', approved: 'Approved' };
const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/* file types a timesheet takes: what it is called, how it is told, and
   whether a browser may show it in place (the rest are downloaded) */
const FILE_TYPES = {
  'application/pdf': { ext: ['pdf'], inline: true },
  'image/jpeg': { ext: ['jpg', 'jpeg'], inline: true },
  'image/png': { ext: ['png'], inline: true },
  'image/webp': { ext: ['webp'], inline: true },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { ext: ['docx'], zip: true },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': { ext: ['xlsx'], zip: true },
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': { ext: ['pptx'], zip: true },
  'text/plain': { ext: ['txt'], text: true },
  'text/csv': { ext: ['csv'], text: true }
};
const FILE_WORDS = 'a photograph (JPG, PNG, WebP), a PDF, a Word, Excel or PowerPoint file (DOCX, XLSX, PPTX), or a text or CSV file';

const fail = S.fail;
const iso = (ms) => new Date(ms).toISOString();
const clean = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, n);
const line = (v, n) => clean(v, n).replace(/\s+/g, ' ');
const byOf = (who) => (typeof who === 'string' ? who : who && (who.email || who.name)) || 'PFA';
const docId = (internId, date) => `${internId}__${date}`;

/* ---- days and weeks, India time ------------------------------------------ */

const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const todayOf = (nowMs) => new Date(nowMs + IST).toISOString().slice(0, 10);
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const dowOf = (day) => new Date(`${day}T00:00:00Z`).getUTCDay();
/* the Monday of the week a day is in */
const weekOf = (day) => addDays(day, -((dowOf(day) + 6) % 7));
const weekDays = (monday) => [0, 1, 2, 3, 4, 5, 6].map((n) => addDays(monday, n));
/* the moment India's clock reads `day` `hh:mm` */
function momentOf(day, time) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(time || '')) || [0, 23, 59];
  return Date.parse(`${day}T00:00:00Z`) + (Number(m[1]) * 60 + Number(m[2])) * 60000 - IST;
}
function hoursOf(minutes) {
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}

/* ---- settings ------------------------------------------------------------ */

const DEFAULTS = {
  timesheet: { deadlineDow: 0, deadlineTime: '23:59', reminderOn: true, reminderDow: 6, reminderTime: '18:00', missingOn: true },
  report: { mode: 'weekly', dow: 1, time: '09:00' }
};
const timeOk = (v) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(v || '')); return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? `${String(Number(m[1])).padStart(2, '0')}:${m[2]}` : ''; };
const dowOk = (v) => (Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 6 ? Number(v) : -1);

async function readAll(db) {
  const snap = await db.collection(SETTINGS[0]).doc(SETTINGS[1]).get();
  return snap.exists ? snap.data() || {} : {};
}
function settingsOf(all) {
  const a = all || {};
  const t = Object.assign({}, DEFAULTS.timesheet, a.timesheet || {});
  const r = Object.assign({}, DEFAULTS.report, a.report || {});
  return { timesheet: t, report: r, setBy: a.setBy || '', setAt: a.setAt || '' };
}
async function settings(db) { return settingsOf(await readAll(db)); }

/* What the panel sent, checked: the deadline, the reminders, the report. */
function checkSettings(body) {
  const b = body || {};
  const t = b.timesheet || {}; const r = b.report || {};
  const out = { timesheet: {}, report: {} };
  out.timesheet.deadlineDow = dowOk(t.deadlineDow);
  out.timesheet.deadlineTime = timeOk(t.deadlineTime);
  out.timesheet.reminderOn = Boolean(t.reminderOn);
  out.timesheet.reminderDow = dowOk(t.reminderDow);
  out.timesheet.reminderTime = timeOk(t.reminderTime);
  out.timesheet.missingOn = Boolean(t.missingOn);
  out.report.mode = ['weekly', 'each', 'off'].includes(r.mode) ? r.mode : '';
  out.report.dow = dowOk(r.dow);
  out.report.time = timeOk(r.time);
  if (out.timesheet.deadlineDow < 0 || !out.timesheet.deadlineTime) return { ok: false, field: 'deadline', message: 'Choose the day and time each week’s timesheet is due.' };
  if (out.timesheet.reminderDow < 0 || !out.timesheet.reminderTime) return { ok: false, field: 'reminder', message: 'Choose the day and time of the reminder.' };
  if (!out.report.mode) return { ok: false, field: 'report', message: 'Choose how PFA is told: once a week, at each submission, or not by email.' };
  if (out.report.dow < 0 || !out.report.time) return { ok: false, field: 'report', message: 'Choose the day and time of the weekly report.' };
  return { ok: true, values: out };
}
async function saveSettings(db, body, who, nowMs) {
  const checked = checkSettings(body);
  if (!checked.ok) return checked;
  const before = settingsOf(await readAll(db));
  await db.collection(SETTINGS[0]).doc(SETTINGS[1]).set(Object.assign({}, checked.values, { setBy: byOf(who), setAt: iso(nowMs) }), { merge: true });
  return { ok: true, before, after: settingsOf(Object.assign({}, checked.values, { setBy: byOf(who), setAt: iso(nowMs) })) };
}
/* "Sunday, 11:59 pm" */
function clockWords(time) {
  const m = /^(\d{2}):(\d{2})$/.exec(time) || [0, '00', '00'];
  const h = Number(m[1]);
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h < 12 ? 'am' : 'pm'}`;
}
/* when the week beginning `monday` is due */
function deadlineOf(set, monday) {
  const t = (set && set.timesheet) || DEFAULTS.timesheet;
  const day = addDays(monday, (t.deadlineDow + 6) % 7);
  return momentOf(day, t.deadlineTime);
}

/* ---- the internship's own days ------------------------------------------- */

/* The first day an intern can enter: the day PFA approved them or their
   batch began, whichever is earlier, so work done in the first days is
   never shut out. */
function firstDayOf(intern, batch) {
  const approved = /^\d{4}-\d{2}-\d{2}/.test(String(intern.approvedAt || '')) ? todayOf(Date.parse(intern.approvedAt)) : '';
  const began = isDay(batch && batch.startDate) ? batch.startDate : '';
  return [approved, began].filter(Boolean).sort()[0] || '';
}
function dayAllowed(intern, batch, date, nowMs) {
  if (!isDay(date)) return 'That is not a day.';
  const today = todayOf(nowMs);
  if (date > today) return 'A day that has not come yet cannot be filled in.';
  const first = firstDayOf(intern, batch);
  if (first && date < first) return `Your internship began on ${first}; an earlier day cannot be filled in.`;
  if (date < addDays(today, -BACK_DAYS)) return `A day more than ${BACK_DAYS} days ago can no longer be filled in. Ask PFA if one was missed.`;
  return '';
}

/* ---- files --------------------------------------------------------------- */

function extOf(name) { const m = /\.([a-z0-9]{1,5})$/i.exec(String(name || '')); return m ? m[1].toLowerCase() : ''; }
/* The type a file really is, by its first bytes and its name together, or
   '' when it is not one a timesheet takes. A legacy .doc or .xls, a macro
   file (.docm), a program, a script, a web page or an archive is refused. */
function fileTypeOf(type, name, bytes) {
  const t = String(type || '').toLowerCase().split(';')[0].trim();
  const def = FILE_TYPES[t];
  const ext = extOf(name);
  if (!def || !bytes || bytes.length < 4 || !def.ext.includes(ext)) return '';
  if (def.zip) return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04 ? t : '';
  if (def.text) {
    if (bytes.includes(0)) return '';
    const head = bytes.slice(0, 512).toString('utf8').trim().toLowerCase();
    if (/^(<!doctype|<html|<script|<\?xml|<svg|%pdf|mz)/.test(head)) return '';
    return t;
  }
  return I.fileTypeOf(t, bytes);
}

async function saveFile(db, intern, { date, name, type, data }, nowMs = Date.now(), deps = {}) {
  if (!isDay(date)) throw fail('BAD_DAY', 'Say which day the file is for.');
  const bytes = Buffer.from(String(data || ''), 'base64');
  if (!bytes.length) throw fail('NO_FILE', 'Choose a file.');
  if (bytes.length > FILE_BYTES) throw fail('TOO_LARGE', `A file can be up to ${FILE_BYTES / 1048576} MB. Add a larger one as a link.`, 413);
  const t = fileTypeOf(type, name, bytes);
  if (!t) throw fail('BAD_TYPE', `Send ${FILE_WORDS}. Anything else, as a link.`, 415);
  const mine = await db.collection('intern_files').where('internId', '==', intern.internId).get();
  const sheet = (mine.docs || []).map((d) => d.data() || {}).filter((f) => f.scope === 'timesheet' && !f.droppedAt);
  if (sheet.filter((f) => f.sheetDate === date).length >= FILES_PER_DAY) throw fail('DAY_FULL', `A day takes up to ${FILES_PER_DAY} files. Remove one, or add the rest as links.`, 413);
  if (sheet.length >= FILES_PER_INTERN) throw fail('YOUR_LIMIT', 'You have sent as many files as the portal keeps for one intern’s timesheets. Add the rest as links.', 413);
  const u = await S.usage(db);
  if (u.bytes + bytes.length > I.LIMITS.bytesInAll) throw fail('FULL', 'The portal has no room for files just now. Add it as a link; PFA has been told.', 507);
  const fileId = `${intern.internId}-ts-${crypto.randomBytes(6).toString('hex')}`;
  const store = deps.fileStore || require('./file-store');
  const where = await store.put(`interns/${intern.internId}/timesheets/${fileId}`, bytes, t);
  if (where.bytes && bytes.length > I.LIMITS.firestoreFileBytes) throw fail('NO_STORAGE', 'Files over 900 KB need PFA’s file storage, which is not on yet. Add this one as a link.', 507);
  const record = Object.assign({
    fileId, internId: intern.internId, batchId: intern.batchId || '', taskKey: 'timesheet', scope: 'timesheet', sheetDate: date,
    name: line(name, 120) || `file.${FILE_TYPES[t].ext[0]}`, type: t, size: bytes.length, createdAt: iso(nowMs), unused: true
  }, where);
  await db.collection('intern_files').doc(fileId).create(record);
  const usageRef = db.collection('intern_usage').doc('all');
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(usageRef);
    const d = snap.exists ? snap.data() || {} : {};
    tx.set(usageRef, { files: (Number(d.files) || 0) + 1, bytes: (Number(d.bytes) || 0) + bytes.length, updatedAt: iso(nowMs) }, { merge: true });
  });
  return { id: fileId, name: record.name, type: t, size: bytes.length };
}

/* One timesheet file: the intern's own (internId given), or any for PFA. */
async function readFile(db, fileId, internId, deps = {}) {
  const snap = await db.collection('intern_files').doc(String(fileId || '')).get();
  if (!snap.exists) return null;
  const f = snap.data() || {};
  if (f.scope !== 'timesheet' || f.droppedAt) return null;
  if (internId && f.internId !== internId) return null;
  const bytes = await (deps.fileStore || require('./file-store')).read(f);
  return bytes ? { name: f.name, type: f.type, bytes, inline: Boolean((FILE_TYPES[f.type] || {}).inline), internId: f.internId, sheetDate: f.sheetDate } : null;
}

/* ---- an entry ------------------------------------------------------------ */

function cleanTasks(list) {
  const rows = Array.isArray(list) ? list.slice(0, TASKS_PER_DAY + 1) : [];
  if (rows.length > TASKS_PER_DAY) throw fail('TOO_MANY', `A day takes up to ${TASKS_PER_DAY} tasks. Put small ones together.`);
  const out = [];
  rows.forEach((r, i) => {
    const t = r || {};
    const project = line(t.project, 80);
    const description = clean(t.description, 1500);
    const outcome = clean(t.outcome, 800);
    const pending = clean(t.pending, 800);
    const minutes = Math.round(Number(t.minutes));
    const blank = !project && !description && !outcome && !pending && !(minutes > 0);
    if (blank) return;
    const n = i + 1;
    if (!project) throw fail('BAD_TASK', `Task ${n}: name the task or project.`);
    if (description.length < 10) throw fail('BAD_TASK', `Task ${n}: describe the work done, in a sentence or more.`);
    if (!Number.isFinite(minutes) || minutes < 5) throw fail('BAD_TASK', `Task ${n}: give the time spent, 5 minutes or more.`);
    if (minutes > 16 * 60) throw fail('BAD_TASK', `Task ${n}: one task cannot take more than 16 hours of a day.`);
    out.push({ id: /^[a-z0-9]{6,16}$/.test(String(t.id || '')) ? t.id : crypto.randomBytes(5).toString('hex'), project, description, minutes, outcome, pending });
  });
  const total = out.reduce((s, t) => s + t.minutes, 0);
  if (total > 24 * 60) throw fail('TOO_LONG', `These tasks add up to ${hoursOf(total)}. A day has 24 hours; check the time on each task.`);
  return { tasks: out, minutes: total };
}
function cleanLinks(list) {
  const rows = (Array.isArray(list) ? list : []).map((v) => String(v || '').trim()).filter(Boolean);
  if (rows.length > LINKS_PER_DAY) throw fail('TOO_MANY', `A day takes up to ${LINKS_PER_DAY} links.`);
  return rows.map((v) => {
    let u = null;
    try { u = new URL(v); } catch (_) { u = null; }
    if (!u || u.protocol !== 'https:' || v.length > 400) throw fail('BAD_LINK', `"${v.slice(0, 60)}" is not a link PFA can open. Paste the whole address, starting with https://`);
    return u.toString();
  });
}

function viewOf(d) {
  const e = d || {};
  return {
    date: e.date, status: STATUSES.includes(e.status) ? e.status : 'draft', statusWord: STATUS_WORDS[e.status] || 'Draft',
    tasks: e.tasks || [], minutes: Number(e.minutes) || 0, links: e.links || [], files: e.files || [],
    createdAt: e.createdAt || '', updatedAt: e.updatedAt || '', submittedAt: e.submittedAt || '', firstSubmittedAt: e.firstSubmittedAt || '',
    submissions: (e.submissions || []).length, revisions: (e.revisions || []).length, late: Boolean(e.late),
    review: e.review || null, comments: e.comments || [], locked: e.status === 'submitted' || e.status === 'approved'
  };
}

async function getEntry(db, internId, date) {
  const snap = await db.collection(COLLECTION).doc(docId(internId, date)).get();
  return snap.exists ? snap.data() || {} : null;
}
async function listFor(db, internId) {
  const snap = await db.collection(COLLECTION).where('internId', '==', internId).get();
  return (snap.docs || []).map((d) => d.data() || {}).sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

/* Saves a day as a draft. Nothing is sent to anyone. A submitted or
   approved day is locked: only PFA can open it again. */
async function saveDay(db, intern, batch, input, nowMs = Date.now()) {
  const date = String((input && input.date) || '');
  const no = dayAllowed(intern, batch, date, nowMs);
  if (no) throw fail('BAD_DAY', no);
  const { tasks, minutes } = cleanTasks(input.tasks);
  const links = cleanLinks(input.links);
  const wanted = Array.from(new Set((Array.isArray(input.files) ? input.files : []).map((v) => String(v || '')).filter(Boolean)));
  if (wanted.length > FILES_PER_DAY) throw fail('DAY_FULL', `A day takes up to ${FILES_PER_DAY} files.`, 413);
  const files = [];
  for (const id of wanted) {
    const snap = await db.collection('intern_files').doc(id).get();
    const f = snap.exists ? snap.data() || {} : null;
    if (!f || f.internId !== intern.internId || f.scope !== 'timesheet' || f.droppedAt || f.sheetDate !== date) throw fail('BAD_FILE', 'One of the files is not one you added to this day. Add it again.');
    files.push({ id, name: f.name, type: f.type, size: f.size });
  }
  const ref = db.collection(COLLECTION).doc(docId(intern.internId, date));
  const at = iso(nowMs);
  const saved = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const was = snap.exists ? snap.data() || {} : null;
    if (was && (was.status === 'submitted' || was.status === 'approved')) throw fail('LOCKED', `${date} is ${STATUS_WORDS[was.status].toLowerCase()} and locked. Ask PFA to reopen it if something is wrong.`, 409);
    const revisions = ((was && was.revisions) || []).concat([{ at, tasks: tasks.length, minutes }]).slice(-60);
    const doc = Object.assign({}, was || { internId: intern.internId, batchId: intern.batchId || '', name: intern.name || '', date, week: weekOf(date), createdAt: at, submissions: [], comments: [] }, {
      status: was && was.status === 'changes' ? 'changes' : 'draft', tasks, minutes, links, files, updatedAt: at, revisions
    });
    tx.set(ref, doc);
    return { doc, dropped: ((was && was.files) || []).filter((f) => !wanted.includes(f.id)).map((f) => f.id) };
  });
  for (const f of files) await db.collection('intern_files').doc(f.id).set({ unused: false }, { merge: true });
  for (const id of saved.dropped) await db.collection('intern_files').doc(id).set({ unused: true, sheetDate: '' }, { merge: true });
  return viewOf(saved.doc);
}

/* Sends one day to PFA. A day already with PFA is not sent again and its
   hours are not counted again: the answer says so (already: true). */
async function submitDay(db, intern, date, nowMs = Date.now(), set) {
  if (!isDay(date)) throw fail('BAD_DAY', 'That is not a day.');
  const ref = db.collection(COLLECTION).doc(docId(intern.internId, date));
  const at = iso(nowMs);
  const s = set || await settings(db);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const was = snap.exists ? snap.data() || {} : null;
    if (!was || !(was.tasks || []).length) throw fail('EMPTY', `${date} has no task yet. Add at least one, then send it.`);
    if (was.status === 'submitted' || was.status === 'approved') return { already: true, entry: viewOf(was) };
    const late = nowMs > deadlineOf(s, weekOf(date));
    const submissions = (was.submissions || []).concat([{ at, minutes: was.minutes, tasks: was.tasks.length, late }]).slice(-40);
    /* unreported: the worker asks for these alone, not for every timesheet (lib/intern-work-mail.js) */
    const doc = Object.assign({}, was, { status: 'submitted', submittedAt: at, firstSubmittedAt: was.firstSubmittedAt || at, late, submissions, updatedAt: at, unreported: true });
    tx.set(ref, doc);
    return { already: false, entry: viewOf(doc) };
  });
}

/* Sends every day of a week that is ready (a draft or one sent back, with
   at least one task). Days already with PFA are left exactly as they are. */
async function submitWeek(db, intern, monday, nowMs = Date.now()) {
  if (!isDay(monday) || dowOf(monday) !== 1) throw fail('BAD_WEEK', 'A week starts on a Monday.');
  const set = await settings(db);
  const out = { sent: [], already: [], empty: [] };
  for (const day of weekDays(monday)) {
    const e = await getEntry(db, intern.internId, day);
    if (!e || !(e.tasks || []).length) { if (e) out.empty.push(day); continue; }
    const r = await submitDay(db, intern, day, nowMs, set);
    (r.already ? out.already : out.sent).push(day);
  }
  if (!out.sent.length && !out.already.length) throw fail('EMPTY', 'This week has no day with a task yet.');
  return out;
}

/* ---- what an intern sees ------------------------------------------------- */

function totalsOf(entries) {
  const t = { minutes: 0, submitted: 0, approved: 0, draft: 0, days: 0 };
  for (const e of entries) {
    const m = Number(e.minutes) || 0;
    if (!m) continue;
    t.minutes += m; t.days += 1;
    if (e.status === 'approved') t.approved += m;
    else if (e.status === 'submitted') t.submitted += m;
    else t.draft += m;
  }
  return t;
}

async function weekFor(db, intern, batch, monday, nowMs = Date.now()) {
  const today = todayOf(nowMs);
  const week = isDay(monday) && dowOf(monday) === 1 ? monday : weekOf(today);
  const all = await listFor(db, intern.internId);
  const byDay = new Map(all.map((e) => [e.date, e]));
  const set = await settings(db);
  const days = weekDays(week).map((date) => {
    const e = byDay.get(date);
    const no = dayAllowed(intern, batch, date, nowMs);
    return Object.assign(e ? viewOf(e) : { date, status: 'none', statusWord: 'Not started', tasks: [], minutes: 0, links: [], files: [], comments: [], locked: false },
      { dow: DOW[dowOf(date)], open: !no, why: no });
  });
  const first = firstDayOf(intern, batch);
  const due = deadlineOf(set, week);
  return {
    week, today, days, totals: totalsOf(days), all: totalsOf(all),
    first, prev: !first || addDays(week, -1) >= first ? addDays(week, -7) : '', next: addDays(week, 7) <= today ? addDays(week, 7) : '',
    due: iso(due), dueWords: `${DOW[set.timesheet.deadlineDow]}, ${clockWords(set.timesheet.deadlineTime)}`, overdue: nowMs > due,
    limits: { fileBytes: FILE_BYTES, filesPerDay: FILES_PER_DAY, tasksPerDay: TASKS_PER_DAY, linksPerDay: LINKS_PER_DAY, types: Object.keys(FILE_TYPES), exts: [].concat(...Object.values(FILE_TYPES).map((t) => t.ext)) },
    projects: Array.from(new Set(all.reduce((l, e) => l.concat((e.tasks || []).map((t) => t.project)), []))).slice(-30)
  };
}

/* ---- what PFA does ------------------------------------------------------- */

/* approve: a submitted day is accepted. changes: a submitted day goes back
   with a comment, and the intern can edit it. reopen: a submitted or
   approved day is unlocked as a draft. comment: a note, changing nothing. */
async function review(db, internId, date, input, who, nowMs = Date.now()) {
  const decision = String((input && input.decision) || '');
  const comment = clean(input && input.comment, 1200);
  if (!['approve', 'changes', 'reopen', 'comment'].includes(decision)) throw fail('BAD_DECISION', 'Choose what to do with this day.');
  if ((decision === 'changes' || decision === 'comment') && comment.length < 3) throw fail('NO_COMMENT', decision === 'changes' ? 'Say what should change, so the intern knows.' : 'Write the comment.');
  const ref = db.collection(COLLECTION).doc(docId(internId, date));
  const at = iso(nowMs); const by = byOf(who);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw fail('NOT_FOUND', 'That day is not on record.', 404);
    const was = snap.data() || {};
    const comments = comment ? (was.comments || []).concat([{ at, by, text: comment, on: decision }]).slice(-40) : (was.comments || []);
    let status = was.status;
    if (decision === 'approve') {
      if (was.status === 'approved') return { entry: viewOf(was), changed: false, was: was.status };
      if (was.status !== 'submitted') throw fail('NOT_SUBMITTED', 'Only a submitted day can be approved.', 409);
      status = 'approved';
    } else if (decision === 'changes') {
      if (was.status !== 'submitted') throw fail('NOT_SUBMITTED', 'Changes are asked for on a submitted day. To unlock an approved one, reopen it.', 409);
      status = 'changes';
    } else if (decision === 'reopen') {
      if (was.status !== 'submitted' && was.status !== 'approved') throw fail('NOT_LOCKED', 'That day is not locked.', 409);
      status = 'draft';
    }
    const reviews = decision === 'comment' ? (was.reviews || []) : (was.reviews || []).concat([{ at, by, decision, from: was.status, to: status }]).slice(-40);
    const doc = Object.assign({}, was, { status, comments, reviews, updatedAt: at },
      decision === 'comment' ? {} : { review: { at, by, decision, comment } },
      decision === 'reopen' ? { reopenedAt: at, reopenedBy: by } : {});
    tx.set(ref, doc);
    return { entry: viewOf(doc), changed: status !== was.status, was: was.status, name: was.name || '', internId };
  });
}

/* Every entry PFA asked for. `f`: intern, from, to, project, status, and
   `missing` for the weeks an intern owed and did not send. */
async function adminList(db, f, nowMs = Date.now()) {
  const q = f || {};
  const today = todayOf(nowMs);
  const from = isDay(q.from) ? q.from : addDays(weekOf(today), -21);
  const to = isDay(q.to) ? q.to : today;
  const want = String(q.intern || '').toUpperCase();
  const project = line(q.project, 80).toLowerCase();
  const status = STATUSES.includes(q.status) ? q.status : '';
  const interns = (await S.listInterns(db)).filter((i) => i.status !== 'reserving');
  const byId = new Map(interns.map((i) => [i.internId, i]));
  const snap = want ? await db.collection(COLLECTION).where('internId', '==', want).get() : await db.collection(COLLECTION).get();
  const all = (snap.docs || []).map((d) => d.data() || {});
  const rows = all.filter((e) => e.date >= from && e.date <= to)
    .filter((e) => !status || e.status === status)
    .filter((e) => !project || (e.tasks || []).some((t) => String(t.project || '').toLowerCase().includes(project)))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(a.name).localeCompare(String(b.name)))
    .map((e) => Object.assign(viewOf(e), { internId: e.internId, name: e.name || (byId.get(e.internId) || {}).name || '', week: e.week, reviews: e.reviews || [], history: { submissions: e.submissions || [], revisions: (e.revisions || []).slice(-10) } }));
  const set = await settings(db);
  /* missing: an active intern, a week inside their internship whose
     deadline has passed, and not one day of it with PFA */
  const batches = new Map((await S.listBatches(db)).map((b) => [b.batchId, b]));
  const missing = [];
  const owes = module.exports.REMOTE_OWES;
  for (const i of interns) {
    if (!owes || i.status !== 'active' || (want && i.internId !== want)) continue;
    const first = firstDayOf(i, batches.get(i.batchId));
    if (!first) continue;
    const b = batches.get(i.batchId);
    let last = today;
    try { if (b) last = [today, todayOf(I.timeline(b, i).endMs())].sort()[0]; } catch (_) { last = today; }
    const mine = all.filter((e) => e.internId === i.internId);
    for (let w = weekOf(from > first ? from : first); w <= to && w <= last; w = addDays(w, 7)) {
      if (nowMs <= deadlineOf(set, w)) continue;
      const days = mine.filter((e) => e.week === w);
      if (days.some((e) => e.status === 'submitted' || e.status === 'approved')) continue;
      missing.push({ internId: i.internId, name: i.name || '', email: i.email || '', week: w, drafts: days.filter((e) => (e.tasks || []).length).length, due: iso(deadlineOf(set, w)) });
    }
  }
  missing.sort((a, b) => String(b.week).localeCompare(String(a.week)) || String(a.name).localeCompare(String(b.name)));
  /* each intern's working days: when they began, their last day, their hours */
  const people = interns.map((i) => {
    const mine = all.filter((e) => e.internId === i.internId && (Number(e.minutes) || 0) > 0);
    const sent = mine.filter((e) => e.status === 'submitted' || e.status === 'approved').map((e) => e.date).sort();
    const t = totalsOf(mine);
    return { internId: i.internId, name: i.name || '', email: i.email || '', status: i.status, batchId: i.batchId || '', certificateNumber: i.certificateNumber || '', completionLetter: i.completionLetter || '',
      firstDay: sent[0] || '', lastDay: sent[sent.length - 1] || '', days: sent.length, minutes: t.minutes, approved: t.approved, submitted: t.submitted, draft: t.draft };
  }).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return {
    from, to, rows: q.missing ? [] : rows, missing, people, totals: totalsOf(rows),
    waiting: all.filter((e) => e.status === 'submitted').length,
    projects: Array.from(new Set(all.reduce((l, e) => l.concat((e.tasks || []).map((t) => t.project)), []))).sort().slice(0, 200),
    settings: set
  };
}

/* ---- exports ------------------------------------------------------------- */

const csvCell = (v) => {
  let s = String(v == null ? '' : v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
function csvOf(rows) {
  const head = ['Intern ID', 'Name', 'Date', 'Week of', 'Status', 'Task or project', 'Work done', 'Minutes', 'Hours', 'Outcome', 'Pending or blocked', 'Links', 'Files', 'First submitted', 'Last submitted', 'Late', 'Reviewed by', 'Reviewed at'];
  const lines = [head.join(',')];
  for (const e of rows) {
    const base = [e.internId, e.name, e.date, e.week, e.statusWord];
    const tail = [(e.links || []).join(' '), (e.files || []).map((f) => f.name).join('; '), e.firstSubmittedAt, e.submittedAt, e.late ? 'Late' : '', (e.review || {}).by || '', (e.review || {}).at || ''];
    for (const t of (e.tasks || [])) lines.push(base.concat([t.project, t.description, t.minutes, (t.minutes / 60).toFixed(2), t.outcome, t.pending]).concat(tail).map(csvCell).join(','));
  }
  return `\ufeff${lines.join('\r\n')}\r\n`;
}
function pdfOf(rows, meta) {
  const PDFDocument = require('pdfkit');
  const m = meta || {};
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: 'PFA intern timesheets', Author: 'People for Animals' } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
    const W = doc.page.width - 96;
    doc.font('Helvetica-Bold').fontSize(16).text('People for Animals: intern timesheets', { width: W });
    doc.moveDown(0.3).font('Helvetica').fontSize(10).fillColor('#444').text(`${m.from || ''} to ${m.to || ''}${m.filter ? `, ${m.filter}` : ''}. ${rows.length} ${rows.length === 1 ? 'day' : 'days'}, ${hoursOf(rows.reduce((s, e) => s + (e.minutes || 0), 0))} in all. Made ${m.made || ''}.`, { width: W });
    doc.fillColor('#000');
    for (const e of rows) {
      doc.moveDown(0.9);
      if (doc.y > doc.page.height - 140) doc.addPage();
      doc.font('Helvetica-Bold').fontSize(11).text(`${e.name || e.internId} (${e.internId})  ${e.date}  ${e.statusWord}  ${hoursOf(e.minutes)}`, { width: W });
      for (const t of (e.tasks || [])) {
        doc.moveDown(0.25).font('Helvetica-Bold').fontSize(10).text(`${t.project}  (${hoursOf(t.minutes)})`, { width: W });
        doc.font('Helvetica').fontSize(10).text(t.description, { width: W });
        if (t.outcome) doc.text(`Outcome: ${t.outcome}`, { width: W });
        if (t.pending) doc.text(`Pending or blocked: ${t.pending}`, { width: W });
      }
      if ((e.links || []).length) doc.moveDown(0.2).fontSize(9).fillColor('#444').text(`Links: ${e.links.join('  ')}`, { width: W }).fillColor('#000');
      if ((e.files || []).length) doc.fontSize(9).fillColor('#444').text(`Files: ${e.files.map((f) => f.name).join('; ')}`, { width: W }).fillColor('#000');
      if (e.review && e.review.comment) doc.fontSize(9).fillColor('#444').text(`PFA (${e.review.by}): ${e.review.comment}`, { width: W }).fillColor('#000');
    }
    if (!rows.length) doc.moveDown(1).fontSize(11).text('No timesheet matches.', { width: W });
    doc.end();
  });
}

/* Owner, 5 Dec 2026: "only on site interns need to fill timesheet not
   remote ones". A remote intern is not asked for a timesheet: no reminder,
   no missed week, no timesheet on their dashboard. What some have already
   sent is kept and can still be read in the panel. */
const REMOTE_OWES = false;

module.exports = {
  REMOTE_OWES,
  COLLECTION, SETTINGS, FILE_BYTES, FILES_PER_DAY, TASKS_PER_DAY, LINKS_PER_DAY, BACK_DAYS, STATUSES, STATUS_WORDS, FILE_TYPES, FILE_WORDS, DOW, DEFAULTS,
  isDay, todayOf, addDays, dowOf, weekOf, weekDays, momentOf, hoursOf, clockWords, deadlineOf, firstDayOf, dayAllowed,
  readAll, settings, settingsOf, checkSettings, saveSettings,
  fileTypeOf, saveFile, readFile, cleanTasks, cleanLinks, viewOf, getEntry, listFor, saveDay, submitDay, submitWeek, totalsOf, weekFor,
  review, adminList, csvOf, pdfOf, docId
};
