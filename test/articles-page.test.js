'use strict';

/* Learn: Articles, "The Animal Papers" (owner, 10 Dec 2026: "create new
   section- under learn- add this to articles", then 36 columns, then "article
   page to be cool" from the owner's newspaper design). Smt. Maneka Sanjay
   Gandhi's columns as the papers ran them, each credited to its paper and
   opening on its own page. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const page = read('articles.html');

function open() {
  const d = new JSDOM(page, { url: 'https://pfa.test/articles.html', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = d.window;
  w.matchMedia = () => ({ matches: true });
  w.HTMLElement.prototype.scrollIntoView = function () {};
  const script = [...w.document.querySelectorAll('main script')].map((s) => s.textContent).join('\n');
  w.eval(script);
  return w;
}
const shown = (w) => [...w.document.querySelectorAll('.ap-story')].filter((s) => !s.hidden);

test('all 36 columns, newest first, each naming its subject, paper and day, opening on the paper\'s page', () => {
  const doc = new JSDOM(page).window.document;
  const rows = [...doc.querySelectorAll('.ap-story')].map((li) => ({
    topic: li.getAttribute('data-topic'),
    kicker: li.querySelector('.ap-kicker span').textContent,
    title: li.querySelector('h3 a'),
    paper: li.querySelector('.ap-stamp b').textContent,
    date: li.querySelector('.ap-stamp time').getAttribute('datetime'),
    go: li.querySelector('.ap-go')
  }));
  assert.equal(rows.length, 36);
  assert.equal(new Set(rows.map((r) => r.title.href)).size, 36, 'no column twice');
  for (const href of ['https://garhwalpost.in/plant-based-leather-has-arrived/', 'https://garhwalpost.in/cruel-business-of-artificially-inseminating-cows/', 'https://kathmandupost.com/opinion/2016/12/25/healthy-eating', 'https://www.thestatesman.com/features/the-useful-house-lizard-1498333272.html']) {
    assert.ok(rows.some((r) => r.title.href === href), href);
  }
  assert.deepEqual([...new Set(rows.map((r) => r.paper))].sort(), ['Garhwal Post', 'The Kathmandu Post', 'The Statesman']);
  rows.forEach((r) => {
    assert.equal(r.kicker, r.topic);
    assert.equal(r.go.href, r.title.href);
    assert.equal(r.go.textContent, 'Read it in ' + r.paper + ', opens in a new tab', 'the link names the paper it opens');
    for (const a of [r.title, r.go]) {
      assert.equal(a.getAttribute('target'), '_blank');
      assert.equal(a.getAttribute('rel'), 'noopener');
    }
    assert.match(r.title.href, /^https:\/\/(garhwalpost\.in|kathmandupost\.com|www\.thestatesman\.com)\//);
  });
  const dates = rows.map((r) => r.date);
  assert.deepEqual(dates, dates.slice().sort().reverse(), 'newest first');
  assert.match(page, /Each article belongs to the paper that published it, and is read on its site\./);
  assert.doesNotMatch(page, /[–—]/);
});

test('the front page: masthead, the lead story, three features, each photograph credited and whole', () => {
  const doc = new JSDOM(page).window.document;
  const main = doc.querySelector('main');
  assert.equal(main.querySelectorAll('h1').length, 1);
  assert.equal(main.querySelector('h1').textContent, 'The Animal Papers');
  assert.match(main.querySelector('.ap-note--right').textContent, /Smt\. Maneka Sanjay Gandhi/);
  assert.doesNotMatch(main.textContent, /(^|[^.] )Maneka Gandhi/, 'always Smt.');
  assert.equal(main.querySelector('.ap-lead__title a').href, 'https://garhwalpost.in/as-go-the-elephants-so-go-the-trees/');
  assert.deepEqual([...main.querySelectorAll('.ap-feature h3 a')].map((a) => a.href), [
    'https://garhwalpost.in/how-interesting-are-crows/',
    'https://garhwalpost.in/cruel-business-of-artificially-inseminating-cows/',
    'https://www.thestatesman.com/features/on-the-brink-of-a-crisis-1493800941.html/amp'
  ]);
  const imgs = [...main.querySelectorAll('.ap-photo img')];
  assert.equal(imgs.length, 4);
  imgs.forEach((img) => {
    assert.ok(img.getAttribute('alt'), 'described');
    assert.ok(fs.existsSync(path.join(ROOT, img.getAttribute('src'))), img.getAttribute('src'));
  });
  assert.equal(main.querySelectorAll('.ap-cap').length, 4);
  [...main.querySelectorAll('.ap-cap')].forEach((c) => assert.match(c.textContent, /Photograph: .*Unsplash\.$/));
  /* the crow is a tall picture in a near-square frame: it is set low enough that the tail is not cut */
  assert.match(page, /articles-crow\.webp" alt="[^"]+" loading="lazy" decoding="async" style="object-position:center 72%"/);
  assert.match(page, /\.ap-photo--feature\{aspect-ratio:1\.1\}/);
});

test('house rules: no black grounds, no dash-shaped marks, the title fits its column', () => {
  const css = page.slice(page.indexOf('/* ---------- this page'), page.indexOf('/* ---- phone pass'));
  const onInk = [...css.matchAll(/([^{}]+)\{[^}]*background:var\(--ap-ink\)/g)].map((m) => m[1].trim());
  assert.ok(onInk.every((sel) => / i$/.test(sel)), `only the small square marks are ink, no ground: ${onInk.join(', ')}`);
  assert.match(css, /\.ap-hl\{[^}]*background:var\(--ap-yellow\)/, 'the reverse block is a yellow plate');
  for (const mark of ['.ap-kicker i', '.ap-topic i']) {
    const rule = css.match(new RegExp(mark.replace(/[.]/g, '\\.') + '\\{[^}]*\\}'))[0];
    const w = rule.match(/width:(\d+)px/)[1], h = rule.match(/height:(\d+)px/)[1];
    assert.equal(w, h, `${mark} is a square, not a dash`);
  }
  assert.match(css, /\.ap-h1\{font-size:clamp\(60px,calc\(11\.4vw - 52px\),118px\)!important;/);
  assert.match(css, /\.ap-h1\{font-size:calc\(12vw - 38px\)!important\}/);
  assert.match(css, /\.ap-h1\{font-size:calc\(12\.9vw - 5px\)!important;/);
  for (const f of ['400-normal', '400-italic', '600-normal', '700-normal']) {
    assert.ok(fs.existsSync(path.join(ROOT, `fonts/newsreader-latin-${f}.woff2`)), f);
  }
  assert.ok(fs.existsSync(path.join(ROOT, 'fonts/OFL-Newsreader.txt')), 'the font licence travels with it');
});

test('six show first; a bar, the index, the subject list or a search shows all of its own, and clears', () => {
  const w = open();
  const doc = w.document;
  const count = () => doc.getElementById('ap-count').textContent;
  const more = doc.querySelector('.ap-morebtn');
  assert.equal(shown(w).length, 6);
  assert.equal(more.hidden, false);
  assert.equal(count(), '36 articles · All subjects');
  doc.querySelector('.ap-plate[data-topic="Birds"]').click();
  assert.equal(shown(w).length, 4);
  assert.ok(shown(w).every((s) => s.getAttribute('data-topic') === 'Birds'));
  assert.equal(count(), '4 articles · Birds');
  assert.equal(more.hidden, true);
  assert.equal(doc.querySelector('.ap-plate[data-topic="Birds"]').getAttribute('aria-pressed'), 'true');
  doc.querySelector('.ap-index__list button[data-topic="Coexistence"]').click();
  assert.equal(count(), '1 article · Coexistence');
  doc.querySelector('.ap-clear').click();
  assert.equal(shown(w).length, 6);
  const q = doc.getElementById('ap-q');
  q.value = 'honey'; q.dispatchEvent(new w.Event('input'));
  assert.equal(shown(w).length, 1);
  q.value = 'zzzz'; q.dispatchEvent(new w.Event('input'));
  assert.equal(shown(w).length, 0);
  assert.equal(doc.querySelector('.ap-empty').hidden, false);
  doc.querySelector('.ap-clear').click();
  more.click();
  assert.equal(shown(w).length, 36);
  assert.equal(more.hidden, true);
  for (const [, topic, n] of page.matchAll(/<button type="button" data-topic="([^"]+)"><span>[^<]+<\/span><i><\/i><b>(\d+)<\/b><\/button>/g)) {
    assert.equal(page.split('<li class="ap-story" data-topic="' + topic + '"').length - 1, Number(n), topic);
  }
});

test('it is under Learn, in the header and the footer, after the Resources library', () => {
  assert.match(read('assets/chrome-header.html'), /\{\{CURRENT:library\.html\|Resources library\}\}\n\s*\{\{CURRENT:articles\.html\|Articles\}\}/);
  assert.match(read('assets/chrome-footer.html'), /<li><a href="library\.html">Resources library<\/a><\/li>\n\s*<li><a href="articles\.html">Articles<\/a><\/li>/);
  assert.match(read('scripts/sync-chrome.js'), /'articles\.html':\s+\{ current: 'articles\.html',\s+group: 'laws\.html'/);
  assert.match(read('index.html'), /<a href="articles\.html" data-nav="articles\.html">Articles<\/a>/, 'every page carries it');
});

/* The press (owner, 10 Dec 2026: "have this refined animation, make it
   better. when loading the articles page"): a WebGL run of newsprint that
   stops as the page. */
test('the press runs once a visit, only where it can, and never hides the page for long', () => {
  const head = page.slice(0, page.indexOf('</head>'));
  const first = head.match(/<script id="ap-press-first">([\s\S]*?)<\/script>/);
  assert.ok(first, 'decided in the head, before anything is drawn');
  for (const cond of [/prefers-reduced-motion: reduce/, /!location\.hash/, /'WebGLRenderingContext' in window/, /saveData/, /sessionStorage\.getItem\('pfa-press'\) !== 'seen'/]) {
    assert.match(first[1], cond);
  }
  assert.match(first[1], /setTimeout\(function \(\) \{ document\.documentElement\.classList\.remove\('ap-pressing'\); \}, 9000\)/, 'a safety net if the script never runs');
  assert.match(page, /sessionStorage\.setItem\('pfa-press', 'seen'\)/);
  assert.match(page, /var RUN = 4300, LIFT = 560;/, 'about four seconds, then it lifts away');
  assert.match(page, /addEventListener\('wheel', skip/);
  assert.match(page, /e\.key === 'Escape'/);
  assert.match(page, /<button class="ap-press__skip" type="button">Skip<\/button>/);
  assert.match(page, /webglcontextlost/);
  /* lit in the page's paper, never on black (no black grounds, 15 Sep 2026) */
  assert.match(page, /\.ap-press\{[^}]*background:radial-gradient\(ellipse at 50% 42%,#f6f3ee 0%,#eeeae3 48%,#d9d2c5 100%\)/);
  assert.match(page, /gl\.clearColor\(0, 0, 0, 0\)/);
  /* the sheet is this page, in its own words: Smt., and the yellow plate */
  assert.match(page, /'SMT\. MANEKA SANJAY GANDHI'/);
  assert.match(page, /t\.fillStyle = '#d4c348'; t\.fillRect\(55, 420, 720, 160\)/);
  assert.doesNotMatch(page, /MANEKA GANDHI'/);
});

test('with no press to run (jsdom has no WebGL), the page is simply there', () => {
  const w = open();
  const doc = w.document;
  assert.equal(doc.getElementById('ap-press').hidden, true);
  assert.equal(doc.documentElement.classList.contains('ap-pressing'), false);
  assert.equal(doc.querySelector('.ap-replay').hidden, true, 'no replay without WebGL');
  assert.ok([...doc.querySelectorAll('main > section')].every((s) => !s.inert));
});
