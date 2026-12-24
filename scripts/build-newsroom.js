#!/usr/bin/env node
/* Writes the newsroom's front page into newsroom.html from data/newsroom.json,
   between the two markers in the page.

     node scripts/build-newsroom.js
     node scripts/build-newsroom.js --check     (fails if newsroom.html is out of date)

   Every story is something that happened, dated, with the page that carries
   it: a case, a rescue or welfare outcome reported in the press, a CineKind
   edition. The page follows the owner's Newsroom design (21 Dec 2026): up to
   four featured stories under tabs, the ones marked front 1 to 4 or with
   none marked the four newest; Latest and leading beside them; the figures
   on the record; then every story in the archive, newest first, each with
   Upvote and Share. Case 001's file and the closing band are written by
   hand below the markers, and this never touches them. The output never
   depends on today's date, so --check gives the same answer every day.

   Every link is checked against the page and the anchor it lands on, so a
   record renamed elsewhere on the site fails the build instead of leaving a
   dead link. HANDBOOK.md section 11. */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const PAGE = path.join(ROOT, 'newsroom.html');
const DATA = path.join(ROOT, 'data', 'newsroom.json');
const START = '<!-- newsroom:start. Written by scripts/build-newsroom.js from data/newsroom.json: edit the data, then run the script. -->';
const END = '<!-- newsroom:end -->';

/* What PFA has done for animals, CineKind, and PFA's cases. Policy and law
   are not newsroom material (owner, 5 Oct 2026): they are stated factually
   on achievements.html and laws.html, not turned into news stories, so
   there is no desk for them. A "work" story is a rescue or a welfare
   outcome reported in the press; it links to that report. */
const DESKS = {
  work: { tag: 'For the animals', group: 'work' },
  case: { tag: 'Case', group: 'cases' },
  cinekind: { tag: 'CineKind', group: 'cinekind' }
};
const GROUPS = [
  { id: 'work', title: 'For the animals' },
  { id: 'cinekind', title: 'CineKind' },
  { id: 'cases', title: 'Cases' }
];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const text = (v) => typeof v === 'string' && v.trim().length > 0;
const two = (n) => String(n).padStart(2, '0');
const esc = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function parseDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) ? d : null;
}
const dmy = (d) => `${two(d.getUTCDate())} ${two(d.getUTCMonth() + 1)} ${d.getUTCFullYear()}`;
const long = (d) => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;

function imageHosts(root) {
  const m = /img-src ([^;"]+)/.exec(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  return m ? m[1].split(/\s+/).filter((t) => /^https:\/\//.test(t)).map((t) => new URL(t).host) : [];
}

function walkStrings(value, visit, key = '') {
  if (typeof value === 'string') visit(value, key);
  else if (Array.isArray(value)) value.forEach((v, i) => walkStrings(v, visit, `${key}[${i}]`));
  else if (value && typeof value === 'object') Object.keys(value).forEach((k) => walkStrings(value[k], visit, key ? `${key}.${k}` : k));
}

function validate(data, root = ROOT) {
  if (!data || !Array.isArray(data.stories)) return ['data/newsroom.json: there must be a "stories" list'];
  const problems = [];
  const hosts = imageHosts(root);
  const own = fs.readFileSync(path.join(root, 'newsroom.html'), 'utf8');
  const slugs = new Set();
  const fronts = new Set();
  /* every picture on the page belongs to one story only (owner, 29 Nov
     2026: "cannot have same image for multiple posts whatsoever") */
  const pictures = new Map();

  data.stories.forEach((st, i) => {
    const where = `story ${i + 1}${st && text(st.title) ? ` (${st.title})` : ''}`;
    const say = (what) => problems.push(`${where}: ${what}`);
    if (!st || typeof st !== 'object') { say('is not an entry'); return; }
    if (!/^[a-z0-9][a-z0-9-]{2,59}$/.test(String(st.slug || ''))) say('slug must be 3 to 60 lowercase letters, digits and hyphens');
    else if (slugs.has(st.slug)) say(`slug ${st.slug} is used twice`);
    else slugs.add(st.slug);
    if (!Object.prototype.hasOwnProperty.call(DESKS, st.desk)) say(`desk must be one of ${Object.keys(DESKS).join(', ')}`);
    if (!text(st.title) || st.title.length > 90) say('title must be given, at most 90 characters');
    if (!text(st.dek) || st.dek.length > 260) say('dek must be given, at most 260 characters');
    if (!parseDate(st.date)) say('date must be a real date, written YYYY-MM-DD');
    if (!text(st.place)) say('place is missing');
    ['from', 'status'].forEach((k) => { if (st[k] != null && !text(st[k])) say(`${k}, when given, must say something`); });
    if (st.tag != null && (!text(st.tag) || st.tag.length > 24)) say('tag, when given, must be at most 24 characters');
    if (st.front != null) {
      if (![1, 2, 3, 4].includes(st.front)) say('front must be 1, 2, 3 or 4');
      else if (fronts.has(st.front)) say(`front ${st.front} is used twice`);
      else fronts.add(st.front);
    }
    /* every story carries a photograph (owner, 27 Nov 2026: "if no photo, it
       looks odd. there cannot be any place where a photo is needed and it
       isnt there") */
    const label = text(st.title) ? `"${st.title}"` : `story ${i + 1}`;
    if (st.image && text(st.image.src)) { if (pictures.has(st.image.src.toLowerCase())) say(`image ${st.image.src} is already the picture of ${pictures.get(st.image.src.toLowerCase())}: every story needs a picture of its own`); else pictures.set(st.image.src.toLowerCase(), label); }
    if (st.story && st.story.figure && text(st.story.figure.src)) { const k = st.story.figure.src.toLowerCase(); if (pictures.has(k)) say(`story.figure ${st.story.figure.src} is already the picture of ${pictures.get(k)}: every story needs a picture of its own`); else pictures.set(k, label); }
    if (st.image == null) say('image is missing: every story carries a photograph');
    else {
      const p = st.image;
      if (!p || !text(p.src) || !text(p.alt)) say('image needs a src and an alt');
      else if (/^https:\/\//.test(p.src)) { if (!hosts.includes(new URL(p.src).host)) say(`image: ${new URL(p.src).host} is not in the img-src of the Content-Security-Policy in vercel.json`); }
      else if (/^[a-z0-9][\w./-]*$/i.test(p.src) && !p.src.includes('..')) { if (!fs.existsSync(path.join(root, p.src))) say(`image: ${p.src} is not on disk`); }
      else say('image: src must be a path on this site or an https address');
    }
    /* reported in print, with no page on the web to send anyone to (owner,
       26 Nov 2026, a newspaper clipping: "add this under news"): the paper
       is named under the story instead of a link, and only for PFA work
       or a welfare outcome reported in the press */
    /* the story in full, written for this page (owner, 29 Nov 2026, the
       Kanpur clipping: "add this to the newsroom, with this supporting
       image. write like a proper times article"): set below the desks
       under its own anchor, and the card's headline leads to it */
    if (st.story != null) {
      const t = st.story;
      if (!t || typeof t !== 'object') say('story, when given, must be an entry');
      else {
        if (!text(t.headline) || t.headline.length > 140) say('story.headline must be given, at most 140 characters');
        if (!text(t.byline) || t.byline.length > 120) say('story.byline must be given, at most 120 characters');
        if (!Array.isArray(t.paragraphs) || t.paragraphs.length < 3 || !t.paragraphs.every(text)) say('story.paragraphs must be at least three paragraphs');
        const fig = t.figure;
        if (!fig || !text(fig.src) || !text(fig.alt) || !text(fig.caption)) say('story.figure needs a src, an alt and a caption');
        else if (!/^[a-z0-9][\w./-]*$/i.test(fig.src) || fig.src.includes('..') || !fs.existsSync(path.join(root, fig.src))) say(`story.figure: ${fig.src} is not on disk`);
        if (t.aside != null && (!text(t.aside.title) || !Array.isArray(t.aside.items) || !t.aside.items.length || !t.aside.items.every(text))) say('story.aside needs a title and its items');
        (t.links || []).forEach((l) => {
          const m = /^([a-z0-9][\w-]*\.html)(?:#([\w-]+))?$/i.exec(String((l && l.href) || ''));
          if (!m || !text(l.label)) say('story.links: each needs a page on this site and a label');
          else if (!fs.existsSync(path.join(root, m[1]))) say(`story.links: ${m[1]} is not a page on this site`);
        });
      }
    }
    if (st.print != null) {
      if (!text(st.print) || st.print.length > 60) say('print, when given, must name the paper in at most 60 characters');
      if (st.desk !== 'work') say('only a "work" story may be one reported in print');
      if (st.link != null) say('a story reported in print has no link; give one or the other');
    } else if (st.story && st.link == null) {
      /* its headline leads to the story in full on this page */
    } else if (!st.link || !text(st.link.href) || !text(st.link.label)) say('link needs an href and a label');
    else if (/^https:\/\//.test(st.link.href)) {
      /* a press report: an https address that parses, and only for a story
         reported elsewhere */
      try { new URL(st.link.href); } catch (_) { say(`link ${st.link.href} is not a valid address`); }
      if (st.desk !== 'work') say('only a "work" story may link to a report on another site');
    } else {
      const m = /^([a-z0-9][\w-]*\.html)?(?:#([\w-]+))?$/i.exec(st.link.href);
      if (!m || (!m[1] && !m[2])) say(`link ${st.link.href} must be a page on this site, an anchor on it, or both`);
      else if (m[1] && !fs.existsSync(path.join(root, m[1]))) say(`link ${st.link.href}: ${m[1]} is not a page on this site`);
      else if (m[2] && !(m[1] ? fs.readFileSync(path.join(root, m[1]), 'utf8') : own).includes(`id="${m[2]}"`)) say(`link ${st.link.href}: there is no #${m[2]} to land on`);
    }
    /* a story with its Instagram reel, played in the story panel */
    if (st.reel != null && !/^[A-Za-z0-9_-]{8,15}$/.test(String(st.reel))) say('reel, when given, must be the id in the reel\'s address on Instagram');
    if (st.cat != null && !CATS.includes(st.cat)) say(`cat, when given, must be one of ${CATS.join(', ')}`);
    walkStrings(st, (s, key) => { if (s.includes('\u2014')) say(`${key} contains an em dash, and the site shows none`); else if (s.includes('\u2013')) say(`${key} contains an en dash, and the site shows none`); });
  });
  /* the figures on the record: a number from a story on the page, written
     with no commas (owner's rule), what it counts and where */
  if (data.figures != null) {
    if (!Array.isArray(data.figures) || data.figures.length > 4) problems.push('figures, when given, must be a list of at most four');
    else data.figures.forEach((f, i) => {
      const say = (what) => problems.push(`figure ${i + 1}: ${what}`);
      if (!f || !/^\d{1,9}$/.test(String(f.n || ''))) say('n must be the number in digits, with no commas');
      if (!f || !text(f.text) || f.text.length > 60) say('text must say what it counts, in at most 60 characters');
      if (!f || !text(f.where) || f.where.length > 40) say('where must say whose and when, in at most 40 characters');
      if (!f || !slugs.has(f.slug)) say(`slug ${f && f.slug} is not a story in the newsroom`);
      walkStrings(f, (s, key) => { if (/[\u2013\u2014]/.test(s)) say(`${key} contains a long dash, and the site shows none`); });
    });
  }
  return problems;
}

const newestFirst = (stories) => stories.slice().sort((a, b) => (a.date === b.date ? (a.slug < b.slug ? -1 : 1) : (a.date < b.date ? 1 : -1)));

/* A photograph that cannot be had leaves the story set in type. It used to
   give way to PFA's own photograph first, which put the same picture on
   every story whose own failed (owner, 29 Nov 2026: "cannot have same image
   for multiple posts whatsoever"). */
const ONERROR = `onerror="var t=this.closest('[data-tile]');if(t)t.setAttribute('data-noimg','');var f=this.closest('[data-shot]');if(f)f.remove()"`;

/* A report on another site opens in a new tab, without handing it this page. */
const linkOf = (st) => (st.story ? { href: `#story-${st.slug}`, label: 'Read the story' } : st.link);
const rel = (st) => (/^https:\/\//.test(linkOf(st).href) ? ' target="_blank" rel="noopener noreferrer external"' : '');
/* the headline: a link to where the story is, or, for one reported only in
   print, the headline alone */
const headline = (st, cls) => (st.print && !st.story ? esc(st.title) : `<a${cls ? ` class="${cls}"` : ''} href="${esc(linkOf(st).href)}"${rel(st)}>${esc(st.title)}</a>`);

/* The page in the shape of the owner's Newsroom design (owner, 21 Dec 2026,
   PFA-Newsroom.html: "i like the layout from newsroom to support PFA.
   implement ditto for newsroom - and add this share and upvote features. but
   dont have that red dash anywhere"): the nameplate and its desk bar; the
   featured story, one at a time under its tabs, with Latest and leading
   beside it; the figures on the record; the updates from PFA; the archive,
   every story as a card to filter, search, sort and lay out as a grid or a
   list, six at first and the rest under + more; then Case 001's file and
   the closing band, written by hand below the markers. Every card carries
   Upvote and Share, and opens its story in a panel over the page.

   The design's labels carried a short red bar before them; this page has
   none, anywhere. Its type is the site's own: Marcellus for headings, the
   site's sans for the rest. Every photograph stays whole (contain), as on
   the rest of the site. */

/* the archive's filters, in this order, shown only when a story has one */
const CATS = ['Justice', 'Rescue', 'Wildlife', 'Animal welfare', 'CineKind', 'Case files'];
const TAG_CAT = { 'fir filed': 'Justice', justice: 'Justice', rescue: 'Rescue', wildlife: 'Wildlife', birds: 'Wildlife' };
function catOf(st) {
  if (st.cat) return st.cat;
  if (st.desk === 'cinekind') return 'CineKind';
  if (st.desk === 'case') return 'Case files';
  return TAG_CAT[String(st.tag || '').toLowerCase()] || 'Animal welfare';
}
/* who reported it, under the card */
const sourceOf = (st) => st.from || (st.desk === 'cinekind' ? 'CineKind' : st.desk === 'case' ? 'PFA case file' : st.place);
const isCase = (st) => st.desk === 'case' && st.link && st.link.href === '#case-001';
/* the short link a story is shared by (/n/<code>), worked out the way
   lib/site-updates.js shortOf works it out for the server */
function shortOf(id) {
  const h = require('node:crypto').createHash('sha256').update(`pfa-update:${id}`).digest();
  let out = '';
  for (let i = 0; out.length < 6; i += 1) out += '23456789abcdefghjkmnpqrstuvwxyz'[h[i] % 31];
  return out;
}
const voteId = (st) => `s-${st.slug}`;
const opens = (st) => (isCase(st) ? 'href="#case-001"' : `href="#s-${esc(st.slug)}" data-open="${esc(st.slug)}"`);
const MON = (d) => MONTHS[d.getUTCMonth()].slice(0, 3);

/* the play mark on the picture of a story that has a film */
const PLAY = '<span class="nr-play" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z"/></svg></span>';
const pic = (st, cls, eager, inner = '') => `<figure class="${cls}" data-shot data-for="${esc(st.slug)}"><img src="${esc(st.image.src)}" alt="${esc(st.image.alt)}" ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async" ${ONERROR}>${st.reel ? PLAY : ''}${inner}</figure>`;

/* the same two buttons the updates from PFA carry (assets/updates.js social) */
const UP = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.6 11 8.6H1z"/></svg>';
const social = (st) => `<button type="button" class="upd__vote" data-vote="${esc(voteId(st))}" data-n="0" aria-pressed="false" aria-label="Upvote: ${esc(st.title)}">${UP}<span>Upvote</span></button><button type="button" class="upd__link upd__shortshare" data-short="${shortOf(voteId(st))}" data-title="${esc(st.title)}">Share</button>`;

/* where a story's own page is: a report elsewhere opens in a new tab */
function primary(st) {
  if (st.print && !st.story) return `<span class="nr-card__print">${esc(st.print)}</span>`;
  /* its film plays here, in the story panel; the post itself is linked there */
  if (st.reel) return `<a class="nr-card__go" ${opens(st)}>Watch the video</a>`;
  const l = linkOf(st);
  return `<a class="nr-card__go" href="${esc(l.href)}"${rel(st)}>${esc(l.label)}</a>`;
}

function feature(st, i) {
  const d = parseDate(st.date);
  return [
    `<article class="nr-feature" data-feature="${i}" data-tile${i ? ' hidden' : ''}>`,
    pic(st, 'nr-feature__photo', i === 0, `<figcaption>${esc(st.place)} · ${esc(sourceOf(st))}</figcaption>`),
    '<div class="nr-feature__copy">',
    `<p class="nr-feature__tag"><span>${esc(st.status ? `Case ${st.status.toLowerCase()}` : catOf(st))}</span>Featured story</p>`,
    `<div><h3 class="nr-feature__title">${esc(st.title)}</h3><p class="nr-feature__dek">${esc(st.dek)}</p></div>`,
    `<p class="nr-feature__foot"><time datetime="${esc(st.date)}">${esc(long(d))}</time><a class="nr-btn nr-btn--white" ${opens(st)}>${isCase(st) ? 'Explore the case' : st.reel ? 'Watch the video' : 'Read story'}</a></p>`,
    '</div>',
    '</article>'
  ].join('\n');
}
const ftab = (st, i) => `<button type="button" class="nr-ftab" data-ftab="${i}" aria-pressed="${i === 0}">${esc(st.status ? `Case ${st.status.toLowerCase()}` : catOf(st))}</button>`;

function brief(st) {
  const d = parseDate(st.date);
  return `<li><a class="nr-brief" data-tile ${opens(st)}><span class="nr-brief__text"><span class="nr-micro nr-pop">${esc(catOf(st))}</span><span class="nr-brief__title">${esc(st.title)}</span><time datetime="${esc(st.date)}">${esc(long(d))}</time></span>${pic(st, 'nr-brief__img')}</a></li>`;
}

function card(st) {
  const d = parseDate(st.date);
  const find = [st.title, st.dek, st.place, catOf(st), sourceOf(st), st.tag || ''].join(' ').toLowerCase();
  return [
    `<article class="nr-card" id="s-${esc(st.slug)}" data-tile data-cat="${esc(catOf(st))}" data-date="${esc(st.date)}" data-find="${esc(find)}">`,
    `<a class="nr-card__open" ${opens(st)}>`,
    pic(st, 'nr-card__img', false, `<span class="nr-card__cat">${esc(catOf(st))}</span>`),
    `<span class="nr-card__meta"><span>${esc(st.place)}</span><time datetime="${esc(st.date)}">${esc(long(d))}</time></span>`,
    `<h3 class="nr-card__title">${esc(st.title)}</h3>`,
    `<span class="nr-card__dek">${esc(st.dek)}</span>`,
    '</a>',
    `<p class="nr-card__foot">${primary(st)}<span class="nr-card__src">${esc(sourceOf(st))}</span></p>`,
    `<p class="nr-card__acts">${social(st)}</p>`,
    '</article>'
  ].join('\n');
}

/* A story in full, as a newspaper sets one: the section and the dateline,
   the headline, the standfirst, the byline, the photograph with its
   caption, then the copy, the boxed facts and where to go next. It opens in
   the story panel; read without the page's script, it sits under the
   archive. */
function storyHtml(st) {
  const t = st.story;
  const d = parseDate(st.date);
  const paras = t.paragraphs.map((p, i) => `<p>${i === 0 ? `<span class="nr-story__dateline">${esc(st.place.toUpperCase())}:</span> ` : ''}${esc(p)}</p>`).join('\n');
  const aside = t.aside ? `<aside class="nr-story__box" aria-label="${esc(t.aside.title)}"><h5>${esc(t.aside.title)}</h5><ul>${t.aside.items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></aside>` : '';
  const links = (t.links || []).length ? `<p class="nr-story__next">${t.links.map((l, i) => `<a class="nr-btn${i ? ' nr-btn--line' : ''}" href="${esc(l.href)}">${esc(l.label)}</a>`).join('')}</p>` : '';
  return [
    `<article class="nr-story" id="story-${esc(st.slug)}" data-story="${esc(st.slug)}" aria-labelledby="story-${esc(st.slug)}-title">`,
    `<p class="nr-story__kicker"><span class="nr-pop">${esc(catOf(st))}</span><span>${esc(st.place)}</span><time datetime="${esc(st.date)}">${esc(long(d))}</time></p>`,
    `<h4 class="nr-story__title" id="story-${esc(st.slug)}-title">${esc(t.headline)}</h4>`,
    `<p class="nr-story__dek">${esc(st.dek)}</p>`,
    `<p class="nr-story__by">${esc(t.byline)}</p>`,
    /* the clipping opens whole, to be read at full size on a phone */
    `<figure class="nr-story__fig"><a href="${esc(t.figure.src)}" target="_blank" rel="noopener"><img src="${esc(t.figure.src)}" alt="${esc(t.figure.alt)}" loading="lazy" decoding="async" ${ONERROR}></a><figcaption>${esc(t.figure.caption)} Tap it to read it at full size.</figcaption></figure>`,
    `<div class="nr-story__copy">\n${paras}\n${aside}\n${links}\n</div>`,
    `<p class="nr-story__acts">${social(st)}</p>`,
    '</article>'
  ].join('\n');
}

/* what the story panel shows, read by assets/newsroom.js */
function panelData(stories) {
  const out = {};
  stories.forEach((st) => {
    const d = parseDate(st.date);
    const l = st.print && !st.story ? null : linkOf(st);
    out[st.slug] = {
      vote: voteId(st), short: shortOf(voteId(st)), title: st.title, dek: st.dek, date: long(d), place: st.place, cat: catOf(st), source: sourceOf(st),
      img: st.image.src, alt: st.image.alt, clipping: /clipping/i.test(st.image.src),
      href: st.story ? '' : l ? l.href : '', label: st.story ? '' : l ? l.label : '', away: !!(l && /^https:\/\//.test(l.href)), print: st.print || '', full: !!st.story, ...(st.reel ? { reel: st.reel } : {})
    };
  });
  return JSON.stringify(out).replace(/</g, '\\u003c');
}

const SHOWN = 6;
function render(page, data) {
  const stories = newestFirst(data.stories);
  let front = stories.filter((s) => s.front != null).sort((a, b) => a.front - b.front);
  if (!front.length) front = stories.slice(0, 4);
  const lead = front[0];
  const briefs = stories.filter((s) => s !== lead).slice(0, 3);
  const figures = (data.figures || []).map((f) => ({ ...f, st: stories.find((s) => s.slug === f.slug) })).filter((f) => f.st);
  const hasCase = page.includes('id="case-001"');
  const cats = CATS.filter((c) => stories.some((s) => catOf(s) === c));
  const full = stories.filter((s) => s.story);
  const n = stories.length;
  const nStories = `${n} ${n === 1 ? 'story' : 'stories'}`;
  /* the desk bar: Top stories, All stories, Case files, Get involved;
     assets/updates.js adds Videos and Notices after Top stories when there are some */
  const links = [front.length ? '<a href="#front">Top stories</a>' : '', n ? '<a href="#articles">All stories</a>' : '',
    hasCase ? '<a href="#case-file">Case files</a>' : '', page.includes('id="from-the-ground"') ? '<a href="#from-the-ground">Get involved</a>' : ''].filter(Boolean).join('');
  const block = [
    '<section class="nr" id="top" aria-labelledby="nrTitle">',
    '<div class="nr-mast">',
    '<div class="nr-mast__in">',
    /* the title block every page opens with (10 Oct 2026): eyebrow, then title */
    '<div class="nr-mast__name"><p class="eyebrow pfa-kicker">People for Animals</p>',
    '<h1 class="pfa-title nr-title" id="nrTitle">Newsroom</h1></div>',
    '<p class="nr-mast__end"><span class="nr-micro nr-pop">Across India</span>Rescue, justice and the people changing life for animals.</p>',
    '</div>',
    `<div class="nr-strap"><nav class="nr-desks" aria-label="Newsroom sections">${links}</nav><p class="nr-count">${nStories} on the record</p></div>`,
    '</div>',
    front.length ? [
      '<section class="nr-lead" id="front" aria-labelledby="front-title">',
      '<h2 class="nr-vh" id="front-title">Top stories</h2>',
      `<div class="nr-lead__grid${briefs.length ? '' : ' nr-lead__grid--one'}">`,
      '<div class="nr-lead__main">',
      `<div class="nr-features" data-count="${front.length}">\n${front.map(feature).join('\n')}\n</div>`,
      front.length > 1 ? `<div class="nr-ftabs" role="group" aria-label="Featured stories">${front.map(ftab).join('')}</div>` : '',
      '</div>',
      briefs.length ? [
        '<aside class="nr-leading" aria-labelledby="leading-title">',
        '<div class="nr-leading__head"><h2 class="nr-leading__title" id="leading-title">Latest &amp; leading</h2><span class="nr-micro">Newest</span></div>',
        `<ol class="nr-briefs">\n${briefs.map(brief).join('\n')}\n</ol>`,
        `<a class="nr-all" href="#articles">Browse all ${nStories}<svg class="nr-plus" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1v10M1 6h10"/></svg></a>`,
        '</aside>'
      ].join('\n') : '',
      '</div>',
      '</section>'
    ].filter(Boolean).join('\n') : '',
    figures.length ? [
      '<section class="nr-figures" aria-label="On the record">',
      `<div class="nr-figures__in" data-n="${figures.length}">`,
      figures.map((f) => `<a class="nr-fig" ${opens(f.st)}><strong>${esc(f.n)}</strong><span class="nr-fig__text">${esc(f.text)}<span>${esc(f.where)}</span></span></a>`).join('\n'),
      '</div>',
      '</section>'
    ].join('\n') : '',
    /* "From PFA" (26 Nov 2026): updates written in the panel, put in by
       assets/updates.js as two sections, Videos and Notices; hidden, and
       empty, until there is one */
    '<section class="upd" id="from-pfa" data-updates="feed" data-split aria-label="From PFA" hidden></section>',
    n ? [
      '<section class="nr-archive" id="articles" aria-labelledby="articles-title">',
      '<div class="nr-sechead"><div><p class="nr-micro">The archive</p><h2 class="nr-sechead__title" id="articles-title">Stories that matter.</h2></div>',
      `<p class="nr-sechead__note">${nStories}, each dated, with the page that carries it.</p></div>`,
      '<div class="nr-filterbar">',
      `<div class="nr-filters" role="group" aria-label="Show stories about"><button type="button" class="nr-filter" data-filter="All" aria-pressed="true">All</button>${cats.map((c) => `<button type="button" class="nr-filter" data-filter="${esc(c)}" aria-pressed="false">${esc(c)}</button>`).join('')}</div>`,
      '<div class="nr-filterbar__end"><label class="nr-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input type="search" id="nrSearch" placeholder="Search stories" aria-label="Search stories" autocomplete="off"></label>',
      '<select class="nr-sort" id="nrSort" aria-label="Sort stories"><option value="new">Newest first</option><option value="old">Oldest first</option></select></div>',
      '</div>',
      `<div class="nr-results"><p class="nr-results__n" id="nrCount" aria-live="polite">${nStories}</p><div class="nr-view" role="group" aria-label="Show as"><button type="button" data-view="grid" aria-pressed="true">Grid</button><button type="button" data-view="list" aria-pressed="false">List</button></div></div>`,
      `<div class="nr-cards" id="nrCards" data-view="grid" data-shown="${SHOWN}">\n${stories.map(card).join('\n')}\n</div>`,
      '<p class="nr-empty" id="nrEmpty" hidden>No story matches that. <button type="button" class="nr-textbtn" id="nrReset">Show every story</button></p>',
      n > SHOWN ? `<p class="nr-morewrap"><button type="button" class="nr-morebtn" id="nrMore" aria-controls="nrCards"><svg class="nr-plus" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1v10M1 6h10"/></svg>${n - SHOWN} more ${n - SHOWN === 1 ? 'story' : 'stories'}</button></p>` : '',
      full.length ? `<div class="nr-fulls" id="in-full" aria-label="Stories in full">\n${full.map(storyHtml).join('\n')}\n</div>` : '',
      '</section>'
    ].filter(Boolean).join('\n') : '',
    `<script type="application/json" id="nrData">${panelData(stories)}</script>`,
    '<dialog class="nr-dialog" id="nrDetail" aria-labelledby="nrDetailTitle"><div class="nr-dialog__head"><p class="nr-micro" id="nrDetailKind">Story</p><button type="button" class="nr-close" data-close aria-label="Close"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3l10 10M13 3 3 13"/></svg></button></div><div class="nr-dialog__body" id="nrDetailBody"></div></dialog>',
    '</section>'
  ].filter(Boolean).join('\n');

  const a = page.indexOf(START);
  const b = page.indexOf(END);
  if (a === -1 || b === -1 || b < a) throw new Error('newsroom.html has lost its newsroom markers; put them back where the front page goes');
  return `${page.slice(0, a + START.length)}\n${block}\n${page.slice(b)}`;
}

function main() {
  const check = process.argv.includes('--check');
  let data;
  try { data = JSON.parse(fs.readFileSync(DATA, 'utf8')); } catch (error) {
    console.error(`data/newsroom.json could not be read as JSON: ${error.message}`);
    process.exit(1);
  }
  const problems = validate(data);
  if (problems.length) {
    console.error(`data/newsroom.json has ${problems.length} problem${problems.length === 1 ? '' : 's'}:\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  const page = fs.readFileSync(PAGE, 'utf8');
  const out = render(page, data);
  if (check) {
    if (out !== page) { console.error('newsroom.html is out of date with data/newsroom.json. Run: node scripts/build-newsroom.js'); process.exit(1); }
    console.log(`newsroom.html carries all ${data.stories.length} stories.`);
    return;
  }
  if (out !== page) fs.writeFileSync(PAGE, out);
  console.log(`newsroom.html: ${data.stories.length} stories written, front page and desks.`);
}

if (require.main === module) main();

module.exports = {
  DESKS, GROUPS, CATS, catOf, shortOf, validate, render, parseDate, newestFirst, SHOWN };
