'use strict';

/* One layout for everything that reaches the forms inbox, and no form that
   can be sent without a name, an email, a mobile and an address.
   Owner, 5 Dec 2026: "some dont have email ids some no phone number some no
   message etc. it has become a real headache. can you design 1 template that
   has everything in 1", then "there is no option for people to not give
   phone number and email". */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const F = require('../lib/submission-forward');
const FIELDS = require('../lib/submission-fields');
const mail = require('../lib/caregiver-mail');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const PERSON = { name: 'Asha Rao', email: 'asha@example.com', mobile: '9845000001', address: '12 Temple Road', city: 'Udupi', district: 'Udupi', state: 'Karnataka', pincode: '576102' };
const render = (kind, own, more) => mail.render('submission_forward', F.payloadFor(Object.assign({ reference: `${kind}-2026-00001`, kind, kindLabel: 'A form', createdAt: '2026-12-05T07:32:00.000Z', fields: Object.assign({}, own, PERSON) }, more), 'https://pfa.test'));
const order = (text, parts) => parts.map((p) => text.indexOf(p));

test('every form requires a name, an email and a mobile on the server, and the address with them', () => {
  for (const [kind, spec] of Object.entries(FIELDS.KINDS)) {
    for (const field of ['name', 'email', 'mobile']) assert.ok(spec.required && spec.required[field], `${kind} can be sent without ${field}`);
    assert.notEqual(spec.address, false, `${kind} can be sent without an address`);
    const errors = FIELDS.validate(kind, { name: 'Asha Rao', email: 'asha@example.com' }).errors.map((e) => e.field);
    for (const field of ['mobile', 'address', 'pincode', 'city', 'state', 'district']) assert.ok(errors.includes(field), `${kind}: ${field} is not asked for`);
  }
});

test('the six forms where a mobile was optional now ask for it on the page, with no way round', () => {
  assert.match(read('ask.html'), /<label for="mobile">Mobile<\/label>\s*<input id="mobile" name="mobile" required/);
  assert.match(read('wall.html'), /<label for="wallMobile">Mobile<\/label>\s*<input id="wallMobile" name="mobile" type="tel" required/);
  assert.match(read('cinekind.html'), /<label for="ckMobile">Mobile<\/label>\s*<input id="ckMobile" name="mobile" type="tel" required/);
  assert.match(read('privacy.html'), /<label for="mobile">Mobile<\/label><input id="mobile" name="mobile" required data-mobile/);
  const legacy = read('legacy.html');
  assert.match(legacy, /<div class="field" id="mobileField"><label for="mobile">Mobile<\/label><input id="mobile" name="mobile" required data-mobile/);
  assert.doesNotMatch(legacy, /mobileField'\)\.hidden/, 'not shown only when Phone is picked');
  const intern = read('internship.html');
  assert.match(intern, /<label for="pfMobile">Mobile<\/label><input id="pfMobile" name="mobile" required data-mobile/);
  assert.match(intern, /mobile: M\.digits\(\$\('#pfMobile'\)\.value\),/);
  for (const page of ['ask.html', 'wall.html', 'cinekind.html', 'privacy.html', 'legacy.html']) assert.doesNotMatch(read(page), /Mobile <(small|span class="opt")>\(optional\)/, page);
  /* and the chat assistant asks for it on the same six */
  const flows = read('assets/assistant-flows.js');
  assert.doesNotMatch(flows, /fields: \[[^\]]*'mobileOpt'/);
  for (const kind of ['PFA-Q', 'PFA-CK', 'PFA-LEG', 'PFA-PRV', 'PFA-S', 'PFA-VP']) assert.match(flows, new RegExp(`kind: '${kind}'[^\\n]*\\n?[^\\n]*fields: \\[[^\\]]*'mobile'`), kind);
});

test('the email: the same four blocks in the same order, whatever the form', () => {
  const forms = [
    ['PFA-CR', { what: 'A dog tied without water.', animal: 'Dog', urgency: 'Ongoing' }],
    ['PFA-Q', { question: 'Who do I call for an injured cow?', topic: 'Animal law' }],
    ['PFA-V', { title: 'Rescue', notes: 'I can drive.' }],
    ['PFA-CSR', { company: 'Example Foods', focus: 'Sterilisation', message: 'We would fund an ambulance.' }],
    ['PFA-CK', { nominee: 'A short film', category: 'Short film', why: 'It changed minds.' }]
  ];
  for (const [kind, own] of forms) {
    const m = render(kind, own);
    const at = order(m.text, ['Reference:', '1. WHO', 'Name: Asha Rao', 'Email: asha@example.com', 'Mobile: 9845000001', '12 Temple Road, Udupi, Karnataka 576102', 'Map:', '2. THEIR MESSAGE', '3. DETAILS FROM THE FORM', '4. ATTACHMENTS', 'Photographs and documents: None']);
    assert.ok(at.every((n) => n >= 0), `${kind}: a block is missing: ${at}`);
    assert.deepEqual(at, at.slice().sort((a, b) => a - b), `${kind}: the blocks are out of order`);
    assert.match(m.html, />1\. Who<\/td>[\s\S]*>2\. Their message<\/td>[\s\S]*>3\. Details from the form<\/td>[\s\S]*>4\. Attachments<\/td>/);
    assert.match(m.html, /logo-mark\.png/, 'in the letter every PFA email is set in');
    assert.doesNotMatch(m.text + m.html, /[–—]/);
  }
});

test('their own words sit in block 2 under the form\'s own question, and are not repeated among the details', () => {
  const m = render('PFA-CR', { what: 'A dog tied without water.', animal: 'Dog' });
  const two = m.text.slice(m.text.indexOf('2. THEIR MESSAGE'), m.text.indexOf('3. DETAILS'));
  assert.match(two, /A dog tied without water\./);
  assert.doesNotMatch(m.text.slice(m.text.indexOf('3. DETAILS')), /A dog tied without water\./);
  assert.equal(F.messageOf({ notes: 'second', question: 'first' }).key, 'question', 'the form\'s main question before its notes');
  assert.equal(F.messageOf({ animal: 'Dog' }), null);
});

test('a detail that is missing is said to be missing, never left out', () => {
  const old = mail.render('submission_forward', F.payloadFor({ reference: 'PFA-Q-2026-00009', kind: 'PFA-Q', kindLabel: 'Help desk query', fields: { name: 'Suresh Kumar', email: 'suresh@example.com', topic: 'Adoption' } }, 'https://pfa.test'));
  assert.match(old.text, /^Mobile: Not given$/m);
  assert.match(old.text, /^Address: Not given$/m);
  assert.match(old.text, /^Message: No message written$/m);
  assert.match(old.text, /^Photographs and documents: None$/m);
  const bare = render('PFA-S', {});
  assert.match(bare.text, /^Details: Nothing more was asked on this form$/m);
});

test('the receipt for the payments inboxes is who paid and the payment, with nothing of the application', () => {
  const record = { reference: 'PFA-CG-2026-00011', kind: 'PFA-CG', kindLabel: 'Colony caregiver application', attachments: 1,
    fields: Object.assign({ title: 'Application', notes: 'About 12 animals.' }, PERSON),
    payment: { orderId: 'PFA-CG-ORDER-77', amount: '500.00', currency: 'INR', trackingId: '31233', bankReference: 'BNK900' } };
  const receipt = mail.render('submission_forward', F.copyPayload(record, 'https://pfa.test', 'payment'));
  assert.match(receipt.text, /1\. WHO[\s\S]*Name: Asha Rao[\s\S]*2\. THE PAYMENT/);
  assert.doesNotMatch(receipt.text, /THEIR MESSAGE|ATTACHMENTS|About 12 animals|12 Temple Road|Address:/);
  const application = mail.render('submission_forward', F.copyPayload(record, 'https://pfa.test', 'application'));
  assert.match(application.text, /2\. THEIR MESSAGE\nAbout the colony: About 12 animals\./);
  assert.doesNotMatch(application.text + application.html, /PFA-CG-ORDER-77|31233|BNK900|500\.00/, 'and the application carries nothing about money');
});
