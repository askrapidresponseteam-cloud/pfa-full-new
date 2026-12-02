'use strict';

/* On-site interns, for the panel (lib/intern-onsite.js; the screen is
   assets/admin-intern-onsite.js). The Internship permission covers it.

   GET  /api/admin/intern-onsite              everyone on the register
   GET  ...?format=csv                        the register as a spreadsheet file
   POST { action: 'save', id?, name, place, startDate, ... }   add or correct
   POST { action: 'mark', id, date, minutes, note?, remove? }  one day's attendance
   POST { action: 'status', id, to: active|completed|withdrawn, note? }
   POST { action: 'letter', id, startDate?, endDate? }   the completion letter; super administrators only */

const firebase = require('../../firebase');
const adminAuth = require('../../admin-auth');
const audit = require('../../admin-audit');
const O = require('../../intern-onsite');

const MODULE = 'internship';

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
    request.on('data', (c) => { raw += c; if (raw.length > 64 * 1024) raw = raw.slice(0, 64 * 1024); });
    request.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (_) { resolve({}); } });
    request.on('error', () => resolve({}));
  });
}
function queryOf(request) {
  if (request.query && typeof request.query === 'object') return request.query;
  try { return Object.fromEntries(new URL(request.url || '/', 'https://pfa.invalid').searchParams); } catch (_) { return {}; }
}

function createHandler(deps) {
  const d = deps || {};
  const getDb = d.getDb || firebase.getDb;
  const requireAdmin = d.requireAdmin || adminAuth.requireAdmin;
  const now = d.now || (() => Date.now());

  return async function handler(request, response) {
    const who = await requireAdmin(request, response, MODULE);
    if (!who) return undefined;
    if (request.method !== 'GET' && request.method !== 'POST') { response.setHeader('Allow', 'GET, POST'); return sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' }); }
    try {
      const db = getDb();
      const nowMs = now();
      const by = who.name || who.email || 'PFA';
      if (request.method === 'GET') {
        const all = await O.list(db);
        if (queryOf(request).format === 'csv') {
          await audit.record(who, { module: MODULE, action: 'onsite-interns-exported', subject: 'on-site interns', detail: `${all.rows.length} on the register` }, request);
          response.statusCode = 200;
          response.setHeader('Content-Type', 'text/csv; charset=utf-8');
          response.setHeader('Content-Disposition', 'attachment; filename="pfa-on-site-interns.csv"');
          response.setHeader('Cache-Control', 'no-store');
          return response.end(O.csvOf(all.rows));
        }
        return sendJson(response, 200, Object.assign({ ok: true, role: who.role === 'super' ? 'super' : 'admin' }, all));
      }
      const body = await readBody(request);
      const action = String(body.action || '');
      if (action === 'save') {
        const r = await O.save(db, body, by, nowMs);
        await audit.record(who, { module: MODULE, action: r.created ? 'onsite-intern-added' : 'onsite-intern-edited', subject: r.intern.id, detail: `${r.intern.name}, ${r.intern.place}, from ${r.intern.startDate}` }, request);
        return sendJson(response, 200, { ok: true, created: r.created, intern: r.intern });
      }
      if (action === 'mark') {
        const r = await O.mark(db, body.id, body, by, nowMs);
        if (r.changed) await audit.record(who, { module: MODULE, action: body.remove ? 'onsite-day-removed' : r.corrected ? 'onsite-day-corrected' : 'onsite-day-marked', subject: r.intern.id, detail: `${r.intern.name}, ${body.date}${body.remove ? '' : `, ${Math.round(Number(body.minutes))} minutes`}` }, request);
        return sendJson(response, 200, { ok: true, changed: r.changed, intern: r.intern });
      }
      if (action === 'status') {
        const r = await O.setStatus(db, body.id, String(body.to || ''), by, nowMs, body.note);
        if (r.changed) await audit.record(who, { module: MODULE, action: 'onsite-intern-status', subject: r.intern.id, detail: `${r.intern.name}: ${r.intern.statusWord}` }, request);
        return sendJson(response, 200, { ok: true, changed: r.changed, intern: r.intern });
      }
      if (action === 'letter') {
        if (who.role !== 'super') return sendJson(response, 403, { code: 'SUPER_ONLY', message: 'Only a super administrator issues the completion letter.' });
        const r = await O.issueLetter(db, body.id, body, who, nowMs, { routeDeps: d.letterDeps });
        if (r.issued) await audit.record(who, { module: MODULE, action: 'onsite-completion-letter', subject: r.number, detail: `${r.name} (${String(body.id).toUpperCase()}), ${r.startDate} to ${r.endDate}${r.emailed ? `; emailed to ${r.email}` : '; not emailed'}` }, request);
        return sendJson(response, 200, Object.assign({ ok: true }, r));
      }
      return sendJson(response, 400, { code: 'BAD_ACTION', message: 'Nothing to do.' });
    } catch (error) {
      if (error && error.code && error.status) return sendJson(response, error.status, { code: error.code, message: error.message });
      console.error('on-site interns (admin) failed', (error && error.message) || error);
      return sendJson(response, 500, { code: 'SERVER_ERROR', message: 'That could not be done just now. Try again in a minute.' });
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
