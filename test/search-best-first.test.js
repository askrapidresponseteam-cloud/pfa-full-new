'use strict';

/* Best match first (owner, 21 Dec 2026, "rai" typed in the panel's search:
   "this search is really fucked up"). The list put Members first because
   Members is the first heading, so Armaanjot Singh, found by something he
   does not show, sat above Vindhya Rai and Shasvat kumar rai, whose names
   are the very word typed, at the bottom under Old site members.

   Now:
     - a whole word of the name typed ranks above a name that only begins
       with it ("rai": Vindhya Rai before Vishal Raiyani);
     - a result found only by something it does not show (an address, what
       someone wrote, an email) ranks after every result that shows it, and
       says which word it was ("Mentions raipur");
     - the panel orders its headings by their best result, picks out the
       letters typed, and keeps the unexplained ones behind one line until
       asked for, or shows them at once when there is nothing else. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const SEARCH = require('../lib/admin-search');

const ROOT = path.join(__dirname, '..');

const vindhya = SEARCH.oldMemberEntity({ id: 'om-1', name: 'Vindhya Rai', numbers: [{ number: '4969', list: 'DLH' }], mobiles: ['8860810241'] });
const shasvat = SEARCH.oldMemberEntity({ id: 'om-2', name: 'Shasvat kumar rai', numbers: [{ number: '4986', list: 'DLH' }], mobiles: ['7348512076'] });
const raiyani = SEARCH.oldMemberEntity({ id: 'om-3', name: 'Vishal Raiyani', numbers: [{ number: '12', list: 'GJ' }] });
const elsewhere = SEARCH.oldMemberEntity({ id: 'om-4', name: 'Armaanjot Singh', numbers: [{ number: '1387', list: 'PNB' }], addresses: ['Raikot, Ludhiana'] });

test('the very word typed first, a name beginning with it next, a hidden match last and explained', () => {
  const out = SEARCH.pickBoth([elsewhere, raiyani, shasvat, vindhya], 'rai', 8).exact;
  assert.deepEqual(out.slice(0, 2).map((r) => r.title).sort(), ['Shasvat kumar rai', 'Vindhya Rai'], 'the names with the word "rai" in them first');
  assert.deepEqual(out.slice(2).map((r) => r.title), ['Vishal Raiyani', 'Armaanjot Singh']);
  assert.ok(out[0].score > out[2].score, 'a whole word of the name beats its beginning');
  assert.equal(out[2].shown, undefined, 'a name beginning with it shows it');
  assert.equal(out[3].shown, false, 'found by his address, which the list does not show');
  assert.equal(out[3].why, 'raikot');
  assert.ok(out[3].score < 0, 'below every result that shows what was typed');
});

test('a number, a mobile or a reference typed is shown by the result, so it is never called hidden', () => {
  assert.equal(SEARCH.pickBoth([vindhya], '4969').exact[0].shown, undefined);
  assert.equal(SEARCH.pickBoth([vindhya], '88608').exact[0].shown, undefined);
  const c = SEARCH.caseEntity('PFA-V-2026-00003', { kind: 'PFA-V', kindLabel: 'Volunteer application', fields: { name: 'Anjali Agarwal', email: 'anjali@example.com', city: 'Raipur', message: 'I want to raise awareness' } }, []);
  assert.equal(SEARCH.pickBoth([c], 'PFA-V-2026-00003').exact[0].shown, undefined);
  assert.equal(SEARCH.pickBoth([c], 'anjali').exact[0].shown, undefined);
  const hidden = SEARCH.pickBoth([c], 'rai').exact[0];
  assert.equal(hidden.shown, false);
  assert.equal(hidden.why, 'raipur', 'the longest word it begins, not the half-word "rai"');
});

test('the route ranks across every kind the same way', () => {
  const src = fs.readFileSync(path.join(ROOT, 'lib/admin-search.js'), 'utf8');
  assert.match(src, /const ranked = shown\.map\(\(e\) => rate\(e, tokens\)\)\.sort/);
  assert.match(src, /const rank = \(list\) => list\.map\(\(e\) => rate\(e, tokens\)\)/);
  assert.match(src, /if \(!shows\(entity, tokens\)\) s -= 100;/);
});

test('the panel: headings by their best result, letters picked out, unexplained ones behind one line', async () => {
  const { JSDOM, VirtualConsole } = require('jsdom');
  const html = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  const results = [
    { type: 'case', group: 'member', id: 'PFA-MEM-2026-00032', title: 'Armaanjot Singh', line: 'Member PNB 1387 \u00b7 PFA-MEM-2026-00032', status: 'Member', at: Date.parse('2026-11-23'), score: -90, shown: false, why: 'raikot' },
    { type: 'case', group: 'volunteer', id: 'PFA-V-2026-00059', title: 'Vishal Raiyani', line: 'Volunteer application \u00b7 PFA-V-2026-00059', status: 'Under review', at: Date.parse('2026-11-27'), score: 58 },
    { type: 'oldmember', group: 'oldmember', id: 'om-1', title: 'Vindhya Rai', line: 'Old website \u00b7 No. 4969 (DLH) \u00b7 88608 10241', status: 'INR 500', at: 0, score: 88 },
    { type: 'case', group: 'jobapplicant', id: 'PFA-J-2026-00021', title: 'Yash Arya', line: 'Job application \u00b7 PFA-J-2026-00021', status: 'Waiting', at: 0, score: -97, shown: false, why: 'raipur' }
  ];
  let reply = { ok: true, results, more: false, near: false };
  const admin = { uid: 'u1', email: 'karthik@pfa.test', name: 'Karthik', role: 'super', modules: [] };
  const answer = (u) => {
    if (u.includes('type=session')) return { ok: true, admin };
    if (u.includes('/api/admin/search')) return reply;
    if (u.includes('/api/admin/metrics')) return { ok: true, cards: { submissionsWaiting: 0 }, byKind: {} };
    if (u.includes('/api/admin/mail-check')) return { ok: true, state: 'ok', configured: true, via: 'smtp', from: 'x', inboxes: [], recent: [], missed: [], failing: [], sentCopies: { on: false } };
    if (u.includes('/api/inbound-mail')) return { ok: true, configured: false };
    if (u.includes('/api/admin/staff')) return { ok: true, staff: [] };
    if (u.includes('/api/admin/payments-pending')) return { ok: true, days: 14, olderThanMinutes: 30, statusCheck: { inr: true, usd: true }, pending: [], photoPending: [] };
    return { ok: true, rows: [] };
  };
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', url: 'https://pfa.test/admin.html', virtualConsole: new VirtualConsole(),
    beforeParse(w) {
      w.confirm = () => true;
      w.Element.prototype.scrollIntoView = function () {};
      w.fetch = (url) => {
        const u = String(url);
        const ok = (body) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
        if (/identitytoolkit|securetoken/.test(u)) return ok({ idToken: 'id-token', refreshToken: 'refresh', expiresIn: '3600', id_token: 'id-token', refresh_token: 'refresh', expires_in: '3600' });
        return ok(answer(u));
      };
    }
  });
  const w = dom.window;
  const $ = (s) => w.document.querySelector(s);
  const settle = async () => { for (let i = 0; i < 40; i += 1) await new Promise((r) => setImmediate(r)); };
  try {
    /* the panel's own headings (assets/admin-people.js), as the page loads them */
    w.eval(fs.readFileSync(path.join(ROOT, 'assets/admin-people.js'), 'utf8'));
    assert.ok(w.PFAPeople && w.PFAPeople.groups.length > 10);
    $('#who').value = admin.email; $('#pass').value = 'secret'; $('#signinGo').click();
    await settle();
    const type = async (q) => {
      $('#gq').value = q;
      $('#gq').dispatchEvent(new w.Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 260));
      await settle();
    };
    await type('rai');
    const heads = () => [...w.document.querySelectorAll('#gres h4')].map((h) => h.textContent);
    const titles = () => [...w.document.querySelectorAll('#gres .gr .t')].map((t) => t.textContent);
    assert.deepEqual(heads(), ['Old site members', 'Volunteers'], 'the best result\u2019s heading first; Members only had a hidden match');
    assert.deepEqual(titles(), ['Vindhya Rai', 'Vishal Raiyani']);
    assert.equal($('#gr0 .t mark.gm').textContent, 'Rai', 'the letters typed are picked out');
    assert.equal($('#gr1 .t mark.gm').textContent, 'Rai');
    const more = $('#gres .gmore');
    assert.ok(more, 'one line for the rest');
    assert.match(more.textContent, /^\+ 2 more that only mention \u201crai\u201d in an address, a message or an email$/);
    more.click();
    await settle();
    assert.equal($('#gres').hidden, false, 'the list stays open when the rest is asked for');
    assert.deepEqual(heads(), ['Old site members', 'Volunteers', 'Members', 'Job applicants']);
    assert.match($('#gr2').textContent, /Armaanjot Singh.*Mentions \u201craikot\u201d/);
    assert.equal($('#gres .gmore'), null);
    /* the next word typed starts folded again */
    reply = { ok: true, results: [results[0], results[3]], more: false, near: false };
    await type('raik');
    assert.equal($('#gres .gmore'), null, 'nothing else found: shown at once, with why');
    assert.deepEqual(titles(), ['Armaanjot Singh', 'Yash Arya']);
    assert.match($('#gr0 .l').textContent, /Mentions \u201craikot\u201d/);
    /* nothing in a row is cut off: the explanation wraps with the line */
    const css = html.slice(0, html.indexOf('</style>'));
    assert.match(css, /\.gr \.w\{display:block;[^}]*\}/);
    assert.doesNotMatch(css, /\.gr \.w\{[^}]*(ellipsis|nowrap)/);
  } finally { w.close(); }
});
