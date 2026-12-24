'use strict';

/* The Newsroom in the owner's design (owner, 21 Dec 2026, with
   PFA-Newsroom.html: "i like the layout from newsroom to support PFA.
   implement ditto for newsroom - and add this share and upvote features.
   but dont have that red dash anywhere"). Held here: no dash drawn
   anywhere on the page, the site's own type, Upvote and Share on every
   story with the server knowing each one, and the short link that opens
   it. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { memoryFirestore } = require('./_memory-firestore');
const B = require('../scripts/build-newsroom.js');
const S = require('../lib/newsroom-stories');
const U = require('../lib/site-updates');
const V = require('../lib/update-votes');
const VOTE = require('../lib/routes/update-vote.js');
const SHORT = require('../lib/routes/short-link.js');
const FEED = require('../lib/routes/updates.js');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const DATA = JSON.parse(read('data/newsroom.json'));
const html = read('newsroom.html');
const d = new JSDOM(html).window.document;
const NOW = Date.parse('2026-12-21T05:00:00Z');
const KEY = (n) => `browser-key-${String(n).padStart(12, '0')}`;

/* the page's own styles, the block that carries the design */
const css = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
const design = css.slice(css.indexOf('/* ---------- the Newsroom, in the owner'));

function call(handler, method, url, body) {
  return new Promise((resolve, reject) => {
    const out = { headers: {} };
    const response = { statusCode: 200, setHeader(k, v) { out.headers[k.toLowerCase()] = v; }, getHeader() {}, end(t) { out.status = response.statusCode; out.text = String(t || ''); try { out.json = JSON.parse(out.text); } catch (_) { out.json = null; } resolve(out); } };
    Promise.resolve(handler({ method, url, body, query: {}, headers: { 'x-forwarded-for': '203.0.113.7' }, socket: { remoteAddress: '10.0.0.1' }, on() {} }, response)).catch(reject);
  });
}

test('no red dash anywhere: no label carries a bar, and nothing on the page draws a short line', () => {
  assert.ok(design.length > 1000, 'the design\u2019s styles are on the page');
  assert.doesNotMatch(css, /\.eyebrow:{1,2}before/, 'the design\u2019s label bar is not here');
  /* any drawn piece (content "") that is a short thin line, before or after anything */
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*content:""[^{}]*)\}/g)) {
    const h = /(?:^|;)height:(\d+(?:\.\d+)?)px/.exec(m[2]);
    const w = /(?:^|;)width:(\d+(?:\.\d+)?)px/.exec(m[2]);
    const round = /border-radius:50%/.test(m[2]);
    if (h && Number(h[1]) <= 4 && !round) assert.fail(`${m[1].trim()} draws a line ${w ? w[1] : '?'}px by ${h[1]}px`);
  }
  /* no long dash written anywhere on the page or in its script */
  for (const [file, text] of [['newsroom.html', html], ['assets/newsroom.js', read('assets/newsroom.js')], ['data/newsroom.json', read('data/newsroom.json')]]) {
    assert.doesNotMatch(text, /[\u2013\u2014]/, `${file} carries a long dash`);
  }
  assert.ok(B.validate({ stories: DATA.stories, figures: [{ n: '52,401', text: 'x', where: 'y', slug: DATA.stories[0].slug }] }).some((p) => /no commas/.test(p)), 'a number with commas is refused');
  assert.ok(B.validate({ stories: [{ ...DATA.stories[1], dek: 'Mumbai \u2013 at last' }] }).some((p) => /en dash/.test(p)));
});

test('the site\u2019s own type: Marcellus for headings, the site\u2019s sans for the rest, no other face', () => {
  assert.doesNotMatch(design, /font-family:\s*(?!var\(--display\)|var\(--body\)|inherit)/, 'every face named is the site\u2019s');
  assert.doesNotMatch(design, /Georgia|Times New Roman|Helvetica/, 'no face written in by name');
  assert.match(css, /--display:Marcellus,/);
  assert.match(css, /--body:'Helvetica Neue',Helvetica,Arial,sans-serif;/);
});

test('every photograph stays whole', () => {
  for (const rule of ['.nr-feature__photo img', '.nr-brief__img img', '.nr-card__img img', '.nr-detail__photo img', '.nr-story__fig img', '.nr-next__photo img']) {
    const m = new RegExp(rule.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\{([^}]*)\\}').exec(design);
    assert.ok(m, `${rule} is styled`);
    assert.match(m[1], /object-fit:contain/, `${rule} is never cropped`);
  }
  assert.doesNotMatch(design, /object-fit:cover/);
});

test('every story carries Upvote and Share; its short link and vote are the same on the page and on the server', () => {
  const cards = [...d.querySelectorAll('#nrCards .nr-card')];
  assert.equal(cards.length, DATA.stories.length);
  const shorts = new Set();
  for (const card of cards) {
    const slug = card.id.slice(2);
    const vote = card.querySelector('.upd__vote');
    const share = card.querySelector('.upd__shortshare');
    assert.ok(vote && share, `${slug}: both buttons`);
    assert.equal(vote.getAttribute('data-vote'), `s-${slug}`);
    assert.equal(vote.getAttribute('aria-pressed'), 'false');
    assert.equal(share.getAttribute('data-short'), U.shortOf(`s-${slug}`), 'the server works the code out the same way');
    assert.equal(S.byShort(share.getAttribute('data-short')).slug, slug);
    shorts.add(share.getAttribute('data-short'));
  }
  assert.equal(shorts.size, cards.length, 'one code each');
  /* the story in full and the case file carry them too */
  assert.ok(d.querySelector('#story-kanpur-puppy-cruelty-arrest .upd__vote[data-vote="s-kanpur-puppy-cruelty-arrest"]'));
  assert.equal(d.querySelector('#case-001 .upd__shortshare').getAttribute('data-short'), U.shortOf('s-case-001-chandigarh'));
  /* what the story panel shows */
  const panel = JSON.parse(d.getElementById('nrData').textContent);
  assert.deepEqual(Object.keys(panel).sort(), DATA.stories.map((s) => s.slug).sort());
  for (const [slug, p] of Object.entries(panel)) {
    assert.equal(p.vote, `s-${slug}`);
    assert.ok(p.title && p.date && p.img && p.alt, `${slug}: the panel has what it shows`);
    if (p.away) assert.match(p.href, /^https:\/\//);
  }
  /* no update from PFA shares a code with a story */
  for (const u of U.SEED) assert.equal(S.byShort(U.shortOf(u.id)), null);
});

test('the server takes a vote on a story, one per browser, and refuses a story that is not on the page', async () => {
  const db = memoryFirestore();
  const id = 's-rohtak-tandoor-puppy-fir';
  assert.deepEqual(await V.vote(db, { id, key: KEY(1), on: true, ip: '203.0.113.7' }, { now: NOW }), { ok: true, votes: 1, voted: true });
  assert.deepEqual(await V.vote(db, { id, key: KEY(1), on: true, ip: '203.0.113.7' }, { now: NOW }), { ok: true, votes: 1, voted: true }, 'the same browser again: still one');
  assert.equal((await V.vote(db, { id: 's-no-such-story', key: KEY(2), on: true, ip: '203.0.113.8' }, { now: NOW })).code, 'NOT_FOUND');
  VOTE._reset();
  const r = await call(VOTE.createHandler({ getDb: () => db, now: () => NOW }), 'POST', '/api/updates/vote', { id, key: KEY(3), on: true });
  assert.equal(r.status, 200);
  assert.equal(r.json.votes, 2);
  /* the counts reach the page with the updates */
  const feed = await call(FEED.createHandler({ getDb: () => db }), 'GET', '/api/updates');
  assert.deepEqual(feed.json.storyVotes, { [id]: 2 });
  assert.ok(feed.json.updates.every((u) => !u.id.startsWith('s-')));
  VOTE._reset();
});

test('/n/<code> for a story shows its own title and picture and opens it in the Newsroom', async () => {
  const db = memoryFirestore();
  const h = SHORT.createHandler({ getDb: () => db, site: () => 'https://peopleforanimalsindia.org' });
  const st = DATA.stories.find((s) => s.slug === 'dehradun-donkeys-rescued');
  const code = U.shortOf(`s-${st.slug}`);
  const r = await call(h, 'GET', `/n/${code}`);
  assert.equal(r.status, 200);
  assert.ok(r.text.includes(`<meta property="og:title" content="${st.title}">`));
  assert.ok(r.text.includes(`<meta property="og:image" content="https://peopleforanimalsindia.org/${st.image.src}">`));
  assert.ok(r.text.includes('<meta http-equiv="refresh" content="0;url=https://peopleforanimalsindia.org/newsroom.html#s-dehradun-donkeys-rescued">'));
  const fbuild = read('scripts/build-firebase.js');
  assert.match(fbuild, /'data\/newsroom\.json'/, 'the server is given the stories');
});

test('the page\u2019s script: one vote per browser through the same route, shared by the short link, stories open in the panel', () => {
  const js = read('assets/newsroom.js');
  assert.match(js, /fetch\('\/api\/updates\/vote', \{ method: 'POST'/);
  assert.match(js, /location\.origin \+ '\/n\/' \+ btn\.getAttribute\('data-short'\)/);
  assert.match(js, /var VOTER_KEY = 'pfa:voter';/, 'the same browser key as the updates from PFA');
  assert.match(js, /dlg\.showModal\(\)/);
  assert.match(js, /\^#\(\?:s\|story\)-\(\[a-z0-9-\]\+\)\$/, 'a story\u2019s link opens it');
  assert.match(read('assets/updates.js'), /document\.dispatchEvent\(new CustomEvent\('pfa:updates', \{ detail: d \}\)\)/, 'the counts handed over');
  assert.match(js, /if \(vb && !vb\.closest\('#from-pfa'\)\)/, 'the updates from PFA keep their own buttons');
});

/* Owner, 21 Dec 2026: "https://peopleforanimalsindia.org/n/k5zpq5 link
   sharing not working": the live site answered "Unknown API route." because
   firebase.json sends /n/<code> to the api function without an /api prefix,
   and the router kept the leading slash. Held here through the router
   itself, the way the live site calls it. */
test('a short link reaches its page through the site\u2019s own router, not only the handler', async () => {
  const API = require('../api/index.js');
  const st = DATA.stories.find((s) => s.slug === 'madhuri-dixit-indie-dogs');
  const code = U.shortOf(`s-${st.slug}`);
  assert.equal(code, 'k5zpq5', 'the link the owner shared');
  for (const url of [`/n/${code}`, `/n/${code}/`, `/n/${code}?fbclid=abc`]) {
    const r = await call(API, 'GET', url);
    assert.equal(r.status, 200, `${url}: ${r.text.slice(0, 80)}`);
    assert.ok(r.text.includes(`newsroom.html#s-${st.slug}`), `${url} opens the story`);
  }
  const unknown = await call(API, 'GET', '/n/zzzzzz');
  assert.notEqual(unknown.status, 404, 'an unknown code goes to the Newsroom, not to an API error');
});

/* Owner, 24 Dec 2026, of PFA Uttarakhand's reel: "the video should play like
   it does on insta", "implement like the video in rapid-response.in/ know
   more plays, without one having to login to insta". */
test('a story with a reel plays it here: nothing asked of Instagram until pressed, the player gone on close', () => {
  const st = DATA.stories.find((s) => s.reel);
  assert.ok(st, 'a story carries a reel');
  const start = (hash) => {
    const dom = new JSDOM(html, { url: `https://pfa.test/newsroom.html${hash}`, runScripts: 'outside-only' });
    const w = dom.window;
    w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); this.dispatchEvent(new w.Event('close')); };
    w.eval(read('assets/newsroom.js'));
    return w;
  };
  const frame = (w) => w.document.querySelector('.nr-dialog iframe');
  const w = start('');
  const go = w.document.querySelector(`#s-${st.slug} .nr-card__go`);
  assert.equal(go.textContent, 'Watch the video');
  assert.ok(w.document.querySelector(`#s-${st.slug} .nr-play`), 'its picture wears the play mark');
  assert.equal(w.document.querySelectorAll('iframe[src*="instagram"]').length, 0, 'nothing before a press');
  go.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.equal(frame(w).getAttribute('src'), `https://www.instagram.com/reel/${st.reel}/embed/`);
  w.document.querySelector('.nr-dialog [data-close]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  assert.equal(frame(w), null, 'closing stops the film');
  /* a shared link lands on the photograph, and plays when pressed */
  const s = start(`#s-${st.slug}`);
  assert.equal(frame(s), null);
  s.document.querySelector('.nr-reelplay').dispatchEvent(new s.MouseEvent('click', { bubbles: true }));
  assert.ok(frame(s));
  assert.match(read('firebase.json'), /frame-src[^;]*https:\/\/www\.instagram\.com/);
  const bad = JSON.parse(JSON.stringify(DATA)); bad.stories.find((x) => x.reel).reel = 'https://x';
  assert.ok(B.validate(bad).some((p) => /reel, when given/.test(p)));
});
