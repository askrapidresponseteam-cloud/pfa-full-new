'use strict';

/* The old website's members in the panel's search box (owner, 30 Nov 2026,
   with "a anusha" typed and Anushka Das shown as a close spelling while
   A Anusha sat on the Old site members page behind: "why is global search
   not perfect.. a anushka is a old site member.. but is not reflecting. do
   a thorough implementation").

   Through the real search route and the real old-members route, against the
   strict in-memory Firestore, and the real admin.html in jsdom:
     - a person on the old list is found by every way the list knows them;
     - what matches as typed is never mixed with close spellings, whichever
       kind of record it is, and "close spellings" is said only when nothing
       anywhere matched as typed;
     - they stay apart: their own heading, only for those who may open the
       section, never in the index or among the members;
     - a change made by hand shows at the next search;
     - a result opens the person, in their own section. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const H = require('./_review-recheck-harness');

const SEARCH = require('../lib/admin-search');
const OLD = require('../lib/old-members');
const ROUTE = () => require('../lib/routes/admin/search');
const OLD_ROUTE = () => require('../lib/routes/admin/old-members');
const ROOT = path.join(__dirname, '..');

let W;
test.beforeEach(() => { W = H.fresh({ latency: 0 }); SEARCH._reset(); ROUTE()._private.resetPeople(); });
test.afterEach(() => { W.restore(); });

const find = async (q, token = 'tok-a') => {
  const res = await H.call(ROUTE(), { method: 'GET', query: { q }, token });
  assert.equal(res.statusCode, 200, res.raw);
  return res.json;
};
const names = (out, group) => out.results.filter((r) => !group || r.group === group).map((r) => r.title);

/* one row of the old workbook, as lib/old-members.js reads it */
const row = (list, n, o) => Object.assign({ sheet: list, list, row: n, name: '', aka: [], mobiles: [], otherNumbers: [], emails: [], notes: [], orders: [], plans: [], amounts: [], numbersInNotes: [], number: '', address: '', date: '' }, o);
const PEOPLE = () => [
  OLD.mergeRows([row('TN', 2, { name: 'A Anusha', mobiles: ['7358606601'], emails: ['nush0699@gmail.com'], number: '4788', plans: ['INR 500'], address: '14 Beach Road, Mylapore, Chennai', date: '2026-02-07' })], []),
  OLD.mergeRows([row('TN', 3, { name: 'A Prasanna', mobiles: ['9944909818'], emails: ['prasanna.a@example.com'], number: '4777', plans: ['INR 500'], date: '2025-12-01' })], []),
  OLD.mergeRows([row(OLD.MASTER, 9, { name: 'A. Jancy', aka: ['Jancy Arul'], mobiles: ['7397099037'], emails: ['ja1851@example.com'], number: 'PUD 001', plans: ['INR 1000'], orders: ['JOINNOWa1b2c3d4e5f6'], notes: ['Asked for the receipt again'], date: '2026-08-02' })], []),
  OLD.mergeRows([row('UP UK', 5, { name: 'Aashutosh Jha', mobiles: ['7417535853'], emails: ['asjha1991@gmail.com'], number: 'UK 1484', plans: ['INR 500'], date: '2026-08-02' })], [])
];

async function oldList(db, people = PEOPLE()) {
  await db.collection('oldSiteMembers').doc('IMP-1').set({ importId: 'IMP-1', fileName: 'members.xlsx', importedAt: '2026-10-26T05:00:00.000Z', importedBy: 'a@pfa.test', parts: 1, stats: {}, review: [] });
  await db.collection('oldSiteMembers').doc('IMP-1-part-1').set({ importId: 'IMP-1', part: 1, members: people });
  await db.collection('oldSiteMembers').doc('current').set({ importId: 'IMP-1', changeSeq: 0 });
  return people;
}
/* the lookalike of the owner's screenshot: a volunteer one letter away */
async function anushka(db) {
  await H.seed(db, 'PFA-V-2026-00034', { kind: 'PFA-V', kindLabel: 'Volunteer application', receivedAtMs: Date.parse('2026-11-06T05:00:00Z'), fields: { name: 'Anushka Das', email: 'anushka.das@nls.ac.in', mobile: '9812300034', city: 'Bengaluru' } });
}

test('"a anusha" finds A Anusha of the old site, as typed, and not the close spelling Anushka', async () => {
  await oldList(W.db);
  await anushka(W.db);
  const out = await find('a anusha');
  assert.equal(out.near, false, 'a match as typed: nothing is called a close spelling');
  assert.deepEqual(out.results.map((r) => `${r.type}:${r.title}`), ['oldmember:A Anusha'], 'only the person typed, never Anushka Das beside her');
  const r = out.results[0];
  assert.equal(r.group, 'oldmember');
  assert.match(r.line, /^Old website · No\. 4788 \(TN\) · 73586 06601$/);
  assert.equal(r.status, 'INR 500');
  assert.deepEqual(names(await find('A Anusha')), ['A Anusha'], 'however it is capitalised');
  assert.deepEqual(names(await find('anusha a')), ['A Anusha'], 'in either order');
});

test('an old site member is found by every way the list knows them', async () => {
  const people = await oldList(W.db);
  for (const q of ['anusha', 'anus', '7358606601', '73586 06601', '+91 73586 06601', '73586', '06601', 'nush0699@gmail.com', 'nush0699', '4788', 'tn 4788', '4788 tn', 'mylapore', 'chennai anusha', people[0].id, people[0].id.toLowerCase()]) {
    assert.ok(names(await find(q), 'oldmember').includes('A Anusha'), `found by ${q}`);
  }
  for (const q of ['jancy', 'a jancy', 'a. jancy', 'jancy arul', 'pud 001', 'PUD001', 'pud-001', 'joinnowa1b2c3d4e5f6', 'receipt jancy', 'master list jancy']) {
    assert.ok(names(await find(q), 'oldmember').includes('A. Jancy'), `found by ${q}`);
  }
  assert.ok(names(await find('uk 1484'), 'oldmember').includes('Aashutosh Jha'));
  assert.ok(names(await find('uk1484'), 'oldmember').includes('Aashutosh Jha'));
  assert.equal((await find('4788')).results[0].title, 'A Anusha', 'her number, typed alone, puts her first');
  assert.equal((await find('a jancy')).results[0].title, 'A. Jancy', 'the full stop after an initial does not matter');
});

test('as typed is never mixed with close spellings, across every kind of record', async () => {
  await oldList(W.db);
  await anushka(W.db);
  const exact = await find('anushka');
  assert.equal(exact.near, false);
  assert.deepEqual(names(exact), ['Anushka Das'], 'the volunteer, as typed; A Anusha is not guessed beside her');
  const off = await find('anushaa');
  assert.equal(off.near, true, 'nothing as typed anywhere: said to be close spellings');
  assert.ok(names(off, 'oldmember').includes('A Anusha'), 'one letter forgiven on the old list too');
  const typo = await find('prasana');
  assert.equal(typo.near, true);
  assert.deepEqual(names(typo), ['A Prasanna']);
  assert.deepEqual((await find('zzqxw')).results, []);
  assert.deepEqual((await find('anusha desai')).results, [], 'every word must fit the same person');
});

test('a short first word does not hide an older record: the longest word is what is asked for', async () => {
  /* more than a query's worth of newer records carrying "a"; one of them is
     a newer A Zubeida, which used to end the search before the older one */
  for (let i = 1; i <= 310; i += 1) {
    await H.seed(W.db, `PFA-Q-2026-${String(i).padStart(5, '0')}`, { kind: 'PFA-Q', receivedAtMs: Date.parse('2026-11-01T00:00:00Z') + i * 60000, fields: { name: `Amit ${i}`, question: 'A dog near the market' } });
  }
  await H.seed(W.db, 'PFA-Q-2026-00900', { kind: 'PFA-Q', receivedAtMs: Date.parse('2026-11-20T00:00:00Z'), fields: { name: 'A Zubeida', question: 'Is my card posted?' } });
  await H.seed(W.db, 'PFA-MEM-2026-00002', { kind: 'PFA-MEM', kindLabel: 'Membership', receivedAtMs: Date.parse('2026-10-22T00:00:00Z'), fields: { name: 'A Zubeida', email: 'zubeida@example.com' } });
  await SEARCH.sync(W.db, { budgetMs: 60000 });
  const out = await SEARCH.search(W.db, 'a zubeida', () => true);
  assert.deepEqual(out.results.map((r) => r.id).sort(), ['PFA-MEM-2026-00002', 'PFA-Q-2026-00900'], 'her membership of October is found with her question of November');
  assert.equal(out.near, false);
});

test('kept apart: their own heading, only for those who may open the section, never in the index or the members', async () => {
  await oldList(W.db);
  const mine = await find('anusha');
  assert.ok(mine.results.every((r) => r.type === 'oldmember' && r.group === 'oldmember'));
  assert.deepEqual((await find('anusha', 'tok-desk')).results, [], 'a staff account without Old site members is shown nobody from it');
  assert.deepEqual((await find('4788', 'tok-desk')).results, []);
  await SEARCH.sync(W.db, { budgetMs: 60000 });
  const index = await W.db.collection(SEARCH.INDEX).get();
  assert.ok(index.docs.every((d) => (d.data() || {}).type !== 'oldmember' && !((d.data() || {}).terms || []).includes('anusha')), 'nothing of the old list is copied into the search index');
  assert.equal((await W.db.collection('members').get()).size, 0);
  assert.equal((await W.db.collection('submissions').get()).size, 0);
  assert.ok(!SEARCH.SOURCES.some((s) => /old/i.test(s.collection)), 'the index has no source for it');
  /* before a list is loaded, and with the section's data unreadable, the search still answers */
  W.restore(); W = H.fresh({ latency: 0 }); ROUTE()._private.resetPeople();
  assert.deepEqual((await find('anusha')).results, []);
});

test('a change made by hand on the old list shows at the next search', async () => {
  const people = await oldList(W.db);
  assert.deepEqual(names(await find('anusha')), ['A Anusha']);
  const old = (body) => H.call(OLD_ROUTE(), { method: 'POST', body, token: 'tok-a' });
  const p = await old({ action: 'propose', change: { op: 'edit', id: people[0].id, set: { name: 'Anusha Arumugam' } }, reason: 'She wrote in with her full name, checked against her receipt from February.' });
  assert.equal(p.statusCode, 200, p.raw);
  assert.deepEqual(names(await find('arumugam')), [], 'proposed, not saved');
  const c = await old({ action: 'confirm', proposalId: p.json.proposalId, confirm: 'CONFIRM' });
  assert.equal(c.statusCode, 200, c.raw);
  assert.deepEqual(names(await find('arumugam')), ['Anusha Arumugam'], 'found by the new name at once, not a minute later');
});

test('the search reads the old list a handful of times, and not again within the minute', async () => {
  await oldList(W.db);
  let reads = 0;
  const real = W.db.collection.bind(W.db);
  W.db.collection = (name) => { if (/^oldSiteMembers/.test(name)) reads += 1; return real(name); };
  await find('anusha');
  const first = reads;
  assert.ok(first > 0 && first <= 6, `the first search read the old list ${first} times`);
  await find('prasanna');
  await find('jancy');
  assert.equal(reads, first, 'the next searches use what was read');
});

/* ---- the panel ---------------------------------------------------------- */

test('the panel: a heading of their own, nothing cut off, and a result opens the person in their section', async () => {
  const { JSDOM, VirtualConsole } = require('jsdom');
  const html = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  const people = PEOPLE().map((m) => { const o = Object.assign({}, m); delete o.rows; return o; });
  const hit = SEARCH.pickBoth(people.map(SEARCH.oldMemberEntity), 'a anusha').exact;
  assert.equal(hit.length, 1);
  const calls = [];
  const admin = { uid: 'u1', email: 'karthik@pfa.test', name: 'Karthik', role: 'super', modules: [] };
  const answer = (u) => {
    if (u.includes('type=session')) return { ok: true, admin };
    if (u.includes('/api/admin/search')) return { ok: true, results: hit, more: false, near: false };
    if (u.includes('/api/admin/old-members?notes=')) return { ok: true, notes: [] };
    if (u.includes('/api/admin/old-members')) return { ok: true, canImport: true, canEdit: true, canNote: true, noteCounts: {}, stats: { people: people.length, rowsJoined: 0, rowsRead: people.length }, review: [], members: people, history: [] };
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
      w.Element.prototype.scrollIntoView = function () { w.__seen = this.getAttribute('data-om') || this.id || this.tagName; };
      w.fetch = (url, opts) => {
        const u = String(url);
        const reply = (body) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
        if (/identitytoolkit|securetoken/.test(u)) return reply({ idToken: 'id-token', refreshToken: 'refresh', expiresIn: '3600', id_token: 'id-token', refresh_token: 'refresh', expires_in: '3600' });
        calls.push({ url: u, method: (opts && opts.method) || 'GET' });
        return reply(answer(u));
      };
    }
  });
  const w = dom.window;
  const $ = (s) => w.document.querySelector(s);
  const settle = async () => { for (let i = 0; i < 40; i += 1) await new Promise((r) => setImmediate(r)); };
  try {
    $('#who').value = admin.email; $('#pass').value = 'secret'; $('#signinGo').click();
    await settle();
    assert.equal($('#app').hidden, false);
    const type = async (q) => {
      $('#gq').value = q;
      $('#gq').dispatchEvent(new w.Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 260));
      await settle();
    };
    await type('a anusha');
    assert.deepEqual([...w.document.querySelectorAll('#gres h4')].map((h) => h.textContent), ['Old site members']);
    assert.equal($('#gres .gnear'), null, 'not called a close spelling');
    assert.match($('#gr0').textContent, /A Anusha.*Old website.*No\. 4788 \(TN\).*73586 06601/);
    $('#gr0').click();
    await settle();
    assert.equal($('#paneTitle').textContent, 'Old site members', 'their own section opens');
    const open = w.document.querySelector('#omRows .om-row[aria-expanded="true"]');
    assert.ok(open, 'a row is open');
    assert.equal(open.getAttribute('data-om'), hit[0].id, 'hers');
    assert.equal(w.__seen, hit[0].id, 'and brought into view');
    assert.ok(calls.some((c) => c.url.includes('/api/admin/old-members?notes=' + encodeURIComponent(hit[0].id))), 'with her notes');
    /* a second one, with the section already loaded */
    const second = SEARCH.pickBoth(people.map(SEARCH.oldMemberEntity), 'jancy').exact;
    hit.splice(0, hit.length, ...second);
    await type('jancy');
    $('#gr0').click();
    await settle();
    assert.equal(w.document.querySelector('#omRows .om-row[aria-expanded="true"]').getAttribute('data-om'), second[0].id);
    assert.equal(w.document.querySelectorAll('#omRows .om-row[aria-expanded="true"]').length, 1);
  } finally { w.close(); }

  /* a kind of result with no heading of its own is still shown */
  assert.match(html, /gsGroups\.push\(\['', 'Other records'\]\)/);
  /* nothing in a result is cut off with an ellipsis: the name and its line wrap */
  const css = html.slice(0, html.indexOf('</style>'));
  assert.match(css, /\.gr \.t\{[^}]*overflow-wrap:anywhere[^}]*\}/);
  assert.match(css, /\.gr \.l\{[^}]*overflow-wrap:anywhere[^}]*\}/);
  assert.doesNotMatch(css, /\.gr \.[tl]\{[^}]*(text-overflow:ellipsis|white-space:nowrap)/);
  assert.match(fs.readFileSync(path.join(ROOT, 'assets/admin-people.js'), 'utf8'), /\['shelter', 'Shelters'\],\s*\['oldmember', 'Old site members'\], \['case', 'Other cases'\]/);
});
