/* GET  /api/admin/claude                 who is asking, their chats, whether Claude is on
   GET  /api/admin/claude?id=c...         one of their chats
   POST /api/admin/claude { action: 'ask', id?, text, model }   ask (a new chat when no id)
   POST /api/admin/claude { action: 'continue', id }            carry on a long answer
   POST /api/admin/claude { action: 'stop', id }
   POST /api/admin/claude { action: 'rename', id, title }
   POST /api/admin/claude { action: 'delete', id }
   POST /api/admin/claude { action: 'limit', rupees }           the month's limit (super administrators)

   Claude in the admin panel (owner, 23 Dec 2026; lib/admin-claude.js). Every
   signed-in administrator has it, whatever their sections: what Claude can
   find out for them is limited by those sections, because it reads only
   through the panel's own routes as them. Each person sees only their own
   chats. Every question and answer is in the audit log. */

'use strict';

const { requireAdmin } = require('../../admin-auth');
const { getDb } = require('../../firebase');
const CLAUDE = require('../../admin-claude');

function sendJson(response, status, payload) {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.end(JSON.stringify(payload));
}

function createHandler(deps) {
  const d = deps || {};
  return async function handler(request, response) {
    const who = await requireAdmin(request, response);
    if (!who) return undefined;
    const method = String(request.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'POST') {
      response.setHeader('Allow', 'GET, POST');
      return sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' });
    }
    const db = (d.getDb || getDb)();
    const nowMs = d.now ? d.now() : Date.now();
    const ctx = {
      who, request, db, nowMs,
      clock: d.clock || (() => Date.now()),
      config: CLAUDE.configOf(d.env),
      fetch: d.fetch, router: d.router, increment: d.increment, audit: d.audit
    };
    try {
      if (method === 'GET') {
        const q = request.query || {};
        if (q.id) {
          const chat = await CLAUDE.chatOf(db, who, String(q.id));
          if (!chat) return sendJson(response, 404, { code: 'NO_CHAT', message: 'That chat is not there any more.' });
          return sendJson(response, 200, { ok: true, chat: CLAUDE.chatView(chat) });
        }
        const chats = await CLAUDE.listChats(db, who);
        const out = {
          ok: true,
          configured: Boolean(ctx.config.key),
          me: { name: who.name || '', email: who.email || '', role: who.role, modules: who.role === 'super' ? [] : (who.modules || []) },
          models: Object.entries(CLAUDE.MODELS).map(([key, m]) => ({ key, label: m.label, blurb: m.blurb })),
          model: CLAUDE.DEFAULT_MODEL,
          chats
        };
        /* how much of the month's budget is used, for super administrators */
        if (who.role === 'super') {
          const m = await CLAUDE.spentThisMonth(db, nowMs);
          out.usage = { month: m.month, rupees: Math.round(m.paise) / 100, capRupees: await CLAUDE.capOf(db, ctx.config), questions: m.questions };
        }
        return sendJson(response, 200, out);
      }
      const body = request.body && typeof request.body === 'object' ? request.body : {};
      const id = body.id ? String(body.id) : '';
      let r;
      if (body.action === 'ask') r = await CLAUDE.ask(ctx, { id, text: body.text, model: String(body.model || '') });
      else if (body.action === 'continue') r = await CLAUDE.carryOn(ctx, id);
      else if (body.action === 'stop') r = await CLAUDE.stop(ctx, id);
      else if (body.action === 'rename') r = await CLAUDE.rename(ctx, id, body.title);
      else if (body.action === 'delete') r = await CLAUDE.remove(ctx, id);
      else if (body.action === 'limit') r = await CLAUDE.setCap(ctx, body.rupees);
      else r = { status: 400, body: { code: 'BAD_ACTION', message: 'Unknown action.' } };
      return sendJson(response, r.status, r.body);
    } catch (error) {
      console.error('claude assistant failed', String((error && error.message) || error).slice(0, 200));
      return sendJson(response, 500, { code: 'FAILED', message: 'The assistant could not be reached just now. Try again in a moment.' });
    }
  };
}

module.exports = createHandler();
module.exports._private = { createHandler };
