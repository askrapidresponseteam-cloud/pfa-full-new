'use strict';

/* POST /api/assist { q, before?, lang? }: the chat's question when its own
   rules and the site search had no answer (lib/assist.js; the chat is
   assets/assistant.js). Answers { ok: true, answer, task, links } or
   { ok: false, why }. The browser sends only the question: the server picks
   the site's paragraphs, so this cannot be used to ask about anything else.

   GET /api/assist as an administrator: the month so far (calls, tokens,
   rupees spent, the cap), so the cost is never a surprise.

   Kept from being run up by one visitor or a script: at most 12 questions in
   ten minutes from one address and 40 a minute from everyone, each counted
   on this server instance; the real ceiling is the month's cap, which is
   kept in the database and holds whatever happens here. */

const firebase = require('../firebase');
const A = require('../assist');

const PER_IP = 12;
const PER_IP_MS = 10 * 60 * 1000;
const PER_MINUTE = 40;
const seen = new Map();
let minute = { at: 0, n: 0 };

function allowed(ip, nowMs) {
  if (nowMs - minute.at >= 60000) minute = { at: nowMs, n: 0 };
  if (minute.n >= PER_MINUTE) return false;
  const list = (seen.get(ip) || []).filter((t) => nowMs - t < PER_IP_MS);
  if (list.length >= PER_IP) { seen.set(ip, list); return false; }
  list.push(nowMs); seen.set(ip, list); minute.n += 1;
  if (seen.size > 5000) for (const [k, v] of seen) if (!v.some((t) => nowMs - t < PER_IP_MS)) seen.delete(k);
  return true;
}

function send(response, status, payload) {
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
    request.on('data', (c) => { raw += c; if (raw.length > 12000) raw = raw.slice(0, 12000); });
    request.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (_) { resolve({}); } });
    request.on('error', () => resolve({}));
  });
}

function createHandler(deps) {
  const d = deps || {};
  const getDb = d.getDb || firebase.getDb;
  const now = d.now || (() => Date.now());
  const requireAdmin = d.requireAdmin || ((request, response) => require('../admin-auth').requireAdmin(request, response, 'analytics'));
  return async function handler(request, response) {
    if (request.method === 'GET') {
      const who = await requireAdmin(request, response);
      if (!who) return undefined;
      const config = d.config === undefined ? A.configOf() : d.config;
      const used = await A.spent(getDb(), now());
      return send(response, 200, { ok: true, on: Boolean(config), month: used.month, calls: used.calls, answered: used.answered, inTokens: used.inTokens, outTokens: used.outTokens, rupees: Math.round(used.paise) / 100, capRupees: config ? config.capInr : A.DEFAULT_CAP_INR, capReached: Boolean(config) && used.paise >= config.capInr * 100 });
    }
    if (request.method !== 'POST') { response.setHeader('Allow', 'GET, POST'); return send(response, 405, { code: 'METHOD_NOT_ALLOWED' }); }
    const body = await readBody(request);
    const q = String((body && body.q) || '').slice(0, A.MAX_Q + 50);
    if (!q.trim()) return send(response, 200, { ok: false, why: 'nothing' });
    const ip = (d.ipOf || ((r) => require('../client-ip').clientIp(r) || 'unknown'))(request);
    if (!allowed(ip, now())) return send(response, 200, { ok: false, why: 'busy' });
    try {
      /* the pages hidden in the panel right now, so the answer neither quotes nor links them */
      let hiddenPages = []; let hiddenModules = [];
      try { const vis = await (d.visibility || (() => require('../site-visibility').publicState()))(); hiddenPages = (vis && Array.isArray(vis.pages)) ? vis.pages : []; hiddenModules = (vis && Array.isArray(vis.modules)) ? vis.modules : []; } catch (_) { hiddenPages = []; }
      const out = await A.answer(getDb(), { q, before: String((body && body.before) || '').slice(0, 400), history: Array.isArray(body && body.history) ? body.history.slice(-10) : [] }, { now, config: d.config, fetch: d.fetch, increment: d.increment, passagesFile: d.passagesFile, hiddenPages, hiddenModules });
      return send(response, 200, out);
    } catch (error) {
      console.error('assist failed', error && error.message);
      return send(response, 200, { ok: false, why: 'failed' });
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
module.exports.allowed = allowed;
