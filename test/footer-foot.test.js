'use strict';
/* Owner, 25 Dec 2026: "why the footer has gone above". On a page shorter than
   the window the footer sat under the content with a blank strip below it. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const css = fs.readFileSync(path.join(__dirname, '..', 'assets', 'chrome.css'), 'utf8');

test('a short page keeps its footer at the foot of the window', () => {
  assert.match(css, /body:has\(> \.pfa-footer\)\{min-height:100vh;min-height:100svh;box-sizing:border-box\}/);
  assert.match(css, /body > \.pfa-footer\{position:sticky;top:100vh\}/);
});

test('a list opening in that footer does not push its heading from under the pointer', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'assets', 'chrome.js'), 'utf8');
  assert.match(js, /hold\(open, top\);/);
  assert.match(js, /body\.style\.minHeight = Math\.ceil\(body\.offsetHeight \+ up\) \+ 'px';/);
});
