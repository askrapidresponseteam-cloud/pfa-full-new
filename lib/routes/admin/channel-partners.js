/* GET  /api/admin/channel-partners
     (none)                 every partner with its services, switches, placements, integration and health
     ?view=partner&id=      one partner in full: users, secrets (never shown), events, report imports, errors
     ?view=analytics        the dashboard (see lib/channel/insight.js for the filters)
     ?view=referrals        the referral explorer
     ?view=referral&ref=    one referral with its whole timeline
     ?view=export           the explorer's rows as CSV
     ?view=log              who changed what in this section
   POST /api/admin/channel-partners   { action, ... }
     create, update, status, service, service-switch, placement, integration, location,
     agreement, user-add, user-set, user-link, secret, import, retry-events, resolve,
     preview, erase

   The Channel Partners section of the panel (owner, 19 Dec 2026). Who may
   do what is lib/channel/access.js: a Partner Manager changes things, an
   Analytics Viewer reads, a Finance Viewer also sees money and the
   commercial arrangement, a super administrator all of it. Every change is
   in the audit log, with who, when, from what, to what and why, before the
   answer goes back. */

'use strict';

const adminAuth = require('../../admin-auth');
const audit = require('../../admin-audit');
const firebase = require('../../firebase');
const M = require('../../channel/model');
const CAT = require('../../channel/catalogue');
const BRAND = require('../../channel/brand');
const ACCESS = require('../../channel/access');
const SECRETS = require('../../channel/secrets');
const INSIGHT = require('../../channel/insight');
const ATT = require('../../channel/attribution');
const BOOK = require('../../channel/bookings');
const HOOKS = require('../../channel/webhooks');
const RECON = require('../../channel/reconcile');
const PREVIEW = require('../../channel/preview');
const V = require('../../site-visibility');

const MODULE = 'channels';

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

function siteUrl() { return require('../../public-site').publicSite(); }

async function listing(db, role, now) {
  await CAT.seed(db, now);
  const [partners, rows] = await Promise.all([CAT.listPartners(db), CAT.overview(db, { now })]);
  const out = [];
  for (const p of partners) {
    const integration = await CAT.getIntegration(db, p.partnerId);
    const mine = rows.filter((r) => r.service.partnerId === p.partnerId);
    out.push({
      partner: p, modelLabel: M.MODELS[p.model || 'reconcile'].label, modelLimits: M.MODELS[p.model || 'reconcile'].limits,
      integration: { sandbox: integration.sandbox === true, health: integration.health || { state: 'unknown' }, webhook: integration.webhook || null, baseUrl: integration.baseUrl || '', endpoints: integration.endpoints || {}, checkHealth: integration.checkHealth === true },
      services: mine.map((r) => ({ service: r.service, placement: r.placement, open: r.state.open, why: r.state.reasons.map((x) => CAT.WHY[x] || x) }))
    });
  }
  return { ok: true, role: { key: role.key, label: role.label, manage: role.manage, finance: role.finance }, partners: out, models: M.MODELS, placements: M.PLACEMENTS, agreements: M.AGREEMENT_TYPES, partnerRoles: M.PARTNER_ROLES, stages: M.STAGES, site: siteUrl() };
}

async function onePartner(db, id, role, now) {
  const partner = await CAT.getPartner(db, id);
  if (!partner) return null;
  const [users, secrets, events, runs, errSnap, locations, agreement] = await Promise.all([
    ACCESS.listUsers(db, id), SECRETS.describe(db, id), HOOKS.recent(db, id, 30), RECON.recent(db, id, 10),
    db.collection(M.C.errors).where('partnerId', '==', id).get(), CAT.listLocations(db, id), CAT.getAgreement(db, id)
  ]);
  const errors = errSnap.docs.map((d) => Object.assign({ id: d.id }, d.data())).filter((e) => !e.resolved && !e.sandbox).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 30);
  return {
    ok: true, partner, users, secrets, events, runs, errors, locations,
    agreement: role.finance ? agreement : { type: agreement.type, enabled: agreement.enabled, hidden: true },
    webhookUrl: `${siteUrl()}/api/v1/partners/${id}/webhooks`, portalUrl: ACCESS.portalUrl(siteUrl(), Object.assign({ partnerId: id }, partner)), brand: BRAND.publicView(Object.assign({ partnerId: id }, partner)), reportTemplate: RECON.TEMPLATE
  };
}

function createHandler(deps) {
  const d = deps || {};
  const getDb = d.getDb || firebase.getDb;
  const requireAdmin = d.requireAdmin || adminAuth.requireAdmin;
  const getAuth = d.getAuth || (() => require('firebase-admin/auth').getAuth());
  const mailer = () => d.mail || require('../../caregiver-mail');
  const record = d.audit || audit.record;

  return async function handler(request, response) {
    /* the section's own module opens it; which of the three roles they hold decides the rest */
    const who = await requireAdmin(request, response, MODULE);
    if (!who) return undefined;
    const role = ACCESS.pfaRole(who);
    if (!role) return sendJson(response, 403, { code: 'FORBIDDEN', module: MODULE, message: 'Your account does not include Channel Partners. A super admin can add it under People.' });
    if (request.method !== 'GET' && request.method !== 'POST') { response.setHeader('Allow', 'GET, POST'); return sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' }); }
    const now = d.now ? d.now() : Date.now();
    const inner = { now, fieldValue: d.fieldValue };
    const db = getDb();
    const q = request.query || {};
    try {
      if (request.method === 'GET') {
        const view = String(q.view || '');
        const filters = { partnerId: M.ID.test(String(q.partner || '')) ? q.partner : '', serviceId: M.ID.test(String(q.service || '')) ? q.service : '', from: q.from, to: q.to, by: String(q.by || ''), sandbox: q.sandbox === '1', finance: role.finance === true,
          location: M.text(q.location, 40), campaign: M.text(q.campaign, 40), source: M.text(q.source, 80), placement: M.text(q.placement, 40), device: M.text(q.device, 20), status: M.text(q.status, 30), visitor: M.text(q.visitor, 20), q: M.text(q.q, 80), limit: q.limit };
        if (!view) {
          /* Needs attention (20 Dec 2026): bookings a person must look at, newest first; the
             visitor's own details only for those who manage, as on a referral */
          const attention = (await BOOK.attention(db)).map((r) => (role.manage ? r : Object.assign({}, r, { name: '', phone: '', email: '' })));
          return sendJson(response, 200, Object.assign(await listing(db, role, now), { attention }));
        }
        if (view === 'partner') { const out = await onePartner(db, String(q.id || ''), role, now); return out ? sendJson(response, 200, out) : sendJson(response, 404, { code: 'NOT_FOUND' }); }
        if (view === 'analytics') return sendJson(response, 200, Object.assign({ ok: true }, await INSIGHT.summary(db, filters, inner)));
        if (view === 'referrals') return sendJson(response, 200, Object.assign({ ok: true }, await INSIGHT.explore(db, filters, inner)));
        if (view === 'referral') {
          const referral = await ATT.get(db, String(q.ref || '').toUpperCase());
          if (!referral) return sendJson(response, 404, { code: 'NOT_FOUND', message: 'No referral with this reference.' });
          const booking = referral.bookingId ? await BOOK.load(db, referral.bookingId) : null;
          /* the visitor's own details are PFA's to see, for those who manage */
          return sendJson(response, 200, { ok: true, referral: INSIGHT.row(referral, booking, { finance: role.finance }), attribution: { visitorId: referral.visitorId ? `${referral.visitorId.slice(0, 6)}...` : '', sessionId: referral.sessionId ? `${referral.sessionId.slice(0, 6)}...` : '', utm: referral.utm || {}, returning: referral.returning === true },
            booking: booking ? Object.assign(BOOK.partnerView(booking), role.manage ? { contact: booking.contact || null, issue: booking.issue || '', contactClearedAt: booking.contactClearedAt || '' } : {}) : null,
            timeline: (await ATT.timeline(db, referral.referralId)).map((e) => ({ key: e.key, label: (M.STAGE[e.key] || {}).label || e.key, at: e.at, source: e.source, verified: e.verified, meta: e.meta || {} })) });
        }
        if (view === 'export') {
          const csv = await INSIGHT.exportCsv(db, filters, inner);
          await record(who, { module: MODULE, action: 'partner-export', subject: filters.partnerId || 'all partners', detail: `Referrals ${INSIGHT.period(filters, now).from} to ${INSIGHT.period(filters, now).to} downloaded` }, request);
          response.statusCode = 200;
          response.setHeader('Content-Type', 'text/csv; charset=utf-8');
          response.setHeader('Content-Disposition', `attachment; filename="pfa-partner-referrals-${M.dayOf(now)}.csv"`);
          response.setHeader('Cache-Control', 'no-store');
          return response.end(`\ufeff${csv}`);
        }
        if (view === 'log') {
          const log = await audit.read(db, { limit: 200 });
          return sendJson(response, 200, { ok: true, rows: (log.rows || log.entries || log || []).filter((e) => e.module === MODULE).slice(0, 80) });
        }
        return sendJson(response, 400, { code: 'BAD_VIEW' });
      }

      const body = await readBody(request);
      const action = String(body.action || '');
      if (!role.manage && !(action === 'agreement' && role.finance)) return sendJson(response, 403, { code: 'READ_ONLY', message: 'Your account can look, not change. A Partner Manager or super administrator can.' });
      const id = String(body.partnerId || '').trim().toLowerCase();
      const note = (act, subject, detail, outcome) => record(who, { module: MODULE, action: act, subject, detail, outcome }, request);
      const done = async (extra) => sendJson(response, 200, Object.assign(await listing(db, role, now), extra || {}));

      if (action === 'create') {
        const p = await CAT.createPartner(db, body.partner || {}, now);
        await note('partner-create', p.partnerId, `${p.name}: added as a draft, in sandbox`);
        return done({ created: p.partnerId });
      }
      if (!M.ID.test(id) || !(await CAT.getPartner(db, id))) return sendJson(response, 404, { code: 'NOT_FOUND', message: 'No such partner.' });

      if (action === 'update') {
        const p = await CAT.updatePartner(db, id, body.partner || {}, now);
        await note('partner-update', id, `${p.name}: details changed${body.partner && body.partner.model ? `, integration model ${M.MODELS[p.model].label}` : ''}`);
        return done();
      }
      if (action === 'status') {
        /* going live needs a real integration and a confirmed service: a
           sandbox, or wording the partner has not confirmed, is never shown
           to visitors, so it is said here and not left to puzzle anyone */
        const out = await CAT.setPartnerStatus(db, id, String(body.status || ''), body.reason, now);
        V.forget();
        await note('partner-status', id, `${out.partner.name}: ${out.from} to ${out.to}${body.reason ? `. Reason: ${M.text(body.reason, 300)}` : ''}`);
        return done();
      }
      if (action === 'service') {
        const s = await CAT.saveService(db, id, body.service || {}, now);
        V.forget();
        await note('service-save', `${id}/${s.serviceId}`, `${s.name}: details saved${s.confirmed ? ', confirmed by the partner' : ', not yet confirmed by the partner'}`);
        return done();
      }
      if (action === 'service-switch') {
        const out = await CAT.setServiceActive(db, id, String(body.serviceId || ''), body.active === true, now);
        V.forget();
        await note('service-status', `${id}/${out.service.serviceId}`, `${out.service.name}: ${out.from ? 'on' : 'off'} to ${out.to ? 'on' : 'off'}${body.reason ? `. Reason: ${M.text(body.reason, 300)}` : ''}`);
        return done();
      }
      if (action === 'placement') {
        if (!(await CAT.getService(db, id, String(body.serviceId || '')))) return sendJson(response, 404, { code: 'NOT_FOUND' });
        const pl = await CAT.savePlacement(db, id, String(body.serviceId), body.placement || {}, now);
        V.forget();
        await note('placement', `${id}/${body.serviceId}`, `Shown on: ${Object.keys(M.PLACEMENTS).filter((k) => pl[k]).map((k) => M.PLACEMENTS[k].label).join(', ') || 'its own page only'}`);
        return done();
      }
      if (action === 'integration') {
        const was = await CAT.getIntegration(db, id);
        const next = await CAT.saveIntegration(db, id, body.integration || {}, now);
        V.forget();
        await note('integration', id, `Integration settings saved${was.sandbox !== next.sandbox ? `: sandbox ${was.sandbox ? 'on' : 'off'} to ${next.sandbox ? 'on' : 'off'}` : ''}`);
        return done();
      }
      if (action === 'location') {
        const loc = await CAT.saveLocation(db, id, body.location || {}, now);
        await note('location', `${id}/${loc.locationId}`, `${loc.name || loc.locationId}: saved`);
        return sendJson(response, 200, await onePartner(db, id, role, now));
      }
      if (action === 'agreement') {
        if (!role.finance) return sendJson(response, 403, { code: 'FINANCE_ONLY', message: 'The commercial arrangement is for a Finance Viewer or super administrator.' });
        /* only a super administrator approves a commercial arrangement */
        const input = Object.assign({}, body.agreement || {});
        if (input.enabled === true && role.key !== 'super') return sendJson(response, 403, { code: 'SUPER_ONLY', message: 'Only a super administrator can approve a commercial arrangement.' });
        if (role.key !== 'super') delete input.enabled;
        const a = await CAT.saveAgreement(db, id, input, who, now);
        await note('agreement', id, `${M.AGREEMENT_TYPES[a.type]}: ${a.enabled ? 'approved and on' : 'off'}`);
        return sendJson(response, 200, await onePartner(db, id, role, now));
      }
      if (action === 'user-add') {
        try {
          const partner = await CAT.getPartner(db, id);
          const user = await ACCESS.addUser(db, getAuth(), id, body.user || {}, who.email || who.uid, now);
          const made = await ACCESS.setupLink(db, { uid: user.uid, email: user.email, partnerId: id, site: siteUrl(), now });
          let mailed = true;
          try { await mailer().deliver({ to: user.email, template: 'partner_portal_link', payload: Object.assign({ reason: 'welcome', name: user.name, role: M.PARTNER_ROLES[user.role].label, partnerName: partner.name, link: made.link, siteUrl: siteUrl() }, BRAND.mailBits(Object.assign({ partnerId: id }, partner), siteUrl())) }); } catch (_) { mailed = false; }
          await note('partner-user-add', `${id}/${user.email}`, `${M.PARTNER_ROLES[user.role].label} added${mailed ? ', setup link emailed' : ', setup link could not be emailed'}`);
          return sendJson(response, 200, Object.assign(await onePartner(db, id, role, now), { mailed, link: mailed ? undefined : made.link }));
        } catch (error) {
          if (error && error.code) return sendJson(response, 422, { code: error.code, message: error.message });
          throw error;
        }
      }
      if (action === 'user-set') {
        const u = await ACCESS.setUser(db, getAuth(), id, String(body.uid || ''), { role: body.role, active: body.active }, now);
        await note('partner-user-set', `${id}/${u.email}`, `${M.PARTNER_ROLES[u.role].label}, ${u.active ? 'on' : 'switched off'}`);
        return sendJson(response, 200, await onePartner(db, id, role, now));
      }
      if (action === 'user-link') {
        const users = await ACCESS.listUsers(db, id);
        const u = users.find((x) => x.uid === String(body.uid || ''));
        if (!u) return sendJson(response, 404, { code: 'NOT_FOUND' });
        const partner = await CAT.getPartner(db, id);
        const made = await ACCESS.setupLink(db, { uid: u.uid, email: u.email, partnerId: id, site: siteUrl(), now, reason: 'reset' });
        let mailed = true;
        try { await mailer().deliver({ to: u.email, template: 'partner_portal_link', payload: Object.assign({ reason: 'reset', name: u.name, partnerName: partner.name, link: made.link, siteUrl: siteUrl() }, BRAND.mailBits(Object.assign({ partnerId: id }, partner), siteUrl())) }); } catch (_) { mailed = false; }
        await note('partner-user-link', `${id}/${u.email}`, mailed ? 'New password link emailed' : 'New password link could not be emailed');
        return sendJson(response, 200, Object.assign(await onePartner(db, id, role, now), { mailed, link: mailed ? undefined : made.link }));
      }
      if (action === 'secret') {
        const kind = String(body.kind || '');
        if (!SECRETS.KINDS.includes(kind)) return sendJson(response, 400, { code: 'BAD_KIND' });
        /* the API key is the partner's own, given to PFA; the signing secret is made here */
        if (kind === 'api' && !M.text(body.value, 400)) return sendJson(response, 422, { code: 'NO_VALUE', message: 'Paste the API key the partner gave PFA.' });
        const made = await SECRETS.rotate(db, id, kind, now, kind === 'api' ? String(body.value) : '');
        await note('secret-rotate', `${id}/${kind}`, kind === 'webhook' ? `New signing secret made (ends ${made.last4}); the one before it works for 24 hours more` : `Partner API key stored (ends ${made.last4})`);
        return sendJson(response, 200, Object.assign(await onePartner(db, id, role, now), kind === 'webhook' ? { shownOnce: made.secret } : {}));
      }
      if (action === 'import') {
        try {
          const out = await RECON.run(db, id, String(body.csv || ''), who.email || who.uid, inner);
          await note('report-import', id, `${out.runId}: ${out.rows} rows, ${out.matched} matched, ${out.updated} updated, ${out.rejected.length} not counted`);
          return sendJson(response, 200, Object.assign(await onePartner(db, id, role, now), { run: out }));
        } catch (error) {
          if (error && error.code) return sendJson(response, 422, { code: error.code, message: error.message });
          throw error;
        }
      }
      if (action === 'retry-events') {
        const n = await HOOKS.retry(db, inner, id);
        await note('events-retry', id, `${n} kept event${n === 1 ? '' : 's'} went through`);
        return sendJson(response, 200, Object.assign(await onePartner(db, id, role, now), { retried: n }));
      }
      if (action === 'resolve') {
        const ref = db.collection(M.C.errors).doc(String(body.errorId || ''));
        const snap = await ref.get();
        if (snap.exists && (snap.data() || {}).partnerId === id) await ref.set(Object.assign({}, snap.data(), { resolved: true, resolvedBy: who.email || who.uid, resolvedAt: new Date(now).toISOString() }));
        return sendJson(response, 200, await onePartner(db, id, role, now));
      }
      if (action === 'preview') {
        const service = await CAT.getService(db, id, String(body.serviceId || ''));
        if (!service || !service.page) return sendJson(response, 404, { code: 'NOT_FOUND' });
        const key = PREVIEW.make(id, now);
        if (!key) return sendJson(response, 503, { code: 'NO_KEY', message: 'No key to make a preview with. Set CRON_SECRET for the site.' });
        return sendJson(response, 200, { ok: true, url: `${siteUrl()}/${service.page}?preview=${key}`, note: 'Good today and tomorrow. Everything made in a preview is sandbox and stays out of every number.' });
      }
      if (action === 'attention-recheck' || action === 'attention-resolve') {
        const booking = await BOOK.load(db, String(body.bookingId || ''));
        if (!booking || !booking.attention || booking.partnerId !== id) return sendJson(response, 404, { code: 'NOT_FOUND', message: 'This booking no longer needs attention.' });
        if (action === 'attention-recheck') {
          const fresh = (await BOOK.sync(db, booking.bookingId, inner)) || booking;
          await note('attention-recheck', booking.referralId, `Asked ${booking.partnerId} again: booking ${fresh.status}, payment ${(fresh.payment || {}).status || 'none'}`);
          return sendJson(response, 200, { ok: true, status: fresh.status, payment: (fresh.payment || {}).status || 'none', cleared: !fresh.attention, attention: (await BOOK.attention(db)) });
        }
        const why = M.text(body.note, 300);
        if (!why) return sendJson(response, 422, { code: 'NO_NOTE', message: 'Say what was done, in a line. It is kept in the log.' });
        await BOOK.resolveAttention(db, booking.bookingId, who.email || who.uid, why, inner);
        await note('attention-resolve', booking.referralId, `${booking.attention.label || booking.attention.kind}: ${why}`);
        return sendJson(response, 200, { ok: true, attention: (await BOOK.attention(db)) });
      }
      if (action === 'erase') {
        const booking = await BOOK.load(db, String(body.bookingId || ''));
        if (!booking || booking.partnerId !== id) return sendJson(response, 404, { code: 'NOT_FOUND' });
        if (!M.text(body.reason, 300)) return sendJson(response, 422, { code: 'NO_REASON', message: 'Say why the details are being removed.' });
        await BOOK.erase(db, booking.bookingId, now);
        await note('booking-erase', booking.bookingId, `Contact details and issue removed. Reason: ${M.text(body.reason, 300)}`);
        return sendJson(response, 200, { ok: true });
      }
      return sendJson(response, 400, { code: 'BAD_ACTION' });
    } catch (error) {
      if (error && ['BAD_ID', 'NO_NAME', 'EXISTS', 'NOT_FOUND', 'BAD_STATUS', 'ARCHIVED', 'NO_KEY'].includes(error.code)) return sendJson(response, error.code === 'NOT_FOUND' ? 404 : 422, { code: error.code, message: error.message });
      console.error('channel partners failed', error && error.message);
      return sendJson(response, 500, { code: 'SERVER_ERROR', message: 'That could not be done just now. Nothing was changed.' });
    }
  };
}

module.exports = createHandler({});
module.exports._private = { createHandler, listing, onePartner };
