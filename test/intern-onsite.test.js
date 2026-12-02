'use strict';

/* On-site interns (owner, 2 Dec 2026: "let there be a on-site internship
   section as well to manage onsite"). The real register and the real panel
   route against the in-memory database. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { memoryFirestore } = require('./_memory-firestore');
const audit = require('../lib/admin-audit');
const O = require('../lib/intern-onsite');
const ROUTE = require('../lib/routes/admin/intern-onsite');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const NOW = Date.parse('2026-12-02T15:00:00+05:30');
const PERSON = { name: 'asha rao', place: 'PFA Udupi shelter', startDate: '2026-11-16', supervisor: 'Dr Rao', email: 'asha@example.com', work: 'Kennel rounds and feeding.' };

let db; let logged; let realRecord;
test.beforeEach(() => { db = memoryFirestore(); logged = []; realRecord = audit.record; audit.record = async (who, entry) => { logged.push(entry); }; });
test.afterEach(() => { audit.record = realRecord; });

function call(handler, method, body, query) {
  return new Promise((resolve, reject) => {
    const out = { status: 200, headers: {} };
    const response = { get statusCode() { return out.status; }, set statusCode(v) { out.status = v; }, setHeader(k, v) { out.headers[k] = v; }, end(raw) { out.raw = String(raw || ''); try { out.json = JSON.parse(out.raw); } catch (_) { out.json = null; } resolve(out); } };
    Promise.resolve(handler({ method, url: '/api/admin/intern-onsite', query: query || {}, body, headers: {} }, response)).catch(reject);
  });
}
const as = (role) => ROUTE.createHandler({ getDb: () => db, now: () => NOW, requireAdmin: async () => ({ uid: 'u', email: 'office@pfa.test', name: 'Office', role }) });

test('the register: added once with a number, checked, corrected, listed', async () => {
  await assert.rejects(O.save(db, { place: 'X', startDate: '2026-11-16' }, 'Office', NOW), /name/);
  await assert.rejects(O.save(db, { name: 'A B', startDate: '2026-11-16' }, 'Office', NOW), /where/i);
  await assert.rejects(O.save(db, Object.assign({}, PERSON, { startDate: '' }), 'Office', NOW), /day they start/);
  await assert.rejects(O.save(db, Object.assign({}, PERSON, { endDate: '2026-11-01' }), 'Office', NOW), /before the first/);
  await assert.rejects(O.save(db, Object.assign({}, PERSON, { mobile: '123' }), 'Office', NOW), /10 digits/);
  const r = await O.save(db, PERSON, 'Office', NOW);
  assert.equal(r.created, true);
  assert.match(r.intern.id, O.ID);
  assert.equal(r.intern.name, 'Asha Rao');
  assert.equal(r.intern.status, 'active');
  const again = await O.save(db, Object.assign({}, PERSON, { id: r.intern.id, supervisor: 'Dr Shetty' }), 'Office', NOW);
  assert.equal(again.created, false);
  const all = await O.list(db);
  assert.equal(all.rows.length, 1);
  assert.equal(all.rows[0].supervisor, 'Dr Shetty');
  assert.deepEqual(all.places, ['PFA Udupi shelter']);
  await assert.rejects(O.save(db, Object.assign({}, PERSON, { id: 'PFA-OS-ZZZZZZ' }), 'Office', NOW), /not on record/);
});

test('attendance: a day is counted once, corrected by marking it again, and bounded', async () => {
  const id = (await O.save(db, PERSON, 'Office', NOW)).intern.id;
  await O.mark(db, id, { date: '2026-11-17', minutes: 360 }, 'Office', NOW);
  const fixed = await O.mark(db, id, { date: '2026-11-17', minutes: 420, note: 'Camp' }, 'Office', NOW);
  assert.equal(fixed.corrected, true);
  await O.mark(db, id, { date: '2026-11-18', minutes: 90 }, 'Office', NOW);
  let v = O.viewOf(await O.get(db, id));
  assert.equal(v.days, 2);
  assert.equal(v.minutes, 510);
  assert.equal(v.hours, '8 h 30 min');
  assert.equal(v.firstDay, '2026-11-17');
  assert.equal(v.lastDay, '2026-11-18');
  await assert.rejects(O.mark(db, id, { date: '2026-11-10', minutes: 60 }, 'Office', NOW), /before they started/);
  await assert.rejects(O.mark(db, id, { date: '2026-12-25', minutes: 60 }, 'Office', NOW), /not come yet/);
  await assert.rejects(O.mark(db, id, { date: '2026-11-19', minutes: 0 }, 'Office', NOW), /up to 16 hours/);
  await assert.rejects(O.mark(db, id, { date: '2026-11-19', minutes: 17 * 60 }, 'Office', NOW), /up to 16 hours/);
  assert.equal((await O.mark(db, id, { date: '2026-11-18', remove: true }, 'Office', NOW)).changed, true);
  assert.equal((await O.mark(db, id, { date: '2026-11-18', remove: true }, 'Office', NOW)).changed, false);
  v = O.viewOf(await O.get(db, id));
  assert.equal(v.days, 1);
});

test('status: completed takes the last day attended as the end, and can be put back', async () => {
  const id = (await O.save(db, PERSON, 'Office', NOW)).intern.id;
  await O.mark(db, id, { date: '2026-11-20', minutes: 300 }, 'Office', NOW);
  const done = await O.setStatus(db, id, 'completed', 'Office', NOW);
  assert.equal(done.intern.status, 'completed');
  assert.equal(done.intern.endDate, '2026-11-20');
  assert.equal((await O.setStatus(db, id, 'completed', 'Office', NOW)).changed, false);
  assert.equal((await O.setStatus(db, id, 'active', 'Office', NOW)).intern.status, 'active');
  await assert.rejects(O.setStatus(db, id, 'gone', 'Office', NOW), /Choose/);
});

test('the completion letter: a super administrator only, once, on-site wording, and it marks them completed', async () => {
  const id = (await O.save(db, Object.assign({ institution: 'Veterinary College, Bengaluru' }, PERSON), 'Office', NOW)).intern.id;
  await O.mark(db, id, { date: '2026-11-17', minutes: 360 }, 'Office', NOW);
  await O.mark(db, id, { date: '2026-11-27', minutes: 360 }, 'Office', NOW);
  const refused = await call(as('admin'), 'POST', { action: 'letter', id });
  assert.equal(refused.status, 403);
  assert.equal(refused.json.code, 'SUPER_ONLY');
  const asked = [];
  const route = { createHandler: () => async (request, response) => { asked.push(request.body); response.end(JSON.stringify(request.body.action === 'issue' ? { ok: true, letter: { number: 'PFA-LET-TEST2345' } } : { ok: true })); } };
  const r = await O.issueLetter(db, id, {}, { name: 'Super', role: 'super' }, NOW, { route });
  assert.equal(r.issued, true);
  assert.equal(r.number, 'PFA-LET-TEST2345');
  assert.equal(r.emailed, true);
  assert.equal(r.startDate, '2026-11-16');
  assert.equal(r.endDate, '2026-11-27');
  const letter = asked[0].letter;
  assert.equal(letter.subject, 'COMPLETION OF ON-SITE INTERNSHIP');
  assert.match(letter.body, /Asha Rao, of Veterinary College, Bengaluru, completed an on-site internship with People for Animals at PFA Udupi shelter from 16 November 2026 to 27 November 2026\./);
  assert.match(letter.body, /2 days of attendance, 12 h 00 min in all\./);
  assert.match(letter.body, /worked on: Kennel rounds and feeding\. They worked under Dr Rao\./);
  assert.doesNotMatch(letter.body, /remote|[–—]/i);
  assert.deepEqual(asked[1], { action: 'email', number: 'PFA-LET-TEST2345', email: 'asha@example.com' });
  const v = O.viewOf(await O.get(db, id));
  assert.equal(v.status, 'completed');
  assert.equal(v.completionLetter, 'PFA-LET-TEST2345');
  const twice = await O.issueLetter(db, id, {}, { name: 'Super', role: 'super' }, NOW, { route });
  assert.equal(twice.already, true);
  assert.equal(asked.length, 2, 'nothing is issued a second time');
});

test('the panel route: reads, changes are audited, and the register downloads as a file', async () => {
  const h = as('admin');
  const added = await call(h, 'POST', Object.assign({ action: 'save' }, PERSON));
  assert.equal(added.status, 200);
  const id = added.json.intern.id;
  assert.equal((await call(h, 'POST', { action: 'mark', id, date: '2026-11-17', minutes: 300 })).json.intern.days, 1);
  assert.equal((await call(h, 'POST', { action: 'status', id, to: 'withdrawn' })).json.intern.statusWord, 'Left early');
  assert.equal((await call(h, 'POST', { action: 'mark', id, date: 'x', minutes: 5 })).status, 400);
  assert.equal((await call(h, 'POST', { action: 'nothing' })).status, 400);
  const got = await call(h, 'GET');
  assert.equal(got.json.rows.length, 1);
  assert.equal(got.json.role, 'admin');
  assert.equal(got.json.totals.withdrawn, 1);
  const csv = await call(h, 'GET', undefined, { format: 'csv' });
  assert.match(csv.headers['Content-Disposition'], /pfa-on-site-interns\.csv/);
  assert.match(csv.raw, /Asha Rao,asha@example\.com,,PFA Udupi shelter,Dr Rao/);
  assert.deepEqual(logged.map((l) => l.action), ['onsite-intern-added', 'onsite-day-marked', 'onsite-intern-status', 'onsite-interns-exported']);
  assert.ok(logged.every((l) => l.module === 'internship'));
});

test('the panel: the remote one is named Online internship, and On-site internship is its own section', () => {
  const html = read('admin.html');
  assert.match(html, /data-tab="internship">Online internship</);
  assert.match(html, /data-tab="onsite">On-site internship</);
  assert.match(html, /<div class="pane" data-pane="onsite" role="region" aria-label="On-site internship">/);
  assert.match(html, /onsite:\s+\{ title: 'On-site internship', module: 'internship', needs: 'internship' \}/);
  assert.match(html, /if \(tab === 'onsite'\) return window\.PFAOnsite && window\.PFAOnsite\.pane\(\);/);
  assert.match(html, /<script src="assets\/admin-intern-onsite\.js"><\/script>/);
  assert.match(read('scripts/build-firebase.js'), /'assets\/admin-intern-onsite\.js'/);
  assert.match(read('api/index.js'), /'admin\/intern-onsite': \(\) => require\('\.\.\/lib\/routes\/admin\/intern-onsite\.js'\)/);
  const js = read('assets/admin-intern-onsite.js');
  for (const action of ['save', 'mark', 'status', 'letter']) assert.ok(js.includes("action: '" + action + "'"), action);
  assert.doesNotMatch(js + read('lib/intern-onsite.js'), /[–—→]/);
});
