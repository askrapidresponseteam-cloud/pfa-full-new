'use strict';
/* /api/announcement: the home page's announcement strip
   (lib/site-announcements.js, drawn by assets/announce.js).
     GET                       { announcement } the one showing now, or null
     POST { id, e, f }         one count: e is seen, open, b1, b2, min or show;
                               f is 1 the first time this browser does it
   A count answers 204 whatever happens: the page never waits on it or
   learns anything from it. Robots are not counted, and one address sending
   a flood of counts stops being counted for the minute. */
const firebase = require('../firebase');
const A = require('../site-announcements');
const { isBot } = require('../analytics');
const { clientIp } = require('../client-ip');

const PER_MINUTE = 40;
const seen = new Map();
function flooding(ip, nowMs) {
  if (!ip) return false;
  if (seen.size > 5000) seen.clear();
  const s = seen.get(ip);
  if (!s || nowMs - s.at > 60000) { seen.set(ip, { at: nowMs, n: 1 }); return false; }
  s.n += 1;
  return s.n > PER_MINUTE;
}

function bodyOf(request) {
  const b = request.body;
  if (b && typeof b === 'object' && !Buffer.isBuffer(b)) return Promise.resolve(b);
  if (typeof b === 'string' || Buffer.isBuffer(b)) { try { return Promise.resolve(JSON.parse(String(b).slice(0, 1024))); } catch (_) { return Promise.resolve({}); } }
  if (b === null || request.readableEnded || typeof request.on !== 'function') return Promise.resolve({});
  return new Promise((resolve) => {
    let raw = '';
    let over = false;
    request.on('data', (c) => { if (over) return; raw += c; if (raw.length > 1024) { over = true; raw = ''; } });
    request.on('end', () => { try { resolve(over || !raw ? {} : JSON.parse(raw)); } catch (_) { resolve({}); } });
    request.on('error', () => resolve({}));
  });
}

/* the one showing now, kept for half a minute per server instance */
let cache = { at: 0, value: undefined };

function createHandler(deps) {
  const d = deps || {};
  const getDb = d.getDb || firebase.getDb;
  const now = d.now || (() => Date.now());
  const inc = d.inc || ((n) => firebase.fieldValue().increment(n));
  return async function handler(request, response) {
    const method = String(request.method || 'GET').toUpperCase();
    if (method === 'POST') {
      response.statusCode = 204;
      response.setHeader('Cache-Control', 'no-store');
      try {
        const headers = request.headers || {};
        const ua = headers['user-agent'] || '';
        const body = await bodyOf(request);
        if (!isBot(ua) && !flooding(clientIp(request), now())) {
          await A.count(getDb(), body.id, String(body.e || ''), Number(body.f) === 1, inc);
        }
      } catch (error) { console.error('announcement count', error && error.message); }
      return response.end();
    }
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (method !== 'GET' && method !== 'HEAD') {
      response.setHeader('Allow', 'GET, POST');
      response.statusCode = 405;
      return response.end(JSON.stringify({ code: 'METHOD_NOT_ALLOWED' }));
    }
    const t = now();
    let announcement = null;
    try {
      if (!d.getDb && cache.value !== undefined && t - cache.at < 30000) announcement = cache.value;
      else {
        announcement = await A.publicCurrent(getDb(), t);
        cache = { at: t, value: announcement };
      }
    } catch (error) { console.error('announcement not read', error && error.message); }
    /* past its end it is gone, even from what this instance kept */
    if (announcement && announcement.endsAt && t >= Date.parse(announcement.endsAt)) announcement = null;
    response.statusCode = 200;
    /* shown or hidden in the panel, every visitor sees the change within
       about two minutes */
    response.setHeader('Cache-Control', 'public, max-age=30, s-maxage=60');
    return response.end(JSON.stringify({ announcement }));
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
module.exports._reset = () => { cache = { at: 0, value: undefined }; seen.clear(); };
