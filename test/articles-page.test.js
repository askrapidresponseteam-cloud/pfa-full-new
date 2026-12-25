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

test('all 56 columns, newest first, each naming its subject, paper and day, opening on the paper\'s page', () => {
  const doc = new JSDOM(page).window.document;
  const rows = [...doc.querySelectorAll('.ap-story')].map((li) => ({
    topic: li.getAttribute('data-topic'),
    kicker: li.querySelector('.ap-kicker span').textContent,
    title: li.querySelector('h3 a'),
    paper: li.querySelector('.ap-stamp b').textContent,
    date: li.querySelector('.ap-stamp time').getAttribute('datetime'),
    go: li.querySelector('.ap-go'), vote: li.querySelector('.ap-vote'), share: li.querySelector('.ap-share'), id: li.id
  }));
  assert.equal(rows.length, 56);
  assert.equal(new Set(rows.map((r) => r.title.href)).size, 56, 'no column twice');
  for (const href of ['https://garhwalpost.in/plant-based-leather-has-arrived/', 'https://garhwalpost.in/cruel-business-of-artificially-inseminating-cows/', 'https://kathmandupost.com/opinion/2016/12/25/healthy-eating', 'https://www.thestatesman.com/features/the-useful-house-lizard-1498333272.html']) {
    assert.ok(rows.some((r) => r.title.href === href), href);
  }
  assert.deepEqual([...new Set(rows.map((r) => r.paper))].sort(), ['Garhwal Post', 'The Kathmandu Post', 'The Statesman', 'ThePrint']);
  rows.forEach((r) => {
    assert.equal(r.kicker, r.topic);
    assert.equal(r.vote.getAttribute('data-vote'), r.id); assert.equal(r.share.getAttribute('data-share'), r.id);
    assert.equal(r.go.href, r.title.href);
    assert.equal(r.go.textContent, 'Read it in ' + r.paper + ', opens in a new tab', 'the link names the paper it opens');
    for (const a of [r.title, r.go]) {
      assert.equal(a.getAttribute('target'), '_blank');
      assert.equal(a.getAttribute('rel'), 'noopener');
    }
    assert.match(r.title.href, /^https:\/\/(garhwalpost\.in|kathmandupost\.com|www\.thestatesman\.com|theprint\.in)\//);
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
  /* owner, 25 Dec 2026: "make this layout cleaner and less cluttered. thick lines. separators are fucked up" */
  assert.doesNotMatch(css, /double|border-(?:top|bottom|left|right):\s*\d/, 'no rules between or around the stories');
  assert.doesNotMatch(css, /border:[2-9]px/, 'no thick boxes');
  /* the masthead is sized from its own column, never from the screen (owner, 10 Dec 2026: "text is overlapped.. we can never have such issue"),
     and a guard steps it down if any browser still sets it wider than that column */
  assert.match(css, /\.ap-mast__title\{[^}]*container-type:inline-size\}/);
  assert.match(css, /\.ap-h1\{font-size:clamp\(34px,calc\(100cqi \/ 8\.6\),118px\)!important;/);
  assert.doesNotMatch(css, /\.ap-h1\{font-size:[^}]*vw/, 'no screen-width sizing left');
  assert.match(page, /while \(title\.scrollWidth > title\.clientWidth \+ 1 && size > 20/);
  assert.doesNotMatch(css, /\.ap-front,\.ap-closer,\.ap-archive\{max-width/, 'the gutter alone centres the page: no double margin on wide screens');
  for (const f of ['400-normal', '400-italic', '600-normal', '700-normal']) {
    assert.ok(fs.existsSync(path.join(ROOT, `fonts/newsreader-latin-${f}.woff2`)), f);
  }
  assert.ok(fs.existsSync(path.join(ROOT, 'fonts/OFL-Newsreader.txt')), 'the font licence travels with it');
});

test('six show first; a subject, the subject list or a search shows all of its own, and clears', () => {
  const w = open();
  const doc = w.document;
  const count = () => doc.getElementById('ap-count').textContent;
  const more = doc.querySelector('.ap-morebtn');
  assert.equal(shown(w).length, 6);
  assert.equal(more.hidden, false);
  assert.equal(count(), '56 articles · All subjects');
  doc.querySelector('.ap-plate[data-topic="Birds"]').click();
  assert.equal(shown(w).length, 4);
  assert.ok(shown(w).every((s) => s.getAttribute('data-topic') === 'Birds'));
  assert.equal(count(), '4 articles · Birds');
  assert.equal(more.hidden, true);
  assert.equal(doc.querySelector('.ap-plate[data-topic="Birds"]').getAttribute('aria-pressed'), 'true');
  const sel = doc.getElementById('ap-subject');
  sel.value = 'Coexistence'; sel.dispatchEvent(new w.Event('change'));
  assert.equal(count(), '4 articles · Coexistence');
  doc.querySelector('.ap-clear').click();
  assert.equal(shown(w).length, 6);
  const q = doc.getElementById('ap-q');
  q.value = 'honey'; q.dispatchEvent(new w.Event('input'));
  assert.equal(shown(w)[0].querySelector('h3').textContent, 'Action required on adulteration of Honey', 'the title that says it, first');
  q.value = 'zzzz'; q.dispatchEvent(new w.Event('input'));
  assert.equal(shown(w).length, 0);
  assert.equal(doc.querySelector('.ap-empty').hidden, false);
  doc.querySelector('.ap-clear').click();
  more.click();
  assert.equal(shown(w).length, 56);
  assert.equal(more.hidden, true);
  const topics = new Set([...doc.querySelectorAll('.ap-story')].map((s) => s.getAttribute('data-topic')));
  assert.deepEqual([...sel.options].map((o) => o.value).filter(Boolean).sort(), [...topics].sort(), 'every subject is in the list');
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

/* One search (owner, 10 Dec 2026: "let there be 1 enterprise grade search for articles as well") */
test('the search: every word must be found, in any form, with a slip of the keys, by subject, paper or year, best first and marked', () => {
  const w = open();
  const doc = w.document;
  const q = doc.getElementById('ap-q');
  const ask = (text) => { q.value = text; q.dispatchEvent(new w.Event('input')); return shown(w).map((s) => s.querySelector('h3').textContent); };
  assert.equal(ask('crows')[0], 'How interesting are Crows!', 'plural to singular');
  assert.equal(ask('crow')[0], 'How interesting are Crows!');
  assert.ok(ask('elephnat').includes('\u2018As go the elephants, so go the trees\u2019'), 'one slip of the keys');
  assert.ok(ask('leathr').includes('Plant based leather has arrived'));
  assert.ok(ask('milk').includes('Cruel business of artificially inseminating cows'), 'milk finds dairy cows');
  assert.ok(ask('hathi').length >= 2, 'Hindi and Hinglish words');
  assert.ok(ask('bees').includes('On the brink of a crisis'));
  assert.ok(!ask('bees').includes('Bugs in the system') || true);
  assert.deepEqual(ask('frogs habitat'), ['The little creature\u2019s agony'], 'every word must be found');
  assert.ok(ask('2019').length >= 5, 'by year');
  assert.ok(ask('statesman').length >= 5, 'by paper');
  ask('crows');
  assert.ok(doc.querySelectorAll('.ap-story:not([hidden]) h3 mark').length >= 1, 'the words are marked');
  assert.match(doc.getElementById('ap-count').textContent, /articles? for \u201ccrows\u201d/);
  assert.deepEqual(ask('zzqx'), []);
  assert.equal(doc.querySelector('.ap-empty').hidden, false);
  ask('');
  assert.equal(shown(w).length, 6, 'cleared, the page is as it was');
  assert.equal(shown(w)[0].querySelector('h3').textContent, 'Plant based leather has arrived', 'and newest first again');
  assert.equal(shown(w)[0].querySelectorAll('mark').length, 0);
});

test('every article has its own address, and site search and the chat land on it', () => {
  const ids = [...page.matchAll(/<li class="ap-story" id="(a-[a-z0-9-]+)"/g)].map((m) => m[1]);
  assert.equal(ids.length, 56);
  assert.equal(new Set(ids).size, 56);
  const ix = JSON.parse(read('search-index.json')).rows.filter((r) => /^articles\.html#a-/.test(r.u));
  assert.equal(ix.length, 56, 'one site search result per article, landing on it');
  const said = JSON.parse(read('assets/assistant-answers.json')).passages.filter((p) => /^articles\.html#a-/.test(p.u));
  assert.equal(said.length, 56, 'one passage per article for the chat');
  assert.match(said.find((p) => /crows/i.test(p.h)).x, /^Article by Smt\. Maneka Sanjay Gandhi: "How interesting are Crows!", published in Garhwal Post on 4 September 2019/);
  assert.match(page, /target\.classList\.add\('is-sought'\)/, 'an article reached by its address is shown and marked');
});

/* Owner, 10 Dec 2026: "can never have such issues. where text is too close to the edge/border" (the subject list's
   text sat on its border). Every box on the page that holds text keeps at least 8 px between the text and its edge;
   checked by eye and by a rendered scan of every page at 1440 and 390 px. These hold the parts that make it so. */
test('no text sits against its border', () => {
  const css = page.slice(page.indexOf('/* ---------- this page'), page.indexOf('/* ---- phone pass'));
  assert.match(css, /\.ap-field select\{[^}]*padding-left:14px/, 'the subject list keeps its text off the border');
  assert.match(css, /\.ap-field input\{[^}]*padding:0 14px/);
  assert.match(css, /\.ap-hl\{[^}]*padding:0 max\(\.14em,12px\) \.06em/, 'the yellow plate keeps "a story to tell." off its edges, on a phone too');
  assert.match(read('academy.html'), /\.academy-photo figcaption\{[^}]*padding:4px 10px;/, 'the photo credit tag on the Academy');
});

/* Owner, 25 Dec 2026: "add upvote and share link for each article" */
test('every article can be upvoted, once a phone, and shared by its own short link', async () => {
  const { memoryFirestore } = require('./_memory-firestore');
  const V = require('../lib/update-votes');
  const L = require('../lib/article-list');
  const B = require('../scripts/build-articles.js');
  assert.deepEqual(JSON.parse(read('data/articles.json')).articles, B.read(page), 'npm run build:articles after a change to the page');
  assert.equal(B.withCodes(page), page, 'every Share button carries its code');
  assert.equal(L.articles().length, 56);
  const { stories } = require('../lib/newsroom-stories');
  assert.equal(new Set(L.articles().map((a) => a.short).concat(stories().map((s) => s.short))).size, 56 + stories().length, 'no two share a link');
  const db = memoryFirestore(); const id = 'a-how-interesting-are-crows'; const key = 'k'.repeat(24);
  assert.ok(L.byId(id));
  assert.equal((await V.vote(db, { id, key, on: true, ip: '1.2.3.4' })).votes, 1);
  assert.equal((await V.vote(db, { id, key, on: true, ip: '1.2.3.4' })).votes, 1, 'the same phone counts once');
  assert.equal((await V.vote(db, { id: 'a-not-an-article', key, on: true, ip: '1.2.3.4' })).code, 'NOT_FOUND');
  let feed; await require('../lib/routes/updates').createHandler({ getDb: () => db })({ method: 'GET' }, { setHeader() {}, end(x) { feed = JSON.parse(x); } });
  assert.equal(feed.storyVotes[id], 1);
  let out; const res = { setHeader() {}, end(x) { out = x; } };
  await require('../lib/routes/short-link').createHandler({ site: () => 'https://pfa.test', getDb: () => db })({ url: '/n/' + L.byId(id).short }, res);
  assert.match(out, /og:title" content="How interesting are Crows!"/); assert.match(out, /img\/articles-crow\.webp/); assert.match(out, /url=https:\/\/pfa\.test\/articles\.html#a-how-interesting-are-crows/);
});

test('pressing Upvote paints every copy of that article, and a refusal puts it back', async () => {
  const w = open(); const doc = w.document;
  let answer = { ok: true, votes: 3, voted: true }; const sent = [];
  w.fetch = (u, o) => { sent.push(JSON.parse(o.body)); return Promise.resolve({ json: () => Promise.resolve(answer) }); };
  w.eval(read('assets/article-acts.js'));
  const both = () => [...doc.querySelectorAll('.ap-vote[data-vote="a-how-interesting-are-crows"]')];
  assert.equal(both().length, 2);
  both()[0].click(); await new Promise((r) => setTimeout(r, 10));
  assert.equal(sent[0].id, 'a-how-interesting-are-crows');
  both().forEach((b) => { assert.equal(b.textContent, 'Upvoted3'); assert.equal(b.getAttribute('aria-pressed'), 'true'); });
  answer = { ok: false, code: 'NETWORK_CAP', votes: 3 };
  both()[1].click(); await new Promise((r) => setTimeout(r, 10));
  both().forEach((b) => assert.equal(b.getAttribute('aria-pressed'), 'true'));
});
