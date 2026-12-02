'use strict';

/* The intern examination (owner, 2 Dec 2026: "Create an assessment that
   tests whether interns understand Indian animal welfare law, practical
   responses to cruelty, and the main PFA website features").

   THE PAPER. Ten questions, drawn afresh for every attempt from the
   published questions of the bank: four on the law, four on what to do in
   a situation, two on the PFA website (PLAN). Of the four situations,
   `written` (one, unless PFA sets otherwise) is a short written answer,
   marked by a person against the question's own rubric. No two questions
   of one paper come from the same family (a family is one scenario told
   with different facts), and a question an intern has already been shown
   is passed over while others remain. Questions shown most often rest
   while the others catch up (maxExposure). Each question is worth ten.

   THE BANK. intern_exam_questions/{qid}. A question is a draft, in
   review, published or retired. ONLY a published question can be drawn,
   and only a person in the panel can publish one, after reading it: the
   seed bank (lib/intern-exam-bank.js) and anything added later, by a
   person or drafted by a machine, arrive in review and stay out of every
   paper until then. A legal question cannot be published without its
   official source, the section or rule it rests on and the day it was last
   checked. Every edit makes a new version and keeps the old one; an edit
   to a published question takes it back to review.

   THE CLOCK is the server's. An attempt has one deadline, set when it
   starts (the minutes PFA set, with any extra time allowed to that intern)
   and never moved: reloading the page, losing the connection or coming
   back later shows the time that is really left. Every answer is saved as
   it is given. When the deadline passes, what was saved is what is marked.

   WHAT THE BROWSER GETS. One question at a time, its choices in an order
   shuffled for that attempt, and nothing else: no answer, no explanation,
   no other question. Answers and explanations are released only as the
   results setting says (after the examination closes, unless PFA chooses
   otherwise). Leaving the tab is counted and shown to PFA as something to
   look at, with the time taken; neither is proof of anything and neither
   changes a mark. Nothing here tries to guess whether an answer was
   written by a machine: a written answer is read by a person, and PFA can
   note a follow-up question put to the intern in person. */

const crypto = require('crypto');
const T = require('./intern-timesheets');
const S = require('./intern-store');

const QUESTIONS = 'intern_exam_questions';
const ATTEMPTS = 'intern_exam_attempts';
const STATE = 'intern_exam_state';
const PLAN = { law: 4, situational: 4, site: 2 };
const TOTAL = 10;
const MARKS = 10;
const CATEGORIES = { law: 'Law', situational: 'Situation', site: 'PFA website' };
const Q_STATUS = ['draft', 'review', 'published', 'retired'];
const READY_TIMES = 3; /* a slot needs this many times its questions before the examination can open */
const WRITTEN_MIN = 40;
const WRITTEN_MAX = 1200;

const DEFAULTS = {
  open: false, opensOn: '', closesOn: '', minutes: 20, passPercent: 60, attempts: 2, retakeDays: 3,
  backtrack: false, results: 'window', showScore: true, written: 1, fastSeconds: 150, maxExposure: 0, followUpEvery: 4, extra: {}
};

const fail = S.fail;
const iso = (ms) => new Date(ms).toISOString();
const byOf = (who) => (typeof who === 'string' ? who : who && (who.email || who.name)) || 'PFA';
const text = (v, n) => String(v == null ? '' : v).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, n);
const line = (v, n) => text(v, n).replace(/\s+/g, ' ');
function shuffle(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i -= 1) { const j = crypto.randomInt(0, i + 1); const t = a[i]; a[i] = a[j]; a[j] = t; }
  return a;
}

/* ---- settings ------------------------------------------------------------ */

function configOf(all) {
  const c = Object.assign({}, DEFAULTS, (all && all.exam) || {});
  c.extra = Object.assign({}, c.extra || {});
  return c;
}
async function config(db) { return configOf(await T.readAll(db)); }

function checkConfig(b) {
  const x = b || {};
  const int = (v, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
  const out = {
    open: Boolean(x.open), opensOn: T.isDay(x.opensOn) ? x.opensOn : '', closesOn: T.isDay(x.closesOn) ? x.closesOn : '',
    minutes: int(x.minutes, 5, 180), passPercent: int(x.passPercent, 1, 100), attempts: int(x.attempts, 1, 10), retakeDays: int(x.retakeDays, 0, 60),
    backtrack: Boolean(x.backtrack), results: ['window', 'attempt', 'never'].includes(x.results) ? x.results : '', showScore: Boolean(x.showScore),
    written: int(x.written, 0, 2), fastSeconds: int(x.fastSeconds, 0, 3600), maxExposure: int(x.maxExposure, 0, 100000), followUpEvery: int(x.followUpEvery, 0, 50), extra: {}
  };
  const bad = (field, message) => ({ ok: false, field, message });
  if (out.minutes == null) return bad('minutes', 'Give the time limit, from 5 to 180 minutes.');
  if (out.passPercent == null) return bad('passPercent', 'Give the pass mark, from 1 to 100 percent.');
  if (out.attempts == null) return bad('attempts', 'Give how many attempts an intern has, from 1 to 10.');
  if (out.retakeDays == null) return bad('retakeDays', 'Give the days to wait before another attempt, from 0 to 60.');
  if (!out.results) return bad('results', 'Choose when answers and explanations are shown.');
  if (out.written == null) return bad('written', 'Choose 0, 1 or 2 written answers in each paper.');
  if (out.fastSeconds == null || out.maxExposure == null || out.followUpEvery == null) return bad('review', 'Check the review settings.');
  if (out.opensOn && out.closesOn && out.closesOn < out.opensOn) return bad('closesOn', 'The examination cannot close before it opens.');
  if (out.results === 'window' && !out.closesOn) return bad('closesOn', 'To show answers after the examination closes, give the day it closes.');
  for (const [id, pct] of Object.entries(x.extra || {})) {
    const p = int(pct, 0, 200);
    const key = String(id || '').toUpperCase().trim();
    if (!key) continue;
    if (p == null) return bad('extra', `Extra time for ${key} is a percentage from 0 to 200.`);
    if (p > 0) out.extra[key] = p;
  }
  return { ok: true, values: out };
}

/* ---- the bank ------------------------------------------------------------ */

/* What a question must have to be saved; `strict` is what it must have to
   be published. Returns { ok, values } or { ok: false, field, message }. */
function checkQuestion(input, strict, nowMs) {
  const q = input || {};
  const bad = (field, message) => ({ ok: false, field, message });
  const category = Object.keys(PLAN).includes(q.category) ? q.category : '';
  const type = q.type === 'written' ? 'written' : 'mcq';
  if (!category) return bad('category', 'Choose the category: law, situation or PFA website.');
  if (type === 'written' && category === 'law') return bad('type', 'A law question is multiple choice; written answers are for situations and the website.');
  const v = {
    category, type, topic: line(q.topic, 60), family: line(q.family, 60), text: text(q.text, 1600),
    why: text(q.why, 1600), source: line(q.source, 200), ref: line(q.ref, 160), url: line(q.url, 300), verifiedOn: T.isDay(q.verifiedOn) ? q.verifiedOn : '',
    choices: [], answer: -1, rubric: [], model: text(q.model, 1600)
  };
  if (v.text.length < 20) return bad('text', 'Write the question in full.');
  if (!v.topic) return bad('topic', 'Give the topic, so a paper can spread its questions across topics.');
  if (type === 'mcq') {
    v.choices = (Array.isArray(q.choices) ? q.choices : []).map((c) => text(c, 400)).filter(Boolean);
    if (v.choices.length < 4 || v.choices.length > 5) return bad('choices', 'Give four or five answer choices.');
    if (new Set(v.choices.map((c) => c.toLowerCase())).size !== v.choices.length) return bad('choices', 'Two choices are the same.');
    v.answer = Math.round(Number(q.answer));
    if (!(v.answer >= 0 && v.answer < v.choices.length)) return bad('answer', 'Mark which choice is right.');
  } else {
    v.rubric = (Array.isArray(q.rubric) ? q.rubric : []).map((r) => ({ point: text(r && r.point, 300), marks: Math.round(Number(r && r.marks)) })).filter((r) => r.point);
    if (v.rubric.length < 2) return bad('rubric', 'A written question needs a rubric of two or more points.');
    if (v.rubric.some((r) => !(r.marks > 0)) || v.rubric.reduce((s, r) => s + r.marks, 0) !== MARKS) return bad('rubric', `The rubric's marks must add up to ${MARKS}.`);
  }
  if (v.url && !/^https:\/\/[^\s]+$/.test(v.url)) return bad('url', 'The source link must start with https://');
  if (strict) {
    if (v.why.length < 20) return bad('why', type === 'mcq' ? 'Explain why the right answer is right.' : 'Say what a good answer does.');
    if (type === 'written' && v.model.length < 40) return bad('model', 'Give a model answer for the person marking.');
    if (category === 'law') {
      if (!v.source || !v.ref) return bad('source', 'A legal question needs its official source and the section or rule it rests on.');
      if (!v.url) return bad('url', 'Give the link to the official text.');
      if (!v.verifiedOn) return bad('verifiedOn', 'Give the day this was last checked against the official text.');
      if (v.verifiedOn > T.todayOf(nowMs)) return bad('verifiedOn', 'The day it was checked cannot be in the future.');
    }
  }
  return { ok: true, values: v };
}

function adminView(q) {
  return {
    qid: q.qid, category: q.category, type: q.type, topic: q.topic, family: q.family || '', text: q.text, choices: q.choices || [], answer: q.answer,
    why: q.why || '', source: q.source || '', ref: q.ref || '', url: q.url || '', verifiedOn: q.verifiedOn || '', rubric: q.rubric || [], model: q.model || '',
    status: q.status, version: q.version || 1, origin: q.origin || 'admin', exposures: Number(q.exposures) || 0,
    createdAt: q.createdAt || '', updatedAt: q.updatedAt || '', updatedBy: q.updatedBy || '', publishedAt: q.publishedAt || '', publishedBy: q.publishedBy || '',
    history: (q.history || []).slice(-12)
  };
}
function newQid() { return `Q-${crypto.randomBytes(5).toString('hex').toUpperCase()}`; }

async function allQuestions(db) {
  const snap = await db.collection(QUESTIONS).get();
  return (snap.docs || []).map((d) => d.data() || {});
}

/* How many published questions each slot of a paper has, and whether that
   is enough for the examination to open. */
function readiness(questions, cfg) {
  const pub = questions.filter((q) => q.status === 'published');
  const n = (cat, type) => pub.filter((q) => q.category === cat && q.type === type).length;
  const w = Math.min(Number(cfg.written) || 0, PLAN.situational);
  const slots = [
    { key: 'law', label: 'Law', have: n('law', 'mcq'), each: PLAN.law },
    { key: 'situational', label: 'Situations, multiple choice', have: n('situational', 'mcq'), each: PLAN.situational - w },
    { key: 'written', label: 'Situations, written', have: n('situational', 'written') + n('site', 'written'), each: w },
    { key: 'site', label: 'PFA website', have: n('site', 'mcq'), each: PLAN.site }
  ].map((s) => Object.assign(s, { need: s.each * READY_TIMES, ok: s.have >= s.each * READY_TIMES }));
  return { ready: slots.every((s) => s.ok), slots, published: pub.length };
}

/* Puts the seed bank into the store, every question IN REVIEW. A question
   already there (by its id) is left exactly as it is, so running it again
   adds only what is missing and never overwrites a person's edit. */
async function seed(db, who, nowMs = Date.now()) {
  const BANK = require('./intern-exam-bank');
  const at = iso(nowMs); const by = byOf(who);
  let added = 0; let kept = 0; const refused = [];
  for (const raw of BANK.QUESTIONS) {
    const ref = db.collection(QUESTIONS).doc(raw.qid);
    if ((await ref.get()).exists) { kept += 1; continue; }
    /* complete in everything but the day a person checked it: that day is
       written by whoever publishes it, never by the seed */
    const checked = checkQuestion(Object.assign({}, raw, { verifiedOn: raw.category === 'law' ? T.todayOf(nowMs) : '' }), true, nowMs);
    if (!checked.ok) { refused.push(`${raw.qid}: ${checked.message}`); continue; }
    checked.values.verifiedOn = '';
    await ref.set(Object.assign({ qid: raw.qid }, checked.values, { status: 'review', version: 1, origin: 'seed-draft', exposures: 0, createdAt: at, createdBy: by, updatedAt: at, updatedBy: by, history: [{ version: 1, at, by, note: 'Drafted for the seed bank; waiting for a person to review' }] }));
    added += 1;
  }
  return { added, kept, refused, total: BANK.QUESTIONS.length };
}

/* A new question, or an edit. Either way it is in review afterwards: a
   person must read it and publish it before it can be drawn. `origin` says
   who drafted it ('admin' or 'ai-draft'); it never changes that rule. */
async function saveQuestion(db, input, who, nowMs = Date.now()) {
  const checked = checkQuestion(input, false, nowMs);
  if (!checked.ok) return checked;
  const at = iso(nowMs); const by = byOf(who);
  const note = line(input.note, 200);
  const qid = /^[A-Z0-9-]{4,24}$/.test(String(input.qid || '')) ? input.qid : '';
  if (!qid) {
    const id = newQid();
    const doc = Object.assign({ qid: id }, checked.values, { status: input.asDraft ? 'draft' : 'review', version: 1, origin: input.origin === 'ai-draft' ? 'ai-draft' : 'admin', exposures: 0, createdAt: at, createdBy: by, updatedAt: at, updatedBy: by, history: [{ version: 1, at, by, note: note || 'Written' }] });
    await db.collection(QUESTIONS).doc(id).create(doc);
    return { ok: true, question: adminView(doc), made: true };
  }
  const ref = db.collection(QUESTIONS).doc(qid);
  const doc = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw fail('NOT_FOUND', 'That question is not in the bank.', 404);
    const was = snap.data() || {};
    const old = { version: was.version || 1, at: was.updatedAt || '', by: was.updatedBy || '', note: 'Kept as it was before the edit', text: was.text, choices: was.choices || [], answer: was.answer, why: was.why || '', source: was.source || '', ref: was.ref || '', url: was.url || '', verifiedOn: was.verifiedOn || '', rubric: was.rubric || [], model: was.model || '', status: was.status };
    const version = (was.version || 1) + 1;
    const history = (was.history || []).filter((h) => h.version !== old.version).concat([old, { version, at, by, note: note || 'Edited' }]).slice(-24);
    const next = Object.assign({}, was, checked.values, { status: was.status === 'draft' && input.asDraft ? 'draft' : 'review', version, updatedAt: at, updatedBy: by, history });
    tx.set(ref, next);
    return next;
  });
  return { ok: true, question: adminView(doc), made: false, wasPublished: false };
}

/* publish | retire | review (back to review) | draft. Publishing reads the
   question against the strict rules first. */
async function setStatus(db, qids, to, who, nowMs = Date.now(), opts = {}) {
  if (!['published', 'retired', 'review', 'draft'].includes(to)) throw fail('BAD_STATUS', 'Choose publish, retire or back to review.');
  const at = iso(nowMs); const by = byOf(who);
  const done = []; const refused = [];
  for (const qid of Array.from(new Set((qids || []).map(String))).slice(0, 300)) {
    const ref = db.collection(QUESTIONS).doc(qid);
    const snap = await ref.get();
    if (!snap.exists) { refused.push({ qid, why: 'Not in the bank.' }); continue; }
    const was = snap.data() || {};
    if (was.status === to) { done.push(qid); continue; }
    /* `verified`: the person publishing says they have read each legal
       question against the official text today; that day is recorded */
    if (to === 'published' && opts.verified && was.category === 'law') { was.verifiedOn = T.todayOf(nowMs); was.verifiedBy = by; }
    if (to === 'published') {
      const checked = checkQuestion(was, true, nowMs);
      if (!checked.ok) { refused.push({ qid, why: checked.message }); continue; }
    }
    const history = (was.history || []).concat([{ version: was.version || 1, at, by, note: `${was.status} to ${to}` }]).slice(-24);
    await ref.set(Object.assign({ status: to, updatedAt: at, updatedBy: by, history }, to === 'published' ? { publishedAt: at, publishedBy: by, verifiedOn: was.verifiedOn || '', verifiedBy: was.verifiedBy || '' } : {}), { merge: true });
    done.push(qid);
  }
  return { done, refused };
}

/* ---- a paper ------------------------------------------------------------- */

/* Draws `n` from `pool`: those this intern has not been shown first, then
   those shown least in all, never two of one family, topics spread as far
   as the pool allows. */
function draw(pool, n, seen, families, topics, cap) {
  const ranked = shuffle(pool).map((q) => ({ q, key: (seen.has(q.qid) ? 4 : 0) + (cap > 0 && (Number(q.exposures) || 0) >= cap ? 2 : 0) }))
    .sort((a, b) => a.key - b.key || (Number(a.q.exposures) || 0) - (Number(b.q.exposures) || 0));
  const out = [];
  for (const spread of [true, false]) {
    for (const { q } of ranked) {
      if (out.length >= n) break;
      if (out.includes(q)) continue;
      const fam = q.family || q.qid;
      if (families.has(fam)) continue;
      if (spread && topics.has(`${q.category}:${q.topic}`)) continue;
      out.push(q); families.add(fam); topics.add(`${q.category}:${q.topic}`);
    }
  }
  return out;
}

function compose(questions, cfg, seen) {
  const pub = questions.filter((q) => q.status === 'published');
  const of = (cat, type) => pub.filter((q) => q.category === cat && q.type === type);
  const w = Math.min(Number(cfg.written) || 0, PLAN.situational);
  const families = new Set(); const topics = new Set(); const cap = Number(cfg.maxExposure) || 0;
  const law = draw(of('law', 'mcq'), PLAN.law, seen, families, topics, cap);
  const written = draw(of('situational', 'written').concat(of('site', 'written')), w, seen, families, topics, cap);
  const sit = draw(of('situational', 'mcq'), PLAN.situational - written.length, seen, families, topics, cap);
  const site = draw(of('site', 'mcq'), PLAN.site, seen, families, topics, cap);
  if (law.length < PLAN.law || sit.length + written.length < PLAN.situational || site.length < PLAN.site) return null;
  /* mixed, but a written answer is never first: it reads better once the intern has settled */
  let paper = shuffle(law.concat(sit, site));
  written.forEach((q) => paper.splice(crypto.randomInt(3, paper.length + 1), 0, q));
  paper = paper.slice(0, TOTAL);
  return paper.map((q) => ({
    qid: q.qid, version: q.version || 1, category: q.category, slot: q.type === 'written' ? 'situational' : q.category, topic: q.topic, family: q.family || '', type: q.type, text: q.text,
    choices: q.choices || [], correct: q.type === 'mcq' ? q.answer : -1, order: q.type === 'mcq' ? shuffle((q.choices || []).map((_, i) => i)) : [],
    why: q.why || '', source: q.source || '', ref: q.ref || '', url: q.url || '', rubric: q.rubric || [], model: q.model || '',
    pick: -1, answer: '', savedAt: '', shownAt: '', ms: 0
  }));
}

const attemptId = (internId, n) => `${internId}__${n}`;
async function attemptsOf(db, internId) {
  const snap = await db.collection(ATTEMPTS).where('internId', '==', internId).get();
  return (snap.docs || []).map((d) => d.data() || {}).sort((a, b) => a.n - b.n);
}

function windowOf(cfg, nowMs) {
  const today = T.todayOf(nowMs);
  if (!cfg.open) return 'The examination is not open yet. PFA will tell you when it is.';
  if (cfg.opensOn && today < cfg.opensOn) return `The examination opens on ${cfg.opensOn}.`;
  if (cfg.closesOn && today > cfg.closesOn) return `The examination closed on ${cfg.closesOn}.`;
  return '';
}
function released(cfg, nowMs) {
  if (cfg.results === 'attempt') return true;
  if (cfg.results === 'window') return Boolean(cfg.closesOn) && T.todayOf(nowMs) > cfg.closesOn;
  return false;
}

/* ---- marking ------------------------------------------------------------- */

function scoreOf(a) {
  const cats = {}; let got = 0; let pending = 0; let outOf = 0;
  for (const it of a.items || []) {
    const c = cats[it.slot] || (cats[it.slot] = { got: 0, outOf: 0, pending: 0 });
    c.outOf += MARKS; outOf += MARKS;
    if (it.type === 'mcq') { const m = it.pick >= 0 && it.pick === it.correct ? MARKS : 0; c.got += m; got += m; }
    else if (it.grade && Number.isFinite(it.grade.marks)) { c.got += it.grade.marks; got += it.grade.marks; }
    else if (String(it.answer || '').trim().length >= 1) { c.pending += MARKS; pending += MARKS; }
  }
  const percent = outOf ? Math.round((got / outOf) * 100) : 0;
  return { got, outOf, percent, pending, byCategory: cats };
}
function resultOf(a, cfg) {
  const s = scoreOf(a);
  const pass = Number(a.passPercent || cfg.passPercent);
  const state = s.pending ? (s.percent >= pass ? 'pass' : (Math.round(((s.got + s.pending) / s.outOf) * 100) < pass ? 'fail' : 'pending')) : (s.percent >= pass ? 'pass' : 'fail');
  return Object.assign(s, { state, passPercent: pass });
}

function closeItem(a, nowMs) {
  const it = a.items[a.cursor];
  if (it && it.shownAt) { it.ms = (Number(it.ms) || 0) + Math.max(0, Math.min(nowMs, Date.parse(a.deadlineAt)) - Date.parse(it.shownAt)); it.shownAt = ''; }
}
function finishInto(a, nowMs, auto, cfg) {
  closeItem(a, nowMs);
  const end = Math.min(nowMs, Date.parse(a.deadlineAt));
  a.state = 'done'; a.auto = Boolean(auto); a.submittedAt = iso(end);
  a.seconds = Math.max(0, Math.round((end - Date.parse(a.startedAt)) / 1000));
  const fast = Number(cfg.fastSeconds) > 0 && a.seconds < Number(cfg.fastSeconds) && !auto;
  const every = Number(cfg.followUpEvery) || 0;
  const hasWritten = a.items.some((it) => it.type === 'written' && String(it.answer || '').trim());
  a.flags = { fast, away: Number((a.signals || {}).hidden) || 0, followUp: Boolean(hasWritten && (fast || (every > 0 && a.n % every === 0) || (Number((a.signals || {}).hidden) || 0) >= 5)) };
  a.result = resultOf(a, cfg);
  return a;
}

/* ---- what the intern does ------------------------------------------------ */

/* One open attempt, brought up to the moment: finished if its time is up. */
async function settle(db, internId, nowMs, cfg) {
  const st = await db.collection(STATE).doc(internId).get();
  const open = st.exists ? (st.data() || {}).open : '';
  if (!open) return null;
  const ref = db.collection(ATTEMPTS).doc(open);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const a = snap.data() || {};
    if (a.state !== 'open') return a;
    if (nowMs < Date.parse(a.deadlineAt)) return a;
    finishInto(a, nowMs, true, cfg);
    tx.set(ref, a);
    tx.set(db.collection(STATE).doc(internId), { open: '' }, { merge: true });
    return a;
  });
}

function questionView(a, nowMs) {
  const it = a.items[a.cursor];
  return {
    attemptId: a.attemptId, n: a.n, index: a.cursor, total: a.items.length, backtrack: Boolean(a.backtrack),
    deadlineAt: a.deadlineAt, remaining: Math.max(0, Math.round((Date.parse(a.deadlineAt) - nowMs) / 1000)), minutes: a.minutes, extra: a.extra || 0,
    answered: a.items.map((x) => (x.type === 'mcq' ? x.pick >= 0 : String(x.answer || '').trim().length > 0)),
    q: { category: CATEGORIES[it.slot] || '', type: it.type, text: it.text, choices: it.type === 'mcq' ? it.order.map((i) => it.choices[i]) : [], picked: it.type === 'mcq' ? it.order.indexOf(it.pick) : -1, answer: it.type === 'written' ? it.answer || '' : '', min: WRITTEN_MIN, max: WRITTEN_MAX }
  };
}
function attemptLine(a, cfg, nowMs) {
  const show = released(cfg, nowMs);
  const r = a.result || {};
  const out = { attemptId: a.attemptId, n: a.n, state: a.state, startedAt: a.startedAt, submittedAt: a.submittedAt || '', seconds: a.seconds || 0, auto: Boolean(a.auto) };
  if (a.state === 'done' && (cfg.showScore || show)) Object.assign(out, { result: r.state, percent: r.percent, got: r.got, outOf: r.outOf, pending: r.pending, passPercent: r.passPercent, byCategory: Object.entries(r.byCategory || {}).map(([k, v]) => ({ category: CATEGORIES[k], got: v.got, outOf: v.outOf, pending: v.pending })) });
  if (a.state === 'done' && show) {
    out.review = a.items.map((it) => ({
      category: CATEGORIES[it.slot], type: it.type, text: it.text,
      yours: it.type === 'mcq' ? (it.pick >= 0 ? it.choices[it.pick] : '') : it.answer || '', right: it.type === 'mcq' ? it.choices[it.correct] : '', correct: it.type === 'mcq' ? it.pick === it.correct : null,
      marks: it.type === 'mcq' ? (it.pick === it.correct ? MARKS : 0) : (it.grade ? it.grade.marks : null), outOf: MARKS, note: it.grade ? it.grade.note || '' : '',
      why: it.why, source: it.source, ref: it.ref, url: it.url, rubric: it.type === 'written' ? it.rubric : []
    }));
  }
  return out;
}

async function summary(db, intern, nowMs = Date.now()) {
  const cfg = await config(db);
  await settle(db, intern.internId, nowMs, cfg);
  const mine = await attemptsOf(db, intern.internId);
  const open = mine.find((a) => a.state === 'open') || null;
  const done = mine.filter((a) => a.state === 'done');
  const extra = Number(cfg.extra[intern.internId]) || 0;
  let why = windowOf(cfg, nowMs);
  if (!why && !open && mine.length >= cfg.attempts) why = `You have used your ${cfg.attempts} ${cfg.attempts === 1 ? 'attempt' : 'attempts'}.`;
  const last = done[done.length - 1];
  if (!why && !open && last && cfg.retakeDays > 0) {
    const again = Date.parse(last.submittedAt) + cfg.retakeDays * 86400000;
    if (nowMs < again) why = `You can try again from ${T.todayOf(again)}.`;
  }
  return {
    open: cfg.open, minutes: Math.round(cfg.minutes * (1 + extra / 100)), extra, passPercent: cfg.passPercent, attempts: cfg.attempts, used: mine.length, left: Math.max(0, cfg.attempts - mine.length),
    total: TOTAL, plan: PLAN, written: cfg.written, backtrack: cfg.backtrack, opensOn: cfg.opensOn, closesOn: cfg.closesOn, results: cfg.results, released: released(cfg, nowMs),
    canStart: !why && !open, why: open ? '' : why, openAttempt: open ? open.attemptId : '',
    history: mine.map((a) => attemptLine(a, cfg, nowMs)),
    best: done.reduce((b, a) => Math.max(b, (a.result || {}).percent || 0), 0), passed: done.some((a) => (a.result || {}).state === 'pass')
  };
}

async function start(db, intern, nowMs = Date.now()) {
  const cfg = await config(db);
  await settle(db, intern.internId, nowMs, cfg);
  const mine = await attemptsOf(db, intern.internId);
  if (mine.some((a) => a.state === 'open')) throw fail('OPEN', 'You have an attempt open. Carry on with it.', 409);
  const why = windowOf(cfg, nowMs);
  if (why) throw fail('CLOSED', why, 409);
  if (mine.length >= cfg.attempts) throw fail('NO_ATTEMPTS', `You have used your ${cfg.attempts} ${cfg.attempts === 1 ? 'attempt' : 'attempts'}.`, 409);
  const last = mine[mine.length - 1];
  if (last && cfg.retakeDays > 0 && nowMs < Date.parse(last.submittedAt) + cfg.retakeDays * 86400000) throw fail('WAIT', `You can try again from ${T.todayOf(Date.parse(last.submittedAt) + cfg.retakeDays * 86400000)}.`, 409);
  const questions = await allQuestions(db);
  const seen = new Set(mine.reduce((l, a) => l.concat((a.items || []).map((it) => it.qid)), []));
  const items = compose(questions, cfg, seen);
  if (!items) throw fail('NOT_READY', 'The examination is not ready yet. PFA has been told.', 503);
  const extra = Number(cfg.extra[intern.internId]) || 0;
  const minutes = Math.round(cfg.minutes * (1 + extra / 100));
  const stateRef = db.collection(STATE).doc(intern.internId);
  const a = await db.runTransaction(async (tx) => {
    const st = await tx.get(stateRef);
    const d = st.exists ? st.data() || {} : {};
    if (d.open) throw fail('OPEN', 'You have an attempt open. Carry on with it.', 409);
    const n = (Number(d.attempts) || 0) + 1;
    if (n > cfg.attempts) throw fail('NO_ATTEMPTS', 'You have used your attempts.', 409);
    const id = attemptId(intern.internId, n);
    items[0].shownAt = iso(nowMs);
    const doc = { attemptId: id, internId: intern.internId, name: intern.name || '', batchId: intern.batchId || '', n, state: 'open', startedAt: iso(nowMs), deadlineAt: iso(nowMs + minutes * 60000), minutes, extra, passPercent: cfg.passPercent, backtrack: Boolean(cfg.backtrack), cursor: 0, items, signals: { hidden: 0 } };
    tx.set(db.collection(ATTEMPTS).doc(id), doc);
    tx.set(stateRef, { attempts: n, open: id }, { merge: true });
    return doc;
  });
  /* how often each question has now been shown, for the exposure limit */
  for (const it of a.items) {
    try {
      const ref = db.collection(QUESTIONS).doc(it.qid);
      await db.runTransaction(async (tx) => { const s = await tx.get(ref); if (s.exists) tx.set(ref, { exposures: (Number((s.data() || {}).exposures) || 0) + 1 }, { merge: true }); });
    } catch (_) { /* a count missed is only a count */ }
  }
  return questionView(a, nowMs);
}

/* Every change to an open attempt goes through here: it is read, brought
   up to the moment (finished if its time is up), changed and written in
   one transaction. `change(a)` returns nothing, or 'finish'. */
async function act(db, intern, id, nowMs, change) {
  const cfg = await config(db);
  const ref = db.collection(ATTEMPTS).doc(String(id || ''));
  const a = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw fail('NOT_FOUND', 'That attempt is not yours.', 404);
    const d = snap.data() || {};
    if (d.internId !== intern.internId) throw fail('NOT_FOUND', 'That attempt is not yours.', 404);
    if (d.state !== 'open') return d;
    let end = nowMs >= Date.parse(d.deadlineAt);
    if (!end && change(d) === 'finish') end = true;
    if (end) { finishInto(d, nowMs, nowMs >= Date.parse(d.deadlineAt), cfg); tx.set(db.collection(STATE).doc(intern.internId), { open: '' }, { merge: true }); }
    tx.set(ref, d);
    return d;
  });
  return a.state === 'open' ? { state: 'open', attempt: questionView(a, nowMs) } : { state: 'done', attempt: null, line: attemptLine(a, cfg, nowMs) };
}

/* Saves the answer to the question on screen. Nothing else moves. */
function save(db, intern, body, nowMs = Date.now()) {
  return act(db, intern, body.attemptId, nowMs, (a) => {
    const index = Math.round(Number(body.index));
    if (index !== a.cursor) throw fail('MOVED', 'That question is no longer on screen. The page will show where you are.', 409);
    const it = a.items[a.cursor];
    if (it.type === 'mcq') {
      const p = Math.round(Number(body.choice));
      if (!(p >= 0 && p < it.order.length)) throw fail('BAD_CHOICE', 'Choose one of the answers.');
      it.pick = it.order[p];
    } else {
      it.answer = text(body.text, WRITTEN_MAX);
    }
    it.savedAt = iso(nowMs);
  });
}
/* next | prev | a question number (only when going back is allowed). */
function move(db, intern, body, nowMs = Date.now()) {
  return act(db, intern, body.attemptId, nowMs, (a) => {
    const to = body.to === 'next' ? a.cursor + 1 : body.to === 'prev' ? a.cursor - 1 : Math.round(Number(body.to));
    if (!(to >= 0 && to < a.items.length)) throw fail('BAD_MOVE', 'There is no such question.');
    if (to < a.cursor && !a.backtrack) throw fail('NO_BACK', 'This examination does not go back to an earlier question.', 409);
    if (to > a.cursor + 1 && !a.backtrack) throw fail('NO_SKIP', 'Questions come one after another.', 409);
    if (to === a.cursor) return;
    closeItem(a, nowMs);
    a.cursor = to;
    a.items[to].shownAt = iso(nowMs);
  });
}
function submit(db, intern, body, nowMs = Date.now()) {
  return act(db, intern, body.attemptId, nowMs, () => 'finish');
}
/* The tab was left: counted, never judged. */
function signal(db, intern, body, nowMs = Date.now()) {
  return act(db, intern, body.attemptId, nowMs, (a) => {
    a.signals = a.signals || { hidden: 0 };
    a.signals.hidden = Math.min(200, (Number(a.signals.hidden) || 0) + 1);
    a.signals.lastAt = iso(nowMs);
  });
}
async function current(db, intern, nowMs = Date.now()) {
  const cfg = await config(db);
  const a = await settle(db, intern.internId, nowMs, cfg);
  if (!a || a.state !== 'open') return null;
  if (!a.items[a.cursor].shownAt) {
    a.items[a.cursor].shownAt = iso(nowMs);
    await db.collection(ATTEMPTS).doc(a.attemptId).set({ items: a.items }, { merge: true });
  }
  return questionView(a, nowMs);
}

/* Finishes every attempt whose time ran out while its page was closed. */
async function sweep(db, nowMs = Date.now()) {
  const cfg = await config(db);
  const snap = await db.collection(ATTEMPTS).where('state', '==', 'open').get();
  let n = 0;
  for (const d of snap.docs || []) {
    const a = d.data() || {};
    if (nowMs < Date.parse(a.deadlineAt)) continue;
    await settle(db, a.internId, nowMs, cfg);
    n += 1;
  }
  return n;
}

/* ---- what PFA does ------------------------------------------------------- */

function adminAttempt(a, full) {
  const r = a.result || {};
  const out = {
    attemptId: a.attemptId, internId: a.internId, name: a.name || '', n: a.n, state: a.state, startedAt: a.startedAt, submittedAt: a.submittedAt || '', deadlineAt: a.deadlineAt,
    seconds: a.seconds || 0, minutes: a.minutes, extra: a.extra || 0, auto: Boolean(a.auto), flags: a.flags || {}, away: Number((a.signals || {}).hidden) || 0,
    result: r.state || '', percent: r.percent || 0, got: r.got || 0, outOf: r.outOf || TOTAL * MARKS, pending: r.pending || 0, passPercent: r.passPercent || a.passPercent,
    byCategory: Object.entries(r.byCategory || {}).map(([k, v]) => ({ key: k, category: CATEGORIES[k], got: v.got, outOf: v.outOf, pending: v.pending })),
    toGrade: (a.items || []).filter((it) => it.type === 'written' && String(it.answer || '').trim() && !it.grade).length, followUp: a.followUp || null
  };
  if (full) {
    out.items = (a.items || []).map((it, i) => ({
      index: i, qid: it.qid, version: it.version, category: CATEGORIES[it.slot], topic: it.topic, type: it.type, text: it.text, seconds: Math.round((Number(it.ms) || 0) / 1000),
      yours: it.type === 'mcq' ? (it.pick >= 0 ? it.choices[it.pick] : '') : it.answer || '', right: it.type === 'mcq' ? it.choices[it.correct] : '', correct: it.type === 'mcq' ? it.pick === it.correct : null,
      marks: it.type === 'mcq' ? (it.pick === it.correct ? MARKS : 0) : (it.grade ? it.grade.marks : null), grade: it.grade || null, grades: it.grades || [],
      why: it.why, rubric: it.rubric || [], model: it.model || '', ref: it.ref || ''
    }));
  }
  return out;
}

/* Marks one written answer against its rubric. A mark can be changed; the
   earlier one is kept beside it. */
async function grade(db, id, input, who, nowMs = Date.now()) {
  const cfg = await config(db);
  const index = Math.round(Number(input && input.index));
  const marks = Math.round(Number(input && input.marks));
  const note = text(input && input.note, 600);
  const ref = db.collection(ATTEMPTS).doc(String(id || ''));
  const at = iso(nowMs); const by = byOf(who);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw fail('NOT_FOUND', 'That attempt is not on record.', 404);
    const a = snap.data() || {};
    if (a.state !== 'done') throw fail('STILL_OPEN', 'That attempt is still being written.', 409);
    const it = (a.items || [])[index];
    if (!it || it.type !== 'written') throw fail('NOT_WRITTEN', 'That is not a written answer.');
    if (!(marks >= 0 && marks <= MARKS)) throw fail('BAD_MARKS', `Give a mark from 0 to ${MARKS}.`);
    const was = it.grade || null;
    it.grades = (it.grades || []).concat(was ? [was] : []).slice(-10);
    it.grade = { marks, note, by, at };
    const before = (a.result || {}).state || '';
    a.result = resultOf(a, cfg);
    tx.set(ref, a);
    return { attempt: adminAttempt(a, true), was: was ? was.marks : null, marks, before, after: a.result.state, internId: a.internId, name: a.name || '' };
  });
}

/* A person's follow-up with the intern, noted: what was asked and how it went. */
async function followUp(db, id, input, who, nowMs = Date.now()) {
  const note = text(input && input.note, 800);
  if (note.length < 5) throw fail('NO_NOTE', 'Write what was asked and how the intern answered.');
  const outcome = ['understood', 'partly', 'not-shown', 'not-done'].includes(input.outcome) ? input.outcome : 'not-done';
  const ref = db.collection(ATTEMPTS).doc(String(id || ''));
  const snap = await ref.get();
  if (!snap.exists) throw fail('NOT_FOUND', 'That attempt is not on record.', 404);
  const f = { note, outcome, by: byOf(who), at: iso(nowMs) };
  await ref.set({ followUp: f }, { merge: true });
  return Object.assign({ internId: (snap.data() || {}).internId }, f);
}

async function adminOverview(db, nowMs = Date.now()) {
  const cfg = await config(db);
  await sweep(db, nowMs);
  const questions = await allQuestions(db);
  const snap = await db.collection(ATTEMPTS).get();
  const attempts = (snap.docs || []).map((d) => d.data() || {}).sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
  const done = attempts.filter((a) => a.state === 'done');
  /* where interns as a whole are weakest: by category and by topic */
  const topics = new Map();
  for (const a of done) for (const it of a.items || []) {
    if (it.type !== 'mcq') continue;
    const k = `${CATEGORIES[it.slot]}: ${it.topic}`;
    const t = topics.get(k) || { topic: k, seen: 0, right: 0 };
    t.seen += 1; if (it.pick === it.correct) t.right += 1;
    topics.set(k, t);
  }
  const weak = Array.from(topics.values()).filter((t) => t.seen >= 3).map((t) => Object.assign(t, { rate: Math.round((t.right / t.seen) * 100) })).sort((a, b) => a.rate - b.rate).slice(0, 8);
  const counts = {};
  for (const q of questions) { const k = `${q.category}:${q.status}`; counts[k] = (counts[k] || 0) + 1; }
  return {
    config: cfg, readiness: readiness(questions, cfg), counts, bank: questions.length,
    attempts: attempts.map((a) => adminAttempt(a, false)), weak,
    toGrade: done.reduce((n, a) => n + (a.items || []).filter((it) => it.type === 'written' && String(it.answer || '').trim() && !it.grade).length, 0),
    released: released(cfg, nowMs)
  };
}
async function adminQuestions(db) {
  return (await allQuestions(db)).map(adminView).sort((a, b) => String(a.category).localeCompare(String(b.category)) || String(a.topic).localeCompare(String(b.topic)) || String(a.qid).localeCompare(String(b.qid)));
}
async function adminAttemptOf(db, id) {
  const snap = await db.collection(ATTEMPTS).doc(String(id || '')).get();
  return snap.exists ? adminAttempt(snap.data() || {}, true) : null;
}

/* Saves the examination's settings. It cannot be opened until every slot
   of a paper has enough published questions. */
async function saveConfig(db, body, who, nowMs = Date.now()) {
  const checked = checkConfig(body);
  if (!checked.ok) return checked;
  if (checked.values.open) {
    const r = readiness(await allQuestions(db), checked.values);
    if (!r.ready) {
      const s = r.slots.find((x) => !x.ok);
      return { ok: false, field: 'open', message: `The examination cannot open yet: ${s.label} has ${s.have} published ${s.have === 1 ? 'question' : 'questions'} and needs ${s.need}. Review and publish more first.` };
    }
  }
  const before = await config(db);
  await db.collection(T.SETTINGS[0]).doc(T.SETTINGS[1]).set({ exam: checked.values, examSetBy: byOf(who), examSetAt: iso(nowMs) }, { merge: true });
  return { ok: true, before, after: checked.values };
}

module.exports = {
  QUESTIONS, ATTEMPTS, STATE, PLAN, TOTAL, MARKS, CATEGORIES, Q_STATUS, DEFAULTS, READY_TIMES, WRITTEN_MIN, WRITTEN_MAX,
  config, configOf, checkConfig, saveConfig, checkQuestion, readiness, seed, saveQuestion, setStatus, allQuestions, compose, released,
  summary, start, current, save, move, submit, signal, sweep, scoreOf, resultOf,
  grade, followUp, adminOverview, adminQuestions, adminAttemptOf, adminView
};
