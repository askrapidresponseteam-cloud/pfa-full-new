'use strict';
/* A very ill animal (owner, 12 Dec 2026, a screenshot of "very ill dog"
   answered with the Academy's snakebite lesson: "very ill dog should
   suggest to take to vet. consult. right?"). The chat says to take it to a
   vet now, the signs that cannot wait and what not to do, in the Academy's
   own words, with Find help near me; "not eating" is not "beating"; and the
   writer finds the same lesson for these questions. */
const test = require('node:test');
const assert = require('node:assert/strict');
const N = require('../assets/assistant-nlu.js');
const FL = require('../assets/assistant-flows.js');
const A = require('../lib/assist');

const NOW = Date.UTC(2026, 11, 12, 14, 0);
const top = (q) => (N.intentOf(q)[0] || {}).id;
function ruleAnswer(q, smart) {
  const s = FL.createSession({ now: () => NOW, smart: () => !!smart });
  s.start();
  let o = s.hear(q);
  if (o.action && o.action.type === 'search' && o.action.first) o = s.done(o.action.id, { rows: [], passage: null, people: [], written: { ok: false, why: 'unknown' } });
  return o;
}

test('ill, sick, dying, vomiting, not eating: a sick animal, in English, Hinglish and Hindi', () => {
  for (const q of ['very ill dog', 'my dog is very sick', 'dog not eating and vomiting', 'dog is dying', 'sick cat what to do', 'puppy has diarrhoea', 'cow collapsed', 'mera kutta bimar hai', 'कुत्ता बीमार है', 'dog has fever and is weak'])
    assert.equal(top(q), 'sick', q);
});

test('cruelty still wins; a vet or unit near me is still help near me; eating is not beating', () => {
  assert.equal(top('someone is beating a dog'), 'report');
  assert.equal(top('someone poisoned my dog, he is vomiting'), 'report');
  assert.equal(top('nearest vet'), 'nearby');
  assert.equal(top('find a vet near me for my sick dog'), 'nearby');
  assert.equal(top('injured dog on the road'), 'nearby');
  assert.notEqual(top('dog not eating'), 'report', '"eating" is not a misspelling of "beating"');
  assert.notEqual(top('dog lying on the road'), 'sick', '"lying" is not "dying"');
});

test('the answer: to a vet now, the signs that cannot wait, what not to do, the Academy lesson and Find help near me; never the snakebite lesson or a report', () => {
  for (const smart of [false, true]) {
    const o = ruleAnswer('very ill dog', smart);
    const text = o.messages.map((m) => m.text).join(' ');
    assert.match(text, /needs a vet today, and now if it has collapsed/);
    assert.match(text, /Nothing by mouth if it is vomiting/);
    assert.match(text, /paracetamol/);
    assert.doesNotMatch(text, /[Ss]nakebite/);
    const last = o.messages[o.messages.length - 1];
    assert.deepEqual(last.links.map((l) => l.href), ['academy.html#g2']);
    assert.equal(last.chips[0].value, '#nearby', 'Find help near me, first');
  }
  const hi = ruleAnswer('mera kutta bahut bimar hai');
  assert.ok(hi.messages.some((m) => /पशु चिकित्सक|vet/.test(m.text)));
  const r = ruleAnswer('dog not eating and vomiting');
  assert.ok(!r.messages.some((m) => /report to PFA now/.test(m.text)), 'no cruelty report for a sick dog');
});

test('the writer is given the Academy’s emergency lesson for these questions', () => {
  for (const q of ['very ill dog', 'my dog is sick', 'dog not eating', 'puppy has diarrhoea', 'dog is dying what to do', 'cow collapsed']) {
    const found = A.retrieve(q);
    assert.ok(found.some((p) => p.url === 'academy.html#g2'), q);
  }
});

test('her columns never stand in for care: none is given for a sick animal, and one is when asked for', () => {
  for (const q of ['dog not eating', 'puppy has diarrhoea', 'my dog is sick', 'parvo in puppy']) assert.ok(!A.retrieve(q, 3).some((p) => /^articles\.html/.test(p.url)), q);
  assert.ok(A.retrieve('article about crows', 3).some((p) => p.url === 'articles.html#a-how-interesting-are-crows'));
  assert.ok(A.retrieve('what has maneka gandhi written on bird flu', 3).some((p) => p.url === 'articles.html#a-how-to-battle-bird-flu'));
});
