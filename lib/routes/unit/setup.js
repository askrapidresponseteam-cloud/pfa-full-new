'use strict';

/* The unit portal's front door, before signing in (lib/unit-accounts.js).

   GET  /api/unit/setup?token=          what a setup link is for (the email it
                                        sets a password for), without using it
   POST /api/unit/setup { action: 'setup', token, password }
                                        sets the password; the page then signs in
   POST /api/unit/setup { action: 'forgot', email }
                                        a fresh link, if the address belongs to
                                        an active unit; the answer is the same
                                        either way */

const { getDb } = require('../../firebase');
const ACCOUNTS = require('../../unit-accounts');
const adminAuth = require('../../admin-auth');
const mail = require('../../caregiver-mail');

const asked = new Map();
function tooMany(request) {
  const key = require('../../client-ip').clientIp(request) || 'unknown';
  const now = Date.now();
  const hit = asked.get(key);
  if (!hit || hit.reset < now) { asked.set(key, { n: 1, reset: now + 15 * 60 * 1000 }); return false; }
  hit.n += 1;
  if (asked.size > 5000) asked.clear();
  return hit.n > 8;
}

function sendJson(response, status, payload) {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Robots-Tag', 'noindex, nofollow');
  response.end(JSON.stringify(payload));
}

function readBody(request) {
  if (request.body && typeof request.body === 'object') return Promise.resolve(request.body);
  return new Promise((resolve) => {
    let raw = '';
    request.on('data', (c) => { raw += c; if (raw.length > 4000) raw = raw.slice(0, 4000); });
    request.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (_) { resolve({}); } });
    request.on('error', () => resolve({}));
  });
}

function createHandler(deps) {
  const d = deps || {};
  const db0 = d.getDb || getDb;
  const authOf = d.getAuth || (() => { getDb(); return require('firebase-admin/auth').getAuth(); });
  const mailer = d.mail || mail;
  const now = d.now || (() => Date.now());
  return async function handler(request, response) {
    let db;
    try { db = db0(); } catch (_) { return sendJson(response, 503, { code: 'NOT_CONFIGURED', message: 'The portal cannot be reached just now.' }); }
    try {
      if (request.method === 'GET') {
        let token = '';
        try { token = (request.query && request.query.token) || new URL(request.url, 'http://x').searchParams.get('token') || ''; } catch (_) { token = ''; }
        const p = token ? await ACCOUNTS.peek(db, token, now()) : null;
        return sendJson(response, p ? 200 : 404, p ? { ok: true, email: p.email, unitName: p.unitName, reason: p.reason, min: ACCOUNTS.PASSWORD_MIN } : { code: 'LINK_INVALID', message: 'This link has expired or has been used. Ask for a new one below.' });
      }
      if (request.method !== 'POST') { response.setHeader('Allow', 'GET, POST'); return sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' }); }
      if (tooMany(request) || adminAuth.tooManyFailures(request)) return sendJson(response, 429, { code: 'TOO_MANY_ATTEMPTS', message: 'Too many tries. Wait fifteen minutes and try again.' });
      const body = await readBody(request);
      if (body.action === 'setup') {
        const out = await ACCOUNTS.completeSetup(db, authOf(), String(body.token || ''), String(body.password || ''), now());
        return out.ok ? sendJson(response, 200, { ok: true, email: out.email }) : sendJson(response, out.status || 400, { code: out.code, message: out.message });
      }
      if (body.action === 'forgot') {
        await ACCOUNTS.forgot(db, authOf(), mailer, body.email, d.site, now());
        return sendJson(response, 200, { ok: true, message: 'If that address belongs to a unit’s portal, a link to set a new password is on its way. Check your inbox and spam folder.' });
      }
      return sendJson(response, 400, { code: 'BAD_ACTION', message: 'Unknown action.' });
    } catch (error) {
      console.error('unit setup', error && error.message);
      return sendJson(response, 500, { code: 'FAILED', message: 'That could not be done just now. Try again.' });
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
module.exports._reset = () => asked.clear();
