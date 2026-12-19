'use strict';

/* POST /api/mail-gate  { send: <the finished email> }

   The sending half of the mail gate (lib/mail-gate.js): the site's own
   function, in Mumbai, hands over an email it has already built, and this
   copy of the API, in another region, sends it by SMTP and answers what
   GoDaddy's server said. Only the schedule's secret opens it; from anyone
   else it is a 401, and outside the gate it does nothing. */

const CAREGIVER = require('../caregiver');
const GATE = require('../mail-gate');
const mailer = require('../caregiver-mail');

function sendJson(response, status, payload) {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.end(JSON.stringify(payload));
}

function authorised(request) {
  const header = String((request.headers || {}).authorization || '');
  const presented = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!presented) return false;
  const accepted = [process.env.CRON_SECRET, process.env.PFA_ADMIN_TOKEN].map((v) => String(v || '')).filter(Boolean);
  return accepted.reduce((ok, token) => CAREGIVER.safeEqual(token, presented) || ok, false);
}

module.exports = async function handler(request, response) {
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    return sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' });
  }
  if (!authorised(request)) return sendJson(response, 401, { code: 'UNAUTHORISED', message: 'A valid token is required.' });
  if (!GATE.here()) return sendJson(response, 404, { code: 'NOT_THE_GATE' });
  const body = request.body && typeof request.body === 'object' ? request.body : {};
  if (!body.send || typeof body.send !== 'object' || !Array.isArray(body.send.to)) {
    return sendJson(response, 400, { ok: false, code: 'BAD_MESSAGE' });
  }
  try {
    const sent = await mailer._sendDirect(body.send);
    return sendJson(response, 200, { ok: true, sent });
  } catch (error) {
    const e = error || {};
    return sendJson(response, 200, {
      ok: false,
      error: { message: String(e.message || 'not sent').slice(0, 600), code: e.code || '', responseCode: e.responseCode || null, command: e.command || '', kind: e.kind || '' }
    });
  }
};
