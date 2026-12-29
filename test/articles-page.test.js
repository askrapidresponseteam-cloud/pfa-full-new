'use strict';

/* Learn: Articles, "The Animal Papers": Smt. Maneka Sanjay Gandhi's columns,
   each credited to its paper and read on its page. Since 28 Dec 2026 a wall
   of photographs, from the owner's own design ("use this for articles. but
   dont have animal papers on every tile"). */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const page = read('articles.html');

function open(where, size) {
  const d = new JSDOM(page, { url: 'https://pfa.test/articles.html' + (where || ''), runScripts: 'outside-only', pretendToBeVisual: true });
  const w = d.window; const [W, H] = size || [1440, 820];
  w.matchMedia = () => ({ matches: true });
  Object.defineProperty(w.HTMLElement.prototype, 'clientWidth', { get() { return W; } });
  Object.defineProperty(w.HTMLElement.prototype, 'clientHeight', { get() { return H; } });
  w.eval(read('assets/articles.js'));
  w.id = (x) => w.document.getElementById('ap-' + x);
  w.key = (k, on) => (on || w.document.body).dispatchEvent(new w.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  return w;
}
const press = (w, text) => [...w.document.querySelectorAll('.ap-menu button')].find((b) => b.textContent.replace(/\d+$/, '') === text).click();
const results = (w) => [...w.document.querySelectorAll('.ap-result span')].map((s) => s.textContent);

test('all 91 articles are in the page, newest first, each with its subject, paper, day and photograph', () => {
  const doc = new JSDOM(page).window.document;
  const rows = [...doc.querySelectorAll('.ap-story')].map((li) => ({ id: li.id, topic: li.getAttribute('data-topic'), title: li.querySelector('h3 a'), paper: li.querySelector('.ap-stamp b').textContent,
    date: li.querySelector('.ap-stamp time').getAttribute('datetime'), pic: li.querySelector('img').getAttribute('src') }));
  assert.equal(rows.length, 91);
  assert.equal(new Set(rows.map((r) => r.title.href)).size, 91, 'no column twice');
  assert.deepEqual([...new Set(rows.map((r) => r.paper))].sort(), ['Down To Earth', 'Garhwal Post', 'Kashmir Observer', 'Mathrubhumi', 'Scroll.in', 'The Hindu', 'The Kathmandu Post', 'The Statesman', 'ThePrint']);
  rows.forEach((r) => {
    assert.ok(r.topic);
    assert.equal(r.title.getAttribute('rel'), 'noopener');
    assert.match(r.title.href, /^https:\/\/(garhwalpost\.in|kathmandupost\.com|www\.thestatesman\.com|theprint\.in|english(archives)?\.mathrubhumi\.com|kashmirobserver\.net|scroll\.in|www\.downtoearth\.org\.in|www\.thehindu\.com)\//);
    assert.ok(fs.existsSync(path.join(ROOT, r.pic)), r.pic);
    assert.ok(fs.existsSync(path.join(ROOT, r.pic.replace('-s.webp', '.webp'))), r.id + ', large');
    assert.ok(fs.statSync(path.join(ROOT, r.pic)).size < 90000, r.id + ': the wall loads small pictures');
  });
  const dates = rows.map((r) => r.date);
  assert.deepEqual(dates, dates.slice().sort().reverse(), 'newest first');
  assert.doesNotMatch(page, /[–—]/);
  assert.doesNotMatch(page, /data:image/, 'no picture packed into the page');
});

test('no article twice: not the page, the title or the photograph, and the hanging holds each once', () => {
  const doc = new JSDOM(page).window.document, crypto = require('crypto');
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const li = [...doc.querySelectorAll('.ap-story')];
  assert.equal(new Set(li.map((l) => norm(l.querySelector('h3').textContent))).size, li.length);
  assert.equal(new Set(li.map((l) => l.querySelector('h3 a').href.replace(/^https?:\/\/(www\.)?/, '').replace(/\/(amp)?$/, ''))).size, li.length);
  assert.equal(new Set(li.map((l) => crypto.createHash('md5').update(fs.readFileSync(path.join(ROOT, l.querySelector('img').getAttribute('src')))).digest('hex'))).size, li.length);
  const hung = JSON.parse(/var HUNG = (\[[^\]]*\])/.exec(read('assets/articles.js'))[1]);
  assert.deepEqual(hung.slice().sort((a, b) => a - b), li.map((_, i) => i));
});

/* Owner, 29 Dec 2026: "cant have her photo for article. use relevant license free image" */
test('every photograph is free to use, and names where it is from: Pexels, or Wikimedia Commons with its author and licence', () => {
  const doc = new JSDOM(page).window.document;
  for (const li of doc.querySelectorAll('.ap-story')) {
    const a = li.querySelector('.ap-pic'); assert.ok(a, li.id);
    if (/^https:\/\/www\.pexels\.com\/photo\//.test(a.href)) continue;
    assert.match(a.href, /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/, li.id);
    assert.match(a.textContent, /^Photograph: .+, (CC (BY|BY-SA) \d\.\d( IN)?|CC0|public domain)(, cropped)?$/, li.id);
  }
  const w = open('#a-nurture-important-nature'); assert.equal(w.id('credit').textContent, 'Photograph');
  w.location.hash = ''; const v = open('#a-buffalo-woe'); assert.equal(v.id('credit').textContent, 'Photograph: Fabian Roudra Baroi, CC BY-SA 4.0');
});

test('the name stands once on the opening picture, never on every tile, and always Smt.', () => {
  const w = open(); const doc = w.document;
  assert.equal(doc.querySelectorAll('.ap-splash b').length, 1);
  assert.equal(doc.querySelector('.ap-splash b').textContent, 'The Animal Papers');
  assert.equal(doc.querySelectorAll('main h1').length, 1);
  [...doc.querySelectorAll('.ap-tile')].forEach((t) => { assert.equal(t.textContent, ''); assert.ok(t.getAttribute('aria-label')); });
  assert.doesNotMatch(doc.querySelector('main').textContent, /(^|[^.] )Maneka Gandhi/);
});

test('the wall fills the screen at every size, and no photograph is beside itself', () => {
  for (const [size, cols] of [[[1440, 820], 7], [[820, 960], 5], [[390, 700], 3]]) {
    const w = open('', size); const tiles = [...w.document.querySelectorAll('.ap-tile')];
    assert.ok(tiles.length >= cols * 3, size.join());
    const names = tiles.map((t) => t.getAttribute('aria-label'));
    if (cols < 7) assert.equal(new Set(names).size, names.length, size.join());
  }
});

test('a photograph opens its story: what it is, the paper to read it in, its vote and its own link', () => {
  const w = open(); const doc = w.document;
  const tile = [...doc.querySelectorAll('.ap-tile')].find((t) => /crows/i.test(t.getAttribute('aria-label'))) || doc.querySelector('.ap-tile');
  tile.dispatchEvent(new w.MouseEvent('click', { bubbles: true, detail: 0 }));
  assert.equal(w.id('view').hidden, false);
  assert.equal(w.id('title').textContent, tile.getAttribute('aria-label'));
  const li = [...doc.querySelectorAll('.ap-story')].find((s) => s.querySelector('h3').textContent === tile.getAttribute('aria-label'));
  assert.equal(w.id('read').href, li.querySelector('h3 a').href);
  assert.match(w.id('read').getAttribute('aria-label'), /^Read article in .+, opens in a new tab$/);
  assert.equal(doc.querySelector('[data-vote]').getAttribute('data-vote'), li.id);
  assert.equal(doc.querySelector('[data-share]').getAttribute('data-short'), li.getAttribute('data-short'));
  assert.equal(w.location.hash, '#' + li.id, 'its address can be copied');
  const first = w.id('title').textContent;
  w.key('ArrowRight'); assert.notEqual(w.id('title').textContent, first);
  w.key('ArrowLeft'); assert.equal(w.id('title').textContent, first);
  w.key('Escape'); assert.equal(w.id('view').hidden, true); assert.equal(w.location.hash, '');
});

test('reached by its address, an article is open at once; the opening picture is not in the way', () => {
  const w = open('#a-how-interesting-are-crows');
  assert.equal(w.id('title').textContent, 'How interesting are Crows!');
  assert.ok(w.document.documentElement.classList.contains('ap-ready'));
});

test('filters by subject, publication and year narrow the wall, and clear', () => {
  const w = open(); const doc = w.document;
  const shown = () => new Set([...doc.querySelectorAll('.ap-tile')].map((t) => t.getAttribute('aria-label')));
  doc.querySelector('.ap-dots').click(); press(w, 'Subject'); press(w, 'Birds');
  assert.equal(shown().size, 5); assert.match(w.id('status').textContent, /^Birds \(5\)Clear$/);
  w.id('status').querySelector('button').click();
  assert.ok(shown().size > 20); assert.equal(w.id('status').hidden, true);
  doc.querySelector('.ap-dots').click(); press(w, 'Publication');
  assert.equal(doc.querySelectorAll('.ap-menu .ap-big').length, 9);
});

/* One search (owner, 10 Dec 2026: "let there be 1 enterprise grade search for articles as well") */
test('the search: every word must be found, in any form, with a slip of the keys, by subject, paper or year, best first and marked', () => {
  const w = open('?q=crows'); const doc = w.document;
  assert.equal(results(w)[0], 'How interesting are Crows!', 'arriving with a search');
  assert.ok(doc.querySelector('.ap-result mark'), 'the words are marked');
  const q = doc.querySelector('.ap-q');
  const ask = (t) => { q.value = t; q.dispatchEvent(new w.Event('input')); return results(w); };
  assert.equal(ask('crow')[0], 'How interesting are Crows!');
  assert.ok(ask('elephnat').includes('\u2018As go the elephants, so go the trees\u2019'), 'one slip of the keys');
  assert.ok(ask('milk').includes('Cruel business of artificially inseminating cows'), 'milk finds dairy cows');
  assert.ok(ask('hathi').length >= 2, 'Hindi and Hinglish words');
  assert.deepEqual(ask('frogs habitat'), ['The little creature\u2019s agony'], 'every word must be found');
  assert.ok(ask('2019').length >= 5, 'by year'); assert.ok(ask('statesman').length >= 5, 'by paper');
  assert.deepEqual(ask('zzqx'), []); assert.match(doc.querySelector('.ap-total').textContent, /Nothing found/);
  assert.equal(ask('').length, 91);
  ask('honey'); doc.querySelector('.ap-result').click();
  assert.equal(w.id('title').textContent, 'Action required on adulteration of Honey');
});

test('without the script, or to a search engine, it is a plain list; with it, the header, tab bar and chat stay', () => {
  assert.match(page, /\.ap-stage\{display:none\}/);
  assert.match(page, /\.ap-on \.ap-list,\.ap-on footer\{display:none\}/);
  assert.match(page, /position:fixed;top:var\(--top\);right:0;bottom:var\(--foot\);left:0/);
  assert.match(page, /--top:calc\(var\(--nav\) \+ var\(--ann\)\);--foot:var\(--tabbar,0px\)/);
});

test('it is under Learn, in the header and the footer, after the Resources library', () => {
  assert.match(read('assets/chrome-header.html'), /\{\{CURRENT:library\.html\|Resources library\}\}\n\s*\{\{CURRENT:articles\.html\|Articles\}\}/);
  assert.match(read('assets/chrome-footer.html'), /<li><a href="library\.html">Resources library<\/a><\/li>\n\s*<li><a href="articles\.html">Articles<\/a><\/li>/);
  assert.match(read('scripts/sync-chrome.js'), /'articles\.html':\s+\{ current: 'articles\.html',\s+group: 'laws\.html'/);
  assert.match(read('index.html'), /<a href="articles\.html" data-nav="articles\.html">Articles<\/a>/, 'every page carries it');
});

test('every article has its own address, and site search and the chat land on it', () => {
  const ids = [...page.matchAll(/<li class="ap-story" id="(a-[a-z0-9-]+)"/g)].map((m) => m[1]);
  assert.equal(ids.length, 91);
  assert.equal(new Set(ids).size, 91);
  const ix = JSON.parse(read('search-index.json')).rows.filter((r) => /^articles\.html#a-/.test(r.u));
  assert.equal(ix.length, 91, 'one site search result per article, landing on it');
  const said = JSON.parse(read('assets/assistant-answers.json')).passages.filter((p) => /^articles\.html#a-/.test(p.u));
  assert.equal(said.length, 91, 'one passage per article for the chat');
  assert.match(said.find((p) => /crows/i.test(p.h)).x, /^Article by Smt\. Maneka Sanjay Gandhi: "How interesting are Crows!", published in Garhwal Post on 4 September 2019/);
});

/* Owner, 25 Dec 2026: "add upvote and share link for each article" */
test('every article can be upvoted, once a phone, and shared by its own short link', async () => {
  const { memoryFirestore } = require('./_memory-firestore');
  const V = require('../lib/update-votes');
  const L = require('../lib/article-list');
  const B = require('../scripts/build-articles.js');
  assert.deepEqual(JSON.parse(read('data/articles.json')).articles, B.read(page), 'npm run build:articles after a change to the page');
  assert.equal(B.withCodes(page), page, 'every row carries its code');
  assert.equal(L.articles().length, 91);
  const { stories } = require('../lib/newsroom-stories');
  assert.equal(new Set(L.articles().map((a) => a.short).concat(stories().map((s) => s.short))).size, 91 + stories().length, 'no two share a link');
  const db = memoryFirestore(); const id = 'a-how-interesting-are-crows'; const key = 'k'.repeat(24);
  assert.ok(L.byId(id));
  assert.equal((await V.vote(db, { id, key, on: true, ip: '1.2.3.4' })).votes, 1);
  assert.equal((await V.vote(db, { id, key, on: true, ip: '1.2.3.4' })).votes, 1, 'the same phone counts once');
  assert.equal((await V.vote(db, { id: 'a-not-an-article', key, on: true, ip: '1.2.3.4' })).code, 'NOT_FOUND');
  let feed; await require('../lib/routes/updates').createHandler({ getDb: () => db })({ method: 'GET' }, { setHeader() {}, end(x) { feed = JSON.parse(x); } });
  assert.equal(feed.storyVotes[id], 1);
  let out; const res = { setHeader() {}, end(x) { out = x; } };
  await require('../lib/routes/short-link').createHandler({ site: () => 'https://pfa.test', getDb: () => db })({ url: '/n/' + L.byId(id).short }, res);
  assert.match(out, /og:title" content="How interesting are Crows!"/); assert.match(out, /img\/articles\/how-interesting-are-crows\.webp/); assert.match(out, /url=https:\/\/pfa\.test\/articles\.html#a-how-interesting-are-crows/);
});


test('pressing Upvote counts it, a refusal puts it back, and the next article shows its own', async () => {
  const w = open('#a-how-interesting-are-crows'); const doc = w.document;
  let answer = { ok: true, votes: 3, voted: true }; const sent = [];
  w.fetch = (u, o) => { sent.push(JSON.parse(o.body)); return Promise.resolve({ json: () => Promise.resolve(answer) }); };
  w.eval(read('assets/article-acts.js'));
  const b = doc.querySelector('[data-vote]'); const wait = () => new Promise((r) => setTimeout(r, 10));
  assert.equal(b.textContent, 'Upvote');
  b.click(); await wait();
  assert.equal(sent[0].id, 'a-how-interesting-are-crows');
  assert.equal(b.textContent, 'Upvoted3'); assert.equal(b.getAttribute('aria-pressed'), 'true');
  w.key('ArrowRight'); assert.equal(b.textContent, 'Upvote'); assert.equal(b.getAttribute('aria-pressed'), 'false');
  w.key('ArrowLeft'); assert.equal(b.textContent, 'Upvoted3');
  answer = { ok: false, code: 'NETWORK_CAP', votes: 3 };
  b.click(); await wait(); assert.equal(b.getAttribute('aria-pressed'), 'true');
});
