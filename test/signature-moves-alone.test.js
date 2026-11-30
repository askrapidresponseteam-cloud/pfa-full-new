'use strict';

/* The signature moves alone (owner, 30 Nov 2026, of a letter whose closing
   line and "Smt. Maneka Sanjay Gandhi" had shifted with the signature: "when
   sign is moved, the text also moves now.. which should not be the case. fix
   this holistically in all places. logically").

   Everywhere a signature (or a seal) can be moved or resized in the panel,
   every word keeps its place, whatever is set:
     - a letter or certificate of appreciation on the letterhead;
     - a foreign contribution receipt and a utilization certificate;
     - the colony caregiver card and the membership card online;
     - the printed cards and the certificates, which draw each word at a
       place of its own and the signature apart from them.
   The real PDFs are made and every word's place read back. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const L = require('../lib/letters');
const FC = require('../lib/fc-docs');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const MM = 72 / 25.4;

/* every word the PDF draws and every picture, with where */
const PDFDocument = require('pdfkit');
let words = null;
let pictures = null;
let lines = null;
const realText = PDFDocument.prototype.text;
PDFDocument.prototype.text = function (str, x, y, ...rest) {
  if (words) words.push({ page: this.bufferedPageRange().count, text: String(str), x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100, size: this._fontSize });
  return realText.call(this, str, x, y, ...rest);
};
const realImage = PDFDocument.prototype.image;
PDFDocument.prototype.image = function (src, x, y, o) {
  if (pictures) pictures.push({ x, y, w: o && o.width, h: o && o.height });
  return realImage.call(this, src, x, y, o);
};
const realLineTo = PDFDocument.prototype.lineTo;
PDFDocument.prototype.lineTo = function (x, y) {
  if (lines) lines.push({ x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 });
  return realLineTo.call(this, x, y);
};
async function make(letter) {
  words = []; pictures = []; lines = [];
  const out = await L.pdfOf(letter, { number: 'PFA-LET-ABCDEF22' });
  const got = { pages: out.pages, words, pictures, lines };
  words = null; pictures = null; lines = null;
  return got;
}

const NOW = Date.parse('2026-11-30T06:00:00.000Z');
const RAYA = { id: 'P00001', name: 'Raya Shah', email: 'raya@example.com' };
function appreciation() {
  const t = L.TEMPLATES.appreciation;
  return L.check({ kind: 'appreciation', date: '2026-11-30', recipient: 'Raya Shah\n4 Temple Road, Udupi 576101', subject: t.subject, salutation: t.salutation, body: t.body.split('[Name]').join(RAYA.name).split('[Amount]').join('₹5000'), closing: t.closing, person: RAYA, signed: true, sealed: true }, NOW, true).values;
}

/* every way the studio can set the signature and the seal, to their limits */
const SETTINGS = [
  { sigY: 25 }, { sigY: -25 }, { sigX: 110 }, { sigX: -16 }, { sigSize: 110 }, { sigSize: 35 },
  { sealSize: 80 }, { sealSize: 20 }, { sealX: -130 }, { sealY: 25 }, { sealY: -25 },
  { sigSize: 110, sigX: 60, sigY: -25, sealSize: 80, sealX: -60, sealY: 25 },
  { sigSize: 35, sigX: -16, sigY: 25, sealSize: 20, sealX: 16, sealY: -25 }
];

test('a letter: the closing line, the name under the signature and every other word stay put, however the signature and the seal are set', async () => {
  const base = appreciation();
  assert.match(base.closing, /With heartfelt gratitude and best wishes\./);
  const plain = await make(base);
  assert.ok(plain.words.some((w) => /Maneka/.test(w.text)), 'her name is under the signature');
  for (const layout of SETTINGS) {
    const moved = await make(Object.assign({}, base, { layout }));
    assert.deepEqual(moved.words, plain.words, `no word moved with ${JSON.stringify(layout)}`);
    assert.equal(moved.pages, plain.pages);
    assert.deepEqual(moved.pictures[0], plain.pictures[0], 'nor the letterhead');
  }
});

test('a letter: the signature itself goes where it is sent, standing on the name at any size; the seal about its own middle', async () => {
  const base = appreciation();
  const [, s0, z0] = (await make(base)).pictures;
  const foot = (p) => p.y + p.h;
  const middle = (p) => p.y + p.h / 2;
  const name = (await make(base)).words.find((w) => /^Smt/.test(w.text) && w.y > s0.y);
  assert.ok(name.y - foot(s0) > 0 && name.y - foot(s0) < 6 * MM, 'the name just under the signature');
  const [, up] = (await make(Object.assign({}, base, { layout: { sigY: -10, sigX: 30 } }))).pictures;
  assert.ok(Math.abs((up.y - s0.y) + 10 * MM) < 0.01 && Math.abs((up.x - s0.x) - 30 * MM) < 0.01, '10 mm up and 30 mm right, exactly');
  for (const sigSize of [35, 50, 110]) {
    const [, s, z] = (await make(Object.assign({}, base, { layout: { sigSize } }))).pictures;
    assert.ok(Math.abs(s.w - sigSize * MM) < 0.01);
    assert.ok(Math.abs(foot(s) - foot(s0)) < 0.01, `at ${sigSize} mm its foot is still on the name`);
    assert.ok(Math.abs(s.x - s0.x) < 0.01, 'and it starts at the same left edge');
    assert.deepEqual(z, z0, 'the seal does not move when the signature is resized');
  }
  for (const sealSize of [20, 80]) {
    const [, s, z] = (await make(Object.assign({}, base, { layout: { sealSize } }))).pictures;
    assert.deepEqual(s, s0, 'the signature does not move when the seal is resized');
    assert.ok(Math.abs(middle(z) - middle(z0)) < 0.01, 'the seal grows about its own middle');
  }
});

test('a letter with no signature, or with a name of its own under it: the same', async () => {
  const base = appreciation();
  const typed = Object.assign({}, base, { signed: false });
  const t0 = await make(typed);
  const there = t0.words.filter((w) => /Maneka/.test(w.text));
  assert.ok(there.length >= 1);
  const t1 = await make(Object.assign({}, typed, { layout: { sigX: 80, sigY: 20, sigSize: 110, sealSize: 80 } }));
  assert.deepEqual(t1.words, t0.words, 'her typed name is not carried about by the signature\'s settings');
  const own = Object.assign({}, base, { signName: 'Smt. Maneka Sanjay Gandhi​' });
  assert.deepEqual((await make(Object.assign({}, own, { layout: { sigX: 60, sigY: 15 } }))).words, (await make(own)).words);
  const unsealed = Object.assign({}, base, { sealed: false });
  assert.deepEqual((await make(Object.assign({}, unsealed, { layout: { sigSize: 110, sigY: -20 } }))).words, (await make(unsealed)).words);
});

test('a long letter: the page the signing block lands on does not depend on the signature\'s size', async () => {
  const v = appreciation();
  for (let n = 2; n <= 7; n += 1) {
    const long = Object.assign({}, v, { body: Array(n).fill(v.body).join('\n\n') });
    const plain = await make(long);
    for (const layout of [{ sigSize: 110, sealSize: 80 }, { sigSize: 35, sealSize: 20 }]) {
      const moved = await make(Object.assign({}, long, { layout }));
      assert.equal(moved.pages, plain.pages, `${n} bodies, ${JSON.stringify(layout)}`);
      assert.deepEqual(moved.words, plain.words);
    }
  }
});

test('a foreign contribution receipt and a utilization certificate: the signing line and the names under it stay put', async () => {
  const T = FC.templateOf(null);
  const R = T.donors[0];
  const doc = { donorName: R.name, donorAka: R.aka, donorStatus: R.status, donorAddress: R.address, donorCountry: R.country, currency: 'USD', foreignAmount: '2664.92', inrAmount: '2,55,433', creditDate: '2026-10-09', utr: 'SWIFT', project: 'Animal ambulance for PFA Khamgaon', location: 'Khamgaon, Maharashtra' };
  const rows = [{ date: '2026-10-20', vendor: 'Shree Ganesh Motors', invoice: 'SGM/1187', desc: 'Ambulance body and cage', payRef: 'UTR SBIN1', amount: '231500' }];
  const receipt = FC.check({ kind: 'fc-receipt', date: '2026-11-26', doc }, NOW, true, T, L._shared).values;
  const uc = FC.check({ kind: 'fc-uc', date: '2026-11-26', doc: Object.assign({}, doc, { periodFrom: '2026-10-09', periodTo: '2026-11-25', rows }) }, NOW, true, T, L._shared).values;
  for (const letter of [receipt, uc]) {
    const plain = await make(letter);
    assert.ok(plain.pictures.length >= 3, 'the letterhead, the signature and the seal');
    const sig0 = plain.pictures[plain.pictures.length - 2];
    const seal0 = plain.pictures[plain.pictures.length - 1];
    for (const set of SETTINGS) {
      const layout = Object.assign({}, letter.layout, set, set.sigSize ? { sigSize: Math.min(set.sigSize, 80) } : {});
      const moved = await make(Object.assign({}, letter, { layout }));
      assert.deepEqual(moved.words, plain.words, `${letter.kind}: no word moved with ${JSON.stringify(set)}`);
      assert.deepEqual(moved.lines, plain.lines, 'nor the signing line or the table\'s rules');
      assert.equal(moved.pages, plain.pages);
    }
    const big = await make(Object.assign({}, letter, { layout: Object.assign({}, letter.layout, { sigSize: 70 }) }));
    const sig1 = big.pictures[big.pictures.length - 2];
    assert.ok(sig1.h > sig0.h, 'larger');
    assert.ok(Math.abs((sig1.y + sig1.h) - (sig0.y + sig0.h)) < 0.01, 'still standing on the signing line');
    assert.deepEqual(big.pictures[big.pictures.length - 1], seal0, 'and the seal where it was');
  }
});

test('the cards online: the signature\'s size is a scale from its foot, never room taken from the words', () => {
  const css = read('assets/digital-card.css');
  const rules = css.match(/\.dcm?__sign img\{[^}]*\}/g) || [];
  assert.equal(rules.length, 4, 'the caregiver card wide and upright, the membership card wide and narrow');
  for (const rule of rules) {
    assert.doesNotMatch(rule, /height:[^;}]*var\(--(ss|sfit|sx|sy)/, `its room in the card is its own size: ${rule.slice(0, 60)}`);
    assert.doesNotMatch(rule, /margin[^;}]*var\(--|padding[^;}]*var\(--|(^|[;{])(top|left|bottom|right):[^;}]*var\(--/, 'and it is never moved by anything that pushes its neighbours');
  }
  for (const sel of ['.dc__sign img', '.dcm__sign img']) {
    const first = rules.find((r) => r.startsWith(sel + '{'));
    assert.match(first, /transform-origin:0 100%/, 'it grows from its foot, on the line over the name');
    assert.match(first, /transform:translate\([^;}]*var\(--sx,0\)[^;}]*var\(--sy,0\)[^;}]*\) scale\(calc\(var\(--ss,1\) \* var\(--sfit,1\)\)\)/);
  }
  const js = read('assets/digital-card.js');
  /* the words are fitted against the card (over, crowd); only the signature is fitted against itself */
  assert.match(js, /shrinkSign\(front, signOver, ownSize\(front\)\);/);
  assert.match(js, /shrinkSign\(front, signOver\);/);
  assert.match(js, /shrinkSign\(back, signCrowd, ownSize\(back\)\);/);
  assert.match(js, /shrinkSign\(back, signCrowd\);/);
  assert.doesNotMatch(js, /shrinkSign\((front|back), (over|crowd)\b/);
  assert.match(js, /return under\.getBoundingClientRect\(\)\.top - img\.getBoundingClientRect\(\)\.height;/);
  const fitName = js.slice(js.indexOf('for (var i = 0; i < 12; i++) {'), js.indexOf("front.style.setProperty('--fit', String(best));"));
  assert.match(fitName, /var o = over\(\);/, 'the name steps down for the card\'s own details only');
  assert.doesNotMatch(fitName, /sign/i);
});

test('the printed cards and the certificates draw each word at a place of its own', () => {
  const member = read('assets/member-card.js');
  assert.match(member, /ctx\.drawImage\(signature, L\.pad \+ sigAt\.x, B\.sign\.nameBase - 16 - shh \+ sigAt\.y, sw, shh\);/, 'the signature from the name\'s line, plus its own move');
  assert.match(member, /tracked\(ctx, SIGNATORY\.name, L\.pad, B\.sign\.nameBase, B\.sign\.nameSize, 0\.12, 'left'\);/, 'the name where the design has it');
  assert.match(member, /tracked\(ctx, SIGNATORY\.role, L\.pad, B\.sign\.roleBase, B\.sign\.roleSize, 0\.12, 'left'\);/);
  for (const f of ['assets/member-card.js', 'assets/caregiver-card.js', 'assets/certificate.js']) {
    const src = read(f);
    const texts = src.match(/(fillText|tracked)\([^;]*;/g) || [];
    assert.ok(texts.length > 0, f);
    texts.forEach((t) => assert.doesNotMatch(t, /sigAt|layout\.(x|y|s)\b|sig\.(x|y|s)\b/, `${f}: a word placed by the signature's setting: ${t.slice(0, 80)}`));
  }
  const letters = read('lib/letters.js');
  assert.doesNotMatch(letters, /drawRuns\([^;]*L\.sig[XY]/, 'no word in a letter is placed by the signature\'s move');
  assert.doesNotMatch(letters, /const (rowH|blockH|nameH|slotH|sealBox) = [^;]*\bL\.(sig|seal)/, 'nor is the room for the signing block measured from it');
  assert.doesNotMatch(read('lib/fc-docs.js'), /const rowH = [^;]*\b(sigH|sealH|sigW|sealW|L\.)/);
});

/* ---- never on a ground of its own ---------------------------------------- */

/* Owner, 30 Nov 2026, of a signature shown on a white box over a card: "can
   never have that white bg.. think and implement". Every signature picture
   the site ships is ink on nothing, read here pixel by pixel; the server
   reads any picture chosen in the panel the same way and refuses one with a
   background, and passes over one already kept; a background drawn as a
   shape is left out of a signature added to the collection; and nothing in
   the site's styles paints anything behind a signature. */

const zlib = require('node:zlib');
const V = require('../lib/signature-vault');
const { memoryFirestore } = require('./_memory-firestore');

/* a PNG as a browser's canvas saves it; o.ground paints it solid white,
   o.noAlpha saves it without transparency, o.corner inks one corner pixel */
function picture(w, h, o) {
  const opt = o || {};
  const bpp = opt.noAlpha ? 3 : 4;
  const head = Buffer.alloc(25);
  head.writeUInt32BE(13, 0); head.write('IHDR', 4, 'latin1'); head.writeUInt32BE(w, 8); head.writeUInt32BE(h, 12); head[16] = 8; head[17] = opt.noAlpha ? 2 : 6;
  const raw = Buffer.alloc((w * bpp + 1) * h, opt.ground || opt.noAlpha ? 255 : 0);
  for (let y = 0; y < h; y += 1) raw[y * (w * bpp + 1)] = 0;
  const mid = Math.floor(h / 2);
  for (let x = Math.floor(w * 0.2); x < Math.floor(w * 0.8); x += 1) {
    const at = mid * (w * bpp + 1) + 1 + x * bpp;
    raw[at] = 0x19; raw[at + 1] = 0x3b; raw[at + 2] = 0x84; if (bpp === 4) raw[at + 3] = 255;
  }
  if (opt.corner) raw[1 + 3] = 255;
  const data = zlib.deflateSync(raw);
  const idat = Buffer.alloc(12 + data.length); idat.writeUInt32BE(data.length, 0); idat.write('IDAT', 4, 'latin1'); data.copy(idat, 8);
  const end = Buffer.alloc(12); end.write('IEND', 4, 'latin1');
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), head, idat, end]);
}
const url = (b) => 'data:image/png;base64,' + b.toString('base64');

test('every signature picture the site ships is ink on nothing, to the last pixel of its edge', () => {
  for (const f of ['assets/certificates/signature.png', 'assets/certificates/signature-print.png', 'lib/letter-art/signature.png']) {
    const r = V.inkOnly(fs.readFileSync(path.join(ROOT, f)));
    assert.equal(r.ok, true, `${f}: ${r.message || ''}`);
    assert.ok(r.clear > 0.9, `${f} is ${Math.round(r.clear * 100)}% see-through`);
  }
  /* the seal, drawn over the same paper */
  assert.equal(V.inkOnly(fs.readFileSync(path.join(ROOT, 'lib/letter-art/seal.png'))).ok, true);
  /* the vector the cards online use: one inked path, nothing behind it */
  const svg = read('assets/certificates/signature.svg');
  assert.doesNotMatch(svg, /<rect|<image|<circle|<polygon|<style|background|fill="(white|#fff(fff)?)"/i);
  assert.equal((svg.match(/<path\b/g) || []).length, 1);
  /* the master as PFA sent it has a white ground: it is only ever read for
     its ink (scripts/build-signature.js) and never goes to the site */
  assert.match(read('scripts/source/MG-Sign-Vector-Clean.svg'), /<rect width="984" height="298" fill="white"\/>/);
  assert.match(read('scripts/build-firebase.js'), /\^\(lib\|api\|test\|scripts\|functions\|_inline-extracts\|tools\)\\\//, 'scripts/ is not part of the public site');
  const served = ['assets', 'media', 'img'].flatMap((dir) => fs.readdirSync(path.join(ROOT, dir), { recursive: true }).map((f) => path.join(dir, String(f))));
  assert.deepEqual(served.filter((f) => /MG-Sign|sign.*clean/i.test(f)), [], 'the master is nowhere the site serves from');
  /* every page that shows a signature takes it from the built pictures or the route, never the master */
  for (const f of ['assets/digital-card.js', 'assets/member-card.js', 'assets/caregiver-card.js', 'assets/certificate.js', 'lib/routes/signature.js']) {
    assert.doesNotMatch(read(f), /MG-Sign|scripts\/source/, f);
  }
});

test('a picture chosen in the panel is read on the server: one with a background is refused, whatever drew it', () => {
  assert.equal(V.pictureOf(url(picture(3024, 876)), 'card').ok, true, 'ink on nothing');
  assert.equal(V.pictureOf(url(picture(2748, 748)), 'letter').ok, true);
  for (const [what, o] of [['a white ground', { ground: true }], ['no transparency at all', { noAlpha: true }], ['ink touching the edge', { corner: true }]]) {
    for (const place of ['card', 'certificate']) {
      const r = V.pictureOf(url(picture(3024, 876, o)), place);
      assert.equal(r.ok, false, `${what}, for ${place}`);
      assert.match(r.message, /has a background\. A signature is ink alone/);
    }
  }
  /* a ground that is see-through only in part still counts: more than half must be clear */
  const half = picture(3024, 876);
  assert.equal(V.inkOnly(half).ok, true);
  assert.equal(V.inkOnly(Buffer.from('not a picture at all, just words long enough to be read')).ok, false);
  assert.equal(V.inkOnly(picture(600, 174, { ground: true })).ok, false);
});

test('a picture with a background already kept is never handed out: the built-in signature is drawn instead', async () => {
  const db = memoryFirestore();
  const at = '2026-11-30T08:00:00.000Z';
  const col = db.collection(V.COLLECTION);
  await col.doc('use-card').set({ id: 'x', name: 'X', colour: '#193b84', png: picture(3024, 876, { ground: true }).toString('base64'), w: 3024, h: 876, updatedAt: at });
  await col.doc('use-certificate').set({ id: 'x', name: 'X', colour: '#193b84', png: picture(3024, 876).toString('base64'), w: 3024, h: 876, updatedAt: at });
  await col.doc('use-letter').set({ id: 'x', name: 'X', colour: '#193b84', png: picture(2748, 748, { noAlpha: true }).toString('base64'), w: 2748, h: 748, updatedAt: at });
  const quiet = console.error; console.error = () => {};
  try {
    assert.equal(await V.pictureFor(db, 'card'), null);
    assert.equal(await V.pictureFor(db, 'letter'), null);
    assert.ok((await V.pictureFor(db, 'certificate')).png.length > 0, 'a clear one is used as before');
    /* and the route sends the browser to the built-in picture */
    const handler = require('../lib/routes/signature').createHandler({ getDb: () => db });
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end() {} };
    await handler({ method: 'GET', query: { for: 'card', builtin: 'svg' } }, res);
    assert.equal(res.statusCode, 302);
    assert.equal(res.headers.Location, '/assets/certificates/signature.svg');
  } finally { console.error = quiet; }
});

test('a signature added to the collection: a background drawn as a shape is left out, the pen strokes kept', () => {
  const stroke = 'M98 268C97 267 98 266 99 265L110 233L130 250';
  for (const ground of ['M0 0H984V298H0Z', 'M0,0 L984,0 L984,298 L0,298 Z', 'm0 0 984 0 0 298 -984 0z', 'M2 2h980v294h-980z']) {
    const r = V.shapesOf(`<svg viewBox="0 0 984 298"><path fill="#ffffff" d="${ground}"/><path fill="#193b84" d="${stroke}"/></svg>`);
    assert.equal(r.ok, true, ground);
    assert.deepEqual(r.vector.paths.map((p) => p.d), [stroke], `${ground}: only the ink is kept`);
  }
  assert.equal(V.shapesOf('<svg viewBox="0 0 984 298"><path d="M0 0H984V298H0Z"/></svg>').ok, false, 'a ground alone is not a signature');
  assert.equal(V.shapesOf('<svg viewBox="0 0 984 298"><rect width="984" height="298" fill="white"/><path d="' + stroke + '"/></svg>').vector.paths.length, 1, 'a <rect> ground, as the master has, was never kept');
  /* strokes are not mistaken for a ground: a long underline, a small box, curves */
  assert.equal(V.isGround('M10 280H970', [0, 0, 984, 298]), false);
  assert.equal(V.isGround('M100 100H200V150H100Z', [0, 0, 984, 298]), false);
  assert.equal(V.isGround(stroke, [0, 0, 984, 298]), false);
  /* the real master: its one path of ink, nothing else */
  assert.equal(V.shapesOf(read('scripts/source/MG-Sign-Vector-Clean.svg')).vector.paths.length, 1);
});

test('nothing in the site paints behind a signature', () => {
  const css = read('assets/digital-card.css');
  for (const rule of css.match(/\.dcm?__sign[^{]*\{[^}]*\}/g) || []) assert.doesNotMatch(rule, /background|box-shadow|border:|outline/, rule.slice(0, 50));
  /* the panel draws a chosen signature on a cleared canvas, in ink only */
  const panel = read('assets/admin-signatures.js');
  assert.match(panel, /ctx\.clearRect\(0, 0, canvas\.width, canvas\.height\);/);
  assert.doesNotMatch(panel, /fillRect\(/, 'no ground is ever painted under it');
  assert.match(panel, /canvas\.toDataURL\('image\/png'\)/, 'saved with its transparency');
  for (const f of ['assets/member-card.js', 'assets/caregiver-card.js', 'assets/certificate.js']) {
    const src = read(f);
    const i = src.indexOf('drawImage(signature');
    if (i > 0) assert.doesNotMatch(src.slice(Math.max(0, i - 300), i), /fillRect\(/, `${f}: nothing filled under the signature just before it is drawn`);
  }
});
