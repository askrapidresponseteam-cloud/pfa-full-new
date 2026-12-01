'use strict';

/* The frame is the photograph, and the card can be saved as a picture
   (owner, 1 Dec 2026, of a square photograph standing between two white
   bands in the membership card's upright frame: "photo should fill. but
   ensure it is not overzoomed and underzoomed. and the card front and back
   should be downloadable. same applies for catc cards as well. no white
   borders etc").

   On both cards, online and printed: the frame takes the photograph's own
   shape, as large as fits the room kept for it, and the photograph fills it
   exactly. Nothing of it is cut away (the standing rule of 26 Oct 2026),
   nothing is added round it. And Check the cards saves either side of
   either card as a PNG with nothing white round it. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const SHAPES = [[900, 900, 'square'], [900, 1200, 'upright 3 by 4'], [1200, 900, 'wide 4 by 3'], [700, 1400, 'tall'], [1600, 800, 'very wide'], [40, 30, 'tiny']];
const near = (a, b) => Math.abs(a - b) < 1e-6;

function load(file, name) {
  const ctx = { window: {}, document: { createElement: () => ({ getContext: () => ({}) }), querySelectorAll: () => [], body: { contains: () => false } }, Image: function () {}, setTimeout, console };
  vm.createContext(ctx);
  vm.runInContext(read(file), ctx);
  return ctx.window[name];
}

test('the cards online: the frame takes the photograph\'s shape; nothing white behind or round it, nothing cut', () => {
  const css = read('assets/digital-card.css');
  const rule = (sel) => { const m = new RegExp(sel.replace(/[.>*]/g, '\\$&') + '\\{([^}]*)\\}').exec(css); assert.ok(m, sel); return m[1]; };
  for (const [room, inner] of [['.dc__photo', '.dc__photo>img,.dc__photo>.dc__nophoto'], ['.dcm__photo', '.dcm__photo>img']]) {
    const box = rule(room);
    assert.match(box, /container-type:size/, `${room}: the room the photograph may take`);
    assert.match(box, /place-items:center end/, 'against the right edge, centred in its height');
    assert.doesNotMatch(box, /background|border:|overflow:hidden|box-shadow/, `${room}: the room itself draws nothing: no mat, no edge`);
    const pic = rule(inner);
    assert.match(pic, /width:min\(100cqw,calc\(100cqh \* var\(--par,\.75\)\)\);height:auto;aspect-ratio:var\(--par,\.75\)/, 'as large as fits, in the photograph\'s own shape');
    assert.doesNotMatch(pic, /object-fit:contain|background:#fff|#ffffff|border:[^;]*#fff/, 'no bands and no white');
  }
  assert.doesNotMatch(css, /\.dcm?__photo[^{]*\{[^}]*(background:#ffffff|border:max\(2px,\.45cqw\) solid #fff|object-fit:contain)/, 'the white ground, the white border and the letterbox are gone');
  assert.match(rule('.dcm__photo'), /right:6%;top:25\.5%;width:28cqw;height:32\.8cqw/, 'the membership card\'s room: the upright frame\'s height, a little wider for a square or wide photograph');

  /* the shape is read from the photograph itself, once it has loaded */
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<!doctype html><body><div id="m"></div><div id="c"></div></body>', { runScripts: 'outside-only' });
  const w = dom.window;
  w.eval(read('assets/digital-card.js'));
  for (const [id, kind, sel] of [['m', 'member', '.dcm__photo'], ['c', 'caregiver', '.dc__photo']]) {
    const box = w.document.getElementById(id);
    w.PFADigitalCard.render(box, { kind, name: 'Asha Rao', id: 'X', number: 'KA 1', tier: 'Silver membership', url: 'https://pfa.test/c' }, { root: '', photo: 'data:image/png;base64,AAAA', controls: false });
    const img = box.querySelector(`${sel} > img`);
    assert.ok(img, `${kind}: the photograph is the frame's only child`);
    assert.equal(img.parentNode.style.getPropertyValue('--par'), '', 'upright until it has loaded');
    Object.defineProperty(img, 'naturalWidth', { value: 900 }); Object.defineProperty(img, 'naturalHeight', { value: 900 });
    img.dispatchEvent(new w.Event('load'));
    assert.equal(img.parentNode.style.getPropertyValue('--par'), '1', `${kind}: a square photograph, a square frame`);
  }
  w.close();
});

test('the printed membership card: the frame is the photograph, whatever its shape, inside the room and clear of the name', () => {
  const M = load('assets/member-card.js', 'PFAMemberCard');
  const room = { right: 594 + 211, y: 138, w: 240, h: 281 };
  for (const [w, h, why] of SHAPES) {
    const f = M.photoFrame({ width: w, height: h });
    assert.ok(near(f.w / f.h, w / h), `${why}: its own shape, so it fills its frame with nothing cut and nothing added`);
    assert.ok(near(f.x + f.w, room.right), `${why}: against the right edge`);
    assert.ok(near(f.y + f.h / 2, room.y + room.h / 2), `${why}: centred in the room's height`);
    assert.ok(f.w <= room.w + 1e-9 && f.h <= room.h + 1e-9, `${why}: inside the room`);
    assert.ok(near(f.w, room.w) || near(f.h, room.h), `${why}: as large as the room allows, never smaller`);
    assert.ok(f.x >= 51 + 503 + 8, `${why}: clear of the longest name`);
  }
  assert.deepEqual((({ x, y, w, h }) => [x, y, w, h].map(Math.round))(M.photoFrame({ width: 900, height: 1200 })), [594, 138, 211, 281], 'an upright photograph sits exactly where the frame always was');
  const js = read('assets/member-card.js');
  const front = js.slice(js.indexOf('function front('), js.indexOf('function back('));
  assert.match(front, /var P = photoFrame\(photo\);/);
  assert.match(front, /ctx\.drawImage\(photo, P\.from\.x \* pw, P\.from\.y \* ph, P\.from\.w \* pw, P\.from\.h \* ph, P\.x, P\.y, P\.w, P\.h\);/);
  assert.doesNotMatch(front, /#ffffff|#fff'/, 'no white behind the photograph');
});

test('the printed colony caregiver card: the same, with no white frame, and not even the corners rounded off', () => {
  const C = load('assets/caregiver-card.js', 'PFACaregiverCard');
  const room = C.photoRoom();
  assert.deepEqual([room.x, room.y, room.w, room.h], [612, 132, 192, 256], 'all of the room: the white border no longer takes 6 from each side');
  for (const [w, h, why] of SHAPES) {
    const f = C.photoFrame({ naturalWidth: w, naturalHeight: h });
    assert.ok(near(f.w / f.h, w / h), `${why}: its own shape`);
    assert.ok(near(f.x + f.w, room.x + room.w) && near(f.y + f.h / 2, room.y + room.h / 2), `${why}: against the right edge, centred`);
    assert.ok(near(f.w, room.w) || near(f.h, room.h), `${why}: as large as the room allows`);
    assert.ok(f.x >= room.x - 1e-9 && f.y >= room.y - 1e-9, `${why}: inside the room`);
  }
  const src = read('assets/caregiver-card.js');
  const front = src.slice(src.indexOf('function drawFront('), src.indexOf('function drawBack('));
  const photo = front.slice(front.indexOf('if (data.photoImage) {'), front.indexOf('} else {', front.indexOf('if (data.photoImage) {')));
  assert.match(photo, /var fit = photoFrame\(data\.photoImage\);/);
  assert.doesNotMatch(photo, /#ffffff|\.clip\(\)|rounded\(/, 'no white frame, and the photograph is never clipped');
});

test('Check the cards: Download the front and Download the back, for either card, as a picture with nothing white round it', () => {
  const js = read('assets/admin-cardcheck.js');
  assert.match(js, /<button type="button" class="ghost" data-ccx="dl-front">Download the front<\/button><button type="button" class="ghost" data-ccx="dl-back">Download the back<\/button>/);
  assert.match(js, /if \(what === 'dl-front' \|\| what === 'dl-back'\) \{ download\(what === 'dl-front' \? 'front' : 'back', b\); return; \}/);
  /* the card on the screen, made flat: one side, no turning, no shadow, no buttons */
  assert.match(js, /\.dc\[data-side="front"\] \.dc__back,\.dc\[data-side="back"\] \.dc__front\{display:none!important\}/);
  assert.match(js, /\.dc__face\{backface-visibility:visible!important;-webkit-backface-visibility:visible!important;box-shadow:none!important\}/);
  assert.match(js, /\.dc__acts,\.dc__hint,\.dc__noprint\{display:none!important\}/);
  /* its fonts and pictures go inside it, so it is the card and not a guess at it */
  assert.match(js, /urls\.forEach\(function \(u, i\) \{ if \(datas\[i\]\) css = css\.split\(u\)\.join\(datas\[i\]\); \}\);/);
  assert.match(js, /return asDataUrl\(new URL\(src, document\.baseURI\)\.href\)\.then\(function \(d\) \{ img\.setAttribute\('src', d\); \}\);/);
  /* 600 dots to the inch across 85.6 mm, and a PNG: see-through outside the rounded corners */
  assert.match(js, /var PX = \{ w: 856, dpi: 600, mm: 85\.6 \};/);
  assert.equal(Math.round(856 * ((85.6 / 25.4) * 600 / 856)), 2022);
  assert.match(js, /c\.toBlob\(function \(blob\) \{ if \(blob\) ok\(blob\); else no\(new Error\('The picture could not be saved\.'\)\); \}, 'image\/png'\);/);
  const picture = js.slice(js.indexOf('function picture(box, side)'), js.indexOf('function download(side, button)'));
  assert.doesNotMatch(picture, /fillRect|fillStyle|image\/jpeg/, 'no ground is painted under the card, and it is never flattened to a JPEG');
  assert.match(js, /a\.download = 'PFA-' \+ \(S\.kind === 'member' \? 'membership' : 'caregiver'\) \+ '-card-' \+ stem \+ '-' \+ side \+ '\.png';/);
  assert.match(js, /picture: picture,/);
});

/* ---- white bands a photograph was sent in ---------------------------------- */

/* The page a member sends a photograph from saves it upright on a white
   ground (assets/photo-editor.js), so the white bands in the owner's
   screenshot were inside the picture itself. photoBox sets them aside; here
   it is run on pictures made pixel by pixel. */
function boxOf(file, name, picture) {
  const { w, h, at } = picture;
  const canvas = { width: 0, height: 0, getContext: () => ({
    drawImage() {},
    getImageData(x, y, cw, ch) {
      const data = new Uint8ClampedArray(cw * ch * 4);
      for (let py = 0; py < ch; py += 1) for (let px = 0; px < cw; px += 1) {
        const c = at(Math.min(w - 1, Math.floor((px + 0.5) * w / cw)), Math.min(h - 1, Math.floor((py + 0.5) * h / ch)));
        data.set([c[0], c[1], c[2], 255], (py * cw + px) * 4);
      }
      return { data };
    }
  }) };
  const ctx = { window: {}, document: { createElement: () => canvas, querySelectorAll: () => [], body: { contains: () => false } }, Image: function () {}, setTimeout, console };
  vm.createContext(ctx);
  vm.runInContext(read(file), ctx);
  const api = ctx.window[name] || ctx.PFADigitalCard;
  return api.photoBox({ naturalWidth: w, naturalHeight: h, width: w, height: h });
}
const WHITE = [255, 255, 255]; const NEAR = [249, 250, 248]; const TEAL = [20, 90, 110]; const SKIN = [230, 190, 160];
/* a square photograph saved upright, 900 by 1200: 150 of white above and below */
const lettered = { w: 900, h: 1200, at: (x, y) => (y < 150 || y >= 1050 ? NEAR : (Math.hypot(x - 450, y - 500) < 150 ? SKIN : TEAL)) };
/* a tall one saved upright: white to either side */
const pillared = { w: 900, h: 1200, at: (x) => (x < 200 || x >= 700 ? WHITE : TEAL) };
/* a studio photograph on a white backdrop: white above the head, none below */
const studio = { w: 900, h: 1200, at: (x, y) => (y < 300 ? WHITE : (x < 520 ? SKIN : WHITE)) };
const plain = { w: 900, h: 900, at: () => TEAL };
const blank = { w: 900, h: 1200, at: () => WHITE };

test('white bands a photograph was sent in are set aside; anything else is the photograph, whole', () => {
  for (const [file, name] of [['assets/digital-card.js', 'PFADigitalCard'], ['assets/member-card.js', 'PFAMemberCard'], ['assets/caregiver-card.js', 'PFACaregiverCard']]) {
    const a = boxOf(file, name, lettered);
    assert.ok(a.y > 0.12 && a.y < 0.14 && a.x === 0, `${file}: the band above and below (an eighth each) is set aside`);
    assert.ok(Math.abs(a.par - 1) < 0.03, `${file}: what is left is the square photograph it was`);
    const b = boxOf(file, name, pillared);
    assert.ok(b.x > 0.21 && b.x < 0.24 && b.y === 0, `${file}: bands to either side the same way`);
    const c = boxOf(file, name, studio);
    assert.deepEqual([c.x, c.y, c.w, c.h], [0, 0, 1, 1], `${file}: a white backdrop is part of the photograph: white on one side only is never taken for a band`);
    assert.deepEqual((({ x, y, w, h, par }) => [x, y, w, h, par])(boxOf(file, name, plain)), [0, 0, 1, 1, 1], `${file}: no bands, nothing set aside`);
    assert.deepEqual((({ x, y, w, h }) => [x, y, w, h])(boxOf(file, name, blank)), [0, 0, 1, 1], `${file}: an all-white picture is left as it is`);
  }
  /* one rule in three files: the same words in each */
  const copies = ['assets/digital-card.js', 'assets/member-card.js', 'assets/caregiver-card.js'].map((f) => { const s = read(f); return s.slice(s.indexOf('/* photo-box:start'), s.indexOf('/* photo-box:end */')); });
  assert.ok(copies[0].length > 1500);
  assert.equal(copies[1], copies[0]);
  assert.equal(copies[2], copies[0]);
  /* and where it cannot be read (no canvas), the photograph is shown whole, as before */
  const M = load('assets/member-card.js', 'PFAMemberCard');
  assert.deepEqual((({ x, y, w, h }) => [x, y, w, h])(M.photoBox({ width: 900, height: 1200 })), [0, 0, 1, 1]);
});

test('a square photograph sent upright with white bands fills a square frame on the printed cards', () => {
  const canvasFor = (picture) => ({ width: 0, height: 0, getContext: () => ({ drawImage() {}, getImageData(x, y, cw, ch) {
    const data = new Uint8ClampedArray(cw * ch * 4);
    for (let py = 0; py < ch; py += 1) for (let px = 0; px < cw; px += 1) { const c = picture.at(Math.floor((px + 0.5) * picture.w / cw), Math.floor((py + 0.5) * picture.h / ch)); data.set([c[0], c[1], c[2], 255], (py * cw + px) * 4); }
    return { data };
  } }) });
  for (const [file, name] of [['assets/member-card.js', 'PFAMemberCard'], ['assets/caregiver-card.js', 'PFACaregiverCard']]) {
    const ctx = { window: {}, document: { createElement: () => canvasFor(lettered), querySelectorAll: () => [], body: { contains: () => false } }, Image: function () {}, setTimeout, console };
    vm.createContext(ctx);
    vm.runInContext(read(file), ctx);
    const f = ctx.window[name].photoFrame({ naturalWidth: 900, naturalHeight: 1200, width: 900, height: 1200 });
    assert.ok(Math.abs(f.w / f.h - 1) < 0.03, `${file}: the frame is square, as the photograph is`);
    assert.ok(f.from.y > 0.12 && f.from.h < 0.76, `${file}: drawn from between the bands`);
  }
});

/* ---- the colony caregiver card's shape ------------------------------------ */

test('the colony caregiver card is the shape of a bank card at every width, exactly as the membership card', () => {
  const css = read('assets/digital-card.css');
  assert.match(css, /\.dc__stage\{position:relative;width:100%;aspect-ratio:85\.6\/54;/);
  assert.match(css, /\.dc\[data-kind="member"\] \.dc__stage\{aspect-ratio:85\.6\/53\.98\}/);
  assert.equal((css.match(/aspect-ratio:54\//g) || []).length, 0, 'no rule anywhere stands a card upright');
  const narrow = css.slice(css.indexOf('/* ---- narrow, on a phone: the same card, the same shape'), css.indexOf('/* ============', css.indexOf('/* ---- narrow, on a phone')) > 0 ? css.indexOf('/* ============', css.indexOf('/* ---- narrow, on a phone')) : undefined);
  const block = narrow.slice(narrow.indexOf('@container (max-width:519px){'), narrow.indexOf('\n}\n') + 2);
  assert.ok(block.length > 300);
  assert.doesNotMatch(block, /aspect-ratio|grid-template|grid-row|grid-column|flex-direction|padding|text-align/, 'narrow, nothing changes place: only sizes step down with the card');
  assert.match(block, /\.dc__name\{font-size:calc\(6cqw \* var\(--fit,1\)\)\}/, 'the name in step with the card\'s width');
});

test('the card\'s own page: one dark stage built for a phone, the card in its true shape, Front and Back as one switch', () => {
  const page = fs.readFileSync(path.join(ROOT, 'card.html'), 'utf8');
  assert.match(page, /<section class="cx" id="top" data-state="wait">/);
  assert.match(page, /\.cx__in\{[^}]*max-width:520px[^}]*grid-template-columns:minmax\(0,1fr\)/, 'one column, never wider than the screen');
  assert.match(page, /\.cx__name\{[^}]*overflow-wrap:anywhere/, 'a long name wraps, never cut off');
  assert.match(page, /\.cx__tile b\{[^}]*overflow-wrap:anywhere/);
  assert.match(page, /\.cx__wait\{aspect-ratio:85\.6\/54/, 'while it is fetched, the card\'s own shape waits');
  assert.match(page, /controls: false/, 'the page has its own switch, so the card does not bring a second button');
  assert.match(page, /<button type="button" data-side="front" aria-pressed="true">Front<\/button>\s*<button type="button" data-side="back" aria-pressed="false">Back<\/button>/);
  assert.match(page, /attributeFilter: \['data-side'\]/, 'a tap on the card moves the switch too');
  assert.match(page, /\(hover:hover\) and \(pointer:fine\)/, 'the lean is for a mouse only');
  assert.match(page, /@media \(prefers-reduced-motion:reduce\)\{\.cx \.dc,\.cx__wait,\.cx__pill i\{animation:none\}/);
  assert.match(page, /env\(safe-area-inset-left\)/, 'clear of a phone\'s notch');
  assert.match(page, /navigator\.share/);
  assert.doesNotMatch(page.slice(page.indexOf('<section class="cx"'), page.indexOf('</main>')), /[\u2013\u2014\u2192]/);
  assert.doesNotMatch(page, /pfa-new-website\.web\.app/, 'the panel\'s address is never on a public page');
});

test('the far side of a card is hidden outright as it turns, not left to the browser (the back on an iPhone showed the front through it)', () => {
  const css = fs.readFileSync(path.join(ROOT, 'assets/digital-card.css'), 'utf8');
  assert.match(css, /\.dc:not\(\[data-side="back"\]\) \.dc__back,\.dc\[data-side="back"\] \.dc__front\{visibility:hidden\}/);
  assert.match(css, /\.dc__face\{transition:visibility 0s linear \.12s\}/, 'as the turn passes edge-on');
  assert.match(css, /prefers-reduced-motion:reduce\)\{\s*\.dc__turn\{transition:none\}\s*\.dc__face\{transition:none\}/);
  /* the turn's easing really is a quarter turn at about that moment */
  const bez = (t, a, b) => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t * t * b + t ** 3;
  let lo = 0; let hi = 1;
  for (let i = 0; i < 50; i += 1) { const m = (lo + hi) / 2; if (bez(m, 0.75, 1) < 0.5) lo = m; else hi = m; }
  assert.ok(Math.abs(bez(lo, 0.2, 0.2) * 0.85 - 0.12) < 0.01);
  assert.match(css, /\.dc__turn\{position:absolute;inset:0;transform-style:preserve-3d;transition:transform \.85s cubic-bezier\(\.2,\.75,\.2,1\)\}/);
  /* and on the card's page nothing above the card is transformed on a touch screen */
  const page = fs.readFileSync(path.join(ROOT, 'card.html'), 'utf8');
  assert.match(page, /\.cx__tilt\{position:relative\}\n@media \(hover:hover\) and \(pointer:fine\)\{\.cx__card\{perspective:1400px\}\.cx__tilt\{transform:/);
  assert.doesNotMatch(page, /will-change/);
  assert.match(page, /\.cx \.dc\{animation:cxRise [^}]*backwards\}/, 'the entrance leaves nothing on the card once it has played');
  assert.match(fs.readFileSync(path.join(ROOT, 'assets/admin-cardcheck.js'), 'utf8'), /\.dc__face\{transition:none!important\}/, 'a download is drawn at once');
});
