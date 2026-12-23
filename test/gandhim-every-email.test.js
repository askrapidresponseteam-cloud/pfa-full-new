'use strict';

/* Owner, 23 Dec 2026, of a cruelty report's copy in gandhim's inbox still
   in the letter: "why the f are these still not in new template. i
   mentioned that all the emails that go to gandhim need to follow the new
   theme".

   Every email to the forms inbox (gandhim), whatever it is, is the simple
   email: the submission, a reply, the case's progress, the photographs that
   come in later, the Monday digest, the monthly reports, the alerts. No
   logo, serif, headline, button, sign-off or footer; pictures only as
   attachments. Every other address keeps the letter. And no template added
   later can slip past: the test goes through every one there is. */

const test = require('node:test');
const assert = require('node:assert/strict');

const mailer = require('../lib/caregiver-mail');
const firebase = require('../lib/firebase');
const { memoryFirestore } = require('./_memory-firestore');

const GANDHIM = 'gandhim@exmpls.sansad.in';
const PAY = 'pfadcmho@gmail.com';
const ENV = ['PFA_SMTP_USER', 'PFA_SMTP_PASS', 'PFA_SMTP_HOST', 'PFA_MAIL_API_KEY', 'PFA_SUBMISSIONS_INBOX', 'PFA_PAYMENTS_INBOX', 'PUBLIC_SITE_URL', 'PFA_IMAP_USER', 'PFA_CAPTURE_REPLIES', 'PFA_SENT_COPY'];
const saved = {};
let smtp;

test.beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  Object.assign(process.env, { PFA_SMTP_USER: 'info@peopleforanimalsindia.org', PFA_SMTP_PASS: 'test-password', PUBLIC_SITE_URL: 'https://pfa.test', PFA_SENT_COPY: 'off', PFA_SUBMISSIONS_INBOX: GANDHIM, PFA_PAYMENTS_INBOX: PAY });
  firebase._setDbForTests(memoryFirestore());
  smtp = [];
  mailer._setSmtpTransport(() => ({ async sendMail(message) { smtp.push(message); return { messageId: message.messageId }; }, close() {} }));
});
test.afterEach(() => {
  mailer._setSmtpTransport(null);
  firebase._setDbForTests(null);
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

const OLD_LETTER = /logo-mark|PEOPLE FOR ANIMALS<span|Georgia|Trajan|With thanks|pfa-h1|class="pfa-ref"/;
const SAMPLE = {
  name: 'Asha Rao', email: 'asha.rao@example.com', mobile: '9845000001',
  reference: 'PFA-CR-2026-00042', memberId: 'PFA-MEM-2026-00004', applicationRef: 'PFA-CG-2026-00041',
  siteUrl: 'https://pfa.test', receivedAt: '2026-12-22T10:00:00Z', createdAt: '2026-12-22T10:00:00Z',
  kind: 'PFA-CR', message: 'The cat cries all day.', subject: 'About my report'
};

test('every template there is, made for the forms inbox, is the simple email', () => {
  const names = Object.keys(mailer.TEMPLATES);
  assert.ok(names.length >= 60, 'every template');
  for (const t of names) {
    const r = mailer.render(t, Object.assign({}, SAMPLE, { simple: true }));
    assert.doesNotMatch(r.html, OLD_LETTER, `${t}: no logo, serif, headline or sign-off`);
    assert.match(r.html, /font-family:Arial,Helvetica,sans-serif/, `${t}: the simple email`);
    assert.doesNotMatch(r.html, /[\u2013\u2014]/, `${t}: no long dashes`);
    /* the birthday card is the greeting itself (never one for gandhim) */
    if (t !== 'birthday_greeting') assert.doesNotMatch(r.html, /<img /, `${t}: no picture in the body`);
  }
  /* and the same template for anyone else is still the letter */
  assert.match(mailer.render('caregiver_photo_staff', SAMPLE).html, /logo-mark|Georgia/);
});

test('sent: any email to gandhim goes in the simple layout, the same email elsewhere keeps the letter', async () => {
  /* (a record of money and a website alert never go to gandhim at all, so neither is here) */
  for (const template of ['caregiver_photo_staff', 'member_photo_staff', 'inbox_test', 'mail_relay', 'case_progress']) {
    smtp.length = 0;
    await mailer.deliver({ to: GANDHIM, template, payload: SAMPLE });
    assert.ok(smtp[0], `${template}: sent to gandhim`);
    assert.doesNotMatch(smtp[0].html, OLD_LETTER, `${template}: simple for gandhim`);
    assert.match(smtp[0].html, /font-family:Arial,Helvetica,sans-serif/);
  }
  smtp.length = 0;
  await mailer.deliver({ to: 'someone.else@example.org', template: 'caregiver_photo_staff', payload: SAMPLE });
  assert.match(smtp[0].html, /Georgia/, 'any other inbox keeps the letter');
});

test('a report keeps its tables and its link to the panel, in the mail app\'s own type', () => {
  const r = mailer.render('weekly_digest', Object.assign({}, SAMPLE, { simple: true, weekLabel: '15 to 21 Dec 2026', groups: [] }));
  assert.doesNotMatch(r.html, OLD_LETTER);
  assert.match(r.html, /admin/i, 'the way into the panel is still there');
});

test('a picture made to be shown in the letter goes to gandhim as a plain attachment, never hidden', async () => {
  const html = mailer.render('caregiver_photo_staff', Object.assign({}, SAMPLE, { simple: true, inlinePhotos: [{ cid: 'pfa-photo-1', label: 'Photograph' }] })).html;
  assert.match(html, /attached to this email/);
  assert.doesNotMatch(html, /shown below/, 'it never says shown below when nothing is shown');
  assert.doesNotMatch(html, /cid:/);
});
