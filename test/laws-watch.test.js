'use strict';

/* Smt. Maneka Sanjay Gandhi on why the PCA Act's fine is no deterrent (PETA India's
   reel with PFA, from NDTV's The Changemakers, Season 6): placed under the
   laws page's point that PCA penalties are still token (owner, 8 Dec 2026:
   "where to best position this ... best place"). Not a newsroom story:
   policy and law live on the achievements and laws pages (5 Oct 2026). */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'laws.html'), 'utf8');

test('the reel sits under "PCA penalties are still token", opening in a new tab, with when it airs', () => {
  const card = /<h3>PCA penalties are still token, so do not stop there<\/h3>[\s\S]*?<\/article>/.exec(html);
  assert.ok(card, 'the card');
  assert.match(card[0], /<p class="up__watch"><a href="https:\/\/www\.instagram\.com\/reel\/DgsCeozBWV6\/" target="_blank" rel="noopener noreferrer">Watch Smt\. Maneka Sanjay Gandhi on why a 50 rupee fine is no deterrent<\/a><span>NDTV's The Changemakers, Season 6, on NDTV on 10 December 2026 at 10 a\.m\.<\/span><\/p>/);
  assert.equal((html.match(/DgsCeozBWV6/g) || []).length, 1, 'once on the page');
  assert.doesNotMatch(card[0], /[–—]/);
  const news = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'newsroom.json'), 'utf8'));
  assert.ok(!JSON.stringify(news).includes('DgsCeozBWV6'), 'not a newsroom story');
});

test('and, the laws page being hidden, it plays on the founder page as the newest of her reels (8 Dec 2026)', () => {
  const founder = fs.readFileSync(path.join(__dirname, '..', 'founder.html'), 'utf8');
  const list = /var VIDEOS = \[([\s\S]*?)\n    \];/.exec(founder)[1];
  assert.ok(list.indexOf("id:'DgsCeozBWV6'") < list.indexOf("id:'DTOAdZZEyUf'"), 'first, the newest');
  assert.match(list, /\{ src:'instagram', id:'DgsCeozBWV6',\n        url:'https:\/\/www\.instagram\.com\/reel\/DgsCeozBWV6\/',\n        title:'A maximum fine of just \\u20b950 for cruelty to animals\? How is that a deterrent\?', ratio:9\/16, poster:'img\/watch-05\.jpg', file:'', marked:true \}/);
  /* its still carries the reel's own badges: Instagram is not printed over them, but still read out */
  assert.match(founder, /<span class="vtile__src' \+ \(v\.marked \? ' vtile__src--quiet' : ''\) \+ '">' \+ label\(v\)/);
  assert.match(founder, /\.vtile__src--quiet\{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect\(0 0 0 0\)/);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'img', 'watch-05.jpg')), 'its still: the owner\'s own screenshot of the reel (9 Dec 2026)');
  /* a reel with no still is a dark tile, never a blank white box */
  assert.match(founder, /\.reel:not\(\.reel--photo\)\{background:#111;border-color:#111;color:#fff\}/);
  assert.match(founder, /\.reel:not\(\.reel--photo\) \.vtile__play svg\{fill:#fff\}/);
  /* one row however many reels; sideways below 1280px, never a lone tile */
  assert.match(founder, /\.reels\{display:grid;grid-template-columns:repeat\(var\(--reels,4\),minmax\(0,1fr\)\);/);
  assert.match(founder, /reels\.style\.setProperty\('--reels', String\(REELS\.length\)\);/);
  assert.match(founder, /@media \(min-width:720px\) and \(max-width:1279px\)\{\.reels\{grid-template-columns:none;grid-auto-flow:column;/);
});
