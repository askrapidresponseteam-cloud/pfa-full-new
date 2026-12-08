const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'achievements.html'), 'utf8');

/* Owner, 6 Dec 2026: "can you use this for achievements" (a wheel of
   photographs standing round a flat ring, turned by dragging). */
test('every entry of the record has its small copy for the wheel', () => {
  const srcs = [...html.matchAll(/class="rec__image" src="(img\/achievements\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(srcs.length >= 100);
  for (const src of srcs) {
    const ring = src.replace('img/achievements/', 'img/achievements/ring/');
    assert.ok(fs.existsSync(path.join(ROOT, ring)), `${ring} is missing`);
    assert.ok(fs.statSync(path.join(ROOT, ring)).size < 90 * 1024, `${ring} is small enough for the wheel`);
  }
});
test('every card is one size, 3:2, and shows its whole photograph, so no one in it is cut (8 Dec 2026)', () => {
  assert.match(html, /function lay\(r,ch,phone\)\{R=r;const cw=ch\*1\.5;[\s\S]*?it\.b\.style\.width=cw\.toFixed\(1\)\+'px';it\.b\.style\.height=ch\.toFixed\(1\)\+'px';/);
  assert.match(html, /const room=W-32,span=hi-lo;if\(!\(span>room\)\)break;/, 'the ring, as drawn, inside the screen');
  assert.doesNotMatch(html, /ch\*it\.ratio/, 'no card takes its own width any more');
  assert.match(html, /\.wcard \.wcard__pic\{object-fit:contain\}/, 'the photograph whole');
  assert.match(html, /\.wcard \.wcard__fill\{object-fit:cover;filter:blur\(6px\)/, 'a soft copy fills the frame round it');
  assert.match(html, /\.wcard\{overflow:hidden\}/);
  assert.match(html, /b\.append\(fill,im\)/);
});
test('it turns by drag, by a sideways swipe and with the page, never trapping the page\'s own scroll', () => {
  assert.match(html, /touch-action:pan-y/);
  assert.match(html, /if\(Math\.abs\(e\.deltaX\)>Math\.abs\(e\.deltaY\)\)\{target\+=e\.deltaX\*\.004;e\.preventDefault\(\)\}/);
  assert.match(html, /addEventListener\('scroll',\(\)=>\{const d=window\.scrollY-sy;/);
  assert.match(html, /e\.key==='ArrowLeft'/);
});
test('reduced motion keeps it still; pointing or an open entry stops it', () => {
  assert.match(html, /const still=matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches;/);
  assert.match(html, /drift=still\?0:\.045/);
  assert.match(html, /if\(!hover&&!open&&!down\)target\+=drift\*dt;/);
});
test('an entry opens whole, above everything, and closes with Escape; its title wraps, never cut', () => {
  assert.match(html, /\.wpanel\{position:fixed;inset:0;z-index:2147483646;/);
  assert.match(html, /\.wpanel__img\{display:block;width:100%;max-height:56svh;object-fit:contain;/);
  assert.match(html, /if\(e\.key==='Escape'\)shut\(\)/);
  assert.match(html, /\.wpreview\{[^}]*overflow-wrap:anywhere\}/);
  assert.match(html, /See it in the record/);
  assert.match(html, /<button class="wpanel__x pfa-close" type="button">Close<\/button>/, 'the site\'s one Close control');
});

/* Owner, 6 Dec 2026: "use indian images only for achievements. relevant to the context" */
test('the Indian photographs: 43 entries, each free to use, credited, fetched at deploy', () => {
  const { photos } = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'achievement-photos.json'), 'utf8'));
  assert.equal(photos.length, 43);
  assert.equal(new Set(photos.map((p) => p.rec)).size, 43, 'one photograph per entry');
  assert.equal(new Set(photos.map((p) => p.file)).size, 43, 'no photograph used twice');
  for (const p of photos) {
    assert.match(p.licence, /^(CC BY(-SA)? [0-9.]+( IN)?|CC0)$/, `${p.rec}: a licence that allows use on the site`);
    assert.ok(p.author && p.alt && p.width > 0 && p.height > 0, p.rec);
    assert.ok(html.includes(`id="rec-${p.rec}"`), `rec-${p.rec} is on the page`);
  }
  const deploy = fs.readFileSync(path.join(ROOT, 'DEPLOY.command'), 'utf8');
  assert.match(deploy, /npm run media:achievements \|\| echo/);
});
test('an entry is pointed at its photograph with the credit its licence asks for, once', () => {
  const F = require('../scripts/fetch-achievement-photos.js');
  const photo = { rec: '002', file: 'Shark Fish in Kakinada Fish Market, Andhra Pradesh, India.jpg', width: 2592, height: 4608, licence: 'CC BY-SA 4.0', author: 'Pranayraj1985', alt: 'Sharks laid out for sale at Kakinada fish market, Andhra Pradesh' };
  /* one entry as the page had it before, so the check holds before and after a deploy */
  const before = '<div class="recs"><article class="rec" id="rec-002" data-theme="Wildlife &amp; shows" data-year=2015><span class="rec__n">002</span><figure class="rec__media"><img class="rec__image" src="img/achievements/rec-002.webp" alt="A grey reef shark" width="770" height="514" loading="lazy" decoding="async"></figure><div class="rec__b"><h3 class="rec__t display">Secured a ban</h3></div></article><article class="rec" id="rec-003"><figure class="rec__media"><img class="rec__image" src="img/achievements/rec-003.webp" alt="x" width="1" height="1"></figure></article></div>';
  const a = F.rewrite(before, photo);
  assert.equal(a.changed, true);
  assert.match(a.html, /<img class="rec__image" src="img\/achievements\/rec-002\.jpg" alt="Sharks laid out for sale at Kakinada fish market, Andhra Pradesh" width="800" height="1422"/);
  assert.match(a.html, /<figcaption class="rec__credit">Photo: <a href="https:\/\/commons\.wikimedia\.org\/wiki\/File:Shark_Fish_in_Kakinada_Fish_Market%2C_Andhra_Pradesh%2C_India\.jpg" rel="noopener" target="_blank">Pranayraj1985<\/a>, CC BY-SA 4\.0, Wikimedia Commons<\/figcaption><\/figure>/);
  assert.doesNotMatch(a.html, /rec-002\.webp/);
  assert.equal(F.rewrite(a.html, photo).changed, false, 'a second run changes nothing');
  assert.equal((a.html.match(/<article class="rec"/g) || []).length, 2);
  assert.match(a.html, /rec-003\.webp/, 'the next entry is untouched');
  assert.match(F.commonsUrl(photo.file, 330), /^https:\/\/commons\.wikimedia\.org\/wiki\/Special:FilePath\/Shark_Fish_in_Kakinada_Fish_Market%2C_Andhra_Pradesh%2C_India\.jpg\?width=330$/);
  assert.equal(F.isImage(Buffer.from('<html>error</html>')), false, 'an error page is never kept as a photograph');
});
test('the opened entry carries the photograph\'s credit', () => {
  assert.match(html, /const cr=it\.row\.querySelector\('\.rec__credit'\),pc=panel\.querySelector\('\.wpanel__c'\);pc\.hidden=!cr;pc\.innerHTML=cr\?cr\.innerHTML:'';/);
});
test('an upright photograph is whole but no taller than the entries round it', () => {
  assert.match(html, /\.rec__media \.rec__image\{max-height:min\(280px,60vh\);width:auto;max-width:100%;margin:0 auto\}/);
});
