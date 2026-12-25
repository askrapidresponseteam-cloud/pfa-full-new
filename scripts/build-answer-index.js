#!/usr/bin/env node
/* Builds assets/assistant-answers.json: the site's own words, a paragraph at
   a time, for the chat to answer an open question with (owner, 16 Nov 2026,
   of answering open questions by searching the site's own pages: "yes").

   Every public page (the same pages site search reads), cut into the
   paragraphs, list items and answers a visitor reads, each with the heading
   or question it sits under. The chat finds the paragraph that answers a
   question best and gives it word for word, with its page; it never writes
   an answer of its own (owner, 15 Nov 2026: "always answer from site
   database. not google or anywhere else").

     node scripts/build-answer-index.js           write it
     node scripts/build-answer-index.js --check   fail if it is out of date

   Run with build:search, after a page changes. */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const SEARCH = require('./build-search-index.js');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'assets', 'assistant-answers.json');

const NAMED = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", rsquo: '’', lsquo: '‘',
  rdquo: '”', ldquo: '“', middot: '·', hellip: '…', rupee: '₹', times: '×', mdash: '-', ndash: '-', minus: '-' };
function decode(s) {
  return String(s)
    .replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => (Object.prototype.hasOwnProperty.call(NAMED, n.toLowerCase()) ? NAMED[n.toLowerCase()] : ' '))
    .replace(/[‐-―−]/g, '-');
}
function plain(html) {
  return decode(String(html).replace(/<button\b[\s\S]*?<\/button>/gi, ' ').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

/* the paragraphs a visitor reads, in order, each under its heading */
function passages(html) {
  const body = String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<template[\s\S]*?<\/template>/gi, ' ')
    /* the Newsroom's stories are drawn from data/newsroom.json, and read
       from it below with their full text, not from the cards that show
       them several times over (21 Dec 2026) */
    .replace(/<!-- newsroom:start[\s\S]*?<!-- newsroom:end -->/, ' ')
    /* See a vet is read from data/vet-care.json below, under its own address,
       so hiding that section in the panel hides it from the writer too */
    .replace(/<!-- vet-care:start[\s\S]*?<!-- vet-care:end -->/, ' ')
    /* a form's explanations stay (what a field is for, the terms); its
       fields, options and buttons go (22 Nov 2026) */
    .replace(/<(select|textarea|option|button)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<input\b[^>]*>/gi, ' ')
    .replace(/<(header|footer|nav)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    /* the Care Guides list is the guides' data drawn as cards: read from the data instead */
    .replace(/<ol class="ph-list"[\s\S]*?(?=<p class="m-fine ph-fine")/, ' ');
  const out = [];
  let heading = '';
  let section = '';
  let shortItems = [];
  const flushShort = () => {
    if (shortItems.length >= 3) {
      const x = `${heading ? heading.replace(/[.:]+$/, '') + ': ' : ''}${shortItems.join('; ')}.`;
      if (x.length <= 900) out.push({ h: heading, x });
    }
    shortItems = [];
  };
  const re = /<(h[1-4]|summary|dt|p|li|dd|blockquote|tr|figcaption)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = re.exec(body))) {
    const tag = m[1].toLowerCase();
    /* a table row: its cells in a line, the first as its label */
    const words = tag === 'tr'
      ? (() => { const cells = [...m[3].matchAll(/<(th|td)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((c) => plain(c[2])).filter(Boolean); return cells.length > 1 ? `${cells[0]}: ${cells.slice(1).join('; ')}` : cells.join(''); })()
      : plain(m[3]);
    if (!words) continue;
    /* a sub-heading ("What helps") is read with the section it is in
       ("Cats: enrichment"), so it says what it is about (22 Nov 2026) */
    if (/^h[1-4]$|^summary$|^dt$/.test(tag)) flushShort();
    if (/^h[1-3]$|^summary$|^dt$/.test(tag)) { section = words.slice(0, 160); heading = section; continue; }
    if (tag === 'h4') { heading = (section && section !== words ? section.slice(0, 110) + ': ' : '') + words.slice(0, 80); continue; }
    /* short list items (a name, an honour, a thing to bring) are read
       together, as the list under their heading (22 Nov 2026) */
    if (tag === 'li' && words.length < 40) { if (words.length >= 3) shortItems.push(words); continue; }
    /* labels, cites, tags and buttons are not answers */
    if (/class="[^"]*\b(cite|cites|label|eyebrow|kicker|meta|tags?|crumbs?|sr-only|visually-hidden)\b/i.test(m[2])) continue;
    if (words.length < 40 || words.length > 700) continue;
    if (!/[a-z]{3}/.test(words) || !/[.!?:)]$|[a-z]$/.test(words)) continue;
    out.push({ h: heading, x: words });
  }
  flushShort();
  return out;
}

/* Every public page by its own names (owner, 27 Nov 2026: "the chatbot
   always needs to get updated whenever something small or big gets added to
   the site"): its title, the name the menu or the footer gives it, and its
   description. Built from the pages at every build, so a page added to the
   site is a page the chat can name the same day, with no entry written for
   it by hand. test/assistant-every-page.test.js asks the chat for each one. */
function labelsOf() {
  const out = {};
  const header = fs.readFileSync(path.join(ROOT, 'assets', 'chrome-header.html'), 'utf8');
  for (const m of header.matchAll(/\{\{CURRENT:([a-z0-9-]+\.html)\|([^}]+)\}\}/g)) out[m[1]] = out[m[1]] || plain(m[2].split('|')[0]);
  const footer = fs.readFileSync(path.join(ROOT, 'assets', 'chrome-footer.html'), 'utf8');
  for (const m of footer.matchAll(/<a href="([a-z0-9-]+\.html)">([^<]{2,60})<\/a>/g)) out[m[1]] = out[m[1]] || plain(m[2]);
  return out;
}

/* The Animal Papers (articles.html): one passage per column, so the chat can
   name the very article asked for ("which article is about crows?"),
   with its paper, its day and a link that opens on it (owner, 10 Dec 2026:
   "ensure even the articles search to work"). */
function articlePassages(html) {
  const out = [];
  const re = /<li class="ap-story" id="(a-[a-z0-9-]+)" data-topic="([^"]+)"[^>]*>([\s\S]*?)<\/li>/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const body = m[3];
    const title = plain((/<h3>([\s\S]*?)<\/h3>/.exec(body) || [])[1] || '');
    const paper = plain((/<p class="ap-stamp[^"]*"><b>([\s\S]*?)<\/b>/.exec(body) || [])[1] || '');
    const day = plain((/<time datetime="[^"]*">([\s\S]*?)<\/time>/.exec(body) || [])[1] || '');
    const dek = plain((/<p class="ap-sdek">([\s\S]*?)<\/p>/.exec(body) || [])[1] || '');
    const topic = plain(m[2]);
    if (!title) continue;
    out.push({ t: 'The Animal Papers', u: `articles.html#${m[1]}`, h: title,
      x: `Article by Smt. Maneka Sanjay Gandhi: "${title}", published in ${paper} on ${day}, on ${topic.toLowerCase()}. ${dek} It is read on ${paper}'s own site, from The Animal Papers on this website.` });
  }
  return out;
}

/* Vet reads (vet-reads.html, 11 Dec 2026): one passage per read, carrying
   its credit, so the chat names the article and where it is from
   ("pfa site to cite credits everywhere"). The summary and key points are
   PFA's own words; the article is read at Today's Veterinary Practice. */
function vetReadPassages(html) {
  const out = [];
  const re = /<li class="vr" id="(v-[a-z0-9-]+)" data-subject="([^"]+)">([\s\S]*?)<\/li>\s*(?=<li class="vrs?(?:__group)?"|<\/ol>)/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const body = m[3];
    const title = plain((/<h3 class="vr__title">([\s\S]*?)<\/h3>/.exec(body) || [])[1] || '');
    const by = plain((/<p class="vr__by">([\s\S]*?)<\/p>/.exec(body) || [])[1] || '');
    const sum = plain((/<p class="vr__sum">([\s\S]*?)<\/p>/.exec(body) || [])[1] || '');
    const issue = plain((/<p class="vr__src[^"]*"><b>[\s\S]*?<\/b><span>([\s\S]*?)<\/span>/.exec(body) || [])[1] || '');
    const pts = [...body.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((x) => plain(x[1])).join(' ');
    /* what a reader would ask, as the page asks it (25 Dec 2026) */
    const asks = plain((/<h2 class="vr__q">([\s\S]*?)<\/h2>/.exec(body) || [])[1] || '');
    if (!title) continue;
    out.push({ t: 'Vet reads', u: `vet-reads.html#${m[1]}`, h: title,
      x: `${asks} "${title}", ${by.replace(/^By /, 'by ')}, from Today's Veterinary Practice (${issue}), summarised by PFA: ${sum} ${pts} The full article is read at Today's Veterinary Practice; follow your own vet.` });
  }
  return out;
}

const { PARTNER_PAGES } = require('../lib/site-visibility');

function build() {
  const docs = [];
  const pages = [];
  const labels = labelsOf();
  for (const file of SEARCH.publicPages()) {
    /* A channel partner's service is not the chat's to suggest (19 Dec 2026):
       it can be switched off in the panel at any moment, and the chat's
       index is made when the site is built. Site search does list it, and
       leaves it out while it is off. */
    if (PARTNER_PAGES.includes(file.replace(/\.html$/, ''))) continue;
    const html = fs.readFileSync(path.join(ROOT, file), 'utf8');
    if (/<meta name="robots" content="noindex/i.test(html)) continue;
    const title = plain((/<title>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || file).replace(/\s*[|\u00b7]\s*People for Animals\s*$/i, '');
    const desc = plain((/<meta name="description" content="([^"]*)"/i.exec(html) || [])[1] || '');
    if (file !== 'index.html') pages.push({ u: file, t: title, l: labels[file] || '', d: desc });
    const seen = new Set();
    const own = file === 'articles.html' ? articlePassages(html) : file === 'vet-reads.html' ? vetReadPassages(html) : [];
    for (const p of passages(html)) {
      if (seen.has(p.x)) continue;
      seen.add(p.x);
      /* the collection's tiles come one clean passage each (below), not run together */
      if (own.length && /Read it in .*opens in a new tab/.test(p.x)) continue;
      if (file === 'vet-reads.html' && /Read the full article/.test(p.x)) continue;
      docs.push({ t: file === 'index.html' ? 'Home' : title, u: file, h: p.h, x: p.x });
    }
    for (const d of own) docs.push(d);
    /* the footer on every page carries where PFA is and how to reach it; as
       a passage of its own, so the chat can answer "Maneka ma'am's contact"
       or "PFA's phone number" in one line (12 Dec 2026) */
    if (file === 'index.html') {
      const foot = /<address class="pfa-footer__where" id="contact">([\s\S]*?)<\/address>/.exec(html);
      if (foot) {
        const txt = plain(foot[1].replace(/<\/div>/g, '. ')).replace(/\s*\u00b7\s*/g, ' or ').replace(/\s+\./g, '.').replace(/\.\s*\./g, '.').replace(/\s+/g, ' ').trim();
        docs.push({ t: 'Contact People for Animals', u: 'index.html#contact', h: "Contact: PFA's head office and Smt. Maneka Sanjay Gandhi's office",
          x: `People for Animals' head office, which is also the office of its founder Smt. Maneka Sanjay Gandhi, and the address, phones and email for both: ${txt}` });
      }
    }
    /* a very ill animal (owner, 12 Dec 2026: "very ill dog should suggest to
       take to vet"): the Academy's sixty-second check, under a heading in
       the words people use, so the chat finds it for "very ill dog", "my
       cat is vomiting" or "dog not eating" rather than a lesson on snakes */
    if (file === 'academy.html') {
      const g2 = /<details class="qa" id="g2"[\s\S]*?<\/details>/.exec(html);
      if (g2) {
        const txt = plain(g2[0]).replace(/\s+/g, ' ').trim().slice(0, 1400);
        docs.push({ t: 'Academy: is it an emergency?', u: 'academy.html#g2', h: 'A very ill or sick animal (dying, vomiting, diarrhoea, not eating, collapsed, weak, fever, fitting, struggling to breathe): take it to a vet now',
          x: 'A very ill animal needs a vet today, and at once if it has collapsed, is struggling to breathe, is fitting or bleeding, or its gums are pale, blue or brick red. Until the vet: nothing by mouth if it is vomiting, drowsy or fitting; no human painkillers (paracetamol, ibuprofen); never make it vomit or give salt. For a vet or a PFA unit near you, use Find help near me. ' + txt });
      }
    }
  }
  /* a unit's own page, made by the unit (units/khamgaon.html, owner 30 Nov
     2026: "everytime an update goes, chat should know of it"): its words,
     under its own name, like any page of the site. The pages built from the
     units list say only what the list says, which the chat has already. */
  const OWN = (html) => require('./build-unit-pages.js').OWN.test(html);
  const unitDir = path.join(ROOT, 'units');
  for (const f of (fs.existsSync(unitDir) ? fs.readdirSync(unitDir) : []).filter((x) => x.endsWith('.html')).sort()) {
    const html = fs.readFileSync(path.join(unitDir, f), 'utf8');
    if (!OWN(html)) continue;
    const file = 'units/' + f;
    const title = plain((/<title>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || file).split(/\s+\|\s+/)[0];
    const desc = plain((/<meta name="description" content="([^"]*)"/i.exec(html) || [])[1] || '');
    pages.push({ u: file, t: title, l: '', d: desc });
    const seen = new Set();
    for (const p of passages(html)) {
      if (seen.has(p.x)) continue;
      seen.add(p.x);
      docs.push({ t: title, u: file, h: p.h, x: p.x });
    }
  }
  for (const d of fromData()) docs.push(d);
  return { generatedFrom: 'the public pages and the data they are drawn from (scripts/build-answer-index.js)', pages, passages: docs };
}

/* What some pages draw in the browser from their data, and the membership
   tiers the form offers (22 Nov 2026, owner: "enrich the knowledge base of
   the bot so that it is able to answer each and every answer known to it
   correctly from the website"). Each as the page shows it, under its page. */
function fromData() {
  const out = [];
  const read = (f) => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8')); } catch (_) { return null; } };
  const day = (iso) => { const d = new Date(String(iso || '') + 'T00:00:00Z'); return isNaN(d) ? '' : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }); };
  const rupees = (n) => '\u20b9' + String(Math.round(Number(n) || 0));
  const add = (t, u, h, x) => { x = decode(String(x || '')).replace(/\s+/g, ' ').trim(); if (x.length >= 30) out.push({ t, u, h: decode(String(h || '')).trim(), x }); };
  /* membership: the tiers, their price and kit (lib/payment.js) */
  try {
    const src = fs.readFileSync(path.join(ROOT, 'lib/payment.js'), 'utf8');
    const block = /const MEMBERSHIP_TIERS = (\{[\s\S]*?\n\});/.exec(src);
    const tiers = block ? Function(`return ${block[1]}`)() : {};
    const names = Object.values(tiers).map((t) => `${t.label.replace(/ membership$/, '')} ${rupees(t.amount)}`);
    if (names.length) add('Get involved', 'get-involved.html#membership', 'Membership fees: how much is each membership', `The memberships and what each costs: ${names.join(', ')}. Every member gets a membership card; the kit depends on the membership.`);
    for (const t of Object.values(tiers)) add('Get involved', 'get-involved.html#membership', `${t.label}: price and kit`, `${t.label} costs ${rupees(t.amount)}.${t.kit.length ? ` It comes with ${t.kit.map((k) => k.replace(/^(A|An|The) /, (m) => m.toLowerCase())).join(', ')}.` : ' It comes with the membership card.'}`);
  } catch (_) { /* the form still says it */ }
  /* events */
  const ev = read('data/events.json');
  for (const e of (ev && ev.events) || []) add('Events', 'events.html', e.title, `${e.title}: ${[day(e.date), e.city].filter(Boolean).join(', ')}. ${e.note || ''}`);
  /* the newsroom */
  const nr = read('data/newsroom.json');
  for (const n of (nr && nr.stories) || []) add('Newsroom', 'newsroom.html', n.title, `${n.dek || n.title}${n.date ? ` (${[day(n.date), n.place].filter(Boolean).join(', ')})` : ''}`);
  /* a story written in full, paragraph by paragraph */
  for (const n of (nr && nr.stories) || []) {
    if (!n.story) continue;
    for (const p of n.story.paragraphs || []) add('Newsroom', 'newsroom.html', n.story.headline, p);
    if (n.story.aside) add('Newsroom', 'newsroom.html', `${n.story.headline}: ${n.story.aside.title}`, n.story.aside.items.join(' '));
  }
  /* where to see a vet: each under the words people ask in, so the writer
     (lib/assist.js) finds it for "24 hour animal hospital" or a night
     emergency, and says whose words they are (24 Dec 2026) */
  try {
    const V = require('./build-vet-care.js');
    const list = V.read();
    const note = 'PFA does not run it, takes no money for listing it and does not recommend one vet or hospital over another.';
    for (const e of list) {
      if (e.kind === 'hospital') add('See a vet', 'units.html#see-a-vet', `Emergency vet, animal hospital open 24 hours day and night, ambulance, in ${e.city}, ${e.state}: ${e.name}`,
        `${e.name} is an animal hospital in ${e.where}, ${e.state}. By its own website it takes emergencies 24 hours, day and night, has an ambulance and keeps animals who need to stay in. Phone ${e.phoneShown}. Address: ${e.address}. Call before you go and ask about fees and whether street animals are treated. ${note} Details read on ${V.day(e.checked)}.`);
      else if (e.kind === 'ambulance') add('See a vet', 'units.html#see-a-vet', `Animal ambulance in ${e.city} for a sick or injured street dog or animal: ${e.name}`,
        `${e.name} is an animal ambulance in ${e.where}. By its own Instagram page it is for sick and injured street animals. Phone ${e.phoneShown}. Its hours and charges are not known: ask when you call. ${note} Details read on ${V.day(e.checked)}.`);
      else add('See a vet', 'units.html#see-a-vet', `Online vet, video call with a vet or doctor from anywhere in India, day and night: ${e.name}`,
        `${e.name} is an online service: ${e.line} Its website is ${e.site.replace(/^https:\/\/(www\.)?/, '').replace(/\/$/, '')}. A badly hurt animal needs a clinic, not a video call. ${note} Details read on ${V.day(e.checked)}.`);
    }
    const cities = [...new Set(list.filter((e) => e.kind === 'hospital').map((e) => e.city))];
    add('See a vet', 'units.html#see-a-vet', 'Which vets, animal hospitals, clinics or animal ambulances does PFA list or recommend',
      `This website lists ${list.map((e) => `${e.name} (${e.kind === 'online' ? 'online, anywhere in India' : `animal ${e.kind}, ${e.city}`})`).join(', ')}. The only ${cities.length === 1 ? 'city' : 'cities'} with a hospital on the list ${cities.length === 1 ? 'is' : 'are'} ${cities.join(', ')}; elsewhere, a PFA unit near you can tell you which vet to go to. It is a list, not a recommendation or an advertisement.`);
  } catch (e) { if (e && !/ENOENT/.test(String(e.code))) throw e; }
  /* the films PFA put on The Wall */
  const wf = read('data/wall-films.json');
  for (const f of (wf && wf.films) || []) add('The Wall', 'wall.html#longform', `Film on The Wall: ${f.title}`, `"${f.title}" is a film on The Wall, PFA's community film wall, by ${f.credit}. ${f.line || ''} It plays on the page.`);
  /* the library */
  const lib = read('data/library.json');
  /* the short names people use for the Acts ("the PCA Act") */
  const shortName = (t) => (/Prevention of Cruelty to Animals Act/i.test(t) ? ' (the PCA Act)' : /Wild ?life \(?Protection\)? Act/i.test(t) ? ' (the WPA)' : '');
  for (const b of (lib && lib.items) || []) add('Library', 'library.html', b.title + shortName(b.title), `${b.title}${shortName(b.title)}${b.kind ? ` (${b.kind})` : ''}: ${b.blurb || ''}`);
  /* what a company can fund */
  const csr = read('data/csr-projects.json');
  for (const c of (csr && csr.projects) || []) add('CSR', 'csr.html', `${c.name}: what it costs to fund`, `${c.name} costs ${rupees(c.price)} for a company to fund. ${c.pitch || ''}${c.what ? ` What it is: ${c.what}.` : ''}${c.time ? ` For: ${c.time}.` : ''}`);
  /* care guides */
  const mn = read('data/med-notes.json');
  for (const n of (mn && mn.notes) || []) {
    /* a guide with its own page (rabies.html) is answered with that page */
    const at = /^[a-z0-9-]+\.html$/.test(String(n.page || '')) ? n.page : `pet-health.html#note=pfa-${n.id}`;
    add('Care Guides', at, n.title, `${n.title}: ${n.summary || ''}${n.credit ? ` Written by ${n.credit}.` : ''}`);
    /* what the guide itself says, as its own points (the PDF is not read here) */
    for (const x of Array.isArray(n.points) ? n.points : []) add('Care Guides', at, n.title, x);
  }
  return out;
}

function json(data) { return JSON.stringify(data) + '\n'; }

if (require.main === module) {
  const next = json(build());
  if (process.argv.includes('--check')) {
    const now = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
    if (now !== next) { console.error('assets/assistant-answers.json is out of date: run node scripts/build-answer-index.js'); process.exit(1); }
    console.log('assets/assistant-answers.json is current.');
  } else {
    fs.writeFileSync(OUT, next);
    console.log(`Wrote assets/assistant-answers.json: ${JSON.parse(next).passages.length} passages.`);
  }
}

module.exports = { build, passages, vetReadPassages, OUT };
