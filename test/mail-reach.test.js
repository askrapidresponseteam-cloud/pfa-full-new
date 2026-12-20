'use strict';

/* Owner, 19 Dec 2026, the password proven from the Mac and the panel still
   saying GoDaddy "did not answer the site in time, on either port", going
   and coming back by itself through the day: "this was working till 16 dec.
   something else is causing issue and issue keep resolving and coming back
   up".

   imap.secureserver.net is several addresses. The site handed the bare name
   to the mail library, which waited 30 seconds on whichever one it was
   dealt; one address that drops the site's connection failed the whole
   reading, on some runs and not on others. Each address is now tried by
   itself, by number, the one that last worked first (lib/mail-reach.js). */

const test = require('node:test');
const assert = require('node:assert/strict');
const { memoryFirestore } = require('./_memory-firestore');
const REACH = require('../lib/mail-reach');
const IMAP = require('../lib/imap-open');
const INBOUND = require('../lib/inbound-mail');

const A = '198.51.100.11';
const B = '198.51.100.12';
const C = '198.51.100.13';
const ENV = ['PFA_MAIL_DIRECT', 'PFA_SMTP_USER', 'PFA_SMTP_PASS', 'PFA_IMAP_PASS', 'PFA_IMAP_USER', 'PFA_IMAP_HOST', 'PFA_IMAP_PORT', 'PFA_SMTP_HOST', 'PFA_SMTP_PORT'];
const saved = {};
let restoreLookup;
let restoreOutbound;
let looked;

const silent = () => Object.assign(new Error('Failed to establish connection in required time'), { code: 'CONNECT_TIMEOUT' });
const refusing = () => Object.assign(new Error('Command failed'), { authenticationFailed: true, serverResponseCode: 'AUTHENTICATIONFAILED', responseText: 'Invalid credentials' });

test.beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  Object.assign(process.env, { PFA_MAIL_DIRECT: 'on', PFA_SMTP_USER: 'info@pfa.test', PFA_SMTP_PASS: 'right-password' });
  looked = [];
  REACH._reset();
  restoreLookup = REACH._setLookup(async (host) => { looked.push(host); return [A, B, C]; });
  restoreOutbound = REACH._setOutbound(async () => '203.0.113.9');
});
test.afterEach(() => {
  REACH._setLookup(restoreLookup);
  REACH._setOutbound(restoreOutbound);
  REACH._reset();
  INBOUND._setClient(null);
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

/* a stand-in mailbox: `dead` are the addresses that never answer */
function mailbox(dead, tried) {
  return (options) => ({
    mailbox: { uidValidity: 1 },
    async connect() {
      tried.push(`${options.host}:${options.port}`);
      if (dead.includes(options.host)) throw silent();
    },
    async getMailboxLock() { return { release() {} }; },
    async search() { return []; },
    async logout() {}
  });
}

test('one address that does not answer is not the end: the next is tried, by number, with the server\'s name kept for its certificate', async () => {
  const tried = [];
  const seen = [];
  const make = mailbox([A, B], tried);
  const opened = await IMAP.open((options) => { seen.push(options); return make(options); });
  assert.deepEqual(looked, ['imap.secureserver.net']);
  assert.deepEqual(tried, [`${A}:993`, `${B}:993`, `${C}:993`], 'every address on the proper port before any other port');
  assert.equal(opened.address, C);
  assert.equal(opened.host, 'imap.secureserver.net', 'still reported by its name');
  assert.equal(opened.port, 993);
  for (const o of seen) {
    assert.equal(o.servername, 'imap.secureserver.net', 'the certificate is checked against the name, not the number');
    assert.ok(o.connectionTimeout <= REACH.ATTEMPT_MS, 'a few seconds each, not thirty');
  }
});

test('the address that last worked is tried first, so a healthy run makes one connection', async () => {
  const tried = [];
  await IMAP.open(mailbox([A, B], tried));
  tried.length = 0;
  await IMAP.open(mailbox([A, B], tried));
  assert.deepEqual(tried, [`${C}:993`]);
  /* and from a fresh instance, the one the caller kept */
  REACH._reset();
  tried.length = 0;
  const opened = await IMAP.open(mailbox([A], tried), { prefer: { address: B } });
  assert.deepEqual(tried, [`${B}:993`]);
  assert.equal(opened.address, B);
});

test('a remembered address that stops answering is dropped, and the others are tried in the same run', async () => {
  const tried = [];
  await IMAP.open(mailbox([A, B], tried));          // C is remembered
  tried.length = 0;
  const opened = await IMAP.open(mailbox([C], tried));
  assert.deepEqual(tried, [`${C}:993`, `${A}:993`]);
  assert.equal(opened.address, A);
});

test('when no address answers, the message names each one, how long it waited, and where the site was calling from', async () => {
  const tried = [];
  await assert.rejects(IMAP.open(mailbox([A, B, C], tried), { budgetMs: 60000 }), (error) => {
    assert.equal(error.code, 'IMAP_UNREACHABLE');
    assert.equal(error.authentication, false);
    assert.match(error.message, /^GoDaddy's mail server is not answering the website's server \(all 3 of its addresses were tried, each by itself\)\. No authentication response was received/);
    assert.match(error.message, /DNS egress probe observed 203\.0\.113\.9\./);
    for (const a of [A, B, C]) assert.match(error.message, new RegExp(`imap\\.secureserver\\.net at ${a.replace(/\./g, '\\.')}:993: Failed to establish connection in required time \\(after \\d+ s\\)`));
    assert.doesNotMatch(error.message, /[\u2013\u2014]/);
    return true;
  });
  assert.deepEqual(tried.slice(0, 3), [`${A}:993`, `${B}:993`, `${C}:993`]);
  assert.ok(tried.includes(`${A}:143`), 'the other port is asked only after every address was silent on the first');
});

test('the whole opening keeps to its time, so the panel\'s request and the schedule are never cut off mid-way', async () => {
  const started = Date.now();
  const slow = () => ({ async connect() { await new Promise((r) => setTimeout(r, 60)); throw silent(); }, async logout() {} });
  await assert.rejects(IMAP.open(slow, { budgetMs: 4100 }), (error) => error.code === 'IMAP_UNREACHABLE');
  assert.ok(Date.now() - started < 3000, 'stops when what is left is less than one attempt needs');
  assert.ok(IMAP.BUDGET_MS <= 45000, 'inside the 60 seconds the panel\'s request has');
});

test('a refused login is the same on every address: nothing else is asked, and it is not called "not answering"', async () => {
  const tried = [];
  await assert.rejects(IMAP.open((options) => ({ async connect() { tried.push(options.host); throw refusing(); }, async logout() {} })), (error) => {
    assert.equal(error.code, 'IMAP_AUTH');
    assert.match(error.message, /GoDaddy did not accept the login/);
    return true;
  });
  assert.deepEqual(tried, [A], 'one refusal, not one per address: refusals are what a mail server counts');
});

test('the password that last opened the mailbox is offered first, so a stale one beside it is not refused on every run', async () => {
  process.env.PFA_IMAP_PASS = 'old-password';
  const tried = [];
  const make = (options) => ({ async connect() { tried.push(options.auth.pass); if (options.auth.pass !== 'right-password') throw refusing(); }, async logout() {} });
  const first = await IMAP.open(make);
  assert.deepEqual(tried, ['old-password', 'right-password']);
  assert.equal(first.passwordFrom, 'PFA_SMTP_PASS');
  tried.length = 0;
  await IMAP.open(make, { prefer: { address: first.address, passwordFrom: first.passwordFrom } });
  assert.deepEqual(tried, ['right-password'], 'no refused login at all on the next run');
});

test('a name that cannot be looked up is handed to the mail library as before', async () => {
  REACH._setLookup(async () => { throw new Error('no resolver'); });
  const tried = [];
  const seen = [];
  const make = mailbox([], tried);
  const opened = await IMAP.open((options) => { seen.push(options); return make(options); });
  assert.deepEqual(tried, ['imap.secureserver.net:993']);
  assert.equal(seen[0].servername, undefined);
  assert.equal(opened.address, '');
});

test('the reading keeps the address and password that worked, and uses them first on the next run', async () => {
  const db = memoryFirestore();
  const tried = [];
  INBOUND._setClient(mailbox([A], tried));
  const one = await INBOUND.check(db, {});
  assert.equal(one.error, undefined);
  const state = (await db.collection('counters').doc('inboundMail').get()).data();
  assert.equal(state.lastAddress, B);
  assert.equal(state.lastPasswordFrom, 'PFA_SMTP_PASS');
  REACH._reset();   // a fresh instance remembers nothing by itself
  tried.length = 0;
  await INBOUND.check(db, {});
  assert.deepEqual(tried, [`${B}:993`]);
});

test('a server that stays silent is asked every ten minutes, not every two; "Check now" can request a bounded probe; one answer ends it', async () => {
  const db = memoryFirestore();
  const tried = [];
  let clock = Date.parse('2026-12-19T11:00:00Z');
  const now = () => clock;
  let dead = [A, B, C];
  INBOUND._setClient((options) => mailbox(dead, tried)(options));
  const run = (extra) => INBOUND.check(db, Object.assign({ now }, extra));
  for (let i = 1; i <= INBOUND.UNREACHABLE_BACKOFF_AFTER; i += 1) {
    const out = await run();
    assert.match(out.error, /not answering the website's server/);
    assert.equal(out.failStreak, i);
    clock += 2 * 60000;
  }
  const asked = tried.length;
  const held = await run();
  assert.equal(held.waiting, true, 'two minutes later the schedule does not knock again');
  assert.equal(tried.length, asked);
  assert.match(held.error, /not answering/, 'the panel still shows the problem meanwhile');
  const pressed = await run({ force: true });
  assert.equal(tried.length - asked, 1, 'a person pressing Check now can request a bounded probe');
  assert.match(pressed.error, /not answering/);
  clock += INBOUND.UNREACHABLE_EVERY_MINUTES * 60000;
  dead = [A];
  const back = await run();
  assert.equal(back.error, undefined);
  const state = (await db.collection('counters').doc('inboundMail').get()).data();
  assert.equal(state.failStreak, 0);
  assert.equal(state.lastUnreachable, false);
  clock += 2 * 60000;
  const next = await run();
  assert.notEqual(next.waiting, true, 'back to every two minutes');
});

test('sending tries each address of GoDaddy\'s sending server by itself too', async () => {
  const mailer = require('../lib/caregiver-mail');
  const firebase = require('../lib/firebase');
  firebase._setDbForTests(memoryFirestore());
  const tried = [];
  const seen = [];
  mailer._setSmtpTransport((options) => ({
    async sendMail(message) {
      tried.push(`${options.host}:${options.port}`);
      seen.push(options);
      if (options.host === A) throw Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT', command: 'CONN' });
      return { messageId: message.messageId };
    },
    close() {}
  }));
  try {
    const out = await mailer.deliver({ to: 'karthik.dhanya11@gmail.com', template: 'replies_working', payload: { mailbox: 'info@pfa.test', panelUrl: 'https://pfa.test/admin', since: new Date().toISOString(), at: new Date().toISOString() } });
    assert.ok(out && (out.providerId || out.messageId));
    assert.deepEqual(looked, ['smtpout.secureserver.net']);
    assert.deepEqual(tried, [`${A}:465`, `${B}:465`]);
    assert.equal(seen[1].tls.servername, 'smtpout.secureserver.net');
    assert.ok(seen[1].connectionTimeout <= REACH.ATTEMPT_MS);
  } finally {
    mailer._setSmtpTransport(null);
    firebase._setDbForTests(null);
  }
});

/* 19 Dec 2026, 5:27 pm, v1.726 live: "imap.secureserver.net at 148.72.44.1
   ... (its one address was tried)", silent on 993 and 143, while the same
   name answered three other addresses everywhere else. */
test('the address Google\'s resolver is dealt is not the only one: the regional name and the known addresses are tried after it', async () => {
  REACH._setLookup(restoreLookup);   // the real gathering, over a stand-in resolver
  const asked = [];
  const restoreAsk = REACH._setAsk(async (name) => { asked.push(name); return name === 'imap.secureserver.net' ? ['148.72.44.1'] : name === 'imap.us-phx.vox.secureserver.net' ? ['216.69.141.86', '216.69.141.90'] : []; });
  try {
    assert.deepEqual(await REACH.addresses('imap.secureserver.net'), ['148.72.44.1', '216.69.141.86', '216.69.141.90', '68.178.176.1']);
    assert.deepEqual(asked.sort(), ['imap.secureserver.net', 'imap.us-phx.vox.secureserver.net']);
    const tried = [];
    const seen = [];
    const make = mailbox(['148.72.44.1'], tried);
    const opened = await IMAP.open((options) => { seen.push(options); return make(options); });
    assert.deepEqual(tried, ['148.72.44.1:993', '216.69.141.86:993']);
    assert.equal(opened.address, '216.69.141.86');
    assert.equal(seen[1].servername, 'imap.secureserver.net', 'still the certificate of the name the site asked for');
    /* nothing answers the lookups at all: the known addresses still stand */
    REACH._reset();
    REACH._setAsk(async () => { throw new Error('no resolver'); });
    assert.deepEqual(await REACH.addresses('imap.secureserver.net'), ['216.69.141.86', '216.69.141.90', '68.178.176.1']);
    assert.deepEqual(await REACH.addresses('smtpout.secureserver.net'), ['216.69.141.32', '216.69.141.185']);
    assert.deepEqual(await REACH.addresses('mail.example.org'), ['mail.example.org'], 'another server is left to its own name');
  } finally {
    REACH._setAsk(restoreAsk);
  }
});

/* 19 Dec 2026, 5:59 pm, v1.727 live: "still shows". All four of GoDaddy's
   addresses, Phoenix's included, were silent to Mumbai's own address. Mail
   now goes out through the same API deployed in another region
   (lib/mail-gate.js). */
const GATE = require('../lib/mail-gate');
const GATE_ENV = ['PFA_MAIL_GATE_REGION', 'PFA_MAIL_GATE_HERE', 'PFA_MAIL_GATE', 'PFA_MAIL_GATE_URL', 'GCLOUD_PROJECT', 'GOOGLE_CLOUD_PROJECT', 'CRON_SECRET', 'PFA_ADMIN_TOKEN'];
function withGate(fn) {
  return async () => {
    const was = {};
    for (const k of GATE_ENV) { was[k] = process.env[k]; delete process.env[k]; }
    Object.assign(process.env, { PFA_MAIL_GATE_REGION: 'us-west1', GCLOUD_PROJECT: 'pfa-test', CRON_SECRET: 'cron-secret' });
    const mailer = require('../lib/caregiver-mail');
    const firebase = require('../lib/firebase');
    firebase._setDbForTests(memoryFirestore());
    const asked = [];
    let answer = null;
    const restore = GATE._setPost(async (url, options) => { asked.push({ url, options, body: JSON.parse(options.body) }); return answer(url, options); });
    const direct = [];
    mailer._setSmtpTransport((options) => ({ async sendMail(message) { direct.push(`${options.host}:${options.port}`); return { messageId: message.messageId }; }, close() {} }));
    try {
      await fn({ mailer, asked, direct, set: (a) => { answer = a; } });
    } finally {
      GATE._setPost(restore);
      mailer._setSmtpTransport(null);
      firebase._setDbForTests(null);
      for (const k of GATE_ENV) { if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; }
    }
  };
}
const gateSays = (json, status) => async () => ({ status: status || 200, headers: { get: (n) => (n === 'x-pfa-mail-gate' ? 'us-west1' : null) }, json: async () => json });
const ALERT = { to: 'karthik.dhanya11@gmail.com', template: 'replies_working', payload: { mailbox: 'info@pfa.test', panelUrl: 'https://pfa.test/admin', since: new Date().toISOString(), at: new Date().toISOString() } };

test('an email is handed to the mail gate in the other region, with the schedule\'s secret, and nothing connects from here', withGate(async ({ mailer, asked, direct, set }) => {
  assert.equal(GATE.remote(), true);
  assert.equal(GATE.base(), 'https://us-west1-pfa-test.cloudfunctions.net/mailgate');
  set(gateSays({ ok: true, sent: { providerId: '<x@pfa>', messageId: '<x@pfa>' } }));
  const out = await mailer.deliver(ALERT);
  assert.equal(out.messageId || out.providerId, '<x@pfa>');
  assert.equal(asked.length, 1);
  assert.equal(asked[0].url, 'https://us-west1-pfa-test.cloudfunctions.net/mailgate/api/mail-gate');
  assert.equal(asked[0].options.headers.authorization, 'Bearer cron-secret');
  assert.deepEqual(asked[0].body.send.to, ['karthik.dhanya11@gmail.com']);
  assert.ok(asked[0].body.send.subject && asked[0].body.send.html, 'the finished email, not a template name');
  assert.deepEqual(direct, []);
}));

test('what GoDaddy told the gate is what the site hears: a refused login is still a refused login', withGate(async ({ mailer, direct, set }) => {
  set(gateSays({ ok: false, error: { message: 'Mailbox server refused: Invalid login: 535', code: 'EAUTH', responseCode: 535, command: 'AUTH PLAIN', kind: 'config' } }));
  await assert.rejects(mailer.deliver(ALERT), (error) => { assert.match(error.message, /535/); assert.equal(error.responseCode, 535); return error.config === true; });
  assert.deepEqual(direct, [], 'and it is not tried again from here');
}));

test('a gate that cannot be reached is never why an email does not go: the site sends directly', withGate(async ({ mailer, direct, set }) => {
  set(async () => { throw new Error('fetch failed'); });
  const w = console.warn; console.warn = () => {};
  try { await mailer.deliver(ALERT); } finally { console.warn = w; }
  assert.deepEqual(direct, [`${A}:465`]);
  direct.length = 0;
  /* nor an answer that did not come from the gate (a sign-in page, an error page) */
  set(async () => ({ status: 200, headers: { get: () => null }, json: async () => ({ ok: true }) }));
  await mailer.deliver(ALERT);
  assert.deepEqual(direct, [`${A}:465`]);
}));

test('a gate that was asked and did not answer in time may have sent it: the email is not sent a second time from here', withGate(async ({ mailer, direct, set }) => {
  set(async () => { throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }); });
  const w = console.warn; console.warn = () => {};
  try {
    await assert.rejects(mailer.deliver(ALERT), (error) => error.uncertain === true);
  } finally { console.warn = w; }
  assert.deepEqual(direct, []);
}));

test('inside the gate, and with the gate switched off, mail connects directly', withGate(async ({ mailer, asked, direct }) => {
  process.env.PFA_MAIL_GATE_HERE = '1';
  assert.equal(GATE.remote(), false);
  await mailer.deliver(ALERT);
  delete process.env.PFA_MAIL_GATE_HERE;
  process.env.PFA_MAIL_GATE = 'off';
  assert.equal(GATE.remote(), false);
  await mailer.deliver(ALERT);
  delete process.env.PFA_MAIL_GATE;
  delete process.env.CRON_SECRET;
  assert.equal(GATE.remote(), false, 'no secret to open the gate with');
  assert.equal(asked.length, 0);
  assert.equal(direct.length, 2);
}));

test('the gate sends only for the schedule\'s secret, and only where it is the gate', withGate(async ({ direct }) => {
  const route = require('../lib/routes/mail-gate');
  const ask = (headers, body) => new Promise((resolve) => {
    const out = { statusCode: 200 };
    route({ method: 'POST', headers, body }, { set statusCode(v) { out.statusCode = v; }, get statusCode() { return out.statusCode; }, setHeader() {}, end(raw) { out.json = JSON.parse(raw); resolve(out); } });
  });
  const email = { send: { from: 'PFA <info@pfa.test>', to: ['asha@pfa.test'], subject: 'Hello', html: '<p>Hello</p>', text: 'Hello' } };
  assert.equal((await ask({}, email)).statusCode, 401);
  assert.equal((await ask({ authorization: 'Bearer wrong' }, email)).statusCode, 401);
  assert.equal((await ask({ authorization: 'Bearer cron-secret' }, email)).statusCode, 404, 'the site\'s own function does not send for callers');
  process.env.PFA_MAIL_GATE_HERE = '1';
  assert.equal((await ask({ authorization: 'Bearer cron-secret' }, {})).statusCode, 400);
  const sent = await ask({ authorization: 'Bearer cron-secret' }, email);
  assert.equal(sent.json.ok, true);
  assert.deepEqual(direct, [`${A}:465`]);
}));

test('a reading is passed on to the gate, and its answer is the panel\'s answer; Check now is passed on as pressed', withGate(async ({ asked, set }) => {
  const { createHandler } = require('../lib/routes/inbound-mail.js')._private;
  let local = 0;
  const handler = createHandler({
    getDb: () => ({}),
    requireAdmin: async () => ({ uid: 'admin-1', email: 'admin@pfa.test' }),
    inbound: { imapConfigured: () => true, status: async () => ({}), check: async () => { local += 1; return { fetched: 0, filed: 0, unmatched: 0, problems: [] }; }, file: async () => ({}) },
    watch: async () => ({})
  });
  const run = (headers) => new Promise((resolve) => {
    const out = { statusCode: 200 };
    handler({ method: 'POST', url: '/api/inbound-mail', query: {}, body: {}, headers, on() {} }, { set statusCode(v) { out.statusCode = v; }, get statusCode() { return out.statusCode; }, setHeader() {}, end(raw) { out.json = JSON.parse(raw); resolve(out); } });
  });
  set(gateSays({ ok: true, fetched: 3, filed: 2, unmatched: 1, problems: [] }));
  const scheduled = await run({ authorization: 'Bearer cron-secret' });
  assert.equal(scheduled.json.filed, 2);
  assert.equal(local, 0, 'nothing was read from Mumbai');
  assert.equal(asked[0].url, 'https://us-west1-pfa-test.cloudfunctions.net/mailgate/api/inbound-mail');
  assert.equal(asked[0].options.headers['x-pfa-check-now'], undefined);
  const w = console.error; console.error = () => {};
  try { await run({ authorization: 'Bearer firebase-id-token' }); } finally { console.error = w; }
  assert.equal(asked[1].options.headers['x-pfa-check-now'], '1');
  /* the gate not reached: read from here, as before */
  set(async () => { throw new Error('fetch failed'); });
  const cw = console.warn; console.warn = () => {};
  try { await run({ authorization: 'Bearer cron-secret' }); } finally { console.warn = cw; }
  assert.equal(local, 1);
}));

test('the wait after a silent server belongs to the place that was silenced: the gate asks at once', async () => {
  const db = memoryFirestore();
  const tried = [];
  let clock = Date.parse('2026-12-19T12:30:00Z');
  const now = () => clock;
  INBOUND._setClient((options) => mailbox([A, B, C], tried)(options));
  for (let i = 0; i < INBOUND.UNREACHABLE_BACKOFF_AFTER; i += 1) { await INBOUND.check(db, { now }); clock += 2 * 60000; }
  assert.equal((await INBOUND.check(db, { now })).waiting, true, 'Mumbai waits');
  const was = { h: process.env.PFA_MAIL_GATE_HERE, r: process.env.PFA_MAIL_GATE_REGION };
  Object.assign(process.env, { PFA_MAIL_GATE_HERE: '1', PFA_MAIL_GATE_REGION: 'us-west1' });
  try {
    INBOUND._setClient((options) => mailbox([], tried)(options));
    const out = await INBOUND.check(db, { now });
    assert.notEqual(out.waiting, true);
    assert.equal(out.error, undefined);
  } finally {
    for (const [k, v] of [['PFA_MAIL_GATE_HERE', was.h], ['PFA_MAIL_GATE_REGION', was.r]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

test('while the server is silent a scheduled try is one connection, a different address each time; after an hour, every 30 minutes', async () => {
  const db = memoryFirestore();
  const tried = [];
  let clock = Date.parse('2026-12-20T05:51:00Z');
  const now = () => clock;
  INBOUND._setClient((options) => mailbox([A, B, C], tried)(options));
  const run = (extra) => INBOUND.check(db, Object.assign({ now }, extra));
  await run();
  assert.ok(tried.length >= 3, 'the first failure tries every address');
  const tries = [];
  for (let i = 2; i <= INBOUND.UNREACHABLE_LONG_AFTER; i += 1) {
    clock += INBOUND.silentEveryMs(i - 1) + 1000;
    const before = tried.length;
    const out = await run();
    assert.equal(out.waiting, undefined);
    assert.equal(tried.length - before, 1, `try ${i}: one connection, not one per address and port`);
    tries.push(tried[tried.length - 1]);
  }
  assert.ok(new Set(tries).size === 3, 'the quiet tries go round all three addresses');
  assert.ok(tries.every((t) => t.endsWith(':993')), 'on the usual port only');
  clock += 11 * 60000;
  assert.equal((await run()).waiting, true, 'after about an hour of silence, ten minutes is no longer enough');
  clock += 20 * 60000;
  const before = tried.length;
  await run();
  assert.equal(tried.length - before, 1, 'thirty minutes on, one quiet try');
  const pressed = tried.length;
  const held = await run({ force: true });
  assert.equal(held.waiting, true, 'repeated clicks do not start another connection');
  assert.equal(tried.length, pressed);
  clock += 2 * 60000;
  await run({ force: true });
  assert.equal(tried.length - pressed, 1, 'manual recovery checks use one probe');
});
