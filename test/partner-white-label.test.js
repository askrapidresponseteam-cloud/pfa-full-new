'use strict';

/* A partner's own, white-labelled dashboard (owner, 21 Dec 2026: "create a
   separate dashboard- white labelled for pfa partner. like for conbun").
   Held here: the partner's dress (logo, name, colour, the dashboard's own
   name) is set in the panel and kept readable; the page at /partner/<id>
   shows only that dress to anyone, and nothing of a partner that is off;
   its people are invited to and sign in at their own address; another
   partner's people cannot use it; and the shared portal still never sends
   a partner id. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const { memoryFirestore } = require('./_memory-firestore');
const M = require('../lib/channel/model');
const CAT = require('../lib/channel/catalogue');
const BRAND = require('../lib/channel/brand');
const ACCESS = require('../lib/channel/access');
const PORTAL = require('../lib/routes/partner-portal.js')._private;
const MAIL = require('../lib/caregiver-mail');

const NOW = Date.parse('2026-12-21T06:00:00Z');
const SITE = 'https://peopleforanimalsindia.org';

function caller(handler) {
  return (method, url, body) => new Promise((resolve, reject) => {
    const u = new URL(url, 'https://pfa.test');
    const out = { headers: {} };
    const response = { statusCode: 200, setHeader(k, v) { out.headers[String(k).toLowerCase()] = v; }, getHeader(k) { return out.headers[String(k).toLowerCase()]; },
      end(text) { out.text = text || ''; try { out.json = JSON.parse(out.text); } catch (_) { out.json = null; } out.statusCode = response.statusCode; resolve(out); } };
    Promise.resolve(handler({ method, url: u.pathname + u.search, query: Object.fromEntries(u.searchParams), body, headers: {}, socket: { remoteAddress: '10.0.0.9' }, on() {} }, response)).catch(reject);
  });
}
async function world() {
  const db = memoryFirestore();
  await CAT.seed(db, NOW);
  await CAT.updatePartner(db, 'conbun', { logo: 'img/conbun-logo.png', website: 'https://conbun.com/', contact: { name: 'Meera', email: 'meera@conbun.example', phone: '9800000000' }, terms: 'Secret terms text' }, NOW);
  const as = (partnerId) => caller(PORTAL.createHandler({ getDb: () => db, now: () => NOW, audit: async () => {},
    requirePartner: async () => ({ uid: `u-${partnerId}`, email: `admin@${partnerId}.example`, name: 'P', role: 'admin', can: M.PARTNER_ROLES.admin, partner: await CAT.getPartner(db, partnerId) }) }));
  return { db, as, anyone: as('conbun') };
}

test('the dress is cleaned: a colour or it is ink, a short name, the PFA line on unless turned off', () => {
  assert.deepEqual(BRAND.clean({}), { on: false, colour: '#111111', title: '', pfaMark: true });
  const b = BRAND.clean({ on: true, colour: '#0057B8', title: '  Conbun Partner Hub  ', pfaMark: false });
  assert.deepEqual(b, { on: true, colour: '#0057b8', title: 'Conbun Partner Hub', pfaMark: false });
  assert.equal(BRAND.clean({ colour: 'red; background:url(x)' }).colour, '#111111', 'only a plain colour');
  assert.equal(BRAND.clean({ colour: '#fff' }).colour, '#111111', 'six figures, nothing shorter');
  assert.equal(BRAND.clean({ title: 'x'.repeat(200) }).title.length, 60);
  assert.equal(BRAND.clean({ on: 'yes' }).on, false, 'only a real yes turns it on');
});

test('writing stays readable on any colour the partner picks', () => {
  for (const c of ['#f7c600', '#ffffff', '#00b050', '#0057b8', '#111111', '#e30613', '#7fffd4']) {
    const p = BRAND.palette(c);
    assert.ok(BRAND.contrast(p.accent, p.onAccent) >= 3, `${c}: writing on the buttons reads`);
    assert.ok(BRAND.contrast(p.textColour || p.text, '#ffffff') >= 4.5, `${c}: writing in the colour on the white page reads`);
  }
  assert.equal(BRAND.palette('#f7c600').onAccent, '#111111', 'a light colour gets dark writing');
  assert.equal(BRAND.palette('#f7c600').text, '#111111', 'and is not used for writing on white');
  assert.equal(BRAND.palette('#0057b8').onAccent, '#ffffff');
});

test('the dashboard\u2019s address shows the partner\u2019s dress, and nothing else of it; off or archived, there is none', async () => {
  const w = await world();
  const off = await w.anyone('GET', '/api/partner/portal?view=brand&p=conbun');
  assert.equal(off.statusCode, 404, 'white label off: no dashboard at the address');
  assert.equal(off.json.code, 'NO_DASHBOARD');

  await CAT.updatePartner(w.db, 'conbun', { brand: { on: true, colour: '#0057b8', title: '', pfaMark: true } }, NOW);
  const on = await w.anyone('GET', '/api/partner/portal?view=brand&p=conbun');
  assert.equal(on.statusCode, 200);
  assert.deepEqual(on.json.brand, { slug: 'conbun', name: 'Conbun', logo: 'img/conbun-logo.png', title: 'Conbun dashboard', pfaMark: true, colour: '#0057b8', onColour: '#ffffff', textColour: '#0057b8' });
  for (const kept of ['meera', '9800000000', 'Secret terms', 'conbun.com', 'model', 'status']) assert.ok(!on.text.includes(kept), `${kept} is not shown to anyone with the address`);
  assert.match(on.headers['x-robots-tag'], /noindex/);

  assert.equal((await w.anyone('GET', '/api/partner/portal?view=brand&p=nobody')).statusCode, 404);
  assert.equal((await w.anyone('GET', '/api/partner/portal?view=brand&p=..%2Fadmin')).statusCode, 404);
  await CAT.setPartnerStatus(w.db, 'conbun', 'archived', 'ended', NOW);
  assert.equal((await w.anyone('GET', '/api/partner/portal?view=brand&p=conbun')).statusCode, 404, 'a closed partnership has no dashboard');
});

test('signed in, the portal says where the partner\u2019s own dashboard is, and in what dress', async () => {
  const w = await world();
  let me = (await w.as('conbun')('GET', '/api/partner/portal?view=me')).json;
  assert.equal(me.brand, null);
  assert.equal(me.address, `${require('../lib/public-site').publicSite().replace(/\/+$/, '')}/partner-portal/`);
  await CAT.updatePartner(w.db, 'conbun', { brand: { on: true, title: 'Conbun Partner Hub' } }, NOW);
  me = (await w.as('conbun')('GET', '/api/partner/portal?view=me')).json;
  assert.equal(me.brand.slug, 'conbun');
  assert.equal(me.brand.title, 'Conbun Partner Hub');
  assert.match(me.address, /\/partner\/conbun\/$/);
});

test('invitations and new-password links go to the partner\u2019s own address, by the dashboard\u2019s own name', async () => {
  const w = await world();
  const before = await ACCESS.setupLink(w.db, { uid: 'u1', email: 'meera@conbun.example', partnerId: 'conbun', site: SITE, now: NOW });
  assert.match(before.link, /^https:\/\/peopleforanimalsindia\.org\/partner-portal\/#setup=/);
  await CAT.updatePartner(w.db, 'conbun', { brand: { on: true, title: 'Conbun Partner Hub' } }, NOW);
  const after = await ACCESS.setupLink(w.db, { uid: 'u1', email: 'meera@conbun.example', partnerId: 'conbun', site: SITE, now: NOW });
  assert.match(after.link, /^https:\/\/peopleforanimalsindia\.org\/partner\/conbun\/#setup=[A-Za-z0-9_-]{40,}$/);

  const bits = BRAND.mailBits(Object.assign({ partnerId: 'conbun' }, await CAT.getPartner(w.db, 'conbun')), SITE);
  assert.deepEqual(bits, { portalUrl: `${SITE}/partner/conbun/`, dashboard: 'Conbun Partner Hub' });
  const welcome = MAIL.render('partner_portal_link', Object.assign({ reason: 'welcome', name: 'Meera Nair', role: 'Administrator', partnerName: 'Conbun', link: after.link, siteUrl: SITE }, bits));
  assert.equal(welcome.subject, 'Your access to the Conbun Partner Hub');
  assert.ok(welcome.text.includes('You have been given access to the Conbun Partner Hub, as administrator.') || welcome.text.includes('Meera, you have been given access to the Conbun Partner Hub, as administrator.'));
  assert.ok(welcome.text.includes(`Sign in at ${SITE}/partner/conbun/`));
  const reset = MAIL.render('partner_portal_link', Object.assign({ reason: 'reset', name: 'Meera Nair', partnerName: 'Conbun', link: after.link, siteUrl: SITE }, bits));
  assert.equal(reset.subject, 'Set a new password for the Conbun Partner Hub');
  /* a partner without its own dashboard keeps the shared portal's words */
  const plain = MAIL.render('partner_portal_link', { reason: 'welcome', name: 'Meera Nair', role: 'Administrator', partnerName: 'Conbun', link: before.link, portalUrl: `${SITE}/partner-portal/`, siteUrl: SITE });
  assert.equal(plain.subject, 'Your access to the PFA partner portal for Conbun');
});

test('the page: one portal, dressed at /partner/<id>, refusing another partner\u2019s people, and never sending a partner id', () => {
  const js = read('assets/partner-portal.js');
  const code = js.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/partner=|partnerId/.test(code), 'the portal never sends or reads a partner id');
  assert.match(code, /\^\\\/partner\\\/\(\[a-z\]\[a-z0-9-\]\{1,30\}\)\\\/\?\$/, 'the address is read whole');
  assert.match(code, /if \(OWN && !\(me\.brand && me\.brand\.slug === OWN\)\)/, 'another partner\u2019s account is signed out at this address');
  assert.match(code, /if \(x\.status === 404\) return nobody\(\);/, 'an address with no dashboard says so');
  assert.match(code, /root\.setProperty\('--accent', b\.colour\)/);
  const css = read('assets/partner-portal.css');
  assert.match(css, /\.pp-btn\{[^}]*background:var\(--accent\);color:var\(--on-accent\)/);
  assert.match(css, /\.pp-brand-logo\{[^}]*object-fit:contain\}/, 'the logo whole');
  assert.doesNotMatch(css, /font-family:(?!var\(--display\)|var\(--body\)|inherit|ui-monospace|'Marcellus')/, 'the site\u2019s own type, whatever the dress');
  const html = read('partner-portal/index.html');
  assert.match(html, /id="ppLogo"/);
  assert.match(html, /<footer class="pp-foot" id="ppFoot" hidden>Referrals from People for Animals<\/footer>/);

  const fb = JSON.parse(read('firebase.json'));
  const site = fb.hosting.find((h) => h.target === 'site');
  const i = site.rewrites.findIndex((r) => r.source === '/partner/**');
  assert.equal(site.rewrites[i].destination, '/partner-portal/index.html');
  assert.ok(i < site.rewrites.findIndex((r) => r.source === '**' || r.source === '/**') || !site.rewrites.some((r) => r.source === '**'), 'before any catch-all');
  /* framing is refused site-wide (SAMEORIGIN), and the page asks not to be indexed */
  assert.ok(site.headers.find((x) => x.source === '**').headers.some((x) => x.key === 'X-Frame-Options'));
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(read('robots.txt'), /Disallow: \/partner\/\n/);

  const panel = read('assets/admin-channels.js');
  assert.match(panel, /sec\('brand', 'Own dashboard \(white label\)', brand\)/);
  assert.match(panel, /partner: \{ brand: \{ on: v\.on === true, title: v\.title, colour: v\.colour, pfaMark: v\.pfaMark === true \} \}/);
  for (const f of ['lib/channel/brand.js', 'assets/partner-portal.js', 'assets/partner-portal.css', 'partner-portal/index.html', 'assets/admin-channels.js', 'test/partner-white-label.test.js']) {
    assert.doesNotMatch(read(f), /[\u2013\u2014]/, `${f}: no long dash`);
  }
});
