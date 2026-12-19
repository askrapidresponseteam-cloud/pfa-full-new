'use strict';

/* The generic adapter: a partner whose API follows PFA's proposed contract
   (partner-kit/openapi.yaml). Each call goes to the base address and the
   path set for it in the panel; a call with no path set is "not supported".
   In Models B and C nothing needs to be set at all: a booking is a handover
   to the partner's own page with PFA's referral reference on it. */

const TIMEOUT_MS = 8000;

function notSupported(what) {
  return Object.assign(new Error(`${what} is not reported by this partner`), { code: 'NOT_SUPPORTED' });
}

async function call(ctx, name, method, payload) {
  const i = ctx.integration || {};
  const path = (i.endpoints || {})[name];
  if (!i.baseUrl || !path) throw notSupported(name);
  const doFetch = ctx.fetch || fetch;
  const url = i.baseUrl + path.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(String((payload && payload[k]) || '')));
  const response = await doFetch(method === 'GET' && payload ? `${url}${url.includes('?') ? '&' : '?'}${new URLSearchParams(Object.entries(payload).filter(([, v]) => v != null && typeof v !== 'object').map(([k, v]) => [k, String(v)])).toString()}` : url, {
    method,
    headers: Object.assign({ accept: 'application/json', 'x-pfa-partner': String(ctx.partner.partnerId) }, ctx.apiKey ? { authorization: `Bearer ${ctx.apiKey}` } : {}, method === 'GET' ? {} : { 'content-type': 'application/json' }),
    body: method === 'GET' ? undefined : JSON.stringify(payload || {}),
    signal: globalThis.AbortSignal.timeout(TIMEOUT_MS)
  });
  if (!response.ok) throw Object.assign(new Error(`${name}: the partner answered ${response.status}`), { code: 'PARTNER_ERROR', status: response.status });
  return response.json();
}

/* where a visitor is handed over, with the referral reference on the address */
function handoverUrl(ctx) {
  const base = String((ctx.service && ctx.service.handover) || (ctx.partner && ctx.partner.website) || '');
  if (!/^https:\/\//.test(base)) return '';
  const u = new URL(base);
  u.searchParams.set('pfa_ref', ctx.booking.referralId);
  u.searchParams.set('utm_source', 'peopleforanimalsindia.org');
  u.searchParams.set('utm_medium', 'referral');
  return u.toString();
}

const adapter = {
  id: 'generic',
  supports(ctx) {
    const model = (ctx.partner && ctx.partner.model) || 'reconcile';
    /* in every model the partner's own word is needed for these; what
       differs is how it reaches PFA */
    return model === 'native'
      ? ['payment_successful', 'booking_confirmed', 'service_fulfilled', 'booking_cancelled', 'refund_initiated', 'refund_completed', 'payment_failed']
      : ['booking_confirmed', 'payment_successful', 'service_fulfilled', 'booking_cancelled', 'refund_initiated', 'refund_completed'];
  },
  catalogue: (ctx) => call(ctx, 'catalogue', 'GET'),
  locations: (ctx) => call(ctx, 'locations', 'GET'),
  async availability(ctx) {
    if ((ctx.partner.model || 'reconcile') !== 'native') return { available: true, detail: '' };
    return call(ctx, 'availability', 'GET', { serviceId: ctx.service.serviceId });
  },
  async createBooking(ctx) {
    if ((ctx.partner.model || 'reconcile') !== 'native') {
      const url = handoverUrl(ctx);
      if (!url) throw Object.assign(new Error('No handover address is set for this service.'), { code: 'NO_HANDOVER' });
      return { status: 'handed_over', handover: { url } };
    }
    /* only what the visitor agreed to share: never their contact details */
    return call(ctx, 'createBooking', 'POST', { pfaReferralId: ctx.booking.referralId, pfaBookingId: ctx.booking.bookingId, serviceId: ctx.service.serviceId, animalType: ctx.booking.animal, issue: ctx.booking.issue, returnUrl: ctx.returnUrl || '' });
  },
  bookingStatus: (ctx) => call(ctx, 'bookingStatus', 'GET', { bookingId: ctx.booking.externalRef || ctx.booking.bookingId, pfaReferralId: ctx.booking.referralId }),
  paymentStatus: (ctx) => call(ctx, 'paymentStatus', 'GET', { bookingId: ctx.booking.externalRef || ctx.booking.bookingId }),
  fulfilmentStatus: (ctx) => call(ctx, 'fulfilmentStatus', 'GET', { bookingId: ctx.booking.externalRef || ctx.booking.bookingId }),
  refundStatus: (ctx) => call(ctx, 'refundStatus', 'GET', { bookingId: ctx.booking.externalRef || ctx.booking.bookingId }),
  /* the proposed event shape is already PFA's own */
  readEvent(body) {
    const b = body || {};
    return {
      eventId: String(b.eventId || b.id || ''), type: String(b.type || b.eventType || ''), referralId: String(b.pfaReferralId || b.referralId || ''),
      externalRef: String(b.externalBookingId || b.bookingId || ''), serviceId: String(b.serviceId || ''), at: String(b.timestamp || b.occurredAt || ''),
      bookingStatus: String(b.bookingStatus || ''), paymentStatus: String(b.paymentStatus || ''),
      amount: Number.isFinite(Number(b.amount)) ? Number(b.amount) : null, currency: String(b.currency || 'INR').slice(0, 3)
    };
  }
};

module.exports = Object.assign(adapter, { call, handoverUrl, notSupported });
