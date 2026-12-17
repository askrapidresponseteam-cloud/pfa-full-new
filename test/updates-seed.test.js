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
  assert.equal(U.SEED.length, 2);
  for (const u of U.SEED) {
    const c = U.check(u);
    assert.ok(c.ok, c.message);
    assert.equal(c.photo, u.photo);
    assert.match(u.id, /^\d{8}-[a-f0-9]{6}$/, 'editable in the panel');
    const words = `${u.title} ${u.body} ${u.photoAlt} ${u.linkLabel}`;
    assert.ok(!/[\u2012-\u2015\u2212]/.test(words), 'no long dashes');
    assert.ok(!/[\u2190-\u21ff\u2197]/.test(words), 'no arrows');
    assert.ok(!/Maneka Gandhi/.test(words));
    assert.ok(!/\d,\d{3}/.test(words), 'no commas in numbers');
  }
  const [oped, awbi] = U.SEED;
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
  const awbi = U.SEED[1];
  assert.ok(fs.existsSync(path.join(ROOT, awbi.link)));
  assert.deepEqual(U.readMore(awbi.link), { ok: true, link: awbi.link });
  assert.deepEqual(U.readMore('https://peopleforanimalsindia.org/' + awbi.link), { ok: true, link: awbi.link });
  assert.equal(U.readMore('media/notices/../../firebase.json').ok, false);
  const pdf = fs.readFileSync(path.join(ROOT, awbi.link));
  assert.equal(pdf.toString('ascii', 0, 5), '%PDF-');
  assert.ok(!/outlook\.com/.test(pdf.toString('latin1')), 'no one\'s email left in the file');
  assert.ok(fs.existsSync(path.join(ROOT, U.SEED[0].link)));
});

test('written once into the panel\'s list; one taken off stays off', async () => {
  const db = memoryFirestore();
  U._resetSeed();
  await U.ensureSeed(db, true);
  let list = await U.publicList(db, Date.parse('2026-12-17T08:00:00Z'));
  assert.deepEqual(list.map((u) => u.id), ['20261217-0bed1a', '20261217-c01d26']);
  assert.equal(list[0].date, '2026-12-17');
  assert.equal(list[0].photo, '/img/updates/lab-animals-op-ed-ambika-shukla.webp');
  assert.equal(list[1].kindLabel, 'Notice');
  await U.remove(db, 'admin@x', '20261217-c01d26', Date.now());
  U._resetSeed();
  await U.ensureSeed(db, true);
  list = await U.publicList(db, Date.now());
  assert.deepEqual(list.map((u) => u.id), ['20261217-0bed1a']);
  /* and edited in the panel like any other, keeping its picture */
  const again = await U.save(db, 'admin@x', Object.assign({}, U.SEED[0], { title: 'Ambika Shukla on the draft lab animal rules' }), Date.now());
  assert.ok(again.ok, again.message);
  assert.equal((await U.publicList(db, Date.now()))[0].title, 'Ambika Shukla on the draft lab animal rules');
  U._resetSeed();
});

test('the chat knows them as soon as they are out', async () => {
  const list = U.SEED.map((u) => U.publicOf(Object.assign({}, u)));
  const now = Date.now();
  assert.equal((await A.updatesFor(null, 'what does PFA say about the lab animal rules?', now, list))[0].heading, U.SEED[0].title);
  assert.equal((await A.updatesFor(null, 'how do I keep stray dogs warm in winter', now, list))[0].heading, U.SEED[1].title);
  assert.equal((await A.updatesFor(null, 'any news from PFA?', now, list)).length, 2);
  assert.equal((await A.updatesFor(null, 'how do I donate', now, list)).length, 0);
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
