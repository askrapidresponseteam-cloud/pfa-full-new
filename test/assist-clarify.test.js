'use strict';

/* owner, 12 Dec 2026: "isnt this connected to claude. can you not ask basic
   questions to clarify and then give the perfect answer?" ("maneka" had
   brought Maneka's Picks, "maneka ma'ams contact" only the head office
   phones.) A question typed at the menu now goes to the writer first; it
   answers from the site's text, or asks one short question back with
   choices to tap; a plain command still starts at once; and when the
   writer cannot answer, the rules answer as before. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const A = require('../lib/assist');
require('../assets/assistant-nlu.js');
const FL = require('../assets/assistant-flows.js');
const { memoryFirestore } = require('./_memory-firestore');

const NOW = Date.UTC(2026, 11, 12, 6, 0);
const CONFIG = { url: 'https://model.test/v1/messages', model: 'm', headers: { 'x-key': 'k' }, capInr: 200, inrPerUsd: 85, usdInPerM: 0.1, usdOutPerM: 0.5 };
const increment = (n) => require('firebase-admin/firestore').FieldValue.increment(n);
function provider(obj) {
  const calls = [];
  const fetch = async (url, init) => { calls.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: JSON.stringify(obj) }], stop_reason: 'end_turn', usage: { input_tokens: 900, output_tokens: 80 } }) }; };
  return { fetch, calls };
}
const session = (on) => { const s = FL.createSession({ now: () => NOW, smart: () => on }); s.start(); return s; };

test('the writer may ask one short question back, with two to four choices, and no facts', async () => {
  assert.match(A.SYSTEM, /11\. ANSWER, DO NOT QUIZ\.[^']*Ask back ONLY when the message is a bare word or name[^']*Never ask back about a full question/, 'asks back only for a bare word or name (owner, 12 Dec 2026: dont ask clarify for every question)');
  const p = provider({ kind: 'clarify', use: [], task: '', answer: 'Happy to help. What would you like about Smt. Maneka Sanjay Gandhi?', options: ['How to contact her office', 'Her articles', 'Who she is'] });
  const out = await A.answer(memoryFirestore(), { q: 'maneka' }, { now: () => NOW, config: CONFIG, fetch: p.fetch, increment });
  assert.equal(out.ok, true);
  assert.equal(out.kind, 'clarify');
  assert.deepEqual(out.options, ['How to contact her office', 'Her articles', 'Who she is']);
  assert.deepEqual(out.links, []);
  /* a question back with fewer than two choices is no question back */
  const one = provider({ kind: 'clarify', use: [], task: '', answer: 'Which?', options: ['Only one'] });
  const r = await A.answer(memoryFirestore(), { q: 'maneka' }, { now: () => NOW, config: CONFIG, fetch: one.fetch, increment });
  assert.equal(r.ok, false);
});

test('in the chat: a typed question goes to the writer first; its question back comes with the choices to tap', () => {
  const s = session(true);
  let o = s.hear('maneka');
  assert.equal(o.action.type, 'search');
  assert.equal(o.action.first, true, 'read by the writer first');
  o = s.done(o.action.id, { rows: [], passage: null, people: [], written: { ok: true, kind: 'clarify', answer: 'What would you like about Smt. Maneka Sanjay Gandhi?', options: ['How to contact her office', 'Her articles'], task: '', links: [] } });
  assert.equal(o.messages[0].text, 'What would you like about Smt. Maneka Sanjay Gandhi?');
  assert.deepEqual(o.messages[0].chips.slice(0, 2).map((c) => c.value), ['How to contact her office', 'Her articles']);
  /* the choice tapped goes back to the writer, with the conversation */
  o = s.hear('How to contact her office');
  assert.equal(o.action.type, 'search');
  assert.equal(o.action.first, true);
  o = s.done(o.action.id, { rows: [], passage: null, people: [], written: { ok: true, kind: 'answer', answer: 'Her office is PFA\'s head office in Delhi: gandhim@exmpls.sansad.in, +91 11 2081 8191.', task: '', links: [{ label: 'Contact People for Animals', href: 'index.html#contact' }] } });
  assert.match(o.messages[0].text, /gandhim@exmpls\.sansad\.in/);
});

test('a plain command starts at once; with the writer off or unable, the rules answer as before', () => {
  const s = session(true);
  const d = s.hear('donate');
  assert.ok(!d.action || d.action.type !== 'search' || !d.action.first, 'donate is not sent to the writer');
  /* the writer has nothing: the rules take the same words, and do not ask it again */
  const t = session(true);
  let o = t.hear('why do peacocks dance in the rain');
  assert.equal(o.action.first, true);
  o = t.done(o.action.id, { rows: [], passage: null, people: [], written: null });
  if (o.action) { assert.equal(o.action.noModel, true); assert.ok(!o.messages.some((m) => /Looking it up/.test(m.text)), 'said once'); }
  /* the writer off from the start: exactly as before */
  const u = session(false);
  const r = u.hear('why do peacocks dance in the rain');
  assert.ok(!r.action || !r.action.first);
});

test('the contact passage gives the address, phones and email of the head office and her office', () => {
  const a = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets/assistant-answers.json'), 'utf8'));
  const c = a.passages.find((p) => p.u === 'index.html#contact');
  assert.ok(c);
  assert.match(c.x, /Smt\. Maneka Sanjay Gandhi/);
  assert.match(c.x, /\+91 11 2081 8191 or \+91 11 2081 8194/);
  assert.match(c.x, /gandhim@exmpls\.sansad\.in/);
});

test('a question the writer finds the site silent on goes on the panel\'s list to teach', () => {
  const s = session(true);
  let o = s.hear('do you run a cat cafe in pune');
  assert.equal(o.action.first, true);
  o = s.done(o.action.id, { rows: [], passage: null, people: [], written: { ok: true, kind: 'unknown', answer: 'The site does not cover that.', task: 'helpdesk', links: [] } });
  assert.equal(o.miss, 'do you run a cat cafe in pune');
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'lib/chat-learn.js'), 'utf8'), /nothing a visitor types becomes an\n   answer until a person at PFA writes one/);
});

test('what PFA taught in the panel goes first among the writer\'s passages', async () => {
  const taught = [{ q: 'does pfa run a cat cafe', also: ['cat cafe pune'], answer: 'PFA does not run cafes; its units shelter and treat animals.', link: 'units.html' }];
  const hits = await A.taughtFor(null, 'is there a pfa cat cafe in pune', NOW, taught);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].title, 'Answered by PFA');
  assert.equal(await A.taughtFor(null, 'how do i feed street dogs', NOW, taught).then((x) => x.length), 0);
  const p = provider({ kind: 'answer', use: [1], task: '', answer: 'PFA does not run cafes; its units shelter and treat animals.' });
  const out = await A.answer(memoryFirestore(), { q: 'is there a pfa cat cafe in pune' }, { now: () => NOW, config: CONFIG, fetch: p.fetch, increment, taught });
  assert.equal(out.ok, true);
  assert.match(p.calls[0].messages[0].content, /PASSAGES:\n\[1\] Answered by PFA, does pfa run a cat cafe: PFA does not run cafes/);
});

test('never two questions back in a row: a second one is answered by the rules', () => {
  const s = session(true);
  const clar = (q) => ({ rows: [], passage: null, people: [], written: { ok: true, kind: 'clarify', answer: q, options: ['One thing', 'Another'], task: '', links: [] } });
  let o = s.hear('maneka');
  o = s.done(o.action.id, clar('What would you like about her?'));
  assert.equal(o.messages[0].text, 'What would you like about her?');
  o = s.hear('One thing');
  o = s.done(o.action.id, clar('Which one thing?'));
  assert.notEqual(o.messages[0] && o.messages[0].text, 'Which one thing?');
});
