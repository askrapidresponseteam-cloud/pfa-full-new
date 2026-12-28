const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const N = require('../assets/assistant-nlu.js');
const FL = require('../assets/assistant-flows.js');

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
