'use strict';

/* Intern timesheets and the examination (owner, 2 Dec 2026). The real
   libraries and the real panel route against the in-memory database: file
   limits, who may read what, a day never counted twice, totals, the
   examination's clock, an interrupted attempt, marking, and the report to
   the forms inbox. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { memoryFirestore } = require('./_memory-firestore');
const audit = require('../lib/admin-audit');
const T = require('../lib/intern-timesheets');
const EX = require('../lib/intern-exam');
const MAIL = require('../lib/intern-work-mail');
const BANK = require('../lib/intern-exam-bank');
const ROUTE = require('../lib/routes/admin/intern-work');
const SHEET = require('../lib/routes/intern-sheet');
const mailer = require('../lib/caregiver-mail');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const at = (s) => Date.parse(`${s}+05:30`);
/* Wednesday 2 Dec 2026, 3 pm in India; the week began Monday 30 Nov */
const NOW = at('2026-12-02T15:00:00');
const MON = '2026-11-30';

let db; let logged; let realRecord; let clock; let sent; let files; let savedEnv;
const fileStore = { put: async (p, bytes) => { files.set(p, bytes); return { storage: 'gcs', bucket: 't', path: p }; }, read: async (d) => files.get(d.path) || null };
const queue = { queueEmail: async (m) => { if (sent.some((x) => x.key === `${m.template}:${m.dedupeKey}`)) return { created: false, status: 'sent', emailId: `${m.template}:${m.dedupeKey}` }; sent.push({ key: `${m.template}:${m.dedupeKey}`, to: m.to, template: m.template, payload: m.payload }); return { created: true, emailId: `${m.template}:${m.dedupeKey}`, claimToken: 'c' }; }, recordEmailResult: async () => {} };
const mail = { isConfigured: () => true, deliver: async () => ({ providerId: 'p' }) };
const mailDeps = { queue, mail };

const asha = { internId: 'PFA-IN-ASHA22', name: 'Asha Rao', email: 'asha@example.com', batchId: 'B-2026-11-23', status: 'active', approvedAt: '2026-11-23T05:00:00.000Z' };
const ravi = { internId: 'PFA-IN-RAVH33', name: 'Ravi Shetty', email: 'ravi@example.com', batchId: 'B-2026-11-23', status: 'active', approvedAt: '2026-11-23T05:00:00.000Z' };
const batch = Object.assign({ batchId: 'B-2026-11-23', name: 'November 2026', startDate: '2026-11-23', status: 'open' }, require('../lib/internship').defaultPlan());

test.beforeEach(async () => {
  db = memoryFirestore(); logged = []; sent = []; files = new Map(); clock = NOW;
  savedEnv = process.env.PFA_SUBMISSIONS_INBOX; process.env.PFA_SUBMISSIONS_INBOX = 'forms@pfa.test';
  realRecord = audit.record; audit.record = async (who, row) => { logged.push(Object.assign({ by: who && (who.email || who.name) }, row)); };
  await db.collection('intern_batches').doc(batch.batchId).set(batch);
  await db.collection('interns').doc(asha.internId).set(asha);
  await db.collection('interns').doc(ravi.internId).set(ravi);
});
test.afterEach(() => { audit.record = realRecord; if (savedEnv === undefined) delete process.env.PFA_SUBMISSIONS_INBOX; else process.env.PFA_SUBMISSIONS_INBOX = savedEnv; });

const task = (over) => Object.assign({ project: 'District map', description: 'Listed the vets and shelters of the district and checked each phone number.', minutes: 90, outcome: 'Twelve entries checked', pending: 'Three numbers did not answer' }, over || {});
const save = (intern, date, tasks, more) => T.saveDay(db, intern, batch, Object.assign({ date, tasks }, more || {}), clock);
const rejects = async (p, code) => { await assert.rejects(p, (e) => { assert.equal(e.code, code, e.message); return true; }); };
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(300, 32)]);
const b64 = (b) => b.toString('base64');
function call(role, method, { query, body } = {}, extra) {
  const handler = ROUTE.createHandler(Object.assign({ getDb: () => db, now: () => clock, fileStore, queue, mail, requireAdmin: async () => ({ uid: 'u', email: `${role}@pfa.test`, name: role, role }) }, extra || {}));
  return new Promise((resolve, reject) => {
    const out = { statusCode: 200, headers: {} };
    const response = { get statusCode() { return out.statusCode; }, set statusCode(v) { out.statusCode = v; }, setHeader(k, v) { out.headers[k] = v; }, end(raw) { out.raw = raw; try { out.json = JSON.parse(String(raw || '{}')); } catch (_) { out.json = null; } resolve(out); } };
    Promise.resolve(handler({ method, url: '/x', query: query || {}, body, headers: {} }, response)).catch(reject);
  });
}

/* ---- timesheets ---------------------------------------------------------- */

test('a day: tasks with time, several a day, daily and weekly totals worked out', async () => {
  await save(asha, '2026-11-30', [task(), task({ project: 'RRT', minutes: 45, description: 'Spoke to ten people about the Rapid Response Team at the market.' })]);
  await save(asha, '2026-12-01', [task({ minutes: 120 })]);
  const w = await T.weekFor(db, asha, batch, MON, clock);
  assert.equal(w.days.length, 7, 'the week keeps each day apart');
  assert.equal(w.days[0].date, '2026-11-30'); assert.equal(w.days[0].minutes, 135); assert.equal(w.days[0].tasks.length, 2);
  assert.equal(w.days[1].minutes, 120);
  assert.equal(w.totals.minutes, 255); assert.equal(T.hoursOf(w.totals.minutes), '4 h 15 min');
  assert.equal(w.days[0].status, 'draft');
  assert.equal(w.days[3].open, false, 'a day that has not come cannot be filled in');
  await rejects(save(asha, '2026-12-05', [task()]), 'BAD_DAY');
  await rejects(save(asha, '2026-11-20', [task()]), 'BAD_DAY');
  await rejects(save(asha, '2026-11-30', [task({ minutes: 0 })]), 'BAD_TASK');
  await rejects(save(asha, '2026-11-30', [task({ description: 'short' })]), 'BAD_TASK');
  await rejects(save(asha, '2026-11-30', [task({ minutes: 900 }), task({ minutes: 900 })]), 'TOO_LONG');
  await rejects(save(asha, '2026-11-30', [task()], { links: ['http://insecure.example.com'] }), 'BAD_LINK');
});

test('submitting: a day locks, is never sent twice, and its hours are never counted twice', async () => {
  await save(asha, '2026-11-30', [task()]);
  await save(asha, '2026-12-01', [task({ minutes: 60 })]);
  const first = await T.submitDay(db, asha, '2026-11-30', clock);
  assert.equal(first.already, false); assert.equal(first.entry.status, 'submitted'); assert.ok(first.entry.submittedAt);
  const again = await T.submitDay(db, asha, '2026-11-30', clock + 1000);
  assert.equal(again.already, true, 'the second press sends nothing');
  assert.equal(again.entry.submissions, 1);
  await rejects(save(asha, '2026-11-30', [task({ minutes: 300 })]), 'LOCKED');
  const week = await T.submitWeek(db, asha, MON, clock);
  assert.deepEqual(week.sent, ['2026-12-01']); assert.deepEqual(week.already, ['2026-11-30']);
  const w = await T.weekFor(db, asha, batch, MON, clock);
  assert.equal(w.totals.minutes, 150, 'each day once: 90 and 60');
  assert.equal(w.totals.submitted, 150);
  const both = await Promise.all([T.submitDay(db, asha, '2026-12-01', clock), T.submitDay(db, asha, '2026-12-01', clock)]);
  assert.ok(both.every((r) => r.already));
  await rejects(T.submitDay(db, asha, '2026-12-02', clock), 'EMPTY');
  assert.equal(first.entry.late, false);
  clock = at('2026-12-07T09:00:00');
  await save(asha, '2026-12-02', [task()]);
  assert.equal((await T.submitDay(db, asha, '2026-12-02', clock)).entry.late, true, 'after Sunday 11:59 pm it is marked late');
});

test('files: 4 MB each and 10 a day, by type and by content, the intern\'s own only', async () => {
  const up = (intern, over) => T.saveFile(db, intern, Object.assign({ date: '2026-11-30', name: 'notes.pdf', type: 'application/pdf', data: b64(PDF) }, over || {}), clock, { fileStore });
  const ok = await up(asha);
  assert.match(ok.id, /^PFA-IN-ASHA22-ts-/);
  assert.equal(T.FILE_BYTES, 4 * 1024 * 1024); assert.equal(T.FILES_PER_DAY, 10);
  const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(T.FILE_BYTES, 32)]);
  await rejects(up(asha, { data: b64(big) }), 'TOO_LARGE');
  await rejects(up(asha, { name: 'run.exe', type: 'application/x-msdownload', data: b64(Buffer.from('MZ' + 'x'.repeat(200))) }), 'BAD_TYPE');
  await rejects(up(asha, { name: 'page.pdf', data: b64(Buffer.from('<html><script>alert(1)</script></html>')) }), 'BAD_TYPE');
  await rejects(up(asha, { name: 'macro.docm', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', data: b64(Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 0, 0])) }), 'BAD_TYPE');
  await rejects(up(asha, { name: 'page.txt', type: 'text/plain', data: b64(Buffer.from('<!doctype html><html></html>')) }), 'BAD_TYPE');
  assert.ok((await up(asha, { name: 'report.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', data: b64(Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.alloc(100)])) })).id);
  assert.ok((await up(asha, { name: 'shot.png', type: 'image/png', data: b64(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(100)])) })).id);
  for (let i = 0; i < 7; i += 1) await up(asha, { name: `more-${i}.pdf` });
  await rejects(up(asha), 'DAY_FULL');
  /* whose it is */
  assert.equal(await T.readFile(db, ok.id, ravi.internId, { fileStore }), null, 'another intern cannot open it');
  const mine = await T.readFile(db, ok.id, asha.internId, { fileStore });
  assert.equal(mine.inline, true); assert.ok(mine.bytes.equals(PDF));
  await rejects(save(ravi, '2026-11-30', [task()], { files: [ok.id] }), 'BAD_FILE');
  const saved = await save(asha, '2026-11-30', [task()], { files: [ok.id] });
  assert.equal(saved.files.length, 1);
  await rejects(save(asha, '2026-11-30', [task()], { files: Array.from({ length: 11 }, (_, i) => `x${i}`) }), 'DAY_FULL');
  const portal = read('lib/routes/intern/portal.js');
  assert.match(portal, /readBody\(request, Math\.ceil\(TS\.FILE_BYTES \* 1\.4\) \+ 4096\)/);
  assert.match(portal, /`\$\{f\.inline \? 'inline' : 'attachment'\}; filename=/, 'a document is downloaded, never opened by the page');
});

test('review: approve, ask for changes, reopen; each stamped, each in the audit log, each told to the intern', async () => {
  await save(asha, '2026-11-30', [task()]);
  await T.submitDay(db, asha, '2026-11-30', clock);
  const noComment = await call('staff', 'POST', { body: { action: 'sheet-review', internId: asha.internId, date: '2026-11-30', decision: 'changes' } });
  assert.equal(noComment.statusCode, 400); assert.equal(noComment.json.code, 'NO_COMMENT');
  const back = await call('staff', 'POST', { body: { action: 'sheet-review', internId: asha.internId, date: '2026-11-30', decision: 'changes', comment: 'Say which shelter you visited.' } });
  assert.equal(back.statusCode, 200, JSON.stringify(back.json)); assert.equal(back.json.entry.status, 'changes'); assert.equal(back.json.told, true);
  assert.equal(sent[0].template, 'intern_timesheet_note'); assert.equal(sent[0].to, 'asha@example.com');
  assert.equal(logged[0].action, 'timesheet-changes');
  /* the intern edits and sends it again */
  await save(asha, '2026-11-30', [task({ description: 'Visited the Udupi shelter and listed its needs with the manager.' })]);
  const re = await T.submitDay(db, asha, '2026-11-30', clock + 5000);
  assert.equal(re.entry.submissions, 2); assert.equal(re.entry.revisions, 2);
  const ok = await call('staff', 'POST', { body: { action: 'sheet-review', internId: asha.internId, date: '2026-11-30', decision: 'approve' } });
  assert.equal(ok.json.entry.status, 'approved');
  await rejects(save(asha, '2026-11-30', [task()]), 'LOCKED');
  const reopen = await call('staff', 'POST', { body: { action: 'sheet-review', internId: asha.internId, date: '2026-11-30', decision: 'reopen', comment: 'Wrong day entered' } });
  assert.equal(reopen.json.entry.status, 'draft');
  await save(asha, '2026-11-30', [task()]);
  assert.deepEqual(logged.map((l) => l.action), ['timesheet-changes', 'timesheet-approve', 'timesheet-reopen']);
  const draft = await call('staff', 'POST', { body: { action: 'sheet-review', internId: asha.internId, date: '2026-11-30', decision: 'approve' } });
  assert.equal(draft.statusCode, 409, 'a draft cannot be approved');
});

test('the panel: filters, the weeks missed, each intern\'s first and last day and hours, CSV and PDF', async () => {
  T.REMOTE_OWES = true;
  await save(asha, '2026-11-24', [task({ project: 'Law quiz', minutes: 60 })]);
  await T.submitDay(db, asha, '2026-11-24', at('2026-11-24T20:00:00'));
  await save(asha, '2026-11-30', [task()]);
  await T.submitDay(db, asha, '2026-11-30', clock);
  await save(ravi, '2026-11-30', [task({ project: 'Shelter work', minutes: 200 })]);
  const all = (await call('staff', 'GET', { query: { view: 'sheets', from: '2026-11-23', to: '2026-12-02' } })).json;
  assert.equal(all.rows.length, 3);
  assert.equal((await call('staff', 'GET', { query: { view: 'sheets', from: '2026-11-23', to: '2026-12-02', status: 'submitted' } })).json.rows.length, 2);
  assert.equal((await call('staff', 'GET', { query: { view: 'sheets', from: '2026-11-23', to: '2026-12-02', intern: ravi.internId } })).json.rows.length, 1);
  assert.equal((await call('staff', 'GET', { query: { view: 'sheets', from: '2026-11-23', to: '2026-12-02', project: 'shelter' } })).json.rows.length, 1);
  assert.equal((await call('staff', 'GET', { query: { view: 'sheets', from: '2026-11-30', to: '2026-12-02' } })).json.rows.length, 2);
  /* Ravi sent nothing in the week of 23 Nov, whose deadline has passed; this week is not yet due */
  assert.deepEqual(all.missing.map((m) => `${m.name}:${m.week}`), ['Ravi Shetty:2026-11-23']);
  const a = all.people.find((p) => p.internId === asha.internId);
  assert.equal(a.firstDay, '2026-11-24'); assert.equal(a.lastDay, '2026-11-30'); assert.equal(a.days, 2); assert.equal(a.submitted, 150);
  const csv = await call('staff', 'GET', { query: { view: 'sheets', from: '2026-11-23', to: '2026-12-02', format: 'csv' } });
  assert.match(csv.headers['Content-Disposition'], /pfa-intern-timesheets-2026-11-23-to-2026-12-02\.csv/);
  assert.match(String(csv.raw), /Intern ID,Name,Date/); assert.match(String(csv.raw), /Law quiz/);
  assert.match(T.csvOf([{ internId: 'X', name: '=cmd()', tasks: [{ project: '+1', description: 'a', minutes: 5 }] }]), /'=cmd\(\)/, 'a cell cannot start a formula');
  const pdf = await call('staff', 'GET', { query: { view: 'sheets', from: '2026-11-23', to: '2026-12-02', format: 'pdf' } });
  assert.equal(pdf.headers['Content-Type'], 'application/pdf'); assert.equal(Buffer.from(pdf.raw).slice(0, 4).toString(), '%PDF');
  T.REMOTE_OWES = false;
});

/* ---- the report to the forms inbox ---------------------------------------- */

test('the weekly report: once, to the configured inbox, with a link; drafts and edits never email; a resubmission is reported once more', async () => {
  await save(asha, '2026-11-30', [task()]);
  assert.deepEqual((await MAIL.tick(db, clock, mailDeps)).reports, 0);
  assert.equal(sent.length, 0, 'a draft emails nobody');
  await T.submitDay(db, asha, '2026-11-30', clock);
  await save(ravi, '2026-11-30', [task({ minutes: 30 })]);
  clock = at('2026-12-07T09:05:00');
  assert.equal((await MAIL.tick(db, clock, mailDeps)).reports, 1);
  const report = sent.find((m) => m.template === 'intern_timesheets');
  assert.equal(report.to, 'forms@pfa.test', 'the inbox the server is set to');
  assert.doesNotMatch(read('lib/intern-work-mail.js') + read('lib/intern-timesheets.js'), /@[a-z0-9.-]+\.(in|org|com)\b/i, 'no address is written in the code');
  assert.equal(report.payload.people.length, 1); assert.equal(report.payload.people[0].name, 'Asha Rao'); assert.equal(report.payload.hours, '1 h 30 min');
  assert.equal(report.payload.people[0].days[0].tasks[0].hours, '1 h 30 min');
  assert.match(report.payload.link, /\/api\/intern-sheet\?t=[A-Za-z0-9_-]{43}$/);
  const mailOut = mailer.TEMPLATES.intern_timesheets(report.payload);
  assert.match(mailOut.subject, /^PFA intern timesheets: 2026-11-30 \(1 intern, 1 day, 1 h 30 min in all\)$/);
  assert.match(mailOut.html, /Asha Rao \(PFA-IN-ASHA22\): 1 h 30 min/); assert.match(mailOut.html, /Open the full timesheets and files/);
  /* the next looks send nothing more */
  clock += 600000; assert.equal((await MAIL.tick(db, clock, mailDeps)).reports, 0);
  assert.equal(sent.filter((m) => m.template === 'intern_timesheets').length, 1);
  /* sent back, edited, sent again: reported once more, the next week */
  await T.review(db, asha.internId, '2026-11-30', { decision: 'changes', comment: 'Add the outcome' }, 'staff', clock);
  await save(asha, '2026-11-30', [task({ outcome: 'Done' })]);
  assert.equal((await MAIL.tick(db, clock + 600000, mailDeps)).reports, 0, 'an edit emails nobody');
  await T.submitDay(db, asha, '2026-11-30', clock + 700000);
  clock = at('2026-12-14T09:05:00');
  assert.equal((await MAIL.tick(db, clock, mailDeps)).reports, 1);
  assert.equal(sent.filter((m) => m.template === 'intern_timesheets').length, 2);
  const logOut = (await call('staff', 'GET', { query: { view: 'mail' } })).json;
  assert.equal(logOut.reports.length, 2, 'a week with nothing to report is not listed'); assert.equal(logOut.reports[0].state, 'sent');
  /* by hand, again */
  const again = await call('staff', 'POST', { body: { action: 'report-again', key: logOut.reports[0].key } });
  assert.equal(again.json.result.queued, true);
  assert.equal(sent.filter((m) => m.template === 'intern_timesheets').length, 3);
});

test('at each submission, if PFA chooses that; and the link opens only its own days and files, for 45 days', async () => {
  const set = await call('staff', 'POST', { body: { action: 'settings', timesheet: T.DEFAULTS.timesheet, report: { mode: 'each', dow: 1, time: '09:00' } } });
  assert.equal(set.statusCode, 200, JSON.stringify(set.json));
  assert.equal(logged[0].action, 'timesheet-settings');
  assert.equal((await call('staff', 'POST', { body: { action: 'settings', timesheet: T.DEFAULTS.timesheet, report: { mode: 'hourly' } } })).statusCode, 422);
  const f = await T.saveFile(db, asha, { date: '2026-11-30', name: 'notes.pdf', type: 'application/pdf', data: b64(PDF) }, clock, { fileStore });
  const other = await T.saveFile(db, ravi, { date: '2026-11-30', name: 'ravi.pdf', type: 'application/pdf', data: b64(PDF) }, clock, { fileStore });
  await save(asha, '2026-11-30', [task()], { files: [f.id] });
  await save(ravi, '2026-11-30', [task()], { files: [other.id] });
  await T.submitDay(db, asha, '2026-11-30', clock);
  assert.equal((await MAIL.tick(db, clock + 60000, mailDeps)).reports, 1);
  assert.equal((await MAIL.tick(db, clock + 120000, mailDeps)).reports, 0);
  const link = sent.find((m) => m.template === 'intern_timesheets').payload.link;
  const token = new URL(link).searchParams.get('t');
  const open = (query, when) => new Promise((resolve) => {
    const out = { headers: {} };
    SHEET.createHandler({ getDb: () => db, now: () => when || clock, fileStore })({ method: 'GET', url: '/x', query, headers: {} }, { set statusCode(v) { out.status = v; }, get statusCode() { return out.status; }, setHeader(k, v) { out.headers[k] = v; }, end(b) { out.body = b; resolve(out); } });
  });
  const page = await open({ t: token });
  assert.equal(page.status, 200); assert.match(String(page.body), /Asha Rao/); assert.doesNotMatch(String(page.body), /Ravi/);
  assert.equal(page.headers['X-Robots-Tag'], 'noindex, nofollow'); assert.match(page.headers['Cache-Control'], /no-store/);
  assert.equal((await open({ t: token, file: f.id })).status, 200);
  assert.equal((await open({ t: token, file: other.id })).status, 404, 'a file from a day outside the email does not open');
  assert.equal((await open({ t: `${token.slice(0, -2)}xx` })).status, 404);
  assert.equal((await open({ t: token }, clock + 46 * 86400000)).status, 404, 'the link runs out');
});

test('reminders: before the deadline to whoever has sent nothing, once; and once after it', async () => {
  /* the machinery, kept for interns who are asked for a timesheet; remote interns are not (below) */
  const owing = Object.assign({ remoteOwes: true }, mailDeps);
  await save(asha, '2026-11-30', [task()]);
  await T.submitDay(db, asha, '2026-11-30', clock);
  clock = at('2026-12-05T18:10:00');
  const r = await MAIL.tick(db, clock, owing);
  assert.equal(r.reminders.due, 1);
  const due = sent.filter((m) => m.template === 'intern_timesheet_due');
  assert.deepEqual(due.map((m) => m.to), ['ravi@example.com'], 'Asha has submitted; Ravi has not');
  assert.equal((await MAIL.tick(db, clock + 600000, owing)).reminders.due, 0, 'once');
  assert.match(mailer.TEMPLATES.intern_timesheet_due(due[0].payload).subject, /timesheet due by Sunday, 11:59 pm/);
  clock = at('2026-12-07T08:00:00');
  assert.equal((await MAIL.tick(db, clock, owing)).reminders.missed, 1);
});

/* ---- the examination ----------------------------------------------------- */

async function ready(cfg) {
  const seeded = await EX.seed(db, 'tester', clock);
  assert.equal(seeded.added, BANK.QUESTIONS.length); assert.deepEqual(seeded.refused, []);
  const all = await EX.allQuestions(db);
  await EX.setStatus(db, all.map((q) => q.qid), 'published', 'reviewer@pfa.test', clock, { verified: true });
  const saved = await EX.saveConfig(db, Object.assign({}, EX.DEFAULTS, { open: true, results: 'attempt' }, cfg || {}), 'reviewer@pfa.test', clock);
  assert.equal(saved.ok, true, saved.message);
}

test('the bank: 200 and more, in proportion, none live until a person publishes it; a legal question needs its source and the day it was checked', async () => {
  const n = (c) => BANK.QUESTIONS.filter((q) => q.category === c).length;
  assert.ok(BANK.QUESTIONS.length >= 200, String(BANK.QUESTIONS.length));
  assert.ok(n('law') >= 80 && n('situational') >= 80 && n('site') >= 40, `${n('law')} ${n('situational')} ${n('site')}`);
  assert.equal(new Set(BANK.QUESTIONS.map((q) => q.text)).size, BANK.QUESTIONS.length, 'no question twice');
  assert.ok(BANK.QUESTIONS.filter((q) => q.type === 'written').length >= 12);
  for (const q of BANK.QUESTIONS.filter((x) => x.category === 'law')) { assert.ok(q.source && q.ref && /^https:\/\//.test(q.url), q.qid); assert.equal(q.verifiedOn, '', 'the seed never claims a person checked it'); }
  for (const q of BANK.QUESTIONS.filter((x) => x.type === 'mcq')) assert.ok(q.why.length > 40 && q.choices.length === 4, q.qid);
  assert.doesNotMatch(JSON.stringify(BANK.QUESTIONS), /[–—→]/);
  /* current law and old law are told apart */
  const law = BANK.QUESTIONS.filter((x) => x.category === 'law');
  assert.ok(law.some((q) => /historical/.test(q.ref) && /IPC|CrPC|Evidence Act/.test(q.ref)));
  assert.ok(!law.some((q) => /^Section 42[89]/.test(q.ref)), 'no question rests on a repealed section as current law');

  const seeded = await EX.seed(db, 'tester', clock);
  assert.equal(seeded.added, BANK.QUESTIONS.length);
  assert.equal((await EX.seed(db, 'tester', clock)).added, 0, 'seeding again adds nothing and overwrites nothing');
  const all = await EX.allQuestions(db);
  assert.ok(all.every((q) => q.status === 'review'));
  assert.equal(EX.readiness(all, EX.DEFAULTS).ready, false);
  const open = await call('staff', 'POST', { body: Object.assign({ action: 'exam-config' }, EX.DEFAULTS, { open: true, closesOn: '2026-12-31' }) });
  assert.equal(open.statusCode, 422, 'it cannot open on unreviewed questions'); assert.equal(open.json.field, 'open');
  await rejects(EX.start(db, asha, clock), 'CLOSED');
  /* publishing a legal question without saying it was checked is refused */
  const lawId = all.find((q) => q.category === 'law').qid;
  const no = await call('staff', 'POST', { body: { action: 'question-status', qids: [lawId], to: 'published' } });
  assert.equal(no.json.done.length, 0); assert.match(no.json.refused[0].why, /last checked/);
  const yes = await call('staff', 'POST', { body: { action: 'question-status', qids: [lawId], to: 'published', verified: true } });
  assert.deepEqual(yes.json.done, [lawId]);
  const now = (await EX.adminQuestions(db)).find((q) => q.qid === lawId);
  assert.equal(now.status, 'published'); assert.equal(now.verifiedOn, '2026-12-02'); assert.equal(now.publishedBy, 'staff@pfa.test');
  /* an edit makes a new version, keeps the old one, and takes it back to review */
  const edit = await call('staff', 'POST', { body: Object.assign({ action: 'question-save', note: 'Clearer wording' }, now, { text: `${now.text} (as amended)` }) });
  assert.equal(edit.json.question.version, 2); assert.equal(edit.json.question.status, 'review');
  assert.ok(edit.json.question.history.some((h) => h.version === 1 && h.text === now.text));
  /* a machine-drafted question is in review like any other */
  const ai = await call('staff', 'POST', { body: { action: 'question-save', origin: 'ai-draft', category: 'site', type: 'mcq', topic: 'Search', text: 'Where on the site can a visitor search everything at once?', choices: ['Search', 'Shop', 'Donate', 'Careers'], answer: 0, why: 'The Search page searches laws, hospitals, events and the shop.' } });
  assert.equal(ai.json.question.status, 'review'); assert.equal(ai.json.question.origin, 'ai-draft');
  assert.deepEqual(logged.map((l) => l.action).slice(-4), ['exam-question-published', 'exam-question-published', 'exam-question-edited', 'exam-question-written']);
});

test('a paper: ten, four law, four situations and two on the website, one written, no family twice, the answer order shuffled; the browser is never sent an answer', async () => {
  await ready();
  const first = await EX.start(db, asha, clock);
  assert.equal(first.total, 10); assert.equal(first.index, 0);
  assert.deepEqual(Object.keys(first.q).sort(), ['answer', 'category', 'choices', 'max', 'min', 'picked', 'text', 'type'], 'no answer, no explanation, no id');
  const a = (await db.collection(EX.ATTEMPTS).doc(first.attemptId).get()).data();
  const count = (slot) => a.items.filter((it) => it.slot === slot).length;
  assert.equal(count('law'), 4); assert.equal(count('situational'), 4); assert.equal(count('site'), 2);
  assert.equal(a.items.filter((it) => it.type === 'written').length, 1);
  assert.notEqual(a.items[0].type, 'written');
  const fams = a.items.map((it) => it.family || it.qid); assert.equal(new Set(fams).size, 10);
  assert.ok(a.items.filter((it) => it.type === 'mcq').some((it) => it.order.join() !== '0,1,2,3'), 'choices are shuffled');
  /* a second intern, and a second attempt, draw differently */
  const b = await EX.start(db, ravi, clock);
  const pb = (await db.collection(EX.ATTEMPTS).doc(b.attemptId).get()).data();
  assert.notDeepEqual(pb.items.map((it) => it.qid), a.items.map((it) => it.qid));
  await rejects(EX.start(db, asha, clock), 'OPEN');
  await EX.submit(db, asha, { attemptId: first.attemptId }, clock + 600000);
  const again = await EX.start(db, asha, clock + 4 * 86400000);
  const a2 = (await db.collection(EX.ATTEMPTS).doc(again.attemptId).get()).data();
  assert.equal(a2.items.filter((it) => a.items.some((x) => x.qid === it.qid)).length, 0, 'none repeated from the first attempt');
  assert.ok((await EX.allQuestions(db)).filter((q) => q.exposures > 0).length >= 20, 'how often each was shown is counted');
});

test('the clock is the server\'s: a reload does not reset it, a lost connection loses nothing, and time up submits what was saved', async () => {
  await ready({ minutes: 20 });
  const q0 = await EX.start(db, asha, clock);
  assert.equal(q0.remaining, 1200);
  const id = q0.attemptId;
  const doc = async () => (await db.collection(EX.ATTEMPTS).doc(id).get()).data();
  const rightAt = async (i) => { const it = (await doc()).items[i]; return it.order.indexOf(it.correct); };
  await EX.save(db, asha, { attemptId: id, index: 0, choice: await rightAt(0) }, clock + 30000);
  /* the page is closed for five minutes and opened again */
  const back = await EX.current(db, asha, clock + 330000);
  assert.equal(back.index, 0); assert.equal(back.remaining, 870, 'the time kept running');
  assert.equal(back.q.picked, await rightAt(0), 'the saved answer is there');
  assert.equal(back.deadlineAt, q0.deadlineAt, 'the deadline never moved');
  /* one at a time: no skipping, and no going back unless PFA allows it */
  await rejects(EX.move(db, asha, { attemptId: id, to: 5 }, clock + 331000), 'NO_SKIP');
  const m = await EX.move(db, asha, { attemptId: id, to: 'next' }, clock + 340000);
  assert.equal(m.attempt.index, 1);
  await rejects(EX.move(db, asha, { attemptId: id, to: 'prev' }, clock + 341000), 'NO_BACK');
  await rejects(EX.save(db, asha, { attemptId: id, index: 0, choice: 1 }, clock + 342000), 'MOVED');
  await rejects(EX.save(db, ravi, { attemptId: id, index: 1, choice: 0 }, clock + 343000), 'NOT_FOUND');
  await EX.signal(db, asha, { attemptId: id }, clock + 344000);
  /* the deadline passes with the page closed: the worker finishes it */
  assert.equal(await EX.sweep(db, clock + 21 * 60000), 1);
  const done = await doc();
  assert.equal(done.state, 'done'); assert.equal(done.auto, true); assert.equal(done.seconds, 1200);
  assert.equal(done.result.got, 10, 'the one saved answer was marked');
  assert.equal(done.items[0].ms, 340000, 'time on each question is kept');
  assert.equal(done.signals.hidden, 1); assert.equal(done.flags.fast, false);
  const late = await EX.save(db, asha, { attemptId: id, index: 1, choice: 0 }, clock + 22 * 60000);
  assert.equal(late.state, 'done', 'nothing can be added after time');
  const s = await EX.summary(db, asha, clock + 22 * 60000);
  assert.equal(s.used, 1); assert.equal(s.canStart, false); assert.match(s.why, /try again from 2026-12-05/);
});

test('marking: choices by the server, a written answer by a person against its rubric; results, areas to improve, extra time, and what is flagged', async () => {
  await ready({ minutes: 20, fastSeconds: 150, extra: { 'PFA-IN-RAVH33': 50 }, results: 'window', closesOn: '2026-12-20', showScore: true });
  const q0 = await EX.start(db, asha, clock);
  const id = q0.attemptId;
  let t = clock;
  for (let i = 0; i < 10; i += 1) {
    const a = (await db.collection(EX.ATTEMPTS).doc(id).get()).data();
    const it = a.items[i];
    t += 60000;
    if (it.type === 'written') await EX.save(db, asha, { attemptId: id, index: i, text: 'I would first make sure it is safe, call 112 if not, then see to the animal and note the time, place and witnesses before reporting it.' }, t);
    else await EX.save(db, asha, { attemptId: id, index: i, choice: it.slot === 'site' ? (it.order.indexOf(it.correct) + 1) % 4 : it.order.indexOf(it.correct) }, t);
    if (i < 9) await EX.move(db, asha, { attemptId: id, to: 'next' }, t + 1000);
  }
  const fin = await EX.submit(db, asha, { attemptId: id }, t + 5000);
  assert.equal(fin.state, 'done');
  assert.equal(fin.line.got, 70, 'seven choices right: four law, three situations');
  assert.equal(fin.line.pending, 10); assert.equal(fin.line.result, 'pass', 'already past the pass mark whatever the written answer gets');
  assert.equal(fin.line.review, undefined, 'answers and explanations are held until the examination closes');
  const over = (await call('staff', 'GET', { query: { view: 'exam' } })).json;
  assert.equal(over.toGrade, 1); assert.equal(over.attempts[0].percent, 70);
  const full = (await call('staff', 'GET', { query: { attempt: id } })).json.attempt;
  const w = full.items.find((x) => x.type === 'written');
  assert.ok(w.rubric.length >= 2 && w.model.length > 40); assert.equal(w.marks, null);
  assert.ok(full.items.every((x) => x.seconds >= 1));
  assert.equal((await call('staff', 'POST', { body: { action: 'grade', attemptId: id, index: w.index, marks: 11 } })).statusCode, 400);
  const g = await call('staff', 'POST', { body: { action: 'grade', attemptId: id, index: w.index, marks: 7, note: 'Order right; no mention of a vet' } });
  assert.equal(g.json.attempt.percent, 77); assert.equal(g.json.attempt.pending, 0);
  const g2 = await call('staff', 'POST', { body: { action: 'grade', attemptId: id, index: w.index, marks: 8, note: 'Regraded' } });
  assert.equal(g2.json.attempt.percent, 78); assert.equal(g2.json.attempt.items[w.index].grades.length, 1, 'the earlier mark is kept');
  assert.deepEqual(logged.map((l) => l.action).slice(-2), ['exam-answer-marked', 'exam-mark-changed']);
  assert.deepEqual(full.byCategory.find((c) => c.key === 'site'), { key: 'site', category: 'PFA website', got: 0, outOf: 20, pending: 0 });
  /* after the examination closes, the intern sees the answers and why */
  const after = await EX.summary(db, asha, at('2026-12-21T10:00:00'));
  assert.equal(after.released, true);
  assert.ok(after.history[0].review.length === 10 && after.history[0].review.every((r) => r.why));
  /* extra time is in the deadline; a very fast attempt is flagged, not marked down */
  const r0 = await EX.start(db, ravi, clock);
  assert.equal(r0.minutes, 30); assert.equal(r0.remaining, 1800);
  const quick = await EX.submit(db, ravi, { attemptId: r0.attemptId }, clock + 20000);
  const rv = (await call('staff', 'GET', { query: { attempt: r0.attemptId } })).json.attempt;
  assert.equal(rv.flags.fast, true); assert.equal(quick.line.got, 0);
  const fu = await call('staff', 'POST', { body: { action: 'follow-up', attemptId: id, note: 'Asked her to talk through the donkey answer; clear and in her own words.', outcome: 'understood' } });
  assert.equal(fu.statusCode, 200);
  const src = read('lib/intern-exam.js');
  assert.doesNotMatch(src, /ai[- ]?detect|plagiar/i, 'nothing tries to guess whether a machine wrote an answer');
  assert.match(src, /neither is proof of anything and neither\s+changes a mark/);
});

/* ---- the end of an internship -------------------------------------------- */

test('a super administrator sees when the intern worked and issues the certificate; nobody else can; never two', async () => {
  await save(asha, '2026-11-24', [task({ minutes: 60 })]); await T.submitDay(db, asha, '2026-11-24', at('2026-11-24T20:00:00'));
  await save(asha, '2026-12-01', [task({ minutes: 120 })]); await T.submitDay(db, asha, '2026-12-01', clock);
  const body = { action: 'completion', what: 'certificate', internId: asha.internId };
  assert.equal((await call('staff', 'POST', { body })).statusCode, 403);
  const r = await call('super', 'POST', { body });
  assert.equal(r.statusCode, 200, JSON.stringify(r.json));
  assert.equal(r.json.issued, true); assert.match(r.json.number, /^PFA-INT-[A-HJ-NP-Z2-9]{8}$/);
  assert.equal(r.json.startDate, '2026-11-24'); assert.equal(r.json.endDate, '2026-12-01');
  const cert = (await db.collection('certificates').doc(r.json.number).get()).data();
  assert.equal(cert.kind, 'internship'); assert.equal(cert.name, 'Asha Rao'); assert.equal(cert.hours, '3 h 00 min');
  assert.ok(sent.some((m) => m.template === 'internship_certificate' && m.to === 'asha@example.com'));
  const twice = await call('super', 'POST', { body });
  assert.equal(twice.json.already, true); assert.equal(twice.json.number, r.json.number);
  assert.equal(logged.filter((l) => l.action === 'certificate-issued').length, 1);
  assert.equal((await call('super', 'POST', { body: Object.assign({}, body, { internId: ravi.internId }) })).statusCode, 400, 'no timesheet and no dates: it asks for them');
  assert.equal((await call('super', 'POST', { body: Object.assign({}, body, { internId: ravi.internId, startDate: '2026-11-23', endDate: '2026-11-20' }) })).json.code, 'BAD_DATES');
});

test('the wiring: routes, the worker, the pages', () => {
  const api = read('api/index.js');
  for (const r of ['intern/timesheet', 'intern/sheetfile', 'intern/exam', 'intern-sheet', 'admin/intern-work']) assert.ok(api.includes(`'${r}': () => require(`), r);
  assert.match(read('functions/index.js'), /require\('\.\/lib\/intern-work-mail\.js'\)\.tick\(getDb\(\)\)/);
  assert.match(read('lib/routes/admin/intern-work.js'), /requireAdmin\(request, response, MODULE\)/);
  assert.match(read('lib/routes/intern/portal.js'), /const intern = await S\.whoIs\(db, cookieOf\(request\), nowMs\);[\s\S]*if \(op === 'timesheet'\)/, 'every timesheet and examination call is behind the intern\'s own session');
});

test('the panel: the dashboard is an asset, mounted in the Internship section and built for hosting', () => {
  const fs = require('fs'); const path = require('path');
  const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
  const html = read('admin.html'); const js = read('assets/admin-intern-work.js');
  assert.match(html, /<script src="assets\/admin-intern-work\.js"><\/script>/);
  assert.match(html, /W\.slot\(\)/);
  assert.match(read('scripts/build-firebase.js'), /'assets\/admin-intern-work\.js'/);
  for (const action of ['sheet-review', 'settings', 'report-again', 'exam-config', 'bank-seed', 'question-save', 'question-status', 'grade', 'follow-up', 'completion']) assert.ok(js.includes("action: '" + action + "'") || js.includes("action = '" + action + "'"), action);
  assert.doesNotMatch(js, /AI-proof|cheat-proof/i);
  assert.doesNotMatch(js + read('assets/intern-work.js'), /[\u2013\u2014\u2192]/);
});

test('an intern who is done cannot sign in: closed with the certificate, by hand, and reopened by a super administrator only', async () => {
  const S = require('../lib/intern-store');
  const read = (rel) => require('fs').readFileSync(require('path').join(__dirname, '..', rel), 'utf8');
  const src = read('lib/intern-store.js');
  /* the two sign-ins and the session check all turn a finished intern away */
  assert.match(src, /if \(d\.status === 'completed'\) throw fail\('COMPLETED', DONE_SAY, 403\)/);
  assert.match(src, /x\.d\.status === 'completed' && fits\(x\)\)\) throw fail\('COMPLETED', DONE_SAY, 403\)/);
  assert.match(src, /intern\.status !== 'active' \|\| Number\(intern\.keyVersion\) !== Number\(s\.keyVersion\)\) return null/);
  const docs = { 'PFA-IN-ASHA22': { status: 'active', keyVersion: 3, log: [] } };
  const db = { collection: () => ({ doc: (id) => ({ id }) }), runTransaction: (fn) => fn({ get: async (ref) => ({ exists: Boolean(docs[ref.id]), data: () => docs[ref.id] }), set: (ref, patch) => { docs[ref.id] = Object.assign({}, docs[ref.id], patch); } }) };
  const a = await S.finish(db, 'PFA-IN-ASHA22', 'Super', Date.parse('2026-12-02T10:00:00Z'), 'certificate issued');
  assert.equal(a.changed, true);
  assert.equal(docs['PFA-IN-ASHA22'].status, 'completed');
  assert.equal(docs['PFA-IN-ASHA22'].keyVersion, 4, 'every open session ends');
  assert.equal((await S.finish(db, 'PFA-IN-ASHA22', 'Super')).changed, false, 'once');
  assert.equal((await S.reopen(db, 'PFA-IN-ASHA22', 'Super')).status, 'active');
  docs.X = { status: 'revoked' };
  assert.equal((await S.finish(db, 'X', 'Super')).changed, false, 'a withdrawn intern stays withdrawn');
  assert.equal((await S.reopen(db, 'X', 'Super')).changed, false);
  assert.match(read('lib/routes/admin/intern-work.js'), /action === 'access'\) \{\s+if \(who\.role !== 'super'\) return sendJson\(response, 403/);
  assert.match(read('lib/intern-completion.js'), /S\.finish\(db, internId[\s\S]*S\.finish\(db, intern\.internId/);
  assert.match(read('lib/intern-certificate.js'), /S\.finish\(db, internId, AUTOMATIC\.name/);
  const js = read('assets/admin-intern-work.js');
  assert.match(js, /data-aw="login-create"/);
  assert.match(js, /action: 'issue', name: n\('name'\)/);
});

/* Owner, 5 Dec 2026: "only on site interns need to fill timesheet not remote ones". */
test('a remote intern is not asked for a timesheet: no reminder, no missed week, no timesheet on the dashboard', async () => {
  assert.equal(T.REMOTE_OWES, false);
  const fresh = [];
  const deps = Object.assign({}, mailDeps, { queue: { queueEmail: async (m) => { fresh.push(m.template); return { created: true, emailId: 'x', claimToken: 'c' }; }, recordEmailResult: async () => {} } });
  for (const when of ['2026-12-12T18:10:00', '2026-12-14T08:00:00', '2026-12-19T18:10:00']) {
    const r = await MAIL.tick(db, at(when), deps);
    assert.deepEqual(r.reminders, { due: 0, missed: 0 }, when);
  }
  assert.equal(fresh.filter((t) => t === 'intern_timesheet_due').length, 0);
  assert.deepEqual((await T.adminList(db, {}, at('2026-12-20T08:00:00'))).missing, []);
  const page = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'assets', 'intern-work.js'), 'utf8');
  assert.doesNotMatch(page, /Open my timesheet/);
  assert.match(page, /<p class="tile__h">Examination<\/p>/);
});
