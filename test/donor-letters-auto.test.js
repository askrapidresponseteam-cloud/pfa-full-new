'use strict';

/* Letters of thanks sent by themselves (owner, 1 Dec 2026, of the Letter
   studio's Donors list: "have option to send this automatically through
   admin site. like weekly for all donors or monthly or chose specific date
   and time").

   The real sender and the real Letter studio route against the in-memory
   database: when a time is due, what is saved, who is sent a letter, that
   nobody is thanked twice, and that it is all on the record. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { memoryFirestore } = require('./_memory-firestore');
const audit = require('../lib/admin-audit');
const AUTO = require('../lib/donor-letters-auto');
const ROUTE = require('../lib/routes/admin/letters');
const L = require('../lib/letters');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const at = (text) => Date.parse(text + '+05:30');
/* Tuesday 1 Dec 2026, 2:50 pm in India */
const NOW = at('2026-12-01T14:50:00');
const india = (ms) => new Date(ms + 330 * 60000).toISOString().slice(0, 16);

let db; let logged; let realRecord; let mailed; let clock;
test.beforeEach(() => { db = memoryFirestore(); logged = []; mailed = []; clock = NOW; realRecord = audit.record; audit.record = async (who, row) => { logged.push(Object.assign({ by: who && who.name }, row)); }; });
test.afterEach(() => { audit.record = realRecord; });

const routeDeps = () => ({
  fileStore: { put: async (p) => ({ storage: 'gcs', bucket: 't', path: p }), read: async () => null },
  signatureVault: { pictureFor: async () => null },
  queue: { queueEmail: async (m) => { mailed.push(m.to); return { created: true, emailId: `e${mailed.length}`, claimToken: 'c' }; }, recordEmailResult: async () => {} },
  mail: { isConfigured: () => true, deliver: async () => ({ providerId: 'p' }) }
});
function call(method, { body, query } = {}) {
  const handler = ROUTE.createHandler(Object.assign(routeDeps(), { getDb: () => db, requireAdmin: async () => ({ uid: 'u1', email: 'office@pfa.test', name: 'Office', role: 'super' }), now: () => clock }));
  return new Promise((resolve, reject) => {
    const out = { statusCode: 200 };
    const response = { get statusCode() { return out.statusCode; }, set statusCode(v) { out.statusCode = v; }, setHeader() {}, end(raw) { out.json = JSON.parse(String(raw || '{}')); resolve(out); } };
    Promise.resolve(handler({ method, url: '/api/admin/letters', query: query || {}, body, headers: {} }, response)).catch(reject);
  });
}
const run = (more) => AUTO.runIfDue(db, Object.assign({ now: () => clock, routeDeps: routeDeps() }, more || {}));
const T = L.TEMPLATES.appreciation;
const letter = (over) => Object.assign({ subject: T.subject, salutation: T.salutation, body: T.body, closing: T.closing, signed: true, sealed: true }, over || {});
const set = (body) => call('POST', { body: Object.assign({ action: 'auto', letter: letter() }, body) });
const state = async () => (await call('GET', { query: { donors: '1' } })).json;

function give(id, when, name, email, mobile, amount) {
  return db.collection('submissions').doc(id).set({
    kind: 'PFA-DON', kindLabel: 'Donation', status: 'new', receivedAtMs: Date.parse(when), createdAt: when,
    fields: { name, email, mobile, amount: `INR ${amount}` }, payment: { orderId: id, amount, currency: 'inr', paidAt: when }
  });
}
async function world() {
  await give('PFA-DON-AAAA1001', '2026-11-11T06:00:00.000Z', 'Asha Rao', 'asha@example.com', '9876500001', 5000);
  await give('PFA-DON-AAAA1002', '2026-11-20T06:00:00.000Z', 'Ravi Shetty', 'ravi@example.com', '9876500002', 2500);
  await give('PFA-DON-AAAA1003', '2026-11-25T06:00:00.000Z', 'Imran Khan', '', '9876500005', 750);
}

test('the times: the latest one not yet past and the next to come, in India time', () => {
  const weekly = { mode: 'weekly', weekday: 1, time: '10:00' };
  assert.equal(india(AUTO.slotOf(weekly, NOW)), '2026-11-30T10:00', 'Monday just gone');
  assert.equal(india(AUTO.nextOf(weekly, NOW)), '2026-12-07T10:00');
  const today = { mode: 'weekly', weekday: 2, time: '15:00' };
  assert.equal(india(AUTO.slotOf(today, NOW)), '2026-11-24T15:00', 'today at 3 pm has not come yet');
  assert.equal(india(AUTO.nextOf(today, NOW)), '2026-12-01T15:00');
  const monthly = { mode: 'monthly', day: 15, time: '09:00' };
  assert.equal(india(AUTO.slotOf(monthly, NOW)), '2026-11-15T09:00');
  assert.equal(india(AUTO.nextOf(monthly, NOW)), '2026-12-15T09:00');
  assert.equal(india(AUTO.nextOf({ mode: 'monthly', day: 1, time: '09:00' }, NOW)), '2027-01-01T09:00', 'over the end of the year');
  const once = { mode: 'once', date: '2026-12-05', time: '18:30' };
  assert.equal(AUTO.slotOf(once, NOW), 0);
  assert.equal(india(AUTO.nextOf(once, NOW)), '2026-12-05T18:30');
  assert.equal(india(AUTO.slotOf(once, at('2026-12-05T18:31:00'))), '2026-12-05T18:30');
  assert.equal(AUTO.wordsOf(weekly), 'Every Monday at 10:00 am');
  assert.equal(AUTO.wordsOf(monthly), 'Every month on day 15 at 9:00 am');
  assert.equal(AUTO.wordsOf(once), 'Once, on 5 Dec 2026 at 6:30 pm');
  assert.equal(AUTO.wordsOf({ mode: 'off' }), 'Off');
});

test('saving: off by default; what is refused; who set it is kept and audited', async () => {
  assert.equal((await state()).auto.mode, 'off');
  const bad = async (body, field) => { const r = await set(body); assert.equal(r.statusCode, 422, JSON.stringify(r.json)); assert.equal(r.json.field, field); };
  await bad({ mode: 'sometimes' }, 'mode');
  await bad({ mode: 'weekly', weekday: 9, time: '10:00' }, 'weekday');
  await bad({ mode: 'weekly', weekday: 1, time: '25:00' }, 'time');
  await bad({ mode: 'monthly', day: 31, time: '10:00' }, 'day');
  await bad({ mode: 'once', date: '2026-11-30', time: '10:00' }, 'date');
  await bad({ mode: 'once', date: '2026-02-31', time: '10:00' }, 'date');
  await bad({ mode: 'weekly', weekday: 1, time: '10:00', letter: letter({ salutation: 'Dear friend,', subject: 'Thank you', body: 'Thank you for your gift.' }) }, 'body');
  await bad({ mode: 'weekly', weekday: 1, time: '10:00', letter: letter({ body: T.body + '\n\nWe met at [Place].' }) }, 'body');
  assert.equal(logged.length, 0, 'nothing refused is on the record as a change');

  const ok = await set({ mode: 'weekly', weekday: 1, time: '10:00' });
  assert.equal(ok.statusCode, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.auto.words, 'Every Monday at 10:00 am');
  assert.equal(india(Date.parse(ok.json.auto.next)), '2026-12-07T10:00');
  assert.equal(ok.json.auto.setBy, 'office@pfa.test');
  assert.equal(logged[0].action, 'letters-auto-set');
  assert.match(logged[0].detail, /Off changed to Every Monday at 10:00 am/);
  assert.equal((await state()).auto.mode, 'weekly');

  const off = await set({ mode: 'off' });
  assert.equal(off.json.auto.mode, 'off');
  assert.match(logged[1].detail, /Every Monday at 10:00 am changed to Off/);
});

test('turning it on never sends for a time already past; when the time comes every donor to thank with an email is sent their own letter, once', async () => {
  await world();
  await set({ mode: 'weekly', weekday: 1, time: '10:00' });
  assert.deepEqual(await run(), { due: false }, 'Monday 30 Nov had passed when it was set');
  assert.equal(mailed.length, 0);

  clock = at('2026-12-07T09:55:00');
  assert.deepEqual(await run(), { due: false });
  clock = at('2026-12-07T10:04:00');
  const ran = await run();
  assert.equal(ran.due, true); assert.equal(ran.finished, true);
  assert.equal(ran.sent + ran.queued, 2); assert.equal(ran.noEmail, 1); assert.equal(ran.failed, 0);
  assert.deepEqual(mailed.slice().sort(), ['asha@example.com', 'ravi@example.com']);

  const now = await state();
  const asha = now.donors.find((d) => d.name === 'Asha Rao');
  assert.equal(asha.status, 'thanked');
  assert.equal(now.donors.find((d) => d.name === 'Imran Khan').status, 'due', 'no email: left for a person to thank');
  assert.equal(now.trail.length, 2, 'on the trail of who it has been sent to');
  assert.equal(now.auto.last.sent + now.auto.last.queued, 2);
  assert.equal(now.auto.last.noEmail, 1);
  assert.equal(india(Date.parse(now.auto.next)), '2026-12-14T10:00');

  /* the letters themselves: made out to each donor, dated their donation */
  const kept = (await db.collection(ROUTE.COLLECTION).get()).docs.map((d) => d.data());
  assert.equal(kept.length, 2);
  const hers = kept.find((l) => l.email === 'asha@example.com');
  assert.equal(hers.kind, 'appreciation');
  assert.equal(hers.date, '2026-11-11', 'the day the donation came in');
  assert.deepEqual(hers.gifts, ['PFA-DON-AAAA1001']);
  assert.match(hers.salutation + hers.body, /Asha Rao/);
  assert.doesNotMatch(hers.subject + hers.salutation + hers.body + hers.closing, /\[Name\]|\[Amount\]/);
  const issued = logged.filter((r) => r.action === 'letter-issued');
  assert.equal(issued.length, 2);
  assert.match(issued[0].by, /^Automatic sending \(set by office@pfa\.test\)$/, 'the audit log says it went by itself, and who set it');

  /* the next looks that week send nothing more */
  clock = at('2026-12-07T10:14:00');
  assert.deepEqual(await run(), { due: false });
  assert.equal(mailed.length, 2);

  /* a new gift goes out the week after, and only that */
  await give('PFA-DON-AAAA1009', '2026-12-09T06:00:00.000Z', 'Asha Rao', 'asha@example.com', '9876500001', 1200);
  clock = at('2026-12-14T10:01:00');
  const again = await run();
  assert.equal(again.sent + again.queued, 1);
  assert.equal(mailed.length, 3); assert.equal(mailed[2], 'asha@example.com');
});

test('a run too long for one look carries on at the next, from where it stopped', async () => {
  await world();
  await give('PFA-DON-AAAA1004', '2026-11-26T06:00:00.000Z', 'Meera Nair', 'meera@example.com', '9876500003', 100);
  await set({ mode: 'monthly', day: 5, time: '09:00' });
  clock = at('2026-12-05T09:02:00');
  const first = await run({ perRun: 2 });
  assert.equal(first.finished, false); assert.equal(first.left, 1);
  assert.equal(mailed.length, 2);
  assert.equal((await state()).auto.going, true);
  clock = at('2026-12-05T09:12:00');
  const second = await run({ perRun: 2 });
  assert.equal(second.finished, true); assert.equal(second.sent + second.queued, 3);
  assert.equal(mailed.length, 3);
  assert.equal(new Set(mailed).size, 3, 'nobody twice');
  assert.equal((await state()).auto.going, false);
});

test('once on a date: it goes then, and turns itself off', async () => {
  await world();
  await set({ mode: 'once', date: '2026-12-03', time: '16:30' });
  clock = at('2026-12-03T16:29:00');
  assert.deepEqual(await run(), { due: false });
  clock = at('2026-12-03T16:35:00');
  const ran = await run();
  assert.equal(ran.sent + ran.queued, 2);
  const after = (await state()).auto;
  assert.equal(after.mode, 'off'); assert.equal(after.next, '');
  clock = at('2026-12-04T16:35:00');
  assert.deepEqual(await run(), { due: false });
});

test('a letter that cannot go is named with the reason, tried once, and the rest still go', async () => {
  await world();
  await set({ mode: 'weekly', weekday: 1, time: '10:00' });
  clock = at('2026-12-07T10:01:00');
  const deps = routeDeps();
  deps.queue.queueEmail = async (m) => { if (m.to === 'ravi@example.com') throw new Error('the mailbox is full'); mailed.push(m.to); return { created: true, emailId: 'e', claimToken: 'c' }; };
  const ran = await AUTO.runIfDue(db, { now: () => clock, routeDeps: deps });
  assert.equal(ran.finished, true); assert.equal(ran.failed, 1);
  assert.deepEqual(mailed, ['asha@example.com']);
  const last = (await state()).auto.last;
  assert.equal(last.failed.length, 1); assert.equal(last.failed[0].name, 'Ravi Shetty');
});

test('off sends nothing, and the worker and the panel are wired to it', async () => {
  await world();
  await set({ mode: 'weekly', weekday: 1, time: '10:00' });
  await set({ mode: 'off' });
  clock = at('2026-12-07T10:01:00');
  assert.deepEqual(await run(), { due: false });
  assert.equal(mailed.length, 0);

  const fn = read('functions/index.js');
  assert.match(fn, /require\('\.\/lib\/donor-letters-auto\.js'\)[\s\S]{0,200}runIfDue\(getDb\(\)\)/, 'the ten-minute worker looks');
  const panel = read('assets/admin-donors.js');
  assert.match(panel, /Send automatically \(/);
  for (const label of ['Every week', 'Every month', 'Once, on a date', 'Off']) assert.ok(panel.includes(`'${label}'`), label);
  assert.match(panel, /action: 'auto'/);
  assert.match(panel, /auto: \{\s*url: '\/api\/admin\/letters'/, 'for the Letter studio, where the server makes the letter itself');
  assert.equal((panel.match(/\n {4}auto: \{/g) || []).length, 1, 'certificates are drawn in the browser, so only letters go by themselves');
});
