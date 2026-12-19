'use strict';

/* The sample card's downloads and its signature setting (owner, 19 Dec
   2026: "need option to download sample card in 8k png and pdf as well. +
   option to change size and pos of signature"). The PDF is written by the
   panel itself: its writer is read out of the file and run here. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const JS = read('assets/admin-cardcheck.js');
const DC = read('assets/admin-digital-cards.js');

function writer() {
  const from = JS.indexOf('  function pdfOf(');
  const to = JS.indexOf('  /* the card in `box` as a PDF');
  assert.ok(from > 0 && to > from, 'the PDF writer is in the file');
  return new Function(JS.slice(from, to) + '\nreturn pdfOf;')();
}

async function bytes(blob) { return Buffer.from(await blob.arrayBuffer()); }

function checkXref(buf) {
  const text = buf.toString('latin1');
  const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)[1]);
  assert.equal(text.slice(start, start + 4), 'xref');
  const lines = text.slice(start).split('\n');
  const count = Number(lines[1].split(' ')[1]);
  for (let n = 1; n < count; n += 1) {
    const at = Number(lines[2 + n].slice(0, 10));
    assert.equal(text.slice(at, at + String(n).length + 6), n + ' 0 obj', 'object ' + n + ' is where the table says');
  }
  return text;
}

test('the sample has an 8K front, an 8K back and a PDF of both sides', () => {
  for (const what of ['sample-8k-front', 'sample-8k-back', 'sample-pdf']) assert.ok(JS.includes('data-ccx="' + what + '"'), what);
  assert.match(JS, /var EIGHT_K = 7680;/);
  assert.match(JS, /-8K\.png'/);
  assert.match(JS, /stem \+ '\.pdf'/);
  assert.match(JS, /if \(what === 'sample-8k-front' \|\| what === 'sample-8k-back' \|\| what === 'sample-pdf'\) \{ sampleDownload\(what, button\); return; \}/);
  assert.match(JS, /return sampleDo\(what, b\);/);
});

test('the PDF: two pages the size of the card, with see-through corners', async () => {
  const pdfOf = writer();
  const side = { w: 4, h: 2, rgb: new Uint8Array([1, 2, 3, 4]), alpha: new Uint8Array([9, 9]) };
  const w = 85.6 / 25.4 * 72;
  const buf = await bytes(pdfOf([side, side], w, w * 0.63));
  assert.equal(buf.slice(0, 8).toString('latin1'), '%PDF-1.4');
  const text = checkXref(buf);
  assert.match(text, /\/Type \/Pages \/Count 2 /);
  assert.equal((text.match(/\/MediaBox \[0 0 242\.646 152\.867\]/g) || []).length, 2);
  assert.equal((text.match(/\/SMask \d+ 0 R/g) || []).length, 2);
  assert.match(text, /\/Filter \/FlateDecode/);
});

test('the PDF without deflate in the browser: a JPEG on white still opens', async () => {
  const pdfOf = writer();
  const side = { w: 4, h: 2, jpeg: new Uint8Array([255, 216, 255, 217]) };
  const text = checkXref(await bytes(pdfOf([side, side], 242, 152)));
  assert.match(text, /\/Filter \/DCTDecode/);
  assert.doesNotMatch(text, /\/SMask/);
});

test('the signature setting sits beside the sample, and turns the card to its back', () => {
  assert.match(JS, /sigFold\(kind === 'member' \? 'member' : 'caregiver', 'ccxs'\)/);
  assert.match(JS, /if \(fold\.open && card\) card\.setAttribute\('data-side', 'back'\);/);
  assert.match(DC, /var near = pre === 'ccx' \|\| pre === 'ccxs';/);
  assert.match(DC, /var both = near && kind === 'caregiver';/);
  assert.match(JS, /\.ccx__sig \.ct-sig__nudge\{grid-column:1 \/ -1\}/);
});

test('no long dashes in what was added', () => {
  assert.doesNotMatch(JS, /[\u2013\u2014]/);
  assert.doesNotMatch(DC, /[\u2013\u2014]/);
});

/* owner, 19 Dec 2026, with the PDF: "on preview it looks fine. but in pdf..
   it has shifted a lil to the right..fix. and also it is not scrolling" */
test('the picture and the PDF are the preview made larger: laid out at the width on screen', () => {
  assert.match(JS, /var W = r\.width >= 200 \? Math\.round\(r\.width\) : PX\.w;/);
  assert.match(JS, /st\.appendChild\(document\.createTextNode\(x\[0\] \+ flat\(W\)\)\);/);
  assert.match(JS, /var k = \(across \|\| \(PX\.mm \/ 25\.4\) \* PX\.dpi\) \/ W;/);
  assert.match(JS, /c\.width = Math\.round\(W \* k\); c\.height = Math\.round\(h \* k\);/);
  assert.doesNotMatch(JS, /width:' \+ PX\.w \+ 'px/, 'never laid out again at another width');
});

test('the sample and the cards scroll together, so nothing under the sample is out of reach', () => {
  assert.match(JS, /'<div class="ccx__scroll" data-ccx-scroll><div class="ccx__sample" data-ccx-sample hidden><\/div>'/);
  assert.match(JS, /\.ccx__scroll\{flex:1 1 auto;min-height:0;overflow:auto;/);
  assert.doesNotMatch(JS, /\.ccx__body\{flex:1 1 auto;overflow:auto/);
});
