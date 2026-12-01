'use strict';

/* A certificate of appreciation from the Letter studio is blind copied to
   the forms inbox (owner, 1 Dec 2026: "let all Your PFA certificate of
   appreciation - PFA-LET-QKD66R43 be bcc to gandhim email id going fwd").
   The real sender with the mail server stood in: who gets it, that the
   donor does not see the copy, and that no other letter is copied. */

const test = require('node:test');
const assert = require('node:assert/strict');

const { memoryFirestore } = require('./_memory-firestore');
const firebase = require('../lib/firebase');
const mailer = require('../lib/caregiver-mail');

const ENV = ['PFA_SMTP_USER', 'PFA_SMTP_PASS', 'PUBLIC_SITE_URL', 'PFA_SUBMISSIONS_INBOX', 'PFA_MAIL_API_KEY'];
let saved; let sent;
test.beforeEach(() => {
  saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
  Object.assign(process.env, { PFA_SMTP_USER: 'info@peopleforanimalsindia.org', PFA_SMTP_PASS: 'x', PUBLIC_SITE_URL: 'https://pfa.test' });
  delete process.env.PFA_SUBMISSIONS_INBOX; delete process.env.PFA_MAIL_API_KEY;
  firebase._setDbForTests(memoryFirestore());
  sent = [];
  mailer._setSmtpTransport(() => ({ async sendMail(m) { sent.push(m); return { messageId: m.messageId }; }, close() {} }));
});
test.afterEach(() => {
  mailer._setSmtpTransport(null);
  firebase._setDbForTests(null);
  ENV.forEach((k) => { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; });
});

const letter = (kind, number) => ({ name: 'Asha Rao', number, kind, subject: 'CERTIFICATE OF APPRECIATION', dateWords: '28 November 2026', pdfName: `PFA-letter-${number}.pdf`, verifyUrl: `https://pfa.test/verify?id=${number}` });

test('a certificate of appreciation is blind copied to the forms inbox; the donor sees only their own address', async () => {
  await mailer.deliver({ to: 'asha@example.com', template: 'pfa_letter', payload: letter('appreciation', 'PFA-LET-QKD66R43') });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].subject, 'Your PFA certificate of appreciation - PFA-LET-QKD66R43');
  assert.equal(sent[0].to, 'asha@example.com');
  assert.equal(sent[0].bcc, 'gandhim@exmpls.sansad.in');
  assert.equal(sent[0].cc, undefined, 'a blind copy, not a copy the donor can see');
  assert.doesNotMatch(String(sent[0].html) + String(sent[0].text), /gandhim/, 'nothing in the email names the inbox');
});

test('the inbox is the server\'s own setting, and is not copied twice when the letter is to it', async () => {
  process.env.PFA_SUBMISSIONS_INBOX = 'office@pfa.test, second@pfa.test';
  await mailer.deliver({ to: 'asha@example.com', template: 'pfa_letter', payload: Object.assign(letter('appreciation', 'PFA-LET-ABCDEF22'), { bcc: 'someone@else.test' }) });
  assert.equal(sent[0].bcc, 'office@pfa.test, second@pfa.test', 'never an address a queued email names');
  await mailer.deliver({ to: 'office@pfa.test', template: 'pfa_letter', payload: letter('appreciation', 'PFA-LET-ABCDEF23') });
  assert.equal(sent[1].bcc, 'second@pfa.test');
});

test('no other letter and no other email is blind copied', async () => {
  await mailer.deliver({ to: 'ravi@example.com', template: 'pfa_letter', payload: letter('support', 'PFA-LET-ABCDEF24') });
  assert.equal(sent[0].bcc, undefined);
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'lib/caregiver-mail.js'), 'utf8');
  assert.equal((src.match(/body\.bcc = /g) || []).length, 1, 'one place sets a blind copy');
  assert.match(src, /bcc: body\.bcc && body\.bcc\.length \? body\.bcc\.join\(', '\) : undefined,/);
});
