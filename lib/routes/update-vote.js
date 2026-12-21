'use strict';
/* POST /api/updates/vote { id, key, on }: an upvote on a Newsroom piece, or
   taking it back (lib/update-votes.js says what keeps it one per person as
   far as a site without sign-in can). Only from the site's own pages, and a
   few presses a minute per connection. */
const firebase = require('../firebase');
const V = require('../update-votes');
const { clientIp } = require('../client-ip');

const OURS = /^https?:\/\/(?:www\.)?(?:peopleforanimalsindia\.org|peopleforanimalsindia\.web\.app|pfa-new-website\.web\.app|localhost(?::\d+)?|127\.0\.0\.1(?::\d+)?)$/i;
const PER_MINUTE = 20;
const seen = new Map();

function send(response, status, body) {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.end(JSON.stringify(body));
}
function readBody(request) {
  if (request.body && typeof request.body === 'object') return Promise.resolve(request.body);
  return new Promise((resolve) => {
    let raw = typeof request.body === 'string' ? request.body : '';
    if (raw) { try { return resolve(JSON.parse(raw)); } catch (_) { return resolve({}); } }
    request.on('data', (c) => { raw += c; if (raw.length > 2048) raw = ''; });
    request.on('end', () => { try { resolve(JSON.parse(raw || '{}')); } catch (_) { resolve({}); } });
    request.on('error', () => resolve({}));
  });
}
function tooMany(ip, now) {
  const t = (seen.get(ip) || []).filter((x) => now - x < 60000);
  t.push(now);
  seen.set(ip, t);
  if (seen.size > 5000) seen.clear();
  return t.length > PER_MINUTE;
}

function createHandler(deps) {
  const d = deps || {};
  const getDb = d.getDb || firebase.getDb;
  const now = d.now || Date.now;
  return async function handler(request, response) {
    if (request.method !== 'POST') { response.setHeader('Allow', 'POST'); return send(response, 405, { code: 'METHOD_NOT_ALLOWED' }); }
    const origin = String((request.headers || {}).origin || '');
    if (origin && !OURS.test(origin)) return send(response, 403, { ok: false, code: 'NOT_OURS' });
    const ip = clientIp(request) || 'unknown';
    if (tooMany(ip, now())) return send(response, 429, { ok: false, code: 'TOO_MANY', message: 'Too many presses. Try again in a minute.' });
    const body = await readBody(request);
    try {
      const out = await V.vote(getDb(), { id: body.id, key: body.key, on: body.on !== false, ip }, { now: now() });
      return send(response, out.ok ? 200 : out.code === 'NOT_FOUND' ? 404 : out.code === 'NETWORK_CAP' ? 429 : 400, out);
    } catch (error) {
      console.error('vote not saved', error && error.message);
      return send(response, 503, { ok: false, code: 'NOT_SAVED', message: 'The vote did not go through. Try again.' });
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
module.exports._reset = () => seen.clear();
