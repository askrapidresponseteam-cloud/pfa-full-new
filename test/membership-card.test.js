'use strict';

/* The membership card, end to end (owner, 26 Oct 2026: "admin should have
   option to send email to the applicant to upload photo. once they upload the
   application should come to pfa for approval and card generation").

   The real routes, on an in-memory Firestore: the panel emails a member a
   private link, the member opens it and sends a photograph, the photograph
   waits for approval, the panel approves it into a card or asks for another,
   and the card is marked printed. Pinned alongside: the link is a secret
   that is stored only as a hash, works once, expires, and is retired by a
   newer one; the page learns nothing about the member beyond a first name;
   no step can be reached by a plain status change; and nothing is deleted. */

const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { EventEmitter } = require('node:events');
const { memoryFirestore } = require('./_memory-firestore');

const firebase = require('../lib/firebase');
const adminAuth = require('../lib/admin-auth');
const S = require('../lib/submissions');
const FLOW = require('../lib/case-flow');
const MC = require('../lib/membership-card');
const FILES = require('../lib/file-store');
const ADMIN = require('../lib/routes/admin/membership');
const PHOTO = require('../lib/routes/membership/photo');

const DAY = 24 * 60 * 60 * 1000;

/* ---- harness ---------------------------------------------------------------- */

function request({ method = 'POST', body, query = {}, headers = {} } = {}) {
  const r = new EventEmitter();
  r.method = method; r.query = query; r.headers = Object.assign({ 'x-forwarded-for': '203.0.113.9' }, headers);
  r.socket = { remoteAddress: '203.0.113.9' };
  if (body !== undefined) process.nextTick(() => { r.emit('data', JSON.stringify(body)); r.emit('end'); });
  else process.nextTick(() => r.emit('end'));
  return r;
}

async function run(handler, req) {
  const res = { headers: {}, statusCode: 200, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.raw = b; this.body = JSON.parse(b || '{}'); } };
  await handler(req, res);
  return res;
}

/* A real PNG of any size, so the server's own header check reads it. */
function png(w, h) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.alloc(1 + w * 3, 200); row[0] = 0;
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const dataUrl = (bytes) => `data:image/png;base64,${bytes.toString('base64')}`;
const PHOTO_OK = dataUrl(png(600, 800));

function member(reference, extra) {
  return Object.assign({
    reference, kind: 'PFA-MEM', kindLabel: 'Membership', status: 'new',
    fields: { name: 'karthik dhanya', email: 'karthik@example.com', mobile: '9876543210', tier: 'Golden membership',
      address: '12 Car Street', city: 'Udupi', district: 'Udupi', state: 'Karnataka', pin: '576101', amount: 2500, orderId: 'PFA-MEM-ABCD1234' },
    createdAt: '2026-10-20T06:00:00.000Z', updatedAt: '2026-10-20T06:00:00.000Z', receivedAtMs: Date.parse('2026-10-20T06:00:00.000Z'),
    history: [{ status: 'new', at: '2026-10-20T06:00:00.000Z' }]
  }, extra || {});
}

function setup() {
  const db = memoryFirestore();
  firebase._setDbForTests(db);
  FILES._setBucket(() => null);           // no bucket: bytes are kept beside the record, as before Storage
  S.resetForTests();
  adminAuth._clearFailures();
  adminAuth.identify = async () => ({ mode: 'firebase', uid: 'u1', email: 'office@pfa.test', role: 'super', modules: [] });
  return db;
}
const realIdentify = adminAuth.identify;
/* the panel's approvers, as the accounts listing would give them */
ADMIN._private.setListUsers(async () => [
  { email: 'Approver@PFA.test', customClaims: { admin: true, role: 'staff', modules: ['membership'] } },
  { email: 'shop@pfa.test', customClaims: { admin: true, role: 'staff', modules: ['shop'] } }
]);
test.after(() => { ADMIN._private.setListUsers(null); adminAuth.identify = realIdentify; firebase._setDbForTests(null); FILES._reset(); });

async function seed(db, reference, extra) {
  await db.collection('submissions').doc(reference).set(member(reference, extra));
}
const admin = (body) => run(ADMIN, request({ body }));
const adminGet = (query) => run(ADMIN, request({ method: 'GET', query }));

/* The link as the member receives it: the letter is queued (no mail is set
   up in a test), and the queued letter holds the only full copy. */
function linkIn(db, reference) {
  const rows = Object.entries(db.dump()).filter(([k, v]) => k.startsWith('caregiverEmails/') && v.template === 'member_photo_request' && v.payload.memberId === reference);
  const last = rows.map(([, v]) => v).sort((a, b) => String(a.payload.expiresAt).localeCompare(String(b.payload.expiresAt))).pop();
  return last ? decodeURIComponent(last.payload.uploadUrl.split('#t=')[1]) : '';
}
function linksIn(db, reference) {
  return Object.entries(db.dump()).filter(([k, v]) => k.startsWith('caregiverEmails/') && v.template === 'member_photo_request' && v.payload.memberId === reference)
    .map(([, v]) => decodeURIComponent(v.payload.uploadUrl.split('#t=')[1]));
}
const record = (db, reference) => db.dump()[`submissions/${reference}`];

/* ---- the rules on their own ------------------------------------------------- */

test('tiers, validity and the lifetime card', () => {
  assert.equal(MC.tierOf({ tier: 'Golden membership' }).key, 'golden');
  assert.equal(MC.tierOf({ tier: 'Lifetime membership' }).months, null);
  assert.equal(MC.tierWord(MC.tierOf({ tier: 'Student membership' })), 'Student');
  assert.equal(MC.addMonths('2026-01-31T00:00:00.000Z', 1), '2026-02-28T00:00:00.000Z', 'a month on from the 31st is the end of the next month');
  assert.equal(MC.addMonths('2026-10-26T06:00:00.000Z', 12), '2027-10-26T06:00:00.000Z');
  const life = MC.validityOf({ createdAt: '2026-10-26T06:00:00.000Z' }, MC.tierOf({ tier: 'Lifetime membership' }));
  assert.deepEqual([life.lifetime, life.validUntil], [true, '']);
});

test('the link is 256 random bits, and only its hash is ever stored', () => {
  const a = MC.newToken();
  const b = MC.newToken();
  assert.ok(MC.isToken(a.token) && a.token.length === 43);
  assert.notEqual(a.token, b.token);
  assert.equal(a.hash, MC.hashToken(a.token));
  assert.match(a.hash, /^[a-f0-9]{64}$/);
  assert.ok(!MC.isToken('short') && !MC.isToken(`${a.token}x`) && !MC.isToken(a.token.replace(/.$/, '!')));
});

test('a photograph is read from its own header: too small, sideways or not an image is refused', () => {
  assert.deepEqual(MC.imageSize(png(600, 800)), { w: 600, h: 800 });
  assert.equal(MC.checkPhoto(PHOTO_OK).ok, true);
  assert.match(MC.checkPhoto(dataUrl(png(200, 260))).message, /too small/);
  assert.match(MC.checkPhoto(dataUrl(png(800, 600))).message, /upright/);
  assert.equal(MC.checkPhoto('data:image/png;base64,aGVsbG8=').ok, false);
  assert.equal(MC.checkPhoto('').ok, false);
  /* a JPEG's size comes from its frame header */
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x20, 0x02, 0x58, 0x03, 0x01, 0x22, 0x00]);
  assert.deepEqual(MC.imageSize(jpeg), { w: 600, h: 800 });
});

test('the photo, received and approved stages are reached only by their actions', () => {
  for (const to of ['photo-requested', 'photo-received', 'card-approved']) {
    const plan = FLOW.planMove({ kind: 'PFA-MEM', status: 'new' }, to);
    assert.equal(plan.ok, false, to);
    assert.equal(plan.code, 'BAD_MOVE');
    assert.match(plan.message, /not by a status change/);
  }
  assert.equal(FLOW.planMove({ kind: 'PFA-MEM', status: 'card-approved' }, 'dispatched').ok, true, 'the kit still moves on as before');
  assert.equal(FLOW.isClosed('PFA-MEM', 'card-approved'), false, 'an approved card is not the end of a membership');
});

/* ---- the journey -------------------------------------------------------------- */

test('ask, send, approve, print: the whole journey on the real routes', async () => {
  const db = setup();
  const REF = 'PFA-MEM-2026-00012';
  await seed(db, REF);

  /* the queue shows a member to ask */
  let list = await adminGet({ queue: 'all' });
  assert.equal(list.statusCode, 200);
  assert.equal(list.body.counts.request, 1);
  assert.equal(list.body.rows[0].name, 'Karthik Dhanya');

  /* 1. the panel emails the link */
  const asked = await admin({ action: 'request-photo', references: [REF, 'not-a-ref'] });
  assert.equal(asked.statusCode, 200);
  assert.equal(asked.body.results.length, 1, 'only well-formed member numbers are acted on');
  assert.equal(asked.body.results[0].ok, true);
  assert.equal(asked.body.results[0].to, 'karthik@example.com');
  let rec = record(db, REF);
  assert.equal(rec.status, 'photo-requested');
  assert.equal(rec.fields.name, 'karthik dhanya', 'what the member wrote is never rewritten');
  const token = linkIn(db, REF);
  assert.ok(MC.isToken(token));
  const linkDoc = db.dump()[`memberPhotoLinks/${MC.hashToken(token)}`];
  assert.ok(linkDoc, 'the link is filed under its hash');
  assert.ok(!Object.entries(db.dump()).some(([k, v]) => !k.startsWith('caregiverEmails/') && JSON.stringify(v).includes(token)), 'the raw link is kept nowhere but the outgoing letter');
  assert.equal(rec.memberPhoto.linkHash, MC.hashToken(token));

  /* 2. the member opens it: a first name and the membership, nothing else */
  const opened = await run(PHOTO, request({ body: { t: token, action: 'open' } }));
  assert.equal(opened.statusCode, 200);
  assert.equal(opened.body.firstName, 'Karthik');
  assert.equal(opened.body.membership, 'Golden membership');
  for (const secret of ['karthik@example.com', '9876543210', 'Car Street', '576101', 'PFA-MEM-ABCD1234', '2500']) {
    assert.ok(!opened.raw.includes(secret), `the page is never told ${secret}`);
  }
  assert.equal(opened.headers['Cache-Control'], 'no-store');

  /* 3. they send it: consent and a printable photograph are required */
  assert.equal((await run(PHOTO, request({ body: { t: token, action: 'send', photo: PHOTO_OK } }))).statusCode, 422);
  assert.equal((await run(PHOTO, request({ body: { t: token, action: 'send', consent: true, photo: dataUrl(png(100, 140)) } }))).statusCode, 422);
  const sent = await run(PHOTO, request({ body: { t: token, action: 'send', consent: true, photo: PHOTO_OK } }));
  assert.equal(sent.statusCode, 200, JSON.stringify(sent.body));
  rec = record(db, REF);
  assert.equal(rec.status, 'photo-received');
  assert.ok(rec.memberPhoto.current);
  const attachment = db.dump()[`submissions/${REF}/attachments/${rec.memberPhoto.current}`];
  assert.ok(attachment && attachment.width === 600 && attachment.height === 800 && attachment.consentAt);
  assert.ok(db.dump()[`memberPhotoLinks/${MC.hashToken(token)}`].usedAt, 'the link is used up');
  const used = await run(PHOTO, request({ body: { t: token, action: 'open' } }));
  assert.equal(used.statusCode, 410);
  assert.equal(used.body.state, 'used');
  const letters = Object.values(db.dump()).filter((v) => v && v.template && /^member_/.test(v.template));
  assert.ok(letters.some((l) => l.template === 'member_photo_received' && l.to === 'karthik@example.com'), 'the member is told it arrived');
  assert.ok(letters.some((l) => l.template === 'member_photo_staff' && l.to === 'gandhim@exmpls.sansad.in'), 'the office is told one is waiting');
  assert.ok(letters.some((l) => l.template === 'member_photo_staff' && l.to === 'approver@pfa.test'), 'the panel approvers are told too');
  assert.ok(!letters.some((l) => l.template === 'member_photo_staff' && l.to === 'shop@pfa.test'), 'staff who cannot approve cards are not');

  /* it now waits in To approve, with its photograph */
  list = await adminGet({ queue: 'review' });
  assert.equal(list.body.rows.length, 1);
  const detail = await adminGet({ reference: REF });
  assert.equal(detail.statusCode, 200);
  assert.equal(Buffer.from(detail.body.photo.data, 'base64').length, png(600, 800).length);
  assert.equal(detail.body.card.draft, true);
  assert.equal(detail.body.card.validUntil, '2027-10-20T06:00:00.000Z', 'a year from the day the membership was paid');

  /* 4. approve: the printed name is checked, the card is made once */
  assert.equal((await admin({ action: 'approve', reference: REF, printName: 'K<script>' })).statusCode, 422);
  const approved = await admin({ action: 'approve', reference: REF, printName: 'Karthik Dhanya' });
  assert.equal(approved.statusCode, 200, JSON.stringify(approved.body));
  const card = db.dump()[`memberCards/${REF}`];
  /* the card carries the state member number (lib/member-numbers.js, 3 Nov 2026); the record keeps its reference */
  const memberNo = db.dump()[`submissions/${REF}`].memberNo;
  assert.ok(memberNo && memberNo.label, 'numbered before the card');
  assert.equal(card.cardId, memberNo.label, 'the card carries the member number');
  assert.equal(card.printName, 'Karthik Dhanya');
  assert.equal(card.photo, rec.memberPhoto.current);
  rec = record(db, REF);
  assert.equal(rec.status, 'card-approved');
  assert.equal(rec.memberCard.cardId, memberNo.label);
  assert.ok(rec.history.some((h) => h.status === 'card-approved' && h.by === 'office@pfa.test'));
  assert.equal((await admin({ action: 'approve', reference: REF })).statusCode, 409, 'a card is approved once');
  assert.equal((await admin({ action: 'request-photo', references: [REF] })).body.results[0].code, 'ALREADY_ISSUED', 'no link after the card exists');
  assert.ok(Object.values(db.dump()).some((v) => v && v.template === 'member_card_approved'));

  /* 5. printed */
  const printed = await admin({ action: 'printed', references: [REF] });
  assert.equal(printed.body.results[0].ok, true);
  assert.ok(db.dump()[`memberCards/${REF}`].cardPrintedAt);
  assert.equal((await adminGet({ queue: 'all' })).body.rows[0].queue, 'printed');

  /* the public tracker reads the new stages in words */
  assert.equal(FLOW.labelOf('PFA-MEM', 'photo-received'), 'Photo received');

  /* everything was written down, by the person who did it */
  const audit = Object.values(db.dump()).filter((v) => v && v.module === 'membership');
  assert.ok(['member-photo-request', 'member-card-approve', 'member-cards-printed'].every((a) => audit.some((e) => e.action === a)));
});

test('a photograph that will not do: the member is told why and sent a new link; the old photograph is kept', async () => {
  const db = setup();
  const REF = 'PFA-MEM-2026-00013';
  await seed(db, REF);
  assert.equal((await admin({ action: 'retake', reference: REF, reasons: ['face'] })).statusCode, 409, 'nothing to retake before a photograph arrives');
  await admin({ action: 'request-photo', references: [REF] });
  const first = linkIn(db, REF);
  await run(PHOTO, request({ body: { t: first, action: 'send', consent: true, photo: PHOTO_OK } }));
  const firstPhoto = record(db, REF).memberPhoto.current;

  assert.equal((await admin({ action: 'retake', reference: REF })).statusCode, 400, 'a reason is required');
  const again = await admin({ action: 'retake', reference: REF, reasons: ['face', 'unknown-key'], note: 'Please remove the cap.' });
  assert.equal(again.statusCode, 200, JSON.stringify(again.body));
  const rec = record(db, REF);
  assert.equal(rec.status, 'photo-requested');
  assert.equal(rec.memberPhoto.current, '');
  assert.deepEqual(rec.memberPhoto.superseded, [firstPhoto]);
  assert.ok(db.dump()[`submissions/${REF}/attachments/${firstPhoto}`], 'the first photograph stays on file');
  assert.equal(rec.memberPhoto.reasons.length, 1, 'only known reasons are used');

  const links = linksIn(db, REF);
  const second = links.find((t) => t !== first);
  const reopened = await run(PHOTO, request({ body: { t: second, action: 'open' } }));
  assert.equal(reopened.statusCode, 200);
  assert.equal(reopened.body.retake, true);
  assert.match(reopened.body.reasons[0], /face is not clearly visible/);
  const letter = Object.values(db.dump()).find((v) => v && v.template === 'member_photo_request' && v.payload.uploadUrl.includes(encodeURIComponent(second)));
  assert.ok(letter.payload.reasons.includes('Please remove the cap.'));
});

test('a newer link retires the older; a link expires; an unknown or malformed link learns nothing', async () => {
  const db = setup();
  const REF = 'PFA-MEM-2026-00014';
  await seed(db, REF);
  let now = Date.parse('2026-10-26T06:00:00.000Z');
  const handler = PHOTO.createHandler({ now: () => now, tellOffice: async () => [] });

  await admin({ action: 'request-photo', references: [REF] });
  const first = linkIn(db, REF);
  await admin({ action: 'request-photo', references: [REF] });
  const second = linksIn(db, REF).find((t) => t !== first);
  assert.ok(second && second !== first);
  assert.equal((await run(handler, request({ body: { t: first, action: 'open' } }))).body.state, 'replaced');
  const stale = await run(handler, request({ body: { t: first, action: 'send', consent: true, photo: PHOTO_OK } }));
  assert.equal(stale.statusCode, 410);
  assert.equal(record(db, REF).status, 'photo-requested', 'a retired link files nothing');

  now = Date.now() + 15 * DAY;
  const late = await run(handler, request({ body: { t: second, action: 'open' } }));
  assert.equal(late.statusCode, 410);
  assert.equal(late.body.state, 'expired');

  const unknown = await run(handler, request({ body: { t: MC.newToken().token, action: 'open' } }));
  assert.equal(unknown.statusCode, 404);
  const malformed = await run(handler, request({ body: { t: '../../etc', action: 'open' } }));
  assert.equal(malformed.statusCode, 404);
  assert.equal(unknown.body.error, malformed.body.error, 'one answer for every link that is not one');
  assert.equal((await run(handler, request({ method: 'GET' }))).statusCode, 405, 'the secret never travels in a URL');
});

test('only a membership, with an email, before its card, is sent a link', async () => {
  const db = setup();
  await seed(db, 'PFA-MEM-2026-00015', { fields: { name: 'Asha Rao', email: '', tier: 'Student membership' } });
  await seed(db, 'PFA-MEM-2026-00016', { status: 'spam' });
  await db.collection('submissions').doc('PFA-V-2026-00001').set({ kind: 'PFA-V', status: 'new', fields: { email: 'v@example.com' } });
  const res = await admin({ action: 'request-photo', references: ['PFA-MEM-2026-00015', 'PFA-MEM-2026-00016', 'PFA-MEM-2026-00099'] });
  assert.deepEqual(res.body.results.map((r) => r.code), ['NO_EMAIL', 'CLOSED', 'NOT_FOUND']);
  assert.equal((await adminGet({ reference: 'PFA-V-2026-00001' })).statusCode, 400);
  assert.equal((await admin({ action: 'nonsense' })).statusCode, 400);
});

test('the section is its own: an account without it is refused, and the routes are registered', async () => {
  setup();
  adminAuth.identify = async () => ({ mode: 'firebase', uid: 'u2', email: 'staff@pfa.test', role: 'staff', modules: ['submissions', 'caregivers'] });
  const res = await adminGet({ queue: 'all' });
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.module, 'membership');
  const M = require('../lib/admin-modules');
  assert.ok(M.MODULE_KEYS.includes('membership'));
  const router = require('../api/index.js')._private;
  assert.ok(router.ROUTES['admin/membership'] && router.ROUTES['membership/photo']);
});

test('the panel draws the card, prints it, and never sends it; the page keeps the link out of every URL', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const ROOT = path.join(__dirname, '..');
  const html = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  assert.ok(html.includes('src="assets/member-card.js"'));
  assert.match(html, /data-tab="membership"/);
  const build = require('../scripts/build-firebase.js');
  for (const f of ['assets/member-card.js', 'media/member-card-logo.png', 'fonts/cinzel-latin-500.woff2', 'fonts/dm-sans-latin-500.woff2']) {
    assert.ok(build.PANEL_ASSETS.includes(f), `${f} ships with the panel`);
    assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} is in the tree`);
  }
  const page = fs.readFileSync(path.join(ROOT, 'member-photo.html'), 'utf8');
  assert.match(page, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(page, /location\.hash/, 'the link is read from the fragment');
  assert.match(page, /history\.replaceState\(null, '', location\.pathname\)/, 'and taken out of the address bar');
  assert.match(page, /method: 'POST'/);
  assert.match(page, /href="ask\.html"/, 'a way to reach PFA at every step');
  assert.ok(!/[\u2013\u2014]/.test(page + fs.readFileSync(path.join(ROOT, 'assets', 'member-card.js'), 'utf8')), 'no long dashes');
  const mail = require('../lib/caregiver-mail');
  for (const t of ['member_photo_request', 'member_photo_received', 'member_card_approved', 'member_photo_staff']) {
    const r = mail.render(t, { name: 'Asha Rao', memberId: 'PFA-MEM-2026-00012', siteUrl: 'https://peopleforanimalsindia.org', uploadUrl: 'https://peopleforanimalsindia.org/member-photo.html#t=x', expiresAt: '2026-11-09T00:00:00Z', receivedAt: '2026-10-26T00:00:00Z' });
    assert.ok(!/base64|PFA-CCT|member-card/.test(r.html), `${t} carries no card image`);
  }
});

/* A standing rule (owner, 26 Oct 2026): the administrator previews the actual
   card before issuing it; issuing never sends the member any digital copy of
   the card; only the physical card is issued, and it goes by courier. */
test('only the printed card is issued, by courier with a tracking number; no letter ever carries the card', async () => {
  const db = setup();
  const REF = 'PFA-MEM-2026-00021';
  await seed(db, REF);
  await admin({ action: 'request-photo', references: [REF] });
  await run(PHOTO, request({ body: { t: linkIn(db, REF), action: 'send', consent: true, photo: PHOTO_OK } }));

  /* the reviewer sees the card as it will print before approving it */
  const preview = await adminGet({ reference: REF });
  assert.equal(preview.body.card.draft, true);
  assert.ok(preview.body.photo && preview.body.photo.data, 'the preview has the photograph on it');
  await admin({ action: 'approve', reference: REF, printName: 'Karthik Dhanya' });

  /* not before it is printed, and never without a courier and a tracking number */
  assert.equal((await admin({ action: 'dispatched', reference: REF, courier: 'Blue Dart', trackingNumber: '90812345678' })).body.code, 'NOT_PRINTED');
  await admin({ action: 'printed', references: [REF] });
  assert.equal((await admin({ action: 'dispatched', reference: REF, trackingNumber: '90812345678' })).body.code, 'NO_COURIER');
  assert.equal((await admin({ action: 'dispatched', reference: REF, courier: 'Blue Dart', trackingNumber: '##' })).body.code, 'NO_TRACKING');
  const sent = await admin({ action: 'dispatched', reference: REF, courier: 'Blue Dart', trackingNumber: '9081 2345 678' });
  assert.equal(sent.statusCode, 200, JSON.stringify(sent.body));
  const card = db.dump()[`memberCards/${REF}`];
  assert.deepEqual([card.courier, card.trackingNumber], ['Blue Dart', '90812345678']);
  assert.ok(card.dispatchedAt);
  const rec = record(db, REF);
  assert.equal(rec.status, 'dispatched');
  assert.ok(rec.history.some((h) => h.event === 'card-dispatched' && h.trackingNumber === '90812345678'));
  assert.equal((await admin({ action: 'dispatched', reference: REF, courier: 'DTDC', trackingNumber: 'X1234567' })).body.code, 'ALREADY_DISPATCHED');
  assert.equal((await adminGet({ queue: 'all' })).body.rows.find((r) => r.reference === REF).queue, 'dispatched');

  /* every letter the member got: none carries the card, its image or a link to it */
  const mail = require('../lib/caregiver-mail');
  const letters = Object.values(db.dump()).filter((v) => v && v.template && v.to === 'karthik@example.com');
  assert.ok(letters.some((l) => l.template === 'member_card_dispatched' && l.payload.trackingNumber === '90812345678'));
  for (const l of letters) {
    const r = mail.render(l.template, l.payload);
    for (const body of [r.html, r.text]) {
      assert.doesNotMatch(body, /data:image|base64|member-card|memberCards|admin\.html/i, `${l.template} carries nothing of the card`);
    }
    assert.ok(!(await mail.attachmentsFor(l.template, l.payload)).length, `${l.template} has no attachment`);
  }
  const approved = mail.render('member_card_approved', { name: 'A', memberId: REF, siteUrl: 'https://peopleforanimalsindia.org' });
  assert.match(approved.text, /by courier/);
  /* the card online, with its own address (owner, 15 Nov 2026: "there
     should be option to issue the membership card. which should instantly
     create online link for verification") */
  const withLink = mail.render('member_card_approved', { name: 'A', memberId: REF, siteUrl: 'https://peopleforanimalsindia.org', cardUrl: 'https://peopleforanimalsindia.org/card?id=PFA-MBR-AB2CD3EF' });
  assert.match(withLink.text, /online now/);
  assert.match(withLink.html, /Open your card/);
  const online = Object.values(db.dump()).filter((v) => v && v.kind === 'member' && /^PFA-MBR-/.test(v.id || ''));
  assert.equal(online.length, 1, 'approving put the card online');
  /* with the member's approved photograph on it (owner, 16 Nov 2026: "We can
     still have photo appended on membership card (right side)") */
  assert.ok(online[0].photo && online[0].photo.contentType, 'the approved photograph is on the card online');
});

/* Owner, 26 Oct 2026: "still dont see card preview option". Every row in
   every queue offers the actual card, front and back, from the first day;
   before the photograph arrives the window reads PHOTO and nothing can be
   printed or saved from the draft. */
test('every membership row offers Preview card, before and after the photograph', () => {
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', 'admin.html'), 'utf8');
  const row = html.slice(html.indexOf("function mqRow(r, pick) {"), html.indexOf("function mqRowOf("));
  assert.match(row, /var preview = '<button class="ghost" type="button" data-mq="view">Preview card<\/button>';/);
  assert.match(row, /var slots = '<span class="mq-slots">' \+ \(first \|\| '<span><\/span>'\) \+ \(second \|\| '<span><\/span>'\) \+ preview \+ '<\/span>';/, 'Preview card on every line, in its own column');
  assert.doesNotMatch(row, /else if \(r\.cardId\) act =/, 'no longer only once a card exists');
  /* the card has no photograph window since 15 Nov 2026 (the owner's black template) */
  assert.match(html, /'As it will print once approved\.'/);
  assert.match(html, /\$\$\('#memberView \[data-issued\]'\)\.forEach\(function \(b\) \{ b\.hidden = Boolean\(d\.card\.draft\); \}\);/, 'a draft cannot be printed or saved');
});

const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');

/* Owner, 15 Nov 2026: "why is it still showing old style", then, asked,
   "Black design everywhere": the printed membership card is the owner's
   black template too, as the card online is. */
test('the printed membership card: the owner\'s black template, in Marcellus, no photograph', () => {
  const js = fs.readFileSync(path.join(ROOT, 'assets', 'member-card.js'), 'utf8');
  assert.match(js, /\[\[0, '#303234'\], \[0\.39, '#111213'\], \[0\.75, '#08090a'\], \[1, '#202224'\]\]/, 'the template\'s black');
  assert.match(js, /var LOGO_SRC = 'img\/logo-dark\.png';/);
  assert.match(js, /\['PFA Card Marcellus', 'fonts\/marcellus-latin\.woff2', '400'\]/);
  assert.doesNotMatch(js, /Cinzel|'PHOTO'|brushed silver/i);
  /* the member's photograph on the right, framed, the name kept clear of it (16 Nov 2026) */
  assert.match(js, /photo: \{ x: 594, y: 138, w: 211, h: 281, r: 12, nameW: 503 \}/);
  assert.match(js, /var k = Math\.min\(room\.w \/ iw, room\.h \/ ih\);/, 'the whole photograph, never cut: the frame takes its shape (v1.674)');
  assert.doesNotMatch(js.slice(js.indexOf('function front('), js.indexOf('function back(')), /fillStyle = '#ffffff'/, 'and no white behind it');
  assert.match(js, /var nameW = withPhoto \? L\.photo\.nameW : L\.left\.w;/);
  assert.match(js, /'A voice for the voiceless\.'/);
  assert.match(js, /'If found, please return it to a PFA centre\.'/);
  assert.match(js, /'Non-transferable\. Any misuse will lead to its withdrawal\.'/);
  assert.doesNotMatch(js, /not to be printed/, 'the printed card does not say it must not be printed');
  assert.match(js, /CHECK_URL = 'https:\/\/peopleforanimalsindia\.org\/verify-certificate\.html\?n='/, 'its QR checks the member number on the site');
  assert.match(js, /SIGNATORY = \{ name: 'SMT\. MANEKA SANJAY GANDHI', role: 'CHAIRPERSON, PEOPLE FOR ANIMALS' \}/);
  assert.match(fs.readFileSync(path.join(ROOT, 'verify-certificate.html'), 'utf8'), /get\('n'\)/);
});

/* Owner, 15 Nov 2026: "also make the membership section simple pls..this
   looks complex and the ux isnt great". */
test('the members register: one short line a member, the rest under Open', () => {
  const js = fs.readFileSync(path.join(ROOT, 'assets', 'admin-registers.js'), 'utf8');
  assert.match(js, /compact: true,/);
  assert.match(js, /head: \['Member', 'Place', 'Paid on', 'Digital card', 'Shipping'\]/);
  /* the caregivers' register the same way (owner, 16 Nov 2026: "this also you can make like members") */
  assert.match(js, /head: \['Caregiver', 'Place', 'Applied on', 'Digital card', 'Shipping'\]/);
  assert.equal((js.match(/compact: true,/g) || []).length, 2, 'both registers');
  assert.match(js, /data-rg="open" aria-expanded="' \+ open \+ '" aria-controls="' \+ more \+ '">' \+ \(open \? 'Close' : 'Open'\)/);
  assert.match(js, /'<tr class="rg-more" id="' \+ more \+ '" data-rg-id="' \+ esc\(r\.id\) \+ '"' \+ \(open \? '' : ' hidden'\)/, 'details, shipping and the buttons only when opened');
  assert.match(js, /\.rg-compact table\{min-width:0!important;width:100%/, 'nothing scrolls sideways on a phone');
});

/* Owner, 17 Nov 2026: "where the fuck is membership card- digital
   issuance!". Each line of the members register says whether its card is
   online, and issues it from there; the line above says how many are
   online and issues the rest in one go. */
test('the members register: a Digital card column, Preview and issue on the line, Check the cards and Issue all above', () => {
  const js = fs.readFileSync(path.join(ROOT, 'assets', 'admin-registers.js'), 'utf8');
  assert.match(js, /<span class="rg-chip rg-chip--live">Online<\/span>' \+ pv/);
  assert.match(js, /data-cc-open="' \+ esc\(r\.id\) \+ '">Preview and issue<\/button>/, 'where is preview option!');
  assert.match(js, /data-cc-open="' \+ esc\(r\.id\) \+ '">Preview<\/button>/);
  assert.match(js, /data-go-cards="review">Approve photo<\/button>/);
  assert.match(js, /data-cc-all="' \+ kind \+ '">Check the cards \(' \+ cards \+ '\)<\/button>/, 'both registers');
  assert.match(js, /data-dc-issue-all="' \+ kind \+ '">Issue all ' \+ left \+ ' now<\/button>/, 'both registers');
  assert.match(js, /window\.confirm\('Issue ' \+ all\.length/, 'issuing many asks first');
  assert.match(js, /<b>' \+ \(mem \? 'Membership cards' : 'Colony caregiver cards'\) \+ ': ' \+ on \+ ' of ' \+ rows\.length \+ ' online\.<\/b>/, 'the same line in both registers');
  const reg = fs.readFileSync(path.join(ROOT, 'lib', 'routes', 'admin', 'registers.js'), 'utf8');
  assert.match(reg, /online: r\.cardId \? onlineOf\(online, 'member', doc\.id\) : '',/);
  assert.match(reg, /cardQueue: r\.queue \|\| '',/);
  assert.match(reg, /db\.collection\('digitalCards'\)\.get\(\)/, 'one read for the whole register');
  const html = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  assert.doesNotMatch(html, /Approving sends the member no copy of the card|Nothing is ever sent to the member digitally|they are never sent or shown the card/, 'no hint says the card is never sent');
  assert.match(html, /cards: function \(v\) \{ goCards\(v\); \}/);
});

/* Owner, 15 Nov 2026: "there should be option to issue the membership card.
   which should instantly create online link for verification". */
test('Issue card: no photograph needed, the card and its online link at once, and the member emailed it', async () => {
  const db = setup();
  const REF = 'PFA-MEM-2026-00031';
  await seed(db, REF);
  const r = await admin({ action: 'issue', reference: REF });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.ok(db.dump()[`memberCards/${REF}`], 'the card is on the register, to print');
  assert.match(r.body.digital.url, /\/card\?id=PFA-MBR-[A-HJ-NP-Z2-9]{8}$/, 'online at once');
  assert.equal(db.dump()[`memberCards/${REF}`].digitalId, r.body.digital.id);
  const letter = Object.values(db.dump()).find((v) => v && v.template === 'member_card_approved');
  assert.equal(letter.payload.cardUrl, r.body.digital.url, 'the member is sent the link');
  assert.equal((await admin({ action: 'issue', reference: REF })).statusCode, 409, 'one card a membership');
  const html = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  assert.match(html, /var first = \/\^\(request\|lapsed\|waiting\|review\)\$\/\.test\(r\.queue\) \? '<button class="press" type="button" data-mq="issue">Issue card<\/button>' : '';/);
  assert.match(html, /body: \{ action: 'issue', reference: r\.reference \}/);
});

/* Owner, 17 Nov 2026: "where is revoke card", "alignment is not okay". In
   Members' To do and Print and post: Revoke card for a card online, Issue it
   again for one revoked; and every line's buttons in the same three columns. */
test('Members\' lists: Revoke card and Issue it again, and the buttons in three fixed columns', () => {
  const html = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  assert.match(html, /second = '<button class="ghost mq-revoke" type="button" data-mq-life="revoke"' \+ who \+ '>Revoke card<\/button>';/);
  assert.match(html, /second = '<button class="ghost" type="button" data-mq-life="reissue"' \+ who \+ '>Issue it again<\/button>';/);
  assert.match(html, /var slots = '<span class="mq-slots">' \+ \(first \|\| '<span><\/span>'\) \+ \(second \|\| '<span><\/span>'\) \+ preview \+ '<\/span>';/, 'an empty slot keeps the columns');
  assert.match(html, /\.mq-slots\{display:inline-grid;font-size:11px;grid-template-columns:9\.6em 14\.4em 11\.2em;/);
  assert.match(html, /\[data-pane="membership"\] \.linky\{display:inline-block;text-align:left;/, 'the reference under the name, at the name\'s left edge');
  const cc = fs.readFileSync(path.join(ROOT, 'assets', 'admin-cardcheck.js'), 'utf8');
  assert.match(cc, /\{ action: 'withdraw', kind: 'member', id: b\.getAttribute\('data-id'\) \}/);
  assert.match(cc, /window\.confirm\('Revoke the membership card of '/);
  const route = fs.readFileSync(path.join(ROOT, 'lib', 'routes', 'admin', 'membership.js'), 'utf8');
  assert.match(route, /r\.online = o \? o\.state : ''; r\.digitalId = o \? o\.id : '';/);
  const reg = fs.readFileSync(path.join(ROOT, 'assets', 'admin-registers.js'), 'utf8');
  assert.match(reg, /data-cc-revoke="' \+ esc\(r\.id\) \+ '">Revoke<\/button>/, 'on the register line too, for both registers');
});

/* Owner, 17 Nov 2026: "why is the members section so diff from colony
   caregiver.. the current UI is super fucking inconsistent.. and confusing to
   follow..revamp section by section. BUT THE CORE IS SIMPLICITY YET NOT
   TRADING OF OF ANY FEATUR". Members and Caregivers: the same four parts, by
   the same names, each opening the same way, and nothing lost. */
test('Members and Caregivers read alike: Register, To do, Print and post, Find a card', () => {
  const html = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  assert.match(html, /caregivers:[^}]*panes: \['cgsheet', 'apply', 'cards', 'verify'\]/);
  assert.match(html, /membership:[^}]*panes: \['memsheet', 'membership', 'memprint', 'verify'\]/);
  assert.match(html, /memprint: \{ title: 'Print and post', module: 'membership', needs: 'membership' \}/);
  /* Members' views, split between To do and Print and post; every one kept */
  const mq = html.slice(html.indexOf('  var MQ = {'), html.indexOf("  var mqView = 'ask';"));
  for (const [key, g, label] of [['ask', 1, 'Ask for photo'], ['waiting', 1, 'Waiting'], ['review', 1, 'To approve'], ['approved', 2, 'To print'], ['dispatch', 2, 'To post']]) {
    assert.match(mq, new RegExp(`${key}:\\s+\\{ g: ${g}, label: '${label}'`), label);
  }
  assert.doesNotMatch(mq, /all:/, 'every membership is the Register');
  assert.match(html, /show\('membership', MQ\[mqView\]\.g === 2 \? 'memprint' : 'membership'\);/, 'a view asked for from anywhere opens in its part');
  /* each part opens with the register's own control */
  assert.match(html, /'<div class="rg-seg mq-bar" role="group" aria-label="Show">' \+ keys\.map/);
  assert.match(html, /'<div class="rg-seg mq-bar" role="group" aria-label="Show" id="cardSteps">'/);
  assert.match(html, /'<div class="rg-seg mq-bar"><b>To decide '/);
  assert.doesNotMatch(html, /<h3>Print and post<\/h3>|<h3>Verify a card<\/h3>|class="mq-tab"/, 'no second heading under the part\'s own name');
  /* Find a card: one box for either card; the card studio's list under it in Caregivers */
  assert.match(html, /<div class="pane" data-pane="verify" role="region" aria-label="Find a card">/);
  assert.ok(html.indexOf('data-pane="verify" role') < html.indexOf('<div class="pane" data-pane="caregivers">'), 'the box above the list');
  assert.match(html, /'caregivers\.verify': \['verify', 'caregivers'\]/);
  assert.match(html, /data-studio="' \+ esc\(data\.cardId\) \+ '">Open card studio<\/button>/);
  assert.match(html, /data-vf-reg="' \+ \(data\.kind === 'member' \? 'mem' : 'cg'\) \+ '">Show in the register<\/button>/);
  assert.match(html, /data\.status === 'revoked' \? 'Revoked'/, 'a revoked card says so');
  const cc = fs.readFileSync(path.join(ROOT, 'assets', 'admin-cardcheck.js'), 'utf8');
  assert.match(cc, /\.rg\) :is\(\.ghost,\.press\)\{[^}]*text-transform:none/, 'the register\'s buttons in every part');
  assert.match(cc, /\[data-pane="membership"\] thead\{display:none\}/, 'on a phone each line stands as a card');
});

/* Owner, 17 Nov 2026, with the two registers side by side: "still dont look
   the same! rows. and issuing etc". A caregiver waiting for a card has
   Preview and issue on its line, as a member does, and is issued from
   Check the cards; the line above has Check the cards, Issue all and what
   has to be fixed first, as the members' has. */
test('the caregivers register issues as the members register does', () => {
  const js = fs.readFileSync(path.join(ROOT, 'assets', 'admin-registers.js'), 'utf8');
  assert.match(js, /if \(kind !== 'membership'\) return appOf\(r\) \? '<button type="button" class="rg-row rg-dcgo is-due" data-cc-open="' \+ esc\(r\.id\) \+ '">Preview and issue<\/button>'/);
  assert.match(js, /api\('\/api\/admin\/applications'\)/, 'the waiting applications and their checks');
  assert.match(js, /data-go-todo>Fix ' \+ due/, 'what must be fixed first, as Approve photo for members');
  assert.match(js, /api\('\/api\/admin\/case', \{ method: 'POST', body: \{ reference: r\.id, action: 'approve', printName: a\.printName \|\| r\.name \} \}\)/, 'Issue all decides each ready application');
  assert.match(js, /A\.stale\('apply'\); A\.stale\('cards'\);/, 'To do and Print and post read again');
  const cc = fs.readFileSync(path.join(ROOT, 'assets', 'admin-cardcheck.js'), 'utf8');
  assert.match(cc, /A\.api\('\/api\/admin\/case', \{ method: 'POST', body: \{ reference: item\.ref, action: 'approve', printName: name \} \}\)/);
  assert.match(cc, /'\/api\/admin\/attachment\?reference=' \+ encodeURIComponent\(item\.ref\) \+ '&n=1'/, 'the preview carries the photograph sent');
  assert.match(cc, /data-ccx="case">Open the application<\/button>/, 'red checks: fix the application first');
  assert.match(cc, /<ul class="checks" data-ccx-checks>/);
  const css = fs.readFileSync(path.join(ROOT, 'assets', 'digital-card.css'), 'utf8');
  assert.match(css, /\.dc__grid>:only-child \.dc__val--id\{white-space:nowrap\}/, 'a card number never breaks');
});
