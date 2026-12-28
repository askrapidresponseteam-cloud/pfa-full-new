'use strict';

/* info@ moving from GoDaddy to Google Workspace (owner, 28 Dec 2026: "ensure
   the code of the website is right so that emails go perfectly fine ... we
   have a lot of templates going back and forth and admin panel keeping
   record. so plan so that nothing gets messed"). */

const test = require('node:test');
const assert = require('node:assert/strict');
const { memoryFirestore } = require('./_memory-firestore');
const firebase = require('../lib/firebase');
const mailer = require('../lib/caregiver-mail');
const INBOUND = require('../lib/inbound-mail');
const IMAP = require('../lib/imap-open');
const PROVIDER = require('../lib/mail-provider');
const SENT = require('../lib/sent-copy');

const SITE = 'info@peopleforanimalsindia.org';
const PERSON = 'asha@example.com';
const REF = 'PFA-Q-2026-00001';
const CONFIRM_ID = `<${REF}.abcdefabcdef.confirm@peopleforanimalsindia.org>`;
const DAY = 86400000;
const NOW = Date.parse('2026-12-30T10:00:00.000Z');
const KEYS = ['PFA_SMTP_USER', 'PFA_SMTP_PASS', 'PFA_IMAP_PASS', 'PFA_IMAP_USER', 'PFA_GMAIL_APP_PASS', 'PFA_MAIL_PROVIDER', 'PFA_SMTP_HOST', 'PFA_SMTP_PORT', 'PFA_IMAP_HOST', 'PFA_IMAP_PORT', 'PFA_SUBMISSIONS_INBOX', 'PFA_SENT_COPY'];
const saved = {};
let db;

test.beforeEach(async () => {
  for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  Object.assign(process.env, { PFA_SMTP_USER: SITE, PFA_SMTP_PASS: 'godaddy-pass', PFA_IMAP_PASS: 'godaddy-pass', PFA_SUBMISSIONS_INBOX: 'gandhim@exmpls.sansad.in', PFA_SENT_COPY: 'off' });
  db = memoryFirestore();
  firebase._setDbForTests(db);
  const createdAt = '2026-10-08T05:00:00.000Z';
  await db.collection('submissions').doc(REF).set({ reference: REF, kind: 'PFA-Q', status: 'new', createdAt, receivedAtMs: Date.parse(createdAt),
    fields: { name: 'Asha Rao', email: PERSON }, history: [{ status: 'new', at: createdAt }], threadId: 'abcdefabcdef' });
});
test.afterEach(() => {
  mailer._setSmtpTransport(null); INBOUND._setClient(null); INBOUND._setParser(null); SENT._setClient(null); firebase._setDbForTests(null);
  for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

const state = () => db.dump()['counters/inboundMail'] || {};
const replies = () => Object.entries(db.dump()).filter(([k, v]) => k.startsWith(`submissions/${REF}/messages/in-`) && v.type === 'reply').map(([, v]) => v.messageId).sort();
const letter = (uid, id, date) => ({ uid, date: new Date(date), id });

/* a mailbox over IMAP: search honours uid and since, as a server does */
function serve(list, seen, uidValidity) {
  INBOUND._setParser(async (source) => {
    const m = list.find((x) => x.id === String(source));
    return { from: { value: [{ address: PERSON, name: 'Asha Rao' }] }, to: { value: [{ address: SITE }] }, subject: `Re: ${REF}`, messageId: m.id, inReplyTo: CONFIRM_ID, references: [CONFIRM_ID], text: `hello ${m.id}`, date: m.date, attachments: [], headers: new Map() };
  });
  INBOUND._setClient((options) => {
    seen.push(options);
    return {
      mailbox: { uidValidity }, async connect() {}, async logout() {},
      async getMailboxLock() { return { release() {} }; },
      async search(q) {
        const from = q.uid ? Number(String(q.uid).split(':')[0]) : 0;
        return list.filter((m) => m.uid >= from && (!q.since || m.date >= new Date(new Date(q.since).toISOString().slice(0, 10)))).map((m) => m.uid);
      },
      async fetchOne(uid) { const m = list.find((x) => String(x.uid) === String(uid)); return { uid: m.uid, source: Buffer.from(m.id) }; }
    };
  });
}
const check = (at) => INBOUND.check(db, { now: () => at || NOW });
const onGodaddy = (more) => db.collection('counters').doc('inboundMail').set(Object.assign({ host: 'imap.secureserver.net', lastUid: 5000, uidValidity: '1', lastOkAt: new Date(NOW - 10 * 60000).toISOString(), lastRunAt: new Date(NOW - 10 * 60000).toISOString(), lastAddress: '216.69.141.86', lastPasswordFrom: 'PFA_IMAP_PASS' }, more));

test('without the Google password nothing changes: GoDaddy for sending and reading', () => {
  assert.equal(PROVIDER.current().id, 'godaddy');
  assert.deepEqual(IMAP.hosts(), ['imap.secureserver.net']);
  assert.equal(PROVIDER.smtpHost(), 'smtpout.secureserver.net');
  assert.equal(PROVIDER.smtpPassword(), 'godaddy-pass');
});

test('with it, sending and reading move together, and neither password is offered to the other provider', async () => {
  process.env.PFA_GMAIL_APP_PASS = 'abcd efgh ijkl mnop\n';
  process.env.PFA_SMTP_HOST = 'smtpout.secureserver.net';   // a leftover setting does not split the two
  process.env.PFA_IMAP_HOST = 'imap.secureserver.net';
  const sent = [];
  mailer._setSmtpTransport((o) => { sent.push(o); return { async sendMail(m) { return { messageId: m.messageId }; }, close() {} }; });
  const seen = [];
  serve([], seen, '1');
  await check();
  await mailer.sendSmtpDirect?.({ from: SITE, to: [PERSON], subject: 's', text: 't' });
  assert.equal(seen[0].host, 'imap.gmail.com');
  assert.equal(seen[0].auth.pass, 'abcdefghijklmnop');
  assert.deepEqual(IMAP.passwords().map((p) => p.pass), ['abcdefghijklmnop']);
  assert.equal(PROVIDER.smtpHost(), 'smtp.gmail.com');
  assert.equal(PROVIDER.smtpPassword(), 'abcdefghijklmnop');
  assert.equal(mailer.sender().address, SITE);
  process.env.PFA_MAIL_PROVIDER = 'godaddy';
  assert.equal(PROVIDER.smtpPassword(), 'godaddy-pass', 'and it can be turned back');
});

test('a real email leaves through Google with its own login', async () => {
  process.env.PFA_GMAIL_APP_PASS = 'abcdefghijklmnop';
  const used = [];
  mailer._setSmtpTransport((o) => ({ async sendMail(m) { used.push([o, m]); return { messageId: m.messageId }; }, close() {} }));
  await mailer.deliver({ to: 'karthik.dhanya11@gmail.com', template: 'replies_working', payload: { at: new Date().toISOString() } });
  assert.equal(used.length, 1);
  assert.equal(used[0][0].host, 'smtp.gmail.com');
  assert.deepEqual(used[0][0].auth, { user: SITE, pass: 'abcdefghijklmnop' });
  assert.match(String(used[0][1].from), /info@peopleforanimalsindia\.org/);
});

test('after the move a new reply is read, though its number is far below GoDaddy\'s and uidValidity is the same', async () => {
  await onGodaddy();
  process.env.PFA_GMAIL_APP_PASS = 'x';
  serve([letter(3, '<new@x>', NOW - 60000)], [], '1');
  const out = await check();
  assert.equal(out.filed, 1);
  assert.deepEqual(replies(), ['<new@x>']);
  assert.equal(state().host, 'imap.gmail.com');
  assert.equal(state().lastUid, 3);
});

test('years of imported mail are never filed or sent on again, in the first run or later ones', async () => {
  await onGodaddy();
  process.env.PFA_GMAIL_APP_PASS = 'x';
  const list = [letter(1, '<old1@x>', NOW - 60 * DAY), letter(2, '<new@x>', NOW - 60000)];
  serve(list, [], '9');
  await check();
  assert.deepEqual(replies(), ['<new@x>']);
  /* the import goes on: 200 old letters, then a new reply behind them */
  for (let i = 0; i < 200; i += 1) list.push(letter(10 + i, `<import${i}@x>`, NOW - (30 + i) * DAY));
  list.push(letter(999, '<newer@x>', NOW + 60000));
  const out = await check(NOW + 2 * 60000);
  assert.equal(out.fetched, 1, 'the new reply does not queue behind the import');
  assert.deepEqual(replies(), ['<new@x>', '<newer@x>']);
});

test('an old letter the server dates as new (an import that lost its date) is still not filed', async () => {
  await onGodaddy();
  process.env.PFA_GMAIL_APP_PASS = 'x';
  serve([letter(1, '<old@x>', NOW - 60 * DAY)], [], '9');
  const out = await INBOUND.check(db, { now: () => NOW, read: async () => ({ messages: [{ uid: 1, from: PERSON, to: [SITE], cc: [], subject: REF, messageId: '<old@x>', inReplyTo: [CONFIRM_ID], references: [CONFIRM_ID], text: 'a', newText: 'a', date: new Date(NOW - 60 * DAY), attachments: [] }], uids: [1], lastUid: 1, uidValidity: '9', host: 'imap.gmail.com' }) });
  assert.equal(out.filed, 0);
  assert.equal(out.old, 1);
  assert.equal(state().lastUid, 1);
});

test('a reply filed from GoDaddy minutes before the move, and imported, is filed once', async () => {
  const list = [letter(5001, '<both@x>', NOW - 5 * 60000)];
  await onGodaddy();
  serve(list, [], '1');
  await check(NOW - 4 * 60000);
  assert.deepEqual(replies(), ['<both@x>']);
  process.env.PFA_GMAIL_APP_PASS = 'x';
  serve([letter(1, '<both@x>', NOW - 5 * 60000)], [], '1');
  const out = await check();
  assert.equal(out.duplicates, 1);
  assert.equal(out.filed, 0);
});

test('GoDaddy silent for days before the move: what arrived meanwhile is read from the import', async () => {
  await onGodaddy({ lastOkAt: new Date(NOW - 20 * DAY).toISOString(), failStreak: 40, lastUnreachable: true, lastError: 'silent', lastRunAt: new Date(NOW - 60000).toISOString() });
  process.env.PFA_GMAIL_APP_PASS = 'x';
  const seen = [];
  serve([letter(1, '<missed@x>', NOW - 18 * DAY)], seen, '9');
  const out = await check();
  assert.ok(!out.waiting, 'Google does not wait out GoDaddy\'s silence');
  assert.equal(seen[0].host, 'imap.gmail.com', 'never GoDaddy\'s address');
  assert.deepEqual(replies(), ['<missed@x>']);
});

test('Google refusing the login is backed off like GoDaddy, and says what to do', async () => {
  await onGodaddy();
  process.env.PFA_GMAIL_APP_PASS = 'wrong';
  let asked = 0;
  INBOUND._setClient(() => ({ async connect() { asked += 1; throw Object.assign(new Error('Command failed'), { authenticationFailed: true }); }, async logout() {} }));
  let out;
  for (let i = 0; i < 12; i += 1) out = await check(NOW + i * 2 * 60000);
  assert.equal(asked, 5);
  assert.ok(out.waiting);
  assert.match(state().lastError, /Google did not accept the login.*app password/);
  assert.equal(state().host, 'imap.secureserver.net', 'the old position is kept until Google opens');
  assert.equal(state().lastUid, 5000);
});

test('going back to GoDaddy starts over there safely too', async () => {
  await onGodaddy({ host: 'imap.gmail.com', lastUid: 9000 });
  serve([letter(5100, '<back@x>', NOW - 60000), letter(5, '<ancient@x>', NOW - 90 * DAY)], [], '1');
  await check();
  assert.deepEqual(replies(), ['<back@x>']);
});

test('Google\'s daily limit makes an email wait, never parks it as a bad address', async () => {
  process.env.PFA_GMAIL_APP_PASS = 'x';
  mailer._setSmtpTransport(() => ({ async sendMail() { throw Object.assign(new Error('Message failed: 550-5.4.5 Daily user sending limit exceeded.'), { responseCode: 550, code: 'EENVELOPE', command: 'RCPT TO' }); }, close() {} }));
  await assert.rejects(mailer.deliver({ to: 'karthik.dhanya11@gmail.com', template: 'replies_working', payload: { at: new Date().toISOString() } }), (e) => e.kind === 'config');
});

test('a copy Google already put in Sent is not added twice; one it does not have is added', async () => {
  process.env.PFA_GMAIL_APP_PASS = 'x';
  const added = [];
  SENT._setClient(() => ({ async connect() {}, async logout() {}, async list() { return [{ path: 'INBOX' }, { path: '[Gmail]/Sent Mail', specialUse: '\\Sent' }]; },
    async getMailboxLock() { return { release() {} }; }, async search(q) { return q.header['message-id'] === '<a@x>' ? [7] : []; }, async append(path, raw) { added.push([path, String(raw)]); } }));
  await SENT.saveCopies([{ id: 'a', messageId: '<a@x>', raw: Buffer.from('a') }, { id: 'b', messageId: '<b@x>', raw: Buffer.from('b') }]);
  assert.deepEqual(added, [['[Gmail]/Sent Mail', 'b']]);
});
