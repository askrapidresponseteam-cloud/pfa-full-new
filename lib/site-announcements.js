'use strict';
/* Announcements: the one-line strip under the header on the home page
   (owner, 12 Dec 2026: "give admin the control to release new announcements
   like these, cms and keep track on how many clicked this on website.
   option to show and hide anytime", after the Pet Fed Delhi one).

   Written in the panel (Announcements, lib/routes/admin/announcements.js),
   read by the home page from /api/announcement (lib/routes/announcement.js)
   and drawn by assets/announce.js.

   An announcement is:
     title     the name in capitals on the strip ("Pet Fed Delhi")
     line      one short sentence beside it
     tag       an optional small label before it ("On now")
     details   up to three rows (a label and a line or two), shown only when
               someone opens the strip
     buttons   up to two: words and where they go (a page of this site, a
               web address, a phone number or an email)
     note      an optional line of small print under the details
     startsAt  when it starts showing, and
     endsAt    when it stops: past this time no visitor sees it, whatever
               anyone's browser has kept (the page checks the time too)
     hidden    shown or hidden from the panel at any moment

   Two looks (owner, 12 Dec 2026, sending the Pet Fed Delhi banner: "this
   is the one"):
     style 'strip'   the quiet line above, in the site's stone colour
     style 'banner'  a full-width banner in its own colours: a picture,
                     big words with a part in the accent colour, a short
                     line under them, and beside them the small label, the
                     name and one or two lines, with a button that opens the
                     details. Its fields:
       picture       a picture uploaded in the panel, or one kept with the
                     site under img/announcements/
       big, bigHi    the big words, and the words after them in the accent
       under         the short line under the big words
       openLabel     the words on the button that opens the details
       theme         { bg, accent, button } colours
   lastLine replaces the line on the day it ends, in India ("Last day! 13
   December").

   One at a time: of those showing now, the one that started last.

   How many people saw it, opened it and pressed each button is counted on
   the announcement itself (stats): each event once per browser for the
   "people" figure, every press for the button totals. min is the minus that
   folds it to a slim bar, show the plus that opens it again. Numbers only: who
   pressed what is never kept.

   Nothing is deleted: Take off keeps the record, marked removed, like every
   other record in this project. Long dashes become plain hyphens on the way
   in (the site never shows one), and her name is always written in full. */

const crypto = require('crypto');
const { herName } = require('./her-name');

const COLLECTION = 'siteAnnouncements';
const MAX_TITLE = 40;
const MAX_LINE = 120;
const MAX_TAG = 40;
const MAX_LABEL = 24;
const MAX_TEXT = 160;
const MAX_NOTE = 300;
const MAX_BUTTON = 24;
const MAX_ROWS = 3;
/* close was the cross before 12 Dec 2026; min folds it to its slim bar and
   show opens it again */
const EVENTS = ['seen', 'open', 'b1', 'b2', 'min', 'show', 'close'];
const STYLES = ['strip', 'banner'];
const THEME = { bg: '#0727aa', accent: '#ffe540', button: '#063ae7' };
const HEX = /^#[0-9a-f]{6}$/i;
const IST_MS = 5.5 * 3600e3;

const DASHES = /[\u2012\u2013\u2014\u2015\u2212\u2E3A\u2E3B\uFE58\uFE63\uFF0D]/g;
function clean(v, max) {
  return herName(String(v == null ? '' : v)
    .replace(/\r\n?/g, '\n')
    .replace(DASHES, '-')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim()).slice(0, max);
}
function oneLine(v, max) { return clean(String(v == null ? '' : v).replace(/\s+/g, ' '), max); }

/* "2026-12-13T21:00" typed in the panel is a time in India. A full ISO time
   with its own zone is taken as it is. Answers an ISO string, or '' for none,
   or null when it cannot be read. */
function readTime(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  let t;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(s)) t = Date.parse(s + (s.length === 16 ? ':00' : '') + '+05:30');
  else if (/^\d{4}-\d{2}-\d{2}$/.test(s)) t = Date.parse(s + 'T00:00:00+05:30');
  else t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/* The panel's box shows the time in India again. */
function istInput(iso) {
  const t = Date.parse(String(iso || ''));
  return Number.isFinite(t) ? new Date(t + IST_MS).toISOString().slice(0, 16) : '';
}

/* Where a button goes: a page of this site, a web address, a phone number
   or an email address. */
function readHref(raw) {
  const s = String(raw || '').trim().replace(/\s+/g, '');
  if (!s) return { ok: false, message: 'Say where the button goes.' };
  if (/^tel:\+?[0-9]{6,15}$/.test(s)) return { ok: true, href: s, external: false };
  if (/^\+?[0-9][0-9 -]{5,18}$/.test(raw.trim())) return { ok: true, href: 'tel:' + raw.trim().replace(/[ -]/g, ''), external: false };
  if (/^mailto:[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(s)) return { ok: true, href: s, external: false };
  const own = /^https?:\/\/(www\.)?peopleforanimalsindia\.org\/?/i;
  const local = s.replace(own, '').replace(/^\/+/, '');
  if (local !== s || /^[a-z0-9-]+\.html([#?].*)?$/i.test(local)) {
    return /^([a-z0-9-]+\.html)?(#[\w-]+)?$/i.test(local) ? { ok: true, href: local || 'index.html', external: false } : { ok: false, message: 'That page address is not right.' };
  }
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : 'https://' + s);
    if (u.protocol !== 'https:') return { ok: false, message: 'A web address must start with https://.' };
    return { ok: true, href: u.href.slice(0, 500), external: true };
  } catch (_) { return { ok: false, message: 'That link is not a web address.' }; }
}

/* A picture: one uploaded in the panel (lib/update-media.js keeps it in the
   project's bucket) or one kept with the site. */
const OWN_PICTURE = /^img\/announcements\/[a-z0-9-]+\.(webp|jpg|jpeg|png)$/;
function readPicture(raw) {
  const s = String(raw || '').trim().replace(/^\/+/, '');
  if (!s) return '';
  if (OWN_PICTURE.test(s)) return s;
  if (require('./site-updates').isOurFile(s)) return s;
  return null;
}
/* the second line of the line, kept: a banner shows two */
function twoLines(v, max) { return clean(v, max).split('\n').slice(0, 2).join('\n'); }

function check(body) {
  const b = body || {};
  const title = oneLine(b.title, MAX_TITLE);
  if (title.length < 3) return { ok: false, field: 'title', message: 'Give the announcement a name, like "Pet Fed Delhi".' };
  const style = STYLES.includes(b.style) ? b.style : 'strip';
  const line = style === 'banner' ? twoLines(b.line, MAX_LINE) : oneLine(b.line, MAX_LINE);
  if (line.length < 6) return { ok: false, field: 'line', message: 'Write the one line people see on the strip.' };
  const tag = oneLine(b.tag, MAX_TAG);
  const details = (Array.isArray(b.details) ? b.details : []).slice(0, MAX_ROWS)
    .map((r) => ({ k: oneLine(r && r.k, MAX_LABEL), v: clean(r && r.v, MAX_TEXT) }))
    .filter((r) => r.k || r.v);
  for (const r of details) {
    if (!r.k) return { ok: false, field: 'details', message: 'Give each detail a label, like "When".' };
    if (!r.v) return { ok: false, field: 'details', message: `Write what goes under "${r.k}".` };
  }
  const buttons = [];
  for (const raw of (Array.isArray(b.buttons) ? b.buttons : []).slice(0, 2)) {
    const label = oneLine(raw && raw.label, MAX_BUTTON);
    const to = String((raw && raw.href) || '').trim();
    if (!label && !to) continue;
    if (!label) return { ok: false, field: 'buttons', message: 'Give each button its words, like "Get tickets".' };
    const h = readHref(to);
    if (!h.ok) return Object.assign({ field: 'buttons' }, h, { message: `${label}: ${h.message}` });
    buttons.push({ label, href: h.href, external: h.external });
  }
  const note = clean(b.note, MAX_NOTE).replace(/\n/g, ' ');
  const startsAt = readTime(b.startsAt);
  const endsAt = readTime(b.endsAt);
  if (startsAt === null) return { ok: false, field: 'startsAt', message: 'The start time could not be read.' };
  if (endsAt === null) return { ok: false, field: 'endsAt', message: 'The end time could not be read.' };
  if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) return { ok: false, field: 'endsAt', message: 'The end must come after the start.' };
  const lastLine = style === 'banner' ? twoLines(b.lastLine, MAX_LINE) : oneLine(b.lastLine, MAX_LINE);
  const out = { ok: true, style, title, line, lastLine, tag, details, buttons, note, startsAt, endsAt, hidden: !!b.hidden };
  if (style === 'banner') {
    const picture = readPicture(b.picture);
    if (picture === null) return { ok: false, field: 'picture', message: 'Upload the picture again.' };
    if (!picture) return { ok: false, field: 'picture', message: 'A banner needs a picture: upload one.' };
    const big = oneLine(b.big, 40);
    if (big.length < 2) return { ok: false, field: 'big', message: 'Write the big words, like "Bring your".' };
    const t = b.theme || {};
    Object.assign(out, {
      picture, big, bigHi: oneLine(b.bigHi, 30), under: oneLine(b.under, 60), openLabel: oneLine(b.openLabel, 24) || 'Details',
      theme: { bg: HEX.test(t.bg || '') ? t.bg.toLowerCase() : THEME.bg, accent: HEX.test(t.accent || '') ? t.accent.toLowerCase() : THEME.accent, button: HEX.test(t.button || '') ? t.button.toLowerCase() : THEME.button }
    });
  }
  return out;
}

function newId(nowMs) {
  return new Date(nowMs).toISOString().slice(0, 10).replace(/-/g, '') + '-' + crypto.randomBytes(3).toString('hex');
}
const ID = /^(\d{8}-[a-f0-9]{6}|[a-z0-9-]{4,40})$/;

/* The first one, written by hand for Pet Fed Delhi 2026 (12 Dec 2026), so
   it is on the site the moment this goes live and the panel can hide it,
   change it or see its numbers like any other. Written once: if it is
   already there, in any state, it is left alone. */
const SEED = [{
  id: 'petfed-delhi-2026',
  style: 'banner',
  picture: 'img/announcements/pet-fed-delhi-2026-1600.webp',
  big: 'Bring your',
  bigHi: 'human.',
  under: 'Pets go free.',
  tag: 'Meet People for Animals at',
  title: 'Pet Fed Delhi',
  line: '12 & 13 December 2026\nNSIC, Okhla \u00B7 11 AM to 9 PM',
  lastLine: 'Last day! 13 December\nNSIC, Okhla \u00B7 11 AM to 9 PM',
  openLabel: 'Tickets & info',
  theme: { bg: '#0727aa', accent: '#ffe540', button: '#063ae7' },
  details: [
    { k: 'When', v: 'Sat 12 and Sun 13 Dec 2026\n11 AM to 9 PM, both days' },
    { k: 'Where', v: 'NSIC Exhibition Ground, Okhla, New Delhi\nNSIC is the National Small Industries Corporation.' },
    { k: 'Tickets', v: '₹599 one day pass online, ₹799 at the gate\n₹2499 buddy pass for 5 people, both days' }
  ],
  buttons: [
    { label: 'Get tickets', href: 'https://petfed.org/products/pet-fed-delhi-2026', external: true },
    { label: 'Directions', href: 'https://www.google.com/maps/search/?api=1&query=NSIC+Exhibition+Ground+Okhla+New+Delhi', external: true }
  ],
  note: 'Pet Fed runs the festival and sells the tickets; for questions call them on 95604 75676. Going with your pet? Carry water and give them quiet breaks from the crowd.',
  startsAt: '2026-12-10T18:30:00.000Z',
  endsAt: '2026-12-13T15:30:00.000Z'
}];
let seeded = false;
async function ensureSeed(db, nowMs) {
  if (seeded) return;
  for (const s of SEED) {
    if (nowMs >= Date.parse(s.endsAt)) continue;
    const ref = db.collection(COLLECTION).doc(s.id);
    const d = await ref.get();
    if (d.exists) continue;
    const at = new Date(nowMs).toISOString();
    const doc = Object.assign({}, s, { hidden: false, status: 'live', createdAt: at, createdBy: 'site', updatedAt: at, updatedBy: 'site', stats: {} });
    delete doc.id;
    await ref.set(doc);
  }
  seeded = true;
}

async function all(db, nowMs) {
  await ensureSeed(db, nowMs || Date.now());
  const snap = await db.collection(COLLECTION).get();
  const out = [];
  snap.forEach((d) => { const v = d.data() || {}; if (v.status !== 'removed') out.push(Object.assign({ id: d.id }, v)); });
  return out.sort((a, b) => String(b.startsAt || b.createdAt || '').localeCompare(String(a.startsAt || a.createdAt || '')));
}

/* Where it stands, for the panel's list. */
function stateOf(a, nowMs) {
  const start = Date.parse(a.startsAt || '') || 0;
  const end = Date.parse(a.endsAt || '') || Infinity;
  if (nowMs >= end) return 'ended';
  if (a.hidden) return 'hidden';
  if (nowMs < start) return 'scheduled';
  return 'live';
}

/* What the home page shows now: of those showing, the one that started
   last. */
function current(list, nowMs) {
  const on = list.filter((a) => stateOf(a, nowMs) === 'live');
  on.sort((a, b) => String(b.startsAt || b.createdAt || '').localeCompare(String(a.startsAt || a.createdAt || '')) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  return on[0] || null;
}

/* What a visitor's browser gets: never who wrote it, never the numbers. */
function publicOf(a) {
  if (!a) return null;
  return {
    id: a.id, style: a.style === 'banner' ? 'banner' : 'strip', title: herName(a.title || ''), line: herName(a.line || ''), lastLine: herName(a.lastLine || ''), tag: a.tag || '',
    details: (a.details || []).map((r) => ({ k: r.k, v: herName(r.v || '') })),
    buttons: (a.buttons || []).map((b) => ({ label: b.label, href: b.href, external: !!b.external })),
    note: herName(a.note || ''), startsAt: a.startsAt || '', endsAt: a.endsAt || '',
    ...(a.style === 'banner' ? { picture: a.picture || '', big: herName(a.big || ''), bigHi: herName(a.bigHi || ''), under: herName(a.under || ''), openLabel: a.openLabel || 'Details', theme: Object.assign({}, THEME, a.theme || {}) } : {})
  };
}

async function publicCurrent(db, nowMs) {
  return publicOf(current(await all(db, nowMs), nowMs));
}

async function save(db, who, body, nowMs) {
  const c = check(body);
  if (!c.ok) return c;
  const id = body && ID.test(String(body.id || '')) ? String(body.id) : '';
  const ref = db.collection(COLLECTION).doc(id || newId(nowMs));
  const before = id ? await ref.get() : null;
  if (id && (!before || !before.exists)) return { ok: false, message: 'That announcement is no longer there.' };
  const old = before ? before.data() || {} : {};
  if (old.status === 'removed') return { ok: false, message: 'That announcement was taken off. Write a new one.' };
  const at = new Date(nowMs).toISOString();
  const doc = {
    style: c.style, title: c.title, line: c.line, lastLine: c.lastLine, tag: c.tag, details: c.details, buttons: c.buttons, note: c.note,
    picture: c.picture || '', big: c.big || '', bigHi: c.bigHi || '', under: c.under || '', openLabel: c.openLabel || '', theme: c.theme || null,
    startsAt: c.startsAt || old.startsAt || at, endsAt: c.endsAt,
    hidden: c.hidden, status: 'live',
    updatedAt: at, updatedBy: who,
    createdAt: old.createdAt || at, createdBy: old.createdBy || who,
    stats: old.stats || {}
  };
  await ref.set(doc);
  return { ok: true, id: ref.id, title: c.title, hidden: c.hidden, state: stateOf(Object.assign({ id: ref.id }, doc), nowMs) };
}

/* Shown or hidden with one press, any time. */
async function setHidden(db, who, id, hidden, nowMs) {
  const ref = db.collection(COLLECTION).doc(String(id || ''));
  const d = await ref.get();
  const v = d.exists ? d.data() || {} : null;
  if (!v || v.status === 'removed') return { ok: false, message: 'That announcement is no longer there.' };
  const at = new Date(nowMs).toISOString();
  await ref.set(hidden ? { hidden: true, hiddenAt: at, hiddenBy: who } : { hidden: false, shownAt: at, shownBy: who }, { merge: true });
  return { ok: true, id: ref.id, title: v.title || '', hidden: !!hidden, state: stateOf(Object.assign({}, v, { hidden: !!hidden }), nowMs) };
}

/* Off the panel's list and the site for good; the record and its numbers
   are kept. */
async function remove(db, who, id, nowMs) {
  const ref = db.collection(COLLECTION).doc(String(id || ''));
  const d = await ref.get();
  if (!d.exists || (d.data() || {}).status === 'removed') return { ok: false, message: 'That announcement is no longer there.' };
  await ref.set({ status: 'removed', hidden: true, removedAt: new Date(nowMs).toISOString(), removedBy: who }, { merge: true });
  return { ok: true, id: ref.id, title: (d.data() || {}).title || '' };
}

/* One count: e is seen, open (the details), b1 or b2 (a button), min
   (folded to its slim bar) or show (opened again);
   first is true the first time this browser does it, which makes the
   "people" figure. Only for an announcement that is there. */
async function count(db, id, e, first, inc) {
  if (!ID.test(String(id || '')) || !EVENTS.includes(e)) return false;
  const ref = db.collection(COLLECTION).doc(String(id));
  const d = await ref.get();
  if (!d.exists || (d.data() || {}).status === 'removed') return false;
  const up = { [`stats.${e}`]: inc(1) };
  if (first) up[`stats.${e}People`] = inc(1);
  await ref.update(up);
  return true;
}

module.exports = {
  COLLECTION, EVENTS, STYLES, THEME, SEED, readPicture, MAX_TITLE, MAX_LINE, MAX_TAG, MAX_ROWS,
  clean, readTime, istInput, readHref, check, all, stateOf, current, publicOf, publicCurrent,
  save, setHidden, remove, count, ensureSeed, _resetSeed() { seeded = false; }
};
