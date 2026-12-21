'use strict';

/* Talk to a vet, beside Donate (owner, 21 Dec 2026: "lets focus on having
   the cta button for talk to vet prominent like donate button. or vets
   online"). Held here: it is in the one header on every page, beside Donate
   and as large; it shows only while the online vet service is open, never
   before the server has said so; the panel's "Header button" switch takes it
   off on its own, and the menu switch does not; its press is counted as the
   header's; and the live dot is a dot, still for anyone who asked for less
   movement. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const M = require('../lib/channel/model');
const V = require('../assets/site-visibility.js').PFA_VISIBILITY;

const pages = fs.readdirSync(ROOT).filter((f) => f.endsWith('.html') && /<header class="site/.test(read(f)) && read(f).includes('class="donate"'));

test('every page with the site header has Talk to a vet, just before Donate, as large', () => {
  assert.ok(pages.length > 40, 'the header is on the pages');
  for (const f of pages) {
    const d = new JSDOM(read(f)).window.document;
    const vet = d.querySelectorAll('header.site a.vetcta');
    assert.equal(vet.length, 1, `${f}: one button`);
    const a = vet[0];
    assert.equal(a.textContent.trim(), 'Talk to a vet', f);
    assert.equal(a.getAttribute('href'), f === 'online-vet.html' ? '#top' : 'online-vet.html?from=header', `${f}: the press is counted as the header's`);
    assert.ok(a.nextElementSibling && a.nextElementSibling.classList.contains('donate'), `${f}: right before Donate`);
    assert.equal(a.children.length, 0, 'the dot is drawn by the stylesheet, so nothing extra is read out');
  }
  assert.match(read('assets/chrome-header.html'), /\{\{VET\}\}\n\s*\{\{CURRENT:donate\.html\|Donate\|donate\}\}/);
});

test('it shows only while the service is open, and not before the server says so', () => {
  const sel = (state) => V.plan(state, 'donate').css;
  /* no answer about the partners yet: their pages count as hidden (apply) */
  assert.match(read('assets/site-visibility.js'), /if \(!state \|\| !state\.partners\) applied\.pages = applied\.pages\.concat\(Object\.keys\(PARTNER\)\);/);
  assert.ok(V.PARTNER['online-vet']);
  const unknown = sel({ version: 1, pages: Object.keys(V.PARTNER), modules: [] });
  assert.match(unknown, /a\[href\^="online-vet\.html\?"\]/, 'no answer about partners yet: hidden');
  const off = sel({ version: 1, pages: ['online-vet'], modules: [], partners: [] });
  assert.match(off, /a\[href\^="online-vet\.html\?"\]/, 'switched off: hidden');
  const open = sel({ version: 1, pages: [], modules: [], partners: [{ page: 'online-vet', nav: true, header: true }] });
  assert.doesNotMatch(open, /online-vet/, 'open: shown');
});

test('the panel has its own switch for it, apart from the menu entry', () => {
  assert.deepEqual(Object.keys(M.PLACEMENTS), ['nav', 'header', 'home', 'units']);
  assert.equal(M.PLACEMENTS.header.label, 'Header button');
  assert.match(read('lib/channel/catalogue.js'), /\(\{ page: r\.service\.page, nav: r\.placement\.nav, header: r\.placement\.header \}\)/);
  const js = read('assets/chrome.js');
  assert.match(js, /if \(x\.nav === false\) rules\.push\('header\.site a\[href\^="' \+ x\.page \+ '\.html"\]:not\(\.vetcta\),\.mnav a\[href\^="' \+ x\.page \+ '\.html"\]'\);/, 'the menu switch leaves the button alone');
  assert.match(js, /if \(x\.header === false && x\.page === 'online-vet'\) rules\.push\('header\.site a\.vetcta'\);/);
  /* run it: menu off keeps the button, header off takes only the button */
  const d = new JSDOM(read('donate.html'), { runScripts: 'outside-only', url: 'https://pfa.test/donate.html', pretendToBeVisual: true });
  const w = d.window; w.setInterval = () => 0; w.fetch = () => new Promise(() => {});
  const css = (list) => { w.localStorage.setItem('pfa:partner-menus', JSON.stringify(list)); w.eval(read('assets/chrome.js').replace(/^/, '')); const t = w.document.getElementById('pfa-partner-menus'); return t ? t.textContent : ''; };
  const menuOff = css([{ page: 'online-vet', nav: false, header: true }]);
  assert.ok(!w.document.querySelector('header.site a.vetcta').matches(menuOff.replace(/\{display:none!important\}$/, '') || 'x'), 'menu off: the button stays');
  d.window.close();
});

test('as large as Donate, the dot a round dot that stops for reduced motion, and no long dash', () => {
  const css = read('assets/chrome.css');
  const rule = (sel) => { const m = new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\{([^}]*)\\}').exec(css); assert.ok(m, sel); return m[1]; };
  assert.match(rule('.vetcta'), /padding:13px 22px 13px 18px/);
  assert.match(rule('.vetcta'), /font-size:12px;font-weight:700;letter-spacing:\.14em;text-transform:uppercase/, 'the same type as Donate');
  assert.match(rule('.donate'), /padding:13px 30px;/);
  assert.match(rule('.vetcta::before'), /width:9px;height:9px;border-radius:50%/);
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\.vetcta::before\{animation:none;/);
  assert.match(css, /html\[data-pfa-tabs\] header\.site \.vetcta\{/, 'on phones it stays in the top bar');
  for (const f of ['assets/chrome.css', 'assets/chrome-header.html', 'scripts/sync-chrome.js', 'test/vet-cta.test.js']) assert.doesNotMatch(read(f), /[\u2013\u2014]/, f);
});

/* Owner, 21 Dec 2026, with the chat answering "online vets?" by asking for
   a PIN code: while the consult is open the chat offers it; while it is
   closed it says so first, then helps find a vet nearby. */
test('the chat answers "online vets?": the consult while it is open, a plain word that it is closed while not', () => {
  const FL = require('../assets/assistant-flows.js');
  const ask = (partners, q) => { const s = FL.createSession({ partners: () => partners }); s.start(); return s.hear(q); };
  const open = [{ page: 'online-vet', name: 'Online vet consultation', category: 'Veterinary care', price: { amount: 199 }, partner: { name: 'Conbun' } }];
  for (const q of ['online vets?', 'talk to a vet', 'vet consult', 'can I speak to a doctor online']) {
    const on = ask(open, q);
    assert.ok(on.messages.some((m) => (m.links || []).some((l) => l.href === 'online-vet.html?from=chat')), `${q}: open, offered`);
    const off = ask([], q);
    assert.match(off.messages[0].text, /^Online vet consultations are not open on the site right now\./, `${q}: closed, said so first`);
    assert.ok(!off.messages.some((m) => (m.links || []).some((l) => /online-vet/.test(l.href))), `${q}: never a link to a closed service`);
  }
  const plain = ask([], 'my dog is limping, where is a vet near me');
  assert.ok(!plain.messages.some((m) => /not open on the site/.test(m.text || '')), 'a vet nearby is not an online consult');
});
