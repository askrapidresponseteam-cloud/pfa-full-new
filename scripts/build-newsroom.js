#!/usr/bin/env node
/* Writes the newsroom's front page into newsroom.html from data/newsroom.json,
   between the two markers in the page.

     node scripts/build-newsroom.js
     node scripts/build-newsroom.js --check     (fails if newsroom.html is out of date)

   Every story is something that happened, dated, with the page that carries
   it: a case, an order PFA helped a government issue, a judgment, a CineKind
   edition. The front page holds up to four, the ones marked front 1 to 4, or
   with none marked the four newest. The desks below hold the rest, newest
   first. Case 001's full record and the closing band are written by hand
   below the markers, and this never touches them. A story with no photograph
   is set in type, never given a stand-in picture. The output never depends on
   today's date, so --check gives the same answer every day.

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
    walkStrings(st, (s, key) => { if (s.includes('\u2014')) say(`${key} contains an em dash, and the site shows none`); });
  });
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

/* A story's date, set once (20 Oct 2026). The cards and tiles used to print
   it twice: the large numerals for the eye, marked aria-hidden, and again in
   small type at the foot as the <time>. Now the large numerals are the
   <time>, carrying the full date for a screen reader, and the foot carries
   only the source. A story with a photograph has no large numerals, so its
   date stays at the foot. */
function dateOf(d, iso, cls) {
  return `<time class="${cls}" datetime="${esc(iso)}"><span aria-hidden="true">${dmy(d)}</span><span class="nr-vh">${esc(long(d))}</span></time>`;
}

/* The columns a desk is set in on a wide screen. Up to four stories share the
   row between them, so a desk never sits on the left with empty columns
   beside it (owner, 20 Oct 2026: "why is it at the left"). Beyond four, three
   or four columns, whichever leaves the last row fuller, preferring four. */
function columnsFor(n) {
  if (n <= 4) return Math.max(1, n);
  const empty = (c) => (c - (n % c)) % c;
  return empty(3) < empty(4) ? 3 : 4;
}

function tile(st, size) {
  const d = parseDate(st.date);
  const H = size === 'lead' ? 'h2' : 'h3';
  const tag = `<span class="nr-tag" data-desk="${esc(st.desk)}">${esc(st.tag || DESKS[st.desk].tag)}</span>`;
  const when = st.image ? `<time datetime="${esc(st.date)}">${esc(long(d))}</time>` : '';
  const meta = `<p class="nr-tile__meta"><span>${esc(st.image ? st.place : (st.from || st.place))}</span>${when}${st.status ? `<span>${esc(st.status)}</span>` : ''}</p>`;
  const title = `<${H} class="nr-tile__title">${headline(st, 'nr-tile__link')}</${H}>`;
  if (st.image) {
    const loading = size === 'lead' ? 'fetchpriority="high"' : 'loading="lazy"';
    return `<article class="nr-tile nr-tile--${size} nr-tile--photo" data-tile><figure class="nr-tile__img" data-shot><img src="${esc(st.image.src)}" alt="${esc(st.image.alt)}" ${loading} decoding="async" ${ONERROR}></figure><div class="nr-tile__body">${tag}${title}${meta}</div></article>`;
  }
  return `<article class="nr-tile nr-tile--${size} nr-tile--text" data-tile>${dateOf(d, st.date, 'nr-tile__date')}<div class="nr-tile__body">${tag}${title}${meta}</div></article>`;
}

/* In a desk that carries any photograph, a story without one has its date
   set as type in the same frame a photograph takes. The cards in a row share
   their row heights, so a plain date beside a photograph left a hole the
   photograph's height under it (CineKind, 20 Oct 2026). Set in type, never
   given a stand-in picture. */
function card(st, typeset) {
  const d = parseDate(st.date);
  const framed = Boolean(st.image) || typeset;
  const top = st.image
    ? `<figure class="nr-card__img" data-shot><img src="${esc(st.image.src)}" alt="${esc(st.image.alt)}" loading="lazy" decoding="async" ${ONERROR}></figure>`
    : typeset
      ? `<div class="nr-card__img nr-card__type">${dateOf(d, st.date, 'nr-card__date')}</div>`
      : dateOf(d, st.date, 'nr-card__date');
  const when = st.image ? `<time datetime="${esc(st.date)}">${esc(long(d))}</time>` : '';
  return [
    `<li class="nr-card${framed ? ' nr-card--photo' : ''}" data-tile>`,
    top,
    `<p class="nr-card__from"><span class="nr-tag" data-desk="${esc(st.desk)}">${esc(st.tag || DESKS[st.desk].tag)}</span><span>${esc(st.from || st.place)}</span></p>`,
    `<h3 class="nr-card__title">${headline(st)}</h3>`,
    `<p class="nr-card__dek">${esc(st.dek)}</p>`,
    `<p class="nr-card__meta">${when}${st.print && !st.story ? `<span class="nr-card__print">${esc(st.print)}</span>` : `<span class="nr-card__more">${esc(linkOf(st).label)}</span>`}</p>`,
    '</li>'
  ].join('\n');
}

/* A story in full, as a newspaper sets one: the section and the dateline,
   the headline, the standfirst, the byline, the photograph with its
   caption, then the copy, the boxed facts and where to go next. */
function storyHtml(st) {
  const t = st.story;
  const d = parseDate(st.date);
  const paras = t.paragraphs.map((p, i) => `<p>${i === 0 ? `<span class="nr-story__dateline">${esc(st.place.toUpperCase())}:</span> ` : ''}${esc(p)}</p>`).join('\n');
  const aside = t.aside ? `<aside class="nr-story__box" aria-label="${esc(t.aside.title)}"><h5>${esc(t.aside.title)}</h5><ul>${t.aside.items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></aside>` : '';
  const links = (t.links || []).length ? `<p class="nr-story__next">${t.links.map((l, i) => `<a class="btn${i ? ' btn--light' : ''}" href="${esc(l.href)}">${esc(l.label)}</a>`).join('')}</p>` : '';
  return [
    `<article class="nr-story" id="story-${esc(st.slug)}" aria-labelledby="story-${esc(st.slug)}-title">`,
    `<p class="nr-story__kicker"><span class="nr-tag" data-desk="${esc(st.desk)}">${esc(st.tag || DESKS[st.desk].tag)}</span><span>${esc(st.place)}</span><time datetime="${esc(st.date)}">${esc(long(d))}</time></p>`,
    `<h4 class="nr-story__title" id="story-${esc(st.slug)}-title">${esc(t.headline)}</h4>`,
    `<p class="nr-story__dek">${esc(st.dek)}</p>`,
    `<p class="nr-story__by">${esc(t.byline)}</p>`,
    /* the clipping opens whole, to be read at full size on a phone */
    `<figure class="nr-story__fig"><a href="${esc(t.figure.src)}" target="_blank" rel="noopener"><img src="${esc(t.figure.src)}" alt="${esc(t.figure.alt)}" loading="lazy" decoding="async" ${ONERROR}></a><figcaption>${esc(t.figure.caption)} Tap it to read it at full size.</figcaption></figure>`,
    `<div class="nr-story__copy">\n${paras}\n${aside}\n${links}\n</div>`,
    '<p class="nr-story__top"><a href="#top">Back to the Newsroom</a></p>',
    '</article>'
  ].join('\n');
}

function render(page, data) {
  const stories = newestFirst(data.stories);
  let front = stories.filter((s) => s.front != null).sort((a, b) => a.front - b.front);
  if (!front.length) front = stories.slice(0, 4);
  const onFront = new Set(front.map((s) => s.slug));
  const rest = stories.filter((s) => !onFront.has(s.slug));
  const desks = GROUPS.map((g) => ({ ...g, items: rest.filter((s) => DESKS[s.desk].group === g.id) })).filter((g) => g.items.length);
  const hasCase = page.includes('id="case-001"');
  /* The page in sections, each named in the strap (owner, 29 Nov 2026:
     "have proper sections within newsroom page.. for articles. videos
     etc"): Videos and Notices, the updates PFA writes in the panel, painted
     by assets/updates.js only when there are some; Top stories; Articles,
     with its desks and the stories written in full; and Cases. */
  const articleDesks = desks.filter((g) => g.id !== 'cases');
  const caseDesk = desks.find((g) => g.id === 'cases');
  const full = stories.filter((s) => s.story);
  const nArticles = articleDesks.reduce((n, g) => n + g.items.length, 0) + full.filter((s) => !articleDesks.some((g) => g.items.includes(s))).length;
  const hasArticles = articleDesks.length > 0 || full.length > 0;
  const hasCases = Boolean(caseDesk) || hasCase;
  const links = [front.length ? '<a href="#front">Top stories</a>' : '']
    .concat(hasArticles ? ['<a href="#articles">Articles</a>'] : [])
    .concat(hasCases ? [`<a href="#${caseDesk ? 'case-desk' : 'case-file'}">Cases</a>`] : [])
    .filter(Boolean).join('');
  const head = (id, title, count) => `<div class="nr-sec__head"><h2 class="nr-sec__title" id="${id}-title">${esc(title)}</h2>${count ? `<p class="nr-sec__count">${esc(count)}</p>` : ''}</div>`;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const deskHtml = (g) => [
    `<section class="nr-desk" id="desk-${g.id}" aria-labelledby="desk-${g.id}-title">`,
    `<div class="nr-desk__head"><h3 class="nr-desk__title" id="desk-${g.id}-title">${esc(g.title)}</h3><p class="nr-desk__count">${plural(g.items.length, 'story', 'stories')}</p></div>`,
    `<ol class="nr-cards" data-cols="${columnsFor(g.items.length)}">\n${g.items.map((st) => card(st, g.items.some((x) => x.image))).join('\n')}\n</ol>`,
    '</section>'
  ].join('\n');
  const side = front.slice(1).map((s, i) => tile(s, front.length === 4 && i === 2 ? 'wide' : 'small')).join('\n');
  const block = [
    '<section class="nr" id="top" aria-labelledby="nrTitle">',
    '<div class="nr-mast">',
    /* the title block every page opens with (10 Oct 2026): eyebrow, tick, title */
    '<p class="eyebrow pfa-kicker">Our work</p>',
    '<h1 class="pfa-title nr-title" id="nrTitle">Newsroom</h1>',
    `<div class="nr-strap"><nav class="nr-desks" aria-label="Newsroom sections">${links}</nav><p class="nr-count">${stories.length} ${stories.length === 1 ? 'story' : 'stories'} on the record</p></div>`,
    '</div>',
    /* "From PFA" (26 Nov 2026): updates written in the panel, put in by
       assets/updates.js as two sections, Videos and Notices; hidden, and
       empty, until there is one */
    '<section class="upd" id="from-pfa" data-updates="feed" data-split aria-label="From PFA" hidden></section>',
    front.length ? `<div class="nr-sec nr-sec--front" aria-labelledby="front-title">\n${head('front', 'Top stories', '')}\n<div class="nr-front" id="front" data-count="${front.length}">\n${tile(front[0], 'lead')}${front.length > 1 ? `\n<div class="nr-front__side">\n${side}\n</div>` : ''}\n</div>\n</div>` : '',
    hasArticles ? [
      '<section class="nr-sec" id="articles" aria-labelledby="articles-title">',
      head('articles', 'Articles', plural(nArticles, 'article', 'articles')),
      articleDesks.map(deskHtml).join('\n'),
      full.length ? [
        '<section class="nr-desk" id="in-full" aria-labelledby="in-full-title">',
        '<div class="nr-desk__head"><h3 class="nr-desk__title" id="in-full-title">Stories in full</h3></div>',
        full.map(storyHtml).join('\n'),
        '</section>'
      ].join('\n') : '',
      '</section>'
    ].filter(Boolean).join('\n') : '',
    /* Cases: with no case story beyond the front page, the section's own
       heading leads straight into Case 001's file below */
    caseDesk ? [
      '<div class="nr-sec" id="case-desk">',
      head('case-desk', 'Cases', ''),
      deskHtml({ ...caseDesk, title: 'Case stories' }),
      '</div>'
    ].join('\n') : '',
    hasCase ? (caseDesk
      ? '<div class="nr-desk nr-desk--file" id="case-file"><div class="nr-desk__head"><h3 class="nr-desk__title">Case file</h3><p class="nr-desk__count">Case 001, in full</p></div></div>'
      : `<div class="nr-sec nr-sec--file" id="case-file">\n${head('case-file', 'Cases', 'Case 001, in full')}\n</div>`) : '',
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
  columnsFor, DESKS, GROUPS, validate, render, parseDate, newestFirst };
