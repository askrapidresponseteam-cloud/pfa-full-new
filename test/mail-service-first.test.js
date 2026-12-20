'use strict';

/* Owner, 20 Dec 2026: "send them should send - use the best service/
   functions to ensure they are sent". With an email service set up
   (PFA_MAIL_API_KEY), it sends first over HTTPS, which GoDaddy's servers
   cannot drop; GoDaddy's SMTP takes over for whatever the service refuses,
   is over its daily allowance for, or is down for. An email the service may
   already have taken is never sent a second way. Nothing here reaches the
   network: fetch and the SMTP transport are stand-ins. */

const test = require('node:test');
const assert = require('node:assert/strict');
const { memoryFirestore } = require('./_memory-firestore');
const firebase = require('../lib/firebase');
const SENT = require('../lib/sent-copy');
const mailer = require('../lib/caregiver-mail');

const ENV = ['PFA_SMTP_USER', 'PFA_SMTP_PASS', 'PFA_MAIL_API_KEY', 'PFA_MAIL_ROUTE', 'PFA_SENT_COPY', 'PFA_SENT_COPY_NOW', 'PFA_MAIL_GATE'];
const saved = {};
let db; let smtp; let calls; let answer; let realFetch;

test.beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  Object.assign(process.env, { PFA_SMTP_USER: 'info@peopleforanimalsindia.org', PFA_SMTP_PASS: 'test-password', PFA_MAIL_API_KEY: 're_test_key' });
  db = memoryFirestore();
  firebase._setDbForTests(db);
  SENT._setDb(() => db);
  SENT._setClient(() => ({ async connect() { throw new Error('no mailbox in this test'); }, async logout() {} }));
  smtp = [];
  mailer._setSmtpTransport(() => ({ async sendMail(m) { smtp.push(m); return { messageId: m.messageId }; }, close() {} }));
  mailer._setLedgerDb(() => db);
  mailer._resetService();
  calls = [];
  answer = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ id: 'svc-1' }) });
  realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init, body: JSON.parse(init.body) }); return answer(url, init); };
});

test.afterEach(async () => {
  globalThis.fetch = realFetch;
  await SENT.settle(2000);
  mailer._setSmtpTransport(null);
  mailer._setLedgerDb(null);
  mailer._resetService();
  SENT._setClient(null);
  SENT._setDb(null);
  firebase._setDbForTests(null);
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

const send = (to = 'gandhim@exmpls.sansad.in') => mailer.deliver({ to, template: 'inbox_test', payload: { at: new Date().toISOString(), from: 'People for Animals <info@peopleforanimalsindia.org>', by: 'admin@pfa.test', siteUrl: 'https://pfa.test' } });
const pending = () => Object.entries(db.dump()).filter(([k, v]) => /^sentCopies\/[^/]+$/.test(k) && v.status === 'pending').map(([, v]) => v);

test('the service sends first, from info@, and the same copy is kept for the Sent folder', async () => {
  const out = await send();
  assert.equal(calls.length, 1, 'one call to the service');
  assert.equal(smtp.length, 0, 'GoDaddy is not used');
  assert.equal(out.providerId, 'svc-1');
  assert.match(calls[0].body.from, /info@peopleforanimalsindia\.org/);
  const id = calls[0].body.headers['Message-ID'];
  assert.match(id, /^<.+@.+>$/, 'the email carries its own Message-ID');
  const copies = pending();
  assert.equal(copies.length, 1, 'a copy waits for the Sent folder');
  assert.equal(copies[0].messageId, id, 'the very message that went');
  assert.equal(mailer.sender().via, 'resend+smtp', 'the panel says Resend, and keeps the Sent copies line (any route ending in smtp)');
});

test('an acknowledgement carries the service\u2019s send-once key, the same on every try', async () => {
  const ack = () => mailer.deliver({ to: 'asha@example.com', template: 'submission_received', payload: { reference: 'PFA-CR-2026-00223', kind: 'PFA-CR', name: 'Asha Rao', siteUrl: 'https://pfa.test' } });
  await ack(); await ack();
  assert.equal(calls.length, 2);
  assert.ok(calls[0].init.headers['Idempotency-Key']);
  assert.equal(calls[0].init.headers['Idempotency-Key'], calls[1].init.headers['Idempotency-Key'], 'so the service sends it once');
  assert.match(calls[0].body.html, /rapid-response\.in/, 'and the Rapid Response band goes with it');
});

test('the service refuses or is down: GoDaddy sends it, with the same Message-ID', async () => {
  answer = async () => ({ ok: false, status: 503, text: async () => 'unavailable' });
  await send();
  assert.equal(calls.length, 1);
  assert.equal(smtp.length, 1, 'GoDaddy took over');
  assert.equal(smtp[0].messageId, calls[0].body.headers['Message-ID'], 'the same email, not a new one');
  answer = async () => ({ ok: false, status: 403, text: async () => 'domain not verified' });
  await send();
  assert.equal(smtp.length, 2, 'a domain not yet verified does not stop the email either');
});

test('the daily allowance is used up: GoDaddy sends, and the service is not asked again until it resets', async () => {
  answer = async () => ({ ok: false, status: 429, text: async () => JSON.stringify({ name: 'daily_quota_exceeded', message: 'You have reached your daily email sending quota.' }) });
  await send();
  await send();
  await send();
  assert.equal(calls.length, 1, 'asked once');
  assert.equal(smtp.length, 3, 'every email still went');
});

test('no answer in time: it may have gone, so it is not sent a second way', async () => {
  answer = async (url, init) => { const e = new Error('aborted'); e.name = 'AbortError'; throw e; };
  await assert.rejects(send(), (e) => e.uncertain === true && /outcome not known/.test(e.message));
  assert.equal(smtp.length, 0, 'never through GoDaddy as well');
});

test('PFA_MAIL_ROUTE=smtp puts GoDaddy first; without a service key nothing changes', async () => {
  process.env.PFA_MAIL_ROUTE = 'smtp';
  await send();
  assert.equal(calls.length, 0);
  assert.equal(smtp.length, 1);
  assert.equal(mailer.sender().via, 'smtp');
  delete process.env.PFA_MAIL_ROUTE;
  delete process.env.PFA_MAIL_API_KEY;
  await send();
  assert.equal(calls.length, 0);
  assert.equal(smtp.length, 2);
});
