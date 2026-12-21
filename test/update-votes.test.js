'use strict';

/* Upvote and share on the Newsroom's pieces (owner, 21 Dec 2026: "give
   option to upvote and share.- it gets shared as a short link to that
   particular piece ... same person should not be able to upvote multiple
   times, but we dont have a login"). */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { memoryFirestore } = require('./_memory-firestore');
const U = require('../lib/site-updates');
const V = require('../lib/update-votes');
const VOTE = require('../lib/routes/update-vote.js');
const SHORT = require('../lib/routes/short-link.js');
const FEED = require('../lib/routes/updates.js');

const ROOT = path.join(__dirname, '..');
const NOW = Date.parse('2026-12-21T05:00:00Z');
const KEY = (n) => `browser-key-${String(n).padStart(12, '0')}`;

async function world() {
  const db = memoryFirestore();
  U._resetSeed();
  await U.ensureSeed(db, true);
  return db;
}
const FILM = '20261221-a0b203';

function call(handler, method, url, body, headers) {
  return new Promise((resolve, reject) => {
    const out = { headers: {} };
    const response = { statusCode: 200, setHeader(k, v) { out.headers[k.toLowerCase()] = v; }, getHeader() {}, end(t) { out.status = response.statusCode; out.text = String(t || ''); try { out.json = JSON.parse(out.text); } catch (_) { out.json = null; } resolve(out); } };
    Promise.resolve(handler({ method, url, body, query: {}, headers: Object.assign({ 'x-forwarded-for': '203.0.113.7' }, headers || {}), socket: { remoteAddress: '10.0.0.1' }, on() {} }, response)).catch(reject);
  });
}

test('one vote per browser: pressed again it stays one, and a second press takes it back', async () => {
  const db = await world();
  const a = await V.vote(db, { id: FILM, key: KEY(1), on: true, ip: '203.0.113.7' }, { now: NOW });
  assert.deepEqual(a, { ok: true, votes: 1, voted: true });
  assert.deepEqual(await V.vote(db, { id: FILM, key: KEY(1), on: true, ip: '203.0.113.7' }, { now: NOW }), { ok: true, votes: 1, voted: true }, 'the same browser again: still one');
  assert.equal((await V.vote(db, { id: FILM, key: KEY(2), on: true, ip: '198.51.100.4' }, { now: NOW })).votes, 2, 'another person');
  assert.deepEqual(await V.vote(db, { id: FILM, key: KEY(1), on: false, ip: '203.0.113.7' }, { now: NOW }), { ok: true, votes: 1, voted: false }, 'taken back');
  assert.deepEqual(await V.counts(db), { [FILM]: 1 });
  assert.deepEqual(await V.vote(db, { id: FILM, key: KEY(1), on: true, ip: '203.0.113.7' }, { now: NOW }), { ok: true, votes: 2, voted: true }, 'and given again');
  await V.vote(db, { id: FILM, key: KEY(1), on: false, ip: '203.0.113.7' }, { now: NOW });
  const stored = JSON.stringify(db.dump());
  assert.ok(!stored.includes(KEY(2)) && !stored.includes('198.51.100.4'), 'neither the browser key nor the address is kept, only one-way hashes');
});

test('one connection gives a piece at most five votes a day, whatever the browsers; a new day, five more', async () => {
  const db = await world();
  for (let i = 0; i < V.NET_CAP; i += 1) assert.equal((await V.vote(db, { id: FILM, key: KEY(100 + i), on: true, ip: '203.0.113.9' }, { now: NOW })).ok, true);
  const sixth = await V.vote(db, { id: FILM, key: KEY(199), on: true, ip: '203.0.113.9' }, { now: NOW });
  assert.equal(sixth.code, 'NETWORK_CAP');
  assert.equal(sixth.votes, V.NET_CAP);
  assert.equal((await V.vote(db, { id: FILM, key: KEY(199), on: true, ip: '203.0.113.9' }, { now: NOW + 24 * 3600000 })).ok, true, 'tomorrow');
  /* a home's IPv6 addresses share their first four groups */
  for (let i = 0; i < V.NET_CAP; i += 1) await V.vote(db, { id: FILM, key: KEY(300 + i), on: true, ip: `2001:db8:1:2::${i + 1}` }, { now: NOW });
  assert.equal((await V.vote(db, { id: FILM, key: KEY(399), on: true, ip: '2001:db8:1:2:ffff::9' }, { now: NOW })).code, 'NETWORK_CAP', 'a new address in the same home is the same connection');
});

test('only pieces on the site, and only a key that looks like one', async () => {
  const db = await world();
  assert.equal((await V.vote(db, { id: 'no-such-piece', key: KEY(1), on: true, ip: '1.2.3.4' }, { now: NOW })).code, 'NOT_FOUND');
  assert.equal((await V.vote(db, { id: FILM, key: 'short', on: true, ip: '1.2.3.4' }, { now: NOW })).code, 'BAD_REQUEST');
  await U.remove(db, 'admin@x', FILM, NOW);
  assert.equal((await V.vote(db, { id: FILM, key: KEY(1), on: true, ip: '1.2.3.4' }, { now: NOW })).code, 'NOT_FOUND', 'a piece taken off takes no votes');
});

test('the vote route: the site\u2019s own pages only, a few presses a minute', async () => {
  const db = await world();
  VOTE._reset();
  const h = VOTE.createHandler({ getDb: () => db, now: () => NOW });
  assert.equal((await call(h, 'GET', '/api/updates/vote')).status, 405);
  assert.equal((await call(h, 'POST', '/api/updates/vote', { id: FILM, key: KEY(1) }, { origin: 'https://evil.example' })).status, 403);
  const ok = await call(h, 'POST', '/api/updates/vote', { id: FILM, key: KEY(1) }, { origin: 'https://peopleforanimalsindia.org' });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.votes, 1);
  let last = null;
  for (let i = 0; i < 25; i += 1) last = await call(h, 'POST', '/api/updates/vote', { id: FILM, key: KEY(1) }, { origin: 'https://peopleforanimalsindia.org', 'x-forwarded-for': '203.0.113.50' });
  assert.equal(last.status, 429);
  VOTE._reset();
});

test('the Newsroom is told each piece\u2019s votes and short link', async () => {
  const db = await world();
  await V.vote(db, { id: FILM, key: KEY(1), on: true, ip: '1.2.3.4' }, { now: NOW });
  const r = await call(FEED.createHandler({ getDb: () => db }), 'GET', '/api/updates');
  const film = r.json.updates.find((u) => u.id === FILM);
  assert.equal(film.votes, 1);
  assert.match(film.short, /^[2-9a-hjkmnp-z]{6}$/);
  assert.equal(film.short, U.shortOf(FILM), 'the same for a piece always');
  assert.equal(new Set(r.json.updates.map((u) => u.short)).size, r.json.updates.length, 'one each');
});

test('/n/<code> shows WhatsApp the piece and takes a person straight to it; anything else goes to the Newsroom', async () => {
  const db = await world();
  const h = SHORT.createHandler({ getDb: () => db, site: () => 'https://peopleforanimalsindia.org' });
  const code = U.shortOf(FILM);
  const r = await call(h, 'GET', `/n/${code}`);
  assert.equal(r.status, 200);
  assert.match(r.text, /<meta property="og:title" content="Smt\. Maneka Sanjay Gandhi on Know Time: animal rights, stray dogs and climate change">/);
  assert.match(r.text, /<meta property="og:image" content="https:\/\/i\.ytimg\.com\/vi\/3OBAXxOqodQ\/hqdefault\.jpg">/, 'a film\u2019s own picture');
  assert.match(r.text, new RegExp(`<meta property="og:url" content="https://peopleforanimalsindia\\.org/n/${code}">`));
  assert.match(r.text, new RegExp(`<meta http-equiv="refresh" content="0;url=https://peopleforanimalsindia\\.org/newsroom\\.html#u-${FILM}">`));
  const other = await call(h, 'GET', '/n/zzzzzz');
  assert.equal(other.status, 302);
  assert.equal(other.headers.location, 'https://peopleforanimalsindia.org/newsroom.html');
  const pic = SHORT.pictureOf({ photo: '/img/updates/x.webp' }, 'https://peopleforanimalsindia.org');
  assert.equal(pic, 'https://peopleforanimalsindia.org/img/updates/x.webp');
  assert.ok(fs.existsSync(path.join(ROOT, 'img', 'og-default.jpg')), 'the stand-in picture is on the site');
});

test('wired: the API knows both, the site sends /n/ to it, the votes are server-only', () => {
  const api = fs.readFileSync(path.join(ROOT, 'api', 'index.js'), 'utf8');
  assert.match(api, /'updates\/vote': \(\) => require\('\.\.\/lib\/routes\/update-vote\.js'\)/);
  assert.match(api, /\/\^n\\\/\[a-z0-9\]\{6\}\$\/\.test\(key\) \? LOADERS\.n/);
  const fb = JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase.json'), 'utf8'));
  const site = fb.hosting.find((h) => h.target === 'site');
  const n = site.rewrites.find((r) => r.source === '/n/**');
  assert.deepEqual(n.function, { functionId: 'api', region: 'asia-south1' });
  assert.ok(site.rewrites.indexOf(n) < site.rewrites.length, 'before any catch-all');
  const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
  for (const c of Object.values(V.C)) assert.match(rules, new RegExp(`match /${c}/\\{id\\}\\s+\\{ allow read, write: if false; \\}`));
});

test('the page: Upvote and Share on every piece, the card shared with its short link', () => {
  const js = fs.readFileSync(path.join(ROOT, 'assets', 'updates.js'), 'utf8');
  assert.match(js, /fetch\('\/api\/updates\/vote'/);
  assert.match(js, /acts \+= social\(u\);/, 'on the film and news pieces');
  assert.equal((js.match(/social\(u\) \+ '<\/div>'/g) || []).length, 2, 'and on every notice, in its row that is always shown');
  assert.match(js, /location\.origin \+ '\/n\/' \+ short/, 'the card goes with the short link');
  assert.match(js, /getRandomValues/, 'the browser key is random');
  const css = fs.readFileSync(path.join(ROOT, 'assets', 'updates.css'), 'utf8');
  assert.match(css, /\.upd__vote\{[^}]*font:inherit/, 'in the site\u2019s own type');
  assert.ok(!/[\u2013\u2014]/.test(js + css));
});
