'use strict';

/* The landing page, from the owner's own design (28 Dec 2026: "use this as
   the landing page. and let there be become a member cta as well on the
   landing page. next to find a unit"). It took the place of the hero of
   25 Oct 2026 and the founder band under it. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const HTML = read('index.html');
const doc = new JSDOM(HTML).window.document;
const main = doc.getElementById('pfaHome');

test('the first screen: the headline, then Donate now, Find a unit and Become a member, in that order', () => {
  assert.equal(doc.querySelectorAll('h1').length, 1);
  assert.equal(doc.getElementById('heroTitle').textContent, 'A kinder world for every animal.');
  const doors = [...main.querySelectorAll('#welcome .actions a')].map((a) => [a.textContent, a.getAttribute('href')]);
  assert.deepEqual(doors, [['Donate now', 'donate.html'], ['Find a unit', 'units.html'], ['Become a member', 'get-involved.html#membership']]);
  assert.match(read('get-involved.html'), /<section class="gi__section" id="membership"/);
});

test('every door on it goes somewhere real', () => {
  for (const a of main.querySelectorAll('a[href]')) {
    const [file, id] = a.getAttribute('href').split('#');
    assert.ok(fs.existsSync(path.join(ROOT, file)), file);
    if (id) assert.match(read(file), new RegExp(`id="${id}"`), a.getAttribute('href'));
  }
  assert.ok(main.querySelector('[data-open-search]'), 'search can be reached from it');
  assert.ok(main.querySelector('#partner-online-vet[hidden]'), 'the online vet card, shown only while the service is open');
});

test('its pictures and film are files, each there, sized, and only the first loaded at once', () => {
  assert.doesNotMatch(main.innerHTML, /data:(image|video)|atob\(/, 'nothing packed into the page');
  assert.ok(HTML.length < 90000, 'a light page');
  const imgs = [...main.querySelectorAll('img')];
  imgs.forEach((img, i) => {
    assert.ok(fs.existsSync(path.join(ROOT, img.getAttribute('src'))), img.getAttribute('src'));
    assert.ok(img.getAttribute('width') && img.getAttribute('height'));
    assert.equal(img.getAttribute('loading'), i ? 'lazy' : null);
  });
  assert.ok(fs.statSync(path.join(ROOT, 'media/home-give.mp4')).size < 2e6);
  assert.equal(main.querySelector('video').getAttribute('preload'), 'none');
});

test('a gift: an amount is chosen or typed, and goes to the Donate page as it reads it', () => {
  const d = new JSDOM(HTML, { runScripts: 'outside-only' }); const w = d.window;
  const script = [...w.document.querySelectorAll('body > div > script, body script')].map((s) => s.textContent).find((t) => t.includes("'#give form'") && t.includes('elements.amt'));
  w.eval(script);
  const form = w.document.querySelector('#give form'), go = form.querySelector('.givebtn');
  assert.equal(form.getAttribute('action'), 'donate.html');
  assert.equal(go.textContent, 'Donate ₹1500');
  form.querySelector('button[value="5000"]').click();
  assert.equal(go.textContent, 'Donate ₹5000');
  form.dispatchEvent(new w.Event('submit', { cancelable: true }));
  assert.equal(form.elements.amt.value, '5000'); assert.equal(form.elements.freq.value, 'once');
  form.elements.amt.value = '750'; form.elements.amt.dispatchEvent(new w.Event('input'));
  assert.equal(go.textContent, 'Donate ₹750');
  assert.match(read('donate.html'), /q\.get\('freq'\), qa = digits\(q\.get\('amt'\)\)/);
});

test('no new face: the landing page loads only what it did', () => {
  const faces = [...HTML.matchAll(/<link rel="preload" href="(fonts\/[^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(faces, ['fonts/marcellus-latin.woff2']);
});

test('the first screen ends at the screen, with the announcement strip or without it', () => {
  assert.match(HTML, /#pfaHome \.stage\{margin-top:var\(--bar,81px\)\}/);
  assert.match(HTML, /#pfaHome \.pfa-ann ~ \.stage\{margin-top:0\}/);
  assert.match(HTML, /height:calc\(100svh - var\(--bar,81px\) - var\(--pfa-ann-h,0px\) - var\(--tabbar,0px\)\)/);
  assert.match(read('assets/announce.js'), /--pfa-ann-h/);
});

/* Owner, 30 Dec 2026: "can you add a section on shop as well on the landing page.. it shouldnt sound like mktng or sales" */
test('the shop on the landing page: four designs by name, each going to its own T-shirt, and nothing that sells', () => {
  const sec = main.querySelector('#designs'), shop = read('shop.html');
  const cards = [...sec.querySelectorAll('.path')]; assert.equal(cards.length, 4);
  cards.forEach((a) => {
    const id = a.getAttribute('href').split('#')[1];
    assert.match(shop, new RegExp(`<article class="item" id="${id}"[\\s\\S]{0,200}data-designer="${a.querySelector('h3').textContent}"`));
    assert.ok(a.querySelector('img').alt);
  });
  assert.doesNotMatch(sec.textContent, /₹|%|\b(buy|shop|sale|offer|discount|limited|exclusive|edition|now|price|cart|bag)\b|!/i);
  const V = require('../assets/site-visibility.js');
  assert.match(V.PFA_VISIBILITY.plan({ pages: ['shop'], modules: [] }, 'index').css, /\[data-needs-page="shop"\]\{display:none!important\}/);
  assert.equal(sec.getAttribute('data-needs-page'), 'shop');
});
