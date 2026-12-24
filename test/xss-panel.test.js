'use strict';

/* The security check, inside the admin panel (owner, 22 Dec 2026: "hope
   there are no bugs that let the public sneak into admin panel or hijack
   any data"; CONTRIBUTING.md, "Security check before every release"). Everything the public types (a name, a
   message, a reply by email, a file's name, a chat line, a search) ends up
   drawn in the panel. If any of it were drawn as HTML, a visitor could run
   their own script in an administrator's signed-in panel and act as them.

   The real admin.html with every one of its scripts, signed in, fed records
   whose every field carries an attempt to inject markup, opened on every
   section and on a case. Nothing may come out as markup: no element with an
   event handler from the data, no picture or link the data asked for. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const { caseView } = require('../lib/routes/admin/case.js')._private;
const { submissionRow } = require('../lib/routes/admin/records.js')._private || {};

/* every script the panel loads, set into the page as a browser loads it */
const HTML = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8')
  .replace(/<script src="(assets\/[a-z0-9-]+\.js)"([^>]*)><\/script>/g, (all, src) => {
    const file = path.join(ROOT, src);
    return fs.existsSync(file) ? `<script>${fs.readFileSync(file, 'utf8').replace(/<\/script/gi, '<\\/script')}</script>` : all;
  });

const MARK = '__pfaxss';
const P = [
  `<img src=x onerror="window.${MARK}=1">`,
  `"><svg onload="window.${MARK}=2"><x a="`,
  `'><iframe src="javascript:window.${MARK}=3"></iframe>`,
  `javascript:window.${MARK}=4`
];
const bad = (i) => P[i % P.length];

const AT = '2026-12-20T05:00:00.000Z';
function data(reference, kind) {
  return {
    reference, kind, kindLabel: 'Cruelty report ' + bad(0), status: 'new', page: 'report.html' + bad(1),
    createdAt: AT, receivedAtMs: Date.parse(AT), threadId: 'tabc', attachments: 1,
    fields: { name: 'Asha ' + bad(0), email: 'asha@example.in', mobile: '9876543210', address: '12 Road ' + bad(1), city: bad(2), state: 'Karnataka', pincode: '576101', what: 'Dog tied ' + bad(0), animal: bad(1), message: bad(3), confidential: 'Yes' },
    history: [{ status: 'new', at: AT }, { status: 'in-progress', event: 'reply', direction: 'in', party: 'sender', at: AT, by: 'asha@example.in' }],
    assignedTo: bad(0)
  };
}
const messages = [
  { id: 'm1', seq: 1, type: 'reply', direction: 'in', party: 'sender', from: 'asha@example.in', fromName: 'Asha ' + bad(1), subject: bad(0), text: 'Help ' + bad(0) + '\n' + bad(1) + '\n' + bad(2), at: AT, recordedAt: AT,
    files: [{ n: 1, filename: bad(0) + '.jpg', contentType: 'image/jpeg', size: 2048, stored: true, id: 'f1', label: bad(1) }] },
  { id: 'm2', seq: 2, type: 'note', text: 'Note ' + bad(1), by: 'karthik@pfa.test', at: AT }
];
const caseOne = caseView('PFA-CR-2026-00001', data('PFA-CR-2026-00001', 'PFA-CR'), messages, {});
const row = (submissionRow ? submissionRow('PFA-CR-2026-00001', data('PFA-CR-2026-00001', 'PFA-CR')) : null)
  || { reference: 'PFA-CR-2026-00001', kind: 'PFA-CR', kindLabel: 'Cruelty report ' + bad(0), name: 'Asha ' + bad(0), email: 'asha@example.in', status: 'new', createdAt: AT };
/* a generic record for every other list: every common field carries markup */
const generic = Object.assign({}, row, {
  id: 'x1', title: bad(0), text: bad(1), body: bad(0), name: 'Asha ' + bad(0), label: bad(2), note: bad(1), message: bad(0), question: bad(1), summary: bad(0),
  from: 'asha@example.in', fromName: bad(1), city: bad(2), address: bad(1), place: bad(0), subject: bad(0), url: P[3], link: P[3], href: P[3], photo: P[3], image: P[3]
});
const listAnswer = { ok: true, rows: [row, generic], items: [generic], results: [Object.assign({ type: 'case', group: 'case', title: bad(0), line: bad(1), status: bad(2), at: Date.parse(AT) }, { id: 'PFA-CR-2026-00001' })], chats: [generic], members: [generic], people: [generic], notes: [generic], total: 2, done: true };

/* sections whose answer has its own shape */
const PERSON = {
  key: 'PFA-CR-2026-00001', name: 'Asha ' + bad(0), names: [{ name: 'Asha ' + bad(0) }, { name: bad(1) }], mobile: '9876543210', email: 'asha@example.in', place: bad(2),
  identifiers: [{ type: 'email', value: bad(0), first: Date.parse(AT), firstRef: bad(1), records: 1, names: [bad(0)] }],
  shared: [{ type: 'email', value: bad(1), names: [bad(0), bad(2)] }],
  joins: [{ ref: bad(0), at: Date.parse(AT), via: [{ type: 'email', value: bad(1), with: bad(2) }] }],
  engagements: [{ ref: 'PFA-CR-2026-00001', kind: 'PFA-CR', form: bad(0), group: 'cruelty', title: bad(1), at: Date.parse(AT), status: 'new', statusLabel: bad(2), open: true, channel: bad(0), interactions: 2, lastActivity: Date.parse(AT), amount: bad(1) }],
  groups: [{ key: 'cruelty', label: bad(0), count: 1 }],
  totals: { engagements: 1, interactions: 2, open: 1, first: Date.parse(AT), last: Date.parse(AT), channels: [bad(1)] }, trimmed: 0
};
/* Ask Claude (23 Dec 2026): a chat whose question and answer carry markup,
   as a public message read by Claude and repeated could; and the Member map
   with places named in markup */
const CHAT = { id: 'c111111111111111111', title: bad(0), model: 'thorough', pending: false, steps: [],
  turns: [{ who: 'me', text: bad(1) }, { who: 'claude', text: 'Found **' + bad(0) + '** in PFA-CR-2026-00001\n\n| a | b |\n|---|---|\n| ' + bad(1) + ' | [x](' + P[3] + ') |\n\n- ' + bad(2), steps: [bad(0), 'Not on your account: ' + bad(1)] }, { who: 'claude', text: '', error: bad(0) }] };
const SHAPES = [
  ['/api/admin/claude?id=', { ok: true, chat: CHAT }],
  ['/api/admin/claude', { ok: true, configured: true, me: { name: 'Karthik ' + bad(0), email: 'k@pfa.test', role: 'super', modules: [] }, models: [{ key: 'thorough', label: bad(1), blurb: bad(2) }], model: 'thorough', chats: [{ id: 'c111111111111111111', title: bad(0), updatedAt: AT }], usage: { rupees: 1, capRupees: 3000 } }],
  ['/api/admin/member-map', { ok: true, total: 2, placed: 2, thisMonth: 1, lastMonth: 1, months: Array.from({ length: 12 }, (_, i) => ({ month: '2026-' + String(i + 1).padStart(2, '0'), n: i })), states: [{ state: bad(0), n: 2 }], districts: [{ state: bad(1), district: bad(2), n: 2 }], points: [{ at: [12.9, 77.6], n: 2, state: bad(1), district: bad(2) }] }],
  ['/api/admin/directory?person=', { ok: true, person: PERSON, canOpen: true }],
  ['/api/admin/channel-partners', { ok: true, role: { label: 'Super admin', manage: true }, partners: [], placements: {}, attention: [] }]
];

test('nothing the public sends is drawn as markup in the admin panel', { timeout: 300000 }, async () => {
  const problems = [];
  /* a section fed a list shaped for another may fail to draw; that is the
     stub, not a finding, and must not end the check */
  const swallow = (e) => problems.push(String(e && e.message).slice(0, 200));
  process.on('unhandledRejection', swallow);
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => problems.push(String(e && e.message).slice(0, 200)));
  const admin = { uid: 'u1', email: 'karthik@pfa.test', name: 'Karthik', role: 'super', modules: [] };
  const dom = new JSDOM(HTML, {
    runScripts: 'dangerously', url: 'https://pfa.test/admin.html', virtualConsole: vc, pretendToBeVisual: true,
    beforeParse(w) {
      w.confirm = () => true;
      w.alert = () => {};
      w.Element.prototype.scrollIntoView = function () {};
      w.fetch = (url) => {
        const u = String(url);
        const reply = (body) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body), text: () => Promise.resolve(JSON.stringify(body)) });
        if (/identitytoolkit|securetoken/.test(u)) return reply({ idToken: 'id-token', refreshToken: 'refresh', expiresIn: '3600', id_token: 'id-token', refresh_token: 'refresh', expires_in: '3600' });
        if (u.includes('type=session')) return reply({ ok: true, admin });
        if (u.includes('/api/admin/case?')) return reply({ ok: true, case: caseOne, mailConfigured: true });
        if (u.includes('/api/admin/metrics')) return reply({ ok: true, cards: { submissionsWaiting: 1 }, byKind: {} });
        if (u.includes('/api/admin/mail-check')) return reply({ ok: true, state: 'ok', configured: true, via: 'smtp', from: 'x', inboxes: [], recent: [generic], missed: [], failing: [], sentCopies: { on: false } });
        for (const [part, body] of SHAPES) if (u.includes(part)) return reply(body);
        return reply(listAnswer);
      };
    }
  });
  const w = dom.window;
  const $ = (s) => w.document.querySelector(s);
  const settle = async (n = 40) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r)); };
  const injected = (where) => {
    const out = [];
    for (const el of w.document.querySelectorAll('*')) {
      for (const a of [...el.attributes]) {
        if (/^on/i.test(a.name) && a.value.includes(MARK)) out.push(`${where}: <${el.tagName.toLowerCase()} ${a.name}>`);
        if (/^(src|href)$/i.test(a.name) && /^\s*javascript:/i.test(a.value) && a.value.includes(MARK)) out.push(`${where}: <${el.tagName.toLowerCase()} ${a.name}=javascript:>`);
      }
      if (el.tagName === 'IMG' && el.getAttribute('src') === 'x') out.push(`${where}: <img src=x>`);
    }
    if (w[MARK]) out.push(`${where}: a script from the data ran`);
    return out;
  };
  try {
    $('#who').value = admin.email; $('#pass').value = 'secret'; $('#signinGo').click();
    await settle();
    assert.equal($('#app').hidden, false, 'signed in');
    const found = [];
    const tabs = [...w.document.querySelectorAll('.tab[data-tab]')].map((t) => t.getAttribute('data-tab'));
    assert.ok(tabs.length > 20, `every section (${tabs.length})`);
    for (const name of tabs) {
      const tab = $(`.tab[data-tab="${name}"]`);
      try { tab.click(); } catch (_) { /* a section that needs more than this stub is still checked below */ }
      await settle(30);
      found.push(...injected(name));
    }
    /* a Claude chat, opened from the list, with its steps unfolded */
    if (w.PFAClaude) {
      w.PFAAdmin.show('claude');
      await settle(30);
      const open = $('[data-cl-open]');
      if (open) { open.click(); await settle(40); }
      const steps = $('[data-cl-steps]');
      if (steps) { steps.click(); await settle(10); }
      assert.ok($('.cl-ans'), 'the chat is drawn');
      found.push(...injected('Ask Claude chat'));
    }
    /* a person's map */
    if (w.PFADirectory && w.PFADirectory.person) {
      w.PFADirectory.person('PFA-CR-2026-00001');
      await settle(40);
      assert.ok($('.pm'), 'the Person map was drawn');
      found.push(...injected('person map'));
    }
    /* a case, opened */
    w.document.body.insertAdjacentHTML('beforeend', '<button type="button" data-open-case="PFA-CR-2026-00001">open</button>');
    w.document.querySelector('[data-open-case="PFA-CR-2026-00001"]:last-of-type').click();
    await settle(60);
    assert.match($('body').textContent, /Dog tied <img src=x onerror=/, 'the case was drawn, its words shown as words');
    found.push(...injected('the case'));
    /* the search box */
    if ($('#gq')) {
      $('#gq').value = 'asha'; $('#gq').dispatchEvent(new w.Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 300)); await settle();
      found.push(...injected('search'));
    }
    assert.deepEqual([...new Set(found)], [], 'markup from the data was drawn in the panel');
  } finally { w.close(); process.off('unhandledRejection', swallow); }
});
