'use strict';

/* The simple email to gandhim (owner, 22 Dec 2026): "when the email goes to
   gandhim- can it go in plain without that unnecessary template. just the
   content and attachments?", then, of the sample, "this is better. hope
   ma'am can copy the email address", and "ensure this is applied for every
   form. and this format applies to only the emails that go to gandhim. and
   never miss an attachment".

     - every form's copy to the forms inbox is the simple email: no logo,
       headline, button or footer; bold labels; every field the person gave;
       their email and mobile each selectable whole with one press;
     - only there: the payments inboxes' receipt keeps the letter;
     - every file attached, once, never shown again in the body;
     - a write-back whose files are more than one email carries goes on in
       further emails in the same conversation, so none is left behind. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const mailer = require('../lib/caregiver-mail');
const FWD = require('../lib/submission-forward');
const FIELDS = require('../lib/submission-fields');
const firebase = require('../lib/firebase');
const { memoryFirestore } = require('./_memory-firestore');

const ROOT = path.join(__dirname, '..');
const GANDHIM = 'gandhim@exmpls.sansad.in';
const PAY = 'pfadcmho@gmail.com';
const PERSON = { name: 'Asha Rao', email: 'asha.rao@example.com', mobile: '9845000001', address: '12 Temple Road', city: 'Udupi', district: 'Udupi', state: 'Karnataka', pincode: '576102' };
const ENV = ['PFA_SMTP_USER', 'PFA_SMTP_PASS', 'PFA_SMTP_HOST', 'PFA_MAIL_API_KEY', 'PFA_SUBMISSIONS_INBOX', 'PFA_PAYMENTS_INBOX', 'PUBLIC_SITE_URL', 'PFA_IMAP_USER', 'PFA_CAPTURE_REPLIES', 'PFA_SENT_COPY'];
const saved = {};
let smtp;

test.beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  Object.assign(process.env, { PFA_SMTP_USER: 'info@peopleforanimalsindia.org', PFA_SMTP_PASS: 'test-password', PUBLIC_SITE_URL: 'https://pfa.test', PFA_SENT_COPY: 'off', PFA_SUBMISSIONS_INBOX: GANDHIM, PFA_PAYMENTS_INBOX: PAY });
  firebase._setDbForTests(memoryFirestore());
  smtp = [];
  mailer._setSmtpTransport(() => ({ async sendMail(message) { smtp.push(message); return { messageId: message.messageId }; }, close() {} }));
  mailer._setAttachmentLoader(async (reference, count, ids) => (Array.isArray(ids) && ids.length ? ids : Array.from({ length: Number(count) || 0 }, (_, i) => String(i + 1)))
    .map((id, i) => ({ n: i + 1, label: 'photo', contentType: 'image/jpeg', bytes: Buffer.alloc(2000, i + 1) })));
});
test.afterEach(() => {
  mailer._setSmtpTransport(null);
  mailer._setAttachmentLoader(null);
  firebase._setDbForTests(null);
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

/* a value for every field a kind can carry */
const valueFor = (key, i) => `${key}-answer-${i}`;
function recordOf(kind, more) {
  const spec = FIELDS.KINDS[kind] || {};
  const own = {};
  [...new Set(Object.keys(spec.required || {}).concat(Object.keys(spec.options || {})))].forEach((key, i) => { if (!(key in PERSON) && !/^(pin|confidential|consent|agree)/i.test(key)) own[key] = valueFor(key, i); });
  return Object.assign({ reference: `${kind}-2026-00042`, kind, kindLabel: FWD.labelFor ? kind : kind, threadId: 'abcdefabcdef', createdAt: '2026-12-22T10:00:00.000Z', attachments: 2, fields: Object.assign({ what: 'A dog tied without water.', message: 'Please help.' }, own, PERSON) }, more);
}

const send = (to, record, template) => mailer.deliver({ to, template: template || 'submission_forward', payload: FWD.payloadFor(record, 'https://pfa.test') });

test('every form: the copy to gandhim is the simple email, with every field and every file, once', async () => {
  const kinds = Object.keys(FIELDS.KINDS);
  assert.ok(kinds.length >= 15, 'every kind of form');
  let fieldsSeen = 0;
  for (const kind of kinds) {
    smtp.length = 0;
    const record = recordOf(kind);
    await send(GANDHIM, record);
    const m = smtp[0];
    assert.ok(m, `${kind}: sent`);
    const html = m.html;
    assert.doesNotMatch(html, /logo-mark|PEOPLE FOR ANIMALS|<img /, `${kind}: no logo, no picture in the body`);
    assert.doesNotMatch(html, /admin\.html|Open this case/, `${kind}: no panel button`);
    assert.match(html, /font-family:Arial,Helvetica,sans-serif/);
    assert.match(html, /<b>[^<]+<\/b>&nbsp; [A-Z-]+-2026-00042/, `${kind}: the form and its reference on top`);
    assert.match(html, /Who sent it/);
    /* every value the person gave is there, in the body and the plain text */
    for (const [key, value] of Object.entries(record.fields)) {
      if (/^(address|city|district|state|pincode)$/.test(key)) continue;
      const v = String(value);
      assert.ok(html.includes(v), `${kind}: ${key} in the email`);
      assert.ok(m.text.includes(v), `${kind}: ${key} in the plain text`);
      if (/-answer-/.test(v)) fieldsSeen += 1;
    }
    assert.match(html, /12 Temple Road, Udupi/, `${kind}: the address`);
    /* the email and the mobile, one press selects each whole */
    assert.match(html, /user-select:all;word-break:break-all">asha\.rao@example\.com<\/span>/, `${kind}: the email is easy to copy`);
    assert.match(html, /user-select:all;word-break:break-all">9845000001<\/span>/);
    /* every file attached, once */
    const files = m.attachments || [];
    assert.equal(files.length, 2, `${kind}: both files attached`);
    assert.ok(files.every((f) => !f.cid), `${kind}: as normal attachments, not shown in the body`);
    assert.match(m.text, /^2 files attached$/m);
  }
  assert.ok(fieldsSeen > 40, `the forms' own fields were all checked (${fieldsSeen})`);
});

test('KEEP CONFIDENTIAL in red beside the name and the number, when the person ticked it', async () => {
  await send(GANDHIM, recordOf('PFA-CR', { fields: Object.assign({ what: 'Dog tied', confidential: 'Yes' }, PERSON) }));
  const html = smtp[0].html;
  assert.equal((html.match(/color:#b42318;white-space:nowrap">KEEP CONFIDENTIAL<\/b>/g) || []).length, 2);
  smtp.length = 0;
  await send(GANDHIM, recordOf('PFA-CR'));
  assert.doesNotMatch(smtp[0].html, /KEEP CONFIDENTIAL/);
});

test('only gandhim: any other inbox keeps the letter', async () => {
  const record = recordOf('PFA-Q');
  await send('someone@example.org', record);
  assert.match(smtp[0].html, /PEOPLE FOR ANIMALS/, 'the letter, with its logo');
  /* and the payments inboxes' receipt of a paid application */
  smtp.length = 0;
  const paid = recordOf('PFA-CG', { kindLabel: 'Colony caregiver application', payment: { orderId: 'O1', amount: '50.00', currency: 'INR' } });
  await mailer.deliver({ to: PAY, template: 'submission_forward', payload: Object.assign(FWD.payloadFor(paid, 'https://pfa.test'), { copy: 'payment' }) });
  assert.doesNotMatch(smtp[0].html, /Who sent it/);
});

test('a write-back to gandhim is simple too: their words, their files, then the first report', async () => {
  const record = recordOf('PFA-CR', { fields: Object.assign({ what: 'A dog tied without water.', confidential: 'Yes' }, PERSON) });
  const app = FWD.payloadFor(record, 'https://pfa.test', { noMoney: true });
  await mailer.deliver({ to: GANDHIM, template: 'submission_followup', payload: {
    reference: record.reference, threadId: record.threadId, kindLabel: 'Cruelty report', name: 'Asha Rao', email: PERSON.email,
    text: 'She is still tied. Photo attached.', receivedAt: '2026-12-23T04:00:00.000Z', n: 2, inboundId: 'in1',
    attachments: 1, attachmentIds: ['in1-1'],
    application: { name: app.name, email: app.email, mobile: app.mobile, place: app.place, message: app.message, rows: app.rows, appliedAt: record.createdAt, confidential: true }
  } });
  const m = smtp[0];
  assert.match(m.html, /<b>Asha Rao wrote back<\/b>/);
  assert.match(m.html, /She is still tied\. Photo attached\./);
  assert.match(m.html, />1 file attached</);
  assert.match(m.html, /Their first report/);
  assert.match(m.html, /A dog tied without water\./);
  assert.equal((m.html.match(/KEEP CONFIDENTIAL/g) || []).length, 2);
  assert.doesNotMatch(m.html, /<img |PEOPLE FOR ANIMALS/);
  assert.equal(m.attachments.length, 1);
  assert.ok(!m.attachments[0].cid);
});

test('never a file left behind: a write-back with more than one email carries goes on in parts', () => {
  const { partsOf } = require('../lib/inbound-mail');
  const src = fs.readFileSync(path.join(ROOT, 'lib/inbound-mail.js'), 'utf8');
  assert.match(src, /const PART_BYTES = 14 \* 1024 \* 1024;/);
  assert.match(src, /const parts = partsOf\(stored\);/);
  assert.match(src, /dedupeKey: `submission_followup:\$\{reference\}:\$\{id\}\$\{part > 1 \? `:p\$\{part\}` : ''\}:\$\{to\}`/);
  if (partsOf) {
    const MB = 1024 * 1024;
    assert.deepEqual(partsOf([]).map((p) => p.length), [1].map(() => 0), 'no files: one email');
    assert.deepEqual(partsOf([{ size: 9 * MB }, { size: 9 * MB }, { size: 3 * MB }]).map((p) => p.length), [1, 2]);
    assert.deepEqual(partsOf([{ size: 2 * MB }, { size: 2 * MB }]).map((p) => p.length), [2]);
  }
});

test('a later part says what it is, and carries its own files', async () => {
  await mailer.deliver({ to: GANDHIM, template: 'submission_followup', payload: {
    reference: 'PFA-CR-2026-00042', threadId: 'abcdefabcdef', kindLabel: 'Cruelty report', name: 'Asha Rao', email: PERSON.email,
    text: 'Photos.', receivedAt: '2026-12-23T04:00:00.000Z', n: 2, inboundId: 'in1', part: 2, of: 2,
    attachments: 2, attachmentIds: ['in1-3', 'in1-4']
  } });
  const m = smtp[0];
  assert.match(m.html, /<b>More files from Asha Rao<\/b>/);
  assert.match(m.html, /Part 2 of 2/);
  assert.match(m.html, />2 files attached</);
  assert.equal(m.attachments.length, 2);
  assert.match(m.messageId, /\.relay\.2\.p2@/, 'its own message, in the same conversation');
});

test('a file Storage did not give at first is asked for three more times before the email goes without it', () => {
  const src = fs.readFileSync(path.join(ROOT, 'lib/caregiver-mail.js'), 'utf8');
  assert.match(src, /let READ_WAITS = \[400, 1500, 4000\];/);
  assert.match(src, /for \(const wait of READ_WAITS\)/);
  assert.match(src, /if \(p\.simple\) return out;/, 'the simple email carries each file once');
});

test('case updates copied to gandhim are simple too', async () => {
  await mailer.deliver({ to: GANDHIM, template: 'case_progress', payload: {
    reference: 'PFA-CR-2026-00042', threadId: 'abcdefabcdef', kindLabel: 'Cruelty report', name: 'Asha Rao', email: PERSON.email,
    type: 'reply', by: 'Karthik', byEmail: 'karthik@pfa.test', text: 'We have called the local unit.', statusLabel: 'In progress', at: '2026-12-23T05:00:00.000Z', eventId: 'e1'
  } });
  const m = smtp[0];
  assert.match(m.html, /<b>Karthik replied to Asha Rao\.<\/b>/);
  assert.match(m.html, /We have called the local unit\./);
  assert.doesNotMatch(m.html, /<img |PEOPLE FOR ANIMALS|Open the case/);
});
