'use strict';

/* The films PFA puts on The Wall itself (data/wall-films.json; owner, 24 Dec
   2026): first on the wall, with a real frame, there even with no database. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const H = require('./_review-recheck-harness');

test('the Simbaz Sanctuary film opens Long form, before the films sent in, and never twice', async () => {
  const W = H.fresh({ latency: 0 });
  try {
    const WALL = require('../lib/routes/wall');
    const sent = (url) => ({ kind: 'PFA-S', fields: { url, wall: 'Long form, over three minutes', name: 'Asha' }, wall: { published: true } });
    await W.db.collection('submissions').doc('PFA-S-2026-00001').set(sent('https://vimeo.com/76979871'));
    await W.db.collection('submissions').doc('PFA-S-2026-00002').set(sent('https://youtu.be/jRAiybTETTA'));
    const films = JSON.parse((await H.call(WALL, { method: 'GET' })).raw).films;
    assert.deepEqual(films.map((f) => f.yt || f.vimeo), ['jRAiybTETTA', '76979871']);
    assert.equal(films[0].wall, 'long');
    assert.equal(films[0].credit, 'Paws Universe Foundation, Simbaz Sanctuary');
  } finally { W.restore(); }
});

test('every chosen film plays here, and its picture is a frame of it, not a designed thumbnail', () => {
  const data = JSON.parse(read('data/wall-films.json')).films;
  const films = require('../lib/routes/wall').chosen();
  assert.equal(films.length, data.length);
  for (const f of films) if (f.yt) assert.match(f.poster, new RegExp(`/${f.yt}/maxres[123]\\.jpg$`));
  assert.match(read('wall.html'), /\.is-long \.tile:only-child\{display:grid/, 'a lone film fills the width');
  assert.match(read('wall.html'), /\.wall__empty\[hidden\]\{display:none\}/, 'the invitation goes once there is a film');
});

test('site search and the chat know it', () => {
  assert.match(read('search-index.json'), /A home for the ones the world forgot/);
  assert.ok(require('../lib/assist.js').retrieve('film about simbaz sanctuary', 5).some((d) => d.url === 'wall.html#longform'));
});
