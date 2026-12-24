'use strict';

/* The assistant answers everything it can, properly (owner, 10 Dec 2026:
   "let the bot/pfa assistant.. also be working properly with claude..
   answer everything perfectly.. ensure even the articles search to work").
   What the live site showed that day: "can i feed street dogs near my home"
   came back empty (the written answer ran long and was thrown away whole),
   and "which article did she write about crows" was told the site names
   none. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const A = require('../lib/assist');
const FL = require('../assets/assistant-flows.js');
const { memoryFirestore } = require('./_memory-firestore');

const ROOT = path.join(__dirname, '..');
const NOW = Date.UTC(2026, 11, 10, 6, 0);
const CONFIG = { url: 'https://model.test/v1/messages', model: 'small-model', headers: { 'x-key': 'k' }, capInr: 200, inrPerUsd: 85, usdInPerM: 0.1, usdOutPerM: 0.5 };
const increment = (n) => require('firebase-admin/firestore').FieldValue.increment(n);
function provider(text, stop) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push(JSON.parse(init.body));
    return { ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text }], stop_reason: stop || 'end_turn', usage: { input_tokens: 900, output_tokens: 200 } }) };
  };
  return { fetch, calls };
}

test('a written answer that runs long keeps its whole sentences instead of being lost', async () => {
  const cut = '{"kind":"answer","use":[1],"task":"","answer":"Yes. Feeding community dogs is lawful. The ABC Rules 2023 recognise caregivers, and the courts have held that a resident association cannot stop it. Feed at one place and';
  const p = provider(cut, 'max_tokens');
  const out = await A.answer(memoryFirestore(), { q: 'can i feed street dogs near my home' }, { now: () => NOW, config: CONFIG, fetch: p.fetch, increment });
  assert.equal(out.ok, true);
  assert.equal(out.answer, 'Yes. Feeding community dogs is lawful. The ABC Rules 2023 recognise caregivers, and the courts have held that a resident association cannot stop it.');
  assert.equal(p.calls[0].max_tokens, 1000);
  assert.match(A.SYSTEM, /\{"kind":"answer\|chat\|unknown\|clarify","use":\[[^\]]*\],"task":"id or empty","answer":"\.\.\.","options":\["\.\.\."\] only with clarify\}/, 'the short fields first, the answer, then the choices of a question back');
  assert.equal(A.salvage('{"kind":"answer","use":[1],"answer":"Short'), null, 'no whole sentence: nothing kept');
});

test('the words people type find the words the site uses: street dogs are community dogs', () => {
  const found = A.retrieve('can i feed street dogs near my home', 8).map((d) => `${d.url} ${d.heading}`).join(' | ');
  assert.match(found, /feeding community dogs|community dog/i);
  const rwa = A.retrieve('my neighbours stop me feeding dogs', 8).map((d) => d.heading).join(' | ');
  assert.match(rwa, /RWA|The card\.|feeding/i);
});

test('her articles are found by what they are about, each with its own address', () => {
  const top = (q) => A.retrieve(q, 3)[0];
  assert.equal(top('which article did smt maneka sanjay gandhi write about crows').url, 'articles.html#a-how-interesting-are-crows');
  assert.equal(top('her column on leather').url, 'articles.html#a-plant-based-leather-has-arrived');
  assert.equal(top('has she written about frogs').url, 'articles.html#a-little-creatures-agony');
  assert.match(top('article on elephants').url, /^articles\.html#a-(on-pachyderms|as-go-the-elephants-so-go-the-trees)$/);
});

test('a page hidden in the panel is neither quoted nor linked', async () => {
  const p = provider('{"kind":"answer","use":[1],"task":"","answer":"Yes, it is lawful."}');
  await A.answer(memoryFirestore(), { q: 'is feeding community dogs legal' }, { now: () => NOW, config: CONFIG, fetch: p.fetch, increment, hiddenPages: ['laws'] });
  const text = p.calls[0].messages[0].content;
  const passages = text.split('PASSAGES:\n')[1].split('\n\nTASKS:')[0];
  assert.doesNotMatch(passages, /^\[\d\] What the law says|laws\.html/m);
  const route = fs.readFileSync(path.join(ROOT, 'lib/routes/assist.js'), 'utf8');
  assert.match(route, /require\('\.\.\/site-visibility'\)\.publicState\(\)/);
  assert.match(route, /hiddenPages, hiddenModules \}\);/);
});

test('in the chat: an article asked about is searched and listed; "can I feed" is answered before the card', () => {
  const s = FL.createSession({ lang: 'en' });
  s.start();
  const r = s.hear('has she written about bees');
  assert.equal(r.action && r.action.type, 'search');
  assert.equal(r.action.topic, 'articles');
  assert.equal(r.action.q, 'bees article');
  const done = s.done(r.action.id, { articles: true, rows: [
    { title: 'Action required on adulteration of Honey', url: 'articles.html#a-action-required-on-adulteration-of-honey', desc: '' },
    { title: 'On the brink of a crisis', url: 'articles.html#a-on-the-brink-of-a-crisis', desc: '' }] });
  const m = done.messages[0];
  assert.match(m.text, /^Smt\. Maneka Sanjay Gandhi has written on this\. Her articles, as the papers ran them:$/);
  assert.deepEqual(m.links.map((l) => l.href), ['articles.html#a-action-required-on-adulteration-of-honey', 'articles.html#a-on-the-brink-of-a-crisis']);
  const plain = FL.createSession({ lang: 'en' }); plain.start();
  const page = plain.hear('show me her articles');
  assert.equal(page.action, null, 'her articles, asked for as a whole, open the page');
  assert.equal(page.messages[0].links[0].href, 'articles.html');
  /* as on the site: the session reads the site's own paragraphs */
  const ix = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/assistant-answers.json'), 'utf8'));
  const docs = ix.passages.map((x) => ({ title: x.t, url: x.u, heading: x.h, text: x.x }));
  const feed = FL.createSession({ lang: 'en', docs: () => docs, pages: () => ix.pages, page: () => '/index.html' }); feed.start();
  const f = feed.hear('can i feed street dogs near my home');
  assert.match(f.messages[0].text, /^Yes\. Feeding community dogs is lawful\. The Animal Birth Control \(ABC\) Rules 2023 recognise caregivers/);
  assert.equal(f.messages[1].links[0].href, 'get-involved.html#caregiver');
  const ui = fs.readFileSync(path.join(ROOT, 'assets/assistant.js'), 'utf8');
  assert.match(ui, /whole words only: "bee" is not in "beetles"/);
});
