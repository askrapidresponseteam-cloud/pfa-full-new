'use strict';

/* owner, 12 Dec 2026: "there is a glitch in the player. fix holistically".
   "The end" sat over the NDTV film still playing at 11:24 of 12:53: YouTube
   says "ended" when an advert inside a film ends, and the player believed
   it. And one film on its own showed a strip of one picture, a ruler of one
   empty box, and previous, next and autoplay for films that are not there. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const js = fs.readFileSync(path.join(ROOT, 'assets/theatre.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'assets/theatre.css'), 'utf8');

test('only the film\'s own last seconds end it: an "ended" before then plays on', () => {
  assert.match(js, /var END_SLACK = 3;/);
  assert.match(js, /if \(e\.data === S\.ENDED\) \{\n[\s\S]{0,300}?if \(handle\.d > 0 && handle\.t < handle\.d - END_SLACK\) \{\n\s+try \{ handle\.player\.playVideo\(\); \} catch \(er\) \{\}/, 'YouTube');
  assert.match(js, /pl\.on\('ended', function\(\)\{ if \(!mine\(\)\) return; if \(handle\.d > 0 && handle\.t < handle\.d - END_SLACK\) \{ pl\.play\(\)/, 'Vimeo');
  /* the time is read fresh before the check */
  assert.match(js, /poll\(\);\n[\s\S]{0,400}?if \(e\.data === S\.ENDED\)/);
});

test('an end or up-next card goes as soon as the film plays again; an error card stays', () => {
  assert.match(js, /function endCardDown\(\)\{ if \(endCard && !\$\('#thCard'\)\.hidden\) card\(null\); \}/);
  assert.match(js, /if \(e\.data === S\.PLAYING \|\| e\.data === S\.BUFFERING\) endCardDown\(\);/);
  assert.match(js, /pl\.on\('play', function\(\)\{[^}]*endCardDown\(\);/);
  assert.match(js, /video\.addEventListener\('playing', function\(\)\{ \$\('#thSpin'\)\.hidden = true; endCardDown\(\);/);
  assert.match(js, /card\(\{ end: true, eyebrow: 'The end'/);
  assert.match(js, /card\(\{ end: true, eyebrow: 'Up next/);
  assert.doesNotMatch(js, /card\(\{ end: true, eyebrow: 'Not available'/);
});

test('one film on its own: no strip, no ruler, no previous, next or autoplay, no Long or Short label', () => {
  assert.match(css, /\.theatre\.is-single :is\(#thStrip,#thRule,#thPrev,#thNext,#thAuto\)\{display:none\}/);
  assert.match(css, /\.theatre\.is-single \.th-top \.mark::after\{display:none\}/);
  assert.match(js, /th\.classList\.toggle\('is-single', LIST\.length < 2\)/);
});
