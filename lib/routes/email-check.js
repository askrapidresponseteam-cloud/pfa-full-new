'use strict';

/* GET /api/email-check?email=name@domain
   Whether an email address can be anyone's: { ok: true } or
   { ok: false, message }. The forms ask while their last look before
   sending is open (assets/form-preview.js), so a dead address is caught
   before the person presses send, not after. The same checks run again
   when the form is sent (lib/routes/pfa-submissions.js), because a page is
   not a security boundary. Free: no message is sent to the address. */

const RULES = require('../../assets/field-rules.js');
const DOMAIN = require('../email-domain');
const { clientIp } = require('../client-ip');

const PER_MINUTE = 30;
const seen = new Map();

function limited(ip, nowMs) {
  const k = ip || 'unknown';
  const was = seen.get(k);
  if (!was || was.until <= nowMs) { seen.set(k, { n: 1, until: nowMs + 60000 }); if (seen.size > 5000) seen.delete(seen.keys().next().value); return false; }
  was.n += 1;
  return was.n > PER_MINUTE;
}

function send(response, status, payload) {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.end(JSON.stringify(payload));
}

async function handler(request, response) {
  if (request.method !== 'GET') { response.setHeader('Allow', 'GET'); return send(response, 405, { ok: false, message: 'GET only.' }); }
  if (limited(clientIp(request), Date.now())) return send(response, 429, { ok: true, slow: true });
  let email = '';
  try { email = new URL(request.url, 'http://x').searchParams.get('email') || ''; } catch (e) { email = ''; }
  email = String(email).trim().slice(0, 254);
  const shape = RULES.checkField('email', email, { required: true });
  if (shape) return send(response, 200, { ok: false, message: shape });
  const dead = await DOMAIN.check(RULES.normaliseEmail(email));
  return send(response, 200, dead ? { ok: false, message: dead } : { ok: true });
}

module.exports = handler;
module.exports._private = { limited };
