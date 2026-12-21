'use strict';
/* Owner, 17 Dec 2026, with Ambika Shukla's newspaper piece on the draft lab
   animal rules and the Animal Welfare Board of India's winter advisory:
   "can you update in newsroom. and show notif in that bell icon". Both go
   out with the release (lib/site-updates.js SEED) as "From PFA" updates, so
   the Newsroom shows them and the bell counts them as new. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { memoryFirestore } = require('./_memory-firestore');
const U = require('../lib/site-updates');
const A = require('../lib/assist');
const BYID = Object.fromEntries(U.SEED.map((u) => [u.id, u]));
const KIND = BYID['20261217-a5b1c7'], OPED = BYID['20261217-0bed1a'], WINTER = BYID['20261217-c01d26'], TRANSIT = BYID['20261217-b00c51'];

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
function webpSize(file) {
  const b = fs.readFileSync(file);
  assert.equal(b.toString('ascii', 0, 4), 'RIFF');
  const kind = b.toString('ascii', 12, 16);
  if (kind === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  if (kind === 'VP8L') { const n = b.readUInt32LE(21); return [(n & 0x3fff) + 1, ((n >> 14) & 0x3fff) + 1]; }
  if (kind === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
  throw new Error('not a webp: ' + kind);
}

test('the two updates pass the panel\'s own check, in the site\'s words and rules', () => {
  assert.equal(U.SEED.length, 5);
  for (const u of U.SEED) {
    /* a film is given to the panel's check as its link, the way the panel sends it */
    const c = U.check(u.media && u.media.kind === 'youtube' ? Object.assign({}, u, { media: { link: `https://www.youtube.com/watch?v=${u.media.id}` } }) : u);
    assert.ok(c.ok, c.message);
    assert.equal(c.photo, u.photo);
    assert.match(u.id, /^\d{8}-[a-f0-9]{6}$/, 'editable in the panel');
    const words = `${u.title} ${u.body} ${u.photoAlt} ${u.linkLabel}`;
    assert.ok(!/[\u2012-\u2015\u2212]/.test(words), 'no long dashes');
    assert.ok(!/[\u2190-\u21ff\u2197]/.test(words), 'no arrows');
    assert.ok(!/Maneka Gandhi/.test(words));
    assert.ok(!/\d,\d{3}/.test(words), 'no commas in numbers');
  }
  const kind = KIND, oped = OPED, awbi = WINTER;
  assert.equal(kind.kind, 'notice');
  assert.match(kind.body, /Animal Welfare Board of India \(AWBI\)/);
  assert.equal(kind.linkLabel, 'Read the full AWBI circular');
  assert.match(kind.link, /^https:\/\/www\.awbi\.gov\.in\/uploads\/circular\//);
  assert.equal(oped.kind, 'news');
  assert.equal(awbi.kind, 'notice');
  /* every short form says what it stands for */
  assert.match(oped.body, /Committee for Control and Supervision of Experiments on Animals \(CCSEA\)/);
  assert.match(awbi.body, /Animal Welfare Board of India \(AWBI\)/);
  /* the piece in the site's own words: none of its sentences copied */
  assert.ok(!/We owe a debt of gratitude|an animal's inability to protest/i.test(oped.body));
});

test('each picture ships with the site, is its own, and is 16 by 9, so its frame shows it whole', () => {
  const seen = new Set();
  for (const u of U.SEED) {
    /* a YouTube film is its own cover, as in the panel (21 Dec 2026, Know Time 203) */
    if (!u.photo && u.media && u.media.kind === 'youtube') { assert.match(u.media.id, /^[\w-]{11}$/); assert.ok(!seen.has(`youtube:${u.media.id}`)); seen.add(`youtube:${u.media.id}`); continue; }
    assert.ok(U.isSitePicture(u.photo));
    const f = path.join(ROOT, u.photo);
    assert.ok(fs.existsSync(f), u.photo);
    const [w, h] = webpSize(f);
    assert.equal(w * 9, h * 16, `${u.photo} is ${w}x${h}`);
    assert.ok(w >= 1200);
    assert.ok(!seen.has(u.photo)); seen.add(u.photo);
  }
  assert.ok(!U.isSitePicture('/img/updates/../secret.webp'));
  assert.ok(!U.isSitePicture('https://elsewhere.example/img/updates/a.webp'));
});

test('the advisory is kept on the site and its link opens it', () => {
  const awbi = WINTER;
  assert.ok(fs.existsSync(path.join(ROOT, awbi.link)));
  assert.deepEqual(U.readMore(awbi.link), { ok: true, link: awbi.link });
  assert.deepEqual(U.readMore('https://peopleforanimalsindia.org/' + awbi.link), { ok: true, link: awbi.link });
  assert.equal(U.readMore('media/notices/../../firebase.json').ok, false);
  const pdf = fs.readFileSync(path.join(ROOT, awbi.link));
  assert.equal(pdf.toString('ascii', 0, 5), '%PDF-');
  assert.ok(!/outlook\.com/.test(pdf.toString('latin1')), 'no one\'s email left in the file');
  assert.ok(fs.existsSync(path.join(ROOT, OPED.link)));
});

test('written once into the panel\'s list; one taken off stays off', async () => {
  const db = memoryFirestore();
  U._resetSeed();
  await U.ensureSeed(db, true);
  /* the founder's film (21 Dec 2026) is newest, so first; the rest of this test is about the four before it */
  const FILM = '20261221-a0b203';
  const others = (l) => l.filter((u) => u.id !== FILM);
  const full = await U.publicList(db, Date.parse('2026-12-21T08:00:00Z'));
  assert.equal(full[0].id, FILM);
  assert.equal(full[0].media.kind, 'youtube');
  let list = others(await U.publicList(db, Date.parse('2026-12-17T08:00:00Z')));
  assert.deepEqual(list.map((u) => u.id), ['20261217-a5b1c7', '20261217-0bed1a', '20261217-c01d26', '20261217-b00c51']);
  assert.equal(list[1].date, '2026-12-17');
  assert.equal(list[1].photo, '/img/updates/lab-animals-op-ed-ambika-shukla.webp');
  assert.equal(list[2].kindLabel, 'Notice');
  assert.equal(list[0].card, '/img/updates/cards/awbi-be-kind-card.jpg');
  assert.equal(list[1].card, '');
  await U.remove(db, 'admin@x', '20261217-c01d26', Date.now());
  U._resetSeed();
  await U.ensureSeed(db, true);
  list = others(await U.publicList(db, Date.now()));
  assert.deepEqual(list.map((u) => u.id), ['20261217-a5b1c7', '20261217-0bed1a', '20261217-b00c51']);
  /* and edited in the panel like any other, keeping its picture */
  const again = await U.save(db, 'admin@x', Object.assign({}, OPED, { title: 'Ambika Shukla on the draft lab animal rules' }), Date.now());
  assert.ok(again.ok, again.message);
  assert.equal(others(await U.publicList(db, Date.now()))[1].title, 'Ambika Shukla on the draft lab animal rules');
  /* the panel's form has no card: an edit keeps it */
  const kind = Object.assign({}, KIND, { title: 'Be kind to all animals' }); delete kind.card;
  assert.ok((await U.save(db, 'admin@x', kind, Date.now())).ok);
  assert.equal(others(await U.publicList(db, Date.now()))[0].card, '/img/updates/cards/awbi-be-kind-card.jpg');
  U._resetSeed();
});

test('the chat knows them as soon as they are out', async () => {
  const list = U.SEED.map((u) => U.publicOf(Object.assign({}, u)));
  const now = Date.now();
  assert.equal((await A.updatesFor(null, 'what does PFA say about the lab animal rules?', now, list))[0].heading, OPED.title);
  assert.equal((await A.updatesFor(null, 'how do I keep stray dogs warm in winter', now, list))[0].heading, WINTER.title);
  assert.equal((await A.updatesFor(null, 'AWBI advisory on kindness to animals and fireworks', now, list))[0].heading, KIND.title);
  assert.equal((await A.updatesFor(null, 'any news from PFA?', now, list)).length, 2);
  assert.equal((await A.updatesFor(null, 'how do I donate', now, list)).length, 0);
  /* one that only shares words with the question never goes before the site's own pages */
  const weak = await A.updatesFor(null, 'report cruelty to a dog', now, list);
  assert.ok(weak.every((p) => !p.named));
  assert.ok((await A.updatesFor(null, 'what does PFA say about the lab animal rules?', now, list))[0].named);
  assert.match((await A.updatesFor(null, 'winter stray advisory', now, list))[0].text, /^Read the advisory: media\/notices\//);
});

test('every picture in the Newsroom, the bell and Latest is shown whole, never cut to its frame', () => {
  const js = read('assets/updates.js');
  const css = read('assets/updates.css');
  assert.match(js, /function wholePic\(p, alt\)/);
  assert.match(js, /pfa-bell__pic"><span>' \+ esc\(u\.kindLabel \|\| 'News'\) \+ '<\/span>' \+ wholePic\(p, ''\)/);
  assert.match(js, /plate\(u\) \+ wholePic\(u\.photo, u\.photoAlt\)/);
  assert.match(js, /\(p \? wholePic\(p, ''\) : ''\)/);
  assert.match(css, /\.pfa-bell__pic img\.pic-whole,\.nr-latest__pic img\.pic-whole,\.upd__media img\.pic-whole\{object-fit:contain;transform:none!important\}/);
  /* a document opens in a new tab */
  assert.match(js, /var ext = \/\^https\?:\/\.test\(u\.link\) \|\| \/\\\.pdf\$\/i\.test\(u\.link\)/);
});

test('the "Be kind" card is made to be passed on: a phone shares it, a computer saves it and copies the link', () => {
  const card = KIND.card;
  const f = path.join(ROOT, card);
  const b = fs.readFileSync(f);
  assert.equal(b[0], 0xff); assert.equal(b[1], 0xd8, 'a JPEG, which every chat app takes');
  let i = 2, size = null;
  while (i < b.length) { const m = b[i + 1]; const len = b.readUInt16BE(i + 2); if (m >= 0xc0 && m <= 0xc2) { size = [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]; break; } i += 2 + len; }
  assert.deepEqual(size, [1080, 1350], 'the 4:5 of a phone post');
  assert.ok(b.length < 400000);
  const js = read('assets/updates.js');
  assert.match(js, /if \(u\.card\) acts \+= '<button type="button" class="upd__link upd__share"/);
  assert.match(js, /navigator\.canShare\(\{ files: \[file\] \}\)/);
  assert.match(js, /a\.download = name/);
  assert.match(js, /location\.origin \+ '\/newsroom\.html#u-' \+ id/);
  assert.match(js, /'Card saved, link copied'/);
  /* the circular's link goes with the card */
  assert.match(js, /data-link="' \+ esc\(u\.link\)/);
  assert.match(js, /text: title \+ more \+ '\\n' \+ url/);
});

test('a newer wording replaces one nobody has edited; an edited one is left as it is', async () => {
  const db = memoryFirestore();
  U._resetSeed();
  const old = Object.assign({}, OPED, { body: 'Old words.', photoPrint: '', hidden: false, createdAt: OPED.publishedAt, createdBy: 'site', updatedAt: OPED.publishedAt, updatedBy: 'site' });
  delete old.id; delete old.rev;
  await db.collection('siteUpdates').doc(OPED.id).set(old);
  const mine = Object.assign({}, old, { updatedBy: 'admin@x', body: 'Edited in the panel.' });
  await db.collection('siteUpdates').doc(WINTER.id).set(mine);
  await U.ensureSeed(db, true);
  const list = await U.publicList(db, Date.parse('2026-12-17T10:00:00Z'));
  const by = Object.fromEntries(list.map((u) => [u.id, u]));
  assert.equal(by[OPED.id].body, OPED.body);
  assert.equal(by[WINTER.id].body, 'Edited in the panel.');
  U._resetSeed();
});

test('Notices read like a magazine front: the newest across the top, the rest in columns, one sentence each, the rest under + Read more', () => {
  const js = read('assets/updates.js');
  const css = read('assets/updates.css');
  assert.match(js, /if \(id === 'notices'\) \{/);
  assert.match(js, /function splitFirst\(t\)/);
  assert.match(js, /'<p class="mag__dek">' \+ esc\(first\[0\]\) \+ '<\/p>'/);
  assert.match(js, /class="mag__rest upd__rest" id="upd-rest-' \+ i \+ '" hidden>' \+ rest \+ acts/);
  assert.match(css, /\.mag__name\{margin:0;font-family:var\(--display,Marcellus/);
  assert.match(css, /\.mag__pic img\.pic-whole\{[^}]*object-fit:contain/);
  /* each first sentence is short enough to read at a glance */
  const first = (t) => t.split(/\n\n/)[0].match(/^.+?[.!?](?=\s|$)/)[0];
  for (const u of U.SEED) assert.ok(first(u.body).split(/\s+/).length <= 24, first(u.body));
});

test('the letter on illegal transport and slaughter sits low in Notices, whatever its date, with its book', async () => {
  assert.equal(TRANSIT.low, true);
  assert.ok(Date.parse(TRANSIT.publishedAt) > Date.parse(KIND.publishedAt), 'the newest of all');
  assert.match(TRANSIT.body, /People for Animals wants no animal killed at all/);
  assert.ok(TRANSIT.body.split(/\n\n/)[0].match(/^.+?[.!?](?=\s|$)/)[0].split(/\s+/).length <= 15);
  const db = memoryFirestore();
  U._resetSeed();
  await U.ensureSeed(db, true);
  const list = await U.publicList(db, Date.parse('2026-12-17T11:00:00Z'));
  assert.equal(list[list.length - 1].id, TRANSIT.id, 'last, under the others');
  const b = list[list.length - 1].book;
  assert.equal(b.pages.length, 16);
  assert.equal(b.pdf, 'media/notices/in-transit-reading-guide.pdf');
  for (const pg of b.pages) assert.ok(fs.existsSync(path.join(ROOT, pg)), pg);
  assert.ok(fs.existsSync(path.join(ROOT, b.pdf)));
  assert.ok(fs.existsSync(path.join(ROOT, TRANSIT.link)));
  /* an edit in the panel keeps its book and its place */
  const ed = Object.assign({}, TRANSIT, { title: 'Stop the illegal transport and slaughter of animals' }); delete ed.book; delete ed.low;
  assert.ok((await U.save(db, 'admin@x', ed, Date.now())).ok);
  const after = await U.publicList(db, Date.now());
  assert.equal(after[after.length - 1].id, TRANSIT.id);
  assert.equal(after[after.length - 1].book.pages.length, 16);
  U._resetSeed();
  /* nothing but the site's own book pages */
  assert.equal(U.bookOf({ pages: ['https://elsewhere.example/p.webp'] }), null);
  assert.equal(U.bookOf({ pages: ['/media/books/x/../p.webp'] }), null);
  assert.equal(U.bookOf({ pages: ['/media/books/x/page-01.webp'], pdf: 'javascript:alert(1)' }).pdf, '');
  /* no file carries anyone's email */
  for (const f of [b.pdf, TRANSIT.link]) assert.ok(!/@outlook\.com/.test(fs.readFileSync(path.join(ROOT, f)).toString('latin1')));
});

test('the book is read in the page: spreads on a wide screen, a page at a time on a phone, turned by chevrons, keys or a swipe', () => {
  const js = read('assets/updates.js');
  const css = read('assets/updates.css');
  assert.match(js, /function openBook\(id, from\)/);
  assert.match(js, /if \(!twoUp\(\)\) return Array\.from/);
  assert.match(js, /var out = \[\[0\]\];/, 'the cover alone');
  assert.match(js, /e\.key === 'ArrowRight'/);
  assert.match(js, /addEventListener\('touchend'/);
  assert.match(js, /<a class="pfa-book__pdf" download>Download the book<\/a>/);
  assert.match(js, /class="upd__link mag__book" data-book="/);
  assert.ok(!/[\u2190-\u21ff]/.test(js), 'chevrons are drawn, never arrow characters');
  assert.match(css, /\.pfa-book__spread\[data-n="2"\] img\{max-width:50%\}/);
  assert.match(css, /\.pfa-book__name\{margin:0;font-family:var\(--display,Marcellus/);
});

test('In Transit\'s flashcards: the owner\'s ten cards, short forms spelt out, in the site\'s theme, a report through the site\'s own form', async () => {
  const deck = TRANSIT.cards;
  assert.equal(deck.length, 10);
  const words = JSON.stringify(deck) + TRANSIT.cardsNote;
  assert.ok(!/[\u2012-\u2015\u2190-\u21ff\u21bb\u2715\u00b6]/.test(words), 'no long dashes, arrows or symbols');
  assert.match(words, /SDO \(Sub-Divisional Officer\)/);
  assert.match(words, /FSSAI \(Food Safety and Standards Authority of India\)/);
  assert.ok(!/Maneka Gandhi/.test(words));
  assert.equal(TRANSIT.rev, 2, 'replaces the first wording on the site');
  const pub = U.publicOf(Object.assign({}, TRANSIT));
  assert.equal(pub.cards.length, 10);
  assert.match(pub.cardsNote, /AC-02003\/2\/2025-AWBI/);
  assert.equal(U.cardsOf([{ q: 'only a question' }]), null);
  /* an edit in the panel keeps them */
  const db = memoryFirestore();
  U._resetSeed();
  await U.ensureSeed(db, true);
  const ed = Object.assign({}, TRANSIT); delete ed.cards; delete ed.cardsNote;
  assert.ok((await U.save(db, 'admin@x', ed, Date.now())).ok);
  const after = (await U.publicList(db, Date.now())).find((u) => u.id === TRANSIT.id);
  assert.equal(after.cards.length, 10);
  U._resetSeed();
  const js = read('assets/updates.js');
  const css = read('assets/updates.css');
  assert.match(js, /function openCards\(id, from\)/);
  assert.match(js, /class="upd__link mag__cards" data-cards="/);
  assert.match(js, /<a href="\/report\.html">Report cruelty<\/a>/);
  assert.ok(!/mailto:support@awbi/.test(js), 'no bare email report');
  assert.match(css, /\.pfa-cards__q\{[^}]*font-family:var\(--display,Marcellus/);
  assert.match(css, /\.pfa-cards\{[^}]*font-family:var\(--body/);
  assert.ok(!/#b42b14|#c53519/i.test(css), 'none of the deck\'s own reds');
});

test('Ambika Shukla\'s article itself opens in the site\'s own Instagram frame, wide enough to read', async () => {
  /* owner, 17 Dec 2026, with the post: "piece isnt visible in the newsroom site" */
  assert.deepEqual(OPED.post, { kind: 'instagram', id: 'Dg9l4YWTDEY', label: 'Read the full article' });
  assert.equal(OPED.rev, 3);
  assert.equal(U.postOf({ kind: 'instagram', id: 'bad id!' }), null);
  assert.equal(U.postOf({ kind: 'youtube', id: 'Dg9l4YWTDEY' }), null);
  const db = memoryFirestore();
  U._resetSeed();
  await U.ensureSeed(db, true);
  const ed = Object.assign({}, OPED); delete ed.post;
  assert.ok((await U.save(db, 'admin@x', ed, Date.now())).ok);
  assert.equal((await U.publicList(db, Date.now())).find((u) => u.id === OPED.id).post.id, 'Dg9l4YWTDEY', 'kept through an edit');
  U._resetSeed();
  const js = read('assets/updates.js');
  const css = read('assets/updates.css');
  assert.match(js, /class="upd__link mag__post" data-post="/);
  assert.match(js, /insta\(\{ title: pu\.title, article: true, media: \{ kind: 'instagram', id: pu\.post\.id, reel: false \} \}, ps\)/);
  assert.match(css, /\.upd-ig--article \.upd-ig__bar,\.upd-ig--article \.upd-ig__frame\{width:min\(100%,660px\)\}/);
});
