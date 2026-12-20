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
const hashOf = (kind, value) => crypto.createHash('sha256').update(`pfa-${kind}:${value}`).digest('hex');
const phoneOf = (v) => String(v || '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
const MIN = 60000;
const HOUR = 3600000;
/* When the journey goes wrong (owner, 20 Dec 2026: "manage edge case,
   unhappy paths etc like swiggy"). Each is answered on the visitor's page,
   and the ones a person must look at come to the panel's Needs attention:
     PAY_UNCONFIRMED_MIN   the visitor went to pay and the partner has said
                           nothing either way
     REFUND_OVERDUE_DAYS   a refund the partner started and has not finished
     NUDGE_AFTER_MIN       one email to someone who stopped before paying,
                           or paid and never joined; never a second */
const PAY_UNCONFIRMED_MIN = 30;
const REFUND_OVERDUE_DAYS = 7;
const NUDGE_AFTER_MIN = 30;
const NUDGE_UNTIL_HOURS = 6;
const FIND_TRIES = 5;
const FIND_LOCK_MIN = 30;
const HELP_KINDS = {
  not_booked: 'Money was taken but the booking did not go through',
  no_vet: 'The vet did not join',
  dropped: 'The call dropped and I could not rejoin',
  no_prescription: 'I did not get the prescription',
  refund: 'My refund has not arrived',
  other: 'Something else'
};

async function context(db, booking, extra) {
  const [partner, service, integration] = await Promise.all([CAT.getPartner(db, booking.partnerId), CAT.getService(db, booking.partnerId, booking.serviceId), CAT.getIntegration(db, booking.partnerId)]);
  /* a sandbox booking is always the mock's, even after the partner goes live */
  const useIntegration = Object.assign({}, integration, { sandbox: booking.sandbox === true });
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
  /* The same press twice (the first answer never arrived, a double tap, a
     dropped connection): the browser sends the same attempt token, and gets
     the booking it already made, never a second one. A booking the partner
     could not take may be tried again on the same journey. */
  const attempt = /^[A-Za-z0-9_-]{16,64}$/.test(String(i.attempt || '')) ? String(i.attempt) : '';
  let replacing = false;
  if (referral.bookingId) {
    const earlier = await load(db, referral.bookingId);
    if (earlier && attempt && earlier.attemptHash === hashOf('attempt', attempt) && earlier.status !== 'failed') {
      const again = await addKey(db, earlier.bookingId);
      return { booking: publicView(earlier), key: again, next: nextOf(earlier), again: true };
    }
    if (!earlier || earlier.status !== 'failed') throw Object.assign(new Error('This journey already has a booking.'), { code: 'ALREADY_BOOKED', bookingId: referral.bookingId });
    replacing = true;
  }
  const [partner, service, integration] = await Promise.all([CAT.getPartner(db, referral.partnerId), CAT.getService(db, referral.partnerId, referral.serviceId), CAT.getIntegration(db, referral.partnerId)]);
  /* the same rule the website shows by, asked again here: a service that is
     off cannot be booked by its address */
  const state = CAT.effective(partner, service, integration, { now, preview: referral.sandbox === true });
  if (!state.open) throw Object.assign(new Error('This service is not available right now.'), { code: 'SERVICE_OFF', reasons: state.reasons });
  const v = validate(i);
  if (!v.ok) throw Object.assign(new Error('Some details need another look.'), { code: 'INVALID', problems: v.problems });
  /* A paid consultation not yet held, on the same number: almost always the
     same person who lost the page, about to pay twice. They are told, and
     can still book another for a different animal. */
  const phoneHash = hashOf('phone', v.value.phone);
  if (!referral.sandbox && i.another !== true) {
    const mine = await db.collection(C.bookings).where('phoneHash', '==', phoneHash).limit(20).get();
    const open = mine.docs.map((d) => d.data() || {}).filter((b) => b.serviceId === referral.serviceId && (b.payment || {}).status === 'paid'
      && ['confirmed', 'in_progress'].includes(b.status) && now - (Date.parse(b.createdAt || '') || 0) < 24 * HOUR).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
    if (open) throw Object.assign(new Error('This number already has a paid consultation that has not been held yet.'), { code: 'OPEN_PAID', since: open.createdAt, ending: String(open.referralId || '').slice(-4) });
  }
  const key = crypto.randomBytes(18).toString('base64url');
  const booking = {
    bookingId: newBookingId(), referralId: referral.referralId, partnerId: referral.partnerId, serviceId: referral.serviceId,
    status: 'initiated', payment: { status: 'none' }, fulfilment: { status: '' }, externalRef: '',
    animal: v.value.animal, issue: v.value.issue,
    contact: { name: v.value.name, phone: v.value.phone, email: v.value.email },
    consent: { at, text: text(service.shares, 300) || 'Animal type, issue and booking reference shared with the partner.' },
    keyHash: hashKey(key), keyHashes: [], phoneHash, attemptHash: attempt ? hashOf('attempt', attempt) : '', links: { payment: '', handover: '' }, sandbox: referral.sandbox === true, scenario: referral.sandbox ? text(i.scenario, 20) : '',
    model: (partner && partner.model) || 'reconcile', price: service.price || null,
    createdAt: at, updatedAt: at, lastSyncAt: '', keepContactUntil: new Date(now + KEEP_CONTACT_DAYS * 86400000).toISOString()
  };
  await db.collection(C.bookings).doc(booking.bookingId).create(booking);
  if (replacing) {
    /* the journey now points at the booking that is going ahead */
    const r = await ATT.get(db, referral.referralId);
    if (r) await db.collection(C.referrals).doc(referral.referralId).set(Object.assign({}, r, { bookingId: booking.bookingId }));
  }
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
    payment: handed.payment ? { status: 'initiated', mode: handed.payment.mode || 'partner', amount: Number(handed.payment.amount) || (service.price ? service.price.amount : null), currency: 'INR' } : { status: 'none' },
    /* kept, so a visitor who comes back later can still pay or continue */
    links: {
      payment: handed.payment && /^https:\/\//.test(String(handed.payment.url || '')) ? String(handed.payment.url).slice(0, 500) : '',
      handover: handed.handover && /^https:\/\//.test(String(handed.handover.url || '')) ? String(handed.handover.url).slice(0, 500) : ''
    }
  });
  await db.collection(C.bookings).doc(booking.bookingId).set(next);
  await ATT.record(db, referral.referralId, 'checkout_initiated', { externalRef: next.externalRef }, deps);
  return { booking: publicView(next), key, next: { handover: handed.handover || null, payment: handed.payment || null } };
}

/* what the page needs to carry on: the partner's payment or handover page */
function nextOf(b) {
  const l = b.links || {};
  return { handover: l.handover ? { url: l.handover } : null, payment: l.payment ? { url: l.payment, mode: (b.payment || {}).mode || 'partner' } : (b.sandbox && (b.payment || {}).mode === 'sandbox' ? { mode: 'sandbox' } : null) };
}

/* another key to the same booking (a lost answer, "Check my booking", the
   link in a reminder); the last few stay valid */
async function addKey(db, bookingId) {
  const b = await load(db, bookingId);
  if (!b) return '';
  const key = crypto.randomBytes(18).toString('base64url');
  const keyHashes = (Array.isArray(b.keyHashes) ? b.keyHashes : []).concat(hashKey(key)).slice(-6);
  await db.collection(C.bookings).doc(bookingId).set(Object.assign({}, b, { keyHashes }));
  return key;
}

/* "Check my booking" from any phone: the PFA reference and the mobile
   number it was booked with. Wrong answers are counted on the booking and
   it locks for a while after a few; the answer is the same whether the
   reference exists or the number is wrong, so neither can be fished for. */
async function find(db, reference, phone, deps) {
  const now = (deps && deps.now) || Date.now();
  const ref = String(reference || '').toUpperCase().replace(/\s+/g, '');
  const p = phoneOf(phone);
  const none = { ok: false, code: 'NO_MATCH', message: 'No booking matches that reference and number. Check both, and use the number you booked with.' };
  let b = M.BOOKING.test(ref) ? await load(db, ref) : null;
  if (!b && M.REF.test(ref)) {
    const snap = await db.collection(C.bookings).where('referralId', '==', ref).limit(5).get();
    b = snap.docs.map((d) => d.data() || {}).sort((x, y) => (x.status === 'failed') - (y.status === 'failed') || String(y.createdAt).localeCompare(String(x.createdAt)))[0] || null;
  }
  if (!b || b.sandbox) return none;
  if (Date.parse(b.findLockedUntil || '') > now) return { ok: false, code: 'LOCKED', message: 'Too many tries for this booking. Try again in half an hour, or contact PFA.' };
  const right = p.length === 10 && (b.phoneHash ? b.phoneHash === hashOf('phone', p) : Boolean(b.contact && b.contact.phone === p));
  if (!right) {
    const fails = (Number(b.findFails) || 0) + 1;
    await db.collection(C.bookings).doc(b.bookingId).set(Object.assign({}, b, { findFails: fails >= FIND_TRIES ? 0 : fails, findLockedUntil: fails >= FIND_TRIES ? new Date(now + FIND_LOCK_MIN * MIN).toISOString() : (b.findLockedUntil || '') }));
    return none;
  }
  if (b.findFails) await db.collection(C.bookings).doc(b.bookingId).set(Object.assign({}, b, { findFails: 0 }));
  return { ok: true, bookingId: b.bookingId, key: await addKey(db, b.bookingId) };
}

/* the visitor pressed Pay: from here the partner owes PFA an answer */
async function paying(db, bookingId, deps) {
  const now = (deps && deps.now) || Date.now();
  const b = await load(db, bookingId);
  if (!b) return null;
  const at = new Date(now).toISOString();
  const next = Object.assign({}, b, { payStartedAt: b.payStartedAt || at, lastPayAt: at, payPresses: (Number(b.payPresses) || 0) + 1 });
  await db.collection(C.bookings).doc(bookingId).set(next);
  return next;
}

/* Someone needs help with a booking (like an order's Help). What can be
   answered at once is: the partner is asked again first, so "money taken"
   that the partner has since confirmed, or a refund already done, is said
   there and then. Anything else is kept for PFA, shown under Needs
   attention in the panel, and PFA is told by email. Never a second open
   request of the same kind for the same booking. */
async function help(db, bookingId, kind, note, deps) {
  const now = (deps && deps.now) || Date.now();
  const at = new Date(now).toISOString();
  if (!HELP_KINDS[kind]) throw Object.assign(new Error('Choose what went wrong.'), { code: 'BAD_KIND' });
  let b = await load(db, bookingId);
  if (!b) return null;
  if (b.help && b.help.kind === kind && b.help.status === 'open') return { booking: b, help: b.help, outcome: b.help.outcome || 'noted', again: true };
  if (b.sandbox || b.model === 'native') b = (await sync(db, bookingId, deps)) || b;
  const pay = (b.payment || {}).status || 'none';
  let outcome = 'noted';
  if (kind === 'not_booked') outcome = pay === 'paid' ? 'confirmed' : pay === 'failed' ? 'not_taken' : pay === 'refunded' ? 'refunded' : 'checking';
  if (kind === 'refund') outcome = pay === 'refunded' ? 'refunded' : 'chasing';
  const settled = ['confirmed', 'refunded'].includes(outcome);
  const helpId = `PFA-H-${ATT.code(10)}`;
  const record = { helpId, bookingId: b.bookingId, referralId: b.referralId, partnerId: b.partnerId, serviceId: b.serviceId, kind, label: HELP_KINDS[kind],
    note: text(note, 600), outcome, status: settled ? 'answered' : 'open', at, sandbox: b.sandbox === true, bookingStatus: b.status, paymentStatus: pay };
  await db.collection(C.help).doc(helpId).set(record);
  const fresh = (await load(db, bookingId)) || b;
  const mark = { helpId, kind, at, status: record.status, outcome };
  const next = Object.assign({}, fresh, { help: mark }, settled ? {} : { attention: { kind: 'help', label: HELP_KINDS[kind], since: at, helpId, note: record.note } });
  await db.collection(C.bookings).doc(bookingId).set(next);
  if (!settled && !b.sandbox) await tellPfa(db, next, 'help', record, deps);
  return { booking: next, help: mark, outcome };
}

/* One email to PFA about a booking that needs a person. Goes to the address
   named for it (PFA_CONSULT_HELP_EMAIL), else to the site's builder, the
   same as the website's own alerts. Never throws. */
async function tellPfa(db, b, kind, extra, deps) {
  try {
    const to = String(process.env.PFA_CONSULT_HELP_EMAIL || '').split(',').map((x) => x.trim().toLowerCase()).filter((x) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(x));
    const send = (deps && deps.send) || require('../membership-notify').send;
    const list = to.length ? to : require('../reply-watch').alertTo();
    const partner = await CAT.getPartner(db, b.partnerId).catch(() => null);
    for (const address of list) {
      await send({ template: 'consult_attention', to: address, dedupeKey: `consult_attention:${b.bookingId}:${kind}:${(extra && extra.helpId) || ''}:${address}`, claimBy: 'channel',
        payload: { kind, label: (extra && extra.label) || '', note: (extra && extra.note) || '', helpId: (extra && extra.helpId) || '', referralId: b.referralId, bookingId: b.bookingId,
          animal: b.animal, status: b.status, payment: (b.payment || {}).status || 'none', partner: (partner && partner.name) || b.partnerId, since: (b.attention && b.attention.since) || '',
          name: (b.contact || {}).name || '', phone: (b.contact || {}).phone || '', email: (b.contact || {}).email || '', panelUrl: require('../membership-notify').panelUrl() } });
    }
  } catch (error) { console.error('consult attention not sent', String(error && error.message).slice(0, 200)); }
}

/* the panel: what needs a person now, newest first */
async function attention(db) {
  const snap = await db.collection(C.bookings).where('attention.kind', '>', '').limit(100).get().catch(() => null);
  const rows = (snap ? snap.docs.map((d) => d.data() || {}) : []).filter((b) => b.attention && b.attention.kind && !b.sandbox);
  return rows.sort((a, b) => String(b.attention.since).localeCompare(String(a.attention.since))).map((b) => ({
    bookingId: b.bookingId, referralId: b.referralId, partnerId: b.partnerId, animal: b.animal, status: b.status, payment: (b.payment || {}).status || 'none',
    kind: b.attention.kind, label: b.attention.label || '', since: b.attention.since, helpId: b.attention.helpId || '', note: b.attention.note || '',
    name: (b.contact || {}).name || '', phone: (b.contact || {}).phone || '', email: (b.contact || {}).email || '', createdAt: b.createdAt
  }));
}
async function resolveAttention(db, bookingId, by, note, deps) {
  const now = (deps && deps.now) || Date.now();
  const b = await load(db, bookingId);
  if (!b || !b.attention) return null;
  const at = new Date(now).toISOString();
  const doneHelp = b.help && b.help.status === 'open' ? Object.assign({}, b.help, { status: 'resolved', resolvedAt: at }) : b.help;
  if (b.attention.helpId) {
    const h = await db.collection(C.help).doc(b.attention.helpId).get();
    if (h.exists) await db.collection(C.help).doc(b.attention.helpId).set(Object.assign({}, h.data(), { status: 'resolved', resolvedAt: at, resolvedBy: text(by, 120), resolution: text(note, 300) }));
  }
  const next = Object.assign({}, b, { attention: null, help: doneHelp || null, resolved: (Array.isArray(b.resolved) ? b.resolved : []).concat({ kind: b.attention.kind, since: b.attention.since, at, by: text(by, 120), note: text(note, 300) }).slice(-10) });
  await db.collection(C.bookings).doc(bookingId).set(next);
  return next;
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
  const keys = [b.keyHash].concat(Array.isArray(b.keyHashes) ? b.keyHashes : []).filter(Boolean);
  return keys.some((h) => { const c = Buffer.from(String(h)); return a.length === c.length && crypto.timingSafeEqual(a, c); }) ? b : null;
}

/* What the visitor sees of their booking. */
function publicView(b) {
  return {
    bookingId: b.bookingId, referralId: b.referralId, partnerId: b.partnerId, serviceId: b.serviceId, status: b.status,
    payment: { status: (b.payment || {}).status || 'none', amount: (b.payment || {}).amount || null, currency: 'INR', mode: (b.payment || {}).mode || '' },
    fulfilment: b.fulfilment || { status: '' }, animal: b.animal, issue: b.issue, name: (b.contact || {}).name || '', model: b.model, sandbox: b.sandbox === true,
    verified: b.verified === true, createdAt: b.createdAt, updatedAt: b.updatedAt, lastSyncAt: b.lastSyncAt || '',
    /* the way back to the partner's page, while there is still something to do there */
    links: { payment: ['pending_payment', 'initiated'].includes(b.status) && ['none', 'initiated', 'failed'].includes((b.payment || {}).status || 'none') ? (b.links || {}).payment || '' : '', handover: (b.links || {}).handover || '' },
    payStartedAt: b.payStartedAt || '', help: b.help ? { helpId: b.help.helpId, kind: b.help.kind, at: b.help.at, status: b.help.status, outcome: b.help.outcome } : null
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
    /* a new try after a failed one is "started" again (20 Dec 2026), never after paid */
    const retry = s.paymentStatus === 'initiated' && pay.status === 'failed';
    if (s.paymentStatus && M.PAYMENT_STATUS.includes(s.paymentStatus) && (retry || (order[s.paymentStatus] || 0) > (order[pay.status] || 0) || (s.paymentStatus === 'failed' && pay.status !== 'paid' && (order[pay.status] || 0) <= 1))) {
      if (pay.status !== s.paymentStatus) changed.push(`payment:${s.paymentStatus}`);
      pay.status = s.paymentStatus;
    }
    if (Number.isFinite(Number(s.amount)) && Number(s.amount) >= 0) pay.amount = Number(s.amount);
    next.payment = pay;
    if (s.fulfilment && typeof s.fulfilment === 'object') next.fulfilment = Object.assign({}, b.fulfilment, s.fulfilment);
    if ((pay.status === 'refund_initiated' || next.status === 'refund_initiated') && !b.refundStartedAt) next.refundStartedAt = new Date(now).toISOString();
    if (pay.status === 'paid' && !b.paidAt) next.paidAt = new Date(now).toISOString();
    if (['paid', 'failed'].includes(pay.status) && next.attention && next.attention.kind === 'payment_unconfirmed') next.attention = null;
    if (pay.status === 'refunded' && next.attention && next.attention.kind === 'refund_overdue') next.attention = null;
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
    await ref.set(Object.assign({}, b, { payTries: paid.tries, updatedAt: at, payStartedAt: b.payStartedAt || at, lastPayAt: at }));
    if (paid.status === 'initiated') return apply(db, bookingId, { paymentStatus: 'initiated' }, 'partner', deps);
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
    let cur = b;
    if (b.model === 'native' && !b.sandbox && age < 7 * 86400000) { cur = (await sync(db, b.bookingId, deps)) || b; out.synced += 1; }
    if (['initiated', 'pending_payment'].includes(cur.status) && age > 2 * 3600000 && !cur.abandonedAt && !cur.payStartedAt) {
      await ATT.record(db, cur.referralId, 'booking_abandoned', { reason: cur.status }, deps);
      cur = Object.assign({}, cur, { abandonedAt: new Date(now).toISOString() });
      await doc.ref.set(cur);
      out.abandoned += 1;
    }
    if (cur.sandbox) continue;
    const pay = (cur.payment || {}).status || 'none';
    const attn = cur.attention && cur.attention.kind;
    /* went to pay, and the partner has said neither paid nor failed */
    if (cur.payStartedAt && ['none', 'initiated'].includes(pay) && ['pending_payment', 'initiated', 'handed_over'].includes(cur.status) && !attn
      && now - Date.parse(cur.payStartedAt) > PAY_UNCONFIRMED_MIN * MIN) {
      cur = Object.assign({}, cur, { attention: { kind: 'payment_unconfirmed', label: 'Went to pay; the partner has not confirmed paid or failed', since: new Date(now).toISOString() } });
      await doc.ref.set(cur);
      await tellPfa(db, cur, 'payment_unconfirmed', { label: cur.attention.label }, deps);
      out.attention = (out.attention || 0) + 1;
    }
    /* a refund the partner started and has not finished */
    if ((cur.status === 'refund_initiated' || pay === 'refund_initiated') && !attn && now - (Date.parse(cur.refundStartedAt || cur.updatedAt || '') || now) > REFUND_OVERDUE_DAYS * 24 * HOUR) {
      cur = Object.assign({}, cur, { attention: { kind: 'refund_overdue', label: `Refund started ${REFUND_OVERDUE_DAYS} or more days ago and not finished`, since: new Date(now).toISOString() } });
      await doc.ref.set(cur);
      await tellPfa(db, cur, 'refund_overdue', { label: cur.attention.label }, deps);
      out.attention = (out.attention || 0) + 1;
    }
    /* one gentle email, never a second: stopped before paying, or paid and never joined */
    const email = (cur.contact || {}).email || '';
    const unpaid = ['initiated', 'pending_payment'].includes(cur.status) && ['none', 'initiated', 'failed'].includes(pay) && Boolean((cur.links || {}).payment);
    const paidIdle = pay === 'paid' && cur.status === 'confirmed' && !['connecting', 'in_progress'].includes((cur.fulfilment || {}).status || '');
    const since = now - (Date.parse((paidIdle ? cur.paidAt || cur.createdAt : cur.createdAt) || '') || now);
    if (email && !cur.nudgedAt && !cur.help && (unpaid || paidIdle) && since > NUDGE_AFTER_MIN * MIN && since < NUDGE_UNTIL_HOURS * HOUR) {
      const key = await addKey(db, cur.bookingId);
      cur = Object.assign({}, (await load(db, cur.bookingId)) || cur, { nudgedAt: new Date(now).toISOString(), nudgedFor: paidIdle ? 'paid' : 'unpaid' });
      await doc.ref.set(cur);
      const partner = await CAT.getPartner(db, cur.partnerId).catch(() => null);
      const site = require('../membership-notify').publicSite();
      const send = (deps && deps.send) || require('../membership-notify').send;
      await send({ template: 'consult_waiting', to: email, dedupeKey: `consult_waiting:${cur.bookingId}`, claimBy: 'channel', scrub: true,
        payload: { kind: paidIdle ? 'paid' : 'unpaid', name: (cur.contact || {}).name || '', animal: cur.animal, referralId: cur.referralId, partner: (partner && partner.name) || 'the partner',
          amount: (cur.payment || {}).amount || (cur.price || {}).amount || null, link: `${site}/online-vet?b=${encodeURIComponent(cur.bookingId)}&k=${encodeURIComponent(key)}` } }).catch(() => {});
      out.nudged = (out.nudged || 0) + 1;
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

module.exports = { KEEP_CONTACT_DAYS, ANIMALS, HELP_KINDS, PAY_UNCONFIRMED_MIN, REFUND_OVERDUE_DAYS, NUDGE_AFTER_MIN, NUDGE_UNTIL_HOURS, FIND_TRIES, newBookingId, validate, create, load, open, publicView, partnerView, apply, sync, sandboxStep, tidy, erase, context, fail, addKey, find, paying, help, attention, resolveAttention, nextOf };
