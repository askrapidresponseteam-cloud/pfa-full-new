'use strict';

/* Two fixes of 11 Dec 2026.
   1. The panel's Online internship review (owner: "accept isnt working"):
      Accept without a score was refused by the server and the reason was
      printed at the top of the pane, out of sight, so the press seemed to do
      nothing. The score is checked first, the box lit up, and every word
      about the press is said right under the buttons.
   2. The Wall's form showed "Anything we should know" in the last look but
      never sent it, so an editor never read it. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('Accept with no score is stopped in the panel itself, with the reason under the buttons and the score box lit', () => {
  const a = read('admin.html');
  assert.match(a, /<p class="say ip-rsay" data-ip-rsay role="status" aria-live="polite"><\/p>/);
  assert.match(a, /if \(what === 'accept' && \(String\(score\)\.trim\(\) === '' \|\| !\(n >= 0 && n <= 10\)\)\) \{\n\s+scoreEl\.classList\.add\('is-bad'\); scoreEl\.focus\(\);\n\s+say\(here, 'Give a score from 0 to 10 to accept it\.', 'bad'\);/);
  assert.match(a, /if \(what === 'revise' && fb\.trim\(\)\.length < 5\) \{/);
  assert.match(a, /\.catch\(function \(err\) \{ b\.disabled = false; say\(here, err\.message, 'bad'\); \}\);/, 'what the server says comes back beside the buttons too');
  assert.match(a, /tone: 'good', show: true \}\);/);
  assert.match(a, /if \(said && said\.show\) \{ var sn = \$\('\[data-ip-say\]'\);/, 'and the word that it went through is brought into view');
  /* the server's rule stands: an accepted task carries a score */
  assert.match(read('lib/intern-store.js'), /if \(decision === 'accept' && \(s == null \|\| !\(s >= 0 && s <= 10\)\)\) throw fail\('BAD_SCORE'/);
});

test('the Wall sends what the sender wrote under "Anything we should know", with their consent', () => {
  const w = read('wall.html');
  assert.match(w, /<textarea id="wallNote" name="note"/);
  assert.match(w, /notes: \(function\(\)\{ var n = \(\$\('#wallNote'\) && \$\('#wallNote'\)\.value \|\| ''\)\.trim\(\); return \(n \? n \+ '\\n\\n' : ''\) \+ 'Consent given for PFA to show this on The Wall\.'; \}\)\(\)/);
  /* and the email to gandhim shows notes as "Anything else" */
  assert.match(read('lib/submission-forward.js'), /notes: 'Anything else'/);
});
