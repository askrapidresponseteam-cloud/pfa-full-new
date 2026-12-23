'use strict';

/* Owner, 23 Dec 2026, of PFA-CG-2026-00033 (the card in the case drawer
   beside Preview front and back): "signature issue not sorted. never have
   such issues creep in.. cannot look diff..".

   Two things are held here for good:
   1. Every card preview in the panel is the printed card, drawn by the same
      drawing as Preview front and back, so the two can never look
      different.
   2. On both printed cards the signature's ink never comes down onto
      "Smt. Maneka Sanjay Gandhi": not at any size, not at any place the
      studio can save, not from a value saved before this rule, and not by
      a value sent straight to the server. Checked by really drawing the
      card and measuring where the signature and the name land. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
/* the signature picture: 438 rows, the ink in rows 27 to 410 */
const INK_FOOT = 27 / 438;
/* the capitals of a sans serif stand about 0.72 of the type size */
const CAP = 0.72;

/* a canvas that keeps what is drawn on it */
function recorder() {
  const calls = [];
  let font = '10px sans-serif';
  let m = [1, 0, 0, 1, 0, 0];
  const ctx = new Proxy({}, {
    get(t, k) {
      if (k === 'font') return font;
      if (k === 'calls') return calls;
      if (k === 'measureText') return (s) => ({ width: String(s).length * 7, actualBoundingBoxAscent: 7, actualBoundingBoxDescent: 2 });
      if (k === 'setTransform') return (a, b, c, d, e, f) => { m = [a, b, c, d, e, f]; };
      if (k === 'createLinearGradient' || k === 'createRadialGradient' || k === 'createPattern') return () => ({ addColorStop() {} });
      if (k === 'getImageData') return (x, y, w, h) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)), width: w, height: h });
      if (k === 'drawImage') return (img, ...a) => { calls.push({ op: 'image', img, a, m: m.slice() }); };
      if (k === 'fillText') return (s, x, y) => { calls.push({ op: 'text', s: String(s), x, y, font, m: m.slice() }); };
      if (k in t) return t[k];
      return () => {};
    },
    set(t, k, v) { if (k === 'font') font = v; else t[k] = v; return true; }
  });
  return { width: 0, height: 0, style: {}, getContext: () => ctx, ctx };
}
function sizeOfFont(f) { const x = /(\d+(?:\.\d+)?)px/.exec(f); return x ? Number(x[1]) : 0; }

function load(file) {
  const ctx = { window: {}, document: { createElement: () => recorder() }, Image: function () {}, setTimeout, console };
  ctx.window.document = ctx.document;
  vm.createContext(ctx);
  vm.runInContext(read(file), ctx);
  return ctx;
}

test('every card preview in the panel is the printed card, the same drawing as Preview front and back', () => {
  const html = read('admin.html');
  assert.doesNotMatch(html, /PFACardCheck\.inPlaceOf\(/, 'no other style of card in place of the printed one');
  const preview = html.slice(html.indexOf('function previewCard('), html.indexOf('function previewCard(') + 4000);
  assert.match(preview, /C\.draw\(/, 'a case\'s own preview draws the printed card');
  const queue = html.slice(html.indexOf('function drawAp('), html.indexOf('function drawAp(') + 2500);
  assert.match(queue, /C\.draw\(/, 'the To decide queue draws the printed card');
});

test('the colony caregiver card: the signature never comes down onto the printed name, at any size or place', () => {
  const box = load('assets/caregiver-card.js');
  const C = box.window.PFACaregiverCard;
  const sig = { naturalWidth: 1512, naturalHeight: 438, width: 1512, height: 438, complete: true };
  let checked = 0;
  for (let s = 20; s <= 300; s += 10) {
    for (const y of [-540, -100, 0, 10, 20, 43, 60, 200, 540]) {
      C.setSignature({ x: -20, y, s });
      const canvas = recorder();
      C.draw(canvas, 'front', { name: 'Test Person', cardId: 'PFA-CG-2026-00033', signatureImage: sig }, null, 860, 1);
      const calls = canvas.ctx.calls;
      const ink = calls.find((c) => c.op === 'image' && c.img === sig);
      const name = calls.find((c) => c.op === 'text' && /Maneka Sanjay Gandhi/.test(c.s));
      assert.ok(ink && name, 'both drawn');
      const inkBottom = ink.a[1] + ink.a[3] * (1 - INK_FOOT);
      const capTop = name.y - sizeOfFont(name.font) * CAP;
      assert.ok(inkBottom <= capTop, `size ${s}%, ${y} down: the ink ends at ${inkBottom.toFixed(1)}, the name starts at ${capTop.toFixed(1)}`);
      checked += 1;
    }
  }
  assert.ok(checked > 200);
  /* the case in the owner's picture: saved 43 down at 146%, now kept clear */
  assert.ok(C.setSignature({ x: -20, y: 43, s: 146 }).y < 43);
  /* up is never limited */
  assert.equal(C.setSignature({ x: 0, y: -200, s: 100 }).y, -200);
});

test('the membership card: the signature never comes down onto the printed name, at any size or place', async () => {
  const box = load('assets/member-card.js');
  /* the card loads its own pictures: the signature arrives 1512 by 438,
     anything else (the logo) another size, so the two are never mixed up */
  box.Image = function () {
    const img = { naturalWidth: 300, naturalHeight: 300, width: 300, height: 300 };
    Object.defineProperty(img, 'src', {
      set(v) {
        if (/signature/i.test(String(v))) { img.naturalWidth = img.width = 1512; img.naturalHeight = img.height = 438; }
        setTimeout(() => img.onload && img.onload(), 0);
      },
      get() { return ''; }
    });
    return img;
  };
  const M = box.window.PFAMemberCard;
  await M.ready();
  const isSig = (img) => img && img.width === 1512 && img.height === 438;
  let checked = 0;
  for (let s = 20; s <= 300; s += 10) {
    for (const y of [-540, -100, 0, 4, 10, 30, 200, 540]) {
      M.setSignature({ x: 0, y, s });
      const canvas = recorder();
      /* the signatory is on the back of the membership card */
      M.draw(canvas, 'back', { name: 'Test Person', number: 'PFA-MEM-2026-00004' }, { pxPerUnit: 1 });
      const calls = canvas.ctx.calls;
      const ink = calls.find((c) => c.op === 'image' && isSig(c.img) && c.a.length === 4);
      assert.ok(ink, 'the signature drawn');
      /* the name is drawn letter by letter (tracked); its first letter */
      const name = calls.find((c) => c.op === 'text' && c.s === 'S' && Math.abs(c.y - 420) < 3);
      const base = name ? name.y : 420;
      const capTop = base - 15 * CAP;
      const inkBottom = ink.a[1] + ink.a[3] * (1 - INK_FOOT);
      assert.ok(inkBottom <= capTop, `size ${s}%, ${y} down: the ink ends at ${inkBottom.toFixed(1)}, the name starts at ${capTop.toFixed(1)}`);
      checked += 1;
    }
  }
  assert.ok(checked > 200, `drawn and measured ${checked} times`);
  assert.equal(box.window.PFAMemberCard.setSignature({ x: 0, y: 300, s: 100 }).y, box.window.PFAMemberCard.signatureYMax(100));
});

test('the studio cannot move it there and the server never keeps it there', () => {
  const LAYOUT = require('../lib/certificate-layout.js');
  /* the server's sum is the cards' own */
  const cg = load('assets/caregiver-card.js').window.PFACaregiverCard;
  const mb = load('assets/member-card.js').window.PFAMemberCard;
  for (let s = 20; s <= 300; s += 1) {
    assert.equal(LAYOUT.CARD_Y_MAX.caregiver(s), cg.signatureYMax(s), `caregiver ${s}%`);
    assert.equal(LAYOUT.CARD_Y_MAX.member(s), mb.signatureYMax(s), `member ${s}%`);
  }
  /* a value saved before the rule is read back clear of the name */
  const old = LAYOUT.cardView({ cgSigX: -20, cgSigY: 43, cgSigS: 146 }, 'caregiver');
  assert.equal(old.y, LAYOUT.CARD_Y_MAX.caregiver(146));
  assert.equal(LAYOUT.cardView({ mbSigY: 300 }, 'member').y, LAYOUT.CARD_Y_MAX.member(100));
  /* a value sent straight to the server is kept at the lowest allowed */
  const r = LAYOUT.checkCard({ card: 'caregiver', x: 0, y: 500, s: 146 });
  assert.equal(r.ok, true);
  assert.equal(r.y, LAYOUT.CARD_Y_MAX.caregiver(146));
  /* the online cards keep their own design and their own setting */
  assert.equal(LAYOUT.cardView({ cgDcSigY: 300 }, 'caregiverOnline').y, 300);
  /* and the studio's slider stops there, at the size chosen */
  const studio = read('assets/admin-cert-layout.js');
  assert.match(studio, /function cardYMax\(card, size\) \{[\s\S]*?m\.signatureYMax\(size\)/);
  assert.match(studio, /cardRow\(card, 'y', 'Up \/ down', r\.y, Math\.min\(l\.y, cardYMax\(card, l\.s \|\| 100\)\), cardYMax\(card, l\.s \|\| 100\)\)/);
  assert.match(studio, /var sz = cardShow\(card, 's'[^\n]*\n\s*var y = cardShow\(card, 'y'/, 'the size first, then how low it may go');
  assert.match(studio, /It never comes down onto the printed name under it\./);
});
