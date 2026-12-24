'use strict';

/* The newsroom front page (owner, 17 Sep 2026, from a magazine reference):
   a nameplate, a front page of up to four stories and desks for the rest,
   written into newsroom.html from data/newsroom.json by
   scripts/build-newsroom.js. Every story is something that happened, with
   the page that carries it. Held here: the data, the page, the links, the
   shape as the list grows, and Case 001's record, which stays word for word. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const B = require('../scripts/build-newsroom.js');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const DATA = JSON.parse(read('data/newsroom.json'));
const doc = (html) => new JSDOM(html).window.document;

test('the data is valid, and newsroom.html carries exactly what it says', () => {
  assert.deepEqual(B.validate(DATA), []);
  const page = read('newsroom.html');
  assert.equal(B.render(page, DATA), page, 'newsroom.html is out of date: run node scripts/build-newsroom.js');
});

test('the build never looks at today, so its check gives the same answer every day', () => {
  assert.doesNotMatch(read('scripts/build-newsroom.js'), /Date\.now\(|new Date\(\s*\)/);
});

test('the featured stories are the ones marked for it, in order, one shown at a time under its tabs', () => {
  const d = doc(read('newsroom.html'));
  const marked = DATA.stories.filter((s) => s.front).sort((a, b) => a.front - b.front);
  const tiles = [...d.querySelectorAll('.nr-features .nr-feature')];
  assert.equal(tiles.length, marked.length);
  tiles.forEach((tile, i) => {
    const st = marked[i];
    assert.equal(tile.querySelector('.nr-feature__title').textContent, st.title);
    assert.equal(tile.querySelector('a.nr-btn').getAttribute('href'), st.link && st.link.href === '#case-001' ? '#case-001' : `#s-${st.slug}`);
    assert.equal(tile.querySelector('time').getAttribute('datetime'), st.date);
    const img = tile.querySelector('img');
    assert.equal(img.getAttribute('alt'), st.image.alt);
    assert.match(img.getAttribute('onerror'), /closest\('\[data-shot\]'\)/, 'a photograph that fails leaves the story set in type');
    assert.equal(tile.hidden, i > 0, 'one at a time, the first shown');
  });
  const tabs = [...d.querySelectorAll('.nr-ftabs .nr-ftab')];
  assert.equal(tabs.length, marked.length, 'a tab for each');
  assert.equal(tabs[0].getAttribute('aria-pressed'), 'true');
  assert.equal(d.getElementById('front-title').textContent, 'Top stories');
  /* Latest and leading: the three newest besides the first featured story */
  const briefs = [...d.querySelectorAll('.nr-briefs .nr-brief__title')].map((n) => n.textContent);
  const newest = B.newestFirst(DATA.stories).filter((s) => s.slug !== marked[0].slug).slice(0, 3).map((s) => s.title);
  assert.deepEqual(briefs, newest);
  assert.equal(d.querySelector('.nr-all').getAttribute('href'), '#articles');
});

test('the archive carries every story once, newest first, six shown and the rest under + more', () => {
  const d = doc(read('newsroom.html'));
  const cards = [...d.querySelectorAll('#nrCards .nr-card')];
  assert.equal(cards.length, DATA.stories.length, 'every story appears once');
  assert.deepEqual(cards.map((c) => c.id), B.newestFirst(DATA.stories).map((s) => `s-${s.slug}`), 'newest first, each under its own anchor');
  const dates = cards.map((c) => c.getAttribute('data-date'));
  assert.deepEqual(dates, [...dates].sort().reverse());
  assert.ok(cards.every((c) => B.CATS.includes(c.getAttribute('data-cat'))), 'each under one of the filters');
  const filters = [...d.querySelectorAll('.nr-filter')].map((b) => b.getAttribute('data-filter'));
  assert.deepEqual(filters, ['All'].concat(B.CATS.filter((c) => cards.some((x) => x.getAttribute('data-cat') === c))));
  assert.equal(d.getElementById('nrCards').getAttribute('data-shown'), String(B.SHOWN));
  if (cards.length > B.SHOWN) assert.equal(d.getElementById('nrMore').textContent, `${cards.length - B.SHOWN} more stories`);
  assert.ok(d.querySelector('#nrMore svg.nr-plus'), 'the plus drawn, not typed');
  assert.equal(d.querySelector('.nr-count').textContent, `${DATA.stories.length} stories on the record`);
});

test('every link the script writes lands on a page and an anchor that exist', () => {
  const html = read('newsroom.html');
  const links = [...doc(html).querySelectorAll('.nr a[href]')].map((a) => a.getAttribute('href'));
  assert.ok(links.length >= DATA.stories.length);
  for (const href of links) {
    if (/^https:\/\//.test(href)) continue; /* a press report, checked by validate() */
    const [file, id] = href.split('#');
    const target = file ? read(file) : html;
    if (id) assert.ok(target.includes(`id="${id}"`), `${href} lands nowhere`);
  }
});

test('Case 001 is still carried word for word, under its own heading, and the front page leads to it', () => {
  const html = read('newsroom.html');
  for (const words of [
    'Removed for a&nbsp;VIP visit.<br>Returned by a&nbsp;city.',
    'PEC had 35 community dogs picked up before the Prime Minister&rsquo;s visit, then declined their return. Four offices, one protest, six states: the director cleared every single one.',
    'Won under the Animal Birth Control Rules, 2023: community dogs return to the locality they came from.',
    '<span>Filed 8 August 2026</span><span>Chandigarh</span><span>Resolved</span>'
  ]) assert.ok(html.includes(words), `Case 001 lost: ${words.slice(0, 50)}`);
  const d = doc(html);
  assert.equal(d.querySelectorAll('#case-001 .row').length, 4, 'the four steps of the case');
  assert.ok(d.querySelector('.nr-features a[href="#case-001"]'), 'its featured story leads to the file');
  assert.ok(d.getElementById('case-file').compareDocumentPosition(d.getElementById('case-001')) & 4, 'the heading comes before the record');
  assert.equal(d.querySelectorAll('main form').length, 0, 'the newsroom still carries no form');
});

test('as the newsroom grows or shrinks, the page keeps its shape', () => {
  const page = read('newsroom.html');
  const base = DATA.stories.find((s) => s.desk === 'cinekind' && /^media\//.test(s.image.src));
  const many = Array.from({ length: 12 }, (_, i) => ({ ...base, slug: `story-${String(i + 1).padStart(2, '0')}`, title: `Story ${i + 1}`, date: `2027-${String(i + 1).padStart(2, '0')}-01`, front: undefined }));
  const grown = doc(B.render(page, { stories: many }));
  assert.equal(grown.querySelector('.nr-features').getAttribute('data-count'), '4');
  assert.deepEqual([...grown.querySelectorAll('.nr-feature__title')].map((n) => n.textContent), ['Story 12', 'Story 11', 'Story 10', 'Story 9'], 'with none marked, the four newest lead');
  assert.equal(grown.querySelectorAll('.nr-card').length, 12);
  assert.equal(grown.getElementById('nrMore').textContent, '6 more stories');
  for (const n of [1, 2, 3]) {
    const small = doc(B.render(page, { stories: many.slice(0, n) }));
    assert.equal(small.querySelector('.nr-features').getAttribute('data-count'), String(n));
    assert.equal(small.querySelectorAll('.nr-ftabs').length, n > 1 ? 1 : 0, 'tabs only when there is a choice');
    assert.equal(small.querySelectorAll('.nr-card').length, n);
    assert.equal(small.getElementById('nrMore'), null, 'nothing to open under + more');
    assert.equal(small.querySelectorAll('.nr-leading').length, n > 1 ? 1 : 0);
  }
  const none = doc(B.render(page, { stories: [] }));
  assert.equal(none.querySelector('.nr-features'), null);
  assert.equal(none.getElementById('articles'), null);
  assert.ok(none.getElementById('case-001') && none.getElementById('nrTitle'), 'with no stories, the nameplate and the case record still stand');
});

test('bad data is refused with the story and the field, before it can reach the page', () => {
  const good = DATA.stories.find((s) => s.desk === 'cinekind' && /^media\//.test(s.image.src));
  const cases = [
    [{ ...good, slug: 'X' }, /slug must be/],
    [{ ...good, desk: 'gossip' }, /desk must be one of/],
    [{ ...good, date: '2025-13-01' }, /real date/],
    [{ ...good, title: 'x'.repeat(91) }, /at most 90/],
    [{ ...good, front: 5 }, /front must be/],
    [{ ...good, link: { href: 'nowhere.html', label: 'x' } }, /not a page on this site/],
    [{ ...good, link: { href: 'achievements.html#rec-999999', label: 'x' } }, /no #rec-999999/],
    [{ ...good, desk: 'policy' }, /desk must be one of/],
    [{ ...good, desk: 'law' }, /desk must be one of/],
    [{ ...good, link: { href: 'https://example.com/report', label: 'x' } }, /only a "work" story may link/],
    [{ ...good, link: { href: 'javascript:alert(1)', label: 'x' } }, /must be a page on this site/],
    [{ ...good, image: { src: 'https://example.com/a.jpg', alt: 'x' } }, /img-src/],
    [{ ...good, image: { src: 'img/nowhere.webp', alt: 'x' } }, /not on disk/],
    [{ ...good, dek: 'Mumbai \u2014 at last' }, /em dash/],
    [{ ...good, image: undefined }, /every story carries a photograph/],
    [{ ...good, print: 'Reported in print' }, /only a "work" story may be one reported in print/],
    [{ ...good, desk: 'work', print: 'Reported in print' }, /has no link; give one or the other/],
    [{ ...good, desk: 'work', link: undefined, print: ' ' }, /must name the paper/]
  ];
  for (const [st, why] of cases) {
    const problems = B.validate({ stories: [st] });
    assert.ok(problems.some((p) => why.test(p)), `expected ${why}, got ${JSON.stringify(problems)}`);
    assert.ok(problems.every((p) => /^story 1/.test(p)), 'each problem names the story');
  }
  assert.ok(B.validate({ stories: [good, { ...good }] }).some((p) => /used twice/.test(p)));
  assert.ok(B.validate({ stories: [{ ...good, front: 1 }, { ...good, slug: 'another-story', front: 1 }] }).some((p) => /front 1 is used twice/.test(p)));
});

test('a story of PFA work links to the press report it comes from, in a new tab', () => {
  const work = DATA.stories.filter((s) => s.desk === 'work' && !s.print);
  assert.ok(work.length >= 1, 'the newsroom carries PFA work for animals');
  const d = doc(read('newsroom.html'));
  for (const st of work) {
    assert.match(st.link.href, /^https:\/\//);
    /* a story with its reel opens here to play it; the post is linked in the panel */
    if (st.reel) {
      assert.equal(JSON.parse(d.getElementById('nrData').textContent)[st.slug].href, st.link.href);
      continue;
    }
    const a = [...d.querySelectorAll('a')].find((n) => n.getAttribute('href') === st.link.href);
    assert.ok(a, `${st.slug} is not on the page`);
    assert.equal(a.getAttribute('target'), '_blank');
    assert.match(a.getAttribute('rel'), /noopener/);
  }
  assert.equal(DATA.stories.filter((s) => s.desk === 'policy' || s.desk === 'law').length, 0, 'policy and law are not newsroom stories');
});

/* Owner, 26 Nov 2026, a newspaper clipping: "add this under news". A story
   reported only in print names the paper where the link would be, and its
   headline links nowhere. */
test('a story reported in print, written in full: its card leads to the story on this page, with the clipping', () => {
  /* owner, 29 Nov 2026: "add this to the newsroom, with this supporting
     image. write like a proper times article" */
  const st = DATA.stories.find((s) => s.slug === 'kanpur-puppy-cruelty-arrest');
  assert.ok(st && st.desk === 'work' && st.print && !st.link && st.story);
  const d = doc(read('newsroom.html'));
  const h = [...d.querySelectorAll('.nr-card__title')].find((n) => n.textContent === st.title);
  assert.ok(h, 'in the archive');
  const go = h.closest('.nr-card').querySelector('.nr-card__go');
  assert.equal(go.getAttribute('href'), '#story-kanpur-puppy-cruelty-arrest', 'it leads to the story in full');
  assert.equal(go.textContent, 'Read the story');
  assert.equal(h.closest('.nr-card').id, 's-kanpur-puppy-cruelty-arrest');
  const art = d.getElementById('story-kanpur-puppy-cruelty-arrest');
  assert.ok(art && art.closest('#in-full'), 'set under the archive, opened in the story panel');
  assert.equal(art.querySelector('.nr-story__title').textContent, st.story.headline);
  assert.equal(art.querySelector('.nr-story__dek').textContent, st.dek);
  assert.equal(art.querySelector('.nr-story__by').textContent, st.story.byline);
  const paras = [...art.querySelectorAll('.nr-story__copy > p:not(.nr-story__next)')];
  assert.equal(paras.length, st.story.paragraphs.length, 'every paragraph');
  assert.match(paras[0].textContent, /^KANPUR: A young man/, 'opens on its dateline');
  const img = art.querySelector('.nr-story__fig img');
  assert.equal(img.getAttribute('src'), 'img/newsroom-kanpur-puppy-clipping.webp');
  assert.ok(fs.existsSync(path.join(ROOT, 'img/newsroom-kanpur-puppy-clipping.webp')));
  assert.equal(img.closest('a').getAttribute('href'), img.getAttribute('src'), 'the clipping opens at full size');
  assert.ok(art.querySelector('.nr-story__box h5').textContent === 'What the law says');
  assert.deepEqual([...art.querySelectorAll('.nr-story__next a')].map((a) => a.getAttribute('href')), ['report.html', 'laws.html']);
  assert.ok(art.closest('#articles'), 'within Articles');
  assert.deepEqual(B.validate({ stories: [st] }), []);
  /* a story in full that leaves out what a newspaper needs is refused */
  const bad = JSON.parse(JSON.stringify(st));
  bad.story.paragraphs = ['One.'];
  bad.story.figure.src = 'img/not-there.webp';
  const said = B.validate({ stories: [bad] }).join(' ');
  assert.match(said, /at least three paragraphs/);
  assert.match(said, /not on disk/);
});

/* Owner, 27 Nov 2026: "if no photo, it looks odd. there cannot be any place
   where a photo is needed and it isnt there". Every story carries one, and a
   photograph that cannot be had leaves the story set in type. Owner, 29 Nov
   2026: "cannot have same image for multiple posts whatsoever": no stand-in
   photograph shared between stories, and no picture on two of them. */
test('every story carries a photograph of its own, never one another story has, and a failed one leaves it set in type', () => {
  assert.ok(DATA.stories.every((s) => s.image && s.image.src && s.image.alt), 'every story has a photograph and says what it shows');
  const pics = DATA.stories.flatMap((s) => [s.image.src].concat(s.story ? [s.story.figure.src] : [])).map((x) => x.toLowerCase());
  assert.equal(new Set(pics).size, pics.length, 'no picture on two stories');
  const d = doc(read('newsroom.html'));
  assert.equal(d.querySelectorAll('.nr-tile--text, .nr-card__type').length, 0, 'nothing set in type in place of a photograph');
  /* a story's picture may be shown where the story is (its card, its tab,
     Latest and leading), and never for another story */
  const owner = new Map();
  for (const img of d.querySelectorAll('.nr img')) {
    const fig = img.closest('[data-for]');
    const slug = fig ? fig.getAttribute('data-for') : (img.closest('.nr-story') || {}).id;
    assert.ok(slug, `${img.getAttribute('src')} belongs to a story`);
    const src = img.getAttribute('src');
    if (owner.has(src)) assert.equal(owner.get(src), slug, `${src} on two stories`);
    owner.set(src, slug);
    assert.doesNotMatch(img.getAttribute('onerror') || '', /og-default/, 'no stand-in photograph');
    assert.match(img.getAttribute('onerror') || '', /setAttribute\('data-noimg',''\)/);
  }
  /* the build refuses a second story with the same picture */
  const one = DATA.stories[1];
  const twin = { ...JSON.parse(JSON.stringify(DATA.stories[2])), slug: 'a-twin-story', front: undefined, image: { ...one.image } };
  assert.match(B.validate({ stories: [one, twin] }).join(' '), /is already the picture of .*every story needs a picture of its own/);
});

/* Owner, 29 Nov 2026: "have proper sections within newsroom page.. for
   articles. videos etc". */
test('the newsroom is in the sections of the owner\u2019s design, each named in the desk bar; Videos and Notices from the updates', () => {
  const html = read('newsroom.html');
  const d = doc(html);
  const strap = [...d.querySelectorAll('.nr-desks a')].map((a) => [a.textContent, a.getAttribute('href')]);
  assert.deepEqual(strap, [['Top stories', '#front'], ['All stories', '#articles'], ['Case files', '#case-file'], ['Get involved', '#from-the-ground']]);
  for (const [, href] of strap) assert.ok(d.getElementById(href.slice(1)), `${href} lands`);
  const order = ['nrTitle', 'front', 'from-pfa', 'articles', 'case-file', 'from-the-ground'].map((id) => d.getElementById(id));
  order.slice(1).forEach((el, i) => assert.ok(order[i].compareDocumentPosition(el) & 4, `${el.id} after ${order[i].id}`));
  assert.ok(d.querySelector('.nr-figures').compareDocumentPosition(d.getElementById('from-pfa')) & 4, 'the figures before the updates');
  assert.deepEqual([...d.querySelectorAll('.nr-fig strong')].map((n) => n.textContent), DATA.figures.map((f) => f.n));
  assert.ok(DATA.figures.every((f) => /^\d+$/.test(f.n)), 'numbers with no commas');
  /* the updates from PFA, drawn by assets/updates.js */
  const feed = d.getElementById('from-pfa');
  assert.ok(feed.hasAttribute('data-split') && feed.hasAttribute('hidden'));
  const js = read('assets/updates.js');
  assert.match(js, /part\(list, vids, 'videos', 'Videos', 'video', 'videos'\)/);
  assert.match(js, /part\(list, notes, 'notices', 'Notices', 'notice', 'notices'\)/);
  assert.match(js, /playable\(u\) \|\| framed\(u\) \? vids : notes/, 'anything that can be watched is a video');
  assert.match(js, /all\.closest\('\.upd__part'\)/, '+ More opens only its own section');
  assert.match(js, /nav\.insertBefore\(a, after \? after\.nextSibling : nav\.firstChild\)/, 'Videos and Notices named after Top stories, in the page\'s order');
  assert.ok([...d.querySelectorAll('.nr h2')].length >= 3 && [...d.querySelectorAll('.nr-card__title')].every((h) => h.tagName === 'H3'), 'a section is an h2, a story in it an h3');
  assert.match(html, /\.nr-card__img img\{display:block;width:100%;height:100%;object-fit:contain\}/, 'never cropped');
  assert.match(html, /<script src="assets\/newsroom\.js" defer><\/script>/);
});
