'use strict';

/* The chat's hosted model (lib/assist.js): asked only when the rules have no
   answer, fed only the site's own paragraphs, stopped by a monthly cap.
   Owner, 5 Dec 2026: "your Firebase function calls a hosted small model only
   when the rule engine has no answer, with lean prompts and a hard cap ...
   when the cap is hit the chat falls back to the rules", and "do the tasks
   that are allowed within the website. but nothing outside". */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { memoryFirestore } = require('./_memory-firestore');
const A = require('../lib/assist');
const ROUTE = require('../lib/routes/assist');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const NOW = Date.parse('2026-12-05T12:00:00+05:30');
const CONFIG = { url: 'https://model.test/v1/messages', model: 'small-model', headers: { 'x-key': 'secret-key' }, capInr: 200, inrPerUsd: 85, usdInPerM: 0.1, usdOutPerM: 0.5 };
const increment = (n) => require('firebase-admin/firestore').FieldValue.increment(n);

/* a provider that answers what it is told to, and keeps what it was sent */
function provider(reply, usage) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    if (reply instanceof Error) throw reply;
    if (reply && reply.status) return { ok: false, status: reply.status, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: typeof reply === 'string' ? reply : JSON.stringify(reply) }], usage: usage || { input_tokens: 1000, output_tokens: 100 } }) };
  };
  return { fetch, calls };
}
const ask = (db, q, p, more) => A.answer(db, Object.assign({ q }, more), { now: () => NOW, config: CONFIG, fetch: p.fetch, increment });

test('off unless its one secret is set, and a secret that is not sound is the same as none', () => {
  assert.equal(A.configOf({}), null);
  assert.equal(A.configOf({ PFA_ASSIST_API: 'not json' }), null);
  assert.equal(A.configOf({ PFA_ASSIST_API: JSON.stringify({ url: 'http://plain.test', model: 'm', headers: {} }) }), null, 'https only');
  assert.equal(A.configOf({ PFA_ASSIST_API: JSON.stringify({ url: 'https://x.test', headers: {} }) }), null, 'a model must be named');
  const c = A.configOf({ PFA_ASSIST_API: JSON.stringify({ url: 'https://x.test/v1', model: 'm', headers: { k: 'v' } }) });
  assert.deepEqual([c.capInr, c.inrPerUsd, c.usdInPerM, c.usdOutPerM], [200, 85, 0.1, 0.5], 'the cap is 200 rupees a month unless said otherwise');
  assert.equal(A.configOf({ PFA_ASSIST_API: JSON.stringify({ url: 'https://x.test/v1', model: 'm', headers: {}, capInr: 100 }) }).capInr, 100);
});

test('with no secret no call is ever made', async () => {
  const p = provider({ answer: 'x', use: [1], task: '' });
  const out = await A.answer(memoryFirestore(), { q: 'can I feed street dogs?' }, { now: () => NOW, config: null, fetch: p.fetch, increment });
  assert.deepEqual(out, { ok: false, why: 'off' });
  assert.equal(p.calls.length, 0);
});

test('what is sent: the question, the site\'s own paragraphs chosen by the server, the tasks, and nothing that names the visitor', async () => {
  const db = memoryFirestore();
  const p = provider({ answer: 'A society cannot stop you feeding street dogs.', use: [1], task: '' });
  const out = await ask(db, 'Can my apartment society stop me feeding street dogs? Call me on 98450 00001 or asha@example.com about PFA-CR-2026-00041', p, { before: 'what is the law on pets' });
  assert.equal(out.ok, true);
  assert.equal(p.calls.length, 1, 'one call a question');
  const sent = p.calls[0];
  assert.equal(sent.url, CONFIG.url);
  assert.equal(sent.headers['x-key'], 'secret-key');
  assert.equal(sent.body.model, 'small-model');
  assert.equal(sent.body.max_tokens, 1000);
  assert.equal(sent.body.system, A.SYSTEM);
  const text = sent.body.messages[0].content;
  assert.doesNotMatch(text, /98450|asha@example|PFA-CR-2026/, 'no number, email or reference leaves the server');
  assert.match(text, /\[number\].*\[email\].*\[reference\]/);
  assert.match(text, /PASSAGES:\n\[1\] /);
  assert.equal((text.match(/^\[\d\] /gm) || []).length, 8, 'eight paragraphs');
  assert.match(text, /laws\.html|Animal law|What the law says/i, 'from the page that answers it');
  assert.match(text, /TASKS:\nreport: /);
  /* 7500 since 12 Dec 2026: the rule on asking back when a message is unclear */
  /* 7800 since 24 Dec 2026: the rule on listed vets and hospitals */
  assert.ok(text.length + A.SYSTEM.length < 7800, `lean: ${text.length + A.SYSTEM.length} characters`);
  /* every paragraph it was given is the site's own, word for word */
  const site = JSON.parse(read('assets/assistant-answers.json')).passages.map((x) => x.x);
  for (const line of text.split('PASSAGES:\n')[1].split('\n\nTASKS:')[0].split('\n')) {
    assert.ok(site.some((x) => line.includes(x.slice(0, 80))), line.slice(0, 80));
  }
});

test('what comes back: the answer, the pages it drew on, and one task of the chat\'s own; anything else is no answer', async () => {
  const db = memoryFirestore();
  let out = await ask(db, 'how much is membership', provider({ answer: 'Membership has several tiers \u2014 each with its own fee.', use: [1, 2], task: 'member' }));
  assert.equal(out.ok, true);
  assert.equal(out.task, 'member');
  assert.doesNotMatch(out.answer, /[\u2013\u2014]/, 'no long dash reaches the chat');
  assert.ok(out.links.length >= 1 && out.links.length <= 2 && out.links.every((l) => /\.html/.test(l.href) && !/^\//.test(l.href)));
  /* it said the passages do not answer it */
  out = await ask(db, 'who is the prime minister of india', provider({ answer: '', use: [], task: '' }));
  assert.equal((out).why, 'empty');
  /* an answer that leans on no paragraph is not the site's: dropped */
  out = await ask(db, 'tell me about dogs', provider({ answer: 'Dogs descend from wolves.', use: [], task: '' }));
  assert.equal((out).why, 'empty');
  /* a task that is not one of the chat's is not passed on */
  out = await ask(db, 'how do i volunteer', provider({ answer: 'You can volunteer from the site.', use: [1], task: 'delete-everything' }));
  assert.equal(out.task, '');
  /* not JSON, an error, a failure: no answer, never a throw */
  assert.equal((await ask(db, 'how do i volunteer', provider('Sure! Here is a poem about cats.'))).why, 'empty');
  assert.deepEqual(await ask(db, 'how do i volunteer', provider({ status: 529 })), { ok: false, why: 'failed', status: 529, type: '', credit: false });
  assert.deepEqual(await ask(db, 'how do i volunteer', provider(new Error('network'))), { ok: false, why: 'failed' });
  /* nothing to ask, or nothing on the site about it: no call at all */
  const p = provider({ answer: 'x', use: [1], task: '' });
  assert.deepEqual(await ask(db, '9845000001', p), { ok: false, why: 'nothing' });
  assert.deepEqual(await ask(db, 'zxqv wvqx', p), { ok: false, why: 'nothing' });
  assert.equal(p.calls.length, 0);
});

test('every task it may name is one the chat already has', () => {
  const flows = read('assets/assistant-flows.js');
  for (const id of Object.keys(A.TASKS)) assert.match(flows, new RegExp(`^    ${id}: \\{`, 'm'), id);
});

test('the cap: each call is costed from the tokens reported, and at the cap no call is made', async () => {
  const db = memoryFirestore();
  const p = provider({ answer: 'Yes.', use: [1], task: '' }, { input_tokens: 1000, output_tokens: 100 });
  await ask(db, 'can i feed street dogs', p);
  await ask(db, 'can i feed street dogs', p);
  let used = await A.spent(db, NOW);
  assert.equal(used.month, '2026-12');
  assert.equal(used.calls, 2);
  assert.equal(used.answered, 2);
  assert.equal(used.inTokens, 2000);
  /* 1000 in at $0.10 a million and 100 out at $0.50 a million, at 85 rupees: 1.275 paise a call */
  assert.ok(Math.abs(A.paiseOf(CONFIG, { input_tokens: 1000, output_tokens: 100 }) - 1.275) < 1e-9);
  assert.ok(Math.abs(used.paise - 2.55) < 0.01, String(used.paise));
  /* a failed call that used tokens is still counted; one that never reached the provider is not */
  await ask(db, 'can i feed street dogs', provider(new Error('down')));
  assert.equal((await A.spent(db, NOW)).calls, 2);
  /* at the cap */
  await db.collection('counters').doc('assist-2026-12').set({ paise: 200 * 100 }, { merge: true });
  const q = provider({ answer: 'Yes.', use: [1], task: '' });
  assert.deepEqual(await ask(db, 'can i feed street dogs', q), { ok: false, why: 'cap' });
  assert.equal(q.calls.length, 0, 'not one more call this month');
  /* and the next month starts at nothing */
  const jan = await A.answer(db, { q: 'can i feed street dogs' }, { now: () => Date.parse('2027-01-01T09:00:00+05:30'), config: CONFIG, fetch: q.fetch, increment });
  assert.equal(jan.ok, true);
  used = await A.spent(db, Date.parse('2027-01-01T09:00:00+05:30'));
  assert.equal(used.calls, 1);
});

test('the route: one visitor cannot run it up, and an administrator can see the month', async () => {
  const db = memoryFirestore();
  const p = provider({ answer: 'Yes, you can.', use: [1], task: '' });
  const call = (handler, method, body) => new Promise((resolve, reject) => {
    const out = { status: 200, headers: {} };
    const response = { get statusCode() { return out.status; }, set statusCode(v) { out.status = v; }, setHeader(k, v) { out.headers[k] = v; }, end(raw) { out.json = JSON.parse(raw); resolve(out); } };
    Promise.resolve(handler({ method, body, headers: {}, url: '/api/assist' }, response)).catch(reject);
  });
  let clock = NOW;
  const h = ROUTE.createHandler({ getDb: () => db, now: () => clock, config: CONFIG, fetch: p.fetch, increment, ipOf: () => '203.0.113.9', requireAdmin: async () => ({ role: 'super' }) });
  for (let i = 0; i < 12; i += 1) assert.equal((await call(h, 'POST', { q: 'can i feed street dogs' })).json.ok, true, `question ${i + 1}`);
  const seventh = await call(h, 'POST', { q: 'can i feed street dogs' });
  assert.deepEqual(seventh.json, { ok: false, why: 'busy' });
  assert.equal(p.calls.length, 12, 'the thirteenth in ten minutes is not sent on');
  clock += 11 * 60 * 1000;
  assert.equal((await call(h, 'POST', { q: 'can i feed street dogs' })).json.ok, true, 'and later it is');
  assert.deepEqual((await call(h, 'POST', { q: '   ' })).json, { ok: false, why: 'nothing' });
  assert.equal((await call(h, 'PUT', {})).status, 405);
  const month = (await call(h, 'GET')).json;
  assert.deepEqual([month.on, month.month, month.calls, month.capRupees, month.capReached], [true, '2026-12', 13, 200, false]);
  assert.ok(month.rupees > 0 && month.rupees < 1);
  /* not an administrator: nothing */
  const closed = ROUTE.createHandler({ getDb: () => db, config: CONFIG, requireAdmin: async (request, response) => { response.statusCode = 401; response.end(JSON.stringify({ code: 'NO' })); return null; } });
  assert.equal((await call(closed, 'GET')).status, 401);
});

test('in the chat: asked only when its rules and the site had nothing, and it falls back to them when the server has no answer', () => {
  const ui = read('assets/assistant.js');
  assert.match(ui, /if \(\(people && people\.length && !a\.first\) \|\| !a\.question \|\| assistOff \|\| a\.noModel\) return finish\(a\.id, \{ rows: rows, passage: passage, people: a\.first \? \[\] : people, chat: !!a\.chat, articles: articles \}\);/, 'a person the site names, or no typed question, is answered as it is, and costs nothing');
  assert.match(ui, /fetch\('\/api\/assist', \{ method: 'POST'/);
  assert.match(ui, /\.catch\(function \(\) \{ clearTimeout\(late\); finish\(a\.id, \{ rows: rows, passage: passage, people: \[\], chat: !!a\.chat, articles: articles \}\); \}\);/, 'and with no answer from the server the chat goes on as before');
  /* the browser sends the question only: never paragraphs of its own choosing */
  assert.match(ui, /body: JSON\.stringify\(\{ q: a\.question, before: a\.before \|\| '', history: historyNow\(a\.question\) \}\)/);
  require('../assets/assistant-nlu.js');
  const FL = require('../assets/assistant-flows.js');
  const s = FL.createSession({ now: () => NOW });
  s.start();
  let o = s.hear('why do peacocks dance in the rain');
  assert.equal(o.action.type, 'search');
  assert.equal(o.action.question, 'why do peacocks dance in the rain');
  const done = s.done(o.action.id, { rows: [], passage: null, people: [], written: { ok: true, answer: 'The site says nothing on that, but the care guides cover birds.', task: 'guides', links: [{ label: 'Care Guides', href: 'guides.html' }] } });
  const m = done.messages[0];
  assert.equal(m.text, 'The site says nothing on that, but the care guides cover birds.');
  assert.deepEqual(m.links, [{ label: 'Read more: Care Guides', href: 'guides.html' }]);
  assert.equal(m.chips[0].value, '#guides', 'the task it points to is a button of the chat\'s own');
  /* nothing written: exactly what the chat said before there was a model */
  const t = FL.createSession({ now: () => NOW }); t.start();
  o = t.hear('why do peacocks dance in the rain');
  assert.match(t.done(o.action.id, { rows: [], passage: null, people: [], written: null }).messages[0].text, /could not find that on the site/);
  /* a task with no words starts the chat's own steps for it */
  const u = FL.createSession({ now: () => NOW }); u.start();
  o = u.hear('there is a thing i need doing about a card for my colony feeding');
  if (o.action && o.action.type === 'search') {
    const r = u.done(o.action.id, { rows: [], passage: null, people: [], written: { ok: true, answer: '', task: 'verify', links: [] } });
    assert.ok(r.messages.length >= 1);
  }
});

test('wired: the route is served, the site\'s paragraphs go with the server, and the secret is one the deploy knows', () => {
  assert.match(read('api/index.js'), /'assist': \(\) => require\('\.\.\/lib\/routes\/assist\.js'\)/);
  assert.match(read('scripts/build-firebase.js'), /FN_FILES = \['product\.html', 'assets\/assistant-answers\.json'/);
  assert.ok(require('../scripts/firebase-secrets.js').KNOWN.includes('PFA_ASSIST_API'));
  /* no provider is named anywhere in the code: it is all in the secret */
  for (const f of ['lib/assist.js', 'lib/routes/assist.js', 'assets/assistant.js']) assert.doesNotMatch(read(f), /api\.[a-z]+\.com|openai|anthropic|gemini|claude/i, f);
  assert.doesNotMatch(read('lib/assist.js') + read('lib/routes/assist.js'), /[\u2013\u2014]/);
});

/* Owner, 5 Dec 2026: "it is not smart yet". */
test('a written answer is given in place of the quoted paragraph; without one, the paragraph', () => {
  const FL = require('../assets/assistant-flows.js');
  const ask = (written) => {
    const s = FL.createSession({ now: () => Date.parse('2026-12-05T06:00:00.000Z') });
    s.start();
    const o = s.hear('what does happy home sanctuary do');
    assert.equal(o.action.type, 'search');
    return s.done(o.action.id, { rows: [], passage: { text: 'Quoted paragraph.', url: '/a.html', title: 'A' }, people: [], written });
  };
  assert.equal(ask({ ok: true, answer: 'Written answer.', links: [] }).messages[0].text, 'Written answer.');
  assert.equal(ask(null).messages[0].text, 'Quoted paragraph.');
});
test('the page asks the server even when a paragraph was found, and stops once told it is off', () => {
  const page = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'assets', 'assistant.js'), 'utf8');
  assert.match(page, /if \(\(people && people\.length && !a\.first\) \|\| !a\.question \|\| assistOff \|\| a\.noModel\) return finish/);
  assert.ok(page.includes("(w.why === 'off' || w.why === 'cap')) assistOff = true"));
  assert.match(page, /written: w && w\.ok \? w : null/);
  assert.match(page, /passage: passage, people: a\.first && !\(w && w\.ok\) \? people : \[\], written/);
  assert.match(page, /20000/);
});

/* 5 Dec 2026: the owner wants the chat to talk like a really capable
   assistant, with accurate answers. */
test('the conversation goes with each question, and the paragraphs are found with it', async () => {
  const db = memoryFirestore();
  const p = provider({ answer: 'Put simply: PFA has had many cruel practices banned through the courts and the law.', kind: 'chat', use: [], task: '' });
  const history = [
    { who: 'me', text: 'what has pfa changed in policy' },
    { who: 'bot', text: 'Thirty years of rules rewritten, orders obtained and practices ended, on eight fronts.' }
  ];
  const out = await ask(db, 'didnt understand', p, { history });
  assert.equal(out.ok, true);
  assert.equal(out.kind, 'chat');
  assert.deepEqual(out.links, [], 'a reply that says it again carries no links');
  const text = p.calls[0].body.messages[0].content;
  assert.match(text, /CONVERSATION SO FAR:\nVisitor: what has pfa changed in policy\nYou: Thirty years of rules rewritten/);
  assert.match(text, /VISITOR NOW SAYS:\ndidnt understand/);
  assert.match(text, /PASSAGES:\n\[1\] /, 'paragraphs on the subject before it, not on the word "understand"');
});
test('a factual answer that cites no paragraph is still dropped; honest "not on the site" is kept', async () => {
  const db = memoryFirestore();
  const made = await ask(db, 'what is the PFA helpline number in Goa', provider({ answer: 'Call 1800 000 000.', kind: 'answer', use: [], task: '' }));
  assert.equal((made).why, 'empty');
  const honest = await ask(db, 'what is the PFA helpline number in Goa', provider({ answer: 'The website does not list a separate number for Goa. I can pass your question to the help desk.', kind: 'unknown', use: [], task: 'helpdesk' }));
  assert.equal(honest.ok, true);
  assert.equal(honest.task, 'helpdesk');
});
test('history is cleaned: only the visitor and the chat, the last eight turns, no emails or numbers', () => {
  const h = A.historyOf([{ who: 'me', text: 'mail me at a@b.co or 9845000001' }, { who: 'x', text: 'no' }, { who: 'bot', text: '' }].concat(Array.from({ length: 12 }, (_, i) => ({ who: 'me', text: 'q' + i }))));
  assert.equal(h.length, 8);
  assert.equal(h[0].text, 'q4');
  assert.deepEqual(A.historyOf([{ who: 'me', text: 'mail me at a@b.co or 9845000001' }])[0].text, 'mail me at [email] or [number]');
});
test('the instructions: facts only from the site, follow the conversation, say it again simply, say plainly when the site does not cover it', () => {
  assert.match(A.SYSTEM, /ACCURACY/);
  assert.match(A.SYSTEM, /Follow the CONVERSATION/);
  assert.match(A.SYSTEM, /did not understand your last reply/);
  assert.match(A.SYSTEM, /say so honestly/);
  assert.doesNotMatch(A.SYSTEM, /[\u2013\u2014]/);
});
test('in the chat: "didnt understand" is about its last reply, never a search; a strong paragraph goes to the writer when it is on', () => {
  const FL = require('../assets/assistant-flows.js');
  const mk = (on) => { const s = FL.createSession({ now: () => NOW, smart: () => on }); s.start(); return s; };
  for (const on of [true, false]) {
    const s = mk(on);
    let o = s.hear('what has pfa changed in policy');
    const found = { rows: [], passage: { text: 'Thirty years of rules rewritten.', url: '/policy.html', title: 'Policies' }, people: [] };
    o = s.done(o.action.id, found);
    /* with the writer on it was asked first; with no written answer the
       rules answer, from the same search made without it */
    if (o.action && o.action.type === 'search') { assert.equal(o.action.noModel, true); o = s.done(o.action.id, found); }
    for (const q of ['didnt understand', "i don't understand", 'what do you mean', 'samajh nahi aaya', 'explain simply']) {
      const r = s.hear(q);
      if (on) { assert.equal(r.action.type, 'search', q); assert.equal(r.action.chat, true, q); assert.equal(r.action.q, '', q + ': no site search'); }
      else { assert.ok(!r.action, q); assert.match(r.messages[0].text, /not a clear answer|\u0938\u093e\u092b\u093c \u0928\u0939\u0940\u0902/, q); }
    }
  }
  const s = mk(true);
  const o = s.hear('what has pfa changed in policy');
  const w = s.done(o.action.id, { rows: [], passage: null, people: [], chat: false, written: { ok: true, answer: 'PFA has changed laws on eight fronts.', links: [{ label: 'Policies', href: 'policy.html' }], kind: 'answer' } });
  assert.equal(w.messages[0].text, 'PFA has changed laws on eight fronts.');
});

/* 6 Dec 2026: the live check said only "refused" and "empty"; it now says why */
test('a refusal says its kind and whether it is about credit; a dropped reply says why', async () => {
  const db = memoryFirestore();
  const refuse = (status, error) => ({ calls: [], fetch: async () => ({ ok: false, status, json: async () => ({ type: 'error', error }) }) });
  const r1 = await ask(db, 'how do i volunteer', refuse(401, { type: 'authentication_error', message: 'invalid x-api-key' }));
  assert.deepEqual(r1, { ok: false, why: 'failed', status: 401, type: 'authentication_error', credit: false });
  const r2 = await ask(db, 'how do i volunteer', refuse(400, { type: 'invalid_request_error', message: 'Your credit balance is too low' }));
  assert.equal(r2.credit, true);
  assert.equal(A.whyNot('no json here', [], 'end_turn'), 'no-json');
  assert.equal(A.whyNot('{"answer":"x', [], 'max_tokens'), 'too-long');
  assert.equal(A.whyNot('{"answer":"PFA does this.","kind":"answer","use":[]}', [], 'end_turn'), 'uncited');
});

test('a greeting, a thank you or "who are you" is answered by the writer like a person, not with the menu again', async () => {
  /* owner, 17 Dec 2026, after "hi" got the opening menu back */
  for (const q of ['hi', 'Hi!', 'hello', 'thank you', 'नमस्ते', 'who are you?']) assert.equal(A.smallTalk(q), true, q);
  for (const q of ['zxqv', '9845000001', 'report cruelty', 'hi can i adopt a dog']) assert.equal(A.smallTalk(q), false, q);
  const db = memoryFirestore();
  const p = provider({ kind: 'chat', answer: 'Hi! I can help you report cruelty, find help near you, donate or volunteer. What would you like to do?', use: [], task: '' });
  const out = await ask(db, 'hi', p);
  assert.equal(out.ok, true);
  assert.equal(out.kind, 'chat');
  assert.match(out.answer, /^Hi!/);
  assert.equal(p.calls.length, 1);
  /* it is told what the chat can do, and nothing that links anywhere */
  assert.match(p.calls[0].body.messages[0].content, /report cruelty, find help near you, donate/);
  assert.deepEqual(out.links, []);
  /* a short message that is not small talk still asks nothing */
  assert.deepEqual(await ask(db, 'xy', provider({ answer: 'x', use: [1] })).then((o) => o.why), 'nothing');
});
