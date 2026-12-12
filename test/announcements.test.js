'use strict';
/* Announcements (owner, 12 Dec 2026: "implement and when past the date and
   time let the site not show it. also give admin the control to release
   new announcements like these, cms and keep track on how many clicked
   this on website. option to show and hide anytime").
   lib/site-announcements.js, lib/routes/announcement.js,
   lib/routes/admin/announcements.js, assets/announce.js,
   assets/admin-announcements.js and the home page. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { FieldValue } = require('firebase-admin/firestore');
const { memoryFirestore } = require('./_memory-firestore');
const A = require('../lib/site-announcements');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const SAT_NOON = Date.parse('2026-12-12T06:30:00Z');     /* 12 Dec, 12 PM in India */
const SUN_8PM = Date.parse('2026-12-13T14:30:00Z');      /* 13 Dec, 8 PM in India */
const SUN_9PM = Date.parse('2026-12-13T15:30:00Z');      /* 13 Dec, 9 PM in India: the end */
const inc = (n) => FieldValue.increment(n);
const UA = { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1' };

function call(handler, method, body, headers) {
  return new Promise((resolve) => {
    const h = {};
    const res = {
      statusCode: 200,
      setHeader(k, v) { h[k.toLowerCase()] = v; },
      end(b) { let json = null; try { json = JSON.parse(String(b || '')); } catch (_) { /* none */ } resolve({ status: this.statusCode, headers: h, json }); }
    };
    handler({ method, body, query: {}, headers: headers || {} }, res);
  });
}
function fresh() { A._resetSeed(); require('../lib/routes/announcement')._reset(); return memoryFirestore(); }
function pub(db, nowMs) { return require('../lib/routes/announcement').createHandler({ getDb: () => db, now: () => nowMs, inc }); }
function admin(db, nowMs, seen) {
  require('../lib/firebase')._setDbForTests(db);
  return require('../lib/routes/admin/announcements').createHandler({
    getDb: () => db, now: () => nowMs,
    requireAdmin: async (req, res, mod) => { if (seen) seen.module = mod; return { email: 'k@pfa.org' }; }
  });
}
const GOOD = { title: 'Adoption camp', line: 'Sunday at Lodhi Garden, 10 AM to 2 PM. Come and meet them.', startsAt: '2026-12-12T09:00', endsAt: '2026-12-14T18:00' };

test('times typed in the panel are India time; the end must follow the start', () => {
  assert.equal(A.readTime('2026-12-13T21:00'), '2026-12-13T15:30:00.000Z');
  assert.equal(A.readTime(''), '');
  assert.equal(A.readTime('next week'), null);
  assert.equal(A.istInput('2026-12-13T15:30:00.000Z'), '2026-12-13T21:00');
  assert.equal(A.check(Object.assign({}, GOOD, { endsAt: '2026-12-12T08:00' })).field, 'endsAt');
});

test('an announcement is checked: a name and a line, labelled details, buttons that go somewhere real, no long dashes, her full name', () => {
  assert.equal(A.check({ line: 'x' }).field, 'title');
  assert.equal(A.check({ title: 'Camp' }).field, 'line');
  assert.equal(A.check(Object.assign({}, GOOD, { details: [{ k: '', v: 'Sunday' }] })).field, 'details');
  assert.equal(A.check(Object.assign({}, GOOD, { buttons: [{ label: 'Go', href: 'javascript:alert(1)' }] })).ok, false);
  assert.equal(A.check(Object.assign({}, GOOD, { buttons: [{ label: 'Go', href: 'http://plain.example' }] })).ok, false);
  const c = A.check(Object.assign({}, GOOD, {
    title: 'Camp — Delhi', line: 'Maneka Gandhi joins – live',
    details: [{ k: 'When', v: 'Sunday\n\n\n10 AM' }, { k: '', v: '' }],
    buttons: [{ label: 'Donate', href: 'https://peopleforanimalsindia.org/donate.html' }, { label: 'Call', href: '+91 95604 75676' }]
  }));
  assert.equal(c.ok, true);
  assert.equal(c.title, 'Camp - Delhi');
  assert.match(c.line, /^Smt\. Maneka Sanjay Gandhi joins - live$/);
  assert.deepEqual(c.details, [{ k: 'When', v: 'Sunday\n10 AM' }]);
  assert.deepEqual(c.buttons, [{ label: 'Donate', href: 'donate.html', external: false }, { label: 'Call', href: 'tel:+919560475676', external: false }]);
});

test('Pet Fed Delhi is there from the start, showing now, and gone at 9 PM on Sunday 13 Dec', async () => {
  const db = fresh();
  const now = await A.publicCurrent(db, SAT_NOON);
  assert.equal(now.id, 'petfed-delhi-2026');
  assert.equal(now.title, 'Pet Fed Delhi');
  assert.equal(now.buttons[0].href, 'https://petfed.org/products/pet-fed-delhi-2026');
  assert.equal(now.endsAt, '2026-12-13T15:30:00.000Z');
  assert.equal(now.stats, undefined, 'the numbers never reach a visitor');
  assert.equal(now.createdBy, undefined);
  assert.ok((await A.publicCurrent(db, SUN_8PM)), 'still on at 8 PM on Sunday');
  assert.equal(await A.publicCurrent(db, SUN_9PM), null, 'gone at 9 PM');
  /* written once: hidden in the panel, it stays hidden */
  await A.setHidden(db, 'k', 'petfed-delhi-2026', true, SAT_NOON);
  A._resetSeed();
  assert.equal(await A.publicCurrent(db, SAT_NOON), null);
  assert.equal((await A.all(db, SAT_NOON)).filter((a) => a.id === 'petfed-delhi-2026').length, 1);
});

test('one at a time: of those on, the one that started last; hidden, waiting and ended ones are not shown', async () => {
  const db = fresh();
  await A.ensureSeed(db, SAT_NOON);
  const later = await A.save(db, 'k', Object.assign({}, GOOD, { startsAt: '2026-12-12T11:00' }), SAT_NOON);
  assert.equal(later.ok, true);
  assert.equal(later.state, 'live');
  assert.equal((await A.publicCurrent(db, SAT_NOON)).id, later.id);
  const soon = await A.save(db, 'k', Object.assign({}, GOOD, { title: 'Next week', startsAt: '2026-12-19T09:00', endsAt: '' }), SAT_NOON);
  assert.equal(soon.state, 'scheduled');
  assert.equal((await A.publicCurrent(db, SAT_NOON)).id, later.id);
  await A.setHidden(db, 'k', later.id, true, SAT_NOON);
  assert.equal((await A.publicCurrent(db, SAT_NOON)).id, 'petfed-delhi-2026', 'hiding the newer one brings back the one under it');
  await A.setHidden(db, 'k', later.id, false, SAT_NOON);
  assert.equal((await A.publicCurrent(db, SAT_NOON)).id, later.id, 'shown again with one press');
  assert.equal((await A.publicCurrent(db, Date.parse('2026-12-20T00:00:00Z'))).id, soon.id, 'the waiting one goes up at its start, with no end');
  const r = await A.remove(db, 'k', soon.id, SAT_NOON);
  assert.equal(r.ok, true);
  assert.equal(db.dump()[`siteAnnouncements/${soon.id}`].status, 'removed', 'kept in the records');
  assert.equal(await A.publicCurrent(db, Date.parse('2026-12-20T00:00:00Z')), null);
});

test('the public endpoint: the one showing, cached briefly, and nothing past its end even from what it kept', async () => {
  const db = fresh();
  let r = await call(pub(db, SAT_NOON), 'GET');
  assert.equal(r.status, 200);
  assert.equal(r.json.announcement.id, 'petfed-delhi-2026');
  assert.match(r.headers['cache-control'], /max-age=30/);
  r = await call(pub(db, SUN_9PM), 'GET');
  assert.equal(r.json.announcement, null);
  assert.equal((await call(pub(db, SAT_NOON), 'PUT')).status, 405);
});

test('counts: seen, opened, each button, closed, once per browser for people and every press for the buttons; robots and unknown ones are not counted', async () => {
  const db = fresh();
  await A.ensureSeed(db, SAT_NOON);
  const h = pub(db, SAT_NOON);
  const hit = (e, f, headers) => call(h, 'POST', JSON.stringify({ id: 'petfed-delhi-2026', e, f }), headers || UA);
  assert.equal((await hit('seen', 1)).status, 204);
  await hit('seen', 1);
  await hit('open', 1);
  await hit('b1', 1);
  await hit('b1', 0);
  await hit('b2', 1);
  await hit('min', 1);
  await hit('show', 1);
  await hit('close', 1);
  await hit('seen', 1, { 'user-agent': 'Googlebot/2.1' });
  await hit('drop-table', 1);
  await call(h, 'POST', JSON.stringify({ id: 'nope-nope', e: 'seen', f: 1 }), UA);
  const s = db.dump()['siteAnnouncements/petfed-delhi-2026'].stats;
  assert.equal(s.seen, 2); assert.equal(s.seenPeople, 2);
  assert.equal(s.open, 1); assert.equal(s.openPeople, 1);
  assert.equal(s.b1, 2); assert.equal(s.b1People, 1);
  assert.equal(s.b2, 1); assert.equal(s.closePeople, 1);
  assert.equal(s.minPeople, 1); assert.equal(s.showPeople, 1);
  assert.equal(Object.keys(db.dump()).filter((k) => k.includes('nope')).length, 0);
});

test('the panel: its own module, every announcement with its state, times in India and numbers; save, hide, show, take off, each in the audit log', async () => {
  const db = fresh();
  const seen = {};
  const h = admin(db, SAT_NOON, seen);
  let r = await call(h, 'GET');
  assert.equal(seen.module, 'announcements');
  assert.equal(r.json.showing, 'petfed-delhi-2026');
  assert.equal(r.json.now, '2026-12-12T12:00');
  const pf = r.json.announcements.find((a) => a.id === 'petfed-delhi-2026');
  assert.equal(pf.state, 'live');
  assert.equal(pf.endsInput, '2026-12-13T21:00');
  assert.deepEqual(pf.stats, {});
  r = await call(h, 'POST', Object.assign({ action: 'save' }, GOOD, { buttons: [{ label: 'Go', href: 'ftp://x' }] }));
  assert.equal(r.status, 422);
  assert.equal(r.json.field, 'buttons');
  r = await call(h, 'POST', Object.assign({ action: 'save' }, GOOD));
  assert.equal(r.json.ok, true);
  const id = r.json.id;
  assert.equal((await call(h, 'GET')).json.showing, id);
  assert.equal((await call(h, 'POST', { action: 'hide', id })).json.hidden, true);
  assert.equal((await call(h, 'GET')).json.showing, 'petfed-delhi-2026');
  assert.equal((await call(h, 'POST', { action: 'show', id })).json.hidden, false);
  assert.equal((await call(h, 'POST', { action: 'remove', id })).json.ok, true);
  assert.equal((await call(h, 'GET')).json.announcements.some((a) => a.id === id), false);
  assert.equal((await call(h, 'POST', { action: 'explode' })).status, 400);
  const log = Object.values(db.dump()).filter((d) => d && d.module === 'announcements').map((d) => d.action);
  for (const a of ['announcement-save', 'announcement-hide', 'announcement-show', 'announcement-remove']) assert.ok(log.includes(a), a);
});

test('wired in: both routes, the module, the rail, the pane and its script; the home page loads the strip', () => {
  const api = require('../api/index.js');
  assert.equal(api._private.ROUTES.announcement, './announcement.js');
  assert.equal(api._private.ROUTES['admin/announcements'], './admin/announcements.js');
  const apiSrc = read('api/index.js');
  for (const r of ['announcement', 'admin/announcements']) assert.ok(apiSrc.includes(`'${r}': () => require('../lib/routes/${r}.js')`), r);
  const M = require('../lib/admin-modules.js');
  assert.ok(M.MODULE_KEYS.includes('announcements'));
  const panel = read('admin.html');
  assert.match(panel, /data-tab="updates">Updates<\/button>\s*<button class="tab" type="button" data-tab="announcements">Announcements<\/button>/);
  assert.match(panel, /data-pane="announcements"/);
  assert.match(panel, /announcements: \{ title: 'Announcements', module: 'announcements', needs: 'announcements' \}/);
  assert.match(panel, /tab === 'announcements'\) return window\.PFAAnnouncements && window\.PFAAnnouncements\.pane\(\)/);
  assert.match(panel, /<script src="assets\/admin-announcements\.js"><\/script>/);
  assert.match(read('index.html'), /<script src="assets\/announce\.js" defer><\/script>/);
});

test('the strip itself: under the header before the hero, gone past its end, closed for good by its cross, counting without a person, and respecting do not track', () => {
  const js = read('assets/announce.js');
  assert.match(js, /getElementById\('welcome'\)/);
  assert.match(js, /slot\.parentNode\.insertBefore\(el, slot\)/);
  assert.match(js, /t >= e\) return false/, 'past its end it is not drawn');
  assert.match(js, /setTimeout\(function \(\) \{ drop\(\);/, 'and it leaves an open page at its end');
  assert.match(js, /pfa-ann:min:/, 'folded is remembered');
  assert.match(js, /aria-label="Make this announcement small"/, 'a minus, not a cross');
  assert.match(js, /<path d="M6 12h12"\/>/);
  assert.doesNotMatch(js, /M6 6l12 12/, 'no cross anywhere');
  assert.match(js, /class="pfa-ann__mini"/, 'folded, it leaves one slim bar saying what it is about');
  assert.match(js, /pfa-ann__mini-name[^\n]*esc\(a\.title\)/);
  assert.match(js, /doNotTrack/);
  assert.match(js, /sendBeacon/);
  assert.match(js, /--pfa-ann-h/, 'the hero gives up the strip’s height');
  assert.doesNotMatch(js, /position:fixed/, 'never pinned over the app bar');
});

test('no long dashes, no arrows, no admin address, no maker references in anything new', () => {
  for (const f of ['lib/site-announcements.js', 'lib/routes/announcement.js', 'lib/routes/admin/announcements.js', 'assets/announce.js', 'assets/admin-announcements.js']) {
    const s = read(f);
    assert.doesNotMatch(s, /[‒-―←-⇿↗]/, f);
    assert.doesNotMatch(s, /pfa-new-website\.web\.app/, f);
    assert.doesNotMatch(s, /claude|anthropic|chatgpt|openai/i, f);
  }
});

test('the chat knows the announcement while it is up, and not after', async () => {
  const assist = require('../lib/assist');
  const a = A.publicOf(Object.assign({ id: 'petfed-delhi-2026' }, A.SEED[0]));
  const got = await assist.announcementFor(null, 'when is pet fed', SAT_NOON, a);
  assert.equal(got.length, 1);
  assert.match(got[0].text, /11 AM to 9 PM/);
  assert.equal((await assist.announcementFor(null, 'any events this weekend?', SAT_NOON, a)).length, 1);
  assert.equal((await assist.announcementFor(null, 'how do I donate', SAT_NOON, a)).length, 0);
  assert.equal((await assist.announcementFor(null, 'when is pet fed', SUN_9PM, a)).length, 0);
});

test('the banner look (the Pet Fed Delhi design): a picture of our own, big words, colours checked, two lines, a last-day line', () => {
  const base = Object.assign({}, GOOD, { style: 'banner', big: 'Bring your', bigHi: 'human.', under: 'Pets go free.', openLabel: 'Tickets & info', line: '12 & 13 December 2026\nNSIC, Okhla\nthird line', lastLine: 'Last day! 13 December' });
  assert.equal(A.check(base).field, 'picture', 'a banner needs a picture');
  assert.equal(A.check(Object.assign({}, base, { picture: 'https://evil.example/x.jpg' })).field, 'picture');
  assert.equal(A.check(Object.assign({}, base, { picture: 'img/announcements/x.webp', big: '' })).field, 'big');
  const c = A.check(Object.assign({}, base, { picture: 'img/announcements/pet-fed-delhi-2026-1600.webp', theme: { bg: '#0727AA', accent: 'red;}', button: '#063ae7' } }));
  assert.equal(c.ok, true);
  assert.equal(c.line, '12 & 13 December 2026\nNSIC, Okhla', 'two lines at most');
  assert.deepEqual(c.theme, { bg: '#0727aa', accent: '#ffe540', button: '#063ae7' }, 'only real colours');
  const seed = A.publicOf(Object.assign({}, A.SEED[0]));
  assert.equal(seed.style, 'banner');
  assert.equal(seed.big, 'Bring your');
  assert.equal(seed.bigHi, 'human.');
  assert.equal(seed.tag, 'Meet People for Animals at');
  assert.match(seed.lastLine, /^Last day! 13 December/);
  assert.ok(fs.existsSync(path.join(ROOT, seed.picture)), 'the picture ships with the site');
  assert.ok(fs.existsSync(path.join(ROOT, seed.picture.replace('-1600', '-800'))), 'and its phone copy');
  assert.ok(fs.statSync(path.join(ROOT, seed.picture)).size < 300 * 1024, 'small enough for the first screen');
});

test('the banner is drawn by the same code on the site and in the panel preview; the last-day line on its last day; the panel can upload a picture', async () => {
  const js = read('assets/announce.js');
  assert.match(js, /window\.PFAAnnounceKit = \{ css: CSS, build: build, lineOf: lineOf \}/);
  assert.match(js, /pfa-ann--banner/);
  assert.match(js, /a\.lastLine && isFinite\(e\) && day\(Date\.now\(\)\) === day\(e - 1\)/);
  assert.match(js, /66\.67vw/, 'on a phone the hero photograph starts at the foot of the first screen, never a sliver of her head');
  const panel = read('admin.html');
  assert.ok(panel.indexOf('<script src="assets/announce.js"></script>') < panel.indexOf('<script src="assets/admin-announcements.js"></script>'));
  assert.match(read('scripts/build-firebase.js'), /'assets\/admin-announcements\.js', 'assets\/announce\.js'/);
  assert.match(read('firestore.rules'), /match \/siteAnnouncements\/\{id\}\s+\{ allow read, write: if false; \}/);
  const ui = read('assets/admin-announcements.js');
  assert.match(ui, /kit\.build\(a, d, \{ small: small, picBase: 'https:\/\/peopleforanimalsindia\.org\/' \}\)/);
  const db = fresh();
  const asked = [];
  const media = { start: async (o) => { asked.push(o); return { ok: true, upload: 'https://up', path: 'public/updates/x.jpg' }; }, finish: async (p) => ({ ok: true, url: 'u:' + p }) };
  require('../lib/firebase')._setDbForTests(db);
  const h = require('../lib/routes/admin/announcements').createHandler({ getDb: () => db, now: () => SAT_NOON, media, requireAdmin: async () => ({ email: 'k@pfa.org' }) });
  const r1 = await call(h, 'POST', { action: 'upload', type: 'image/jpeg', size: 1000 });
  assert.equal(r1.json.upload, 'https://up');
  assert.equal(asked[0].kind, 'photo');
  const r2 = await call(h, 'POST', { action: 'uploaded', path: 'public/updates/x.jpg' });
  assert.equal(r2.json.url, 'u:public/updates/x.jpg');
});

test('the banner is in the site’s own type: Marcellus capitals for the big words and the name, Helvetica Neue for the rest, never Arial first', () => {
  const js = read('assets/announce.js');
  assert.match(js, /\.pfa-ann__big\{[^}]*Marcellus[^}]*text-transform:uppercase/);
  assert.match(js, /\.pfa-ann__title\{[^}]*Marcellus[^}]*text-transform:uppercase/);
  assert.match(js, /\.pfa-ann--banner\{[^}]*font-family:"Helvetica Neue"/);
  assert.doesNotMatch(js, /font(-family)?:[^;'"]*\bArial,sans-serif/, 'no Arial-first type anywhere in the announcement');
  assert.match(read('assets/admin-announcements.js'), /fonts\/marcellus-latin\.woff2/, 'the panel preview draws in Marcellus too');
});
