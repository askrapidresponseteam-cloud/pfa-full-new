const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const N = require('../assets/assistant-nlu.js');
const FL = require('../assets/assistant-flows.js');

/* Owner, 5 Dec 2026: "the 1st photo is creeping into the 2nd frame.. it
   should not happen so". */
test('the Founder frame is never shorter than the screen below the bar, at any width', () => {
  const html = read('index.html');
  const rules = html.match(/\.pfa-fndr\{[^}]*\}/g) || [];
  const sized = rules.filter((r) => /min-height:(?!0)/.test(r));
  assert.ok(sized.length >= 3, 'the frame is sized in three places');
  for (const r of sized) assert.match(r, /var\(--fill\)/, 'each of them takes at least the room there is: ' + r.slice(0, 80));
  assert.match(html, /--fill:calc\(100svh - var\(--bar,115px\) - var\(--tabbar,0px\)\)/);
});

test('the Founder photograph is whole at every size: contained at its own shape, never cover', () => {
  const html = read('index.html');
  assert.match(html, /\.pfa-fndr__media\{top:0;right:auto;bottom:auto;left:50%;transform:translateX\(-50%\);height:min\(100%,66\.7vw\);aspect-ratio:3\/2;/);
  assert.match(html, /\.pfa-fndr__media img\{object-fit:contain;object-position:50% 50%\}/);
});

/* Owner, 5 Dec 2026: "can u raise a ticket" opened a donation. */
function first(q) {
  const s = FL.createSession({ now: () => Date.parse('2026-12-05T06:00:00.000Z') });
  s.start();
  return s.hear(q);
}
test('"raise a ticket" and its kin open the help desk, never a donation', () => {
  for (const q of ['can u raise a ticket', 'raise a ticket', 'ticket', 'open a ticket for me', 'i want to raise a request', 'log an issue', 'raise a query', 'support ticket']) {
    assert.equal(N.intentOf(q)[0].id, 'desk', q);
    const o = first(q);
    const said = (o.messages || []).map((m) => m.text).join(' ');
    assert.match(said, /help desk/i, q + ': ' + said);
    assert.doesNotMatch(said, /CCAvenue|How much would you like to give/, q);
  }
});
test('"raise" is not read as "paise"; giving still opens a donation', () => {
  assert.deepEqual(N.intentOf('please raise it'), []);
  for (const q of ['raise funds for dogs', 'paise dena hai', 'i want to donate']) assert.equal(N.intentOf(q)[0].id, 'donate', q);
});
test('the request for the desk is not kept as the question itself', () => {
  const o = first('can u raise a ticket');
  assert.match((o.messages || []).map((m) => m.text).join(' '), /What would you like to ask PFA/);
});
