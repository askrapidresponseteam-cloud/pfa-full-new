'use strict';
/* The film player opens on pages that never set --display or --body (the home
   page plays "From PFA" films), so its stylesheet carries the site's fonts as
   fallbacks: the "From PFA" name is Marcellus everywhere, never the
   browser's plain sans (owner, 14 Dec 2026). */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const css = fs.readFileSync(path.join(__dirname, '..', 'assets', 'theatre.css'), 'utf8');
test('the film player names its own fonts, so its title is Marcellus on every page', () => {
  assert.ok(!/var\(--display\)/.test(css), 'a bare var(--display)');
  assert.ok(!/var\(--body\)/.test(css), 'a bare var(--body)');
  assert.match(css, /\.th-top \.mark\{font-family:var\(--display,Marcellus,/);
});
