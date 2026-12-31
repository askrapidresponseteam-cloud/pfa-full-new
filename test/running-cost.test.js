'use strict';
/* What the site costs to run (owner, 31 Dec 2026: "how is pfa website
   consuming 1k per month ... keep in mind ux cannot be compromised"). */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { createDocument } = require('./_dom-shim.js');
const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

function page(body) {
  const asked = [];
  const on = {};
  const doc = createDocument(`<html><body>${body}</body></html>`);
  doc.addEventListener = (t, f) => { (on[t] = on[t] || []).push(f); };
  const win = { document: doc, location: { search: '', hash: '', pathname: '/index.html', href: 'https://x/', protocol: 'https:' }, navigator: {}, history: { replaceState() {}, pushState() {} }, localStorage: null, sessionStorage: null,
    matchMedia: () => ({ matches: false, addEventListener() {} }), addEventListener() {}, setTimeout: () => 1, clearTimeout() {}, requestAnimationFrame: () => 1, console, URL, URLSearchParams,
    fetch: (u) => { asked.push(String(u)); return Promise.resolve({ ok: true, json: () => Promise.resolve(JSON.parse(read('search-index.json'))) }); } };
  win.window = win; doc.defaultView = win;
  vm.runInContext(read('pfa-search.js'), vm.createContext(win));
  return { win, asked, fire: (t, target) => (on[t] || []).forEach((f) => f({ target, type: t })) };
}

test('the search index is fetched when somebody goes to search, once, and not when a page opens', async () => {
  const p = page('<p>A page</p>');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(p.asked, [], 'nothing on opening a page');
  assert.ok(p.win.PFASearch.search('donate', { limit: 3 }).rows.length, 'the curated rows answer at once');
  p.fire('pointerover', { closest: () => null });
  assert.deepEqual(p.asked, [], 'not for a pointer anywhere else');
  p.fire('touchstart', { closest: (s) => (s === '[data-open-search]' ? {} : null) });
  assert.deepEqual(p.asked, ['search-index.json'], 'a finger on the search button starts it');
  await new Promise((r) => p.win.PFASearch.ready(r));
  p.fire('focusin', { closest: () => ({}) });
  assert.equal(p.asked.length, 1, 'once');
  assert.match(read('pfa-search.js'), /render\(input\.value\);\n    warm\(\);/, 'opening the box starts it too');
  assert.match(read('assets/assistant.js'), /window\.PFASearch\.ready\(r\)/, 'and a question in the chat waits for it');
});

test('every unit photograph has a light copy made from the one on file, and the page draws them as they are needed', () => {
  const made = JSON.parse(read('data/unit-photos.json'));
  const originals = fs.readdirSync(path.join(ROOT, 'media/units')).filter((f) => /\.(jpe?g|png|webp)$/.test(f));
  assert.equal(originals.length, Object.keys(made).length, 'run python3 scripts/build-unit-photos.py');
  const html = read('units.html');
  const table = JSON.parse(/\/\* unit-photos \*\/(.*?)\/\* end \*\//.exec(html)[1]);
  for (const f of originals) {
    const slug = f.replace(/\.\w+$/, '');
    const bytes = fs.readFileSync(path.join(ROOT, 'media/units', f));
    assert.equal(made[slug].sha1, crypto.createHash('sha1').update(bytes).digest('hex'), `${f} changed: run python3 scripts/build-unit-photos.py`);
    assert.equal(table[slug], made[slug].ar);
    assert.ok(fs.statSync(path.join(ROOT, 'media/units/web', `${slug}.webp`)).size < 130000);
    assert.ok(fs.statSync(path.join(ROOT, 'media/units/web', `${slug}-s.webp`)).size < 20000);
  }
  assert.match(html, /new IntersectionObserver/);
  assert.match(html, /if \(!s \|\| photos\[ix\]\) return;/, 'only a photograph not in the table is looked for');
});

test('the panel: the heavy lists are not read on each half-minute refresh, and photographs are watched only while it is on screen', () => {
  const html = read('admin.html');
  assert.match(html, /mail-check' \+ \(quick \? '\?quick=1' : ''\)/);
  assert.match(html, /var quick = !after && missedKept && Date\.now\(\) - missedAt < 600000;/, 'after a press, and every ten minutes, it is read whole');
  assert.match(html, /\$\('#app'\)\.hidden \|\| document\.hidden\) return;\n    api\('\/api\/admin\/membership/);
  assert.match(html, /addEventListener\('visibilitychange', photoWatch\)/, 'at once when it is looked at again');
});

test('the database\'s indexes go up with a deploy, deleting none, and a failure stops nothing', () => {
  const ship = read('scripts/ship.sh');
  assert.match(ship, /--only firestore:indexes --non-interactive --project "\$PROJECT" \\\n  \|\| printf/);
  assert.doesNotMatch(ship, /firestore:indexes[^\n]*--force/);
});
