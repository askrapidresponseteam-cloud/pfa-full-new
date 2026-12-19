'use strict';

/* A booking, from PFA's side.

   PFA takes the visitor's details and their consent, makes its own record,
   and asks the partner (through its adapter) to take the booking. Payment
   is always made to the partner, on the partner's page or through the
   partner's checkout; PFA never takes money here and never holds a card or
   UPI detail.

   What the partner is given: the animal, the issue, and PFA's references.
   The visitor's name, phone and email stay in PFA's record (the `contact`
   of the booking), are never sent to the partner by PFA, are never shown in
   the partner's portal, and are removed after the keeping period.

   The visitor opens their booking again with its number and a key only
   they were given; that keeps working when the partner or the service is
   later switched off, so nobody loses sight of a booking they made.

   What is true about payment and the consultation is whatever the partner
   last said: `sync` asks the adapter and writes down what changed, and the
   partner's signed events do the same (lib/channel/webhooks.js). */

const crypto = require('crypto');
const M = require('./model');
const CAT = require('./catalogue');
const ATT = require('./attribution');
const ADAPTERS = require('./adapters');
const SECRETS = require('./secrets');
const { C, text } = M;

const KEEP_CONTACT_DAYS = 180;
const ANIMALS = ['Dog', 'Cat', 'Bird', 'Cow', 'Other'];

const newBookingId = () => `PFA-B-${ATT.code(10)}`;
const hashKey = (key) => crypto.createHash('sha256').update(`pfa-booking:${key}`).digest('hex');

async function context(db, booking, extra) {
  const [partner, service, integration] = await Promise.all([CAT.getPartner(db, booking.partnerId), CAT.getService(db, booking.partnerId, booking.serviceId), CAT.getIntegration(db, booking.partnerId)]);
  /* a sandbox booking is always the mock's, even after the partner goes live */
  const useIntegration = booking.sandbox ? Object.assign({}, integration, { sandbox: true }) : integration;
  const adapter = ADAPTERS.forPartner(partner, useIntegration);
  let apiKey = '';
  if (!useIntegration.sandbox) { try { apiKey = (await SECRETS.current(db, booking.partnerId, 'api'))[0] || ''; } catch (_) { apiKey = ''; } }
  return Object.assign({ db, partner, service, integration: useIntegration, booking, adapter, apiKey }, extra || {});
}

function validate(input) {
  const i = input || {};
  const problems = {};
  const animal = ANIMALS.includes(i.animal) ? i.animal : '';
  if (!animal) problems.animal = 'Choose which animal needs care.';
  const issue = text(i.issue, 1500);
  if (issue.length < 10) problems.issue = 'Describe the issue in a sentence or two.';
  const name = text(i.name, 80);
  if (name.length < 2) problems.name = 'Enter your full name.';
  const phone = String(i.phone || '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
  if (!/^[6-9]\d{9}$/.test(phone) || /^(\d)\1{9}$/.test(phone)) problems.phone = 'Enter a 10-digit Indian mobile number.';
  const email = text(i.email, 120).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(email)) problems.email = 'Check the email address.';
  if (i.consent !== true) problems.consent = 'Your consent is needed to share the animal\u2019s details with the partner.';
  return { ok: Object.keys(problems).length === 0, problems, value: { animal, issue, name, phone, email } };
}

/* Makes the booking and hands it to the partner. Resolves to
   { booking (public view), key, next } or throws { code, problems? }. */
async function create(db, input, request, deps) {
  const i = input || {};
  const now = (deps && deps.now) || Date.now();
  const at = new Date(now).toISOString();
  const referral = await ATT.get(db, i.referralId);
  if (!referral) throw Object.assign(new Error('Start again from the service\u2019s page.'), { code: 'NO_REFERRAL' });
  if (referral.bookingId) throw Object.assign(new Error('This journey already has a booking.'), { code: 'ALREADY_BOOKED', bookingId: referral.bookingId });
  const [partner, service, integration] = await Promise.all([CAT.getPartner(db, referral.partnerId), CAT.getService(db, referral.partnerId, referral.serviceId), CAT.getIntegration(db, referral.partnerId)]);
  /* the same rule the website shows by, asked again here: a service that is
     off cannot be booked by its address */
  const state = CAT.effective(partner, service, integration, { now, preview: referral.sandbox === true });
  if (!state.open) throw Object.assign(new Error('This service is not available right now.'), { code: 'SERVICE_OFF', reasons: state.reasons });
  const v = validate(i);
  if (!v.ok) throw Object.assign(new Error('Some details need another look.'), { code: 'INVALID', problems: v.problems });
  const key = crypto.randomBytes(18).toString('base64url');
  const booking = {
    bookingId: newBookingId(), referralId: referral.referralId, partnerId: referral.partnerId, serviceId: referral.serviceId,
    status: 'initiated', payment: { status: 'none' }, fulfilment: { status: '' }, externalRef: '',
    animal: v.value.animal, issue: v.value.issue,
    contact: { name: v.value.name, phone: v.value.phone, email: v.value.email },
    consent: { at, text: text(service.shares, 300) || 'Animal type, issue and booking reference shared with the partner.' },
    keyHash: hashKey(key), sandbox: referral.sandbox === true, scenario: referral.sandbox ? text(i.scenario, 20) : '',
    model: (partner && partner.model) || 'reconcile', price: service.price || null,
    createdAt: at, updatedAt: at, lastSyncAt: '', keepContactUntil: new Date(now + KEEP_CONTACT_DAYS * 86400000).toISOString()
  };
  await db.collection(C.bookings).doc(booking.bookingId).create(booking);
  await ATT.record(db, referral.referralId, 'customer_details_completed', { bookingId: booking.bookingId }, deps);
  await ATT.record(db, referral.referralId, 'booking_initiated', { bookingId: booking.bookingId }, deps);
  let handed;
  try {
    const ctx = await context(db, booking, { now, returnUrl: text(i.returnUrl, 300), fetch: deps && deps.fetch });
    handed = await ctx.adapter.createBooking(ctx);
    if (!ctx.integration.sandbox) await CAT.noteHealth(db, booking.partnerId, true, '', now);
  } catch (error) {
    await fail(db, booking, 'createBooking', error, deps);
    const failed = Object.assign({}, booking, { status: 'failed', updatedAt: at });
    await db.collection(C.bookings).doc(booking.bookingId).set(failed);
    throw Object.assign(new Error('The booking could not be passed to the partner. You have not been charged.'), { code: 'PARTNER_FAILED', bookingId: booking.bookingId });
  }
  const next = Object.assign({}, booking, {
    status: M.BOOKING_STATUS.includes(handed.status) ? handed.status : 'handed_over', externalRef: text(handed.externalRef, 80), updatedAt: at,
    payment: handed.payment ? { status: 'initiated', mode: handed.payment.mode || 'partner', amount: Number(handed.payment.amount) || (service.price ? service.price.amount : null), currency: 'INR' } : { status: 'none' }
  });
  await db.collection(C.bookings).doc(booking.bookingId).set(next);
  await ATT.record(db, referral.referralId, 'checkout_initiated', { externalRef: next.externalRef }, deps);
  return { booking: publicView(next), key, next: { handover: handed.handover || null, payment: handed.payment || null } };
}

async function fail(db, booking, operation, error, deps) {
  const now = (deps && deps.now) || Date.now();
  try {
    await db.collection(C.errors).add({ partnerId: booking.partnerId, serviceId: booking.serviceId, bookingId: booking.bookingId, referralId: booking.referralId, operation, message: text(error && error.message, 300), code: text(error && error.code, 40), at: new Date(now).toISOString(), sandbox: booking.sandbox === true, resolved: false });
    await ATT.record(db, booking.referralId, 'integration_failed', { reason: operation }, deps);
    if (!booking.sandbox && !(error && error.code === 'NOT_SUPPORTED')) await CAT.noteHealth(db, booking.partnerId, false, `${operation}: ${error && error.message}`, now);
  } catch (_) { /* the failure itself is already being reported */ }
}

async function load(db, bookingId) {
  if (!M.BOOKING.test(String(bookingId || ''))) return null;
  const snap = await db.collection(C.bookings).doc(bookingId).get();
  return snap.exists ? snap.data() : null;
}
/* the visitor's own way in: the number and the key they were given */
async function open(db, bookingId, key) {
  const b = await load(db, bookingId);
  if (!b || !key) return null;
  const a = Buffer.from(hashKey(String(key)));
  const c = Buffer.from(String(b.keyHash || ''));
  return a.length === c.length && crypto.timingSafeEqual(a, c) ? b : null;
}

/* What the visitor sees of their booking. */
function publicView(b) {
  return {
    bookingId: b.bookingId, referralId: b.referralId, partnerId: b.partnerId, serviceId: b.serviceId, status: b.status,
    payment: { status: (b.payment || {}).status || 'none', amount: (b.payment || {}).amount || null, currency: 'INR', mode: (b.payment || {}).mode || '' },
    fulfilment: b.fulfilment || { status: '' }, animal: b.animal, issue: b.issue, name: (b.contact || {}).name || '', model: b.model, sandbox: b.sandbox === true,
    verified: b.verified === true, createdAt: b.createdAt, updatedAt: b.updatedAt, lastSyncAt: b.lastSyncAt || ''
  };
}
/* What the partner sees of it: no contact details, ever. */
function partnerView(b) {
  return {
    bookingId: b.bookingId, referralId: b.referralId, externalRef: b.externalRef || '', serviceId: b.serviceId, status: b.status,
    paymentStatus: (b.payment || {}).status || 'none', amount: (b.payment || {}).status === 'paid' || (b.payment || {}).status === 'refunded' ? (b.payment || {}).amount || null : null,
    fulfilment: (b.fulfilment || {}).status || '', animal: b.animal, createdAt: b.createdAt, updatedAt: b.updatedAt, lastSyncAt: b.lastSyncAt || '', sandbox: b.sandbox === true
  };
}

/* What the partner said, written down. `said` is in PFA's words:
   { status?, paymentStatus?, fulfilment?, amount?, externalRef?, at? }.
   A later state wins over an earlier one whenever they arrive, so events
   out of order end in the same place. Resolves to the booking as it now is. */
async function apply(db, bookingId, said, source, deps) {
  const now = (deps && deps.now) || Date.now();
  const ref = db.collection(C.bookings).doc(bookingId);
  const changed = [];
  const booking = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const b = snap.data() || {};
    const next = Object.assign({}, b, { updatedAt: new Date(now).toISOString(), lastSyncAt: new Date(now).toISOString(), verified: true });
    const s = said || {};
    if (s.externalRef && !b.externalRef) next.externalRef = text(s.externalRef, 80);
    if (s.status && M.BOOKING_STATUS.includes(s.status) && (M.BOOKING_RANK[s.status] || 0) > (M.BOOKING_RANK[b.status] || 0)) { next.status = s.status; changed.push(`status:${s.status}`); }
    const pay = Object.assign({}, b.payment);
    const order = { none: 0, initiated: 1, failed: 1, paid: 3, refund_initiated: 4, refunded: 5 };
    if (s.paymentStatus && M.PAYMENT_STATUS.includes(s.paymentStatus) && ((order[s.paymentStatus] || 0) > (order[pay.status] || 0) || (s.paymentStatus === 'failed' && pay.status !== 'paid' && (order[pay.status] || 0) <= 1))) {
      if (pay.status !== s.paymentStatus) changed.push(`payment:${s.paymentStatus}`);
      pay.status = s.paymentStatus;
    }
    if (Number.isFinite(Number(s.amount)) && Number(s.amount) >= 0) pay.amount = Number(s.amount);
    next.payment = pay;
    if (s.fulfilment && typeof s.fulfilment === 'object') next.fulfilment = Object.assign({}, b.fulfilment, s.fulfilment);
    tx.set(ref, next);
    return next;
  });
  if (!booking) return null;
  const meta = { source, externalRef: booking.externalRef, amount: (booking.payment || {}).amount, at: said && said.at, eventId: said && said.eventId };
  for (const c of changed) {
    const stage = { 'payment:paid': 'payment_successful', 'payment:failed': 'payment_failed', 'payment:refund_initiated': 'refund_initiated', 'payment:refunded': 'refund_completed',
      'status:confirmed': 'booking_confirmed', 'status:in_progress': 'booking_confirmed', 'status:fulfilled': 'service_fulfilled', 'status:cancelled': 'booking_cancelled', 'status:refund_initiated': 'refund_initiated', 'status:refunded': 'refund_completed' }[c];
    if (stage) await ATT.record(db, booking.referralId, stage, meta, deps);
  }
  /* a consultation given was a booking confirmed and paid, even when the
     partner only ever reported the last of the three */
  if (changed.includes('status:fulfilled')) await ATT.record(db, booking.referralId, 'booking_confirmed', meta, deps);
  return booking;
}

/* Asks the partner how the booking stands and writes down what changed.
   Never throws; a partner that cannot answer leaves the booking as it was. */
async function sync(db, bookingId, deps) {
  const b = await load(db, bookingId);
  if (!b) return null;
  if (['fulfilled', 'refunded', 'cancelled', 'failed'].includes(b.status) && !(b.status === 'cancelled' && (b.payment || {}).status === 'paid')) return b;
  const now = (deps && deps.now) || Date.now();
  const ctx = await context(db, b, { now, fetch: deps && deps.fetch });
  const said = {};
  let asked = false;
  for (const [name, fill] of [
    ['bookingStatus', (r) => { if (r.status) said.status = r.status; if (r.externalRef) said.externalRef = r.externalRef; }],
    ['paymentStatus', (r) => { if (r.status) said.paymentStatus = r.status; if (r.amount != null) said.amount = r.amount; }],
    ['fulfilmentStatus', (r) => {
      said.fulfilment = { status: text(r.status, 30), note: text(r.note, 120), vet: text(r.vet, 80), room: r.room && (r.room.mode === 'sandbox' || /^https:\/\//.test(String(r.room.url || ''))) ? { mode: r.room.mode || 'partner', url: r.room.url || '' } : null, documentUrl: /^(https:\/\/|sandbox:)/.test(String(r.documentUrl || '')) ? String(r.documentUrl) : '' };
      if (r.status === 'in_progress') said.status = 'in_progress';
      if (r.status === 'fulfilled') said.status = 'fulfilled';
      if (r.status === 'no_show') { said.status = 'refund_initiated'; said.paymentStatus = 'refund_initiated'; }
    }],
    ['refundStatus', (r) => { if (r.status === 'refunded') { said.paymentStatus = 'refunded'; said.status = 'refunded'; } }]
  ]) {
    try { fill(await ctx.adapter[name](ctx) || {}); asked = true; } catch (error) {
      if (!(error && error.code === 'NOT_SUPPORTED')) await fail(db, b, name, error, deps);
    }
  }
  if (!asked) return b;
  if (!ctx.integration.sandbox) await CAT.noteHealth(db, b.partnerId, true, '', now);
  return apply(db, bookingId, said, 'partner', deps);
}

/* The sandbox's own steps, which a real partner does on its side: paying,
   asking to be connected, ending the call. Refused outside a sandbox. */
async function sandboxStep(db, bookingId, step, deps) {
  const b = await load(db, bookingId);
  if (!b || !b.sandbox) throw Object.assign(new Error('Only a sandbox booking can be moved by hand.'), { code: 'NOT_SANDBOX' });
  const now = (deps && deps.now) || Date.now();
  const at = new Date(now).toISOString();
  const ref = db.collection(C.bookings).doc(bookingId);
  const mock = ADAPTERS.mock;
  const ctx = await context(db, b, { now });
  if (step === 'pay') {
    await ATT.record(db, b.referralId, 'payment_initiated', {}, deps);
    const paid = await mock.pay(ctx);
    await ref.set(Object.assign({}, b, { payTries: paid.tries, updatedAt: at }));
    return apply(db, bookingId, paid.status === 'paid' ? { paymentStatus: 'paid', status: 'confirmed', amount: paid.amount } : { paymentStatus: 'failed' }, 'partner', deps);
  }
  if (step === 'connect') { await ref.set(Object.assign({}, b, { connectAt: at, updatedAt: at })); return sync(db, bookingId, deps); }
  if (step === 'end') { await ref.set(Object.assign({}, b, { endedAt: at, updatedAt: at })); return sync(db, bookingId, deps); }
  if (step === 'refunded') return apply(db, bookingId, { paymentStatus: 'refunded', status: 'refunded' }, 'partner', deps);
  throw Object.assign(new Error('Unknown step.'), { code: 'BAD_STEP' });
}

/* A journey left before the partner took it over is an abandonment, said
   once, after two hours. And contact details past their keeping period are
   removed. Run from the ten-minute job. */
async function tidy(db, deps) {
  const now = (deps && deps.now) || Date.now();
  const out = { abandoned: 0, cleared: 0, synced: 0 };
  const open = await db.collection(C.bookings).where('status', 'in', ['initiated', 'handed_over', 'pending_payment', 'confirmed', 'in_progress', 'refund_initiated']).limit(60).get();
  for (const doc of open.docs) {
    const b = doc.data() || {};
    const age = now - (Date.parse(b.createdAt || '') || now);
    if (b.sandbox && age > 6 * 3600000) continue;
    if (b.model === 'native' && !b.sandbox && age < 7 * 86400000) { await sync(db, b.bookingId, deps); out.synced += 1; }
    if (['initiated', 'pending_payment'].includes(b.status) && age > 2 * 3600000 && !b.abandonedAt) {
      await ATT.record(db, b.referralId, 'booking_abandoned', { reason: b.status }, deps);
      await doc.ref.set(Object.assign({}, b, { abandonedAt: new Date(now).toISOString() }));
      out.abandoned += 1;
    }
  }
  const old = await db.collection(C.bookings).where('keepContactUntil', '<', new Date(now).toISOString()).limit(40).get();
  for (const doc of old.docs) {
    const b = doc.data() || {};
    if (!b.contact) continue;
    await doc.ref.set(Object.assign({}, b, { contact: null, issue: '', contactClearedAt: new Date(now).toISOString(), keepContactUntil: '9999' }));
    out.cleared += 1;
  }
  return out;
}

/* A person asks for their details to be removed now. */
async function erase(db, bookingId, now) {
  const b = await load(db, bookingId);
  if (!b) return false;
  await db.collection(C.bookings).doc(bookingId).set(Object.assign({}, b, { contact: null, issue: '', contactClearedAt: new Date(now || Date.now()).toISOString(), keepContactUntil: '9999' }));
  return true;
}

module.exports = { KEEP_CONTACT_DAYS, ANIMALS, newBookingId, validate, create, load, open, publicView, partnerView, apply, sync, sandboxStep, tidy, erase, context, fail };
