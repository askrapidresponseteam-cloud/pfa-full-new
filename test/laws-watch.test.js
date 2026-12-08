'use strict';

/* Smt. Maneka Gandhi on why the PCA Act's fine is no deterrent (PETA India's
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
  assert.match(card[0], /<p class="up__watch"><a href="https:\/\/www\.instagram\.com\/reel\/DgsCeozBWV6\/" target="_blank" rel="noopener noreferrer">Watch Smt\. Maneka Gandhi on why a 50 rupee fine is no deterrent<\/a><span>NDTV's The Changemakers, Season 6, on NDTV on 10 December 2026 at 10 a\.m\.<\/span><\/p>/);
  assert.equal((html.match(/DgsCeozBWV6/g) || []).length, 1, 'once on the page');
  assert.doesNotMatch(card[0], /[–—]/);
  const news = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'newsroom.json'), 'utf8'));
  assert.ok(!JSON.stringify(news).includes('DgsCeozBWV6'), 'not a newsroom story');
});
