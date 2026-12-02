'use strict';

/* Intern timesheets and the examination, in the panel (module 'internship').

   GET  /api/admin/intern-work?view=home                 the dashboard's counts
   GET  ...?view=sheets&intern=&from=&to=&project=&status=&missing=1
                                                         timesheets, the weeks missed, each intern's days and hours
   GET  ...?view=sheets&format=csv|pdf (same filters)    the same, to download
   GET  ...?file=ID                                      one timesheet file
   GET  ...?view=mail                                    reports sent to the forms inbox, and reminders
   GET  ...?view=exam                                    settings, readiness, attempts, weak topics
   GET  ...?view=questions                               the whole bank
   GET  ...?attempt=ID                                   one attempt, every answer
   POST { action: 'sheet-review', internId, date, decision: approve|changes|reopen|comment, comment }
   POST { action: 'settings', timesheet: {...}, report: {...} }
   POST { action: 'report-again', key }
   POST { action: 'exam-config', ... }
   POST { action: 'bank-seed' }
   POST { action: 'question-save', qid?, ..., note }
   POST { action: 'question-status', qids: [...], to: published|retired|review, verified? }
   POST { action: 'grade', attemptId, index, marks, note }
   POST { action: 'follow-up', attemptId, note, outcome }
   POST { action: 'access', internId, to: 'close'|'open' }   end or reopen an intern's sign-in; super administrators only
   POST { action: 'completion', what: certificate|letter, internId, startDate?, endDate? }   super administrators only

   Every change is in the audit log: approvals and what was sent back,
   settings, each question's edits and publication, each mark and each
   change of a mark, certificates and letters. */

const firebase = require('../../firebase');
const adminAuth = require('../../admin-auth');
const audit = require('../../admin-audit');
const T = require('../../intern-timesheets');
const EX = require('../../intern-exam');
const MAIL = require('../../intern-work-mail');
const DONE = require('../../intern-completion');
const { sendFile } = require('../intern/portal');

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
    request.on('data', (c) => { raw += c; if (raw.length > 512 * 1024) raw = raw.slice(0, 512 * 1024); });
    request.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (_) { resolve({}); } });
    request.on('error', () => resolve({}));
  });
}
function queryOf(request) {
  if (request.query && typeof request.query === 'object') return request.query;
  try { return Object.fromEntries(new URL(request.url || '/', 'https://pfa.invalid').searchParams); } catch (_) { return {}; }
}
function download(response, type, name, bytes) {
  response.statusCode = 200;
  response.setHeader('Content-Type', type);
  response.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  response.setHeader('Cache-Control', 'no-store');
  return response.end(bytes);
}

function createHandler(deps) {
  const d = deps || {};
  const getDb = d.getDb || firebase.getDb;
  const requireAdmin = d.requireAdmin || adminAuth.requireAdmin;
  const now = d.now || (() => Date.now());
  const mailDeps = { mail: d.mail, queue: d.queue };

  return async function handler(request, response) {
    const who = await requireAdmin(request, response, MODULE);
    if (!who) return undefined;
    if (request.method !== 'GET' && request.method !== 'POST') { response.setHeader('Allow', 'GET, POST'); return sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' }); }
    try {
      const db = getDb();
      const nowMs = now();
      if (request.method === 'GET') {
        const q = queryOf(request);
        if (q.file) {
          const f = await T.readFile(db, q.file, null, { fileStore: d.fileStore });
          if (!f) return sendJson(response, 404, { code: 'NOT_FOUND', message: 'That file is not kept.' });
          return sendFile(response, f);
        }
        if (q.attempt) {
          const a = await EX.adminAttemptOf(db, q.attempt);
          return a ? sendJson(response, 200, { ok: true, attempt: a }) : sendJson(response, 404, { code: 'NOT_FOUND', message: 'That attempt is not on record.' });
        }
        if (q.view === 'sheets') {
          const list = await T.adminList(db, q, nowMs);
          if (q.format === 'csv') return download(response, 'text/csv; charset=utf-8', `pfa-intern-timesheets-${list.from}-to-${list.to}.csv`, T.csvOf(list.rows));
          if (q.format === 'pdf') {
            const filter = [q.intern ? `intern ${q.intern}` : '', q.status ? T.STATUS_WORDS[q.status] : '', q.project ? `project "${q.project}"` : ''].filter(Boolean).join(', ');
            return download(response, 'application/pdf', `pfa-intern-timesheets-${list.from}-to-${list.to}.pdf`, await T.pdfOf(list.rows, { from: list.from, to: list.to, filter, made: T.todayOf(nowMs) }));
          }
          return sendJson(response, 200, Object.assign({ ok: true, role: who.role || '' }, list));
        }
        if (q.view === 'mail') return sendJson(response, 200, Object.assign({ ok: true }, await MAIL.log(db)));
        if (q.view === 'exam') return sendJson(response, 200, Object.assign({ ok: true }, await EX.adminOverview(db, nowMs)));
        if (q.view === 'questions') return sendJson(response, 200, { ok: true, questions: await EX.adminQuestions(db) });
        /* home: what is waiting, in a line each */
        const sheets = await T.adminList(db, {}, nowMs);
        const exam = await EX.adminOverview(db, nowMs);
        const mail = await MAIL.log(db);
        return sendJson(response, 200, {
          ok: true, role: who.role || '',
          sheets: { waiting: sheets.waiting, missing: sheets.missing.length, hours: T.hoursOf(sheets.people.reduce((s, p) => s + p.approved + p.submitted, 0)), interns: sheets.people.filter((p) => p.days).length },
          exam: { open: exam.config.open, ready: exam.readiness.ready, published: exam.readiness.published, bank: exam.bank, inReview: Object.entries(exam.counts).filter(([k]) => /:review$/.test(k)).reduce((s, [, n]) => s + n, 0), attempts: exam.attempts.length, toGrade: exam.toGrade },
          mail: { inbox: mail.inbox, failed: mail.reports.filter((r) => r.state === 'failed' || r.state === 'no-inbox').length, last: mail.reports[0] || null, mode: sheets.settings.report.mode }
        });
      }

      const body = await readBody(request);
      const action = String(body.action || '');

      if (action === 'sheet-review') {
        const internId = String(body.internId || '').toUpperCase();
        const r = await T.review(db, internId, String(body.date || ''), body, who, nowMs);
        const word = { approve: 'approved', changes: 'sent back for changes', reopen: 'reopened', comment: 'commented on' }[body.decision];
        await audit.record(who, { module: MODULE, action: `timesheet-${body.decision}`, subject: `${internId} ${body.date}`, detail: `${r.name || internId}, ${body.date}: ${word} (was ${T.STATUS_WORDS[r.was] || r.was})${body.comment ? `: ${String(body.comment).slice(0, 200)}` : ''}` }, request);
        let told = null;
        if (r.changed && body.decision !== 'comment') told = await MAIL.tellIntern(db, internId, r.entry, body.decision, body.comment, mailDeps);
        return sendJson(response, 200, { ok: true, entry: r.entry, told: Boolean(told && told.queued) });
      }
      if (action === 'settings') {
        const r = await T.saveSettings(db, body, who, nowMs);
        if (!r.ok) return sendJson(response, 422, { code: 'BAD_FIELD', field: r.field, message: r.message });
        const a = r.after;
        await audit.record(who, { module: MODULE, action: 'timesheet-settings', subject: 'intern timesheets', detail: `Due ${T.DOW[a.timesheet.deadlineDow]} ${a.timesheet.deadlineTime}; reminder ${a.timesheet.reminderOn ? `${T.DOW[a.timesheet.reminderDow]} ${a.timesheet.reminderTime}` : 'off'}; missed notice ${a.timesheet.missingOn ? 'on' : 'off'}; report to the forms inbox: ${a.report.mode}${a.report.mode === 'weekly' ? `, ${T.DOW[a.report.dow]} ${a.report.time}` : ''} (was ${r.before.report.mode})` }, request);
        return sendJson(response, 200, { ok: true, settings: a });
      }
      if (action === 'report-again') {
        const r = await MAIL.again(db, body.key, who, nowMs, mailDeps);
        await audit.record(who, { module: MODULE, action: 'timesheet-report-again', subject: String(body.key), detail: `Timesheet report sent again to the forms inbox: ${r.queued ? (r.sent ? 'sent' : 'queued') : r.why}` }, request);
        return sendJson(response, 200, { ok: true, result: r });
      }
      if (action === 'exam-config') {
        const r = await EX.saveConfig(db, body, who, nowMs);
        if (!r.ok) return sendJson(response, 422, { code: 'BAD_FIELD', field: r.field, message: r.message });
        const a = r.after;
        await audit.record(who, { module: MODULE, action: 'exam-settings', subject: 'intern examination', detail: `${a.open ? 'Open' : 'Closed'}${a.opensOn ? ` from ${a.opensOn}` : ''}${a.closesOn ? ` to ${a.closesOn}` : ''}; ${a.minutes} minutes; pass ${a.passPercent}%; ${a.attempts} attempts, ${a.retakeDays} days apart; going back ${a.backtrack ? 'allowed' : 'not allowed'}; answers shown: ${a.results}; ${a.written} written; extra time for ${Object.keys(a.extra).length}` }, request);
        return sendJson(response, 200, { ok: true, config: a });
      }
      if (action === 'bank-seed') {
        const r = await EX.seed(db, who, nowMs);
        await audit.record(who, { module: MODULE, action: 'exam-bank-seeded', subject: 'question bank', detail: `${r.added} questions added in review, ${r.kept} already there, ${r.refused.length} refused` }, request);
        return sendJson(response, 200, Object.assign({ ok: true }, r));
      }
      if (action === 'question-save') {
        const r = await EX.saveQuestion(db, body, who, nowMs);
        if (!r.ok) return sendJson(response, 422, { code: 'BAD_FIELD', field: r.field, message: r.message });
        await audit.record(who, { module: MODULE, action: r.made ? 'exam-question-written' : 'exam-question-edited', subject: r.question.qid, detail: `${r.question.category}, ${r.question.topic}, version ${r.question.version}; now ${r.question.status}${body.note ? `: ${String(body.note).slice(0, 160)}` : ''}` }, request);
        return sendJson(response, 200, { ok: true, question: r.question });
      }
      if (action === 'question-status') {
        const r = await EX.setStatus(db, body.qids, String(body.to || ''), who, nowMs, { verified: body.verified === true });
        await audit.record(who, { module: MODULE, action: `exam-question-${body.to}`, subject: r.done.length === 1 ? r.done[0] : `${r.done.length} questions`, detail: `${r.done.length} set to ${body.to}${body.verified === true ? ', legal ones marked checked against the official text today' : ''}${r.refused.length ? `; ${r.refused.length} refused` : ''}: ${r.done.slice(0, 40).join(', ')}` }, request);
        return sendJson(response, 200, Object.assign({ ok: true }, r));
      }
      if (action === 'grade') {
        const r = await EX.grade(db, body.attemptId, body, who, nowMs);
        await audit.record(who, { module: MODULE, action: r.was == null ? 'exam-answer-marked' : 'exam-mark-changed', subject: String(body.attemptId), detail: `${r.name || r.internId}, question ${Number(body.index) + 1}: ${r.was == null ? '' : `${r.was} changed to `}${r.marks} of ${EX.MARKS}; result ${r.before || 'none'} to ${r.after}${body.note ? `: ${String(body.note).slice(0, 160)}` : ''}` }, request);
        return sendJson(response, 200, { ok: true, attempt: r.attempt });
      }
      if (action === 'follow-up') {
        const r = await EX.followUp(db, body.attemptId, body, who, nowMs);
        await audit.record(who, { module: MODULE, action: 'exam-follow-up', subject: String(body.attemptId), detail: `Follow-up with ${r.internId}: ${r.outcome}` }, request);
        return sendJson(response, 200, { ok: true, followUp: r });
      }
      if (action === 'access') {
        if (who.role !== 'super') return sendJson(response, 403, { code: 'SUPER_ONLY', message: 'Only a super administrator closes or reopens an intern\'s sign-in.' });
        const internId = String(body.internId || '').toUpperCase();
        const S = require('../../intern-store');
        const by = who.name || who.email || 'PFA';
        const r = body.to === 'open' ? await S.reopen(db, internId, by, nowMs, body.note) : await S.finish(db, internId, by, nowMs, body.note || 'internship ended by hand');
        if (r.changed) await audit.record(who, { module: MODULE, action: body.to === 'open' ? 'intern-sign-in-reopened' : 'intern-sign-in-closed', subject: internId, detail: body.to === 'open' ? 'sign-in reopened' : 'internship over: sign-in closed' }, request);
        return sendJson(response, 200, Object.assign({ ok: true }, r));
      }
      if (action === 'completion') {
        if (who.role !== 'super') return sendJson(response, 403, { code: 'SUPER_ONLY', message: 'Only a super administrator issues the completion certificate and letter.' });
        const internId = String(body.internId || '').toUpperCase();
        if (body.what === 'certificate') {
          const r = await DONE.issueCertificate(db, internId, body, who, nowMs, mailDeps);
          if (r.issued) await audit.record(who, { module: 'certificates', action: 'certificate-issued', subject: r.number, detail: `${r.name}, ${r.startDate} to ${r.endDate}, internship completion for ${internId}, by hand from the timesheets${r.emailed ? `; emailed to ${r.email}` : ''}` }, request);
          return sendJson(response, 200, Object.assign({ ok: true }, r));
        }
        if (body.what === 'letter') {
          const r = await DONE.issueLetter(db, internId, body, who, nowMs, { routeDeps: d.letterDeps });
          if (r.issued) await audit.record(who, { module: MODULE, action: 'intern-completion-letter', subject: r.number, detail: `${r.name} (${internId}), ${r.startDate} to ${r.endDate}${r.emailed ? `; emailed to ${r.email}` : r.why ? `; not emailed: ${r.why}` : ''}` }, request);
          return sendJson(response, 200, Object.assign({ ok: true }, r));
        }
        return sendJson(response, 400, { code: 'BAD_ACTION', message: 'Choose the certificate or the letter.' });
      }
      return sendJson(response, 400, { code: 'BAD_ACTION', message: 'Nothing to do.' });
    } catch (error) {
      if (error && error.code && error.status) return sendJson(response, error.status, { code: error.code, message: error.message });
      console.error('intern work (admin) failed', (error && error.message) || error);
      return sendJson(response, 500, { code: 'SERVER_ERROR', message: 'That could not be done just now. Try again in a minute.' });
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
