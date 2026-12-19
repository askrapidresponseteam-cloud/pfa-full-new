'use strict';

/* PFA's old site is where the unit photographs and the microsites' photographs
   were first taken from. It was peopleforanimalsindia.org, and that address
   has been this site since Oct 2026, so every fetch from it failed and a tree
   without those files could not be completed at deploy. Its files are kept in
   https://github.com/askrapidresponseteam-cloud/PFAcurrent and read from
   there; nothing is on Vercel (owner, 18 Dec 2026: "nothing on vercel. we
   are on firebase. remember."). */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const OLD_SITE = 'https://raw.githubusercontent.com/askrapidresponseteam-cloud/PFAcurrent/HEAD';
const OLD_PAGES = 'https://github.com/askrapidresponseteam-cloud/PFAcurrent/blob/HEAD';

test('the photographs are fetched from where the old site lives now', () => {
  const site = JSON.parse(read('data/site-photos.json'));
  for (const entry of [...site.photos, ...site.documents]) {
    assert.ok(entry.from.startsWith(OLD_SITE + '/'), `${entry.file} comes from ${entry.from}`);
  }
  const units = JSON.parse(read('media/units/manifest.json'));
  assert.equal(units.length, 80);
  for (const u of units) {
    assert.ok(u.page.startsWith(OLD_PAGES + '/units/details/'), `${u.city}: ${u.page}`);
    if (u.source) assert.ok(u.source.startsWith(OLD_SITE + '/uploads/unit/'), `${u.city}: ${u.source}`);
  }
  assert.match(read('scripts/fetch-unit-photos.js'), /process\.env\.PFA_OLD_SITE \|\| 'https:\/\/raw\.githubusercontent\.com\/askrapidresponseteam-cloud\/PFAcurrent\/HEAD'/);
  /* nothing the deploy reads or prints names Vercel */
  for (const f of ['data/site-photos.json', 'media/units/manifest.json']) assert.doesNotMatch(read(f), /vercel/i, f);
  assert.doesNotMatch(read('scripts/fetch-unit-photos.js').replace(/\/\*[\s\S]*?\*\//g, ''), /vercel/i);
  assert.doesNotMatch(read('scripts/fetch-site-photos.js').replace(/\/\*[\s\S]*?\*\//g, ''), /vercel/i);
  assert.equal(JSON.parse(read('package.json')).name, 'pfa-website');
});

test('nothing on the site still points at the old site\'s files on this site\'s own address', () => {
  const dead = /https?:\/\/(?:www\.)?peopleforanimalsindia\.org\/(?:front|uploads|public)\//;
  const files = fs.readdirSync(ROOT).filter((f) => f.endsWith('.html'))
    .concat(['data/site-photos.json', 'media/units/manifest.json', 'pfa-search.js']);
  for (const f of files) assert.doesNotMatch(read(f), dead, `${f} names a file that address no longer serves`);
  /* The old site is gone (26 Nov 2026: its Vercel address answers 402, "there
     is no vercel anymore. it is firebase"): no page falls back to it and the
     browser is not told to expect it. A photograph missing here shows its
     empty frame, as the founder page has always done when both failed. */
  for (const f of fs.readdirSync(ROOT).filter((x) => x.endsWith('.html'))) assert.doesNotMatch(read(f), /pf-acurrent\.vercel\.app/, f);
  assert.doesNotMatch(read('vercel.json'), /pf-acurrent/);
  assert.doesNotMatch(read('firebase.json'), /pf-acurrent/);
});

test('a local copy of the old site can stand in for it', () => {
  const { sourceOf } = require('../scripts/fetch-site-photos.js');
  const saved = process.env.PFA_OLD_SITE;
  try {
    delete process.env.PFA_OLD_SITE;
    assert.equal(sourceOf(OLD_SITE + '/front/img/center1.jpg'), OLD_SITE + '/front/img/center1.jpg');
    process.env.PFA_OLD_SITE = 'http://127.0.0.1:8200/';
    assert.equal(sourceOf(OLD_SITE + '/front/img/center1.jpg'), 'http://127.0.0.1:8200/front/img/center1.jpg');
  } finally {
    if (saved === undefined) delete process.env.PFA_OLD_SITE; else process.env.PFA_OLD_SITE = saved;
  }
});
