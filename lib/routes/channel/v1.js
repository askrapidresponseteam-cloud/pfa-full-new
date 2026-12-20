'use strict';

/* /api/v1/...  the partner platform's public API.

   For the website's own pages (no sign-in; limited per caller):
     GET  /api/v1/partners/services[?page=&preview=]   services open right now
     POST /api/v1/track                                a card was shown or pressed
     POST /api/v1/referrals                            a journey begins -> referralId
     POST /api/v1/referrals/events                     a step PFA's own page saw
     GET  /api/v1/availability?referralId=             is the partner taking bookings
     POST /api/v1/bookings                             the visitor's details -> a booking
     GET  /api/v1/bookings/{bookingId}?key=            the visitor's own booking
     POST /api/v1/bookings/{bookingId}/sandbox         sandbox only: pay, connect, end
     POST /api/v1/bookings/find                        "Check my booking": reference and mobile -> a key
     POST /api/v1/bookings/{bookingId}/paying          the visitor pressed Pay (the partner owes an answer)
     POST /api/v1/bookings/{bookingId}/help            "Help with this booking"

   For a partner's systems (signed, see lib/channel/webhooks.js):
     POST /api/v1/partners/{partnerId}/webhooks

   For a partner's signed-in people (the portal's routes, under the names
   the integration specification gives them):
     GET  /api/v1/partners/referrals
     GET  /api/v1/partners/analytics

   Every route that starts or moves a booking asks lib/channel/catalogue.js
   whether the service is open, so a service switched off in the panel
   cannot be booked by calling the API directly. */

const M = require('../../channel/model');
const CAT = require('../../channel/catalogue');
const ATT = require('../../channel/attribution');
const BOOK = require('../../channel/bookings');
const HOOKS = require('../../channel/webhooks');
const PREVIEW = require('../../channel/preview');
const ADAPTERS = require('../../channel/adapters');
const firebase = require('../../firebase');

function sendJson(response, status, payload, cache) {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', cache || 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.end(JSON.stringify(payload));
}
function readBody(request, max) {
  if (request.body && typeof request.body === 'object' && !Buffer.isBuffer(request.body)) return Promise.resolve(request.body);
  return new Promise((resolve) => {
    let raw = typeof request.body === 'string' ? request.body : '';
    if (raw) { try { return resolve(JSON.parse(raw)); } catch (_) { return resolve({}); } }
    if (!request.on) return resolve({});
    request.on('data', (c) => { raw += c; if (raw.length > (max || 60000)) raw = raw.slice(0, max || 60000); });
    request.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (_) { resolve({}); } });
    request.on('error', () => resolve({}));
  });
}
/* the body exactly as it was sent, for checking a signature */
function rawBody(request) {
  if (Buffer.isBuffer(request.rawBody)) return Promise.resolve(request.rawBody.toString('utf8'));
  if (typeof request.rawBody === 'string') return Promise.resolve(request.rawBody);
  if (typeof request.body === 'string') return Promise.resolve(request.body);
  return new Promise((resolve) => {
    let raw = '';
    if (!request.on) return resolve('');
    request.on('data', (c) => { raw += c; if (raw.length > 200000) raw = raw.slice(0, 200000); });
    request.on('end', () => resolve(raw));
    request.on('error', () => resolve(''));
  });
}

/* how many of each kind of call one caller may make a minute */
const LIMITS = { track: 120, events: 120, read: 120, referrals: 20, bookings: 8, webhooks: 600, find: 10, help: 10 };
const seen = new Map();
function tooMany(request, kind, now) {
  let ip = '';
  try { ip = require('../../client-ip').clientIp(request) || ''; } catch (_) { ip = ''; }
  const key = `${kind}:${ip || 'unknown'}`;
  const t = now || Date.now();
  const hit = seen.get(key);
  if (!hit || t - hit.from > 60000) { seen.set(key, { from: t, count: 1 }); if (seen.size > 5000) seen.clear(); return false; }
  hit.count += 1;
  return hit.count > LIMITS[kind];
}

function pathOf(request) {
  try {
    return new URL(request.url || '', 'https://pfa.local').pathname.replace(/^\/api\/?/, '').replace(/\/+$/, '').split('/').slice(1);
  } catch (_) { return []; }
}

function createHandler(deps) {
  const d = deps || {};
  const getDb = d.getDb || firebase.getDb;
  const now = () => (d.now ? d.now() : Date.now());
  const inner = () => ({ now: now(), fieldValue: d.fieldValue, fetch: d.fetch });

  async function rowFor(db, partnerId, serviceId, previewKey) {
    const [partner, service, integration] = await Promise.all([CAT.getPartner(db, partnerId), CAT.getService(db, partnerId, serviceId), CAT.getIntegration(db, partnerId)]);
    if (!partner || !service) return null;
    const preview = PREVIEW.valid(partnerId, previewKey, now());
    return { partner, service, integration, preview, state: CAT.effective(partner, service, integration, { now: now(), preview }) };
  }

  return async function handler(request, response) {
    const parts = d.parts ? d.parts(request) : pathOf(request);
    const method = request.method;
    const q = request.query || {};
    let db;
    try { db = getDb(); } catch (_) { return sendJson(response, 503, { ok: false, code: 'UNAVAILABLE', message: 'This is not available right now.' }); }
    try {
      /* ---- a partner's signed events */
      if (parts[0] === 'partners' && parts[2] === 'webhooks' && parts.length === 3) {
        if (method !== 'POST') { response.setHeader('Allow', 'POST'); return sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' }); }
        if (tooMany(request, 'webhooks', now())) return sendJson(response, 429, { ok: false, code: 'TOO_MANY' });
        if (!M.ID.test(parts[1])) return sendJson(response, 404, { ok: false, code: 'UNKNOWN_PARTNER' });
        const out = await HOOKS.receive(db, parts[1], await rawBody(request), request.headers || {}, inner());
        return sendJson(response, out.status, out.body);
      }
      /* ---- the portal's two, under their specification names */
      if (parts[0] === 'partners' && (parts[1] === 'referrals' || parts[1] === 'analytics') && parts.length === 2) {
        request.query = Object.assign({}, q, { view: parts[1] === 'referrals' ? 'referrals' : 'overview' });
        return require('../partner-portal.js')(request, response);
      }
      /* ---- what is on offer right now */
      if (parts[0] === 'partners' && parts[1] === 'services' && parts.length === 2) {
        if (method !== 'GET') { response.setHeader('Allow', 'GET'); return sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' }); }
        if (tooMany(request, 'read', now())) return sendJson(response, 429, { ok: false, code: 'TOO_MANY' });
        const rows = await CAT.overview(db, { now: now() });
        const page = String(q.page || '');
        const out = [];
        for (const r of rows) {
          if (page && r.service.page !== page) continue;
          const preview = PREVIEW.valid(r.service.partnerId, q.preview, now());
          const state = preview ? CAT.effective(r.partner, r.service, r.integration, { now: now(), preview: true }) : r.state;
          if (!state.open) continue;
          out.push(Object.assign(CAT.publicService(r), { preview, placement: r.placement, stages: M.STAGES.map((s) => s.key) }));
        }
        /* a preview is one person's; the open list is everyone's and may be kept a few seconds */
        return sendJson(response, 200, { ok: true, services: out }, q.preview ? 'no-store' : 'public, max-age=0, s-maxage=10, stale-while-revalidate=30');
      }
      /* ---- a card shown or pressed */
      if (parts[0] === 'track' && parts.length === 1) {
        if (method !== 'POST') { response.setHeader('Allow', 'POST'); return sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' }); }
        if (tooMany(request, 'track', now())) return sendJson(response, 429, { ok: false, code: 'TOO_MANY' });
        const body = await readBody(request);
        if (require('../../analytics').isBot(String((request.headers || {})['user-agent'] || ''))) return sendJson(response, 200, { ok: true });
        const row = await rowFor(db, String(body.partnerId || ''), String(body.serviceId || ''), body.preview);
        if (!row || !row.state.open) return sendJson(response, 200, { ok: true });
        await ATT.count(db, { partnerId: row.partner.partnerId, serviceId: row.service.serviceId, kind: body.kind, placement: body.placement, visitorId: body.visitorId, sandbox: row.preview }, inner());
        return sendJson(response, 200, { ok: true });
      }
      /* ---- a journey begins */
      if (parts[0] === 'referrals' && parts.length === 1) {
        if (method !== 'POST') { response.setHeader('Allow', 'POST'); return sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' }); }
        if (tooMany(request, 'referrals', now())) return sendJson(response, 429, { ok: false, code: 'TOO_MANY', message: 'Too many tries. Wait a minute and try again.' });
        const body = await readBody(request);
        const row = await rowFor(db, String(body.partnerId || ''), String(body.serviceId || ''), body.preview);
        if (!row || !row.state.open) return sendJson(response, 409, { ok: false, code: 'SERVICE_OFF', message: 'This service is not available right now.' });
        const referral = await ATT.start(db, Object.assign({}, body, { partnerId: row.partner.partnerId, serviceId: row.service.serviceId, sandbox: row.preview }), request, inner());
        await ATT.record(db, referral.referralId, 'details_viewed', {}, inner());
        return sendJson(response, 200, { ok: true, referralId: referral.referralId, sandbox: referral.sandbox });
      }
      /* ---- a step PFA's own page saw */
      if (parts[0] === 'referrals' && parts[1] === 'events' && parts.length === 2) {
        if (method !== 'POST') { response.setHeader('Allow', 'POST'); return sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' }); }
        if (tooMany(request, 'events', now())) return sendJson(response, 429, { ok: false, code: 'TOO_MANY' });
        const body = await readBody(request);
        const key = String(body.event || body.key || '');
        if (!M.REF.test(String(body.referralId || '')) || !M.STAGE[key]) return sendJson(response, 400, { ok: false, code: 'BAD_EVENT' });
        /* what only a partner can say is refused here, whoever asks */
        if (M.STAGE[key].by === 'partner') return sendJson(response, 403, { ok: false, code: 'NEEDS_PARTNER', message: 'This stage is recorded only on the partner\u2019s verified word.' });
        const out = await ATT.record(db, body.referralId, key, { source: 'pfa' }, inner());
        return sendJson(response, out.recorded || out.reason === 'DUPLICATE' ? 200 : 404, { ok: out.recorded || out.reason === 'DUPLICATE', recorded: out.recorded });
      }
      /* ---- is the partner taking bookings */
      if (parts[0] === 'availability' && parts.length === 1) {
        if (method !== 'GET') { response.setHeader('Allow', 'GET'); return sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' }); }
        if (tooMany(request, 'read', now())) return sendJson(response, 429, { ok: false, code: 'TOO_MANY' });
        const referral = await ATT.get(db, String(q.referralId || ''));
        if (!referral) return sendJson(response, 404, { ok: false, code: 'NO_REFERRAL' });
        const [partner, service, integration] = await Promise.all([CAT.getPartner(db, referral.partnerId), CAT.getService(db, referral.partnerId, referral.serviceId), CAT.getIntegration(db, referral.partnerId)]);
        const state = CAT.effective(partner, service, integration, { now: now(), preview: referral.sandbox === true });
        if (!state.open) return sendJson(response, 200, { ok: true, available: false, off: true });
        let answer = { available: true, detail: '' };
        /* a preview runs against the mock partner; a visitor never does */
        const useInt = Object.assign({}, integration, { sandbox: referral.sandbox === true });
        try {
          answer = await ADAPTERS.forPartner(partner, useInt).availability({ db, partner, service, integration: useInt, scenario: String(q.scenario || ''), now: now(), fetch: d.fetch });
        } catch (error) {
          if (!(error && error.code === 'NOT_SUPPORTED')) {
            await ATT.record(db, referral.referralId, 'integration_failed', { reason: 'availability' }, inner());
            if (!useInt.sandbox) await CAT.noteHealth(db, partner.partnerId, false, `availability: ${error && error.message}`, now());
            return sendJson(response, 200, { ok: true, available: false, unknown: true });
          }
        }
        await ATT.record(db, referral.referralId, 'availability_checked', {}, inner());
        return sendJson(response, 200, { ok: true, available: answer.available !== false, detail: M.text(answer.detail, 120), verified: Boolean(answer.detail) });
      }
      /* ---- the visitor's details -> a booking */
      if (parts[0] === 'bookings' && parts.length === 1) {
        if (method !== 'POST') { response.setHeader('Allow', 'POST'); return sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' }); }
        if (tooMany(request, 'bookings', now())) return sendJson(response, 429, { ok: false, code: 'TOO_MANY', message: 'Too many tries. Wait a minute and try again.' });
        const body = await readBody(request);
        try {
          const made = await BOOK.create(db, body, request, inner());
          return sendJson(response, 200, Object.assign({ ok: true }, made));
        } catch (error) {
          const status = { INVALID: 422, NO_REFERRAL: 404, SERVICE_OFF: 409, ALREADY_BOOKED: 409, PARTNER_FAILED: 502, OPEN_PAID: 409 }[error && error.code];
          if (!status) throw error;
          return sendJson(response, status, { ok: false, code: error.code, message: error.message, problems: error.problems, since: error.since, ending: error.ending });
        }
      }
      /* ---- "Check my booking", from any phone */
      if (parts[0] === 'bookings' && parts[1] === 'find' && parts.length === 2) {
        if (method !== 'POST') { response.setHeader('Allow', 'POST'); return sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' }); }
        if (tooMany(request, 'find', now())) return sendJson(response, 429, { ok: false, code: 'TOO_MANY', message: 'Too many tries. Wait a minute and try again.' });
        const body = await readBody(request);
        const found = await BOOK.find(db, body.reference, body.phone, inner());
        return sendJson(response, found.ok ? 200 : found.code === 'LOCKED' ? 423 : 404, found);
      }
      /* ---- the visitor's own booking: works whether or not the service is still on */
      if (parts[0] === 'bookings' && M.BOOKING.test(String(parts[1] || '')) && parts.length <= 3) {
        if (tooMany(request, 'read', now())) return sendJson(response, 429, { ok: false, code: 'TOO_MANY' });
        const body = method === 'POST' ? await readBody(request) : {};
        const mine = await BOOK.open(db, parts[1], String(q.key || body.key || ''));
        if (!mine) return sendJson(response, 404, { ok: false, code: 'NOT_FOUND', message: 'No booking opens with this number and key.' });
        if (parts[2] === 'paying') {
          if (method !== 'POST') { response.setHeader('Allow', 'POST'); return sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' }); }
          const stamped = await BOOK.paying(db, parts[1], inner());
          return sendJson(response, 200, { ok: true, booking: BOOK.publicView(stamped || mine) });
        }
        if (parts[2] === 'help') {
          if (method !== 'POST') { response.setHeader('Allow', 'POST'); return sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' }); }
          if (tooMany(request, 'help', now())) return sendJson(response, 429, { ok: false, code: 'TOO_MANY', message: 'Too many tries. Wait a minute and try again.' });
          try {
            const got = await BOOK.help(db, parts[1], String(body.kind || ''), body.note, Object.assign(inner(), d.send ? { send: d.send } : {}));
            const partner = await CAT.getPartner(db, mine.partnerId);
            return sendJson(response, 200, { ok: true, outcome: got.outcome, help: got.help, booking: BOOK.publicView(got.booking), partner: partner ? { name: partner.name, support: partner.support || '', website: partner.website || '' } : null });
          } catch (error) {
            if (error && error.code === 'BAD_KIND') return sendJson(response, 422, { ok: false, code: error.code, message: error.message });
            throw error;
          }
        }
        if (parts[2] === 'sandbox') {
          if (method !== 'POST') { response.setHeader('Allow', 'POST'); return sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' }); }
          try { return sendJson(response, 200, { ok: true, booking: BOOK.publicView(await BOOK.sandboxStep(db, parts[1], String(body.step || ''), inner())) }); } catch (error) {
            if (error && (error.code === 'NOT_SANDBOX' || error.code === 'BAD_STEP')) return sendJson(response, 403, { ok: false, code: error.code, message: error.message });
            throw error;
          }
        }
        if (parts.length !== 2 || method !== 'GET') { response.setHeader('Allow', 'GET'); return sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' }); }
        const fresh = (mine.sandbox || mine.model === 'native') ? await BOOK.sync(db, parts[1], inner()) : mine;
        const partner = await CAT.getPartner(db, mine.partnerId);
        return sendJson(response, 200, { ok: true, booking: BOOK.publicView(fresh || mine), partner: partner ? { name: partner.name, support: partner.support || '', website: partner.website || '' } : null });
      }
      return sendJson(response, 404, { code: 'NOT_FOUND', message: 'Unknown API route.' });
    } catch (error) {
      console.error('partner api failed', parts.join('/'), error && error.message);
      return sendJson(response, 500, { ok: false, code: 'SERVER_ERROR', message: 'Something went wrong on our side. Please try again.' });
    }
  };
}

module.exports = createHandler({});
module.exports._private = { createHandler, pathOf, tooMany, _clear: () => seen.clear(), LIMITS, resetLimits: () => seen.clear() };
