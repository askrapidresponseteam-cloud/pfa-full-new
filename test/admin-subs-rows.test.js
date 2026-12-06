const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'assets', 'admin-subs.js'), 'utf8');

/* Owner, 6 Dec 2026: "load all of them as a list in rows and instead of
   load more button, load the more automatically on scroll". */
test('Submissions is a list of rows, one form a row, stacked on a phone', () => {
  assert.match(src, /'\.st\{position:relative;display:grid;grid-template-columns:minmax\(150px,1\.1fr\) 96px /);
  assert.match(src, /@media \(max-width:860px\)\{\.st\{grid-template-columns:1fr auto/);
  assert.doesNotMatch(src, /repeat\(auto-fill,minmax\(min\(100%,290px\),1fr\)\)/, 'no tile grid');
});
test('the next fifty are read as the end of the list comes near, with no button to press', () => {
  assert.match(src, /new IntersectionObserver\(/);
  assert.match(src, /rootMargin: '0px 0px 900px 0px'/);
  assert.match(src, /type=submissions&limit=50/);
  assert.match(src, /\$\('#subMore'\)\.hidden = !cursor \|\| Boolean\(watcher\);/, 'the button only where the end cannot be watched');
  assert.match(src, /if \(mine !== round\) return;/, 'a batch from before the filters changed is dropped');
  assert.match(src, /function near\(\)/, 'keeps reading while the end is still in view');
  assert.match(src, /!end\.offsetParent\) return;/, 'never reads on while Submissions is not showing');
});
