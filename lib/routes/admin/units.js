'use strict';

/* GET  /api/admin/units                  every unit with a portal, with how
                                          it is doing (team, last entry, last report)
   GET  /api/admin/units?directory=1      the PFA units directory, to fill a
                                          new unit's details from
   GET  /api/admin/units?slug=&reports=1  one unit's weekly reports
   POST /api/admin/units { action: 'add', city, name, state, district,
                           address, phone, email, repName, repEmail, repPhone }
   POST /api/admin/units { action: 'resend', slug }
   POST /api/admin/units { action: 'status', slug, status: 'active' | 'suspended' }

   Owner, 29 Nov 2026: "Whenever a new unit is added, the system should
   automatically create its account and send secure login setup instructions
   directly to its authorised representative." Adding a unit here does all
   of that in the one press: the unit, its record numbers' code, its lead's
   account, and the email with the setup link (lib/unit-accounts.js). The
   panel is told whether the email went; if it did not, it is given the link
   to pass on.

   Needs "Unit portals" in the person's panel access. Every change is in the
   audit log. A unit is never deleted: it is switched off, and its people
   with it, and can be switched on again. */

const adminAuth = require('../../admin-auth');
const { getDb } = require('../../firebase');
const audit = require('../../admin-audit');
const UNITS = require('../../unit-portal');
const ACCOUNTS = require('../../unit-accounts');
const REPORT = require('../../unit-report');
const mail = require('../../caregiver-mail');
const { canAccess } = require('../../admin-modules');

function sendJson(response, status, payload) {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.end(JSON.stringify(payload));
}
function readBody(request) {
  if (request.body && typeof request.body === 'object') return Promise.resolve(request.body);
  return new Promise((resolve) => {
    let raw = '';
    request.on('data', (c) => { raw += c; if (raw.length > 20000) raw = raw.slice(0, 20000); });
    request.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (_) { resolve({}); } });
    request.on('error', () => resolve({}));
  });
}
function queryOf(request) {
  if (request.query && Object.keys(request.query).length) return request.query;
  try { return Object.fromEntries(new URL(request.url, 'http://x').searchParams); } catch (_) { return {}; }
}

function directory() {
  try {
    const d = require('../../../assets/unit-pages.json');
    return (d.units || []).map((u) => ({ slug: u.slug, city: u.city, state: u.state, head: u.head || '', email: u.email || '', phone: (u.phones || [])[0] || '', address: u.address || '' }));
  } catch (_) { return []; }
}

function createHandler(deps) {
  const d = deps || {};
  const db0 = d.getDb || getDb;
  const authOf = d.getAuth || (() => { getDb(); return require('firebase-admin/auth').getAuth(); });
  const mailer = d.mail || mail;
  const now = d.now || (() => Date.now());
  const requireAdmin = d.requireAdmin || adminAuth.requireAdmin;

  return async function handler(request, response) {
    const who = await requireAdmin(request, response, 'unitportals');
    if (!who) return undefined;
    try {
      const db = db0();
      if (request.method === 'GET') {
        const q = queryOf(request);
        if (q.directory) {
          const have = new Set((await UNITS.listUnits(db)).map((u) => u.slug));
          return sendJson(response, 200, { ok: true, units: directory().map((u) => Object.assign(u, { hasPortal: have.has(u.slug) })) });
        }
        if (q.slug && q.reports) {
          const rows = (await UNITS.all(db, String(q.slug), 'reports')).sort((a, b) => String(b.week && b.week.from).localeCompare(String(a.week && a.week.from)));
          return sendJson(response, 200, { ok: true, /* the money lines only for those who may see payments: the
             weekly email to headquarters leaves them out for the same reason */
          rows: rows.slice(0, 52).map((r) => ({ week: r.week, early: Boolean(r.early), madeAt: r.madeAt, sent: r.sent, animals: REPORT.animalLines(r), money: canAccess(who, 'payments') ? REPORT.moneyLines(r) : [] })) });
        }
        const units = await UNITS.listUnits(db);
        const out = [];
        for (const u of units) {
          const [team, log, reports] = await Promise.all([UNITS.members(db, u.slug), UNITS.all(db, u.slug, 'log'), UNITS.all(db, u.slug, 'reports')]);
          const last = log.map((l) => l.at).sort().pop() || '';
          const lead = team.find((m) => m.role === 'lead' && m.active !== false);
          out.push({
            slug: u.slug, name: u.name, city: u.city || '', state: u.state || '', code: u.code, status: u.status, createdAt: u.createdAt,
            rep: u.rep, team: team.filter((m) => m.active !== false).length, leadSetUp: Boolean(lead && log.some((l) => l.action === 'password-set' && l.subject === lead.email)),
            lastActivity: last, lastReport: reports.map((r) => r.week && r.week.from).sort().pop() || ''
          });
        }
        return sendJson(response, 200, { ok: true, units: out, mailOn: mailer.isConfigured(), portalUrl: ACCOUNTS.portalUrl(), nextReport: `${REPORT.mondayOf(now() + 7 * 864e5)} 09:00` });
      }
      if (request.method !== 'POST') { response.setHeader('Allow', 'GET, POST'); return sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' }); }
      const body = await readBody(request);
      const t = now();

      if (body.action === 'add') {
        const c = UNITS.checkUnit(body);
        if (!c.ok) return sendJson(response, 400, { code: 'BAD_UNIT', message: c.message });
        if (await UNITS.getUnit(db, c.slug)) return sendJson(response, 409, { code: 'EXISTS', message: `${c.name} already has a portal. Use Resend if its lead needs the setup link again.` });
        const taken = new Set((await UNITS.listUnits(db)).map((u) => u.code));
        const unit = {
          slug: c.slug, name: c.name, city: c.city, state: c.state, district: c.district, address: c.address, phone: c.phone, email: c.email,
          rep: c.rep, code: UNITS.codeFor(c.slug, taken), status: 'active', createdAt: new Date(t).toISOString(), createdBy: { uid: who.uid || '', email: who.email || '' }
        };
        await UNITS.unitRef(db, c.slug).set(unit);
        const made = await ACCOUNTS.provision(db, authOf(), unit, { email: c.rep.email, name: c.rep.name, phone: c.rep.phone, role: 'lead' }, { uid: who.uid, email: who.email, name: who.name }, t);
        if (!made.ok) {
          await UNITS.unitRef(db, c.slug).set({ status: 'suspended', note: made.message }, { merge: true });
          return sendJson(response, made.status || 400, { code: 'REP_NOT_ADDED', message: `The unit is saved but switched off: ${made.message}` });
        }
        const invite = await ACCOUNTS.sendSetup(db, mailer, unit, made, { nowMs: t, reason: 'welcome' });
        await UNITS.log(db, c.slug, { uid: who.uid, email: who.email, name: who.name, role: 'hq' }, 'unit-created', c.name, `lead ${made.email}, setup link ${invite.sent ? 'emailed' : 'not emailed'}`, t);
        audit.record(who, { module: 'unitportals', action: 'unit-added', subject: c.slug, detail: `${c.name}: lead ${made.email}, setup link ${invite.sent ? 'emailed' : 'not emailed'}` }, request);
        return sendJson(response, 200, {
          ok: true, slug: c.slug, code: unit.code, invite,
          message: invite.sent ? `${c.name}'s portal is ready. ${made.email} has been emailed how to set their password.` : `${c.name}'s portal is ready, but the email did not go. Send ${made.email} the link below.`
        });
      }

      const unit = await UNITS.getUnit(db, UNITS.slugOf(body.slug));
      if (!unit) return sendJson(response, 404, { code: 'NOT_FOUND', message: 'That unit has no portal.' });

      if (body.action === 'resend') {
        const team = await UNITS.members(db, unit.slug);
        const lead = team.find((m) => m.role === 'lead' && m.active !== false && m.email === (unit.rep || {}).email) || team.find((m) => m.role === 'lead' && m.active !== false);
        if (!lead) return sendJson(response, 409, { code: 'NO_LEAD', message: 'This unit has no active lead.' });
        const invite = await ACCOUNTS.sendSetup(db, mailer, unit, lead, { nowMs: t, reason: 'welcome' });
        audit.record(who, { module: 'unitportals', action: 'unit-setup-resent', subject: unit.slug, detail: `${lead.email}: ${invite.sent ? 'emailed' : 'not emailed'}` }, request);
        return sendJson(response, 200, { ok: true, invite, message: invite.sent ? `A new setup link has been emailed to ${lead.email}.` : `The email did not go. Send ${lead.email} the link below.` });
      }
      if (body.action === 'status') {
        const status = body.status === 'active' ? 'active' : 'suspended';
        await UNITS.unitRef(db, unit.slug).set({ status, statusAt: new Date(t).toISOString(), statusBy: who.email || '' }, { merge: true });
        if (status === 'suspended') {
          const auth = authOf();
          for (const m of await UNITS.members(db, unit.slug)) { try { await auth.revokeRefreshTokens(m.uid); } catch (_) { /* their next call is refused anyway */ } }
        }
        await UNITS.log(db, unit.slug, { uid: who.uid, email: who.email, role: 'hq' }, status === 'active' ? 'unit-on' : 'unit-off', unit.name, '', t);
        audit.record(who, { module: 'unitportals', action: `unit-${status}`, subject: unit.slug, detail: unit.name }, request);
        return sendJson(response, 200, { ok: true, status, message: status === 'active' ? `${unit.name}'s portal is on again.` : `${unit.name}'s portal is switched off, and everyone in it signed out. Nothing is deleted.` });
      }
      return sendJson(response, 400, { code: 'BAD_ACTION', message: 'Unknown action.' });
    } catch (error) {
      console.error('admin units', error && error.message);
      return sendJson(response, 500, { code: 'FAILED', message: 'That could not be done just now. Try again.' });
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
