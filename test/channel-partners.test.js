'use strict';

/* The Channel Partner platform (owner, 19 Dec 2026), against the spec's own
   acceptance criteria. Everything runs on the in-memory database; nothing
   here reaches a partner, a mailbox or the network.

   What is held:
   - a partner or a service switched off is gone from the public list, cannot
     be booked by calling the API directly, and its page and links are hidden,
     while a booking already made still opens and history stays;
   - sandbox is never shown to visitors and never counted as real;
   - a referral is PFA's own record; a redirect is not a booking; payment,
     confirmation, fulfilment and refunds come only from the partner;
   - a stage the integration cannot report is "not reported", never 0;
   - signed events: bad signature, stale timestamp, replay, duplicates, out of
     order, unknown referral;
   - a partner's portal sees its own data only, and never a visitor's contact;
   - every change in the panel is in the audit log with who, from and to;
   - commercial arrangements are off unless a super administrator approves;
   - the pages: nothing about the partner is written into the public page,
     cards are hidden until the server says open, and no long dashes. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.CRON_SECRET = process.env.CRON_SECRET || 'test-secret-for-partners';

const ROOT = path.join(__dirname, '..');
const { memoryFirestore } = require('./_memory-firestore');
const M = require('../lib/channel/model');
const CAT = require('../lib/channel/catalogue');
const ATT = require('../lib/channel/attribution');
const BOOK = require('../lib/channel/bookings');
const HOOKS = require('../lib/channel/webhooks');
const SECRETS = require('../lib/channel/secrets');
const RECON = require('../lib/channel/reconcile');
const INSIGHT = require('../lib/channel/insight');
const PREVIEW = require('../lib/channel/preview');
const ACCESS = require('../lib/channel/access');
const V1 = require('../lib/routes/channel/v1.js')._private;
const ADMIN = require('../lib/routes/admin/channel-partners.js')._private;
const PORTAL = require('../lib/routes/partner-portal.js')._private;

const NOW = Date.parse('2026-12-20T06:00:00Z');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

function caller(handler) {
  return (method, url, body, headers) => new Promise((resolve, reject) => {
    const u = new URL(url, 'https://pfa.test');
    const out = { statusCode: 200, headers: {} };
    const response = {
      setHeader(k, v) { out.headers[String(k).toLowerCase()] = v; },
      getHeader(k) { return out.headers[String(k).toLowerCase()]; },
      end(text) { out.text = text || ''; try { out.json = JSON.parse(out.text); } catch (_) { out.json = null; } out.statusCode = response.statusCode; resolve(out); },
      statusCode: 200
    };
    const request = { method, url: u.pathname + u.search, query: Object.fromEntries(u.searchParams), body, rawBody: typeof body === 'string' ? body : undefined,
      headers: Object.assign({ 'user-agent': 'Mozilla/5.0 (Linux; Android 14) Mobile', 'x-forwarded-for': `10.0.0.${Math.floor(Math.random() * 200) + 1}` }, headers || {}), socket: { remoteAddress: '10.0.0.9' }, on() {} };
    Promise.resolve(handler(request, response)).catch(reject);
  });
}

/* a world with Conbun seeded; `live` makes it a live Model B partnership */
async function world(opts) {
  const o = opts || {};
  const db = memoryFirestore();
  V1.resetLimits();
  await CAT.seed(db, NOW);
  if (o.live || o.sandboxOpen) {
    await CAT.saveService(db, 'conbun', { serviceId: 'online-vet', confirmed: true, handover: 'https://conbun.com/' }, NOW);
    await CAT.setServiceActive(db, 'conbun', 'online-vet', true, NOW);
    await CAT.setPartnerStatus(db, 'conbun', 'active', '', NOW);
  }
  if (o.live) { await CAT.saveIntegration(db, 'conbun', { sandbox: false }, NOW); await CAT.updatePartner(db, 'conbun', { model: o.model || 'webhook' }, NOW); }
  const api = caller(V1.createHandler({ getDb: () => db, now: () => NOW }));
  return { db, api };
}
const visitor = { animal: 'Cat', issue: 'My cat has not eaten since yesterday.', name: 'Asha Rao', phone: '9812345678', email: 'asha@example.com', consent: true };
async function liveBooking(w, placement) {
  const r = await w.api('POST', '/api/v1/referrals', { partnerId: 'conbun', serviceId: 'online-vet', visitorId: 'visitor-live-0001', sessionId: 'session-live-0001', placement: placement || 'home', sourcePage: 'index.html' });
  assert.equal(r.statusCode, 200);
  const b = await w.api('POST', '/api/v1/bookings', Object.assign({ referralId: r.json.referralId }, visitor));
  assert.equal(b.statusCode, 200);
  return { referralId: r.json.referralId, bookingId: b.json.booking.bookingId, key: b.json.key, next: b.json.next, booking: b.json.booking };
}
async function signer(w) {
  const made = await SECRETS.rotate(w.db, 'conbun', 'webhook', NOW);
  return (event, opts) => {
    const o = opts || {};
    const raw = JSON.stringify(event);
    const ts = String(o.ts || Math.floor(NOW / 1000));
    return w.api('POST', '/api/v1/partners/conbun/webhooks', raw, { 'x-pfa-timestamp': ts, 'x-pfa-signature': `v1=${HOOKS.sign(o.secret || made.secret, ts, raw)}` });
  };
}

test('the first partner is seeded as a draft, in sandbox, unconfirmed: nothing is offered to visitors', async () => {
  const w = await world();
  const partner = await CAT.getPartner(w.db, 'conbun');
  assert.equal(partner.status, 'draft');
  assert.equal((await CAT.getIntegration(w.db, 'conbun')).sandbox, true);
  assert.equal((await CAT.getService(w.db, 'conbun', 'online-vet')).confirmed, false, 'Conbun has confirmed nothing yet, so nothing is presented as confirmed');
  const list = await w.api('GET', '/api/v1/partners/services');
  assert.deepEqual(list.json.services, []);
  const hidden = await CAT.hidden(w.db, NOW);
  assert.deepEqual(hidden.pages, ['online-vet']);
});

test('the partner id never changes, and a second partner needs no code', async () => {
  const w = await world();
  const p = await CAT.createPartner(w.db, { partnerId: 'petcare', name: 'PetCare Labs' }, NOW);
  assert.equal(p.status, 'draft');
  const after = await CAT.updatePartner(w.db, 'petcare', { partnerId: 'something-else', name: 'PetCare' }, NOW);
  assert.equal(after.partnerId, 'petcare');
  await assert.rejects(CAT.createPartner(w.db, { partnerId: 'petcare', name: 'Again' }, NOW), { code: 'EXISTS' });
  await assert.rejects(CAT.createPartner(w.db, { partnerId: 'Bad Id', name: 'x' }, NOW), { code: 'BAD_ID' });
  await CAT.saveService(w.db, 'petcare', { serviceId: 'lab-tests', name: 'Lab tests at home', page: '', confirmed: true }, NOW);
  assert.equal((await CAT.listServices(w.db, 'petcare')).length, 1);
});

test('the panel\u2019s two switches decide: on means on the website, and a visitor never meets the mock partner', async () => {
  /* 20 Dec 2026 (owner): "online consult button and the whole booking flow
     should appear on the pfa site right, when it is enabled on admin side" */
  const w = await world({ sandboxOpen: true });
  assert.equal((await CAT.getIntegration(w.db, 'conbun')).sandbox, true, 'the partner is still in test mode');
  const list = await w.api('GET', '/api/v1/partners/services?page=online-vet');
  assert.equal(list.json.services.length, 1, 'partner on and service on: it is on the website');
  assert.equal(list.json.services[0].preview, false);
  assert.deepEqual((await CAT.hidden(w.db, NOW)).pages, [], 'with its page and menu entry');
  const real = await w.api('POST', '/api/v1/referrals', { partnerId: 'conbun', serviceId: 'online-vet', visitorId: 'visitor-real-0001' });
  assert.equal(real.json.sandbox, false);
  const b = await w.api('POST', '/api/v1/bookings', Object.assign({ referralId: real.json.referralId }, visitor));
  assert.equal(b.statusCode, 200);
  assert.equal(b.json.booking.sandbox, false, 'a visitor\u2019s booking is real');
  assert.match(b.json.next.handover.url, /^https:\/\/conbun\.com\/\?pfa_ref=PFA-R-/, 'and goes to the partner itself, never to the mock');
  assert.notEqual((await w.api('POST', `/api/v1/bookings/${b.json.booking.bookingId}/sandbox`, { key: b.json.key, step: 'pay' })).statusCode, 200, 'nobody can fake its payment');
  /* switched off: gone at once */
  await CAT.setServiceActive(w.db, 'conbun', 'online-vet', false, NOW);
  assert.equal((await w.api('GET', '/api/v1/partners/services?page=online-vet')).json.services.length, 0);
  await CAT.setServiceActive(w.db, 'conbun', 'online-vet', true, NOW);
  await CAT.setPartnerStatus(w.db, 'conbun', 'suspended', '', NOW);
  assert.equal((await w.api('GET', '/api/v1/partners/services?page=online-vet')).json.services.length, 0);
});

test('a preview link runs the whole journey against the mock partner, and nothing it makes is counted', async () => {
  const w = await world({ live: true });
  const key = PREVIEW.make('conbun', NOW);
  const list = await w.api('GET', `/api/v1/partners/services?page=online-vet&preview=${key}`);
  assert.equal(list.json.services[0].preview, true);
  assert.equal((await w.api('GET', '/api/v1/partners/services?page=online-vet&preview=' + 'x'.repeat(32))).json.services[0].preview, false, 'a made-up key is a normal visit');
  const r = await w.api('POST', '/api/v1/referrals', { partnerId: 'conbun', serviceId: 'online-vet', preview: key, visitorId: 'visitor-trial-0001' });
  assert.equal(r.json.sandbox, true);
  const b = await w.api('POST', '/api/v1/bookings', Object.assign({ referralId: r.json.referralId }, visitor));
  assert.equal(b.json.booking.sandbox, true);
  const paid = await w.api('POST', `/api/v1/bookings/${b.json.booking.bookingId}/sandbox`, { key: b.json.key, step: 'pay' });
  assert.equal(paid.json.booking.payment.status, 'paid', 'the in-page payment and consultation can be walked through');
  const real = await INSIGHT.summary(w.db, { from: '2026-12-01', to: '2026-12-31' }, { now: NOW });
  assert.equal(real.now.referrals, 0, 'a trial is in no real number');
  assert.equal(real.now.paid, 0);
  const trial = await INSIGHT.summary(w.db, { from: '2026-12-01', to: '2026-12-31', sandbox: true }, { now: NOW });
  assert.equal(trial.now.referrals, 1);
  assert.equal(trial.sandbox, true);
});

test('a live booking cannot use the sandbox steps', async () => {
  const w = await world({ live: true });
  const b = await liveBooking(w);
  const r = await w.api('POST', `/api/v1/bookings/${b.bookingId}/sandbox`, { key: b.key, step: 'pay' });
  assert.notEqual(r.statusCode, 200);
  assert.equal((await BOOK.load(w.db, b.bookingId)).payment.status, 'none');
});

test('the referral is PFA\u2019s own record, and the visitor\u2019s details stay out of it', async () => {
  const w = await world({ live: true });
  const r = await w.api('POST', '/api/v1/referrals', { partnerId: 'conbun', serviceId: 'online-vet', visitorId: 'visitor-live-0001', sessionId: 'session-live-0001', placement: 'units', sourcePage: 'units.html', campaign: 'winter-care', utm: { source: 'newsletter', medium: 'email' } });
  assert.match(r.json.referralId, M.REF);
  const ref = await ATT.get(w.db, r.json.referralId);
  for (const k of ['referralId', 'partnerId', 'serviceId', 'visitorId', 'sessionId', 'sourcePage', 'placement', 'campaign', 'device', 'at']) assert.ok(ref[k], `the referral carries ${k}`);
  assert.equal(ref.device, 'Phone');
  assert.equal(ref.utm.source, 'newsletter');
  const b = await w.api('POST', '/api/v1/bookings', Object.assign({ referralId: r.json.referralId }, visitor));
  const text = JSON.stringify(await ATT.get(w.db, r.json.referralId)) + JSON.stringify(await ATT.timeline(w.db, r.json.referralId));
  for (const secret of [visitor.name, visitor.phone, visitor.email, 'has not eaten']) assert.ok(!text.includes(secret), 'no personal detail in the attribution record');
  assert.ok(b.json.booking.bookingId);
});

test('a card shown and a card pressed are counted for the day, and a visitor once', async () => {
  const w = await world({ live: true });
  const ua = { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' };
  for (const kind of ['view', 'view', 'click']) assert.equal((await w.api('POST', '/api/v1/track', { partnerId: 'conbun', serviceId: 'online-vet', kind, placement: 'home', visitorId: 'visitor-count-00000001' }, ua)).statusCode, 200);
  await w.api('POST', '/api/v1/track', { partnerId: 'conbun', serviceId: 'online-vet', kind: 'view', placement: 'home', visitorId: 'visitor-count-00000001' }, { 'user-agent': 'Googlebot/2.1' });
  const sum = await INSIGHT.summary(w.db, { from: '2026-12-01', to: '2026-12-31' }, { now: NOW });
  assert.equal(sum.now.impressions, 2, 'a crawler is not a visitor');
  assert.equal(sum.now.clicks, 1);
  assert.equal(sum.now.visitors, 1);
  assert.deepEqual(sum.funnel.slice(0, 2).map((f) => f.count), [2, 1]);
});

test('a handover is not a booking: PFA\u2019s page cannot claim what only the partner knows', async () => {
  const w = await world({ live: true });
  const b = await liveBooking(w);
  assert.equal(b.booking.status, 'handed_over');
  const url = new URL(b.next.handover.url);
  assert.equal(url.origin, 'https://conbun.com');
  assert.equal(url.searchParams.get('pfa_ref'), b.referralId);
  assert.ok(!b.next.handover.url.includes('9812345678') && !b.next.handover.url.includes('Asha'), 'nothing personal on the address');
  for (const stage of ['payment_successful', 'booking_confirmed', 'service_fulfilled', 'booking_cancelled', 'refund_initiated', 'refund_completed']) {
    const r = await w.api('POST', '/api/v1/referrals/events', { referralId: b.referralId, event: stage });
    assert.equal(r.statusCode, 403, `${stage} is refused from PFA's page`);
    assert.equal(r.json.code, 'NEEDS_PARTNER');
  }
  const sum = await INSIGHT.summary(w.db, { from: '2026-12-01', to: '2026-12-31' }, { now: NOW });
  assert.equal(sum.now.referrals, 1);
  assert.equal(sum.now.confirmed, 0, 'sent to the partner, not confirmed');
  assert.equal(sum.now.paid, 0);
});

test('bad details are refused with the field named, and consent is required', async () => {
  const w = await world({ live: true });
  const r = await w.api('POST', '/api/v1/referrals', { partnerId: 'conbun', serviceId: 'online-vet' });
  const bad = await w.api('POST', '/api/v1/bookings', { referralId: r.json.referralId, animal: 'Dog', issue: 'x', name: 'A', phone: '123', consent: false });
  assert.equal(bad.statusCode, 422);
  for (const k of ['issue', 'name', 'phone', 'consent']) assert.ok(bad.json.problems[k], `${k} is named`);
  assert.equal((await w.api('POST', '/api/v1/bookings', Object.assign({ referralId: 'PFA-R-ZZZZZZZZZZ' }, visitor))).statusCode, 404);
});

test('signed events: signature, timestamp, replay, duplicates, order, unknown referral', async () => {
  const w = await world({ live: true });
  const b = await liveBooking(w);
  const send = await signer(w);
  const base = { pfaReferralId: b.referralId, externalBookingId: 'CB-77' };
  assert.equal((await send(Object.assign({ eventId: 'evt_1', type: 'payment.successful', amount: 199 }, base), { secret: 'not-the-secret' })).statusCode, 401);
  assert.equal((await send(Object.assign({ eventId: 'evt_1', type: 'payment.successful', amount: 199 }, base), { ts: Math.floor(NOW / 1000) - 4000 })).statusCode, 401, 'an old event cannot be replayed');
  assert.equal((await w.api('POST', '/api/v1/partners/conbun/webhooks', JSON.stringify(base), {})).statusCode, 401, 'unsigned is refused');
  assert.equal((await BOOK.load(w.db, b.bookingId)).payment.status, 'none', 'a refused event changes nothing');

  /* completed arrives before paid */
  const done = await send(Object.assign({ eventId: 'evt_2', type: 'service.completed', occurredAt: '2026-12-20T05:50:00Z' }, base));
  assert.equal(done.statusCode, 200);
  const pay = await send(Object.assign({ eventId: 'evt_1', type: 'payment.successful', amount: 199, occurredAt: '2026-12-20T05:40:00Z' }, base));
  assert.equal(pay.statusCode, 200);
  const again = await send(Object.assign({ eventId: 'evt_1', type: 'payment.successful', amount: 199 }, base));
  assert.equal(again.json.duplicate, true);
  const booking = await BOOK.load(w.db, b.bookingId);
  assert.equal(booking.status, 'fulfilled', 'the later state stands whatever the order');
  assert.equal(booking.payment.status, 'paid');
  assert.equal(booking.externalRef, 'CB-77');
  assert.equal(booking.verified, true);
  const ref = await ATT.get(w.db, b.referralId);
  assert.ok(ref.stages.payment_successful && ref.stages.service_fulfilled);
  const stages = (await ATT.timeline(w.db, b.referralId)).filter((e) => e.key === 'payment_successful');
  assert.equal(stages.length, 1, 'a stage is recorded once');
  assert.equal(stages[0].verified, true);

  const unknown = await send({ eventId: 'evt_9', type: 'booking.confirmed', pfaReferralId: 'PFA-R-ZZZZZZZZZZ', externalBookingId: 'CB-1' });
  assert.equal(unknown.statusCode, 202);
  assert.equal((await HOOKS.recent(w.db, 'conbun', 10)).find((e) => e.eventId === 'evt_9').state, 'failed', 'kept, for another try and for the portal');

  const sum = await INSIGHT.summary(w.db, { from: '2026-12-01', to: '2026-12-31', finance: true }, { now: NOW });
  assert.equal(sum.now.paid, 1);
  assert.equal(sum.now.fulfilled, 1);
  assert.equal(sum.now.value, 199);
});

test('another partner\u2019s secret cannot speak for this one', async () => {
  const w = await world({ live: true });
  const b = await liveBooking(w);
  await CAT.createPartner(w.db, { partnerId: 'petcare', name: 'PetCare' }, NOW);
  const other = await SECRETS.rotate(w.db, 'petcare', 'webhook', NOW);
  await SECRETS.rotate(w.db, 'conbun', 'webhook', NOW);
  const raw = JSON.stringify({ eventId: 'evt_x1', type: 'booking.confirmed', pfaReferralId: b.referralId, externalBookingId: 'P-1' });
  const ts = String(Math.floor(NOW / 1000));
  assert.equal((await w.api('POST', '/api/v1/partners/conbun/webhooks', raw, { 'x-pfa-timestamp': ts, 'x-pfa-signature': `v1=${HOOKS.sign(other.secret, ts, raw)}` })).statusCode, 401);
  /* and a partner cannot confirm a referral made for someone else */
  const mine = await w.api('POST', '/api/v1/partners/petcare/webhooks', raw, { 'x-pfa-timestamp': ts, 'x-pfa-signature': `v1=${HOOKS.sign(other.secret, ts, raw)}` });
  assert.notEqual(mine.statusCode, 200);
  assert.equal((await BOOK.load(w.db, b.bookingId)).status, 'handed_over');
});

test('secrets are sealed in the database and shown once', async () => {
  const w = await world();
  const made = await SECRETS.rotate(w.db, 'conbun', 'webhook', NOW);
  const stored = JSON.stringify((await w.db.collection(M.C.secrets).doc('conbun').get()).data());
  assert.ok(!stored.includes(made.secret), 'the secret is not stored in the clear');
  const told = await SECRETS.describe(w.db, 'conbun');
  assert.equal(told.webhook.last4, made.secret.slice(-4));
  assert.ok(!JSON.stringify(told).includes(made.secret));
  const next = await SECRETS.rotate(w.db, 'conbun', 'webhook', NOW + 1000);
  assert.deepEqual((await SECRETS.current(w.db, 'conbun', 'webhook', NOW + 2000)).sort(), [made.secret, next.secret].sort(), 'the one before works for a day');
  assert.deepEqual(await SECRETS.current(w.db, 'conbun', 'webhook', NOW + 25 * 3600000), [next.secret]);
  const rules = read('firestore.rules');
  for (const name of Object.values(M.C)) assert.match(rules, new RegExp(`match /${name}/\\{`), `browsers are shut out of ${name}`);
});

test('a stage the integration cannot report says so, never 0', async () => {
  const w = await world({ live: true, model: 'reconcile' });
  await liveBooking(w);
  const sum = await INSIGHT.summary(w.db, { from: '2026-12-01', to: '2026-12-31', partnerId: 'conbun' }, { now: NOW });
  assert.equal(sum.funnel.length, 16);
  const stage = (k) => sum.funnel.find((f) => f.key === k);
  for (const k of ['appointment_selected', 'payment_initiated']) {
    assert.equal(stage(k).reported, false, `${k} happens on the partner's pages`);
    assert.equal(stage(k).count, null);
    assert.ok(stage(k).why.length > 10);
  }
  assert.equal(stage('booking_initiated').count, 1);
  assert.equal(stage('booking_confirmed').verified, true);
  assert.equal(stage('booking_confirmed').count, 0, 'reportable, and none yet');
  const view = read('assets/channel-insight.js');
  assert.match(view, /Not reported/);
});

test('Model C: a booking report counts only referrals PFA issued to that partner, once', async () => {
  const w = await world({ live: true, model: 'reconcile' });
  const a = await liveBooking(w, 'units');
  const key = PREVIEW.make('conbun', NOW);
  await CAT.saveIntegration(w.db, 'conbun', { sandbox: true }, NOW);
  const trial = await w.api('POST', '/api/v1/referrals', { partnerId: 'conbun', serviceId: 'online-vet', preview: key });
  await CAT.saveIntegration(w.db, 'conbun', { sandbox: false }, NOW);
  const csv = `referral_id,booking_id,booking_status,payment_status,amount\n${a.referralId},CB-90,completed,paid,199\nPFA-R-AAAAAAAAAA,CB-91,confirmed,paid,199\n${trial.json.referralId},CB-92,confirmed,paid,199\nnot-a-ref,CB-93,confirmed,paid,199\n`;
  const run = await RECON.run(w.db, 'conbun', csv, 'ops@conbun.example', { now: NOW });
  assert.equal(run.rows, 4);
  assert.equal(run.matched, 1);
  assert.equal(run.updated, 1);
  assert.equal(run.rejected.length, 3);
  const booking = await BOOK.load(w.db, a.bookingId);
  assert.equal(booking.status, 'fulfilled');
  assert.equal(booking.payment.status, 'paid');
  const second = await RECON.run(w.db, 'conbun', csv, 'ops@conbun.example', { now: NOW });
  assert.equal(second.updated, 0, 'the same report twice changes nothing');
  await assert.rejects(RECON.run(w.db, 'conbun', 'a,b\n1,2\n', 'x', { now: NOW }), { code: 'BAD_COLUMNS' });
  const sum = await INSIGHT.summary(w.db, { from: '2026-12-01', to: '2026-12-31' }, { now: NOW });
  assert.equal(sum.now.paid, 1, 'no double counting');
});

test('switching off: gone from the site and the API at once, history kept, own booking still opens', async () => {
  const w = await world({ live: true });
  const b = await liveBooking(w);
  assert.deepEqual((await CAT.hidden(w.db, NOW)).pages, []);
  /* the service's own switch */
  await CAT.setServiceActive(w.db, 'conbun', 'online-vet', false, NOW);
  assert.equal((await w.api('GET', '/api/v1/partners/services')).json.services.length, 0);
  assert.equal((await w.api('POST', '/api/v1/referrals', { partnerId: 'conbun', serviceId: 'online-vet' })).statusCode, 409, 'the API refuses too, not only the page');
  const fresh = await w.api('POST', '/api/v1/bookings', Object.assign({ referralId: b.referralId }, visitor));
  assert.notEqual(fresh.statusCode, 200, 'a referral from before cannot be used to book after');
  assert.deepEqual((await CAT.hidden(w.db, NOW)).pages, ['online-vet']);
  await CAT.setServiceActive(w.db, 'conbun', 'online-vet', true, NOW);
  assert.equal((await w.api('GET', '/api/v1/partners/services')).json.services.length, 1, 'back on, with nothing redeployed');
  /* the master switch */
  await CAT.savePlacement(w.db, 'conbun', 'online-vet', { home: false }, NOW);
  await CAT.setPartnerStatus(w.db, 'conbun', 'suspended', 'contract review', NOW);
  assert.equal((await w.api('GET', '/api/v1/partners/services')).json.services.length, 0);
  assert.equal((await w.api('POST', '/api/v1/referrals', { partnerId: 'conbun', serviceId: 'online-vet' })).statusCode, 409);
  const own = await w.api('GET', `/api/v1/bookings/${b.bookingId}?key=${b.key}`);
  assert.equal(own.statusCode, 200, 'a booking already made still opens');
  assert.equal((await w.api('GET', `/api/v1/bookings/${b.bookingId}?key=wrong`)).statusCode, 404);
  assert.ok(await ATT.get(w.db, b.referralId), 'history stays');
  assert.equal((await CAT.getService(w.db, 'conbun', 'online-vet')).active, true, 'the service\u2019s own switch is left as it was');
  assert.equal((await CAT.getPlacement(w.db, 'conbun', 'online-vet')).home, false, 'and so is where it shows');
  await CAT.setPartnerStatus(w.db, 'conbun', 'active', '', NOW);
  const back = await CAT.hidden(w.db, NOW);
  assert.deepEqual(back.pages, []);
  assert.equal((await w.api('GET', '/api/v1/partners/services')).json.services[0].placement.home, false, 'the home page placement is still off, so its card there stays empty');
  assert.deepEqual(back.quiet, [{ page: 'online-vet', nav: true, header: true }]);
});

test('the website\u2019s visibility answer carries the partner switches, and hides when it cannot tell', async () => {
  const V = require('../lib/site-visibility');
  const w = await world();
  V.forget();
  const closed = await V.publicState({ getDb: () => w.db, now: () => NOW, partners: CAT.hidden });
  assert.ok(closed.pages.includes('online-vet'));
  V.forget();
  const unset = await V.publicState({ getDb: () => memoryFirestore(), now: () => NOW });
  assert.ok(unset.pages.includes('online-vet'), 'before any partner is set up, the page is hidden too');
  assert.deepEqual(unset.partners, []);
  V.forget();
  const broken = await V.publicState({ getDb: () => w.db, now: () => NOW, partners: async () => { throw new Error('down'); } });
  assert.ok(broken.pages.includes('online-vet'), 'unreadable means hidden, never shown');
  const live = await world({ live: true });
  V.forget();
  const open = await V.publicState({ getDb: () => live.db, now: () => NOW, partners: CAT.hidden });
  assert.ok(!open.pages.includes('online-vet'));
  assert.deepEqual(open.partners, [{ page: 'online-vet', nav: true, header: true }]);
  V.forget();
});

test('the browser side: a partner page answers for itself, and the two lists of partner pages agree', () => {
  /* hidden until the server says open, in a real page: test/site-visibility-page.test.js */
  const sandbox = { localStorage: { getItem: () => null, setItem() {} } };
  new Function('root', read('assets/site-visibility.js').replace(/\}\(this\)\);\s*$/, '}(root));'))(sandbox);
  const V = sandbox.PFA_VISIBILITY;
  const plan = V.plan({ pages: ['online-vet'], modules: [] }, 'online-vet');
  assert.equal(plan.gone, false, 'the page answers for itself, so a booking already made can still be opened');
  assert.match(plan.css, /online-vet\.html/, 'while every link to it is hidden');
  assert.equal(V.plan({ pages: ['units'], modules: [] }, 'units').gone, true, 'any other hidden page is still replaced by the notice');
  assert.deepEqual(Object.keys(V.PARTNER), require('../lib/site-visibility').PARTNER_PAGES, 'the two lists are the same');
  assert.match(read('assets/chrome.js'), /partnerMenus\(data\.partners\)/, 'the menu switch is applied when the answer comes');
});

test('the panel: every change is in the audit log, viewers cannot change, finance is separate', async () => {
  const w = await world();
  const log = [];
  const as = (who) => caller(ADMIN.createHandler({ getDb: () => w.db, now: () => NOW, requireAdmin: async () => who, audit: async (actor, entry) => { log.push(Object.assign({ by: actor.email }, entry)); } }));
  const boss = as({ role: 'super', email: 'boss@pfa.test', uid: 'u1' });
  const manager = as({ role: 'admin', email: 'pm@pfa.test', uid: 'u2', modules: ['channels', 'channelsmanage'] });
  const viewer = as({ role: 'admin', email: 'view@pfa.test', uid: 'u3', modules: ['channels'] });
  const money = as({ role: 'admin', email: 'fin@pfa.test', uid: 'u4', modules: ['channels', 'channelsfinance'] });
  const stranger = as({ role: 'admin', email: 'x@pfa.test', uid: 'u5', modules: ['shop'] });

  assert.equal((await stranger('GET', '/api/admin/channel-partners')).statusCode, 403);
  const listing = await viewer('GET', '/api/admin/channel-partners');
  assert.equal(listing.json.role.label, 'PFA Analytics Viewer');
  assert.equal(listing.json.partners[0].partner.partnerId, 'conbun');
  assert.equal((await viewer('POST', '/api/admin/channel-partners', { action: 'status', partnerId: 'conbun', status: 'active' })).statusCode, 403, 'a viewer looks, and cannot switch');
  assert.equal((await CAT.getPartner(w.db, 'conbun')).status, 'draft');

  await manager('POST', '/api/admin/channel-partners', { action: 'service', partnerId: 'conbun', service: { serviceId: 'online-vet', confirmed: true } });
  await manager('POST', '/api/admin/channel-partners', { action: 'service-switch', partnerId: 'conbun', serviceId: 'online-vet', active: true, reason: 'launch' });
  const on = await manager('POST', '/api/admin/channel-partners', { action: 'status', partnerId: 'conbun', status: 'active', reason: 'agreement signed' });
  assert.equal(on.statusCode, 200);
  const row = on.json.partners[0].services[0];
  assert.equal(row.open, true, 'both switches on: on the website');
  const status = log.find((e) => e.action === 'partner-status');
  assert.equal(status.by, 'pm@pfa.test');
  assert.match(status.detail, /draft to active/);
  assert.match(status.detail, /agreement signed/);
  assert.match(log.find((e) => e.action === 'service-status').detail, /off to on/);

  /* money */
  const hiddenMoney = await manager('GET', '/api/admin/channel-partners?view=partner&id=conbun');
  assert.equal(hiddenMoney.json.agreement.hidden, true, 'a Partner Manager does not see the commercial arrangement');
  assert.equal((await manager('POST', '/api/admin/channel-partners', { action: 'agreement', partnerId: 'conbun', agreement: { type: 'per_booking', amount: 20 } })).statusCode, 403);
  assert.equal((await money('POST', '/api/admin/channel-partners', { action: 'agreement', partnerId: 'conbun', agreement: { type: 'per_booking', amount: 20, enabled: true } })).statusCode, 403, 'only a super administrator approves');
  assert.equal((await CAT.getAgreement(w.db, 'conbun')).enabled, false, 'commercial terms are off by default');
  const approved = await boss('POST', '/api/admin/channel-partners', { action: 'agreement', partnerId: 'conbun', agreement: { type: 'per_booking', amount: 20, enabled: true } });
  assert.equal(approved.json.agreement.enabled, true);
  assert.equal(approved.json.agreement.approvedBy, 'boss@pfa.test');

  /* a secret is shown once, and not in the log */
  const secret = await manager('POST', '/api/admin/channel-partners', { action: 'secret', partnerId: 'conbun', kind: 'webhook' });
  assert.match(secret.json.shownOnce, /.{20,}/);
  assert.ok(!JSON.stringify(log).includes(secret.json.shownOnce));
  assert.ok(!JSON.stringify((await manager('GET', '/api/admin/channel-partners?view=partner&id=conbun')).json).includes(secret.json.shownOnce));

  const added = await manager('POST', '/api/admin/channel-partners', { action: 'create', partner: { partnerId: 'petcare', name: 'PetCare Labs' } });
  assert.equal(added.json.created, 'petcare');
  assert.equal(added.json.partners.length, 2);
  assert.equal((await manager('POST', '/api/admin/channel-partners', { action: 'create', partner: { partnerId: 'petcare', name: 'Again' } })).statusCode, 422);
  const preview = await manager('POST', '/api/admin/channel-partners', { action: 'preview', partnerId: 'conbun', serviceId: 'online-vet' });
  assert.match(preview.json.url, /\/online-vet\?preview=[A-Za-z0-9_-]{32}$/);
  const csv = await viewer('GET', '/api/admin/channel-partners?view=export');
  assert.match(csv.headers['content-type'], /text\/csv/);
  assert.ok(!/Booking value/.test(csv.text), 'no money in a viewer\u2019s file');
  assert.match((await money('GET', '/api/admin/channel-partners?view=export')).text, /Booking value/);
});

test('the partner portal: its own data only, and never a visitor\u2019s contact details', async () => {
  const w = await world({ live: true });
  const b = await liveBooking(w);
  /* a second partner with a referral of its own */
  await CAT.createPartner(w.db, { partnerId: 'petcare', name: 'PetCare' }, NOW);
  await CAT.saveService(w.db, 'petcare', { serviceId: 'lab-tests', name: 'Lab tests', page: 'lab-tests', confirmed: true, handover: 'https://petcare.example/' }, NOW);
  await CAT.setServiceActive(w.db, 'petcare', 'lab-tests', true, NOW);
  await CAT.setPartnerStatus(w.db, 'petcare', 'active', '', NOW);
  await CAT.saveIntegration(w.db, 'petcare', { sandbox: false }, NOW);
  const theirs = await w.api('POST', '/api/v1/referrals', { partnerId: 'petcare', serviceId: 'lab-tests', visitorId: 'visitor-other-0001' });
  assert.equal(theirs.statusCode, 200);

  const log = [];
  const as = (partnerId, role) => caller(PORTAL.createHandler({ getDb: () => w.db, now: () => NOW, audit: async (actor, entry) => { log.push(Object.assign({ by: actor.email }, entry)); },
    requirePartner: async (request, response, need) => {
      const can = M.PARTNER_ROLES[role];
      if (need && !can[need]) { response.statusCode = 403; response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ code: 'NOT_ALLOWED' })); return null; }
      return { uid: `u-${partnerId}`, email: `${role}@${partnerId}.example`, name: 'P', role, can, partner: await CAT.getPartner(w.db, partnerId) };
    } }));
  const conbun = as('conbun', 'admin');
  const list = await conbun('GET', '/api/partner/portal?view=referrals&partner=petcare&partnerId=petcare');
  assert.deepEqual(list.json.rows.map((r) => r.referralId), [b.referralId], 'asking for another partner by name changes nothing');
  assert.equal((await conbun('GET', `/api/partner/portal?view=referral&ref=${theirs.json.referralId}`)).statusCode, 404, 'another partner\u2019s referral is not there at all');
  const one = await conbun('GET', `/api/partner/portal?view=referral&ref=${b.referralId}`);
  assert.equal(one.statusCode, 200);
  const everything = JSON.stringify(one.json) + JSON.stringify(list.json) + (await conbun('GET', '/api/partner/portal?view=export')).text + JSON.stringify((await conbun('GET', '/api/partner/portal?view=overview')).json);
  for (const secret of [visitor.name, visitor.phone, visitor.email]) assert.ok(!everything.includes(secret), 'no name, phone or email reaches the partner');
  assert.ok(!everything.includes('petcare'), 'and nothing of the other partner');

  const viewer = as('conbun', 'viewer');
  assert.equal((await viewer('POST', '/api/partner/portal', { action: 'secret' })).statusCode, 403);
  assert.equal((await viewer('POST', '/api/partner/portal', { action: 'import', csv: 'x' })).statusCode, 403);
  const made = await conbun('POST', '/api/partner/portal', { action: 'secret' });
  assert.match(made.json.shownOnce, /.{20,}/);
  assert.match(log.find((e) => e.action === 'secret-rotate').detail, /admin@conbun\.example/, 'what a partner does is in PFA\u2019s log under its own name');

  /* the signature tester reads an event and records nothing */
  const raw = JSON.stringify({ eventId: 'evt_t1', type: 'booking.confirmed', referralId: b.referralId, externalBookingId: 'CB-5' });
  const ts = String(Math.floor(NOW / 1000));
  const ok = await conbun('POST', '/api/partner/portal', { action: 'test', timestamp: ts, signature: `v1=${HOOKS.sign(made.json.shownOnce, ts, raw)}`, body: raw });
  assert.equal(ok.json.ok, true);
  assert.equal(ok.json.referralFound, true);
  assert.equal((await conbun('POST', '/api/partner/portal', { action: 'test', timestamp: ts, signature: 'v1=' + '0'.repeat(64), body: raw })).json.ok, false);
  assert.equal((await BOOK.load(w.db, b.bookingId)).status, 'handed_over', 'a test changes nothing');
  assert.equal((await HOOKS.recent(w.db, 'conbun', 10)).length, 0);
});

test('the real portal guard takes the partner from the account, never from the request', async () => {
  const w = await world({ live: true });
  const keep = ACCESS.verify;
  const refuse = () => { const out = { statusCode: 200, setHeader() {}, getHeader() {}, end(t) { out.body = t; } }; return out; };
  const request = { method: 'GET', headers: { authorization: 'Bearer t' }, query: { partner: 'conbun' }, socket: { remoteAddress: '10.9.9.9' } };
  try {
    ACCESS.verify = async () => ({ uid: 'u9', email: 'a@nowhere.example', claims: {} });
    assert.equal(await ACCESS.requirePartner(request, refuse(), 'analytics', w.db), null, 'no claim, no partner');
    ACCESS.verify = async () => ({ uid: 'u9', email: 'a@conbun.example', claims: { partner: 'conbun', partnerRole: 'admin' } });
    assert.equal(await ACCESS.requirePartner(request, refuse(), 'analytics', w.db), null, 'a claim with no record behind it is refused');
    await w.db.collection(M.C.users).doc('u9').set({ uid: 'u9', email: 'a@conbun.example', partnerId: 'conbun', role: 'viewer', active: true });
    const who = await ACCESS.requirePartner(request, refuse(), 'analytics', w.db);
    assert.equal(who.partner.partnerId, 'conbun');
    assert.equal(who.role, 'viewer', 'the record decides the role');
    assert.equal(await ACCESS.requirePartner(request, refuse(), 'integration', w.db), null);
    await w.db.collection(M.C.users).doc('u9').set({ uid: 'u9', email: 'a@conbun.example', partnerId: 'petcare', role: 'admin', active: true });
    assert.equal(await ACCESS.requirePartner(request, refuse(), 'analytics', w.db), null, 'a record for another partner does not agree with the claim');
  } finally { ACCESS.verify = keep; }
});

test('retention: a journey left unfinished is marked, and contact details are removed in time', async () => {
  const w = await world({ live: true });
  const b = await liveBooking(w);
  await BOOK.tidy(w.db, { now: NOW + 3 * 3600000 });
  assert.ok(!((await ATT.get(w.db, b.referralId)).side || {}).booking_abandoned, 'handed to the partner is not "left unfinished": only the partner knows what came of it');
  /* one that stopped before the partner, waiting for a payment that never came */
  const stuck = await liveBooking(w);
  await w.db.collection(M.C.bookings).doc(stuck.bookingId).set(Object.assign({}, await BOOK.load(w.db, stuck.bookingId), { status: 'pending_payment' }));
  await BOOK.tidy(w.db, { now: NOW + 3 * 3600000 });
  assert.ok(((await ATT.get(w.db, stuck.referralId)).side || {}).booking_abandoned, 'no word for two hours: left unfinished');
  assert.equal((await INSIGHT.summary(w.db, { from: '2026-12-01', to: '2026-12-31' }, { now: NOW })).now.abandoned, 1);
  await BOOK.tidy(w.db, { now: NOW + (BOOK.KEEP_CONTACT_DAYS + 1) * 86400000 });
  const later = await BOOK.load(w.db, b.bookingId);
  assert.ok(!JSON.stringify(later).includes(visitor.phone), 'the phone number is gone');
  assert.ok(!JSON.stringify(later).includes(visitor.name));
  assert.ok(await ATT.get(w.db, b.referralId), 'the anonymous referral stays for the numbers');
});

test('Model A against the mock partner API: booked, paid and delivered through the partner\u2019s own answers', async () => {
  const mock = require('../tools/mock-partner-api.js');
  const server = mock.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const viaMock = (url, init) => fetch(String(url).replace('https://api.mock-partner.test', `http://127.0.0.1:${port}`), init);
  try {
    const w = await world({ live: true, model: 'native' });
    await CAT.saveIntegration(w.db, 'conbun', { baseUrl: 'https://api.mock-partner.test', endpoints: { availability: '/pfa/availability', createBooking: '/pfa/bookings', bookingStatus: '/pfa/bookings/{bookingId}', paymentStatus: '/pfa/bookings/{bookingId}/payment', fulfilmentStatus: '/pfa/bookings/{bookingId}/fulfilment' } }, NOW);
    const ref = await ATT.start(w.db, { partnerId: 'conbun', serviceId: 'online-vet', visitorId: 'visitor-native-001' }, { headers: {} }, { now: NOW });
    const made = await BOOK.create(w.db, Object.assign({ referralId: ref.referralId }, visitor), { headers: {} }, { now: NOW, fetch: viaMock });
    assert.match(made.booking.bookingId, M.BOOKING);
    assert.equal(made.booking.status, 'pending_payment');
    assert.match(made.next.payment.url, /^https:\/\/mock-partner\.example\/pay\/MOCK-/, 'the visitor pays on the partner\u2019s page');
    const stored = await BOOK.load(w.db, made.booking.bookingId);
    assert.match(stored.externalRef, /^MOCK-/);
    await new Promise((r) => setTimeout(r, 2300));
    const synced = await BOOK.sync(w.db, made.booking.bookingId, { now: NOW + 3000, fetch: viaMock });
    assert.equal(synced.payment.status, 'paid');
    assert.equal(synced.verified, true);
    assert.ok((await ATT.get(w.db, ref.referralId)).stages.payment_successful);
    assert.equal((await CAT.getIntegration(w.db, 'conbun')).health.state, 'ok');
  } finally { server.close(); }
});

test('the public API is limited per caller', async () => {
  const w = await world({ live: true });
  let last;
  for (let i = 0; i <= V1.LIMITS.referrals; i += 1) last = await w.api('POST', '/api/v1/referrals', { partnerId: 'conbun', serviceId: 'online-vet' });
  assert.equal(last.statusCode, 429);
  V1.resetLimits();
});

test('a failing partner is recorded as a failure, and the visitor is told they were not charged', async () => {
  const w = await world({ live: true, model: 'native' });
  await CAT.saveIntegration(w.db, 'conbun', { baseUrl: 'https://api.mock-partner.test', endpoints: { createBooking: '/pfa/bookings' } }, NOW);
  const ref = await ATT.start(w.db, { partnerId: 'conbun', serviceId: 'online-vet' }, { headers: {} }, { now: NOW });
  const down = async () => ({ ok: false, status: 503, json: async () => ({}) });
  await assert.rejects(BOOK.create(w.db, Object.assign({ referralId: ref.referralId }, visitor), { headers: {} }, { now: NOW, fetch: down }), /not been charged/);
  assert.equal(((await ATT.get(w.db, ref.referralId)).side || {}).integration_failed, 1);
  assert.equal((await CAT.getIntegration(w.db, 'conbun')).health.state, 'degraded');
  const errors = await w.db.collection(M.C.errors).where('partnerId', '==', 'conbun').get();
  assert.equal(errors.docs.length, 1);
});

test('the public page carries nothing of the partner: it all comes from the panel', () => {
  const html = read('online-vet.html');
  const js = read('assets/online-vet.js');
  for (const text of [html, js, read('assets/partner-cards.js')]) {
    assert.ok(!/conbun/i.test(text), 'no partner is named in the page');
    assert.ok(!/\b199\b/.test(text), 'and no price');
  }
  assert.match(html, /assets\/online-vet\.js/);
  assert.match(html, /<main class="ov" id="ovApp"/);
  assert.match(js, /partners\/services\?page=/);
  assert.match(js, /referrals\/events/);
  assert.match(js, /PFA does not charge/);
  assert.ok(!/marquee/i.test(html + js + read('assets/online-vet.css')), 'no marquee');
  assert.match(read('assets/online-vet.css'), /\.ov-btn\{[^}]*border-radius:0/, 'sharp-edged buttons');
  for (const page of ['index.html', 'units.html']) {
    const card = read(page).match(/<div class="pcard"[^>]*><\/div>/);
    assert.ok(card, `${page}: the card is in the page empty, so search and the chat find nothing of a service that is off`);
    assert.match(card[0], / hidden>/, `${page}: and hidden until the service is known to be open`);
    assert.match(card[0], /id="partner-online-vet"/);
    assert.match(read(page), /assets\/partner-cards\.js/);
  }
  assert.match(read('assets/chrome-header.html'), /CURRENT:online-vet\.html\|Online vet consultation/);
});

test('the panel and the portal are wired, and the partner kit is there', () => {
  const admin = read('admin.html');
  assert.match(admin, /data-tab="channels">Channel Partners</);
  assert.match(admin, /data-pane="channels"/);
  assert.match(admin, /assets\/admin-channels\.js/);
  assert.match(admin, /window\.PFAChannels && window\.PFAChannels\.pane\(\)/);
  const mods = require('../lib/admin-modules');
  const keys = (mods.MODULES || mods.modules || []).map((m) => m.key);
  for (const k of ['channels', 'channelsmanage', 'channelsfinance']) assert.ok(keys.includes(k), `${k} can be given to an admin`);
  const portal = read('partner-portal/index.html');
  assert.match(portal, /noindex/);
  assert.match(portal, /assets\/partner-portal\.js/);
  assert.match(read('robots.txt'), /Disallow: \/partner-portal\//);
  assert.ok(!/partner=|partnerId/.test(read('assets/partner-portal.js').replace(/\/\*[\s\S]*?\*\//g, '')), 'the portal never sends a partner id');
  const spec = read('partner-kit/openapi.yaml');
  for (const p of ['/partners/{partnerId}/webhooks', '/referrals', '/referrals/events', '/partners/services', '/partners/referrals', '/partners/analytics', '/bookings/{bookingId}']) assert.ok(spec.includes(`  ${p}:`), `the specification covers ${p}`);
  assert.match(spec, /PROPOSED/);
  JSON.parse(read('partner-kit/pfa-partner-api.postman_collection.json'));
  assert.match(read('partner-kit/index.html'), /X-PFA-Signature/);
  assert.match(read('.env.example'), /PFA_PARTNER_KEY/);
  const routes = read('api/index.js');
  for (const r of ['admin/channel-partners', 'partner/portal', 'channel/v1']) assert.ok(routes.includes(`'${r}'`), `${r} is routed`);
});

test('nothing new carries a long dash, and every new screen wraps its text', () => {
  const files = ['online-vet.html', 'assets/online-vet.js', 'assets/online-vet.css', 'assets/partner-cards.js', 'assets/partner-cards.css', 'assets/channel-insight.js', 'assets/admin-channels.js', 'assets/partner-portal.js', 'assets/partner-portal.css',
    'partner-portal/index.html', 'partner-kit/index.html', 'partner-kit/openapi.yaml', 'partner-kit/pfa-partner-api.postman_collection.json', 'tools/mock-partner-api.js', 'CHANNEL-PARTNERS.md',
    'lib/routes/channel/v1.js', 'lib/routes/admin/channel-partners.js', 'lib/routes/partner-portal.js'].concat(fs.readdirSync(path.join(ROOT, 'lib/channel')).filter((f) => f.endsWith('.js')).map((f) => `lib/channel/${f}`), fs.readdirSync(path.join(ROOT, 'lib/channel/adapters')).map((f) => `lib/channel/adapters/${f}`));
  for (const f of files) {
    const text = f === 'online-vet.html' ? read(f).slice(read(f).indexOf('<main')) .split('<footer')[0] : read(f);
    assert.ok(!/[\u2013\u2014\u2015]|&mdash;|&ndash;/.test(text), `${f} has no long dash`);
  }
  assert.match(read('assets/admin-channels.js'), /overflow-wrap:anywhere/);
  assert.match(read('assets/channel-insight.js'), /overflow-x:auto/);
});
