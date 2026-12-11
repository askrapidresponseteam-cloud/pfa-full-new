'use strict';

/* Vet reads (owner, 11 Dec 2026: "create a section under learn to fetch
   useful reads from todaysveterinarypractice.com ... cite credits ... pfa
   site to cite credits everywhere"). The journal reserves all rights, so
   the page never carries its text: each read is the article's own title,
   authors, issue and link, with a summary and key points in PFA's words,
   and the credit sits on every tile, above the reads and below them. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'vet-reads.html'), 'utf8');
const main = /<main>[\s\S]*<\/main>/.exec(html)[0];
const doc = () => new JSDOM(html).window.document;
const SRC = 'Today\'s Veterinary Practice';

test('vet reads sits under Learn, in the menu and the footer', () => {
  const head = fs.readFileSync(path.join(ROOT, 'assets', 'chrome-header.html'), 'utf8');
  const learn = head.slice(head.indexOf('{{GROUP:laws.html|Learn}}'));
  assert.match(learn.slice(0, learn.indexOf('</div>')), /\{\{CURRENT:vet-reads\.html\|Vet reads\}\}/);
  assert.match(fs.readFileSync(path.join(ROOT, 'assets', 'chrome-footer.html'), 'utf8'), /<a href="vet-reads\.html">Vet reads<\/a>/);
  assert.match(html, /<title>Vet reads \| People for Animals<\/title>/);
});

test('every read carries its credit, its authors, its issue and a link to the source', () => {
  const tiles = [...doc().querySelectorAll('.vr')];
  assert.equal(tiles.length, 12);
  const ids = new Set();
  for (const t of tiles) {
    assert.ok(/^v-[a-z0-9-]+$/.test(t.id) && !ids.has(t.id), t.id); ids.add(t.id);
    assert.ok(t.querySelector('.vr__title').textContent.trim(), t.id);
    assert.match(t.querySelector('.vr__by').textContent, /^By \S/, t.id);
    assert.equal(t.querySelector('.vr__src b').textContent, SRC, t.id);
    assert.ok(t.querySelector('.vr__src span').textContent.trim(), t.id);
    const a = t.querySelector('a.vr__go');
    assert.match(a.getAttribute('href'), /^https:\/\/todaysveterinarypractice\.com\/[a-z0-9_-]+\/[a-z0-9-]+\/$/, t.id);
    assert.equal(a.getAttribute('target'), '_blank');
    assert.match(a.getAttribute('rel'), /noopener/);
    assert.match(a.textContent, /Read the full article/);
    assert.ok(t.querySelector('.vr__sum').textContent.trim().length > 20, t.id);
    assert.ok(t.querySelectorAll('.vr__pts li').length >= 3, t.id);
    assert.match(t.querySelector('.vr__own').textContent, /Summarised by PFA in its own words/);
  }
});

test('the page credits the journal above the reads and below them', () => {
  const d = doc();
  assert.match(d.querySelector('.vrs__credit').textContent, /From Today's Veterinary Practice[\s\S]*NAVC \(North American Veterinary Community\)[\s\S]*PFA.s own/);
  assert.match(d.querySelector('.vrs__credit').textContent, /follow your own vet/);
  assert.match(d.querySelector('.vrs__note').textContent, /© Today's Veterinary Practice/);
});

test('nothing on the page is lifted whole from the source: summaries stay short', () => {
  for (const t of doc().querySelectorAll('.vr')) {
    const words = t.querySelector('.vr__sum').textContent.trim().split(/\s+/).length;
    assert.ok(words <= 25, t.id + ' summary has ' + words + ' words');
    for (const li of t.querySelectorAll('.vr__pts li')) assert.ok(li.textContent.split(/\s+/).length <= 40, t.id);
  }
});

test('the page keeps the house rules: no long dashes, no arrow characters, no commas in numbers', () => {
  assert.doesNotMatch(main, /[–—←-⇿]/);
  assert.doesNotMatch(main.replace(/<[^>]+>/g, ' '), /\d,\d{3}/);
  assert.doesNotMatch(html, /Maneka Gandhi/);
});

test('six reads show first, a subject shows only its reads, and the rest come on request', () => {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://pfa.test/vet-reads.html' });
  const w = dom.window; const d = w.document;
  const script = [...d.querySelectorAll('main script')].map((s) => s.textContent).join('\n');
  w.eval(script);
  const shown = () => [...d.querySelectorAll('.vr')].filter((t) => !t.hidden).length;
  assert.equal(shown(), 6);
  const more = d.querySelector('.vrs__morebtn');
  assert.equal(more.hidden, false);
  d.querySelector('.chip[data-subject="Ticks"]').click();
  assert.deepEqual([...d.querySelectorAll('.vr')].filter((t) => !t.hidden).map((t) => t.dataset.subject), ['Ticks', 'Ticks']);
  d.querySelector('.chip[data-subject=""]').click();
  more.click();
  assert.equal(shown(), 12);
  assert.equal(more.hidden, true);
});

test('a read reached by its address is shown and opened', () => {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://pfa.test/vet-reads.html#v-pain-in-cats' });
  const w = dom.window; const d = w.document;
  w.eval([...d.querySelectorAll('main script')].map((s) => s.textContent).join('\n'));
  const t = d.getElementById('v-pain-in-cats');
  assert.equal(t.hidden, false);
  assert.equal(t.querySelector('details').open, true);
});

test('the chat finds vet reads and names each read with its credit', () => {
  const FL = require('../assets/assistant-flows.js');
  const s = FL.createSession({ now: () => Date.parse('2026-12-11T06:00:00Z') });
  s.start();
  const o = s.hear('show me the vet reads');
  assert.ok(o.messages.some((m) => (m.links || []).some((l) => l.href === 'vet-reads.html')));
  /* owner, 11 Dec 2026: "vet reads" must never be taken for "find a vet" */
  for (const q of ['vet reads', 'vet read', 'what do vets say about heatstroke', 'reads for vets', 'tick articles', 'veterinary articles']) {
    const t = FL.createSession({ now: () => Date.parse('2026-12-11T06:00:00Z') }); t.start();
    let r = t.hear(q);
    /* a question goes to the site search first (and Claude on the live site); with nothing found, the chat still offers Vet reads */
    if (r.action && r.action.type === 'search') r = t.done(r.action.id, { rows: [] });
    assert.ok(r.messages.some((m) => (m.links || []).some((l) => l.href === 'vet-reads.html')), q);
  }
  for (const q of ['vet near me', 'find a vet']) {
    const t = FL.createSession({ now: () => Date.parse('2026-12-11T06:00:00Z') }); t.start();
    assert.match(t.hear(q).messages.map((m) => m.text).join(' '), /PIN code/, q);
  }
  const { vetReadPassages } = require('../scripts/build-answer-index.js');
  const ps = vetReadPassages(html);
  assert.equal(ps.length, 12);
  for (const p of ps) {
    assert.match(p.u, /^vet-reads\.html#v-/);
    assert.match(p.x, /from Today's Veterinary Practice \(/);
    assert.match(p.x, /summarised by PFA/);
  }
});
