'use strict';

/* Online vet consultation, when things go wrong (owner, 20 Dec 2026: "can
   we actually manage to not give name and number to conbun. just 1 consult
   id? ... manage edge case, unhappy paths etc like swiggy"). Everything runs
   on the in-memory database against a stand-in partner; nothing reaches a
   partner, a mailbox or the network. */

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
const V1 = require('../lib/routes/channel/v1.js')._private;

const NOW = Date.parse('2026-12-20T06:00:00Z');
const MIN = 60000;
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const visitor = { animal: 'Dog', issue: 'My dog has been limping since this morning.', name: 'Asha Rao', phone: '9812345678', email: 'asha@example.com', consent: true };

function caller(handler) {
  return (method, url, body) => new Promise((resolve, reject) => {
    const u = new URL(url, 'https://pfa.test');
    const out = { statusCode: 200 };
    const response = {
      setHeader() {}, getHeader() {},
      end(text) { out.text = text || ''; try { out.json = JSON.parse(out.text); } catch (_) { out.json = null; } out.statusCode = response.statusCode; resolve(out); },
      statusCode: 200
    };
    const request = { method, url: u.pathname + u.search, query: Object.fromEntries(u.searchParams), body,
      headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 14) Mobile', 'x-forwarded-for': `10.0.1.${Math.floor(Math.random() * 200) + 1}` }, socket: { remoteAddress: '10.0.1.9' }, on() {} };
    Promise.resolve(handler(request, response)).catch(reject);
  });
}

/* A live Model A partner (booked on PFA's page) that answers from `said`,
   and records every call it is sent, so what reaches it can be checked. */
async function world(opts) {
  const o = opts || {};
  const db = memoryFirestore();
  V1.resetLimits();
  await CAT.seed(db, NOW);
  await CAT.saveService(db, 'conbun', { serviceId: 'online-vet', confirmed: true, handover: 'https://conbun.com/' }, NOW);
  await CAT.setServiceActive(db, 'conbun', 'online-vet', true, NOW);
  await CAT.setPartnerStatus(db, 'conbun', 'active', '', NOW);
  await CAT.saveIntegration(db, 'conbun', { sandbox: false, baseUrl: 'https://api.partner.test', endpoints: { createBooking: '/b', bookingStatus: '/b/{bookingId}', paymentStatus: '/b/{bookingId}/pay', fulfilmentStatus: '/b/{bookingId}/f', refundStatus: '/b/{bookingId}/r' } }, NOW);
  await CAT.updatePartner(db, 'conbun', { model: 'native', support: 'support@conbun.example' }, NOW);
  const said = { payment: 'initiated', booking: 'pending_payment', refund: 'none', down: false };
  const sent = [];
  let n = 0;
  const fetch = async (url, init) => {
    const u = String(url);
    sent.push({ url: u, body: init && init.body ? JSON.parse(init.body) : null });
    if (said.down) return { ok: false, status: 503, json: async () => ({}) };
    const reply = (x) => ({ ok: true, status: 200, json: async () => x });
    if (/\/b$/.test(u.split('?')[0])) { n += 1; return reply({ externalRef: `CB-${n}`, status: 'pending_payment', payment: { url: `https://pay.partner.test/${n}`, amount: 199 } }); }
    if (/\/pay(\?|$)/.test(u)) return reply({ status: said.payment, amount: 199 });
    if (/\/f(\?|$)/.test(u)) return reply({ status: said.fulfil || 'waiting' });
    if (/\/r(\?|$)/.test(u)) return reply({ status: said.refund });
    return reply({ status: said.booking });
  };
  const mails = [];
  const send = async (m) => { mails.push(m); return { sent: true }; };
  let clock = NOW;
  const api = caller(V1.createHandler({ getDb: () => db, now: () => clock, fetch, send }));
  return { db, api, said, sent, mails, send, fetch, at: (ms) => { clock = ms; }, now: () => clock, deps: () => ({ now: clock, fetch, send }), o };
}
async function journey(w) {
  const r = await w.api('POST', '/api/v1/referrals', { partnerId: 'conbun', serviceId: 'online-vet', visitorId: 'visitor-unhappy-01', sessionId: 'session-unhappy-01', placement: 'page' });
  assert.equal(r.statusCode, 200);
  return r.json.referralId;
}
async function book(w, extra) {
  const referralId = await journey(w);
  const b = await w.api('POST', '/api/v1/bookings', Object.assign({ referralId, attempt: 'attempt-token-0000000001' }, visitor, extra || {}));
  return Object.assign({ referralId }, b);
}
const all = async (db) => (await db.collection(M.C.bookings).get()).docs.map((d) => d.data());

test('only the consult id, the animal and the issue reach the partner: never the name, mobile or email', async () => {
  const w = await world();
  const b = await book(w);
  assert.equal(b.statusCode, 200);
  const create = w.sent.find((x) => /\/b$/.test(x.url.split('?')[0]));
  assert.ok(create, 'the partner was asked to take the booking');
  const body = JSON.stringify(create.body);
  for (const own of [visitor.name, visitor.phone, visitor.email, 'Asha']) assert.ok(!body.includes(own), `the partner was not given "${own}"`);
  assert.deepEqual(Object.keys(create.body).sort(), ['animalType', 'issue', 'pfaBookingId', 'pfaReferralId', 'returnUrl', 'serviceId']);
  for (const x of w.sent) assert.ok(![visitor.phone, visitor.email].some((v) => x.url.includes(v)), 'nor on any address PFA calls');
  assert.equal(b.json.next.payment.url, 'https://pay.partner.test/1');
  assert.equal(b.json.booking.links.payment, 'https://pay.partner.test/1', 'the way to pay is kept, so a reload can still pay');
});

test('a double tap or a lost answer gets the same booking back, never a second one', async () => {
  const w = await world();
  const first = await book(w);
  const again = await w.api('POST', '/api/v1/bookings', Object.assign({ referralId: first.referralId, attempt: 'attempt-token-0000000001' }, visitor));
  assert.equal(again.statusCode, 200);
  assert.equal(again.json.again, true);
  assert.equal(again.json.booking.bookingId, first.json.booking.bookingId);
  assert.notEqual(again.json.key, first.json.key, 'a fresh key');
  assert.equal((await all(w.db)).length, 1, 'one booking');
  for (const key of [first.json.key, again.json.key]) assert.equal((await w.api('GET', `/api/v1/bookings/${first.json.booking.bookingId}?key=${key}`)).statusCode, 200, 'both keys open it');
  const other = await w.api('POST', '/api/v1/bookings', Object.assign({ referralId: first.referralId, attempt: 'a-different-attempt-00001' }, visitor));
  assert.equal(other.json.code, 'ALREADY_BOOKED', 'a different press on a booked journey is told so; the page starts a fresh journey');
});

test('the partner could not take it: nothing charged, and trying again on the same journey works', async () => {
  const w = await world();
  w.said.down = true;
  const failed = await book(w);
  assert.equal(failed.statusCode, 502);
  assert.equal(failed.json.code, 'PARTNER_FAILED');
  assert.match(failed.json.message, /not been charged/);
  w.said.down = false;
  const retry = await w.api('POST', '/api/v1/bookings', Object.assign({ referralId: failed.referralId, attempt: 'attempt-token-0000000001' }, visitor));
  assert.equal(retry.statusCode, 200, 'the retry goes through');
  const ref = await ATT.get(w.db, failed.referralId);
  assert.equal(ref.bookingId, retry.json.booking.bookingId, 'the journey points at the booking going ahead');
  assert.deepEqual((await all(w.db)).map((b) => b.status).sort(), ['failed', 'pending_payment']);
});

test('one paid consultation not yet held per number: told, and another can still be booked for a different animal', async () => {
  const w = await world();
  const first = await book(w);
  await BOOK.apply(w.db, first.json.booking.bookingId, { paymentStatus: 'paid', status: 'confirmed', amount: 199 }, 'partner', w.deps());
  const second = await book(w, { attempt: 'attempt-token-0000000002' });
  assert.equal(second.statusCode, 409);
  assert.equal(second.json.code, 'OPEN_PAID');
  assert.equal(second.json.ending, first.referralId.slice(-4));
  const another = await w.api('POST', '/api/v1/bookings', Object.assign({ referralId: second.referralId, attempt: 'attempt-token-0000000003', another: true }, visitor));
  assert.equal(another.statusCode, 200);
});

test('Check my booking: the reference and the mobile open it from any phone; wrong tries lock it', async () => {
  const w = await world();
  const b = await book(w);
  const found = await w.api('POST', '/api/v1/bookings/find', { reference: b.referralId.toLowerCase(), phone: '+91 98123 45678' });
  assert.equal(found.statusCode, 200);
  assert.equal(found.json.bookingId, b.json.booking.bookingId);
  assert.equal((await w.api('GET', `/api/v1/bookings/${found.json.bookingId}?key=${found.json.key}`)).statusCode, 200);
  const wrong = await w.api('POST', '/api/v1/bookings/find', { reference: b.referralId, phone: '9000000000' });
  const nothing = await w.api('POST', '/api/v1/bookings/find', { reference: 'PFA-R-ABCDEFGH23', phone: visitor.phone });
  assert.equal(wrong.json.message, nothing.json.message, 'a wrong number and a reference that does not exist read the same');
  for (let i = 1; i < BOOK.FIND_TRIES; i += 1) await w.api('POST', '/api/v1/bookings/find', { reference: b.referralId, phone: '9000000000' });
  const locked = await w.api('POST', '/api/v1/bookings/find', { reference: b.referralId, phone: visitor.phone });
  assert.equal(locked.statusCode, 423, 'locked after a few wrong numbers, even for the right one');
  w.at(NOW + 31 * MIN);
  assert.equal((await w.api('POST', '/api/v1/bookings/find', { reference: b.referralId, phone: visitor.phone })).statusCode, 200, 'and open again half an hour later');
});

test('paid on the partner\u2019s page with no answer: PFA is told once after half an hour, and it clears itself when the partner answers', async () => {
  const w = await world();
  const b = await book(w);
  const id = b.json.booking.bookingId;
  const paying = await w.api('POST', `/api/v1/bookings/${id}/paying`, { key: b.json.key });
  assert.equal(paying.statusCode, 200);
  assert.ok(paying.json.booking.payStartedAt);
  w.at(NOW + 10 * MIN);
  await BOOK.tidy(w.db, w.deps());
  assert.equal(w.mails.length, 0, 'not before half an hour');
  w.at(NOW + 31 * MIN);
  const t = await BOOK.tidy(w.db, w.deps());
  assert.equal(t.attention, 1);
  const alerts = w.mails.filter((m) => m.template === 'consult_attention');
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].payload.kind, 'payment_unconfirmed');
  assert.equal(alerts[0].payload.phone, visitor.phone, 'PFA sees who to call back');
  w.at(NOW + 41 * MIN);
  await BOOK.tidy(w.db, w.deps());
  assert.equal(w.mails.filter((m) => m.template === 'consult_attention').length, 1, 'never a second alert for the same thing');
  assert.equal((await BOOK.attention(w.db)).length, 1, 'it is under Needs attention');
  w.said.payment = 'paid'; w.said.booking = 'confirmed';
  await BOOK.sync(w.db, id, w.deps());
  assert.equal((await BOOK.attention(w.db)).length, 0, 'the partner\u2019s answer clears it');
});

test('Help: what the partner can answer is answered at once; the rest reaches PFA once, with who to call', async () => {
  const w = await world();
  const b = await book(w);
  const id = b.json.booking.bookingId;
  w.said.payment = 'paid'; w.said.booking = 'confirmed';
  const settled = await w.api('POST', `/api/v1/bookings/${id}/help`, { key: b.json.key, kind: 'not_booked', note: 'Money went.' });
  assert.equal(settled.statusCode, 200);
  assert.equal(settled.json.outcome, 'confirmed', 'the partner has since confirmed it: said there and then');
  assert.equal(w.mails.length, 0, 'nobody at PFA needs to look');
  assert.equal((await BOOK.attention(w.db)).length, 0);

  const w2 = await world();
  const c = await book(w2);
  const open = await w2.api('POST', `/api/v1/bookings/${c.json.booking.bookingId}/help`, { key: c.json.key, kind: 'not_booked', note: 'UPI says debited at 5:10 pm.' });
  assert.equal(open.json.outcome, 'checking');
  assert.match(open.json.help.helpId, /^PFA-H-/);
  const alert = w2.mails.filter((m) => m.template === 'consult_attention');
  assert.equal(alert.length, 1);
  assert.equal(alert[0].payload.note, 'UPI says debited at 5:10 pm.');
  const rows = await BOOK.attention(w2.db);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, 'help');
  const twice = await w2.api('POST', `/api/v1/bookings/${c.json.booking.bookingId}/help`, { key: c.json.key, kind: 'not_booked' });
  assert.equal(twice.json.help.helpId, open.json.help.helpId, 'pressed twice: the same request');
  assert.equal(w2.mails.filter((m) => m.template === 'consult_attention').length, 1);
  assert.equal((await w2.api('POST', `/api/v1/bookings/${c.json.booking.bookingId}/help`, { key: 'wrong-key', kind: 'other' })).statusCode, 404, 'only with the booking\u2019s own key');
  assert.equal((await w2.api('POST', `/api/v1/bookings/${c.json.booking.bookingId}/help`, { key: c.json.key, kind: 'free text' })).statusCode, 422);
  await BOOK.resolveAttention(w2.db, c.json.booking.bookingId, 'karthik.dhanya11@gmail.com', 'Conbun confirmed the refund', w2.deps());
  assert.equal((await BOOK.attention(w2.db)).length, 0);
  const help = (await w2.db.collection(M.C.help).doc(open.json.help.helpId).get()).data();
  assert.equal(help.status, 'resolved');
});

test('a refund started and not finished in seven days comes to PFA', async () => {
  const w = await world();
  const b = await book(w);
  await BOOK.apply(w.db, b.json.booking.bookingId, { paymentStatus: 'paid', status: 'confirmed', amount: 199 }, 'partner', w.deps());
  await BOOK.apply(w.db, b.json.booking.bookingId, { paymentStatus: 'refund_initiated', status: 'refund_initiated' }, 'partner', w.deps());
  w.said.payment = 'refund_initiated'; w.said.booking = 'refund_initiated';
  w.at(NOW + 6 * 24 * 60 * MIN);
  await BOOK.tidy(w.db, w.deps());
  assert.equal(w.mails.filter((m) => m.template === 'consult_attention').length, 0);
  w.at(NOW + 7 * 24 * 60 * MIN + MIN);
  await BOOK.tidy(w.db, w.deps());
  const alert = w.mails.filter((m) => m.template === 'consult_attention');
  assert.equal(alert.length, 1);
  assert.equal(alert[0].payload.kind, 'refund_overdue');
});

test('one reminder to someone who stopped before paying, with a link that opens their booking; never a second', async () => {
  const w = await world();
  const b = await book(w);
  w.at(NOW + 20 * MIN);
  await BOOK.tidy(w.db, w.deps());
  assert.equal(w.mails.length, 0, 'not straight away');
  w.at(NOW + 31 * MIN);
  await BOOK.tidy(w.db, w.deps());
  const mail = w.mails.filter((m) => m.template === 'consult_waiting');
  assert.equal(mail.length, 1);
  assert.equal(mail[0].to, visitor.email);
  assert.equal(mail[0].payload.kind, 'unpaid');
  assert.equal(mail[0].scrub, true, 'the link is not kept in the outbox once sent');
  const link = new URL(mail[0].payload.link);
  assert.equal(link.pathname, '/online-vet');
  assert.equal((await w.api('GET', `/api/v1/bookings/${link.searchParams.get('b')}?key=${encodeURIComponent(link.searchParams.get('k'))}`)).statusCode, 200, 'the link opens the booking');
  w.at(NOW + 61 * MIN);
  await BOOK.tidy(w.db, w.deps());
  assert.equal(w.mails.filter((m) => m.template === 'consult_waiting').length, 1, 'never a second');

  const w2 = await world();
  await book(w2, { email: '' });
  w2.at(NOW + 31 * MIN);
  await BOOK.tidy(w2.db, w2.deps());
  assert.equal(w2.mails.length, 0, 'no email given, no email sent');
  assert.ok(b.json.booking.bookingId);
});

test('paid and never joined: one reminder to join, saying it stays paid', async () => {
  const w = await world();
  const b = await book(w);
  w.said.payment = 'paid'; w.said.booking = 'confirmed';
  await BOOK.apply(w.db, b.json.booking.bookingId, { paymentStatus: 'paid', status: 'confirmed', amount: 199 }, 'partner', w.deps());
  w.at(NOW + 35 * MIN);
  await BOOK.tidy(w.db, w.deps());
  const mail = w.mails.filter((m) => m.template === 'consult_waiting');
  assert.equal(mail.length, 1);
  assert.equal(mail[0].payload.kind, 'paid');
});

test('a new try after a failed payment is "started" again, never after paid', async () => {
  const w = await world();
  const b = await book(w);
  const id = b.json.booking.bookingId;
  await BOOK.apply(w.db, id, { paymentStatus: 'failed' }, 'partner', w.deps());
  assert.equal((await BOOK.apply(w.db, id, { paymentStatus: 'initiated' }, 'partner', w.deps())).payment.status, 'initiated');
  await BOOK.apply(w.db, id, { paymentStatus: 'paid', status: 'confirmed' }, 'partner', w.deps());
  assert.equal((await BOOK.apply(w.db, id, { paymentStatus: 'initiated' }, 'partner', w.deps())).payment.status, 'paid');
});

test('the trial can show a payment that stays unconfirmed, then goes through', async () => {
  const mock = require('../lib/channel/adapters/mock');
  assert.ok(mock.SCENARIOS.includes('paystuck'));
  const ctx = (b, now) => ({ booking: Object.assign({ scenario: 'paystuck' }, b), service: { price: { amount: 199 } }, now });
  assert.equal((await mock.pay(ctx({}))).status, 'initiated');
  const at = new Date(NOW).toISOString();
  assert.equal((await mock.paymentStatus(ctx({ payment: { status: 'initiated' }, lastPayAt: at }, NOW + 5000))).status, 'initiated');
  assert.equal((await mock.paymentStatus(ctx({ payment: { status: 'initiated' }, lastPayAt: at }, NOW + mock.STUCK_SECONDS * 1000 + 1000))).status, 'paid');
});

test('the page: never asks to pay twice, keeps the way to pay, and has help on every booking screen', () => {
  const js = read('assets/online-vet.js');
  assert.match(js, /attempt: S\.attempt/, 'each press carries its attempt token');
  assert.match(js, /bookings\/find/);
  assert.match(js, /'\/help'/);
  assert.match(js, /keepalive: true/, 'the Pay press is told even as the page goes to the partner');
  assert.match(js, /Please do not pay again/);
  assert.match(js, /OPEN_PAID/);
  assert.match(js, /PARTNER_FAILED/);
  assert.match(js, /You have not been charged/);
  for (const view of ['pay', 'paid', 'room', 'rejoin', 'refund', 'complete', 'status', 'payfail', 'connecting']) {
    const body = js.slice(js.indexOf(`    ${view}: function`), js.indexOf('\n    },', js.indexOf(`    ${view}: function`)));
    assert.match(body, /helpLine\(\)/, `${view}: help with this booking`);
  }
  assert.ok(!/conbun/i.test(js), 'no partner named in the page');
  assert.ok(!/[\u2013\u2014]/.test(js + read('assets/online-vet.css')), 'no long dashes');
});

test('the form looks like every other form on the site', () => {
  const css = read('assets/online-vet.css');
  const ask = read('ask.html');
  assert.match(ask, /\.field label\{font-size:11px;font-weight:700;letter-spacing:\.14em;text-transform:uppercase\}/);
  assert.match(css, /\.ov-field label,\.ov-field>span:first-child\{font-size:11px;font-weight:700;letter-spacing:\.14em;text-transform:uppercase/, 'the same small spaced capitals over each field');
  assert.match(css, /\.ov-field input,\.ov-field textarea\{[^}]*padding:14px;[^}]*font-family:inherit;font-size:14px/, 'the same 14px field');
  assert.match(css, /\.ov-check\{[^}]*font-size:13px;line-height:1\.55;color:var\(--muted\)/, 'the same consent line');
});
