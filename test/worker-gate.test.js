'use strict';

/* The ten-minute worker reads what it needs, not everything (owner, 2 Dec
   2026: "optimise consumption or reduce bill without compromising UX even
   1 bit"). The gate, the narrower payment question, the intern tick and
   the scheduled jobs' processor share. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { memoryFirestore } = require('./_memory-firestore');
const GATE = require('../lib/worker-gate');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const T0 = Date.parse('2026-12-02T10:00:00Z');
const MIN = 60000;

async function seed(db) {
  await db.collection('submissions').doc('A').set({ kind: 'PFA-MEM', receivedAtMs: T0 - 5 * MIN, updatedAt: new Date(T0 - 5 * MIN).toISOString() });
}

test('a gated job runs the first time, then waits until a submission is new or changed, or its hour is up', async () => {
  const db = memoryFirestore();
  await seed(db);
  let g = await GATE.open(db, T0);
  assert.equal(await g.due('numbering', GATE.HOUR, { onSubmissions: true }), true, 'never run before');
  await g.submissionsChanged();
  g.done('numbering', false);
  assert.equal(await g.save(), true);

  g = await GATE.open(db, T0 + 10 * MIN);
  assert.equal(await g.due('numbering', GATE.HOUR, { onSubmissions: true }), false, 'nothing changed');
  assert.equal(await g.save(), false, 'and an idle run writes nothing');

  await db.collection('submissions').doc('B').set({ kind: 'PFA-CG', receivedAtMs: T0 + 15 * MIN, updatedAt: new Date(T0 + 15 * MIN).toISOString() });
  g = await GATE.open(db, T0 + 20 * MIN);
  assert.equal(await g.due('numbering', GATE.HOUR, { onSubmissions: true }), true, 'a new submission');
  assert.equal(await g.due('internship', GATE.HOUR, { onSubmissions: true }), true, 'every gated job sees the same change');
  g.done('numbering', false); g.done('internship', false);
  await g.save();

  await db.collection('submissions').doc('A').set({ updatedAt: new Date(T0 + 25 * MIN).toISOString() }, { merge: true });
  g = await GATE.open(db, T0 + 30 * MIN);
  assert.equal(await g.due('numbering', GATE.HOUR, { onSubmissions: true }), true, 'an edited submission');
  g.done('numbering', false);
  await g.save();

  g = await GATE.open(db, T0 + 40 * MIN);
  assert.equal(await g.due('numbering', GATE.HOUR, { onSubmissions: true }), false);
  g = await GATE.open(db, T0 + 91 * MIN);
  assert.equal(await g.due('numbering', GATE.HOUR, { onSubmissions: true }), true, 'never longer than its hour');
});

test('work left over runs again on the next run, and a job not watching submissions keeps to its clock', async () => {
  const db = memoryFirestore();
  await seed(db);
  let g = await GATE.open(db, T0);
  g.done('numbering', true); g.done('files', false);
  await g.save();
  g = await GATE.open(db, T0 + 10 * MIN);
  assert.equal(await g.due('numbering', GATE.HOUR, { onSubmissions: true }), true, 'some were left over');
  await db.collection('submissions').doc('C').set({ receivedAtMs: T0 + 5 * MIN, updatedAt: 'x' });
  assert.equal(await g.due('files', 6 * GATE.HOUR), false);
});

test('if the gate cannot tell, the job runs: a wasted run costs reads, a skipped one costs someone a wait', async () => {
  const real = memoryFirestore();
  await real.collection('counters').doc('workerGates').set({ jobs: { numbering: { at: T0, more: false } }, marks: {} });
  const db = { collection: (name) => (name === 'submissions' ? { orderBy: () => { throw new Error('no index'); } } : real.collection(name)) };
  const g = await GATE.open(db, T0 + 10 * MIN);
  assert.equal(await g.due('numbering', GATE.HOUR, { onSubmissions: true }), true);
});

test('the worker: numbering and the internship sweep are behind the gate; sending email and checking payments are not', () => {
  const src = read('lib/routes/caregiver/email-worker.js');
  assert.match(src, /if \(await gate\.due\('numbering', GATE\.HOUR, \{ onSubmissions: true \}\)\) \{\s+const done = await require\('\.\.\/admin\/case'\)\.numberWaitingMembers/);
  assert.match(src, /gate\.done\('numbering', done\.numbered\.length \+ done\.failed\.length \+ kept\.numbered\.length \+ kept\.failed\.length > 0\);/);
  assert.match(src, /const go = await gate\.due\('internship', GATE\.HOUR, \{ onSubmissions: true \}\);/);
  assert.match(src, /await gate\.save\(\);/);
  /* what people wait on runs every time, as before */
  assert.doesNotMatch(src, /gate\.due\('(mail|payments|emails)'/);
  assert.match(src, /const ran = await require\('\.\.\/\.\.\/payment-reconcile'\)\.run\(\);/);
  assert.match(src, /const due = await store\.dueEmails\(25\);/);
});

test('payments: only the open ones are read, with the old question kept for when the index is not there', async () => {
  const src = read('lib/payment-reconcile.js');
  assert.match(src, /where\('status', 'in', OPEN\)\.where\('createdAt', '>=', since\)\.orderBy\('createdAt', 'desc'\)\.limit\(500\)\.get\(\)/);
  assert.match(src, /\} catch \(error\) \{[\s\S]{0,260}where\('createdAt', '>=', since\)\.orderBy\('createdAt', 'desc'\)\.limit\(2000\)\.get\(\)/);
  assert.match(src, /const OPEN = \['initiated', 'pending', 'verification_failed'\];/);
  const indexes = JSON.parse(read('firestore.indexes.json')).indexes;
  assert.ok(indexes.some((i) => i.collectionGroup === 'transactions' && i.fields.length === 2 && i.fields[0].fieldPath === 'status' && i.fields[1].fieldPath === 'createdAt' && i.fields[1].order === 'DESCENDING'), 'the index the narrower question needs');
});

test('intern timesheets: a submitted day is marked unreported, the worker asks for those alone, and old days are marked once', async () => {
  const MAIL = require('../lib/intern-work-mail');
  const TS = require('../lib/intern-timesheets');
  assert.match(read('lib/intern-timesheets.js'), /status: 'submitted', submittedAt: at,[^\n]*unreported: true \}\);/);
  const src = read('lib/intern-work-mail.js');
  assert.match(src, /reportKey: key, unreported: false \}/);
  assert.match(src, /where\('unreported', '==', true\)\.get\(\)/);
  assert.match(src, /if \(lastLook && nowMs - lastLook < LOOK_EVERY_MS && nowMs >= lastLook\) continue;/);
  /* a day submitted before the mark existed still reaches a report */
  const db = memoryFirestore();
  const old = process.env.PFA_SUBMISSIONS_INBOX; process.env.PFA_SUBMISSIONS_INBOX = 'forms@pfa.test';
  try {
    await db.collection('siteSettings').doc('internWork').set({ report: { mode: 'each', dow: 1, time: '09:00' }, timesheet: { reminderOn: false, missingOn: false } });
    await db.collection(TS.COLLECTION).doc(TS.docId('PFA-IN-ASHA22', '2026-12-01')).set({ internId: 'PFA-IN-ASHA22', name: 'Asha', date: '2026-12-01', week: '2026-11-30', status: 'submitted', minutes: 60, tasks: [{ project: 'P', description: 'D', minutes: 60 }], submissions: [{ at: 'x', minutes: 60, tasks: 1 }] });
    const queued = [];
    const deps = { queue: { queueEmail: async (m) => { queued.push(m); return { created: true, status: 'queued', emailId: `${m.template}:${m.dedupeKey}` }; }, claimEmail: async () => null, recordEmailResult: async () => ({}) }, mail: { isConfigured: () => true, deliver: async () => ({ providerId: 'p' }) } };
    const first = await MAIL.tick(db, T0, deps);
    assert.equal(first.reports, 1, 'found by the one-time marking');
    const again = await MAIL.tick(db, T0 + 10 * MIN, deps);
    assert.equal(again.reports, 0, 'and reported once');
    assert.equal((await db.collection(TS.COLLECTION).doc(TS.docId('PFA-IN-ASHA22', '2026-12-01')).get()).data().unreported, false);
  } finally { if (old === undefined) delete process.env.PFA_SUBMISSIONS_INBOX; else process.env.PFA_SUBMISSIONS_INBOX = old; }
});

test('the two scheduled jobs take a third of a processor; the website\'s own function keeps a whole one', () => {
  const src = read('functions/index.js');
  assert.match(src, /schedule: 'every 10 minutes', timeZone: 'Asia\/Kolkata', memory: '512MiB', cpu: 'gcf_gen1', timeoutSeconds: 300/);
  assert.match(src, /schedule: 'every 2 minutes', timeZone: 'Asia\/Kolkata', memory: '512MiB', cpu: 'gcf_gen1', timeoutSeconds: 110/);
  assert.match(src, /exports\.api = onRequest\(\s+\{ region: REGION, memory: '512MiB', timeoutSeconds: 60, invoker: 'public', secrets: SECRETS \}/);
});
