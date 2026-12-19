'use strict';

/* Events a partner sends PFA: POST /api/v1/partners/{partnerId}/webhooks.

   How an event is trusted:
     X-PFA-Timestamp   seconds since 1970, within five minutes of now
     X-PFA-Signature   v1=<hex HMAC-SHA256 of "<timestamp>.<raw body>">
                       made with the partner's signing secret
   The secret that is current, and for a day after a change the one before
   it, are both tried, so a partner can change secrets without losing an
   event. An old timestamp or a wrong signature is refused (401) and noted.

   How an event is counted once: its eventId is its name in
   partnerWebhookEvents (created, never overwritten), so the same event sent
   again, or sent by two of the partner's machines at once, is answered
   "already received" and changes nothing.

   Order: an event may arrive before the one that came first. Each says
   what is true of the booking, and the booking keeps the furthest state it
   has been told (lib/channel/bookings.js `apply`), so any order ends in the
   same place.

   Nothing is lost quietly: an event that is signed but cannot be applied
   (a referral PFA does not know, an error on PFA's side) is kept as
   'failed' with why, shows in the panel and the partner's portal, and is
   tried again by the ten-minute job and by hand. */

const crypto = require('crypto');
const M = require('./model');
const CAT = require('./catalogue');
const ATT = require('./attribution');
const BOOK = require('./bookings');
const SECRETS = require('./secrets');
const ADAPTERS = require('./adapters');
const { C, text } = M;

const TOLERANCE_S = 300;
const MAX_RETRIES = 8;

const TYPES = {
  'booking.created': { status: 'pending_payment' },
  'booking.confirmed': { status: 'confirmed' },
  'booking.cancelled': { status: 'cancelled' },
  'booking.rescheduled': { side: 'booking_rescheduled' },
  'payment.successful': { paymentStatus: 'paid' },
  'payment.failed': { paymentStatus: 'failed' },
  'service.completed': { status: 'fulfilled' },
  'refund.initiated': { paymentStatus: 'refund_initiated', status: 'refund_initiated' },
  'refund.completed': { paymentStatus: 'refunded', status: 'refunded' }
};

function sign(secret, timestamp, raw) {
  return crypto.createHmac('sha256', String(secret)).update(`${timestamp}.${raw}`).digest('hex');
}
function verify(secrets, timestamp, raw, signature, nowMs) {
  const t = Number(timestamp);
  if (!Number.isFinite(t) || Math.abs((nowMs || Date.now()) / 1000 - t) > TOLERANCE_S) return { ok: false, why: 'TIMESTAMP' };
  const given = String(signature || '').replace(/^v1=/, '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(given)) return { ok: false, why: 'SIGNATURE' };
  for (const secret of secrets) {
    const a = Buffer.from(sign(secret, timestamp, raw));
    const b = Buffer.from(given);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return { ok: true };
  }
  return { ok: false, why: 'SIGNATURE' };
}

/* Applies one stored event. Resolves to { state: 'processed' | 'failed', why? }. */
async function applyEvent(db, stored, deps) {
  const e = stored.event || {};
  const kind = TYPES[e.type];
  if (!kind) return { state: 'failed', why: `Unknown event type "${text(e.type, 40)}"` };
  let referral = M.REF.test(e.referralId) ? await ATT.get(db, e.referralId) : null;
  let booking = null;
  if (!referral && e.externalRef) {
    const found = await db.collection(C.bookings).where('externalRef', '==', e.externalRef).limit(2).get();
    const mine = found.docs.map((d) => d.data()).filter((b) => b.partnerId === stored.partnerId);
    if (mine.length === 1) { booking = mine[0]; referral = await ATT.get(db, booking.referralId); }
  }
  if (!referral) return { state: 'failed', why: 'No referral with this reference' };
  /* a partner can speak only for its own referrals */
  if (referral.partnerId !== stored.partnerId) return { state: 'failed', why: 'This referral belongs to another partner' };
  if (referral.sandbox && !stored.sandbox) return { state: 'failed', why: 'A sandbox referral cannot be confirmed by a live event' };
  if (!booking && referral.bookingId) booking = await BOOK.load(db, referral.bookingId);
  const meta = { source: 'partner', at: e.at, eventId: stored.eventId, externalRef: e.externalRef, amount: e.amount, currency: e.currency };
  if (kind.side) { await ATT.record(db, referral.referralId, kind.side, meta, deps); return { state: 'processed' }; }
  const said = Object.assign({ externalRef: e.externalRef, at: e.at, eventId: stored.eventId }, kind);
  if (e.amount != null) said.amount = e.amount;
  if (M.BOOKING_STATUS.includes(e.bookingStatus)) said.status = e.bookingStatus;
  if (M.PAYMENT_STATUS.includes(e.paymentStatus)) said.paymentStatus = e.paymentStatus;
  if (booking) { await BOOK.apply(db, booking.bookingId, said, 'partner', deps); return { state: 'processed' }; }
  /* Models B and C: the visitor booked on the partner's own page, so PFA
     has a referral and no booking of its own until the partner says so */
  const now = (deps && deps.now) || Date.now();
  const at = new Date(now).toISOString();
  const made = {
    bookingId: BOOK.newBookingId(), referralId: referral.referralId, partnerId: referral.partnerId, serviceId: referral.serviceId, status: 'handed_over',
    payment: { status: 'none' }, fulfilment: { status: '' }, externalRef: text(e.externalRef, 80), animal: '', issue: '', contact: null, keyHash: '',
    sandbox: referral.sandbox === true, model: 'webhook', createdAt: at, updatedAt: at, lastSyncAt: '', keepContactUntil: '9999', fromPartner: true
  };
  await db.collection(C.bookings).doc(made.bookingId).create(made);
  await ATT.record(db, referral.referralId, 'booking_initiated', { source: 'partner', bookingId: made.bookingId, externalRef: made.externalRef, at: e.at }, deps);
  await BOOK.apply(db, made.bookingId, said, 'partner', deps);
  return { state: 'processed' };
}

/* The whole of receiving one event. `raw` is the body exactly as sent.
   Resolves to { status, body } for the route to answer with. */
async function receive(db, partnerId, raw, headers, deps) {
  const now = (deps && deps.now) || Date.now();
  const at = new Date(now).toISOString();
  const partner = await CAT.getPartner(db, partnerId);
  if (!partner || partner.status === 'archived') return { status: 404, body: { ok: false, code: 'UNKNOWN_PARTNER' } };
  const integration = await CAT.getIntegration(db, partnerId);
  const h = headers || {};
  const secrets = await SECRETS.current(db, partnerId, 'webhook', now);
  const checked = secrets.length ? verify(secrets, h['x-pfa-timestamp'], raw, h['x-pfa-signature'], now) : { ok: false, why: 'NO_SECRET' };
  const noteDelivery = (ok, detail) => db.collection(C.integrations).doc(partnerId).set(Object.assign({}, integration, { webhook: { lastAt: at, lastOk: ok, lastDetail: text(detail, 160), lastOkAt: ok ? at : ((integration.webhook || {}).lastOkAt || '') } })).catch(() => {});
  if (!checked.ok) {
    await noteDelivery(false, checked.why === 'TIMESTAMP' ? 'Refused: the timestamp is missing or more than five minutes off' : checked.why === 'NO_SECRET' ? 'Refused: no signing secret has been made yet' : 'Refused: the signature does not match');
    return { status: 401, body: { ok: false, code: checked.why === 'TIMESTAMP' ? 'STALE_TIMESTAMP' : 'BAD_SIGNATURE' } };
  }
  let body;
  try { body = JSON.parse(raw); } catch (_) { await noteDelivery(false, 'Refused: the body is not JSON'); return { status: 400, body: { ok: false, code: 'BAD_JSON' } }; }
  const adapter = ADAPTERS.forPartner(partner, Object.assign({}, integration, { sandbox: false }));
  const event = adapter.readEvent(body);
  if (!event.eventId || !/^[A-Za-z0-9._:-]{4,100}$/.test(event.eventId)) { await noteDelivery(false, 'Refused: no eventId'); return { status: 400, body: { ok: false, code: 'NO_EVENT_ID' } }; }
  if (body.partnerId && String(body.partnerId) !== partnerId) { await noteDelivery(false, 'Refused: the event names another partner'); return { status: 403, body: { ok: false, code: 'WRONG_PARTNER' } }; }
  const ref = db.collection(C.webhooks).doc(`${partnerId}__${crypto.createHash('sha256').update(event.eventId).digest('hex').slice(0, 40)}`);
  const stored = { partnerId, eventId: event.eventId, type: text(event.type, 40), event, receivedAt: at, state: 'received', tries: 0, sandbox: integration.sandbox === true };
  try { await ref.create(stored); } catch (_) {
    await noteDelivery(true, 'Already received');
    return { status: 200, body: { ok: true, duplicate: true } };
  }
  let result;
  try { result = await applyEvent(db, stored, deps); } catch (error) { result = { state: 'failed', why: `PFA could not apply it: ${text(error && error.message, 160)}`, retry: true }; }
  await ref.set(Object.assign({}, stored, { state: result.state, why: result.why || '', tries: 1, processedAt: result.state === 'processed' ? at : '', nextTryAt: result.state === 'failed' ? new Date(now + 10 * 60000).toISOString() : '' }));
  if (result.state === 'failed') {
    await db.collection(C.errors).add({ partnerId, operation: 'webhook', eventId: event.eventId, referralId: text(event.referralId, 20), message: result.why, at, sandbox: stored.sandbox, resolved: false });
  }
  await noteDelivery(true, result.state === 'processed' ? `Received ${stored.type}` : `Received ${stored.type}, kept for another try: ${result.why}`);
  /* received and kept: the partner need not send it again */
  return { status: result.state === 'processed' ? 200 : 202, body: { ok: true, state: result.state, why: result.why || undefined } };
}

/* Events kept as failed are tried again (a referral made a moment later, a
   fault on PFA's side put right). Resolves to how many went through. */
async function retry(db, deps, only) {
  const now = (deps && deps.now) || Date.now();
  const at = new Date(now).toISOString();
  const snap = only ? await db.collection(C.webhooks).where('partnerId', '==', only).where('state', '==', 'failed').limit(50).get() : await db.collection(C.webhooks).where('state', '==', 'failed').limit(50).get();
  let done = 0;
  for (const doc of snap.docs) {
    const s = doc.data() || {};
    if ((Number(s.tries) || 0) >= MAX_RETRIES && !only) continue;
    if (!only && s.nextTryAt && s.nextTryAt > at) continue;
    let result;
    try { result = await applyEvent(db, s, deps); } catch (error) { result = { state: 'failed', why: `PFA could not apply it: ${text(error && error.message, 160)}` }; }
    const tries = (Number(s.tries) || 0) + 1;
    await doc.ref.set(Object.assign({}, s, { state: result.state, why: result.why || '', tries, processedAt: result.state === 'processed' ? at : '', nextTryAt: result.state === 'failed' ? new Date(now + Math.min(24 * 60, 10 * 2 ** tries) * 60000).toISOString() : '' }));
    if (result.state === 'processed') done += 1;
  }
  return done;
}

async function recent(db, partnerId, limit) {
  const snap = await db.collection(C.webhooks).where('partnerId', '==', partnerId).get();
  return snap.docs.map((d) => d.data()).sort((a, b) => String(b.receivedAt).localeCompare(String(a.receivedAt))).slice(0, limit || 30)
    .map((s) => ({ eventId: s.eventId, type: s.type, receivedAt: s.receivedAt, state: s.state, why: s.why || '', tries: s.tries || 0, referralId: (s.event || {}).referralId || '', externalRef: (s.event || {}).externalRef || '' }));
}

module.exports = { TOLERANCE_S, TYPES, sign, verify, receive, retry, recent, applyEvent };
