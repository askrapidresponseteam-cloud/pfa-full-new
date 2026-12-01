'use strict';

/* A sample card to share (owner, 1 Dec 2026: "super admin should have a link
   to share - sample card- with whoever. only super admin"). The real routes
   against the in-memory database: who is given the link, what the link
   shows, and that a new link stops the old one. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { memoryFirestore } = require('./_memory-firestore');
const audit = require('../lib/admin-audit');
const ADMIN = require('../lib/routes/admin/digital-cards');
const PUBLIC = require('../lib/routes/digital-card');
const SAMPLE = require('../lib/sample-card');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const NOW = Date.parse('2026-12-01T10:00:00.000Z');

let db; let logged; let realRecord;
test.beforeEach(() => { db = memoryFirestore(); logged = []; realRecord = audit.record; audit.record = async (who, row) => { logged.push(row); }; });
test.afterEach(() => { audit.record = realRecord; });

function ask(handler, method, query, body) {
  return new Promise((resolve, reject) => {
    const out = { statusCode: 200 };
    const response = { get statusCode() { return out.statusCode; }, set statusCode(v) { out.statusCode = v; }, setHeader() {}, end(raw) { try { out.json = JSON.parse(String(raw || '{}')); } catch (_) { out.json = null; } resolve(out); } };
    Promise.resolve(handler({ method, url: '/x', query: query || {}, body, headers: {} }, response)).catch(reject);
  });
}
const admin = (role) => ADMIN.createHandler({ getDb: () => db, now: () => NOW, requireAdmin: async () => ({ uid: 'u', email: `${role}@pfa.test`, name: role, role }) });
const open = (query) => ask(PUBLIC.createHandler({ getDb: () => db, now: () => NOW }), 'GET', query);
const keyOf = (url) => new URL(url).searchParams.get('sample');

test('only a super administrator is given the sample links', async () => {
  for (const role of ['admin', 'unit', 'viewer']) {
    const r = await ask(admin(role), 'GET', { sample: '1' });
    assert.equal(r.statusCode, 403, role);
    assert.equal(r.json.code, 'SUPER_ONLY');
    assert.equal(r.json.links, undefined);
    const p = await ask(admin(role), 'POST', {}, { action: 'sample-renew' });
    assert.equal(p.statusCode, 403, role);
  }
  assert.equal((await db.collection(SAMPLE.COLLECTION).doc(SAMPLE.DOC).get()).exists, false, 'nothing is made for anyone else');
  const r = await ask(admin('super'), 'GET', { sample: '1' });
  assert.equal(r.statusCode, 200, JSON.stringify(r.json));
  assert.match(r.json.links.member, /^https:\/\/peopleforanimalsindia\.org\/card\?sample=[A-HJ-NP-Z2-9]{16}&kind=member$/);
  assert.match(r.json.links.caregiver, /&kind=caregiver$/);
  assert.doesNotMatch(JSON.stringify(r.json), /web\.app/, 'the public site\'s address, never the panel\'s');
  const again = await ask(admin('super'), 'GET', { sample: '1' });
  assert.deepEqual(again.json.links, r.json.links, 'the same links each time, until a new one is made');
});

test('the link shows the design made out to nobody, marked Sample and never Verified', async () => {
  const { links } = (await ask(admin('super'), 'GET', { sample: '1' })).json;
  const key = keyOf(links.member);
  const m = await open({ sample: key, kind: 'member' });
  assert.equal(m.statusCode, 200);
  assert.equal(m.json.sample, true);
  assert.equal(m.json.standing, 'sample');
  assert.equal(m.json.valid, false);
  assert.equal(m.json.name, 'Your Name');
  assert.equal(m.json.photo, false);
  assert.equal(m.json.lifetime, true);
  assert.equal(m.json.url, links.member, 'the QR code on it opens the sample itself');
  const c = await open({ sample: key.toLowerCase(), kind: 'caregiver' });
  assert.equal(c.json.kind, 'caregiver');
  assert.equal(c.json.validUntil, '2029-12-01', 'three years, as a real one runs');
  assert.equal((await open({ sample: key, kind: 'other' })).statusCode, 404);
  assert.equal((await open({ sample: 'ABCDEFGHJKLMNPQR', kind: 'member' })).statusCode, 404, 'a guessed key opens nothing');
  assert.equal((await open({ sample: 'short', kind: 'member' })).statusCode, 404);

  const js = read('assets/digital-card.js');
  assert.match(js, /s === 'sample' \? 'Sample'/, 'the chip on the card says Sample');
  assert.match(js, /st\.s === 'valid' \? CHECK : st\.s === 'sample' \? '' : CROSS/, 'with no tick');
  const page = read('card.html');
  assert.match(page, /pill\('Sample', 'sample'\)/);
  assert.match(page, /It is made out to nobody and is not a real card\./);
});

test('a new link stops the old one, and is on the record', async () => {
  const first = (await ask(admin('super'), 'GET', { sample: '1' })).json.links;
  const made = await ask(admin('super'), 'POST', {}, { action: 'sample-renew' });
  assert.equal(made.statusCode, 200);
  assert.notEqual(made.json.links.member, first.member);
  assert.equal((await open({ sample: keyOf(first.member), kind: 'member' })).statusCode, 404);
  assert.equal((await open({ sample: keyOf(made.json.links.member), kind: 'member' })).statusCode, 200);
  assert.equal(logged.length, 1);
  assert.equal(logged[0].action, 'sample-card-link-renewed');
});

test('the panel: the button is hidden until the server has given the links', () => {
  const js = read('assets/admin-cardcheck.js');
  assert.match(js, /data-ccx="sample" hidden>Sample card link<\/button>/);
  assert.match(js, /A\.api\('\/api\/admin\/digital-cards\?sample=1'\)\.then\(function \(r\) \{\s*SAMPLE\.links = r\.links \|\| null;[\s\S]{0,140}if \(b && SAMPLE\.links\) b\.hidden = false;/);
  assert.match(js, /Press Make a new link again to be sure/);
});
