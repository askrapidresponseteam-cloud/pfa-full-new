'use strict';

/* Owner, 29 Nov 2026: "fetch relevant images from the internet/google.
   never have same images or black/blanks". An update that came without a
   picture gets a real photograph from Wikimedia Commons, about the animal
   it names, credited, and never one another update shows. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { memoryFirestore } = require('./_memory-firestore');
const P = require('../lib/auto-picture');
const U = require('../lib/site-updates');

const ROOT = path.join(__dirname, '..');
const NOW = Date.parse('2026-11-29T06:00:00Z');

/* Commons, answering a search with these files */
function commons(byQuery) {
  const asked = [];
  P._setFetch(async (url, opts) => {
    const q = new URL(url).searchParams.get('gsrsearch').replace(/ filetype:bitmap$/, '');
    asked.push({ q, ua: opts.headers['User-Agent'] });
    const files = byQuery[q] || [];
    const pages = {};
    files.forEach((f, i) => {
      pages[i] = { index: i + 1, title: `File:${f.name}`, imageinfo: [{ thumburl: `https://upload.wikimedia.org/wikipedia/commons/thumb/x/${f.name}/1200px-${f.name}`, descriptionurl: `https://commons.wikimedia.org/wiki/File:${f.name}`,
        mime: f.mime || 'image/jpeg', width: f.w || 3000, height: f.h || 2000,
        extmetadata: { Artist: { value: `<a href="x">${f.artist || 'A. Photographer'}</a>` }, LicenseShortName: { value: f.license || 'CC BY-SA 4.0' }, ImageDescription: { value: f.about || '' } } }] };
    });
    return { ok: true, json: async () => ({ query: { pages } }) };
  });
  return asked;
}

test('the search is for the animal the update names, in India, and a street dog when it names none', () => {
  assert.equal(P.queryFor({ title: 'Puppy rescued from a drain' }), 'Indian pariah dog');
  assert.equal(P.queryFor({ title: 'Calf saved in Delhi' }), 'cow street India');
  assert.equal(P.queryFor({ title: 'Kite festival: birds hurt by manja' }), 'black kite bird India');
  assert.equal(P.queryFor({ title: 'Offices closed on Sunday', body: '' }), 'Indian pariah dog');
});

test('only photographs: no maps, logos, drawings, small files or files without a free licence; the photographer and licence are named', async () => {
  commons({ 'cow street India': [
    { name: 'Map_of_cattle.jpg' }, { name: 'Cow_logo.png', mime: 'image/png' }, { name: 'Small_cow.jpg', w: 400, h: 300 },
    { name: 'Cow_drawing.jpg' }, { name: 'Nonfree_cow.jpg', license: 'Non-free media' }, { name: 'Cow.svg', mime: 'image/svg+xml' },
    { name: 'Cow_on_a_street_in_Varanasi.jpg', artist: 'Ravi Kumar', about: 'A cow on a street in Varanasi' }
  ] });
  try {
    const p = await P.pictureFor({ title: 'Calf saved in Delhi' }, []);
    assert.equal(p.page, 'https://commons.wikimedia.org/wiki/File:Cow_on_a_street_in_Varanasi.jpg');
    assert.match(p.url, /^https:\/\/upload\.wikimedia\.org\//);
    assert.equal(p.credit, 'Photo: Ravi Kumar, CC BY-SA 4.0, via Wikimedia Commons');
    assert.equal(p.alt, 'A cow on a street in Varanasi');
  } finally { P._setFetch(null); }
});

test('every update without a picture gets one of its own, never one another update shows; found once and kept', async () => {
  const asked = commons({ 'Indian pariah dog': [{ name: 'Dog_one.jpg' }, { name: 'Dog_two.jpg' }, { name: 'Dog_three.jpg' }] });
  const db = memoryFirestore();
  const put = (id, data) => db.collection('siteUpdates').doc(id).set(Object.assign({ status: 'published', kind: 'notice', publishedAt: new Date(NOW).toISOString() }, data));
  await put('20261120-aaaaaa', { title: 'Offices closed on Sunday' });
  await put('20261121-bbbbbb', { title: 'A stray dog adopted' });
  await put('20261122-cccccc', { title: 'Feeding drive' });
  await put('20261123-dddddd', { title: 'A film', media: { kind: 'youtube', id: 'dQw4w9WgXcQ' } });
  const env = process.env.K_SERVICE;
  process.env.K_SERVICE = 'api';
  try {
    const list = await U.publicList(db, NOW);
    const pics = list.filter((u) => u.media == null).map((u) => u.photo);
    assert.equal(pics.length, 3);
    assert.ok(pics.every((x) => /^https:\/\/upload\.wikimedia\.org\//.test(x)), 'each has a real photograph');
    assert.equal(new Set(pics).size, 3, 'no two the same');
    assert.ok(list.filter((u) => u.media == null).every((u) => /via Wikimedia Commons$/.test(u.photoCredit)), 'each credited');
    assert.equal(list.find((u) => u.media).photo, '', 'a YouTube film keeps its own cover');
    assert.ok(asked.every((a) => /^PeopleForAnimalsIndia\/1\.0 /.test(a.ua)), 'Commons is told who is asking, as it asks');
    /* kept: the next visitor costs no search */
    const n = asked.length;
    const again = await U.publicList(db, NOW + 1000);
    assert.equal(asked.length, n);
    assert.deepEqual(again.map((u) => u.photo), list.map((u) => u.photo));
  } finally { if (env === undefined) delete process.env.K_SERVICE; else process.env.K_SERVICE = env; P._setFetch(null); }
});

test('a search that finds nothing is tried again an hour later, not on every visit; nothing is looked up in tests or on a laptop', async () => {
  const asked = commons({});
  const db = memoryFirestore();
  await db.collection('siteUpdates').doc('20261120-aaaaaa').set({ status: 'published', kind: 'notice', title: 'Notice', publishedAt: new Date(NOW).toISOString() });
  assert.equal(P.live(), false, 'not live here');
  await U.publicList(db, NOW);
  assert.equal(asked.length, 0, 'no search outside the deployed site');
  process.env.K_SERVICE = 'api';
  try {
    await U.publicList(db, NOW);
    const first = asked.length;
    assert.ok(first > 0);
    await U.publicList(db, NOW + 10 * 60 * 1000);
    assert.equal(asked.length, first, 'not again within the hour');
    await U.publicList(db, NOW + 61 * 60 * 1000);
    assert.ok(asked.length > first, 'tried again after it');
  } finally { delete process.env.K_SERVICE; P._setFetch(null); }
});

test('the site may show Wikimedia Commons photographs, and a card names the photographer under the picture', () => {
  for (const f of ['vercel.json', 'firebase.json']) assert.match(fs.readFileSync(path.join(ROOT, f), 'utf8'), /img-src[^;]*https:\/\/upload\.wikimedia\.org/, f);
  const js = fs.readFileSync(path.join(ROOT, 'assets/updates.js'), 'utf8');
  assert.match(js, /<p class="upd__credit">/);
  assert.match(fs.readFileSync(path.join(ROOT, 'assets/updates.css'), 'utf8'), /\.upd__credit\{/);
});
