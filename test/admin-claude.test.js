'use strict';

/* Claude in the admin panel (owner, 23 Dec 2026: "implement claude assistant
   within the admin panel. have a full blown UI to converse like the grok
   one. feature to be avail to all users and the response should be limited
   to only what they are permitted to find out (as per role restrictions).
   can re-enter claude api key when building this in terminal. also
   maintain an audit log").

   Held here, with the real routes behind it and Claude played by a script:
     - every signed-in administrator has it; nobody else;
     - Claude reads only through the panel's own routes as the person, so a
       section their account does not carry answers FORBIDDEN, whatever
       Claude asks for, and the answer says so;
     - what goes to Anthropic has pictures, page code and ID numbers out;
     - each person sees, renames and deletes only their own chats;
     - every question and answer is in the audit log;
     - a case Claude reads is not marked as opened;
     - a long answer carries on across requests; the month's budget stops it;
     - an answer never shows a long dash, and the screen renders it safely;
     - the key is asked for in the Terminal at deploy and never kept in a file. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const H = require('./_review-recheck-harness');
H.USERS['tok-mem'] = { uid: 'um', email: 'mem@pfa.test', claims: { admin: true, role: 'staff', modules: ['membership'] } };
H.USERS['tok-none'] = { uid: 'un', email: 'none@pfa.test', claims: { admin: true, role: 'staff', modules: [] } };

const CLAUDE = require('../lib/admin-claude');
const ROUTE = require('../lib/routes/admin/claude.js');
const router = require('../api/index.js');
const ROOT = path.join(__dirname, '..');

const KEY = `sk-ant-api03-${'a'.repeat(40)}`;
const ENV = { PFA_CLAUDE_KEY: KEY };

/* Claude, played by a script: each call gets the next reply; every body sent is kept */
function scripted(replies) {
  const sent = [];
  let n = 0;
  const fetch = async (url, init) => {
    sent.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    const r = replies[Math.min(n, replies.length - 1)];
    n += 1;
    const body = typeof r === 'function' ? r(sent[sent.length - 1].body) : r;
    return { ok: !body.error, status: body.status || 200, json: async () => body };
  };
  return { fetch, sent };
}
const use = (id, name, input) => ({ type: 'tool_use', id, name, input });
const toolTurn = (...uses) => ({ stop_reason: 'tool_use', content: uses, usage: { input_tokens: 1000, output_tokens: 50 } });
const answer = (text) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: 1200, output_tokens: 200 } });

function handler(extra) {
  return ROUTE._private.createHandler(Object.assign({ env: ENV, increment: (x) => x, router }, extra || {}));
}
const ask = (h, token, body) => H.call(h, { method: 'POST', token, body: Object.assign({ action: 'ask' }, body) });
const auditRows = (db) => Object.entries(db.dump()).filter(([k]) => k.startsWith('adminAudit/')).map(([, v]) => v);
const AFTER_CUTOFF = '2026-12-20T05:00:00.000Z';

test('only a signed-in administrator reaches it; every one of them does, whatever their sections', async () => {
  const w = H.fresh();
  try {
    const out = await H.call(router, { method: 'GET', token: '', url: '/api/admin/claude', query: {} });
    assert.equal(out.statusCode, 401);
    const bad = await H.call(router, { method: 'GET', token: 'not-a-token', url: '/api/admin/claude', query: {} });
    assert.equal(bad.statusCode, 401);
    for (const token of ['tok-a', 'tok-desk', 'tok-mem', 'tok-none']) {
      const r = await H.call(handler(), { method: 'GET', token });
      assert.equal(r.statusCode, 200, token);
      assert.equal(r.json.configured, true);
    }
    /* the month's spend is for super administrators only */
    assert.ok((await H.call(handler(), { method: 'GET', token: 'tok-a' })).json.usage);
    assert.equal((await H.call(handler(), { method: 'GET', token: 'tok-desk' })).json.usage, undefined);
  } finally { w.restore(); }
});

test('without the key it says so plainly and calls nobody', async () => {
  const w = H.fresh();
  try {
    const c = scripted([answer('x')]);
    const h = handler({ env: {}, fetch: c.fetch });
    assert.equal((await H.call(h, { method: 'GET', token: 'tok-a' })).json.configured, false);
    const r = await ask(h, 'tok-a', { text: 'hello' });
    assert.equal(r.statusCode, 503);
    assert.equal(r.json.code, 'NOT_CONFIGURED');
    assert.equal(c.sent.length, 0);
  } finally { w.restore(); }
});

test('what Claude is offered follows the account: a section it does not carry is not even listed', () => {
  const names = (who) => CLAUDE.toolsFor(who).map((t) => t.name);
  const sections = (who) => ((CLAUDE.toolsFor(who).find((t) => t.name === 'read_section') || {}).input_schema || { properties: { section: { enum: [] } } }).properties.section.enum;
  const desk = { role: 'staff', modules: ['overview', 'submissions', 'verify'] };
  const mem = { role: 'staff', modules: ['membership'] };
  assert.deepEqual(names(desk).sort(), ['count_submissions', 'list_submissions', 'open_case', 'read_section', 'search']);
  assert.ok(!sections(desk).includes('payments_register') && !sections(desk).includes('audit_log'));
  assert.ok(sections(desk).includes('submissions_register'));
  assert.deepEqual(names(mem).sort(), ['read_section', 'search']);
  assert.deepEqual(sections(mem).sort(), ['member_map', 'membership_queues']);
  const all = sections({ role: 'super', modules: [] });
  assert.ok(all.includes('payments_register') && all.includes('audit_log') && all.includes('analytics'));
  assert.deepEqual(names({ role: 'staff', modules: [] }), ['search']);
});

test('limited by role: a section the account lacks answers FORBIDDEN, even when Claude asks for it anyway', async () => {
  const w = H.fresh();
  try {
    await H.seed(w.db, 'PFA-CR-2026-00233', { createdAt: AFTER_CUTOFF, receivedAtMs: Date.parse(AFTER_CUTOFF), fields: { name: 'Sumit', mobile: '8586943934', what: 'A cat tied on a balcony', aadhaar: '1234 5678 9012' } });
    await w.db.collection('transactions').doc('PFA-DON-AAAA1111').set({ orderId: 'PFA-DON-AAAA1111', amount: 5000, status: 'Success', createdAt: AFTER_CUTOFF });
    const reply = () => toolTurn(
      use('t1', 'read_section', { section: 'payments_register' }),
      use('t2', 'read_section', { section: 'audit_log' }),
      use('t3', 'open_case', { reference: 'PFA-CR-2026-00233' }));
    const c = scripted([reply(), answer('Here is what I found \u2014 the case is waiting.')]);
    const r = await ask(handler({ fetch: c.fetch }), 'tok-desk', { text: 'Payments this month and the newest cruelty report?' });
    assert.equal(r.statusCode, 200, JSON.stringify(r.json));
    const results = c.sent[1].body.messages.find((m) => Array.isArray(m.content) && m.content[0].type === 'tool_result').content;
    const by = Object.fromEntries(results.map((x) => [x.tool_use_id, x.content]));
    assert.match(by.t1, /FORBIDDEN/, 'payments: not on this account');
    assert.match(by.t2, /FORBIDDEN/, 'the audit log: super administrators only');
    assert.doesNotMatch(by.t1 + by.t2, /PFA-DON-AAAA1111|5000/, 'nothing of what was refused');
    assert.match(by.t3, /A cat tied on a balcony/, 'the case this account may open');
    /* ID numbers go no further than their last four */
    assert.doesNotMatch(by.t3, /1234 5678 9012|123456789012/);
    assert.match(by.t3, /9012/);
    const turn = r.json.chat.turns[r.json.chat.turns.length - 1];
    assert.equal(turn.who, 'claude');
    assert.doesNotMatch(turn.text, /[\u2013\u2014]/, 'never a long dash');
    assert.ok(turn.steps.some((s) => /^Not on your account: Payments register/.test(s)));
    assert.ok(turn.steps.includes('Opened PFA-CR-2026-00233'));
    /* read by Claude is not opened: the case stays unread */
    assert.equal((await H.rec(w.db, 'PFA-CR-2026-00233')).lastOpenedAt, undefined);
    /* the audit log: the question, and the answer with what was looked at and refused */
    const rows = auditRows(w.db);
    const asked = rows.find((x) => x.action === 'claude-ask');
    const answered = rows.find((x) => x.action === 'claude-answer');
    assert.equal(asked.actor.email, 'desk@pfa.test');
    assert.equal(asked.module, 'assistant');
    assert.match(asked.detail, /Payments this month and the newest cruelty report/);
    assert.match(answered.detail, /Opened PFA-CR-2026-00233/);
    assert.match(answered.detail, /Not on this account: Payments register, Audit log/);
  } finally { w.restore(); }
});

test('a super administrator is refused nothing; a staffer without Submissions cannot open a case', async () => {
  const w = H.fresh();
  try {
    await w.db.collection('transactions').doc('PFA-DON-BBBB2222').set({ orderId: 'PFA-DON-BBBB2222', amount: 2500, status: 'Success', createdAt: AFTER_CUTOFF, purpose: 'donation' });
    await H.seed(w.db, 'PFA-CR-2026-00240', { createdAt: AFTER_CUTOFF, receivedAtMs: Date.parse(AFTER_CUTOFF) });
    const c1 = scripted([toolTurn(use('t1', 'read_section', { section: 'payments_register' })), answer('Done.')]);
    await ask(handler({ fetch: c1.fetch }), 'tok-a', { text: 'payments?' });
    const r1 = c1.sent[1].body.messages.find((m) => Array.isArray(m.content) && m.content[0].type === 'tool_result').content[0].content;
    assert.doesNotMatch(r1, /FORBIDDEN/);
    const c2 = scripted([toolTurn(use('t1', 'open_case', { reference: 'PFA-CR-2026-00240' }), use('t2', 'count_submissions', {})), answer('Done.')]);
    await ask(handler({ fetch: c2.fetch }), 'tok-mem', { text: 'open it' });
    const r2 = c2.sent[1].body.messages.find((m) => Array.isArray(m.content) && m.content[0].type === 'tool_result').content;
    assert.match(r2[0].content, /FORBIDDEN/);
    assert.match(r2[1].content, /FORBIDDEN/);
    assert.doesNotMatch(r2.map((x) => x.content).join(' '), /Asha|Injured kite/);
  } finally { w.restore(); }
});

test('counting forms: by kind, state and day, test records left out', async () => {
  const w = H.fresh();
  try {
    const now = Date.parse('2026-12-23T08:00:00.000Z');
    await H.seed(w.db, 'PFA-CR-2026-00301', { createdAt: '2026-12-22T05:00:00.000Z', receivedAtMs: Date.parse('2026-12-22T05:00:00.000Z'), fields: { state: 'Delhi', district: 'West Delhi' } });
    await H.seed(w.db, 'PFA-CR-2026-00302', { createdAt: '2026-12-21T05:00:00.000Z', receivedAtMs: Date.parse('2026-12-21T05:00:00.000Z'), fields: { state: 'Karnataka', district: 'Udupi' } });
    await H.seed(w.db, 'PFA-V-2026-00303', { createdAt: '2026-12-21T06:00:00.000Z', receivedAtMs: Date.parse('2026-12-21T06:00:00.000Z'), fields: { state: 'Karnataka' } });
    await H.seed(w.db, 'PFA-CR-2026-00099', { createdAt: '2026-10-01T05:00:00.000Z', receivedAtMs: Date.parse('2026-10-01T05:00:00.000Z') });
    const all = await CLAUDE.countSubmissions(w.db, { from: '2026-09-01', to: '2026-12-23' }, now);
    assert.equal(all.total, 3, 'the October record is test data');
    const cr = await CLAUDE.countSubmissions(w.db, { kind: 'pfa-cr', from: '2026-12-17' }, now);
    assert.equal(cr.total, 2);
    assert.deepEqual(cr.byState.map((x) => Object.keys(x)[0]).sort(), ['Delhi', 'Karnataka']);
    const ka = await CLAUDE.countSubmissions(w.db, { state: 'karnataka' }, now);
    assert.equal(ka.total, 2);
  } finally { w.restore(); }
});

test('each person has only their own chats: nobody else can read, rename or delete them', async () => {
  const w = H.fresh();
  try {
    const c = scripted([answer('Hello.')]);
    const h = handler({ fetch: c.fetch });
    const r = await ask(h, 'tok-a', { text: 'hello there' });
    const id = r.json.id;
    assert.match(id, /^c[0-9a-f]{18}$/);
    assert.equal((await H.call(h, { method: 'GET', token: 'tok-a', query: { id } })).statusCode, 200);
    assert.equal((await H.call(h, { method: 'GET', token: 'tok-a' })).json.chats.length, 1);
    for (const token of ['tok-b', 'tok-desk']) {
      assert.equal((await H.call(h, { method: 'GET', token, query: { id } })).statusCode, 404, `${token} cannot read`);
      assert.equal((await H.call(h, { method: 'GET', token })).json.chats.length, 0);
      assert.equal((await H.call(h, { method: 'POST', token, body: { action: 'rename', id, title: 'mine now' } })).statusCode, 404);
      assert.equal((await H.call(h, { method: 'POST', token, body: { action: 'delete', id } })).statusCode, 404);
      assert.equal((await ask(h, token, { id, text: 'add to it' })).statusCode, 404);
    }
    assert.equal((await H.call(h, { method: 'POST', token: 'tok-a', body: { action: 'rename', id, title: 'Greetings \u2014 first' } })).json.title, 'Greetings - first');
    assert.equal((await H.call(h, { method: 'POST', token: 'tok-a', body: { action: 'delete', id } })).statusCode, 200);
    assert.equal((await H.call(h, { method: 'GET', token: 'tok-a', query: { id } })).statusCode, 404);
    const del = auditRows(w.db).find((x) => x.action === 'claude-delete');
    assert.match(del.detail, /Greetings - first/);
    /* the database itself refuses the browser: the chats are read only through the route */
    assert.match(fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8'), /match \/adminAssistantChats\/\{id\}\s+\{ allow read, write: if false; \}/);
  } finally { w.restore(); }
});

test('a long answer carries on in a fresh request, and can be stopped', async () => {
  const w = H.fresh();
  try {
    let t = 0;
    const clock = () => t;
    const c = scripted([(body) => { t += 13000; return toolTurn(use('t1', 'search', { query: 'asha' })); }, answer('Found her.')]);
    const h = handler({ fetch: c.fetch, clock });
    const r = await ask(h, 'tok-a', { text: 'find asha' });
    assert.equal(r.json.pending, true, 'past the window: the browser is told to carry on');
    assert.ok(r.json.steps.some((s) => /Searched for "asha"/.test(s)));
    const more = await H.call(h, { method: 'POST', token: 'tok-a', body: { action: 'continue', id: r.json.id } });
    assert.equal(more.json.pending, undefined);
    assert.equal(more.json.chat.turns.slice(-1)[0].text, 'Found her.');
    /* stopped part way: the question leaves the history, so asking again is clean */
    t = 0;
    const c2 = scripted([() => { t += 13000; return toolTurn(use('t1', 'search', { query: 'x' })); }]);
    const h2 = handler({ fetch: c2.fetch, clock });
    const r2 = await ask(h2, 'tok-a', { text: 'slow one' });
    assert.equal(r2.json.pending, true);
    const stopped = await H.call(h2, { method: 'POST', token: 'tok-a', body: { action: 'stop', id: r2.json.id } });
    assert.equal(stopped.json.chat.turns.slice(-1)[0].stopped, true);
    assert.equal(stopped.json.chat.pending, false);
    const doc = (await w.db.collection(CLAUDE.COLLECTION).doc(r2.json.id).get()).data();
    assert.equal(doc.api.length, 0);
  } finally { w.restore(); }
});

test('the month\'s budget and the day\'s questions stop it, with a plain reason', async () => {
  const w = H.fresh();
  try {
    const month = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 7);
    await w.db.collection('counters').doc(`claude-${month}`).set({ paise: 50000 });
    const c = scripted([answer('x')]);
    const r = await ask(handler({ fetch: c.fetch }), 'tok-a', { text: 'hi' });
    assert.equal(r.statusCode, 429);
    assert.equal(r.json.code, 'CAP');
    assert.equal(c.sent.length, 0);
  } finally { w.restore(); }
});

test('Anthropic\'s refusals are said plainly, the key never leaves the server, and the question can be asked again', async () => {
  const w = H.fresh();
  try {
    const c = scripted([{ error: { type: 'authentication_error', message: 'invalid x-api-key' }, status: 401 }]);
    const r = await ask(handler({ fetch: c.fetch }), 'tok-a', { text: 'hi' });
    assert.equal(r.statusCode, 502);
    assert.match(r.json.message, /key is wrong/);
    assert.doesNotMatch(JSON.stringify(r.json), new RegExp(KEY));
    assert.equal(c.sent[0].headers['x-api-key'], KEY);
    assert.equal(c.sent[0].headers['anthropic-version'], '2023-06-01');
    const doc = (await w.db.collection(CLAUDE.COLLECTION).doc(r.json.id).get()).data();
    assert.equal(doc.api.length, 0, 'the unanswered question is not left in the history');
    assert.doesNotMatch(JSON.stringify(doc), new RegExp(KEY));
  } finally { w.restore(); }
});

test('the identity Claude reads with cannot be sent over HTTP', async () => {
  const AUTH = require('../lib/admin-auth');
  assert.equal(typeof AUTH.ASSISTANT_WHO, 'symbol');
  const spoof = { headers: { 'pfa.assistant.who': JSON.stringify({ role: 'super' }) }, 'pfa.assistant.who': { mode: 'firebase', role: 'super' } };
  assert.equal(await AUTH.identify(spoof), null);
  const sym = { headers: {} };
  sym[AUTH.ASSISTANT_WHO] = { role: 'super' };
  assert.equal(await AUTH.identify(sym), null, 'only a verified identity rides on it');
});

test('what goes to Anthropic: pictures, page code, tokens out; ID numbers to their last four; long answers trimmed', () => {
  const out = JSON.parse(CLAUDE.forClaude({ photo: 'data:image/jpeg;base64,AAAA', html: '<p>x</p>', token: 'secret', pan: 'ABCDE1234F', fields: { aadhaar: '123412341234', note: 'card 4321 8765 1098 given' }, list: Array.from({ length: 100 }, (_, i) => i) }));
  assert.equal(out.photo, '[picture or file, not shown]');
  assert.equal(out.html, undefined);
  assert.equal(out.token, undefined);
  assert.equal(out.pan, 'ending 234F');
  assert.equal(out.fields.aadhaar, 'ending 1234');
  assert.match(out.fields.note, /XXXX XXXX 1098/);
  assert.equal(out.list.length, 31);
  const big = CLAUDE.forClaude({ rows: Array.from({ length: 500 }, (_, i) => ({ i, text: 'x'.repeat(900) })) });
  assert.ok(big.length <= 12100);
});

test('the screen: answers are drawn safely, record numbers open the record, nothing runs', () => {
  const src = fs.readFileSync(path.join(ROOT, 'assets/admin-claude.js'), 'utf8');
  const box = { window: { addEventListener() {}, innerWidth: 1200, PFAAdmin: { esc: (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]) } }, document: { createElement: () => ({}), head: { appendChild() {} }, addEventListener() {} } };
  new Function('window', 'document', src)(box.window, box.document);
  const M = box.window.PFAClaude._markup;
  const html = M('**Hi** PFA-CR-2026-00233 <script>alert(1)</script> <img src=x onerror=alert(1)> [a](javascript:alert(1)) [b](https://x.test/"onmouseover="alert(1))\n\n| a | b |\n|---|---|\n| <b>x</b> | y |\n\n```\n<svg onload=alert(1)>\n```');
  assert.doesNotMatch(html, /<script|<img|<svg|href="javascript:/i, 'no tag or link that runs anything');
  assert.doesNotMatch(html, /<[^>]+\son\w+\s*=/i, 'no handler inside any tag');
  assert.match(html, /<a class="cl-ref" href="#" data-cl-ref="PFA-CR-2026-00233">/);
  assert.match(html, /<table>/);
  /* the panel: a section for everyone, first in the rail, its script loaded */
  const panel = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  assert.match(panel, /data-tab="claude">Ask PFA</);
  assert.match(panel, /claude: \{ title: 'Ask PFA', module: '', needs: '' \}/);
  assert.match(panel, /<script src="assets\/admin-claude\.js"><\/script>/);
  assert.match(fs.readFileSync(path.join(ROOT, 'scripts/build-firebase.js'), 'utf8'), /'assets\/admin-claude\.js'/);
  assert.doesNotMatch(src, /[\u2013\u2014]/);
});

test('the key: asked for in the Terminal at deploy, hidden, checked, kept only in Firebase', () => {
  const deploy = fs.readFileSync(path.join(ROOT, 'DEPLOY.command'), 'utf8');
  assert.match(deploy, /read -rs -t 300 CLAUDE_KEY/, 'typed without showing');
  assert.match(deploy, /press Enter to keep the current one/);
  assert.match(deploy, /api\.anthropic\.com\/v1\/models/, 'checked with Anthropic first');
  assert.match(deploy, /export PFA_SET_PFA_CLAUDE_KEY=/);
  assert.doesNotMatch(deploy, /CLAUDE_KEY" >|> .*claude.*key/i, 'never written to a file');
  assert.ok(require('../scripts/firebase-secrets.js').KNOWN.includes('PFA_CLAUDE_KEY'));
  assert.match(fs.readFileSync(path.join(ROOT, 'lib/routes/payment/health.js'), 'utf8'), /claude: require\('\.\.\/\.\.\/admin-claude'\)\.configured\(\)/);
  assert.equal(CLAUDE.configured({ PFA_CLAUDE_KEY: 'nonsense' }), false);
  assert.equal(CLAUDE.configured({ PFA_CLAUDE_KEY: KEY }), true);
});

test('owner, 24 Dec 2026: "dont say claude": nothing a person sees in the panel names it', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'assets/admin-claude.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const shown = src.replace(/PFAClaude|lastClaude|=== 'claude'|data-pane="claude"|\/api\/admin\/claude/g, '');
  assert.doesNotMatch(shown, /claude|anthropic/i);
  assert.doesNotMatch(CLAUDE.STATIC_SYSTEM, /claude|anthropic/i);
  const w = H.fresh();
  try {
    const h = handler({ fetch: scripted([answer('Hello.')]).fetch });
    const r = await ask(h, 'tok-a', { text: 'hello' });
    await H.call(h, { method: 'POST', token: 'tok-a', body: { action: 'delete', id: r.json.id } });
    auditRows(w.db).forEach((x) => assert.doesNotMatch(String(x.detail), /claude/i));
    for (const status of [400, 401, 404, 429, 529]) {
      const bad = await ask(handler({ fetch: scripted([{ error: { type: 'x', message: 'no' }, status }]).fetch }), 'tok-a', { text: 'hi' });
      assert.doesNotMatch(bad.json.message, /claude|anthropic/i);
    }
  } finally { w.restore(); }
});

test('cost: counted at the published prices, medium effort, and what was read is cached', async () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} is not ${b}`);
  const M = 1000000;
  near(CLAUDE.paiseOf('thorough', { input_tokens: M }), 2 * 9300);
  near(CLAUDE.paiseOf('thorough', { cache_creation_input_tokens: M }), 2.5 * 9300);
  near(CLAUDE.paiseOf('thorough', { cache_read_input_tokens: M }), 0.1 * 9300);
  near(CLAUDE.paiseOf('thorough', { output_tokens: M }), 10 * 9300);
  near(CLAUDE.paiseOf('fast', { input_tokens: 100000 }), 0.01 * 9300);
  near(CLAUDE.paiseOf('fast', { input_tokens: 200000 }), 0.1 * 9300);
  const w = H.fresh();
  try {
    let t = 0;
    let wall = Date.parse('2026-12-24T10:00:00.000Z');
    const c = scripted([() => { t += 13000; return toolTurn(use('t1', 'search', { query: 'asha' })); }, answer('Found her.')]);
    const h = handler({ fetch: c.fetch, clock: () => t, now: () => wall });
    const r = await ask(h, 'tok-a', { text: 'find asha' });
    wall += 5 * 60000;
    await H.call(h, { method: 'POST', token: 'tok-a', body: { action: 'continue', id: r.json.id } });
    const [a, b] = c.sent.map((x) => x.body);
    assert.deepEqual(a.cache_control, { type: 'ephemeral' });
    assert.deepEqual(a.output_config, { effort: 'medium' });
    assert.deepEqual(a.system, b.system, 'the same words each time, or the cache is missed');
    assert.deepEqual(a.tools, b.tools);
    assert.deepEqual(b.messages.slice(0, a.messages.length), a.messages);
    const marks = (JSON.stringify(a).match(/cache_control/g) || []).length;
    assert.ok(marks <= 4, 'at most four cache marks are allowed');
  } finally { w.restore(); }
});

test('the month\'s limit is set in the panel by a super administrator, and only by one', async () => {
  const w = H.fresh();
  try {
    const c = scripted([answer('x')]);
    const h = handler({ fetch: c.fetch });
    const limit = (token, rupees) => H.call(h, { method: 'POST', token, body: { action: 'limit', rupees } });
    assert.equal((await H.call(h, { method: 'GET', token: 'tok-a' })).json.usage.capRupees, 500);
    assert.equal((await limit('tok-mem', '900')).statusCode, 403);
    for (const bad of ['', 'abc', '-5', '10', '99999999', '12.5']) assert.equal((await limit('tok-a', bad)).statusCode, 400, bad);
    assert.equal((await limit('tok-a', '200')).statusCode, 200);
    assert.equal((await H.call(h, { method: 'GET', token: 'tok-a' })).json.usage.capRupees, 200);
    assert.ok(auditRows(w.db).some((x) => x.action === 'claude-limit' && /from ₹500 to ₹200/.test(x.detail)));
    const month = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 7);
    await w.db.collection('counters').doc(`claude-${month}`).set({ paise: 20000 });
    assert.equal((await ask(h, 'tok-a', { text: 'hi' })).json.code, 'CAP');
    assert.equal(c.sent.length, 0);
  } finally { w.restore(); }
});

test('a list costs one lookup: our own code draws the table, whole and safe, and the model only places it', async () => {
  const w = H.fresh();
  try {
    const states = ['Punjab', 'Punjab', 'Haryana'];
    for (let n = 0; n < 67; n += 1) {
      const at = Date.parse('2026-11-01T05:00:00.000Z') + n * 36e5;
      await H.seed(w.db, `PFA-MEM-2026-${String(n + 1).padStart(5, '0')}`, { createdAt: new Date(at).toISOString(), receivedAtMs: at,
        fields: { name: n === 0 ? 'Eve | [x](https://evil.test) {{T1}} <b>' : `Person ${n}`, email: `p${n}@example.com`, mobile: '9876543210', tier: 'Silver membership', state: states[n % 3], district: 'Moga' } });
    }
    const c = scripted([toolTurn(use('t1', 'list_submissions', { kind: 'PFA-MEM', group_by: 'state' })), answer('**67 people** applied.\n\n{{T1}}'), answer('Here it is again.\n\n{{T1}}')]);
    const h = handler({ fetch: c.fetch });
    const r = await ask(h, 'tok-a', { text: 'list members by state' });
    const turn = r.json.chat.turns.slice(-1)[0];
    assert.equal((turn.text.match(/PFA-MEM-2026-\d{5}/g) || []).length, 67, 'every row, none twice');
    assert.match(turn.text, /### Punjab \(45\)/);
    assert.match(turn.text, /### Haryana \(22\)/);
    assert.doesNotMatch(turn.text, /\{\{|\]\(|<b>|p5@example|9876543210/, 'no token left, no link or markup from a form, no contact details unasked');
    assert.deepEqual(turn.steps, ['Listed Membership: 67']);
    const sent = JSON.stringify(c.sent[1].body.messages);
    assert.doesNotMatch(sent, /Person 5/, 'the rows are not sent to the model');
    assert.match(sent, /T1/);
    assert.ok(sent.length < 2500, `short: ${sent.length}`);
    const again = await ask(h, 'tok-a', { id: r.json.id, text: 'show it again' });
    assert.match(again.json.chat.turns.slice(-1)[0].text, /### Punjab \(45\)/);
  } finally { w.restore(); }
});

test('lists keep to the account: no Submissions, no list; donations need Payments', async () => {
  const w = H.fresh();
  try {
    const ctx = (who) => ({ who, db: w.db, nowMs: Date.now() });
    const staff = (modules) => ({ uid: 'u', email: 's@pfa.test', role: 'staff', modules });
    assert.match((await CLAUDE.runTool(ctx(staff(['membership'])), 'list_submissions', { kind: 'PFA-MEM' })).text, /FORBIDDEN/);
    assert.match((await CLAUDE.runTool(ctx(staff(['submissions'])), 'list_submissions', { kind: 'PFA-DON' })).text, /FORBIDDEN/);
    assert.match((await CLAUDE.runTool(ctx(staff(['submissions'])), 'list_submissions', { kind: 'pfa-shp' })).text, /FORBIDDEN/);
    assert.doesNotMatch((await CLAUDE.runTool(ctx(staff(['submissions'])), 'list_submissions', { kind: 'PFA-MEM' })).text, /FORBIDDEN/);
    assert.ok(!CLAUDE.toolsFor(staff(['membership'])).some((t) => t.name === 'list_submissions'));
    assert.match((await CLAUDE.runTool(ctx(staff(['submissions'])), 'list_submissions', { kind: 'nonsense' })).text, /BAD_LIST/);
  } finally { w.restore(); }
});

test('a chat starts on Fast, and a question that has cost enough must answer', async () => {
  const w = H.fresh();
  try {
    assert.equal(CLAUDE.DEFAULT_MODEL, 'fast');
    const dear = () => ({ stop_reason: 'tool_use', content: [use('t1', 'search', { query: 'x' })], usage: { input_tokens: 150000, output_tokens: 100 } });
    const c = scripted([dear, dear, dear, dear, dear, dear]);
    const none = scripted([(b) => (b.tool_choice ? answer('What I found.') : dear())]);
    const r = await ask(handler({ fetch: none.fetch }), 'tok-a', { text: 'dig', model: 'thorough' });
    assert.equal(r.json.chat.turns.slice(-1)[0].text, 'What I found.');
    assert.equal(none.sent.length, 2, 'one dear lookup, then the answer');
    assert.deepEqual(none.sent[1].body.tool_choice, { type: 'none' });
    assert.equal(none.sent[0].body.model, 'claude-sonnet-5-5');
    assert.ok(r.json.chat.turns.slice(-1)[0].paise > 200);
    await ask(handler({ fetch: c.fetch }), 'tok-a', { text: 'dig' });
    assert.equal(c.sent[0].body.model, 'claude-haiku-5-5');
    assert.equal(c.sent.length, 2, '150000 tokens is past 50 paise on Fast: it stops there');
    assert.ok(CLAUDE.ASK_LIMIT_PAISE.fast < 100, 'under a rupee');
  } finally { w.restore(); }
});
