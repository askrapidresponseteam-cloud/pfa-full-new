'use strict';

/* Fake contact details, the stern warning and "keep my details confidential"
   (owner, 7 Dec 2026):

     "warn them to not submit fake number and email ID. pop up that cannot be
      closed ... PFA is not magician to go to people and do stuffs"
     "abc@gmail.com etc.. and 9000000000 are 100% fake"
     "a domain that does not exist or cannot receive mail ... made-up domains
      ... placeholder names on any provider ... only that costs pfa nothing"
     "let the form have keep info confidential checkbox. if that is marked-
      let gandhim and pfa users see that in bold next to name and number"
     "let this pop up show for all the applicable forms- for 8 seconds
      mandatorily"

   The rest of the suite switches the fake checks off (test/_isolate-env.js),
   because its fixtures use example.com and 9876543210; they are on here. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const RULES = require('../assets/field-rules.js');
const DOMAIN = require('../lib/email-domain');

function withChecks(fn) {
  return async () => {
    const was = [process.env.PFA_FAKE_CONTACT_CHECK, process.env.PFA_EMAIL_DOMAIN_CHECK];
    process.env.PFA_FAKE_CONTACT_CHECK = 'on';
    process.env.PFA_EMAIL_DOMAIN_CHECK = 'on';
    try { await fn(); } finally {
      process.env.PFA_FAKE_CONTACT_CHECK = was[0];
      process.env.PFA_EMAIL_DOMAIN_CHECK = was[1];
      DOMAIN._setResolver(null);
    }
  };
}

/* a stand-in for the internet's directory */
function directory(map) {
  const fail = (code) => Promise.reject(Object.assign(new Error(code), { code }));
  const ask = (kind) => (d) => {
    const entry = map[d];
    if (!entry) return fail('ENOTFOUND');
    if (entry.error) return fail(entry.error);
    return entry[kind] ? Promise.resolve(entry[kind]) : fail('ENODATA');
  };
  return { mx: ask('mx'), a: ask('a'), aaaa: ask('aaaa') };
}

test('mobile numbers no one can have are refused; any that might be real are kept', withChecks(() => {
  for (const fake of ['9000000000', '9999999999', '6666666666', '8111111111', '9876543210', '6789012345', '7890123456', '+91 90000 00000']) {
    assert.equal(RULES.checkField('mobile', fake, { required: true }), RULES.FAKE_MOBILE_MESSAGE, fake);
  }
  for (const real of ['9845012345', '8105250299', '9000012345', '7899001122', '9898989898']) {
    assert.equal(RULES.checkField('mobile', real, { required: true }), null, real);
  }
  assert.equal(RULES.checkField('contact', '9000000000', {}), RULES.FAKE_MOBILE_MESSAGE);
}));

test('emails no one can have are refused: placeholders, made-up domains, Gmail names Gmail never issues, misspelt providers', withChecks(() => {
  const fakes = ['abc@gmail.com', 'ABC@Gmail.com', 'a.b.c@gmail.com', 'test@yahoo.com', 'xyz@outlook.com', 'asdf@rediffmail.com', 'qwerty@gmail.com',
    'none@hotmail.com', 'na@gmail.com', 'noemail@gmail.com', 'aaaaaa@gmail.com', 'name@example.com', 'ravi@example.in', 'ravi@site.test',
    'ravi@fake.com', 'abcd1@gmail.com', 'ravi_kumar@gmail.com', 'test+1@gmail.com'];
  for (const fake of fakes) assert.ok(RULES.checkField('email', fake, { required: true }), fake);
  assert.match(RULES.checkField('email', 'asha.rao@gmial.com', {}), /did you mean asha\.rao@gmail\.com\?/);
  assert.match(RULES.checkField('email', 'asha.rao@gmail.con', {}), /did you mean asha\.rao@gmail\.com\?/);
  for (const real of ['asha.rao@gmail.com', 'karthik.dhanya@gmail.com', 'info@peopleforanimalsindia.org', 'ravi@yahoo.co.in', 'r@company.in', 'gandhim@exmpls.sansad.in']) {
    assert.equal(RULES.checkField('email', real, { required: true }), null, real);
  }
  assert.ok(RULES.checkField('contact', 'abc@gmail.com', {}));
}));

test('the server refuses the same, whatever the page let through', withChecks(() => {
  const FIELDS = require('../lib/submission-fields.js');
  const v = FIELDS.validate('PFA-Q', { name: 'Sssss', email: 'abc@gmail.com', mobile: '9000000000', question: 'Someone is relocating community dogs.', topic: 'Something else' });
  assert.ok(v.errors.some((e) => e.field === 'email' && /not a real email/.test(e.message)));
  assert.ok(v.errors.some((e) => e.field === 'mobile' && /not a real mobile/.test(e.message)));
  const PAY = require('../lib/payment.js');
  assert.throws(() => PAY.parsePaymentRequest({ type: 'donate', amount: '500', name: 'Asha Rao', mobile: '9000000000', email: 'asha.rao@gmail.com' }), /not a real mobile/);
}));

test('a domain that cannot receive mail is found by asking the directory, for free; a slow directory lets the person through', withChecks(async () => {
  DOMAIN._setResolver(directory({
    'gmail.com': { mx: [{ exchange: 'gmail-smtp-in.l.google.com', priority: 5 }] },
    'tiny.in': { a: ['203.0.113.7'] },
    'nomail.org': { mx: [{ exchange: '', priority: 0 }] },
    'slow.in': { error: 'ETIMEOUT' },
    'broken.in': { error: 'ESERVFAIL' }
  }));
  assert.equal(await DOMAIN.verdict('gmail.com'), 'ok');
  assert.equal(await DOMAIN.verdict('tiny.in'), 'ok', 'no mail record, but an address of its own, which takes mail');
  assert.equal(await DOMAIN.verdict('nomail.org'), 'none', 'a null MX says it takes no mail');
  assert.equal(await DOMAIN.verdict('nowhere-at-all.co'), 'none');
  assert.equal(await DOMAIN.verdict('slow.in'), 'unknown');
  assert.equal(await DOMAIN.verdict('broken.in'), 'unknown');
  assert.equal(await DOMAIN.check('ravi@nowhere-at-all.co'), DOMAIN.MESSAGE);
  assert.equal(await DOMAIN.check('ravi@slow.in'), null, 'only a clear no stops anyone');
  assert.equal(await DOMAIN.check('asha.rao@gmail.com'), null);
  process.env.PFA_EMAIL_DOMAIN_CHECK = 'off';
  assert.equal(await DOMAIN.check('ravi@nowhere-at-all.co'), null);
}));

test('GET /api/email-check answers the form while its last look is open', withChecks(async () => {
  DOMAIN._setResolver(directory({ 'gmail.com': { mx: [{ exchange: 'gmail-smtp-in.l.google.com', priority: 5 }] } }));
  const route = require('../lib/routes/email-check.js');
  const call = async (email) => {
    const res = { headers: {}, statusCode: 0, body: '', setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } };
    await route({ method: 'GET', url: '/api/email-check?email=' + encodeURIComponent(email), headers: { 'x-forwarded-for': '198.51.100.' + Math.floor(Math.random() * 200) }, socket: {} }, res);
    return { status: res.statusCode, json: JSON.parse(res.body) };
  };
  assert.deepEqual((await call('asha.rao@gmail.com')).json, { ok: true });
  assert.equal((await call('ravi@nowhere-at-all.co')).json.ok, false);
  assert.match((await call('abc@gmail.com')).json.message, /not a real email/);
  assert.equal((await call('not an email')).json.ok, false);
  const index = read('api/index.js');
  assert.match(index, /'email-check': \(\) => require\('\.\.\/lib\/routes\/email-check\.js'\)/);
  /* sent forms, payments and the shop ask too */
  assert.match(read('lib/routes/pfa-submissions.js'), /const dead = await deadEmail\(clean\);/);
  assert.match(read('lib/routes/payment/create.js'), /require\('\.\.\/\.\.\/email-domain'\)\.check\(parsed\.customer/);
  assert.match(read('lib/routes/shop/checkout.js'), /require\('\.\.\/\.\.\/email-domain'\)\.check\(shopper\.customer/);
  const { deadEmail } = require('../lib/routes/pfa-submissions.js')._private;
  assert.deepEqual(await deadEmail({ name: 'Asha', email: 'ravi@nowhere-at-all.co' }), { field: 'email', message: DOMAIN.MESSAGE });
  assert.equal(await deadEmail({ name: 'Asha', email: 'asha.rao@gmail.com' }), null);
}));

/* ---- the last look: the warning, the hold, the confidential box ---- */

const PREVIEW = read('assets/form-preview.js');
const FORM = `<form id="f">
  <div class="field"><label for="what">What is happening</label><textarea id="what" name="what">Dogs being relocated</textarea></div>
  <div class="field"><label for="name">Your name</label><input id="name" name="name" value="Asha Rao"></div>
  <div class="field"><label for="mobile">Mobile</label><input id="mobile" name="mobile" type="tel" value="9845012345"></div>
  <div class="field"><label for="email">Email</label><input id="email" name="email" type="email" value="asha.rao@gmail.com"></div>
  <button type="submit">Send the report</button></form>`;

function boot(holdMs) {
  const dom = new JSDOM(`<!doctype html><html><head></head><body>${FORM}</body></html>`, { runScripts: 'outside-only', url: 'https://pfa.test/report.html' });
  const w = dom.window;
  const proto = w.HTMLDialogElement.prototype;
  if (typeof proto.showModal !== 'function') proto.showModal = function () { this.setAttribute('open', ''); };
  if (typeof proto.close !== 'function') proto.close = function () { this.removeAttribute('open'); };
  w.PFA_PREVIEW_HOLD_MS = holdMs;
  w.eval(PREVIEW);
  const d = w.document;
  return { w, d, form: d.getElementById('f'), $: (s) => d.querySelector(s), $$: (s) => [...d.querySelectorAll(s)] };
}
const click = (p, el) => el.dispatchEvent(new p.w.MouseEvent('click', { bubbles: true, cancelable: true }));
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

/* only where PFA has to reach the person to act (owner, 10 Dec 2026: "let this appear for inquiries and cruelty
   reports. we dont need it for donations. and remove that magician sentence. sounds overly rude") */
test('on a report or an inquiry the contact step warns sternly and cannot be closed, changed or sent until the hold ends', async () => {
  assert.match(PREVIEW, /var HOLD_MS = 8000;/, 'eight seconds on the site');
  const p = boot(400);
  let result = 'open';
  p.w.PFAPreview.confirm(p.form, { confidential: true, warn: true }).then((r) => { result = r; });
  click(p, p.$$('[data-pfa-preview] button').find((b) => b.textContent === 'Continue'));
  const warn = p.$('[data-pfa-warning]');
  assert.ok(warn, 'the warning is on the contact step');
  const words = warn.textContent;
  assert.match(words, /Give your real mobile number and email, or nothing happens\./);
  assert.doesNotMatch(words, /magician/i, 'not said: it sounded rude');
  assert.match(words, /wastes everyone.s time, and an animal in need of help may not get it in time/);
  assert.match(words, /People for Animals means people who stand up for animals/);
  assert.doesNotMatch(words, /[\u2013\u2014]/);
  const send = p.$('.pfa-pv__go');
  const change = p.$('.pfa-pv__back');
  const close = p.$('.pfa-pv__x');
  assert.match(send.textContent, /^Read this first: \d$/);
  for (const b of [send, change, close]) assert.equal(b.disabled, true);
  p.d.dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  click(p, close);
  await wait(10);
  assert.equal(result, 'open', 'Escape and Close do nothing during the hold');
  assert.ok(p.$('[data-pfa-preview]'));
  await wait(500);
  for (const b of [send, change, close]) assert.equal(b.disabled, false);
  assert.equal(send.textContent, 'Confirm and send');
  /* tick "keep confidential" and "real and my own", then send */
  click(p, p.$('[data-pfa-confidential]'));
  const mine = p.$$('.pfa-pv__check input').find((i) => !i.hasAttribute('data-pfa-confidential'));
  click(p, mine);
  click(p, send);
  await wait(5);
  assert.equal(result, true);
  assert.equal(p.w.PFAPreview.takeConfidential(), true, 'the choice is handed to the form once');
  assert.equal(p.w.PFAPreview.takeConfidential(), null);
});

test('a donation, or any form that does not ask for it, has no warning and no hold', async () => {
  const p = boot(400);
  let result = 'open';
  p.w.PFAPreview.confirm(p.form, { confidential: true }).then((r) => { result = r; });
  click(p, p.$$('[data-pfa-preview] button').find((b) => b.textContent === 'Continue'));
  assert.equal(p.$('[data-pfa-warning]'), null, 'no warning');
  assert.equal(p.$('.pfa-pv__go').disabled, false, 'no hold: it can be sent at once');
  assert.doesNotMatch(p.$('.pfa-pv__go').textContent, /Read this first/);
  click(p, p.$$('.pfa-pv__check input').find((i) => !i.hasAttribute('data-pfa-confidential')));
  click(p, p.$('.pfa-pv__go'));
  await wait(5);
  assert.equal(result, true);
  const pages = ['report.html', 'ask.html'];
  for (const f of pages) assert.match(read(f), /window\.PFAForms\.preview\(form, \{ warn: true,/, `${f} asks for the warning`);
  for (const f of ['donate.html', 'get-involved.html', 'careers.html', 'assets/micro.js', 'pfa-forms.js']) assert.doesNotMatch(read(f), /warn: true/, `${f} does not`);
  assert.match(PREVIEW, /var wait = warn \? holdMs\(\) : 0;/, 'the hold comes only with the warning');
});

test('the confidential box is offered on the forms sent to PFA, not on payments; untouched it is not set', async () => {
  const p = boot(0);
  let result = 'open';
  p.w.PFAPreview.confirm(p.form, {}).then((r) => { result = r; });
  click(p, p.$$('[data-pfa-preview] button').find((b) => b.textContent === 'Continue'));
  assert.equal(p.$('[data-pfa-confidential]'), null, 'no confidential box where it was not asked for');
  click(p, p.$$('.pfa-pv__check input')[0]);
  click(p, p.$('.pfa-pv__go'));
  await wait(5);
  assert.equal(result, true);
  assert.equal(p.w.PFAPreview.takeConfidential(), null);
  const forms = read('pfa-forms.js');
  assert.match(forms, /Object\.assign\(\{ confidential: true \}, options \|\| \{\}\)/, 'every form sent through pfa-forms.js offers it');
  assert.match(forms, /if \(secret === true && data && typeof data === 'object' && data\.confidential === undefined\) data = Object\.assign\(\{\}, data, \{ confidential: 'Yes' \}\);/);
});

test('an email whose domain takes no mail is named in the last look, and the form cannot be sent with it', async () => {
  const p = boot(0);
  p.w.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: false, message: DOMAIN.MESSAGE }) });
  let result = 'open';
  p.w.PFAPreview.confirm(p.form, { confidential: true }).then((r) => { result = r; });
  click(p, p.$$('[data-pfa-preview] button').find((b) => b.textContent === 'Continue'));
  await wait(10);
  assert.match(p.$('[data-contact="email"] .pfa-pv__dead').textContent, /cannot receive mail/);
  click(p, p.$$('.pfa-pv__check input').find((i) => !i.hasAttribute('data-pfa-confidential')));
  click(p, p.$('.pfa-pv__go'));
  await wait(5);
  assert.equal(result, 'open', 'not sent');
  assert.match(p.$('.pfa-pv__need').textContent, /cannot receive mail/);
});

/* ---- gandhim's copy and the panel ---- */

test('ticked: gandhim\'s copy says KEEP CONFIDENTIAL in bold beside the name and the number; not ticked, nothing', () => {
  const FORWARD = require('../lib/submission-forward.js');
  const MAIL = require('../lib/caregiver-mail.js');
  const record = (confidential) => ({ reference: 'PFA-CR-2026-00130', kind: 'PFA-CR', kindLabel: 'Cruelty report', createdAt: '2026-12-07T06:00:00.000Z',
    fields: Object.assign({ name: 'Sssss', email: 'sssss.rao@gmail.com', mobile: '9845012345', what: 'Mr. Gaurav is relocating community animals.', animal: 'Dog' }, confidential ? { confidential: 'Yes' } : {}) });
  const on = FORWARD.payloadFor(record(true), 'https://peopleforanimalsindia.org');
  assert.equal(on.confidential, true);
  assert.ok(!on.rows.some((r) => /confidential/i.test(r.label)), 'not repeated as a detail');
  const mail = MAIL.TEMPLATES.submission_forward(on);
  const flags = mail.html.match(/<strong[^>]*>Keep confidential<\/strong>/g) || [];
  assert.equal(flags.length, 2, 'beside the name and the mobile');
  assert.match(mail.html, /Sssss<br><strong[^>]*font-weight:800[^>]*>Keep confidential/);
  assert.match(mail.html, /9845012345<\/span><br><strong[^>]*>Keep confidential/);
  assert.match(mail.text, /Name: Sssss \(KEEP CONFIDENTIAL\)/);
  assert.match(mail.text, /Mobile: 9845012345 \(KEEP CONFIDENTIAL\)/);
  const off = MAIL.TEMPLATES.submission_forward(FORWARD.payloadFor(record(false), 'https://peopleforanimalsindia.org'));
  assert.doesNotMatch(off.html + off.text, /confidential/i);
});

test('the panel shows it in bold beside the name and number, in the case and in the list', () => {
  const admin = read('admin.html');
  assert.match(admin, /var secret = c\.fields && c\.fields\.confidential === 'Yes' \? ' <b class="conf-flag">Keep confidential<\/b>' : '';/);
  assert.match(admin, /out\.push\('<dt>From<\/dt><dd>' \+ esc\(c\.contact\.name\) \+ secret \+ '<\/dd>'\);/);
  assert.match(admin, /out\.push\('<dt>Mobile<\/dt><dd>' \+ esc\(c\.contact\.mobile\) \+ secret \+ '<\/dd>'\);/);
  assert.match(admin, /\.conf-flag\{[^}]*font-weight:800/);
  assert.match(read('assets/admin-subs.js'), /r\.fields\.confidential === 'Yes' \? ' <b class="conf-flag">Keep confidential<\/b>'/);
});

test('the chat asks it before the details on a report or a question, warns the same, and refuses the same fakes', () => {
  const FL = require('../assets/assistant-flows.js');
  assert.deepEqual(FL.FLOWS.report.fields.slice(-4), ['confidential', 'name', 'mobile', 'email']);
  assert.ok(FL.FLOWS.helpdesk.fields.indexOf('confidential') < FL.FLOWS.helpdesk.fields.indexOf('name'));
  const flows = read('assets/assistant-flows.js');
  assert.match(flows, /A fake or wrong number or email wastes everyone\\'s time, and an animal in need of help may not get it in time\. If you cannot be reached, nothing can be done\./);
  assert.doesNotMatch(flows, /magician/i);
  assert.match(flows, /if \(RF && RF\.fakeMobile && RF\.fakeMobile\(m\)\) return bad\(RF\.FAKE_MOBILE_MESSAGE/);
  assert.match(flows, /var fe = RE && RE\.fakeEmail \? RE\.fakeEmail\(e\) : null;/);
  /* the chat has the rules wherever it opens */
  assert.match(read('assets/chrome.js'), /var FILES = \['\/assets\/field-rules\.js',/);
  /* a "yes" goes with the report and the server keeps it */
  const s = FL.createSession({ now: () => Date.parse('2026-12-07T06:00:00.000Z') });
  s.start();
  const steps = [{ tap: '#report' }, 'Mr. Gaurav and his father are relocating community animals', { tap: 'Dog' }, { tap: 'Past' }, '576101',
    { done: { state: 'Karnataka', districts: ['Udupi'], places: ['Udupi'] } }, { tap: 'Udupi' }, 'House 14', 'Car Street', '#skip', '#skip', { tap: 'yes' }, 'Asha Rao', '9845012345', 'asha.rao@gmail.com', { tap: '#send' }];
  let o; let sent = null;
  for (const step of steps) {
    if (step && step.done) o = s.done(o.action.id, step.done);
    else if (step && step.tap) o = s.tap(step.tap);
    else if (typeof step === 'string' && step.charAt(0) === '#') o = s.tap(step);
    else o = s.hear(step);
    if (o.action && o.action.type === 'submit') sent = o.action;
  }
  assert.ok(sent, 'the report was sent');
  assert.equal(sent.data.confidential, 'Yes');
  const v = require('../lib/submission-fields.js').validate('PFA-CR', sent.data);
  assert.deepEqual(v.errors, []);
});
