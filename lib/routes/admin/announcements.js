'use strict';
/* /api/admin/announcements: the panel's Announcements section, the strip
   under the header on the home page (lib/site-announcements.js).
     GET                                          every announcement, with its
                                                  state and its numbers
     POST { action: 'save', id?, title, line, ... }  a new one, or a change
     POST { action: 'hide' | 'show', id }         off or on the site, any time
     POST { action: 'remove', id }                off the list (kept)
     POST { action: 'upload', type, size }        where to send a banner's
                                                  picture (lib/update-media.js)
     POST { action: 'uploaded', path }            checks it arrived; its address
   Every change is in the audit log. */
const adminAuth = require('../../admin-auth');
const firebase = require('../../firebase');
const audit = require('../../admin-audit');
const A = require('../../site-announcements');
const M = require('../../update-media');

const MODULE = 'announcements';
const MAX_BODY = 32 * 1024;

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
    let over = false;
    request.on('data', (c) => { if (over) return; raw += c; if (raw.length > MAX_BODY) { over = true; raw = ''; } });
    request.on('end', () => { if (over) return resolve({ tooLarge: true }); try { resolve(raw ? JSON.parse(raw) : {}); } catch (_) { resolve({}); } });
    request.on('error', () => resolve({}));
  });
}

/* the panel's view of one: its state now and its boxes' times in India */
function panelOf(a, nowMs) {
  return Object.assign({}, a, { state: A.stateOf(a, nowMs), startsInput: A.istInput(a.startsAt), endsInput: A.istInput(a.endsAt), stats: a.stats || {} });
}

function createHandler(deps) {
  const d = deps || {};
  const getDb = d.getDb || firebase.getDb;
  const requireAdmin = d.requireAdmin || adminAuth.requireAdmin;
  const now = d.now || (() => Date.now());
  const media = d.media || M;
  return async function handler(request, response) {
    if (request.method !== 'GET' && request.method !== 'POST') {
      response.setHeader('Allow', 'GET, POST');
      return sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' });
    }
    const who = await requireAdmin(request, response, MODULE);
    if (!who) return undefined;
    const by = (who && (who.email || who.name)) || 'admin';
    const log = (action, subject, detail) => audit.record(who, { module: MODULE, action, subject, detail }, request).catch(() => {});
    try {
      const db = getDb();
      const t = now();
      if (request.method === 'GET') {
        const list = await A.all(db, t);
        const showing = A.current(list, t);
        return sendJson(response, 200, { ok: true, showing: showing ? showing.id : '', now: A.istInput(new Date(t).toISOString()), announcements: list.map((a) => panelOf(a, t)) });
      }
      const body = await readBody(request);
      if (body.tooLarge) return sendJson(response, 413, { code: 'TOO_LARGE', message: 'That is too long to send.' });
      const action = String(body.action || '');
      let r;
      if (action === 'save') r = await A.save(db, by, body, t);
      else if (action === 'hide' || action === 'show') r = await A.setHidden(db, by, body.id, action === 'hide', t);
      else if (action === 'remove') r = await A.remove(db, by, body.id, t);
      else if (action === 'upload') {
        const origin = String((request.headers && (request.headers.origin || '')) || body.origin || '');
        r = await media.start({ kind: 'photo', type: body.type, size: body.size, origin });
        return sendJson(response, r.ok ? 200 : 422, r.ok ? r : { code: 'NOT_DONE', message: r.message });
      } else if (action === 'uploaded') {
        r = await media.finish(body.path);
        return sendJson(response, r.ok ? 200 : 422, r.ok ? r : { code: 'NOT_DONE', message: r.message });
      }
      else return sendJson(response, 400, { code: 'BAD_ACTION', message: 'Say what to do.' });
      if (!r.ok) return sendJson(response, 422, { code: 'NOT_DONE', message: r.message, field: r.field });
      const said = action === 'save' ? `Announcement saved${r.hidden ? ' (hidden)' : ''}: ${r.title}`
        : action === 'hide' ? `Announcement hidden: ${r.title}`
          : action === 'show' ? `Announcement shown: ${r.title}`
            : `Announcement taken off: ${r.title}`;
      await log('announcement-' + action, r.id, said.slice(0, 200));
      return sendJson(response, 200, r);
    } catch (error) {
      console.error('admin announcements', error && error.message);
      return sendJson(response, 500, { code: 'SERVER_ERROR', message: 'That could not be done just now. Try again.' });
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
