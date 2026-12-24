'use strict';
/* The Wall's opening photograph (owner, 24 Dec 2026: it filled the whole page).
   Its size used to come only from assets/the-wall.js, so before the script ran
   it showed at its full 1600px. Its place is now in the stylesheet as well. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const css = fs.readFileSync(path.join(__dirname, '..', 'assets', 'the-wall.css'), 'utf8');

test('the opening photograph has a size and a place before any script runs', () => {
  const rules = [...css.matchAll(/\.tw \.hero-stage \.hero-media\{([^}]*)\}/g)].map((m) => m[1]);
  assert.strictEqual(rules.length, 2, 'one rule for a wide screen, one for a phone');
  for (const r of rules) for (const p of ['left', 'bottom', 'width', 'height']) {
    assert.match(r, new RegExp('(^|;)' + p + ':'), p + ' is set');
  }
  assert.match(rules[0], /height:105px/);
  assert.match(rules[1], /height:45px/);
});
