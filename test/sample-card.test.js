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
const files = new Map();
const fileStore = { put: async (p, bytes) => { files.set(p, bytes); return { storage: 'gcs', bucket: 't', path: p }; }, read: async (d) => files.get(d.path) || null };
const admin = (role) => ADMIN.createHandler({ fileStore, getDb: () => db, now: () => NOW, requireAdmin: async () => ({ uid: 'u', email: `${role}@pfa.test`, name: role, role }) });
const open = (query) => ask(PUBLIC.createHandler({ fileStore, getDb: () => db, now: () => NOW }), 'GET', query);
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
  assert.match(page, /It is not a real card, and it is not in PFA\\'s register\./);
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
  assert.match(js, /A\.api\('\/api\/admin\/digital-cards\?sample=1'\)\.then\(function \(r\) \{\s*sampleTake\(r\);[\s\S]{0,140}if \(b && SAMPLE\.links\) b\.hidden = false;/);
  assert.match(js, /Press Make a new link again to be sure/);
});

/* Owner, 1 Dec 2026: "Apply the signature position configured in the admin
   panel to all cards, including the sample link. Allow the super admin to add
   a photo and edit the name and other details on the sample card. (both
   caregiver and membership)". */
const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(200, 7)]);

test('the sample carries the signature where the panel set it, as every card does', async () => {
  const LAYOUT = require('../lib/certificate-layout');
  await LAYOUT.writeCard(db, 'memberOnline', 12, -8, { email: 'super@pfa.test' }, NOW, 140);
  await LAYOUT.writeCard(db, 'caregiverOnline', -5, 6, { email: 'super@pfa.test' }, NOW, 120);
  const { links } = (await ask(admin('super'), 'GET', { sample: '1' })).json;
  const key = keyOf(links.member);
  assert.deepEqual((await open({ sample: key, kind: 'member' })).json.sig, { x: 12, y: -8, s: 140 });
  assert.deepEqual((await open({ sample: key, kind: 'caregiver' })).json.sig, { x: -5, y: 6, s: 120 });
  const route = read('lib/routes/digital-card.js');
  assert.equal((route.match(/await sigOf\(getDb\(\), /g) || []).length, 2, 'one rule for a real card and a sample');
  /* every place the panel draws a card gives it the setting too */
  assert.match(read('assets/admin-cardcheck.js'), /card = Object\.assign\(\{\}, card, \{ sig: G\.sig\(/);
  const studio = read('assets/admin-digital-cards.js');
  assert.match(studio, /data\.sig = at\(kind\);/);
  assert.match(studio, /\{ sig: at\(kind\) \}\);/);
});

test('a super administrator writes the name, the details and the photograph on each sample; nobody else can', async () => {
  const { links } = (await ask(admin('super'), 'GET', { sample: '1' })).json;
  const key = keyOf(links.member);
  const body = { action: 'sample-save', kind: 'caregiver', name: '  Sunita <b>Devi</b>  ', number: 'KA 0417', district: 'Udupi', state: 'Karnataka', validUntil: '2030-01-15', photo: `data:image/jpeg;base64,${JPEG.toString('base64')}` };
  for (const role of ['admin', 'unit']) assert.equal((await ask(admin(role), 'POST', {}, body)).statusCode, 403, role);
  assert.equal((await open({ sample: key, kind: 'caregiver' })).json.name, 'Your Name', 'nothing changed by anyone else');

  const saved = await ask(admin('super'), 'POST', {}, body);
  assert.equal(saved.statusCode, 200, JSON.stringify(saved.json));
  assert.equal(saved.json.cards.caregiver.name, 'Sunita b Devi /b', 'no markup is kept');
  assert.match(saved.json.cards.caregiver.photoUrl, /^\/api\/digital-card\?sample=[A-HJ-NP-Z2-9]{16}&kind=caregiver&photo=1&v=/);
  assert.deepEqual(saved.json.links, links, 'the link is the same');
  const c = (await open({ sample: key, kind: 'caregiver' })).json;
  assert.equal(c.number, 'KA 0417'); assert.equal(c.district, 'Udupi'); assert.equal(c.validUntil, '2030-01-15');
  assert.equal(c.photo, true); assert.equal(c.named, true);
  assert.equal(c.standing, 'sample', 'still a sample, never verified');
  assert.equal((await open({ sample: key, kind: 'member' })).json.name, 'Your Name', 'the other kind is its own');

  /* its photograph, by the same key only */
  const pic = await new Promise((resolve) => {
    const out = { headers: {} };
    PUBLIC.createHandler({ fileStore, getDb: () => db, now: () => NOW })({ method: 'GET', url: '/x', query: { sample: key, kind: 'caregiver', photo: '1' }, headers: {} },
      { set statusCode(v) { out.status = v; }, get statusCode() { return out.status; }, setHeader(k, v) { out.headers[k] = v; }, end(b) { out.body = b; resolve(out); } });
  });
  assert.equal(pic.status, 200); assert.equal(pic.headers['Content-Type'], 'image/jpeg'); assert.ok(Buffer.isBuffer(pic.body) && pic.body.equals(JPEG));
  assert.equal((await open({ sample: 'ABCDEFGHJKLMNPQR', kind: 'caregiver', photo: '1' })).statusCode, 404);

  /* the membership sample too, with its own fields */
  const m = await ask(admin('super'), 'POST', {}, { action: 'sample-save', kind: 'member', name: 'Dr. Deepa Ujjawal', number: 'UP 1492', tier: 'Gold', district: 'Bareilly', state: 'Uttar Pradesh' });
  assert.equal(m.statusCode, 200);
  const mv = (await open({ sample: key, kind: 'member' })).json;
  assert.equal(mv.name, 'Dr. Deepa Ujjawal'); assert.equal(mv.tier, 'Gold'); assert.equal(mv.lifetime, true); assert.equal(mv.photo, false);

  /* what is refused */
  const bad = async (over, field) => { const r = await ask(admin('super'), 'POST', {}, Object.assign({}, body, over)); assert.equal(r.statusCode, 422, JSON.stringify(r.json)); assert.equal(r.json.field, field); };
  await bad({ name: '   ' }, 'name');
  await bad({ validUntil: '2030-02-31' }, 'validUntil');
  await bad({ photo: Buffer.from('not a picture').toString('base64') }, 'photo');

  /* saved again without a photograph: the one it has stays; then taken off; then put back */
  await ask(admin('super'), 'POST', {}, Object.assign({}, body, { photo: '', name: 'Sunita Devi' }));
  assert.equal((await open({ sample: key, kind: 'caregiver' })).json.photo, true);
  await ask(admin('super'), 'POST', {}, Object.assign({}, body, { photo: '', removePhoto: true }));
  assert.equal((await open({ sample: key, kind: 'caregiver' })).json.photo, false);
  /* a new link keeps what the samples say */
  const made = (await ask(admin('super'), 'POST', {}, { action: 'sample-renew' })).json;
  assert.equal((await open({ sample: keyOf(made.links.member), kind: 'member' })).json.name, 'Dr. Deepa Ujjawal');
  const reset = await ask(admin('super'), 'POST', {}, { action: 'sample-reset', kind: 'member' });
  assert.equal(reset.json.cards.member.name, 'Your Name');
  assert.ok(logged.filter((r) => r.action === 'sample-card-changed').length >= 4, 'each change is in the audit log');

  const js = read('assets/admin-cardcheck.js');
  for (const label of ['Save the sample', 'Add a photograph', 'Remove the photograph', 'Put back to Your Name']) assert.ok(js.includes(label), label);
  assert.match(js, /action: 'sample-save', kind: kind, name: f\.name/);
  const page = read('card.html');
  assert.match(page, /d\.sample \? '\/api\/digital-card\?sample=' \+ sampleKey \+ '&kind=' \+ sampleKind \+ '&photo=1'/);
});
