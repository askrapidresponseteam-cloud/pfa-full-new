/* /api/partner/portal   the partner's own portal (partner-portal/ on the site)

   GET  ?view=me            who is signed in, their partner and what they may do
        ?view=overview      their numbers and funnel (lib/channel/insight.js)
        ?view=referrals     their referrals: PFA reference, their booking number, service, dates, statuses
        ?view=referral&ref= one referral's timeline
        ?view=integration   integration status, last synchronisation, event deliveries, failures, report imports
        ?view=export        their referrals as CSV
        ?view=setup&token=  is this setup link still good (no sign-in)
   POST { action }
        setup    { token, password }    set a password from the emailed link (no sign-in)
        forgot   { email }              email a new link (no sign-in; always the same answer)
        secret                          make a new signing secret (administrators)
        test     { timestamp, signature, body }   check a signature without recording anything
        import   { csv }                load a booking report (Model C; operations and administrators)
        retry                           try kept events again (administrators)
        preview  { serviceId }          a link to try the journey in sandbox

   Which partner is being looked at comes only from the signed-in account's
   claim (lib/channel/access.js). There is no partner id in any request to
   this route, so there is none to change. What a partner sees: its own
   referrals and bookings, never a visitor's name, phone or email, never
   another partner, never anything else of PFA's. Verified money and
   attribution records are read only here; the few things a partner can do
   (a new secret, a report import, a retry) are each written to PFA's audit
   log under the partner's own name. */

'use strict';

const firebase = require('../firebase');
const audit = require('../admin-audit');
const M = require('../channel/model');
const CAT = require('../channel/catalogue');
const ACCESS = require('../channel/access');
const SECRETS = require('../channel/secrets');
const INSIGHT = require('../channel/insight');
const ATT = require('../channel/attribution');
const BOOK = require('../channel/bookings');
const HOOKS = require('../channel/webhooks');
const RECON = require('../channel/reconcile');
const PREVIEW = require('../channel/preview');
const BRAND = require('../channel/brand');

function sendJson(response, status, payload) {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.end(JSON.stringify(payload));
}
function readBody(request) {
  if (request.body && typeof request.body === 'object') return Promise.resolve(request.body);
  return new Promise((resolve) => {
    let raw = typeof request.body === 'string' ? request.body : '';
    if (raw) { try { return resolve(JSON.parse(raw)); } catch (_) { return resolve({}); } }
    request.on('data', (chunk) => { raw += chunk; if (raw.length > 1500000) raw = raw.slice(0, 1500000); });
    request.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (_) { resolve({}); } });
    request.on('error', () => resolve({}));
  });
}
function siteUrl() { return require('../public-site').publicSite(); }

function createHandler(deps) {
  const d = deps || {};
  const getDb = d.getDb || firebase.getDb;
  const guard = d.requirePartner || ACCESS.requirePartner;
  const getAuth = d.getAuth || (() => require('firebase-admin/auth').getAuth());
  const record = d.audit || audit.record;

  return async function handler(request, response) {
    if (request.method !== 'GET' && request.method !== 'POST') { response.setHeader('Allow', 'GET, POST'); return sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' }); }
    const now = d.now ? d.now() : Date.now();
    const inner = { now, fieldValue: d.fieldValue };
    const q = request.query || {};
    let db;
    try { db = getDb(); } catch (_) { return sendJson(response, 503, { code: 'UNAVAILABLE', message: 'The portal is not available right now.' }); }
    try {
      /* ---- before sign-in: a white-labelled partner's dress, for its own
         address /partner/<id> (lib/channel/brand.js): name, logo, colour,
         the dashboard's name; nothing else of the partner */
      if (request.method === 'GET' && q.view === 'brand') {
        const id = String(q.p || '').trim().toLowerCase();
        const look = M.ID.test(id) ? BRAND.publicView(await CAT.getPartner(db, id)) : null;
        response.setHeader('X-Robots-Tag', 'noindex');
        if (!look) return sendJson(response, 404, { code: 'NO_DASHBOARD', message: 'There is no dashboard at this address.' });
        return sendJson(response, 200, { ok: true, brand: look });
      }
      /* ---- before sign-in: the emailed link */
      if (request.method === 'GET' && q.view === 'setup') {
        ACCESS.headers(response);
        const snap = await db.collection(ACCESS.SETUP).doc(require('crypto').createHash('sha256').update(String(q.token || ''), 'utf8').digest('hex')).get();
        const s = snap.exists ? snap.data() || {} : null;
        const good = Boolean(s && !s.usedAt && Date.parse(s.expiresAt) > now);
        return sendJson(response, 200, { ok: good, email: good ? s.email : '' });
      }
      let body = {};
      if (request.method === 'POST') {
        body = await readBody(request);
        if (body.action === 'setup') {
          ACCESS.headers(response);
          const out = await ACCESS.completeSetup(db, getAuth(), String(body.token || ''), body.password, now);
          return sendJson(response, out.ok ? 200 : out.status, out.ok ? { ok: true, email: out.email } : { ok: false, code: out.code, message: out.message });
        }
        if (body.action === 'forgot') {
          ACCESS.headers(response);
          if (require('../admin-auth').tooManyFailures(request)) return sendJson(response, 429, { code: 'TOO_MANY_ATTEMPTS', message: 'Too many tries. Try again later.' });
          await ACCESS.forgot(db, getAuth(), d.mail || require('../caregiver-mail'), body.email, siteUrl(), now);
          return sendJson(response, 200, { ok: true, message: 'If that address has an account, a link to set a new password is on its way.' });
        }
      }

      const view = String(q.view || 'me');
      const need = request.method === 'GET'
        ? (view === 'integration' ? 'analytics' : 'analytics')
        : ({ secret: 'integration', retry: 'integration', test: 'integration', import: 'operate', preview: 'analytics' }[body.action] || 'integration');
      const who = await guard(request, response, need, db);
      if (!who) return undefined;
      /* the only partner this request can ever be about */
      const id = who.partner.partnerId;
      const actor = { uid: who.uid, email: who.email, role: `partner:${id}:${who.role}` };
      const filters = { partnerId: id, serviceId: M.ID.test(String(q.service || '')) ? q.service : '', from: q.from, to: q.to, by: ['service', 'location', 'campaign', 'source', 'placement', 'device', 'status', 'visitor'].includes(String(q.by)) ? q.by : 'service', sandbox: q.sandbox === '1', finance: true, q: M.text(q.q, 80), limit: q.limit, status: M.text(q.status, 30) };

      if (request.method === 'GET') {
        const integration = await CAT.getIntegration(db, id);
        if (view === 'me') {
          const services = (await CAT.overview(db, { now })).filter((r) => r.service.partnerId === id);
          return sendJson(response, 200, { ok: true, user: { email: who.email, name: who.name, role: who.role, roleLabel: M.PARTNER_ROLES[who.role].label, can: who.can },
            brand: BRAND.publicView(Object.assign({ partnerId: id }, who.partner)), address: BRAND.address(Object.assign({ partnerId: id }, who.partner), siteUrl()),
            partner: { partnerId: id, name: who.partner.name, status: who.partner.status, model: who.partner.model || 'reconcile', modelLabel: M.MODELS[who.partner.model || 'reconcile'].label, modelLimits: M.MODELS[who.partner.model || 'reconcile'].limits, sandbox: integration.sandbox === true },
            services: services.map((r) => ({ serviceId: r.service.serviceId, name: r.service.name, open: r.state.open, why: r.state.reasons.map((x) => CAT.WHY[x] || x), confirmed: r.service.confirmed === true, price: r.service.price || null })) });
        }
        if (view === 'overview') return sendJson(response, 200, Object.assign({ ok: true }, await INSIGHT.summary(db, filters, inner)));
        if (view === 'referrals') return sendJson(response, 200, Object.assign({ ok: true }, await INSIGHT.explore(db, filters, inner)));
        if (view === 'referral') {
          const referral = await ATT.get(db, String(q.ref || '').toUpperCase());
          /* another partner's referral is, to this one, not there at all */
          if (!referral || referral.partnerId !== id) return sendJson(response, 404, { code: 'NOT_FOUND', message: 'No referral with this reference.' });
          const booking = referral.bookingId ? await BOOK.load(db, referral.bookingId) : null;
          return sendJson(response, 200, { ok: true, referral: INSIGHT.row(referral, booking, { finance: true }), booking: booking ? BOOK.partnerView(booking) : null,
            timeline: (await ATT.timeline(db, referral.referralId)).map((e) => ({ key: e.key, label: (M.STAGE[e.key] || {}).label || e.key, at: e.at, source: e.source, verified: e.verified })) });
        }
        if (view === 'integration') {
          const [secrets, events, runs, errSnap] = await Promise.all([SECRETS.describe(db, id), HOOKS.recent(db, id, 40), RECON.recent(db, id, 10), db.collection(M.C.errors).where('partnerId', '==', id).get()]);
          const errors = errSnap.docs.map((x) => x.data()).filter((e) => !e.resolved && (e.sandbox === true) === (integration.sandbox === true)).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 30)
            .map((e) => ({ at: e.at, operation: e.operation, message: e.message, referralId: e.referralId || '', eventId: e.eventId || '' }));
          return sendJson(response, 200, { ok: true, sandbox: integration.sandbox === true, health: integration.health || { state: 'unknown' }, webhook: integration.webhook || null,
            webhookUrl: `${siteUrl()}/api/v1/partners/${id}/webhooks`, signing: who.can.integration ? secrets.webhook : { set: secrets.webhook.set }, events, failed: events.filter((e) => e.state === 'failed').length,
            runs, errors, reportTemplate: RECON.TEMPLATE, docs: { openapi: `${siteUrl()}/partner-kit/openapi.yaml`, guide: `${siteUrl()}/partner-kit/`, postman: `${siteUrl()}/partner-kit/pfa-partner-api.postman_collection.json` },
            eventTypes: Object.keys(HOOKS.TYPES), tolerance: HOOKS.TOLERANCE_S });
        }
        if (view === 'export') {
          const csv = await INSIGHT.exportCsv(db, filters, inner);
          await record(actor, { module: 'channels', action: 'partner-export', subject: id, detail: `${who.email} downloaded ${id}'s referrals` }, request);
          response.statusCode = 200;
          response.setHeader('Content-Type', 'text/csv; charset=utf-8');
          response.setHeader('Content-Disposition', `attachment; filename="pfa-referrals-${id}-${M.dayOf(now)}.csv"`);
          return response.end(`\ufeff${csv}`);
        }
        return sendJson(response, 400, { code: 'BAD_VIEW' });
      }

      const note = (action, detail) => record(actor, { module: 'channels', action, subject: id, detail: `${who.email} (${M.PARTNER_ROLES[who.role].label}, ${who.partner.name}): ${detail}` }, request);
      if (body.action === 'secret') {
        const made = await SECRETS.rotate(db, id, 'webhook', now);
        await note('secret-rotate', `new signing secret made (ends ${made.last4}); the one before it works for 24 hours more`);
        return sendJson(response, 200, { ok: true, shownOnce: made.secret, keyId: made.keyId, last4: made.last4, note: 'Copy it now: it is not shown again. The secret before it keeps working for 24 hours.' });
      }
      if (body.action === 'test') {
        /* checks what PFA would make of an event, and records nothing */
        const secrets = await SECRETS.current(db, id, 'webhook', now);
        if (!secrets.length) return sendJson(response, 200, { ok: false, step: 'secret', message: 'Make a signing secret first.' });
        const raw = String(body.body || '');
        const checked = HOOKS.verify(secrets, body.timestamp, raw, body.signature, now);
        if (!checked.ok) return sendJson(response, 200, { ok: false, step: checked.why === 'TIMESTAMP' ? 'timestamp' : 'signature', message: checked.why === 'TIMESTAMP' ? 'The timestamp is missing or more than five minutes from now.' : 'The signature does not match. Sign "<timestamp>.<raw body>" with HMAC-SHA256 and your signing secret, in hex.', expectedShape: 'X-PFA-Signature: v1=<64 hex characters>' });
        let parsed;
        try { parsed = JSON.parse(raw); } catch (_) { return sendJson(response, 200, { ok: false, step: 'body', message: 'The body is not JSON.' }); }
        const event = require('../channel/adapters').forPartner(who.partner, { sandbox: false }).readEvent(parsed);
        const known = Boolean(HOOKS.TYPES[event.type]);
        const referral = M.REF.test(event.referralId) ? await ATT.get(db, event.referralId) : null;
        return sendJson(response, 200, { ok: known && Boolean(event.eventId), step: 'read', signature: 'accepted', read: event, typeKnown: known, referralFound: Boolean(referral && referral.partnerId === id), message: !event.eventId ? 'The event has no eventId.' : !known ? 'PFA does not know this event type.' : 'PFA would accept this event. Nothing was recorded.' });
      }
      if (body.action === 'import') {
        try {
          const out = await RECON.run(db, id, String(body.csv || ''), `${who.email} (${who.partner.name})`, inner);
          await note('report-import', `${out.runId}: ${out.rows} rows, ${out.matched} matched, ${out.updated} updated, ${out.rejected.length} not counted`);
          return sendJson(response, 200, { ok: true, run: out });
        } catch (error) {
          if (error && error.code) return sendJson(response, 422, { code: error.code, message: error.message });
          throw error;
        }
      }
      if (body.action === 'retry') {
        const n = await HOOKS.retry(db, inner, id);
        await note('events-retry', `${n} kept event${n === 1 ? '' : 's'} went through`);
        return sendJson(response, 200, { ok: true, retried: n });
      }
      if (body.action === 'preview') {
        const service = await CAT.getService(db, id, String(body.serviceId || ''));
        if (!service || !service.page) return sendJson(response, 404, { code: 'NOT_FOUND' });
        return sendJson(response, 200, { ok: true, url: `${siteUrl()}/${service.page}?preview=${PREVIEW.make(id, now)}` });
      }
      return sendJson(response, 400, { code: 'BAD_ACTION' });
    } catch (error) {
      console.error('partner portal failed', error && error.message);
      return sendJson(response, 500, { code: 'SERVER_ERROR', message: 'That could not be done just now.' });
    }
  };
}

module.exports = createHandler({});
module.exports._private = { createHandler };
