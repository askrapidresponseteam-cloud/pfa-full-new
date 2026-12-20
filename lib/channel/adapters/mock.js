'use strict';

/* The mock partner: answers for any partner that is in sandbox, so the
   whole journey, the panel and the partner's portal can be tried before the
   partner has given PFA an API. It keeps nothing of its own: each answer is
   worked out from the booking's own record, its chosen scenario and the
   time since it was made, so a booking moves by itself as a real one would.

   Scenarios (chosen in the journey's preview controls):
     normal        paid, a vet joins, consultation completes
     offline       no vet is online
     paymentfail   the first payment fails, the second goes through
     reassign      the first vet does not join, another does
     refund        no vet joins; refunded
     drop          the call drops once and is rejoined
     paystuck      the payment is not confirmed either way for a while,
                   then goes through (the "checking your payment" screen)

   Everything a sandbox makes is marked sandbox: true and is kept out of
   every real number. */

const SCENARIOS = ['normal', 'offline', 'paymentfail', 'reassign', 'refund', 'drop', 'paystuck'];
const STUCK_SECONDS = 25;

function scenarioOf(ctx) {
  const s = String((ctx.booking && ctx.booking.scenario) || ctx.scenario || 'normal');
  return SCENARIOS.includes(s) ? s : 'normal';
}
const secondsSince = (iso, now) => Math.max(0, ((now || Date.now()) - (Date.parse(iso || '') || (now || Date.now()))) / 1000);

/* the paystuck trial: unconfirmed for a while after Pay, then paid */
function stuckDone(ctx) {
  const b = ctx.booking || {};
  return scenarioOf(ctx) === 'paystuck' && (b.payment || {}).status === 'initiated' && Boolean(b.lastPayAt) && secondsSince(b.lastPayAt, ctx.now) >= STUCK_SECONDS;
}

module.exports = {
  id: 'mock',
  SCENARIOS,
  STUCK_SECONDS,
  supports: () => ['payment_successful', 'payment_failed', 'booking_confirmed', 'service_fulfilled', 'booking_cancelled', 'refund_initiated', 'refund_completed'],
  async catalogue(ctx) { return [{ serviceId: ctx.service ? ctx.service.serviceId : 'online-vet', name: 'Online vet consultation', price: { amount: 199, currency: 'INR' } }]; },
  async locations() { return [{ locationId: 'online', name: 'Online, anywhere in India', state: '' }]; },
  async availability(ctx) {
    if (scenarioOf(ctx) === 'offline') return { available: false, detail: 'No veterinarians online right now' };
    return { available: true, detail: '3 veterinarians online now', online: 3 };
  },
  async createBooking(ctx) {
    return { externalRef: `MOCK-${String(ctx.booking.bookingId).slice(-10)}`, status: 'pending_payment', payment: { mode: 'sandbox', amount: ctx.service.price ? ctx.service.price.amount : 199, currency: 'INR' } };
  },
  /* the sandbox's own payment button: stands in for the partner's checkout */
  async pay(ctx) {
    const b = ctx.booking;
    const tries = (Number(b.payTries) || 0) + 1;
    if (scenarioOf(ctx) === 'paymentfail' && tries === 1) return { status: 'failed', tries };
    if (scenarioOf(ctx) === 'paystuck') return { status: 'initiated', tries };
    return { status: 'paid', tries, amount: ctx.service.price ? ctx.service.price.amount : 199, currency: 'INR' };
  },
  async bookingStatus(ctx) { return { status: stuckDone(ctx) ? 'confirmed' : ctx.booking.status, externalRef: ctx.booking.externalRef || '' }; },
  async paymentStatus(ctx) { return { status: stuckDone(ctx) ? 'paid' : (ctx.booking.payment || {}).status || 'none', amount: (ctx.booking.payment || {}).amount || (ctx.service && ctx.service.price ? ctx.service.price.amount : 199), currency: 'INR' }; },
  /* once paid and the visitor asks to be connected: who joins, and when */
  async fulfilmentStatus(ctx) {
    const b = ctx.booking;
    const s = scenarioOf(ctx);
    if (!b.connectAt) return { status: 'waiting' };
    const t = secondsSince(b.connectAt, ctx.now);
    if (b.endedAt) return { status: 'fulfilled', documentUrl: 'sandbox:prescription' };
    if (s === 'refund') return t >= 8 ? { status: 'no_show' } : { status: 'connecting', note: 'Contacting an available veterinarian' };
    if (s === 'reassign' && t < 9) return { status: 'connecting', note: t >= 4 ? 'First veterinarian unavailable. Finding another' : 'Contacting an available veterinarian' };
    if (t < 5) return { status: 'connecting', note: 'Contacting an available veterinarian' };
    return { status: 'in_progress', room: { mode: 'sandbox' }, vet: 'Assigned veterinarian (sandbox)' };
  },
  async refundStatus(ctx) { return { status: (ctx.booking.payment || {}).status === 'refunded' ? 'refunded' : 'none' }; },
  readEvent(body) { return require('./generic').readEvent(body); }
};
