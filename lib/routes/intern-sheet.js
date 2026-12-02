'use strict';

/* The link in a timesheet report (lib/intern-work-mail.js).

   GET /api/intern-sheet?t=TOKEN            the timesheets that email covered, as a page
   GET /api/intern-sheet?t=TOKEN&file=ID    one of their files

   No sign-in: the token is the key. It is random, kept only as its hash,
   opens only the days of that one email, and stops working after 45 days.
   A file opens only if it belongs to one of those days. The page is never
   indexed and never cached. */

const firebase = require('../firebase');
const MAIL = require('../intern-work-mail');
const T = require('../intern-timesheets');
const { sendFile } = require('./intern/portal');

const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function queryOf(request) {
  if (request.query && typeof request.query === 'object') return request.query;
  try { return Object.fromEntries(new URL(request.url || '/', 'https://pfa.invalid').searchParams); } catch (_) { return {}; }
}
function page(response, status, title, body) {
  response.statusCode = status;
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  response.setHeader('Cache-Control', 'private, no-store');
  response.setHeader('X-Robots-Tag', 'noindex, nofollow');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'");
  response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${esc(title)}</title>`
    + '<style>body{margin:0;font-family:Helvetica,Arial,sans-serif;color:#111;background:#fff;line-height:1.55}main{max-width:820px;margin:0 auto;padding:28px 18px 60px}h1{font-size:24px;margin:0 0 6px}h2{font-size:18px;margin:34px 0 0;padding-bottom:6px;border-bottom:2px solid #111;overflow-wrap:anywhere}h3{font-size:15px;margin:20px 0 2px}p{margin:6px 0;overflow-wrap:anywhere}.m{color:#555;font-size:13px}.t{margin:10px 0 0;padding:10px 0 0;border-top:1px solid #ddd}a{color:#111}ul{margin:6px 0;padding-left:20px}li{overflow-wrap:anywhere}</style></head>'
    + `<body><main>${body}</main></body></html>`);
}

function createHandler(deps) {
  const d = deps || {};
  const getDb = d.getDb || firebase.getDb;
  const now = d.now || (() => Date.now());
  return async function handler(request, response) {
    if (request.method !== 'GET') { response.setHeader('Allow', 'GET'); response.statusCode = 405; return response.end(); }
    try {
      const q = queryOf(request);
      const db = getDb();
      const open = await MAIL.openLink(db, q.t, now());
      if (!open) return page(response, 404, 'Link not found', '<h1>This link does not open anything.</h1><p>It may have run out (a link works for 45 days) or been copied incompletely. The timesheets are in the admin panel, under Internship.</p>');
      if (q.file) {
        const f = await T.readFile(db, q.file, null, { fileStore: d.fileStore });
        if (!f || !open.entries.some((e) => e.internId === f.internId && (e.files || []).some((x) => x.id === q.file))) return page(response, 404, 'File not found', '<h1>That file is not part of these timesheets.</h1>');
        return sendFile(response, f);
      }
      const people = new Map();
      for (const e of open.entries) people.set(e.internId, (people.get(e.internId) || []).concat([e]));
      const t = encodeURIComponent(q.t);
      const body = ['<h1>Intern timesheets</h1>', `<p class="m">People for Animals. ${open.entries.length} ${open.entries.length === 1 ? 'day' : 'days'}, as they stand now. This link works until ${esc(open.expiresAt.slice(0, 10))}.</p>`];
      for (const [internId, list] of people) {
        list.sort((a, b) => String(a.date).localeCompare(String(b.date)));
        body.push(`<h2>${esc(list[0].name || internId)} (${esc(internId)}): ${esc(T.hoursOf(list.reduce((s, e) => s + (Number(e.minutes) || 0), 0)))}</h2>`);
        for (const e of list) {
          body.push(`<h3>${esc(e.date)}: ${esc(T.hoursOf(e.minutes))}</h3><p class="m">${esc(T.STATUS_WORDS[e.status] || '')}${e.submittedAt ? `, submitted ${esc(e.submittedAt.slice(0, 16).replace('T', ' '))} UTC` : ''}${e.late ? ', after the deadline' : ''}</p>`);
          for (const k of e.tasks || []) body.push(`<div class="t"><p><b>${esc(k.project)}</b> (${esc(T.hoursOf(k.minutes))})</p><p>${esc(k.description)}</p>${k.outcome ? `<p><b>Outcome:</b> ${esc(k.outcome)}</p>` : ''}${k.pending ? `<p><b>Pending or blocked:</b> ${esc(k.pending)}</p>` : ''}</div>`);
          if ((e.links || []).length) body.push(`<p><b>Links</b></p><ul>${e.links.map((u) => `<li><a href="${esc(u)}" rel="noopener noreferrer nofollow" target="_blank">${esc(u)}</a></li>`).join('')}</ul>`);
          if ((e.files || []).length) body.push(`<p><b>Files</b></p><ul>${e.files.map((f) => `<li><a href="/api/intern-sheet?t=${t}&amp;file=${encodeURIComponent(f.id)}" target="_blank" rel="noopener">${esc(f.name)}</a> <span class="m">(${Math.max(1, Math.round((Number(f.size) || 0) / 1024))} KB)</span></li>`).join('')}</ul>`);
        }
      }
      return page(response, 200, 'Intern timesheets | People for Animals', body.join(''));
    } catch (error) {
      console.error('intern sheet link failed', String(error && error.message).slice(0, 200));
      return page(response, 503, 'Not available', '<h1>The timesheets could not be opened just now.</h1><p>Try again in a minute.</p>');
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
