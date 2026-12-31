'use strict';

/* A page of its own for every unit (owner, 3 Nov 2026: unit pages that rank
   for "animal ambulance near me"), in the sitemap, linked from units.html,
   and a Google Business Profile sheet with a row for each unit and the
   Care Centre. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const UP = require('../scripts/build-unit-pages');

test('every unit has a current page, and only those', () => {
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-unit-pages.js'), '--check'], { stdio: 'pipe' });
  const list = JSON.parse(read('assets/unit-pages.json')).units;
  assert.ok(list.length >= 80, `${list.length} units`);
  assert.deepEqual(fs.readdirSync(path.join(ROOT, 'units')).filter((f) => f.endsWith('.html')).sort(), list.map((u) => u.slug + '.html').sort());
  assert.equal(new Set(list.map((u) => u.slug)).size, list.length, 'one page per unit');
});

test('a unit page: its facts, its structured data, links that work from one folder down', () => {
  const list = JSON.parse(read('assets/unit-pages.json')).units;
  for (const u of list) {
    const html = read(`units/${u.slug}.html`);
    assert.match(html, new RegExp(`<link rel="canonical" href="https://peopleforanimalsindia\\.org/units/${u.slug}">`));
    /* a unit's own page (units/khamgaon.html, 29 Nov 2026) is theirs: checked below, not as a generated one */
    if (UP.isOwn(u.slug)) continue;
    assert.match(html, /<base href="\/">/);
    assert.match(html, /<title>Animal rescue in [^<]+ \| People for Animals<\/title>/);
    const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
    const shelter = ld.find((x) => x['@type'] === 'AnimalShelter');
    assert.ok(shelter, u.slug);
    assert.equal(shelter.address.addressRegion, u.state);
    if (u.phones.length) assert.match(html, new RegExp(`href="tel:${UP.tel(u.phones[0]).replace('+', '\\+')}"`));
    assert.doesNotMatch(html, /[–—]/, `${u.slug}: no long dashes`);
    assert.doesNotMatch(html.replace(/<script[\s\S]*?<\/script>/g, ''), /href="(?!\/|https?:|tel:|mailto:|#)[^"]+"/, `${u.slug}: every link resolves from the root`);
    assert.match(html, /<footer class="pfa-footer"/);
  }
});

test('found from the list page, the sitemap and site analytics', () => {
  const list = JSON.parse(read('assets/unit-pages.json')).units;
  const units = read('units.html');
  const sitemap = read('sitemap.xml');
  for (const u of list) {
    assert.ok(units.includes(`href="units/${u.slug}.html"`), `units.html links ${u.slug}`);
    assert.ok(sitemap.includes(`<loc>https://peopleforanimalsindia.org/units/${u.slug}</loc>`), `sitemap has ${u.slug}`);
  }
  const A = require('../lib/analytics'); A._reset();
  assert.equal(A.pageKey(`/units/${list[0].slug}`), `units~${list[0].slug}`);
  assert.match(read('scripts/build-firebase.js'), /'units'\]/);
});

test('the Google Business Profile sheet: the Care Centre and every unit, each pointing at its page', () => {
  const rows = require('../scripts/build-gbp-sheet').rows();
  const list = JSON.parse(read('assets/unit-pages.json')).units;
  assert.equal(rows.length, list.length + 1);
  assert.equal(rows[0]['Business name'], 'Sanjay Gandhi Animal Care Centre');
  assert.equal(rows[0]['Postal code'], '110027');
  for (const r of rows.slice(1)) {
    assert.match(r.Website, /^https:\/\/peopleforanimalsindia\.org\/units\/[a-z0-9-]+$/);
    if (!r['Postal code'] || !r['Address line 1']) assert.match(r.Labels, /needs address/);
  }
  assert.doesNotMatch(read('scripts/build-gbp-sheet.js'), /\ufeff/, 'the byte order mark is written as an escape');
});

test('search titles: the laws, units and library pages say what people search for', () => {
  assert.match(read('laws.html'), /<title>Animal law in India: cruelty, dog bites, FIRs \| People for Animals<\/title>/);
  assert.match(read('laws.html'), /How to file a cruelty complaint\./);
  assert.match(read('units.html'), /<title>Animal rescue near you: PFA units across India/);
  assert.match(read('library.html'), /<title>Animal welfare laws and handbooks: PFA Library/);
  assert.match(read('search.html'), /<meta name="robots" content="noindex, follow">/, 'search results are not pages to index');
});

test('a unit\'s own page is kept as it is: PFA Khamgaon\'s, with its pictures as files', () => {
  /* owner, 29 Nov 2026: "this is khamgaon page.. what did u do" */
  assert.ok(UP.isOwn('khamgaon'), 'units/khamgaon.html is the unit\'s own page');
  const html = read('units/khamgaon.html');
  assert.match(html, /<title>PFA Khamgaon \| Our work, our community<\/title>/);
  assert.match(html, /Ashha - The Hope/);
  assert.match(html, /href="tel:\+919921886333">Call 99218 86333</);
  assert.doesNotMatch(html, /9423118333|94231 18333/, '94231 18333 is no longer the unit\u2019s (owner, 13 Dec 2026)');
  assert.doesNotMatch(html, /[\u2013\u2014]/, 'no long dashes');
  assert.doesNotMatch(html, /data:[a-z]+\/[a-z0-9+-]+;base64,/, 'pictures and the font are files, not inside the page');
  assert.ok(html.length < 80000, `the page itself is light (${html.length} bytes)`);
  /* on the dark footer, the logo for a dark ground, as on CineKind, never in a white box (owner, 30 Nov 2026) */
  assert.match(html, /<footer class="footer">[\s\S]*?<img class="logo" src="\/img\/logo-dark\.png"/);
  assert.match(html, /\.footer \.logo\{background:none;padding:0;/);
  assert.doesNotMatch(html, /\.footer \.logo\{background:#fff/);
  for (const m of html.matchAll(/(?:src|url\()=?['"]?(\/media\/unit-pages\/khamgaon\/[^'")\s]+)/g)) {
    assert.ok(fs.existsSync(path.join(ROOT, m[1])), `${m[1]} is there`);
  }
  /* the generator leaves it alone, and --check counts it as current */
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-unit-pages.js'), '--check'], { stdio: 'pipe' });
  /* and the units page's profile links to it */
  assert.match(read('units.html'), /Visit the PFA ' \+ esc\(r\.city\) \+ ' page/);
  /* and every unit's card in the list, too (owner, 29 Nov 2026: "dont see that link at all") */
  assert.match(read('units.html'), /'<a class="u-unit__page" href="' \+ esc\(PAGE_OF\[u\.c\.toLowerCase\(\)\]\) \+ '">Visit the PFA ' \+ esc\(u\.c\) \+ ' page<\/a>'/);
});

test('PFA\'s own portraits of the units are the ones shown, and the photo fetcher never replaces them', () => {
  /* owner, 30 Nov 2026: "use this. as it has updated photos" */
  const list = JSON.parse(read('media/units/from-pfa.json')).slugs;
  assert.equal(list.length, 75);
  const slugs = new Set(JSON.parse(read('assets/unit-pages.json')).units.map((u) => u.slug));
  for (const s of list) {
    const p = path.join(ROOT, 'media/units', `${s}.jpg`);
    assert.ok(fs.existsSync(p), `${s}.jpg is there`);
    const size = fs.statSync(p).size;
    assert.ok(size > 20000 && size < 400000, `${s}.jpg is a real portrait sized for the web (${size} bytes)`);
    for (const e of ['png', 'webp', 'jpeg']) assert.ok(!fs.existsSync(path.join(ROOT, 'media/units', `${s}.${e}`)), `no older ${s}.${e} left to fall back to`);
    assert.ok(slugs.has(s) || ['nagpur-vidarbha'].includes(s), `${s} is a unit`);
  }
  const man = JSON.parse(read('media/units/manifest.json'));
  assert.equal(man.length, 80);
  for (const r of man.filter((x) => list.includes(x.slug))) assert.equal(r.file, `media/units/${r.slug}.jpg`);
  const fetcher = read('scripts/fetch-unit-photos.js');
  assert.match(fetcher, /const kept = \(!FORCE \|\| fromPfa\.has\(s\)\) && here\(s\);/, 'even --force leaves PFA\'s portraits alone');
});

test('no unit\'s photograph is ever clipped: its frame and its tile take the photograph\'s own shape', () => {
  /* owner, 30 Nov 2026: "can u ensure photos are not clipped. not even 1 should be clipped" */
  const html = read('units.html');
  assert.doesNotMatch(html, /center 18% \/ cover/, 'no photograph laid over its frame with cover');
  assert.match(html, /function layer\(u\)\{ return 'url\("' \+ u \+ '"\) center \/ 100% 100% no-repeat'; \}/, 'every layer fills the frame');
  assert.match(html, /photos\[ix\] = \{ url: url, ar: \(im\.naturalWidth \/ im\.naturalHeight\) \|\| 0\.75 \};/);
  assert.match(html, /fitPaint\(next, ix\);/);
  assert.match(html, /fitTile\(p, ix\);/);
  /* the arithmetic: a box of the photograph's own shape, as large as fits, centred */
  const src = /function fitBox\(ar, room\)\{[\s\S]*?\n  \}/.exec(html)[0];
  const fitBox = new Function(src + '; return fitBox;')();
  for (const [ar, room] of [[1, 0.7], [0.75, 0.7], [1.49, 0.7], [0.5, 0.7], [0.7, 0.7]]) {
    const b = fitBox(ar, room);
    assert.ok(b.w <= 100.001 && b.h <= 100.001 && b.x >= 0 && b.y >= 0, `${ar} fits inside`);
    assert.ok(Math.abs((b.w * room) / b.h - ar) < 1e-9, `${ar} keeps its shape`);
    assert.ok(Math.abs(Math.max(b.w, b.h) - 100) < 1e-9, `${ar} is as large as fits`);
  }
});

test('a unit\'s photograph fills its frame: no mat around it, the frame its own shape', () => {
  /* owner, 30 Nov 2026: "photos are so small and there is such big border/beige bg.. what is the use" */
  const html = read('units.html');
  assert.match(html, /\.ugal__art\.is-photo\{padding:0;background:#fff;width:min\(400px,72vw,calc\(520px \* var\(--ar,\.75\)\)\)\}/);
  assert.match(html, /\.ugal__art\.is-photo\{width:min\(320px,84vw,calc\(420px \* var\(--ar,\.75\)\)\)\}/);
  /* the frame is set to the photograph's shape before the photograph is fitted to it */
  assert.match(html, /fitArt\(ix\);\n    fitPaint\(next, ix\);/);
  assert.match(html, /artEl\.style\.aspectRatio = String\(p\.ar\)/);
  /* a tile in the strip: the face nearly fills it */
  assert.match(html, /el\.style\.width = Math\.min\(92, 92\.4 \* p\.ar\) \+ '%';/);
});

/* owner, 30 Nov 2026, of peopleforanimalsindia.org/units/khamgaon: "this has
   too much repetitve info like the name ashaa.. the numbers etc.. ensure the
   page is not having repetitive /redundant info ever". On every page a unit
   made itself, each fact the reader sees is said once: each phone number,
   each email, the unit lead, the unit's own name, and no line of text twice. */
test('a unit\'s own page says each thing once: its numbers, email, lead, name, and every line', () => {
  const OWN = require('../scripts/build-unit-pages.js').OWN;
  const units = (() => { const w = {}; new Function('window', read('assets/assistant-units.js'))(w); return w.PFA_ASSIST_UNITS; })();
  const own = fs.readdirSync(path.join(ROOT, 'units')).filter((f) => f.endsWith('.html') && OWN.test(read('units/' + f)));
  assert.ok(own.includes('khamgaon.html'));
  for (const f of own) {
    const html = read('units/' + f);
    const body = html.slice(html.indexOf('<body'))
      .replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<br\s*\/?>/gi, ' ');
    /* what the eye reads: the text of the page, one piece per element */
    const pieces = body.split(/<[^>]+>/).map((x) => x.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()).filter(Boolean);
    const text = ' ' + pieces.join(' \n ') + ' ';
    const count = (needle) => text.split(needle).length - 1;
    const u = units.find((x) => 'units/' + f === x.u);
    assert.ok(u, `${f} is a unit in the list`);
    for (const t of u.t || []) {
      const d = String(t).replace(/\D/g, '').slice(-10);
      const shown = d.slice(0, 5) + ' ' + d.slice(5);
      assert.ok(count(shown) <= 1, `${f}: ${shown} is shown ${count(shown)} times`);
    }
    if (u.e) assert.ok(count(u.e) <= 1, `${f}: ${u.e} is shown ${count(u.e)} times`);
    const lead = String(u.p).replace(/^(Mr|Ms|Mrs|Dr|Shri|Smt|Prof)\.?\s+/i, '');
    assert.ok(count(lead) <= 1, `${f}: ${lead} is named ${count(lead)} times`);
    /* the unit's own name, when its address carries one ("Ashha - The Hope") */
    const name = String(u.a || '').split(',')[0].trim();
    if (name && !/\d/.test(name) && !/^PFA\b/i.test(name)) assert.ok(count(name) <= 1, `${f}: "${name}" is said ${count(name)} times`);
    /* and no line of the page twice */
    const seen = new Map();
    for (const x of pieces) if (x.length >= 12) seen.set(x, (seen.get(x) || 0) + 1);
    const twice = [...seen].filter(([, n]) => n > 1).map(([x]) => x);
    assert.deepEqual(twice, [], `${f}: said more than once`);
    /* the numbers are reached from one place: the call */
    assert.match(html, /<section class="wrap appeal" id="call"/);
  }
});

/* owner, 12 Dec 2026, sending the new Khamgaon Journal with a screenshot of
   its octagon cutting a dog's head off: "update the page. ensure no photo
   gets clipped". Every photograph and film on the page is shown whole: no
   octagon or slanted cut, no cover crop, no zoom on hover, the journal's film
   tiles the films' own shape; no arrow characters; its films are files. */
test('PFA Khamgaon’s journal: every photograph and film whole, no arrows, films as files', () => {
  const html = read('units/khamgaon.html');
  assert.match(html, /The Khamgaon journal\./);
  const whole = /<style>\/\* Every photograph and film is shown whole[\s\S]*?<\/style><\/head>/.exec(html);
  assert.ok(whole, 'the page ends its styles with the whole-photograph rules');
  for (const rule of ['.hero-visual{clip-path:none!important}', '.action-icon{clip-path:none!important', '.action-icon img,#visitFilm{object-fit:contain!important',
    '.feature-story>img,.case>img{height:auto!important', '.donation>img{object-fit:contain!important', '#track .tile.is-film{flex:0 0 calc(var(--height) * var(--ar,.56))}',
    '#track video{object-fit:contain}', '#track .tile:hover video{transform:none}', '.action-card:hover img{transform:none}', '.rail img{width:auto!important;object-fit:contain!important}'])
    assert.ok(whole[0].includes(rule), rule);
  /* each film tile is given its film's own shape */
  assert.match(html, /b\.classList\.add\('is-film'\);b\.style\.setProperty\('--ar',\[0\.5\d+,0\.5\d+,0\.5\d+,0\.74\d+\]\[i-3\]\)/);
  /* what the eye reads carries no arrow characters */
  const body = html.slice(html.indexOf('<body')).replace(/<style[\s\S]*?<\/style>/g, '');
  assert.doesNotMatch(body, /[←-⇿↗⬀-⯿]/, 'no arrows in labels or buttons');
  for (const m of html.matchAll(/\/media\/unit-pages\/khamgaon\/(film-[a-f0-9]+\.webm)/g)) assert.ok(fs.existsSync(path.join(ROOT, 'media/unit-pages/khamgaon', m[1])), m[1]);
});

/* owner, 13 Dec 2026, with PFA Khamgaon's UPI QR: "this is the scanner for
   pfa khamgaon. pls update. and remove this phone number from pfa kham 94231
   18333. So only +91 99218 86333 will be the contact." */
test('PFA Khamgaon: one number, 99218 86333, everywhere; its UPI QR in the donation box, whole, with its UPI ID and, on a phone, its own payment link', () => {
  const html = read('units/khamgaon.html');
  assert.equal((html.match(/tel:\+91\d{10}/g) || []).filter((t, i, a) => a.indexOf(t) === i).join(), 'tel:+919921886333');
  assert.doesNotMatch(html, /Alternative number/);
  for (const f of ['units.html', 'assets/assistant-units.js', 'business-profiles/google-business-profiles.csv', 'assets/unit-pages.json', 'search-index.json'])
    if (fs.existsSync(path.join(ROOT, f))) assert.doesNotMatch(read(f), /9423118333|94231 18333/, f);
  const qr = /<img class="upi-qr" src="\/media\/unit-pages\/khamgaon\/(upi-qr-[a-f0-9]{10}\.png)" width="602" height="807" alt="UPI QR code for People for Animals, PFA Khamgaon">/.exec(html);
  assert.ok(qr, 'the QR, whole (its own shape) and named for what it is');
  assert.ok(fs.existsSync(path.join(ROOT, 'media/unit-pages/khamgaon', qr[1])));
  assert.match(html, /<b>QR919921886333-0076@unionbankofindia<\/b>/);
  assert.match(html, /class="btn light upi-app" href="upi:\/\/pay\?pa=QR919921886333-0076@unionbankofindia&amp;pn=PEOPLE%20FOR%20ANIMALS&amp;cu=INR&amp;tr=FINACLE_QRCODE&amp;mc=0000&amp;mode=02&amp;purpose=00&amp;sign=/, 'the same signed payment the QR holds');
  assert.match(html, /@media \(hover:none\) and \(pointer:coarse\)\{\.upi-app\{display:flex/, 'the app button on phones only');
  // no payment gateway, so no monthly, one-off or amount form: the QR is the way to give
  for (const gone of ['data-frequency', 'data-amount', 'Get donation details', 'id="amount"', 'Or plan a gift', 'Donation%20to%20PFA']) assert.ok(!html.includes(gone), gone);
  assert.ok(!/<form class="donation-form"/.test(html));
  assert.match(html, /Prefer to call\? <a[^>]*href="#call">The number is above<\/a>/);
});
