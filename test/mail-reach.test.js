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
    assert.match(error.message, /^GoDaddy's mail server is not answering the website's server \(all 3 of its addresses were tried, each by itself\)\. The password is not the problem/);
    assert.match(error.message, /The site was calling from 203\.0\.113\.9\./);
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

test('a server that stays silent is asked every ten minutes, not every two; "Check now" always asks; one answer ends it', async () => {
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
  assert.ok(tried.length > asked, 'a person pressing Check now always asks');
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
