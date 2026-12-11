'use strict';

/* owner, 12 Dec 2026, of the library's Who is recognised shelf: "why so much
   gap and space". The Board's register is a wide page; it sat at the foot of
   a book's tall slot, with an empty block above it, alone in a five-across
   row. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('a wide page is marked, by the page and by the builder alike', () => {
  const html = read('library.html');
  for (const m of html.matchAll(/<span class="cover( cover--wide)?"><img class="cover__img" src="[^"]+" width="(\d+)" height="(\d+)"/g)) {
    assert.equal(!!m[1], Number(m[2]) > Number(m[3]), m[0]);
  }
  assert.match(html, /<span class="cover cover--wide"><img class="cover__img" src="media\/library\/covers\/awbi-recognised-organisations\.webp"/);
  assert.match(read('scripts/build-library.js'), /const wide = meta\.coverW && meta\.coverH && meta\.coverW > meta\.coverH;\n\s+return `<span class="cover\$\{wide \? ' cover--wide' : ''\}">/);
});

test('a shelf of wide pages drops the tall slot, and a lone document lies across its shelf with its whole description', () => {
  const css = read('assets/library.css');
  assert.match(css, /\.lib-grid:not\(:has\(\.cover:not\(\.cover--wide\)\)\) \.cover--wide\{aspect-ratio:auto;align-items:flex-start\}/);
  assert.match(css, /\.lib-grid:has\(> \.book:only-child\)\{grid-template-columns:minmax\(0,1fr\)\}/);
  assert.match(css, /\.lib-grid > \.book:only-child\{flex-direction:row;/);
  assert.match(css, /\.lib-grid > \.book:only-child \.book__blurb\{display:block;-webkit-line-clamp:unset;overflow:visible;/, 'its words are not cut off');
});
