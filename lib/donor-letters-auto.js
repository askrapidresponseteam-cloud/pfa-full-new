'use strict';

/* Letters of thanks, sent by themselves (owner, 1 Dec 2026, of the Letter
   studio's Donors list: "have option to send this automatically through
   admin site. like weekly for all donors or monthly or chose specific date
   and time").

   One setting for the site, siteSettings/donorLetters, made in the panel
   (Letter studio, Donors, Send automatically):

     off       nothing is sent by itself
     weekly    every week, on a day of the week, at a time
     monthly   every month, on a day of the month (1 to 28), at a time
     once      one time, on a date, at a time; then it turns itself off

   All times are India's. With it is kept the letter to send: the Letter
   studio's certificate of appreciation exactly as it stood when the setting
   was saved (its words, signature, seal and their places), with [Name] and
   [Amount] where each donor's go. Changing the form later changes nothing
   that is sent until the setting is saved again.

   When a time comes (the server looks every ten minutes, functions/index.js)
   every donor under To thank who has an email is sent their letter: issued
   with its own reference, dated the day their donation came in, and emailed
   with the PDF. It is done by the Letter studio's own route, called here as
   "Automatic sending", so each letter is issued, kept, emailed, listed under
   Letters issued, put on the trail of who it was sent to and written in the
   audit log exactly as one sent by hand, and nobody is thanked twice: a
   donor already thanked is not under To thank. A donor with no email is
   left for a person to thank by hand, and counted. One whose letter cannot
   be made is tried once in a run, named with the reason, and left.

   A run that does not finish in its time carries on at the next look, from
   where it stopped. Turning the setting on never sends for a time already
   past: the first run is the next time that comes. */

const L = require('./letters');

const COLLECTION = 'siteSettings';
const DOC = 'donorLetters';
const MODES = ['off', 'weekly', 'monthly', 'once'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const IST = 330 * 60000;
const PER_RUN = 30;
const BUDGET_MS = 150 * 1000;
const TEXTS = ['subject', 'salutation', 'body', 'closing'];
const ACTOR = 'Automatic sending';

const pad = (n) => String(n).padStart(2, '0');
/* India's wall clock for a moment, as the parts of a UTC date */
const wall = (ms) => new Date(ms + IST);
/* the moment India's wall clock reads y-m-d h:m */
const moment = (y, m, d, h, min) => Date.UTC(y, m, d, h, min) - IST;

function timeOf(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return { h: Number(m[1]), m: Number(m[2]), text: `${pad(Number(m[1]))}:${m[2]}` };
}

/* The latest time the setting names that is not after `nowMs`, or 0. */
function slotOf(s, nowMs) {
  const t = timeOf(s && s.time);
  if (!s || !t) return 0;
  const now = wall(nowMs);
  const y = now.getUTCFullYear(); const mo = now.getUTCMonth(); const d = now.getUTCDate();
  if (s.mode === 'weekly') {
    for (let back = 0; back <= 7; back += 1) {
      const at = moment(y, mo, d - back, t.h, t.m);
      if (at <= nowMs && wall(at).getUTCDay() === Number(s.weekday)) return at;
    }
    return 0;
  }
  if (s.mode === 'monthly') {
    const day = Number(s.day);
    const here = moment(y, mo, day, t.h, t.m);
    return here <= nowMs ? here : moment(y, mo - 1, day, t.h, t.m);
  }
  if (s.mode === 'once') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s.date || ''));
    if (!m) return 0;
    const at = moment(Number(m[1]), Number(m[2]) - 1, Number(m[3]), t.h, t.m);
    return at <= nowMs ? at : 0;
  }
  return 0;
}

/* The next time the setting names after `nowMs`, or 0 when there is none. */
function nextOf(s, nowMs) {
  const t = timeOf(s && s.time);
  if (!s || !t) return 0;
  const now = wall(nowMs);
  const y = now.getUTCFullYear(); const mo = now.getUTCMonth(); const d = now.getUTCDate();
  if (s.mode === 'weekly') {
    for (let on = 0; on <= 7; on += 1) {
      const at = moment(y, mo, d + on, t.h, t.m);
      if (at > nowMs && wall(at).getUTCDay() === Number(s.weekday)) return at;
    }
    return 0;
  }
  if (s.mode === 'monthly') {
    const here = moment(y, mo, Number(s.day), t.h, t.m);
    return here > nowMs ? here : moment(y, mo + 1, Number(s.day), t.h, t.m);
  }
  if (s.mode === 'once') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s.date || ''));
    if (!m) return 0;
    const at = moment(Number(m[1]), Number(m[2]) - 1, Number(m[3]), t.h, t.m);
    return at > nowMs && !s.ranOnce ? at : 0;
  }
  return 0;
}

/* "every Monday at 10:00", in words */
function wordsOf(s) {
  const t = timeOf(s && s.time);
  if (!s || !t || s.mode === 'off' || !MODES.includes(s.mode)) return 'Off';
  const h12 = t.h % 12 === 0 ? 12 : t.h % 12;
  const clock = `${h12}:${pad(t.m)} ${t.h < 12 ? 'am' : 'pm'}`;
  if (s.mode === 'weekly') return `Every ${DAYS[Number(s.weekday)]} at ${clock}`;
  if (s.mode === 'monthly') return `Every month on day ${Number(s.day)} at ${clock}`;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s.date || ''));
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return m ? `Once, on ${Number(m[3])} ${months[Number(m[2]) - 1]} ${m[1]} at ${clock}` : 'Off';
}

/* What the panel is shown. */
function view(data, nowMs) {
  const s = data && typeof data === 'object' ? data : {};
  const mode = MODES.includes(s.mode) ? s.mode : 'off';
  const next = mode === 'off' ? 0 : nextOf(s, nowMs);
  return {
    mode,
    weekday: Number.isInteger(s.weekday) ? s.weekday : 1,
    day: Number.isInteger(s.day) ? s.day : 1,
    date: s.date || '',
    time: (timeOf(s.time) || { text: '10:00' }).text,
    words: wordsOf(Object.assign({}, s, { mode })),
    next: next ? new Date(next).toISOString() : '',
    setBy: s.setBy || '',
    setAt: s.setAt || '',
    /* the letter that will be sent, to say plainly which one it is */
    subject: (s.letter && s.letter.subject) || '',
    last: s.last || null,
    /* a run still going, to carry on at the next look */
    going: Boolean(s.run && s.run.slot)
  };
}

/* What the panel sent, checked: { ok, values } or { ok: false, field, message }. */
function check(body, nowMs) {
  const b = body && typeof body === 'object' ? body : {};
  const mode = MODES.includes(b.mode) ? b.mode : '';
  if (!mode) return { ok: false, field: 'mode', message: 'Choose when to send: every week, every month, once, or off.' };
  if (mode === 'off') return { ok: true, values: { mode: 'off' } };
  const t = timeOf(b.time);
  if (!t) return { ok: false, field: 'time', message: 'Choose the time of day.' };
  const v = { mode, time: t.text };
  if (mode === 'weekly') {
    const weekday = Number(b.weekday);
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) return { ok: false, field: 'weekday', message: 'Choose the day of the week.' };
    v.weekday = weekday;
  }
  if (mode === 'monthly') {
    const day = Number(b.day);
    if (!Number.isInteger(day) || day < 1 || day > 28) return { ok: false, field: 'day', message: 'Choose a day of the month from 1 to 28, so every month has it.' };
    v.day = day;
  }
  if (mode === 'once') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(b.date || ''));
    const at = m ? moment(Number(m[1]), Number(m[2]) - 1, Number(m[3]), t.h, t.m) : NaN;
    if (!m || !Number.isFinite(at) || wall(at).getUTCDate() !== Number(m[3])) return { ok: false, field: 'date', message: 'Choose the date.' };
    if (at <= nowMs) return { ok: false, field: 'date', message: 'That date and time has passed. Choose one still to come.' };
    v.date = m[0];
  }
  /* the letter, as the studio has it, with [Name] and [Amount] in it */
  const letter = L.check(Object.assign({}, b.letter, { kind: 'appreciation', recipient: '', person: null, email: '', amount: '', donation: '', gifts: undefined, date: '' }), nowMs, false);
  if (!letter.ok) return { ok: false, field: letter.field, message: letter.message };
  const lv = letter.values;
  const words = TEXTS.map((k) => lv[k] || '').join('\n');
  if (!words.includes('[Name]')) return { ok: false, field: 'body', message: 'The letter has to say [Name] where each donor’s name goes. Put it back in the letter, then save again.' };
  if (!lv.subject) return { ok: false, field: 'subject', message: 'Write the subject of the letter first.' };
  const other = L.blankIn(words.split('[Name]').join('').split('[Amount]').join(''));
  if (other) return { ok: false, field: 'body', message: `Fill in ${other} in the letter first: only [Name] and [Amount] are filled in for each donor.` };
  v.letter = { kind: 'appreciation', subject: lv.subject, salutation: lv.salutation, body: lv.body, closing: lv.closing, signed: lv.signed, sealed: lv.sealed, signName: lv.signName, layout: lv.layout };
  return { ok: true, values: v };
}

async function read(db) {
  const snap = await db.collection(COLLECTION).doc(DOC).get();
  return snap.exists ? snap.data() || {} : {};
}

/* Saves the setting. The time already past is marked done, so nothing is
   sent for it: the first run is the next time that comes. */
async function save(db, who, body, nowMs) {
  const checked = check(body, nowMs);
  if (!checked.ok) return checked;
  const before = await read(db);
  const v = checked.values;
  const by = (who && (who.email || who.name)) || '';
  const doc = v.mode === 'off'
    ? Object.assign({}, before, { mode: 'off', run: null, setBy: by, setAt: new Date(nowMs).toISOString() })
    : Object.assign({ last: before.last || null }, v, { doneSlot: slotOf(v, nowMs), ranOnce: false, run: null, setBy: by, setAt: new Date(nowMs).toISOString() });
  await db.collection(COLLECTION).doc(DOC).set(doc);
  return { ok: true, before: view(before, nowMs), after: view(doc, nowMs) };
}

/* The kept letter, made out to one donor. */
function letterFor(template, d) {
  const t = template || {};
  const fill = (text) => String(text || '').split('[Name]').join(d.name).split('[Amount]').join(d.amount || '');
  const priced = TEXTS.some((k) => String(t[k] || '').includes('[Amount]'));
  return {
    kind: 'appreciation', date: d.date || '',
    /* the letter names them in its words, so their address goes on alone */
    recipient: d.addressBlock || '',
    subject: fill(t.subject), salutation: fill(t.salutation), body: fill(t.body), closing: fill(t.closing),
    signed: t.signed !== false, sealed: t.sealed !== false, signName: t.signName, layout: t.layout,
    person: { id: '', name: d.name, email: d.email, mobile: d.mobile || '' }, name: d.name, email: d.email,
    amount: priced ? d.amount : '', donation: (d.thanks || [])[0] || '', gifts: d.thanks || []
  };
}

/* One call of the Letter studio's own route, as Automatic sending. */
function ask(handler, body) {
  return new Promise((resolve, reject) => {
    const out = { status: 200, json: null };
    const response = {
      get statusCode() { return out.status; }, set statusCode(v) { out.status = v; },
      setHeader() {}, end(raw) { try { out.json = JSON.parse(String(raw || '{}')); } catch (_) { out.json = {}; } resolve(out); }
    };
    Promise.resolve(handler({ method: 'POST', url: '/api/admin/letters', query: {}, body, headers: {} }, response)).catch(reject);
  });
}

/* Sends what is due, if a time has come. `deps`: { route, now, perRun, budgetMs }
   and whatever the route itself takes (its mail, its file store), for the tests.
   Resolves to { due: false } or what the run did. */
async function runIfDue(db, deps) {
  const d = deps || {};
  const nowMs = d.now ? d.now() : Date.now();
  const started = Date.now();
  const s = await read(db);
  if (!MODES.includes(s.mode) || s.mode === 'off' || !s.letter) return { due: false };
  const slot = (s.run && s.run.slot) || slotOf(s, nowMs);
  if (!slot || slot <= (Number(s.doneSlot) || 0)) return { due: false };
  const ROUTE = d.route || require('./routes/admin/letters');
  const who = { uid: 'automatic-sending', email: '', name: `${ACTOR}${s.setBy ? ` (set by ${s.setBy})` : ''}`, role: 'super' };
  const handler = ROUTE.createHandler(Object.assign({}, d.routeDeps || {}, { getDb: () => db, requireAdmin: async () => who, now: () => nowMs }));
  const run = Object.assign({ slot, startedAt: new Date(nowMs).toISOString(), tried: [], sent: 0, queued: 0, failed: [] }, s.run && s.run.slot === slot ? s.run : {});
  const { donors } = await ROUTE.donorsOf(db, nowMs);
  const due = donors.filter((x) => x.status === 'due');
  const noEmail = due.filter((x) => !x.email).length;
  const todo = due.filter((x) => x.email && !run.tried.includes(x.key));
  let done = 0;
  for (const donor of todo) {
    if (done >= (d.perRun || PER_RUN) || Date.now() - started > (d.budgetMs || BUDGET_MS)) break;
    done += 1;
    run.tried.push(donor.key);
    try {
      const issued = await ask(handler, { action: 'issue', letter: letterFor(s.letter, donor) });
      if (issued.status !== 200) { run.failed.push({ name: donor.name, why: `Not issued: ${(issued.json && issued.json.message) || 'the letter could not be made'}` }); continue; }
      const number = issued.json.letter.number;
      const mailed = await ask(handler, { action: 'email', number, email: donor.email });
      if (mailed.status !== 200) { run.failed.push({ name: donor.name, why: `Issued ${number}, not emailed: ${(mailed.json && mailed.json.message) || 'it could not be sent'}` }); continue; }
      if (mailed.json.state === 'sent') run.sent += 1; else run.queued += 1;
    } catch (error) {
      run.failed.push({ name: donor.name, why: `Not finished: ${String((error && error.message) || error).slice(0, 160)}` });
    }
  }
  const left = todo.length - done;
  const ref = db.collection(COLLECTION).doc(DOC);
  if (left > 0) {
    await ref.set({ run: Object.assign({}, run, { failed: run.failed.slice(-50) }) }, { merge: true });
    return { due: true, finished: false, slot, sent: run.sent, queued: run.queued, failed: run.failed.length, left };
  }
  const last = { at: new Date(nowMs).toISOString(), for: new Date(slot).toISOString(), sent: run.sent, queued: run.queued, failed: run.failed.slice(-50), noEmail };
  await ref.set(Object.assign({ doneSlot: slot, run: null, last }, s.mode === 'once' ? { mode: 'off', ranOnce: true } : {}), { merge: true });
  return { due: true, finished: true, slot, sent: run.sent, queued: run.queued, failed: run.failed.length, noEmail };
}

module.exports = { COLLECTION, DOC, MODES, DAYS, ACTOR, PER_RUN, slotOf, nextOf, wordsOf, view, check, read, save, letterFor, runIfDue };
