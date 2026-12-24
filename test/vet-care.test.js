'use strict';

/* See a vet (data/vet-care.json): two places listed without looking like an
   advertisement, and found by site search, the chat's own rules and the
   writer behind it. Owner, 24 Dec 2026: "it should not look like an
   advertisement whatsoever", "right now, only paws universe and conbun",
   "ensure claude also finds on pfa assistant". */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const V = require('../scripts/build-vet-care.js');
const FL = require('../assets/assistant-flows.js');
const A = require('../lib/assist.js');
const W = (() => { const w = {}; new Function('window', read('assets/assistant-units.js'))(w); return w; })();
const page = read('units.html');
const section = page.slice(page.indexOf('<!-- vet-care:start'), page.indexOf('<!-- vet-care:end -->'));

function ask(q, opts) {
  const s = FL.createSession(Object.assign({ units: W.PFA_ASSIST_UNITS, vets: W.PFA_ASSIST_VETS }, opts));
  s.start();
  let o = s.hear(q);
  if (o.action && o.action.type === 'nearby') o = s.done(o.action.id, { units: FL.unitsNear(W.PFA_ASSIST_UNITS, { text: o.action.place }), place: o.action.place, at: opts && opts.at });
  return { text: (o.messages || []).map((m) => m.text).join('\n'), first: ((o.messages || [])[0] || {}).text || '', links: (o.messages || []).flatMap((m) => (m.links || []).map((l) => l.href)) };
}

test('the section is in step with its data, and lists only what the owner chose', () => {
  assert.equal(V.build(page), page);
  assert.deepEqual(V.read().map((e) => e.id), ['paws-universe', 'samuel-animal-world', 'conbun']);
  assert.deepEqual(W.PFA_ASSIST_VETS, V.read());
});

test('it does not look like an advertisement', () => {
  assert.doesNotMatch(section, /<img|<video|<svg|class="btn|\u20b9/, 'no logo, picture, filled button or price');
  assert.match(section, /This is not an advertisement\. PFA takes no money for this list and does not recommend one over another\./);
  assert.match(section, /Call first: ask if they are free now, what it will cost, and whether they treat street animals\./);
  assert.equal((section.match(/class="vc-row"/g) || []).length, 3, 'all drawn the same');
  for (const w of ['The best hospital in town', 'State-of-the-art care', 'Super speciality vets']) assert.match(w, V.SELLS);
  assert.doesNotMatch(read('index.html'), /Paws Universe|Conbun/i, 'not on the home page');
  assert.doesNotMatch(read('assets/chrome-header.html') + read('assets/chrome-footer.html') + read('data/newsroom.json'), /Paws Universe|Conbun/i, 'nor in the menu or the news');
});

test('the chat finds it: by name, by place, at night, in Hindi', () => {
  for (const q of ['paws universe', 'phone number of paws universe', 'emergency vet in ahmedabad', 'ahmedabad mein vet hospital', 'is there an animal hospital open at night in ahmedabad', 'my dog is hurt it is 2 am ahmedabad', '\u0930\u093e\u0924 \u092e\u0947\u0902 \u092a\u0936\u0941 \u0905\u0938\u094d\u092a\u0924\u093e\u0932 \u0905\u0939\u092e\u0926\u093e\u092c\u093e\u0926']) {
    const r = ask(q);
    assert.match(r.first, /Paws Universe/, q);
    assert.ok(r.links.includes('tel:+917945023371'), q);
  }
  assert.match(ask('24 hour vet hospital').first, /Where are you/, 'where they are comes first');
  assert.match(ask('best vet').first, /^PFA does not recommend one vet over another/);
  assert.match(ask('vet in anand', { at: [22.56, 72.95] }).text, /Paws Universe/, 'a town within a hundred kilometres');
});

test('it is not pushed at people who did not ask for a vet, or who are elsewhere', () => {
  assert.doesNotMatch(ask('do you have a unit in ahmedabad').text, /Paws Universe/);
  for (const q of ['emergency vet in mumbai', 'vet at night in delhi']) {
    const r = ask(q);
    assert.doesNotMatch(r.text, /Paws Universe/, q);
    assert.match(r.text, /No animal hospital there is on our list yet\./, q);
    assert.match(r.text, /A badly hurt animal needs a clinic, not a call\./, q);
  }
});

test('the Delhi ambulance: found in Delhi, by name and in Hindi, and never said to be open or free', () => {
  for (const q of ['animal ambulance in delhi', 'injured street dog in delhi need ambulance', 'samuel animal world', '\u0926\u093f\u0932\u094d\u0932\u0940 \u092e\u0947\u0902 \u0918\u093e\u092f\u0932 \u0915\u0941\u0924\u094d\u0924\u093e \u090f\u092e\u094d\u092c\u0941\u0932\u0947\u0902\u0938']) {
    const r = ask(q);
    assert.match(r.first, /Samuel Animal World/, q);
    assert.ok(r.links.includes('tel:+918802202238'), q);
  }
  assert.doesNotMatch(ask('animal ambulance in mumbai').text, /Samuel/);
  assert.doesNotMatch(ask('animal ambulance in ahmedabad').text, /Samuel/);
  assert.doesNotMatch(ask('do you have a unit in delhi').text, /Samuel/);
  assert.ok(A.retrieve('ambulance for injured dog in delhi', 8).some((d) => /88022 02238/.test(d.text) && /hours and charges are not known/.test(d.text)));
});

test('Conbun opens its own site until PFA\u2019s booking page is on, then that page', () => {
  assert.ok(ask('conbun').links.includes('https://www.conbun.com/'));
  const open = () => [{ page: 'online-vet', name: 'Online vet consultation', category: 'Veterinary care', partner: { name: 'Conbun' } }];
  const on = ask('conbun', { partners: open });
  assert.ok(on.links.includes('online-vet.html?from=chat') && !on.links.includes('https://www.conbun.com/'));
  assert.match(section, /data-vet-service="online-vet"/);
  const js = read('assets/partner-cards.js');
  assert.match(js, /data-vet-row/); assert.match(js, /row\.hidden = true/);
});

test('with the section hidden in the panel, neither the chat nor the writer names them', async () => {
  assert.doesNotMatch(ask('paws universe', { vets: () => [] }).text, /07945023371|079 4502 3371/);
  assert.match(read('assets/assistant.js'), /blocked\('units\.html#see-a-vet'\)/);
  let prompt = '';
  const deps = { config: { url: 'https://x', model: 'm', headers: {}, capInr: 1, inrPerUsd: 85, usdInPerM: 1, usdOutPerM: 1 }, taught: [], announcement: null, updates: [], increment: (n) => n,
    fetch: async (u, o) => { prompt = o.body; return { ok: true, json: async () => ({ content: [{ text: '{"kind":"chat","use":[],"task":"","answer":"ok then"}' }], usage: {} }) }; } };
  const db = { collection: () => ({ doc: () => ({ get: async () => ({ exists: false }), set: async () => {} }) }) };
  await A.answer(db, { q: 'emergency vet hospital in ahmedabad' }, deps);
  assert.match(prompt, /079 4502 3371/, 'shown while the section is');
  await A.answer(db, { q: 'emergency vet hospital in ahmedabad' }, Object.assign({ hiddenModules: ['units#see-a-vet'] }, deps));
  assert.doesNotMatch(prompt, /079 4502 3371/);
  assert.match(read('lib/routes/assist.js'), /hiddenPages, hiddenModules \}/);
});

test('the writer (Claude) is given the passage, and told how to speak of it', () => {
  for (const q of ['is there an animal hospital open 24 hours in ahmedabad', 'my dog had an accident at night in ahmedabad where do i take him', 'paws universe', 'which vet hospital does pfa list', 'raat ko ahmedabad mein vet']) {
    assert.ok(A.retrieve(q, 8).some((d) => d.url === 'units.html#see-a-vet' && /079 4502 3371/.test(d.text)), q);
  }
  for (const q of ['talk to a vet online', 'conbun', 'video call with a vet']) assert.ok(A.retrieve(q, 8).some((d) => /Conbun is an online service/.test(d.text)), q);
  assert.match(A.SYSTEM, /VETS AND HOSPITALS\. Name one only if a passage lists it/);
  assert.match(A.SYSTEM, /never recommend it/);
});
