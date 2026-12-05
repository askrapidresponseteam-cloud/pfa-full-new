'use strict';

/* Timesheets, told to PFA and chased with interns (owner, 2 Dec 2026:
   "Email submitted timesheets to the existing configured Gandhim
   recipient/mailbox. Do not guess or hardcode an email address").

   WHO IS TOLD. The forms inbox the site already uses
   (lib/submission-forward.js formInboxes(), set by PFA_SUBMISSIONS_INBOX on
   the server). No address is written here.

   WHEN. As siteSettings/internWork says (lib/intern-timesheets.js):
     weekly  one email on the chosen day and time with every timesheet
             submitted since the last one (the default: fewer emails)
     each    one email for an intern's newly submitted days, soon after
     off     none by email; the panel still shows everything
   A day is reported for each time it is SUBMITTED, never for a draft or an
   edit: each entry remembers how many of its submissions have been
   reported (reportedN), so a resubmission after changes is reported once
   more and nothing is reported twice. Each email is one record,
   intern_sheet_reports/{key}, made create-only, and is queued under that
   key in the site's mail queue (lib/caregiver-store.js), which sends it,
   retries a failure with a growing wait up to six times, and never sends
   one key twice. The panel reads its state from there and can send one
   again by hand.

   THE LINK. Each email carries a link to the full timesheets and their
   files: /api/intern-sheet?t=<token>. The token is random, kept only as
   its hash (intern_sheet_links), covers only the days in that email, and
   stops working after LINK_DAYS days.

   REMINDERS to interns, if on: before the weekly deadline to anyone with
   nothing submitted for the week, and once after it to anyone who missed
   it; each once per intern per week (the mail queue's key).

   The site's ten-minute worker calls tick() (functions/index.js). */

const crypto = require('crypto');
const T = require('./intern-timesheets');
const S = require('./intern-store');

const REPORTS = 'intern_sheet_reports';
const LINKS = 'intern_sheet_links';
const REMINDERS = 'intern_sheet_reminders';
const LINK_DAYS = 45;
const ROWS = 400;
const DAY = 86400000;
const LOOK_EVERY_MS = 55 * 60 * 1000;
const iso = (ms) => new Date(ms).toISOString();
const sha = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const cut = (v, n) => { const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}.` : s; };

function inbox() { return String((require('./submission-forward').formInboxes() || [])[0] || '').trim().toLowerCase(); }

/* the latest moment India's clock read `time` on weekday `dow`, not after now */
function lastSlot(dow, time, nowMs) {
  const today = T.todayOf(nowMs);
  for (let back = 0; back <= 7; back += 1) {
    const day = T.addDays(today, -back);
    if (T.dowOf(day) !== dow) continue;
    const at = T.momentOf(day, time);
    if (at <= nowMs) return { at, day };
  }
  return null;
}

/* ---- the link ------------------------------------------------------------ */

async function makeLink(db, entries, nowMs) {
  const token = crypto.randomBytes(32).toString('base64url');
  await db.collection(LINKS).doc(sha(token)).set({
    days: entries.map((e) => T.docId(e.internId, e.date)).slice(0, 2000), createdAt: iso(nowMs), expiresAt: iso(nowMs + LINK_DAYS * DAY)
  });
  return `${S.publicSite()}/api/intern-sheet?t=${token}`;
}
/* The days a link opens, or null when it is not a link or has run out. */
async function openLink(db, token, nowMs) {
  if (!/^[A-Za-z0-9_-]{40,50}$/.test(String(token || ''))) return null;
  const snap = await db.collection(LINKS).doc(sha(token)).get();
  if (!snap.exists) return null;
  const d = snap.data() || {};
  if (!d.expiresAt || Date.parse(d.expiresAt) < nowMs) return null;
  const entries = [];
  for (const id of d.days || []) {
    const e = await db.collection(T.COLLECTION).doc(id).get();
    if (e.exists) entries.push(e.data() || {});
  }
  return { entries, expiresAt: d.expiresAt };
}

/* ---- one report ---------------------------------------------------------- */

function unreportedOf(all) {
  return all.filter((e) => (e.submissions || []).length > (Number(e.reportedN) || 0) && (e.tasks || []).length);
}
function payloadOf(entries, meta, link) {
  const people = new Map();
  for (const e of entries) {
    const p = people.get(e.internId) || { internId: e.internId, name: e.name || e.internId, minutes: 0, days: [] };
    p.minutes += Number(e.minutes) || 0;
    p.days.push({
      date: e.date, status: T.STATUS_WORDS[e.status] || 'Submitted', minutes: Number(e.minutes) || 0, hours: T.hoursOf(e.minutes), late: Boolean(e.late), again: (e.submissions || []).length > 1,
      tasks: (e.tasks || []).map((t) => ({ project: cut(t.project, 80), description: cut(t.description, 320), hours: T.hoursOf(t.minutes), outcome: cut(t.outcome, 200), pending: cut(t.pending, 200) })),
      files: (e.files || []).length, links: (e.links || []).length
    });
    people.set(e.internId, p);
  }
  let rows = 0; let more = 0;
  const list = Array.from(people.values()).sort((a, b) => a.name.localeCompare(b.name)).map((p) => {
    p.days.sort((a, b) => a.date.localeCompare(b.date));
    p.hours = T.hoursOf(p.minutes);
    p.days = p.days.filter((d) => { rows += d.tasks.length; if (rows > ROWS) { more += 1; return false; } return true; });
    return p;
  });
  const minutes = entries.reduce((s, e) => s + (Number(e.minutes) || 0), 0);
  return { kind: meta.kind, label: meta.label, period: meta.period, people: list, interns: list.length, days: entries.length, hours: T.hoursOf(minutes), more, link, linkDays: LINK_DAYS, siteUrl: S.publicSite() };
}
function periodOf(entries) {
  const days = entries.map((e) => e.date).sort();
  return days.length ? (days[0] === days[days.length - 1] ? days[0] : `${days[0]} to ${days[days.length - 1]}`) : '';
}

/* Sends one report, once. `key` is its name for good: a second call with
   the same key sends nothing. */
async function send(db, key, entries, meta, nowMs, deps = {}) {
  const to = deps.to || inbox();
  const ref = db.collection(REPORTS).doc(key);
  const record = { key, kind: meta.kind, label: meta.label, period: periodOf(entries), to, interns: Array.from(new Set(entries.map((e) => e.internId))), days: entries.map((e) => ({ id: T.docId(e.internId, e.date), n: (e.submissions || []).length })), createdAt: iso(nowMs), state: 'making', attempts: 0 };
  try { await ref.create(record); } catch (_) { return { sent: false, why: 'already' }; }
  if (!to) { await ref.set({ state: 'no-inbox', error: 'No forms inbox is set on the server (PFA_SUBMISSIONS_INBOX).' }, { merge: true }); return { sent: false, why: 'no-inbox' }; }
  const link = await makeLink(db, entries, nowMs);
  const payload = payloadOf(entries, Object.assign({ period: record.period }, meta), link);
  const mailed = await S.mailNow({ template: 'intern_timesheets', to, payload, dedupeKey: key, mail: deps.mail, queue: deps.queue });
  if (!mailed.queued) { await ref.set({ state: 'failed', error: mailed.error || 'It could not be put in the mail queue.' }, { merge: true }); return { sent: false, why: 'not-queued' }; }
  /* in the queue: these submissions are now reported, whatever the queue's own retries do */
  for (const e of entries) await db.collection(T.COLLECTION).doc(T.docId(e.internId, e.date)).set({ reportedN: (e.submissions || []).length, reportedAt: iso(nowMs), reportKey: key, unreported: false }, { merge: true });
  await ref.set({ state: mailed.sent ? 'sent' : 'queued', emailId: mailed.emailId || '', sentAt: mailed.sent ? iso(nowMs) : '', error: mailed.error || '' }, { merge: true });
  return { sent: mailed.sent, queued: true, key, days: entries.length };
}

async function allEntries(db) {
  const snap = await db.collection(T.COLLECTION).get();
  return (snap.docs || []).map((d) => d.data() || {});
}
/* The submitted days not yet in a report: asked for by their mark, so the
   worker does not read every timesheet on every run (2 Dec 2026). Days
   submitted before the mark existed are given it once. */
const FLAGS = ['counters', 'internWorkFlags'];
async function pendingEntries(db, nowMs) {
  const flags = db.collection(FLAGS[0]).doc(FLAGS[1]);
  const had = await flags.get();
  if (!had.exists) {
    const old = unreportedOf(await allEntries(db));
    for (const e of old) if (e.unreported !== true) await db.collection(T.COLLECTION).doc(T.docId(e.internId, e.date)).set({ unreported: true }, { merge: true });
    await flags.set({ marked: true, at: iso(nowMs), found: old.length });
    return old;
  }
  const snap = await db.collection(T.COLLECTION).where('unreported', '==', true).get();
  return unreportedOf((snap.docs || []).map((d) => d.data() || {}));
}

/* ---- reminders ----------------------------------------------------------- */

async function activeInterns(db, nowMs) {
  const batches = new Map((await S.listBatches(db)).map((b) => [b.batchId, b]));
  const today = T.todayOf(nowMs);
  return (await S.listInterns(db)).filter((i) => i.status === 'active' && i.email).map((i) => ({ i, first: T.firstDayOf(i, batches.get(i.batchId)), batch: batches.get(i.batchId) }))
    .filter((x) => {
      if (!x.first || x.first > today) return false;
      try { return !x.batch || today <= T.addDays(T.todayOf(require('./internship').timeline(x.batch, x.i).endMs()), 7); } catch (_) { return true; }
    });
}
async function remind(db, set, nowMs, deps = {}) {
  const t = set.timesheet;
  const out = { due: 0, missed: 0 };
  /* remote interns are not asked for a timesheet (5 Dec 2026) */
  if (!(deps.remoteOwes === undefined ? T.REMOTE_OWES : deps.remoteOwes)) return out;
  const jobs = [];
  if (t.reminderOn) {
    const slot = lastSlot(t.reminderDow, t.reminderTime, nowMs);
    if (slot && nowMs - slot.at < 20 * 3600000) jobs.push({ kind: 'due', week: T.weekOf(slot.day), template: 'intern_timesheet_due' });
  }
  if (t.missingOn) {
    const week = T.addDays(T.weekOf(T.todayOf(nowMs)), -7);
    for (const w of [week, T.weekOf(T.todayOf(nowMs))]) {
      const due = T.deadlineOf(set, w);
      if (nowMs > due + 6 * 3600000 && nowMs - due < 2 * DAY) jobs.push({ kind: 'missed', week: w, template: 'intern_timesheet_due' });
    }
  }
  if (!jobs.length) return out;
  /* every timesheet and every intern are read only when a reminder is in
     its window, and then once an hour, not on every run (2 Dec 2026) */
  let all = null; let people = null;
  const sentIn = (internId, week) => all.some((e) => e.internId === internId && e.week === week && (e.status === 'submitted' || e.status === 'approved'));
  for (const job of jobs) {
    const due = T.deadlineOf(set, job.week);
    if (job.kind === 'due' && nowMs > due) continue;
    /* who has already had this reminder for this week: never twice */
    const ref = db.collection(REMINDERS).doc(`${job.week}__${job.kind}`);
    const had = await ref.get();
    const lastLook = had.exists ? Date.parse((had.data() || {}).lookedAt || '') || 0 : 0;
    if (lastLook && nowMs - lastLook < LOOK_EVERY_MS && nowMs >= lastLook) continue;
    if (!all) { all = await allEntries(db); people = await activeInterns(db, nowMs); }
    const before = new Set(had.exists ? (had.data() || {}).interns || [] : []);
    const told = [];
    for (const { i, first } of people) {
      if (before.has(i.internId) || first > T.addDays(job.week, 6) || sentIn(i.internId, job.week)) continue;
      const drafts = all.filter((e) => e.internId === i.internId && e.week === job.week && (e.tasks || []).length).length;
      const mailed = await S.mailNow({ template: job.template, to: i.email, dedupeKey: `ts-${job.kind}:${job.week}:${i.internId}`, mail: deps.mail, queue: deps.queue,
        payload: { name: i.name || '', kind: job.kind, week: job.week, weekEnd: T.addDays(job.week, 6), drafts, dueWords: `${T.DOW[t.deadlineDow]}, ${T.clockWords(t.deadlineTime)}`, url: S.dashboardUrl(), siteUrl: S.publicSite() } });
      if (mailed.queued) { told.push(i.internId); out[job.kind] += 1; }
    }
    if (told.length) await ref.set({ week: job.week, kind: job.kind, at: iso(nowMs), lookedAt: iso(nowMs), interns: Array.from(before).concat(told) }, { merge: true });
    else await ref.set({ week: job.week, kind: job.kind, lookedAt: iso(nowMs) }, { merge: true });
  }
  return out;
}

/* ---- the worker's call --------------------------------------------------- */

async function tick(db, nowMs = Date.now(), deps = {}) {
  const out = { exam: 0, reports: 0, reminders: null };
  try { out.exam = await require('./intern-exam').sweep(db, nowMs); } catch (error) { console.warn('intern exam sweep failed', error && error.message); }
  const set = await T.settings(db);
  if (set.report.mode !== 'off') {
    if (set.report.mode === 'each') {
      const pending = await pendingEntries(db, nowMs);
      const by = new Map();
      for (const e of pending) by.set(e.internId, (by.get(e.internId) || []).concat([e]));
      for (const [internId, list] of by) {
        const key = `each__${internId}__${sha(list.map((e) => `${e.date}:${(e.submissions || []).length}`).sort().join('|')).slice(0, 20)}`;
        const r = await send(db, key, list, { kind: 'each', label: `${list[0].name || internId}: ${list.length} ${list.length === 1 ? 'day' : 'days'} submitted` }, nowMs, deps);
        if (r.queued) out.reports += 1;
      }
    } else {
      const slot = lastSlot(set.report.dow, set.report.time, nowMs);
      if (slot && nowMs - slot.at < 3 * DAY) {
        const key = `weekly__${slot.day}`;
        const had = await db.collection(REPORTS).doc(key).get();
        if (!had.exists) {
          const pending = await pendingEntries(db, nowMs);
          if (pending.length) { const r = await send(db, key, pending, { kind: 'weekly', label: `Week to ${slot.day}` }, nowMs, deps); if (r.queued) out.reports += 1; }
          else await db.collection(REPORTS).doc(key).set({ key, kind: 'weekly', label: `Week to ${slot.day}`, state: 'nothing', createdAt: iso(nowMs), days: [], interns: [], to: inbox() });
        }
      }
    }
  }
  try { out.reminders = await remind(db, set, nowMs, deps); } catch (error) { console.warn('timesheet reminders failed', error && error.message); }
  return out;
}

/* ---- what the panel shows and does --------------------------------------- */

async function log(db) {
  const snap = await db.collection(REPORTS).get();
  const rows = (snap.docs || []).map((d) => d.data() || {}).filter((r) => r.state !== 'nothing').sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 80);
  const out = [];
  for (const r of rows) {
    let state = r.state; let attempts = 0; let error = r.error || ''; let sentAt = r.sentAt || '';
    if (r.emailId) {
      try {
        const m = await db.collection('caregiverEmails').doc(r.emailId).get();
        if (m.exists) { const d = m.data() || {}; state = d.status === 'sent' ? 'sent' : d.status === 'failed' ? 'failed' : d.status === 'retry' ? 'retrying' : 'queued'; attempts = Number(d.attempts) || 0; error = d.lastError ? String(d.lastError.message || d.lastError).slice(0, 200) : ''; if (d.status === 'sent' && d.sentAt) sentAt = typeof d.sentAt === 'string' ? d.sentAt : sentAt; }
      } catch (_) { /* the record's own state stands */ }
    }
    out.push({ key: r.key, kind: r.kind, label: r.label, period: r.period || '', to: r.to || '', interns: (r.interns || []).length, days: (r.days || []).length, createdAt: r.createdAt, state, attempts, error, sentAt, again: r.again || 0 });
  }
  const reminders = (await db.collection(REMINDERS).get()).docs.map((d) => d.data() || {}).filter((r) => (r.interns || []).length).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 20)
    .map((r) => ({ week: r.week, kind: r.kind, at: r.at, interns: (r.interns || []).length }));
  return { reports: out, reminders, inbox: inbox() ? 'set' : 'missing' };
}

/* Sends a report again by hand, under a new key, with the same days. */
async function again(db, key, who, nowMs = Date.now(), deps = {}) {
  const snap = await db.collection(REPORTS).doc(String(key || '')).get();
  if (!snap.exists) throw S.fail('NOT_FOUND', 'That report is not on record.', 404);
  const r = snap.data() || {};
  const entries = [];
  for (const d of r.days || []) { const e = await db.collection(T.COLLECTION).doc(d.id).get(); if (e.exists) entries.push(e.data() || {}); }
  if (!entries.length) throw S.fail('EMPTY', 'That report had no timesheets in it.');
  const n = (Number(r.again) || 0) + 1;
  await db.collection(REPORTS).doc(r.key).set({ again: n }, { merge: true });
  return send(db, `${r.key}__again${n}`, entries, { kind: r.kind, label: `${r.label} (sent again)` }, nowMs, deps);
}

/* An intern is told what PFA did with a day: approved, sent back, reopened. */
async function tellIntern(db, internId, entry, decision, comment, deps = {}) {
  const intern = await S.getIntern(db, internId);
  if (!intern || !intern.email) return { sent: false };
  return S.mailNow({ template: 'intern_timesheet_note', to: intern.email, dedupeKey: `ts-note:${internId}:${entry.date}:${(entry.review || {}).at || ''}`, mail: deps.mail, queue: deps.queue,
    payload: { name: intern.name || '', date: entry.date, decision, comment: cut(comment, 1200), url: S.dashboardUrl(), siteUrl: S.publicSite() } });
}

module.exports = { REPORTS, LINKS, REMINDERS, LINK_DAYS, inbox, lastSlot, makeLink, openLink, unreportedOf, payloadOf, send, tick, remind, log, again, tellIntern };
