'use strict';

/* The internship portal, end to end (owner, 1 Nov 2026: "Verify the full
   journey from issuing intern credentials to weekly reminders, submission
   evaluation, and credited RRT registrations"). Every step goes through the
   real route handlers on an in-memory Firestore. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { memoryFirestore } = require('./_memory-firestore');
const firebase = require('../lib/firebase');
const mail = require('../lib/caregiver-mail');
const fileStore = require('../lib/file-store');
const audit = require('../lib/admin-audit');
const I = require('../lib/internship');
const S = require('../lib/intern-store');
const R = require('../lib/intern-reminders');
const PORTAL = require('../lib/routes/intern/portal');
const ADMIN = require('../lib/routes/admin/internship');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

/* Monday 9 Nov 2026 is the batch's first day; "now" moves through it */
const START = '2026-11-09';
const at = (iso) => Date.parse(iso);
let NOW = at('2026-11-05T06:00:00.000Z');

let db; let sent; let realRecord; let audits;
const ENV = ['PFA_SMTP_USER', 'PFA_SMTP_PASS', 'PFA_MAIL_API_KEY', 'PFA_RRT_REFERRAL_SECRET', 'PFA_RRT_API', 'PFA_PUBLIC_SITE_URL', 'PFA_INTERN_PEPPER'];
const saved = {};
test.beforeEach(() => {
  db = memoryFirestore();
  firebase._setDbForTests(db);
  fileStore._setBucket(async () => null);
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  process.env.PFA_SMTP_USER = 'info@peopleforanimalsindia.org';
  process.env.PFA_SMTP_PASS = 'secret';
  sent = [];
  mail._setSmtpTransport(() => ({ sendMail: async (m) => { sent.push(m); return { messageId: m.messageId }; } }));
  realRecord = audit.record;
  audits = [];
  audit.record = async (who, entry) => { audits.push(entry); };
  NOW = at('2026-11-05T06:00:00.000Z');
});
test.afterEach(() => {
  firebase._setDbForTests(null);
  fileStore._setBucket(null);
  mail._setSmtpTransport(null);
  audit.record = realRecord;
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

/* ---- calling the routes ------------------------------------------------- */

function respond(handler, request) {
  return new Promise((resolve, reject) => {
    const out = { status: 200, headers: {} };
    const response = {
      set statusCode(v) { out.status = v; }, get statusCode() { return out.status; },
      setHeader(k, v) { out.headers[k.toLowerCase()] = v; }, getHeader(k) { return out.headers[k.toLowerCase()]; },
      end(raw) { out.raw = raw; try { out.json = JSON.parse(String(raw || '{}')); } catch (_) { out.json = null; } resolve(out); }
    };
    Promise.resolve(handler(request, response)).catch(reject);
  });
}

function admin(method, { body, query } = {}, fetchImpl) {
  const h = ADMIN.createHandler({ getDb: () => db, requireAdmin: async () => ({ uid: 'u1', email: 'priya@pfa.test', role: 'super' }), now: () => NOW, fetchImpl });
  return respond(h, { method, url: '/api/admin/internship', query: query || {}, body, headers: {} });
}

/* a browser: keeps its cookie, sends the same-site header */
function browser(ip) {
  let cookie = '';
  const go = async (op, method, body, { header = true, query } = {}) => {
    const h = PORTAL.createHandler(op, { getDb: () => db, now: () => NOW });
    const headers = { 'x-real-ip': ip || '203.0.113.7' };
    if (cookie) headers.cookie = `__session=${cookie}`;
    if (header && method !== 'GET') headers['x-pfa-intern'] = '1';
    const r = await respond(h, { method, url: `/api/intern/${op}`, query: query || {}, body, headers, socket: { remoteAddress: ip || '203.0.113.7' } });
    const set = r.headers['set-cookie'];
    if (set) { const m = /__session=([^;]*)/.exec(set); cookie = m ? m[1] : ''; }
    return r;
  };
  return { go, get cookie() { return cookie; }, set cookie(v) { cookie = v; } };
}

function application(ref, name, email, mobile, dob) {
  db.collection('submissions').doc(ref).set({ reference: ref, kind: 'PFA-VI', status: 'new', createdAt: '2026-11-01T06:00:00.000Z', history: [], fields: Object.assign({ name, email, mobile, city: 'Udupi' }, dob === undefined ? { dob: '2004-05-14' } : dob ? { dob } : { age: '22' }) });
}
const DOB = '2004-05-14';

/* A batch with electives, as the plan was before 2 Nov 2026: a batch's own
   plan can still have them, and the portal still handles a choice. */
const ELECTIVE_TASKS = [
  { key: 'law', kind: 'core', week: 1, title: 'Learn the law', goal: '4 laws', target: 4, need: 'Learn the four laws and pass the test.', proof: 'Your test result, and a few lines on each law in your own words.' },
  { key: 'map', kind: 'core', week: 2, title: 'Map your town or district', goal: '1 district', target: 1, need: 'Every vet, government vet centre, shelter, ABC centre and feeding spot, checked by a call.', proof: 'Your map or sheet, with photographs taken as they are, not staged.' },
  { key: 'rrt', kind: 'core', week: 3, title: 'Bring your town onto the RRT', goal: '50 people', target: 50, auto: 'rrt', need: 'Share your link to rapid-response.in; 50 people from your district join.', proof: 'Counted for you: only people who finish registering on the RRT app. A click or a visit to the store is not a join.' },
  { key: 'lawyer', kind: 'core', week: 4, title: 'Find a lawyer', goal: '1 lawyer', target: 1, need: 'Find and meet one in your district.', proof: 'Their name, practice and a note of the meeting.' },
  { key: 'film', kind: 'core', week: 5, title: 'A film for The Wall', goal: '1 film', target: 1, need: 'The idea, the script, then the shoot.', proof: 'A link to the film.' },
  { key: 'shelter', kind: 'elective', week: 6, title: 'Help at a shelter PFA knows', goal: '20 hours', target: 20, need: 'Hands-on help alongside the shelter\'s own staff.', proof: 'Hours signed off by the shelter or the nearest PFA unit.' },
  { key: 'paper', kind: 'elective', week: 6, title: 'Write for your local paper', goal: '1 article', target: 1, need: 'An awareness article in a newspaper where you live, reviewed by the PFA team before you send it.', proof: 'The published page, a clipping or a link, with its date.' },
  { key: 'rti', kind: 'elective', week: 6, title: 'Ask your town about its dogs', goal: '1 RTI', target: 1, need: 'An application under the Right to Information Act to your municipality.', proof: 'The acknowledgement number; the reply, when it comes.' },
  { key: 'cinekind', kind: 'elective', week: 6, title: 'Nominate three films for CineKind', goal: '3 films', target: 3, need: 'Three films that show animals truthfully, each nominated on the CineKind page.', proof: 'The three nomination numbers.' },
  { key: 'talk', kind: 'elective', week: 6, title: 'Give one talk', goal: '1 talk', target: 1, need: 'At a school, college or housing society, on kindness and the law.', proof: 'A photograph, and a note from the host with the number who came.' },
  { key: 'firstaid', kind: 'elective', week: 6, title: 'Animal first aid', goal: '1 module', target: 1, need: 'What to do in the first minutes, until help arrives.', proof: 'The module test, passed.' },
  { key: 'story', kind: 'elective', week: 6, title: 'Write your story', goal: '1 story', target: 1, need: 'One real story from your eight weeks, for the PFA site.', proof: 'Four to six hundred words, with photographs.' }
];
const ELECTIVE_WEEKS = [
  { n: 1, title: 'Animal welfare laws', summary: 'Learn the four laws and pass the test.' },
  { n: 2, title: 'Map your district', summary: 'Every vet, government vet centre, shelter, ABC centre and feeding spot, checked by a call.' },
  { n: 3, title: 'Bring people onto the RRT', summary: 'Share your link to rapid-response.in; 50 people from your district join.' },
  { n: 4, title: 'A lawyer for animals', summary: 'Find and meet one in your district.' },
  { n: 5, title: 'Your film for The Wall', summary: 'The idea, the script, then the shoot.' },
  { n: 6, title: 'Your electives', summary: 'Start the three you chose.' },
  { n: 7, title: 'Your electives, done', summary: 'Every proof on the portal.' },
  { n: 8, title: 'Final review', summary: 'The last proofs checked by PFA, and the certificate issued.' }
];
const ELECTIVE_PLAN = { weeks: ELECTIVE_WEEKS, tasks: ELECTIVE_TASKS, electivesRequired: 3 };

async function batch(plan) {
  const r = await admin('POST', { body: Object.assign({ action: 'batch-save', name: 'November 2026', startDate: START }, plan ? { plan } : {}) });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json.batch.batchId;
}

function linkIn(message) {
  const m = /intern\.html#onboard=([A-Za-z0-9_-]+)/.exec(message.text);
  assert.ok(m, 'the welcome carries the link');
  return m[1];
}

/* ---- the plan ----------------------------------------------------------- */

test('the default plan is the eight weeks on the internship page: all eight tasks for every intern; weeks run Monday to Sunday, IST', async () => {
  /* owner, 2 Nov 2026: "All interns do all 8 in 2 months" */
  const id = await batch();
  const b = await S.getBatch(db, id);
  assert.equal(b.weeks.length, 8);
  assert.deepEqual(b.weeks.slice(0, 3).map((w) => w.title), ['Learn the law', 'Map your district', 'Bring people onto the Rapid Response Team (RRT)']);
  assert.deepEqual(b.tasks.map((t) => [t.key, t.kind, t.week, t.goal]), [
    ['law', 'core', 1, '25-question quiz'], ['map', 'core', 2, '1 district'], ['rrt', 'core', 3, '50 people'], ['films', 'core', 4, '2 films'],
    ['shelter', 'core', 5, '20 hours'], ['rti', 'core', 6, '1 RTI'], ['cinekind', 'core', 7, '1 nomination'], ['story', 'core', 8, '1 story']
  ]);
  assert.deepEqual(b.tasks.map((t) => t.title), ['Learn the law', 'Map your district', 'Bring 50 people onto the RRT', 'Two films for The Wall', 'Shelter work', 'An RTI to the municipality', 'One CineKind nomination', 'Your own story with animals'],
    'the same titles as the page and the proof form');
  assert.equal(b.electivesRequired, 0);
  const v = I.batchView(b, NOW);
  assert.equal(v.weeks[0].due, '2026-11-15T18:29:59.000Z', 'week 1 is due Sunday 15 Nov, 11:59:59 pm IST');
  assert.equal(v.weeks[0].dueLabel, 'Sun 15 Nov, 11:59 pm');
  assert.equal(v.tasks.find((t) => t.key === 'shelter').dueWeek, 6, 'shelter work runs across weeks 5 and 6');
  assert.equal(v.tasks.find((t) => t.key === 'rti').dueWeek, 6);
  assert.equal(I.progressOf(b, { electives: [] }, [], null).need, 8, 'all eight make the certificate');
  assert.equal(v.week, 0, 'not started');
  assert.equal(I.currentWeek(b, at('2026-11-08T18:30:00.000Z')), 1, 'Monday 00:00 IST');
  assert.equal(I.currentWeek(b, at('2026-11-15T18:29:00.000Z')), 1);
  assert.equal(I.currentWeek(b, at('2026-11-15T18:31:00.000Z')), 2);
  /* a running batch can take the standard plan from the panel in one go */
  const panel = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
  assert.match(panel, /data-ip="plan-standard">Use the standard plan</);
  assert.match(panel, /if \(what === 'plan-standard'\) \{\n\s+var std = \(ip\.home \|\| \{\}\)\.defaultPlan;/);
  const titles = require('../lib/submission-fields').specFor('PFA-VP').options.task;
  assert.deepEqual(titles, b.tasks.map((t) => t.title), 'the proof form names the same eight');
  /* a batch must start on a Monday, and its plan is per batch */
  assert.equal((await admin('POST', { body: { action: 'batch-save', name: 'X', startDate: '2026-11-10' } })).status, 400);
  const plan = I.defaultPlan();
  plan.tasks.find((t) => t.key === 'rrt').target = 30;
  const edited = await admin('POST', { body: { action: 'batch-save', batchId: id, name: 'November 2026', startDate: START, plan } });
  assert.equal(edited.json.batch.tasks.find((t) => t.key === 'rrt').target, 30);
});

/* ---- credentials -------------------------------------------------------- */

test('approving: the intern is made, active at once, emailed that the internship has started; the application is Accepted; they sign in with the three (5 Nov 2026)', async () => {
  const id = await batch();
  application('PFA-VI-2026-00001', 'arjun nair', 'arjun@example.com', '9876543210');
  const apps = await admin('GET', { query: { applications: '1' } });
  assert.deepEqual(apps.json.applications.map((a) => [a.reference, a.dob]), [['PFA-VI-2026-00001', DOB]]);
  /* before Approve, the three let nobody in */
  const early = await browser('198.51.100.9').go('session', 'POST', { email: 'arjun@example.com', mobile: '9876543210', dob: DOB });
  assert.equal(early.status, 401);
  assert.equal(early.json.message, S.NO_MATCH_SAY);
  assert.match(early.json.message, /Not applied yet\? Apply on the internship page: it starts at once/);

  assert.equal((await admin('POST', { body: { action: 'issue', batchId: id, name: 'arjun nair', email: 'arjun@example.com', mobile: '9876543210' } })).status, 400, 'no date of birth, no approval');
  const issued = await admin('POST', { body: { action: 'issue', batchId: id, name: 'arjun nair', email: 'Arjun@Example.com', mobile: '+91 98765 43210', dob: DOB, applicationRef: 'PFA-VI-2026-00001' } });
  assert.equal(issued.status, 200, JSON.stringify(issued.json));
  assert.match(issued.json.internId, /^PFA-IN-[A-HJ-NP-Z2-9]{6}$/);
  assert.match(issued.json.referralCode, /^PFA[A-HJ-NP-Z2-9]{5}$/);
  assert.equal(issued.json.mailed, 'sent');
  const intern = await S.getIntern(db, issued.json.internId);
  assert.equal(intern.status, 'active');
  assert.deepEqual([intern.email, intern.mobile, intern.dob], ['arjun@example.com', '9876543210', DOB]);
  assert.equal((await db.collection('submissions').doc('PFA-VI-2026-00001').get()).data().status, 'approved', 'the application shows Accepted');
  assert.ok(audits.some((x) => x.action === 'intern-approved' && x.subject === issued.json.internId));
  assert.equal((await admin('GET', { query: { applications: '1' } })).json.applications.length, 0, 'an approved application leaves the list');
  assert.equal((await admin('POST', { body: { action: 'issue', batchId: id, name: 'Arjun', email: 'arjun2@example.com', mobile: '9876543211', dob: DOB, applicationRef: 'PFA-VI-2026-00001' } })).status, 409, 'once per application');
  assert.equal((await admin('POST', { body: { action: 'issue', batchId: id, name: 'Arjun', email: 'arjun@example.com', mobile: '9876543211', dob: DOB } })).status, 409, 'one place per email');

  /* the start email: no link to keep, no secret, not the date of birth */
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'arjun@example.com');
  assert.equal(sent[0].subject, 'Your PFA internship has started');
  assert.match(sent[0].text, /signing in with this email address, your mobile number \(ending 3210\) and your date of birth/);
  assert.match(sent[0].text, /intern\.html/);
  assert.doesNotMatch(sent[0].text + sent[0].html, /onboard=|access key|2004|14\/05|9876543210/);

  /* signing in: the three, however they are typed */
  for (const [email, mobile, dob] of [['arjun@example.com', '9876543210', DOB], [' ARJUN@example.com ', '+91 98765-43210', '14/05/2004'], ['arjun@example.com', '09876543210', '2004-5-14']]) {
    const b = browser('198.51.100.20');
    const r = await b.go('session', 'POST', { email, mobile, dob });
    assert.equal(r.status, 200, `${email} ${mobile} ${dob}: ${JSON.stringify(r.json)}`);
    assert.match(r.headers['set-cookie'][0], /^__session=[A-Za-z0-9_-]{43}; Path=\/api\/intern; HttpOnly; Secure; SameSite=Strict; Max-Age=604800$/);
    /* the marker the internship page reads holds no key and no name, only that someone signed in here */
    assert.equal(r.headers['set-cookie'][1], 'pfa_intern_in=1; Path=/; Secure; SameSite=Lax; Max-Age=604800');
    assert.equal((await b.go('me', 'GET')).json.intern.internId, issued.json.internId);
    assert.ok(!JSON.stringify(db.dump()).includes(b.cookie), 'the session is kept only as its hash');
  }
  /* one wrong, any one, and the same answer */
  for (const wrong of [{ email: 'arjun@example.com', mobile: '9876543219', dob: DOB }, { email: 'arjun@example.com', mobile: '9876543210', dob: '2004-05-15' }, { email: 'nobody@example.com', mobile: '9876543210', dob: DOB }]) {
    const r = await browser('198.51.100.21').go('session', 'POST', wrong);
    assert.equal(r.status, 401);
    assert.equal(r.json.message, S.NO_MATCH_SAY);
  }
  assert.equal((await browser('198.51.100.22').go('session', 'POST', { email: 'arjun@example.com', mobile: '98765', dob: DOB })).status, 400, 'all three, filled in');
  /* the panel never shows a hash */
  const view = await admin('GET', { query: { intern: issued.json.internId } });
  assert.doesNotMatch(JSON.stringify(view.json), /scrypt|keyHash|onboardHash/);
  assert.equal(view.json.intern.dob, DOB);
});

/* the internship form, as the site sends it */
const FORM = require('../lib/routes/pfa-submissions')._private.createHandler({ getDb: () => db, deliver: mail.deliver, isConfigured: mail.isConfigured, smtpConfigured: mail.smtpConfigured, now: () => NOW });
function sendForm(data, requestId) {
  return respond(FORM, { method: 'POST', url: '/api/pfa-submissions', query: {}, body: { kind: 'PFA-VI', page: 'internship.html', data: Object.assign({ why: 'I care for the dogs on my street.', guide: 'Read and understood', address: 'House 14, Car Street', pincode: '576101', city: 'Udupi', state: 'Karnataka', district: 'Udupi' }, data), clientRequestId: requestId || `r-${Math.random()}` }, headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.60' } });
}

test('a detail sign-in needs is missing: PFA asks for it, the form sent again joins the same application, then Approve (7 Nov 2026)', async () => {
  const id = await batch();
  application('PFA-VI-2026-00002', 'Meera Das', 'meera@example.com', '9876500000', null);
  const apps = await admin('GET', { query: { applications: '1' } });
  assert.deepEqual([apps.json.applications[0].dob, apps.json.applications[0].missing], ['', ['date of birth']]);
  /* PFA never types it in: Approve says what is missing */
  const no = await admin('POST', { body: { action: 'issue', batchId: id, applicationRef: 'PFA-VI-2026-00002' } });
  assert.equal(no.status, 400);
  assert.equal(no.json.code, 'MISSING_DETAILS');
  assert.match(no.json.message, /no date of birth/);
  /* Ask for it: one email, a line in the history */
  const asked = await admin('POST', { body: { action: 'ask-details', applicationRef: 'PFA-VI-2026-00002' } });
  assert.equal(asked.status, 200, JSON.stringify(asked.json));
  assert.deepEqual([asked.json.missing, asked.json.mailed], [['date of birth'], 'sent']);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'meera@example.com');
  assert.equal(sent[0].subject, 'One more step for your PFA internship application');
  assert.match(sent[0].text, /PFA needs your date of birth/);
  assert.match(sent[0].text, /Fill in the internship form again with this same email address\. It is added to your application PFA-VI-2026-00002, not filed as a new one/);
  assert.match(sent[0].text, /\/internship\.html/);
  assert.doesNotMatch(sent[0].text, /\?|meera@example\.com\//, 'nothing about them in the link');
  const rec = (await db.collection('submissions').doc('PFA-VI-2026-00002').get()).data();
  assert.ok(rec.detailsAskedAt);
  assert.match(rec.history[rec.history.length - 1].note, /Asked them for their date of birth/);
  assert.ok(audits.some((x) => x.action === 'intern-details-asked' && x.subject === 'PFA-VI-2026-00002'));
  assert.equal((await admin('GET', { query: { applications: '1' } })).json.applications[0].askedAt, rec.detailsAskedAt);

  /* they send the form again, same email in other capitals: no new number */
  const apps0 = () => Object.keys(db.dump()).filter((k) => /^submissions\/[^/]+$/.test(k)).length;
  const before = apps0();
  const again = await sendForm({ name: 'Meera Das', email: 'Meera@Example.com', mobile: '98765 00000', dob: '2003-01-31' }, 'meera-1');
  assert.equal(again.status, 200, JSON.stringify(again.json));
  assert.equal(again.json.reference, 'PFA-VI-2026-00002', 'answered with the application it joined');
  const twice = await sendForm({ name: 'Meera Das', email: 'meera@example.com', mobile: '9876500000', dob: '2003-01-31' }, 'meera-1');
  assert.equal(twice.json.reference, 'PFA-VI-2026-00002', 'a double press is one sending');
  assert.equal(apps0(), before, 'no second application');
  const merged = (await db.collection('submissions').doc('PFA-VI-2026-00002').get()).data();
  assert.equal(merged.resent.length, 1);
  assert.deepEqual(merged.fields, { name: 'Meera Das', email: 'meera@example.com', mobile: '9876500000', city: 'Udupi', age: '22' }, 'what they wrote first is never written over');
  assert.ok(merged.history.some((h) => /added to this application, not filed as a new one\. It now has all three details they sign in with/.test(h.note || '')));
  /* with all three it starts on its own (14 Nov 2026): the start email is their answer, under the same number's application */
  assert.equal(again.json.started, true);
  assert.equal(merged.status, 'approved');
  assert.deepEqual([merged.history[merged.history.length - 1].status, merged.history[merged.history.length - 1].by, merged.handledBy], ['approved', 'automatic', 'automatic']);
  const notes = Object.entries(db.dump()).filter(([k]) => k.startsWith('submissions/PFA-VI-2026-00002/messages/')).map(([, v]) => v.text);
  assert.ok(notes.some((t) => /^Started on its own as PFA-IN-/.test(t)), 'the note says how it was started');
  assert.ok(sent.some((m) => m.to === 'meera@example.com' && m.subject === 'Your PFA internship has started'), 'the start link went to them');
  const one = (await admin('GET', { query: { application: 'PFA-VI-2026-00002' } })).json.application;
  assert.deepEqual([one.dob, one.missing, one.sentTimes, one.resent.length], ['2003-01-31', [], 2, 1]);
  assert.ok(one.intern && one.intern.internId, 'an intern already');
  /* no Approve needed; the three let them in */
  assert.equal((await admin('POST', { body: { action: 'issue', applicationRef: 'PFA-VI-2026-00002' } })).status, 409, 'already started');
  assert.equal((await browser().go('session', 'POST', { email: 'meera@example.com', mobile: '9876500000', dob: '2003-01-31' })).status, 200);
  /* a different email is a different person: a new application */
  const other = await sendForm({ name: 'Meera D', email: 'meera.d@example.com', mobile: '9876500001', dob: '2003-01-31' });
  assert.notEqual(other.json.reference, 'PFA-VI-2026-00002');

  const panel = read('admin.html');
  assert.match(panel, /a\.missing\.length \? '<span class="note">No ' \+ esc\(a\.missing\.join/);
  assert.match(panel, /data-ip="ask-app">Ask for it<\/button>/);
  assert.doesNotMatch(panel, /data-ip-dob|payload\.dob = a\.dob/, 'PFA never types an applicant\'s sign-in detail');
  assert.match(panel, /<summary>Approve applications \(' \+ na \+ '\)<\/summary>/);
  assert.doesNotMatch(panel, /data-ip="key"|Email a new link/);
});

test('one person, one application: two from before one-per-email show once, and Approve accepts both', async () => {
  await batch();
  application('PFA-VI-2026-00003', 'Anushka Das', 'anushka@example.com', '9880847070', null);
  db.collection('submissions').doc('PFA-VI-2026-00004').set({ reference: 'PFA-VI-2026-00004', kind: 'PFA-VI', status: 'new', createdAt: '2026-11-02T06:00:00.000Z', history: [], fields: { name: 'Anushka Das', email: 'ANUSHKA@example.com', mobile: '9880847070', dob: '2007-10-14' } });
  const apps = (await admin('GET', { query: { applications: '1' } })).json.applications;
  assert.equal(apps.length, 1, 'one line for one email');
  assert.deepEqual([apps[0].reference, apps[0].dob, apps[0].missing, apps[0].also], ['PFA-VI-2026-00003', '2007-10-14', [], ['PFA-VI-2026-00004']]);
  /* the earliest misses its date of birth on its own, but the person has
     given it, so either reference approves them */
  const ok = await admin('POST', { body: { action: 'issue', applicationRef: 'PFA-VI-2026-00004' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  /* a new sending joins the earliest, already started */
  const again = await sendForm({ name: 'Anushka Das', email: 'anushka@example.com', mobile: '9880847070', dob: '2007-10-14' });
  assert.equal(again.json.reference, 'PFA-VI-2026-00003');
  assert.equal(again.json.started, true, 'the page shows the way in');
  for (const ref of ['PFA-VI-2026-00003', 'PFA-VI-2026-00004']) assert.equal((await db.collection('submissions').doc(ref).get()).data().status, 'approved', `${ref} Accepted`);
  assert.equal((await admin('GET', { query: { applications: '1' } })).json.applications.length, 0);
  assert.equal((await admin('POST', { body: { action: 'issue', applicationRef: 'PFA-VI-2026-00003' } })).status, 409, 'one intern per email');
});

test('one click from the application (7 Nov 2026): no batch needed, the details come from the application, and the three sign in', async () => {
  /* Saturday 7 Nov, India time; nothing set up yet */
  NOW = at('2026-11-07T04:36:00.000Z');
  assert.equal((await S.listBatches(db)).length, 0);
  application('PFA-VI-2026-00005', 'anushka das', 'anushka.das@example.com', '9880847070', '2007-10-14');
  /* waiting in the Internship section before anyone looks */
  assert.deepEqual((await admin('GET', { query: { applications: '1' } })).json.applications.map((a) => a.reference), ['PFA-VI-2026-00005']);
  const before = await browser('198.51.100.40').go('session', 'POST', { email: 'anushka.das@example.com', mobile: '9880847070', dob: '2007-10-14' });
  assert.equal(before.status, 401, 'nobody in before Approve');

  const r = await admin('POST', { body: { action: 'issue', applicationRef: 'pfa-vi-2026-00005' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.mailed, 'sent');
  const bs = await S.listBatches(db);
  assert.equal(bs.length, 1, 'a batch is made for the first approval');
  assert.deepEqual([bs[0].name, bs[0].startDate, bs[0].status, bs[0].tasks.length], ['November 2026', '2026-11-09', 'open', 8], 'named for its month, from the coming Monday, the standard plan');
  const intern = await S.getIntern(db, r.json.internId);
  assert.deepEqual([intern.name, intern.email, intern.mobile, intern.dob, intern.batchId, intern.status], ['Anushka Das', 'anushka.das@example.com', '9880847070', '2007-10-14', bs[0].batchId, 'active']);
  assert.equal((await db.collection('submissions').doc('PFA-VI-2026-00005').get()).data().status, 'approved');
  assert.equal((await admin('GET', { query: { applications: '1' } })).json.applications.length, 0);
  assert.equal(sent[0].subject, 'Your PFA internship has started');

  /* the combination of three lets them in, at once */
  const b = browser('198.51.100.41');
  const s = await b.go('session', 'POST', { email: 'Anushka.Das@example.com', mobile: '98808 47070', dob: '14/10/2007' });
  assert.equal(s.status, 200, JSON.stringify(s.json));
  assert.equal((await b.go('me', 'GET')).json.intern.internId, r.json.internId);

  /* the next approval joins the same open batch */
  application('PFA-VI-2026-00006', 'Ravi Rao', 'ravi@example.com', '9880800000', '2001-02-03');
  const r2 = await admin('POST', { body: { action: 'issue', applicationRef: 'PFA-VI-2026-00006' } });
  assert.equal(r2.status, 200, JSON.stringify(r2.json));
  assert.equal((await S.getIntern(db, r2.json.internId)).batchId, bs[0].batchId);
  assert.equal((await S.listBatches(db)).length, 1);
  /* the same application twice, an unknown one, one missing a date of birth */
  assert.equal((await admin('POST', { body: { action: 'issue', applicationRef: 'PFA-VI-2026-00006' } })).status, 409);
  assert.equal((await admin('POST', { body: { action: 'issue', applicationRef: 'PFA-VI-2026-00099' } })).status, 404);
  application('PFA-VI-2026-00007', 'Old Form', 'old@example.com', '9880811111', null);
  const r3 = await admin('POST', { body: { action: 'issue', applicationRef: 'PFA-VI-2026-00007' } });
  assert.equal(r3.status, 400);
  assert.match(r3.json.message, /date of birth/);
  assert.equal((await S.listBatches(db)).length, 1, 'a refused approval makes no batch');

  /* the panel: the application lists open, first, with no batch asked for;
     the case itself carries Approve; the tab shows the count at sign-in */
  const panel = read('admin.html');
  assert.match(panel, /api\('\/api\/admin\/internship\?applications=1'\),?\n(?: {8}api\('\/api\/admin\/internship\?roster=1'\)\n)? {6}\]\);/);
  assert.match(panel, /\/\* 0\. applications, first/);
  assert.doesNotMatch(panel, /Make a batch first|data-ip="apps"/);
  assert.match(panel, /c\.kind === 'PFA-VI' && can\('internship'\)\) out\.push\('<div class="vi-ok" data-vi-case="' \+ esc\(c\.reference\)/);
  assert.match(panel, /if \(can\('internship'\)\) api\('\/api\/admin\/internship\?applications=1'\)\.then\(function \(d\) \{ ipPip\(d\.applications\.length\); \}\)/);
  assert.match(read('assets/admin-internship.js'), /body: approve \? \{ action: 'issue', applicationRef: ref \} : \{ action: 'ask-details', applicationRef: ref \}/);
  assert.match(read('assets/admin-internship.js'), /URL_ \+ '\?application=' \+ encodeURIComponent\(ref\)/);
});

test('signing in with the three: tries that do not match rest the email, growing; the address is braked; a cross-site post is refused', async () => {
  await batch();
  const a = await approved('Asha Rao', 'asha@example.com', '9000000001', '2001-02-03');
  const right = { email: 'asha@example.com', mobile: '9000000001', dob: '2001-02-03' };
  const b = browser('192.0.2.110');
  for (let i = 0; i < 5; i += 1) assert.equal((await b.go('session', 'POST', Object.assign({}, right, { dob: '2001-02-04' }))).status, 401);
  const locked = await b.go('session', 'POST', right);
  assert.equal(locked.status, 429, 'resting, even with the right three');
  assert.match(locked.json.message, /Too many tries that did not match/);
  NOW += 16 * 60000;
  assert.equal((await b.go('session', 'POST', right)).status, 200);
  for (let i = 0; i < 5; i += 1) await browser('192.0.2.111').go('session', 'POST', Object.assign({}, right, { mobile: '9000000009' }));
  NOW += 16 * 60000;
  assert.equal((await browser('192.0.2.112').go('session', 'POST', right)).status, 429, 'a second rest lasts twice as long');
  NOW += 16 * 60000;
  assert.equal((await browser('192.0.2.112').go('session', 'POST', right)).status, 200);
  /* one address guessing emails is braked */
  const guesser = browser('192.0.2.199');
  let last;
  for (let i = 0; i < 22; i += 1) last = await guesser.go('session', 'POST', { email: `x${i}@example.com`, mobile: '9000000001', dob: '2001-02-03' });
  assert.equal(last.status, 429);
  assert.equal((await browser().go('session', 'POST', right, { header: false })).status, 403);
  /* withdrawn: the three are refused, and say so */
  assert.equal((await admin('POST', { body: { action: 'revoke', internId: a.internId, reason: 'Left the internship' } })).status, 200);
  assert.equal((await a.b.go('me', 'GET')).status, 401);
  const gone = await browser('192.0.2.113').go('session', 'POST', right);
  assert.equal(gone.status, 403);
  assert.match(gone.json.message, /withdrawn/);
});

test('PFA corrects the sign-in details: every device is signed out, the change is logged, the new three work', async () => {
  await batch();
  const a = await approved('Asha Rao', 'asha@example.com', '9000000001', '2001-02-03');
  await approved('Zoya Khan', 'zoya@example.com', '9000000002', '2002-02-02');
  assert.equal((await admin('POST', { body: { action: 'details', internId: a.internId, email: 'zoya@example.com', mobile: '9000000001', dob: '2001-02-03' } })).status, 409, 'an email another intern signs in with');
  assert.equal((await admin('POST', { body: { action: 'details', internId: a.internId, email: 'asha@example.com', mobile: '123', dob: '2001-02-03' } })).status, 400);
  const r = await admin('POST', { body: { action: 'details', internId: a.internId, email: 'asha.rao@example.com', mobile: '9000000011', dob: '2001-02-03' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.changed, ['email', 'mobile']);
  assert.ok(audits.some((x) => x.action === 'intern-sign-in-details' && x.detail === 'changed: email, mobile'));
  assert.equal((await a.b.go('me', 'GET')).status, 401, 'signed out everywhere');
  assert.equal((await browser().go('session', 'POST', { email: 'asha@example.com', mobile: '9000000001', dob: '2001-02-03' })).status, 401);
  assert.equal((await browser().go('session', 'POST', { email: 'asha.rao@example.com', mobile: '9000000011', dob: '2001-02-03' })).status, 200);
  /* an intern from before, with only a key: given a date of birth, they sign in with the three */
  const k = await keyed('Old Timer', 'old@example.com', '9000000003');
  await db.collection('interns').doc(k.internId).set({ dob: '' }, { merge: true });
  assert.equal((await browser().go('session', 'POST', { email: 'old@example.com', mobile: '9000000003', dob: '1999-09-09' })).status, 401);
  assert.equal((await admin('POST', { body: { action: 'details', internId: k.internId, email: 'old@example.com', mobile: '9000000003', dob: '1999-09-09' } })).status, 200);
  assert.equal((await browser().go('session', 'POST', { email: 'old@example.com', mobile: '9000000003', dob: '1999-09-09' })).status, 200);
});

/* approved and signed in with the three (5 Nov 2026) */
async function approved(name, email, mobile, dob) {
  const id = (await S.listBatches(db))[0] ? (await S.listBatches(db))[0].batchId : await batch();
  sent = [];
  const issued = await admin('POST', { body: { action: 'issue', batchId: id, name, email, mobile, dob: dob || DOB } });
  assert.equal(issued.status, 200, JSON.stringify(issued.json));
  const b = browser();
  const r = await b.go('session', 'POST', { email, mobile, dob: dob || DOB });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  sent = [];
  return { b, internId: issued.json.internId, code: issued.json.referralCode, email, mobile, dob: dob || DOB };
}
const onboarded = (name, email, mobile) => approved(name, email, mobile);
/* signed in afresh, after the clock has moved past a session's week */
async function again(x) {
  x.b = browser();
  const r = await x.b.go('session', 'POST', { email: x.email, mobile: x.mobile, dob: x.dob });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return x;
}

/* an intern as before 5 Nov 2026: an Intern ID and a ten digit key, from an
   emailed link (PFA's New key still makes one) */
async function keyed(name, email, mobile) {
  const a = await approved(name, email, mobile);
  const r = await admin('POST', { body: { action: 'regenerate', internId: a.internId, verifiedHow: 'Called the number on the application' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const b = browser();
  const once = await b.go('onboard', 'POST', { token: linkIn(sent[sent.length - 1]) });
  assert.equal(once.status, 200, JSON.stringify(once.json));
  assert.match(once.json.key, /^[1-9]\d{9}$/);
  assert.ok(!JSON.stringify(db.dump()).includes(once.json.key), 'the key is nowhere in the database');
  sent = [];
  return { b, internId: a.internId, key: once.json.key, code: a.code };
}

test('an Intern ID and key from before: wrong keys lock the ID, growing; the address is braked too; a cross-site post is refused', async () => {
  await batch();
  const a = await keyed('Asha Rao', 'asha@example.com', '9000000001');
  const b = browser('192.0.2.10');
  for (let i = 0; i < 4; i += 1) assert.equal((await b.go('session', 'POST', { internId: a.internId, key: '1111111111' })).status, 401);
  assert.equal((await b.go('session', 'POST', { internId: a.internId, key: '1111111111' })).status, 401);
  const locked = await b.go('session', 'POST', { internId: a.internId, key: a.key });
  assert.equal(locked.status, 429, 'locked, even with the right key');
  assert.match(locked.json.message, /Too many wrong keys/);
  NOW += 16 * 60000;
  const ok = await b.go('session', 'POST', { internId: a.internId, key: a.key });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  /* a second lock lasts twice as long */
  for (let i = 0; i < 5; i += 1) await browser('192.0.2.11').go('session', 'POST', { internId: a.internId, key: '2222222222' });
  NOW += 16 * 60000;
  assert.equal((await browser('192.0.2.12').go('session', 'POST', { internId: a.internId, key: a.key })).status, 429);
  NOW += 16 * 60000;
  assert.equal((await browser('192.0.2.12').go('session', 'POST', { internId: a.internId, key: a.key })).status, 200);
  /* the same answer for an ID that does not exist */
  assert.equal((await b.go('session', 'POST', { internId: 'PFA-IN-ZZZZZZ', key: '1234567890' })).json.message, 'That Intern ID and key do not match.');
  /* one address guessing across IDs is braked */
  const guesser = browser('192.0.2.99');
  let last;
  for (let i = 0; i < 22; i += 1) last = await guesser.go('session', 'POST', { internId: 'PFA-IN-ZZZZZZ', key: '1234567890' });
  assert.equal(last.status, 429);
  /* no same-site header, no post */
  const cross = await browser().go('session', 'POST', { internId: a.internId, key: a.key }, { header: false });
  assert.equal(cross.status, 403);
  /* signing out ends the session on the server */
  const me = await a.b.go('me', 'GET');
  assert.equal(me.status, 200);
  const old = a.b.cookie;
  await a.b.go('session', 'DELETE');
  a.b.cookie = old;
  assert.equal((await a.b.go('me', 'GET')).status, 401);
});

test('signing in as people type: the ID in small letters, with spaces or only its six characters, the key with spaces or dashes', async () => {
  await batch();
  const a = await keyed('Asha Rao', 'asha@example.com', '9000000001');
  const six = a.internId.slice(7);
  const spaced = `${a.key.slice(0, 4)} ${a.key.slice(4, 7)} ${a.key.slice(7)}`;
  const dashed = `${a.key.slice(0, 4)}-${a.key.slice(4, 7)}-${a.key.slice(7)}`;
  for (const [id, key] of [[a.internId.toLowerCase(), a.key], [` ${a.internId} `, spaced], [six, dashed], [six.toLowerCase(), a.key], [`PFA IN ${six}`, a.key], [`PFA--IN-${six}`, spaced]]) {
    const r = await browser('192.0.2.30').go('session', 'POST', { internId: id, key });
    assert.equal(r.status, 200, `${JSON.stringify(id)} / ${JSON.stringify(key)}: ${JSON.stringify(r.json)}`);
  }
  assert.equal(I.internIdOf('abc'), 'ABC');
  assert.equal(I.keyOf('12 34-56'), '123456');
});

test('a whole batch signing in from one college network is never stopped; only misses are braked', async () => {
  await batch();
  const people = [];
  for (let i = 0; i < 26; i += 1) people.push(await approved(`Intern ${i}`, `intern${i}@example.com`, `90000${String(10000 + i)}`));
  /* twenty-six sign-ins, all from one address */
  for (const p of people) {
    const r = await browser('203.0.113.50').go('session', 'POST', { email: p.email, mobile: p.mobile, dob: p.dob });
    assert.equal(r.status, 200, JSON.stringify(r.json));
  }
  /* a few typing slips among them still leave everyone in */
  for (let i = 0; i < 5; i += 1) await browser('203.0.113.50').go('session', 'POST', { email: people[i].email, mobile: people[i].mobile, dob: '1990-01-01' });
  assert.equal((await browser('203.0.113.50').go('session', 'POST', { email: people[9].email, mobile: people[9].mobile, dob: people[9].dob })).status, 200);
});

test('the full journey: plan and deadlines, electives, proof with a file, revision, acceptance, privacy between interns', async () => {
  /* a batch whose own plan has electives: the portal still handles a choice */
  await batch(ELECTIVE_PLAN);
  const a = await onboarded('Asha Rao', 'asha@example.com', '9000000001');
  const z = await onboarded('Zoya Khan', 'zoya@example.com', '9000000002');
  /* before the start: the plan is readable, nothing can be sent */
  let me = await a.b.go('me', 'GET');
  assert.equal(me.status, 200);
  assert.equal(me.json.batch.week, 0);
  assert.equal(me.json.progress.need, 8);
  assert.equal(me.json.referral.link, `https://rapid-response.in/r/${a.code}`);
  assert.equal(me.json.referral.connected, false);
  assert.doesNotMatch(JSON.stringify(me.json), /keyHash|scrypt|email|mobile/i, 'nothing private comes back, not even their own email');
  assert.equal((await a.b.go('work', 'POST', { taskKey: 'law', links: ['https://drive.google.com/x'] })).status, 400);

  NOW = at('2026-11-10T06:00:00.000Z'); // week 1
  /* electives: exactly three, from the seven */
  assert.equal((await a.b.go('me', 'POST', { action: 'electives', electives: ['paper', 'talk'] })).status, 400);
  me = await a.b.go('me', 'POST', { action: 'electives', electives: ['paper', 'talk', 'cinekind'] });
  assert.equal(me.status, 200);
  assert.deepEqual(me.json.intern.electives, ['paper', 'talk', 'cinekind']);
  assert.equal((await a.b.go('work', 'POST', { taskKey: 'shelter', links: ['https://x.example/a'] })).status, 400, 'an elective not chosen');

  /* a file, then the proof */
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)]);
  const up = await a.b.go('file', 'POST', { taskKey: 'law', name: 'test-result.png', type: 'image/png', data: png.toString('base64') });
  assert.equal(up.status, 200, JSON.stringify(up.json));
  assert.equal((await a.b.go('file', 'POST', { taskKey: 'law', name: 'x.png', type: 'image/png', data: Buffer.from('not a png').toString('base64') })).status, 415);
  assert.equal((await a.b.go('work', 'POST', { taskKey: 'law', links: ['javascript:alert(1)'] })).status, 400);
  me = await a.b.go('work', 'POST', { taskKey: 'law', links: ['https://drive.google.com/file/law-notes'], note: 'Notes on the four laws.', files: [up.json.file.id] });
  assert.equal(me.status, 200, JSON.stringify(me.json));
  assert.equal(me.json.progress.tasks.find((t) => t.key === 'law').state, 'submitted');
  /* another intern can neither read the file nor use it */
  assert.equal((await z.b.go('file', 'GET', null, { query: { id: up.json.file.id } })).status, 404);
  assert.equal((await z.b.go('work', 'POST', { taskKey: 'law', files: [up.json.file.id] })).status, 400);
  assert.equal((await a.b.go('file', 'GET', null, { query: { id: up.json.file.id } })).status, 200);
  assert.equal((await z.b.go('me', 'GET')).json.works.length, 0, 'Zoya sees only her own work');

  /* review: a revision, then acceptance; the intern is told each time */
  const q = await admin('GET', { query: { queue: 'review' } });
  assert.equal(q.json.queue.length, 1);
  assert.equal(q.json.queue[0].name, 'Asha Rao');
  assert.equal(q.json.queue[0].taskTitle, 'Learn the law');
  assert.equal((await admin('POST', { body: { action: 'review', internId: a.internId, taskKey: 'law', decision: 'revise', feedback: '' } })).status, 400, 'a revision says what to change');
  const rev = await admin('POST', { body: { action: 'review', internId: a.internId, taskKey: 'law', decision: 'revise', feedback: 'Add the PCA Act in your own words.' } });
  assert.equal(rev.status, 200);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'asha@example.com');
  assert.match(sent[0].subject, /Please revise: Learn the law/);
  me = await a.b.go('me', 'GET');
  const w = me.json.works.find((x) => x.taskKey === 'law');
  assert.equal(w.state, 'revise');
  assert.equal(w.feedback, 'Add the PCA Act in your own words.');
  assert.ok(!('by' in w.history[0]), 'the intern does not see which staff member reviewed');
  me = await a.b.go('work', 'POST', { taskKey: 'law', links: ['https://drive.google.com/file/law-notes-2'] });
  assert.equal(me.json.works.find((x) => x.taskKey === 'law').round, 2);
  assert.equal((await admin('POST', { body: { action: 'review', internId: a.internId, taskKey: 'law', decision: 'accept', score: 11 } })).status, 400);
  const acc = await admin('POST', { body: { action: 'review', internId: a.internId, taskKey: 'law', decision: 'accept', score: 8.5, feedback: 'Clear.' } });
  assert.equal(acc.status, 200);
  assert.match(sent[1].subject, /Accepted: Learn the law/);
  me = await a.b.go('me', 'GET');
  assert.equal(me.json.progress.accepted, 1);
  assert.equal(me.json.progress.percent, 13);
  assert.equal(me.json.progress.average, 8.5);
  assert.equal((await a.b.go('work', 'POST', { taskKey: 'law', links: ['https://x.example/'] })).status, 409, 'accepted is final');
  /* audited */
  assert.deepEqual(audits.map((x) => x.action).filter((x) => /work/.test(x)), ['intern-work-revise', 'intern-work-accepted']);
  /* the panel's batch view */
  const view = await admin('GET', { query: { batch: (await S.listBatches(db))[0].batchId } });
  const asha = view.json.interns.find((r) => r.internId === a.internId);
  assert.equal(asha.progress.accepted, 1);
  assert.equal(asha.status, 'active');
});

test('reminders: on each week\'s Sunday, once per intern, only when something is open, logged', async () => {
  const id = await batch();
  const a = await onboarded('Asha Rao', 'asha@example.com', '9000000001');
  const z = await onboarded('Zoya Khan', 'zoya@example.com', '9000000002');
  NOW = at('2026-11-12T06:00:00.000Z');
  /* Asha has done week 1: the quiz marked it (lib/intern-quiz.js) */
  await db.collection('intern_work').doc(S.workId(a.internId, 'law')).set({ internId: a.internId, batchId: id, taskKey: 'law', state: 'accepted', score: 8, reviewedBy: 'quiz', history: [] });
  /* not Sunday: nothing */
  let r = await R.run({ db, nowMs: at('2026-11-14T06:00:00.000Z') });
  assert.deepEqual(r.reminders, []);
  assert.equal(sent.length, 0);
  /* Sunday 15 Nov, 9 am IST */
  const SUN = at('2026-11-15T03:30:00.000Z');
  r = await R.run({ db, nowMs: SUN });
  assert.deepEqual(r.reminders.map((x) => [x.week, x.sent]), [[1, 1]]);
  assert.equal(sent.length, 1, 'Asha sent hers; only Zoya is reminded');
  assert.equal(sent[0].to, 'zoya@example.com');
  assert.match(sent[0].subject, /week 1: 1 still open/);
  assert.match(sent[0].text, /Learn the law \(25-question quiz\)/);
  assert.match(sent[0].text, /Sun 15 Nov, 11:59 pm/);
  /* every later run that Sunday: no second email */
  await R.run({ db, nowMs: SUN + 600000 });
  await R.run({ db, nowMs: SUN + 6 * 3600000 });
  assert.equal(sent.length, 1);
  const log = (await R.logs(db, id))[0];
  assert.equal(log.week, 1);
  assert.equal(log.sent, 1);
  assert.equal(log.nothingOpen, 1);
  /* week 3: the RRT count against its target */
  sent = [];
  await db.collection('interns').doc(z.internId).set({ referral: { registrations: 12, clicks: 300 } }, { merge: true });
  await R.run({ db, nowMs: at('2026-11-29T03:30:00.000Z') });
  const zoya = sent.find((m) => m.to === 'zoya@example.com');
  assert.match(zoya.text, /Bring 50 people onto the RRT: 12 of 50 have registered/);
  assert.match(zoya.text, /Learn the law \(25-question quiz\) \(Overdue\)/);
  /* a closed batch is not reminded */
  sent = [];
  await db.collection('intern_batches').doc(id).set({ status: 'closed' }, { merge: true });
  await R.run({ db, nowMs: at('2026-12-06T03:30:00.000Z') });
  assert.equal(sent.length, 0);
});

test('RRT counts: codes registered with the self-referral hash, only registrations count, withdrawn on revoke', async () => {
  await batch();
  process.env.PFA_RRT_REFERRAL_SECRET = 'a-shared-secret-of-enough-length';
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (/\/referrals\/stats/.test(url)) {
      const codes = decodeURIComponent(/codes=([^&]+)/.exec(url)[1]).split(',');
      return { ok: true, status: 200, text: async () => JSON.stringify({ codes: Object.fromEntries(codes.map((c) => [c, { clicks: 120, storeVisits: 40, firstOpens: 25, registrations: 12 }])) }) };
    }
    return { ok: true, status: 200, text: async () => '{"ok":true}' };
  };
  const a = await onboarded('Asha Rao', 'asha@example.com', '9000000001');
  /* issued while the RRT was unreachable: registered on the refresh */
  const r = await admin('POST', { body: { action: 'referrals' } }, fetchImpl);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const reg = calls.find((c) => /\/referrals\/codes$/.test(c.url));
  assert.equal(reg.init.headers['x-pfa-referral-key'], 'a-shared-secret-of-enough-length');
  const sentBody = JSON.parse(reg.init.body);
  assert.equal(sentBody.code, a.code);
  assert.equal(sentBody.active, true);
  assert.equal(sentBody.ownerMobileHash, I.mobileHash('+91 90000 00001'));
  assert.ok(!reg.init.body.includes('9000000001'), 'the mobile is sent only as a hash');
  const me = await a.b.go('me', 'GET');
  assert.deepEqual([me.json.referral.registrations, me.json.referral.clicks, me.json.referral.storeVisits, me.json.referral.firstOpens], [12, 120, 40, 25]);
  assert.equal(me.json.progress.tasks.find((t) => t.key === 'rrt').count, 12, 'the target counts registrations only');
  /* revoked: the session ends, sign-in refused, the code withdrawn at the RRT */
  calls.length = 0;
  assert.equal((await admin('POST', { body: { action: 'revoke', internId: a.internId, reason: '' } }, fetchImpl)).status, 400);
  assert.equal((await admin('POST', { body: { action: 'revoke', internId: a.internId, reason: 'Left the internship' } }, fetchImpl)).status, 200);
  assert.equal(JSON.parse(calls.find((c) => /\/referrals\/codes$/.test(c.url)).init.body).active, false);
  assert.equal((await a.b.go('me', 'GET')).status, 401);
  assert.equal((await browser('192.0.2.50').go('session', 'POST', { internId: a.internId, key: a.key })).status, 403);
  /* without the secret nothing is sent */
  delete process.env.PFA_RRT_REFERRAL_SECRET;
  calls.length = 0;
  const off = await admin('POST', { body: { action: 'referrals' } }, fetchImpl);
  assert.equal(off.json.result.state, 'not-configured');
  assert.equal(calls.length, 0);
});

test('a new key only after PFA says how it verified the intern; the old key and sessions stop at once', async () => {
  await batch();
  const a = await onboarded('Asha Rao', 'asha@example.com', '9000000001');
  assert.equal((await admin('POST', { body: { action: 'regenerate', internId: a.internId, verifiedHow: 'ok' } })).status, 400);
  const r = await admin('POST', { body: { action: 'regenerate', internId: a.internId, verifiedHow: 'Called 9000000001, the number on her application' } });
  assert.equal(r.status, 200);
  assert.match(sent[0].subject, /new PFA internship access key/);
  assert.equal((await a.b.go('me', 'GET')).status, 401, 'the old session stops');
  assert.equal((await browser('192.0.2.60').go('session', 'POST', { internId: a.internId, key: a.key })).status, 401, 'the old key stops');
  const fresh = await browser('192.0.2.61').go('onboard', 'POST', { token: linkIn(sent[0]) });
  assert.equal(fresh.status, 200);
  assert.notEqual(fresh.json.key, a.key);
  assert.equal((await browser('192.0.2.62').go('session', 'POST', { internId: a.internId, key: fresh.json.key })).status, 200);
  assert.ok(audits.some((x) => x.action === 'intern-new-key' && /Called 9000000001/.test(x.detail)));
});

test('limits: file size and type, files per task, the Firestore fallback asks for a link', async () => {
  await batch();
  const a = await onboarded('Asha Rao', 'asha@example.com', '9000000001');
  NOW = at('2026-11-10T06:00:00.000Z');
  const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(950 * 1024)]);
  const r = await a.b.go('file', 'POST', { taskKey: 'map', name: 'map.jpg', type: 'image/jpeg', data: big.toString('base64') });
  assert.equal(r.status, 507, 'no Storage bucket: a file over 900 KB is refused, with the link alternative');
  assert.match(r.json.message, /as a link/);
  const tooBig = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(I.LIMITS.fileBytes)]);
  assert.equal((await a.b.go('file', 'POST', { taskKey: 'map', name: 'x.jpg', type: 'image/jpeg', data: tooBig.toString('base64') })).status, 413);
  assert.equal((await a.b.go('work', 'POST', { taskKey: 'map', links: Array.from({ length: 7 }, (_, i) => `https://x.example/${i}`) })).status, 400);
  const usage = await admin('GET');
  assert.equal(usage.json.usage.refused, 1);
});

test('wired: routes, rules, the worker, the panel and the page', () => {
  const index = read('api/index.js');
  for (const op of ['onboard', 'session', 'me', 'work', 'file']) assert.match(index, new RegExp(`'intern/${op}': \\(\\) => require\\('\\.\\./lib/routes/intern/portal\\.js'\\)\\.${op}`));
  assert.match(index, /'admin\/internship': \(\) => require\('\.\.\/lib\/routes\/admin\/internship\.js'\)/);
  const rules = read('firestore.rules');
  for (const c of ['intern_batches', 'interns', 'intern_codes', 'intern_onboard', 'intern_sessions', 'intern_work', 'intern_files', 'intern_usage', 'intern_reminders', 'intern_meta']) {
    assert.match(rules, new RegExp(`match /${c}/\\{id\\}\\s+\\{ allow read, write: if false; \\}`), c);
  }
  assert.match(read('lib/routes/caregiver/email-worker.js'), /require\('\.\.\/\.\.\/intern-reminders'\)\.run\(/);
  assert.ok(require('../lib/admin-modules').MODULE_KEYS.includes('internship'));
  const html = read('admin.html');
  assert.match(html, /data-tab="internship"/);
  assert.match(html, /function internshipPane\(/);
  const page = read('intern.html');
  assert.match(page, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(page, /'X-PFA-Intern'\] = '1'/);
  assert.match(page, /history\.replaceState\(null, '', location\.pathname\)/, 'the onboarding secret leaves the address bar');
  assert.doesNotMatch(page, /[–—]/);
  const own = page.slice(page.indexOf("The intern's side of the internship portal"));
  assert.doesNotMatch(own, /localStorage|sessionStorage|document\.cookie/, 'the key and session are never stored by the page');
  assert.match(read('internship.html'), /href="intern\.html"/);
});

/* ---- more time, and reminders by hand (owner, 12 Nov 2026: "there should be
   option to send reminder. we need option to extend timeline", "need all
   kinds of features. enterprise grade") ---------------------------------- */

test('more time: the batch, one intern, one task; every date follows, the intern is told, and each is taken back', async () => {
  const id = await batch();
  const a = await onboarded('Asha Rao', 'asha@example.com', '9000000001');
  const z = await onboarded('Zoya Khan', 'zoya@example.com', '9000000002');
  NOW = at('2026-11-20T06:00:00.000Z'); /* week 2 */
  await again(a); await again(z); /* a session lasts a week */
  /* the batch, 7 days from week 2: a preview changes nothing */
  let r = await admin('POST', { body: { action: 'extend-batch', batchId: id, fromWeek: 2, days: 7, reason: 'Diwali week', note: 'Take the festival week off.', notify: true, preview: true } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.preview, true);
  assert.deepEqual(r.json.rows[0], { label: 'Week 2', value: 'due Sun 29 Nov, 11:59 pm (was Sun 22 Nov)' });
  assert.equal(r.json.endsOn, '2027-01-10');
  assert.equal((await S.getBatch(db, id)).extensions, undefined, 'nothing kept by a preview');
  assert.equal(sent.length, 0);
  /* a reason is needed, and days within reach */
  assert.equal((await admin('POST', { body: { action: 'extend-batch', batchId: id, fromWeek: 2, days: 7, reason: '' } })).status, 400);
  assert.equal((await admin('POST', { body: { action: 'extend-batch', batchId: id, fromWeek: 2, days: 90, reason: 'Too long' } })).status, 400);
  assert.equal((await admin('POST', { body: { action: 'extend-batch', batchId: id, fromWeek: 9, days: 7, reason: 'No such week' } })).status, 400);
  r = await admin('POST', { body: { action: 'extend-batch', batchId: id, fromWeek: 2, days: 7, reason: 'Diwali week', note: 'Take the festival week off.', notify: true } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.endsOn, '2027-01-10');
  assert.deepEqual(sent.map((m) => m.to).sort(), ['asha@example.com', 'zoya@example.com'], 'every active intern told');
  assert.match(sent[0].text, /PFA has given your batch 7 more days, from week 2\./);
  assert.match(sent[0].text, /From PFA: Take the festival week off\./);
  assert.match(sent[0].text, /Week 2: due Sun 29 Nov, 11:59 pm \(was Sun 22 Nov\)/);
  assert.doesNotMatch(sent[0].text, /Diwali week/, 'the reason is PFA\'s own, not in the email');
  assert.ok(audits.some((x) => x.action === 'intern-batch-extended' && /7 days from week 2, now ends 2027-01-10: Diwali week/.test(x.detail)));
  const batchExt = (await S.getBatch(db, id)).extensions[0];
  /* the intern's own dashboard has the new dates, and the week stays week 2 */
  let me = await a.b.go('me', 'GET');
  assert.equal(me.json.batch.weeks[1].dueLabel, 'Sun 29 Nov, 11:59 pm');
  assert.equal(me.json.batch.weeks[0].dueLabel, 'Sun 15 Nov, 11:59 pm', 'weeks before the extension do not move');
  NOW = at('2026-11-25T06:00:00.000Z');
  me = await a.b.go('me', 'GET');
  assert.equal(me.json.batch.week, 2, 'still week 2 after its old due date');
  /* one intern, 5 more days from week 4, on top of the batch */
  sent = [];
  r = await admin('POST', { body: { action: 'extend-intern', internId: z.internId, fromWeek: 4, days: 5, reason: 'Exams', notify: true } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.endsOn, '2027-01-15');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'zoya@example.com');
  const zDash = await z.b.go('me', 'GET');
  assert.equal(zDash.json.batch.weeks[3].dueLabel, 'Fri 18 Dec, 11:59 pm', 'week 4: Sun 6 Dec, +7 batch, +5 her own');
  assert.equal((await a.b.go('me', 'GET')).json.batch.weeks[3].dueLabel, 'Sun 13 Dec, 11:59 pm', 'Asha has only the batch\'s');
  /* one task for Asha: the map, due on a day of PFA's choosing */
  sent = [];
  assert.equal((await admin('POST', { body: { action: 'move-task', internId: a.internId, taskKey: 'map', until: '2026-11-01', reason: 'In the past' } })).status, 400);
  r = await admin('POST', { body: { action: 'move-task', internId: a.internId, taskKey: 'map', until: '2026-12-02', reason: 'Was unwell', notify: true } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.task, r.json.until, r.json.was], ['map', '2026-12-02', '2026-11-29']);
  assert.match(sent[0].text, /Map your district: due Wed 2 Dec, 11:59 pm \(was Sun 29 Nov\)/);
  me = await a.b.go('me', 'GET');
  assert.equal(me.json.batch.tasks.find((t) => t.key === 'map').dueLabel, 'Wed 2 Dec, 11:59 pm');
  assert.equal(me.json.batch.tasks.find((t) => t.key === 'map').moved, true);
  /* the panel shows each intern's calendar */
  const view = await admin('GET', { query: { batch: id } });
  const asha = view.json.interns.find((x) => x.internId === a.internId);
  const zoya = view.json.interns.find((x) => x.internId === z.internId);
  assert.equal(zoya.endsOn, '2027-01-15');
  assert.equal(zoya.extensions[0].days, 5);
  assert.equal(asha.moved[0].taskKey, 'map');
  assert.equal(view.json.batch.extensions[0].reason, 'Diwali week');
  /* taken back: each one counts for nothing from now, and stays in the list */
  assert.equal((await admin('POST', { body: { action: 'undo-time', scope: 'batch', batchId: id, id: batchExt.id, reason: '' } })).status, 400, 'a reason to take it back too');
  r = await admin('POST', { body: { action: 'undo-time', scope: 'batch', batchId: id, id: batchExt.id, reason: 'Given by mistake' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await admin('POST', { body: { action: 'undo-time', scope: 'batch', batchId: id, id: batchExt.id, reason: 'Again' } })).status, 404, 'once');
  r = await admin('POST', { body: { action: 'undo-time', scope: 'task', internId: a.internId, taskKey: 'map', reason: 'Back to the plan' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  me = await a.b.go('me', 'GET');
  assert.equal(me.json.batch.weeks[1].dueLabel, 'Sun 22 Nov, 11:59 pm');
  assert.equal(me.json.batch.tasks.find((t) => t.key === 'map').dueLabel, 'Sun 22 Nov, 11:59 pm');
  const kept = (await S.getBatch(db, id)).extensions[0];
  assert.deepEqual([kept.undone, kept.undoneWhy, kept.undoneBy], [true, 'Given by mistake', 'priya@pfa.test']);
  assert.ok(audits.filter((x) => x.action === 'intern-time-undone').length === 2);
});

test('the Sunday reminder follows each intern\'s own calendar: an extended intern is reminded on their new last day, not the old', async () => {
  const id = await batch();
  const a = await onboarded('Asha Rao', 'asha@example.com', '9000000001');
  await onboarded('Zoya Khan', 'zoya@example.com', '9000000002');
  NOW = at('2026-11-12T06:00:00.000Z');
  assert.equal((await admin('POST', { body: { action: 'extend-intern', internId: a.internId, fromWeek: 1, days: 3, reason: 'Joined late' } })).status, 200);
  sent = [];
  await R.run({ db, nowMs: at('2026-11-15T03:30:00.000Z') });
  assert.deepEqual(sent.map((m) => m.to), ['zoya@example.com'], 'Sunday: only Zoya\'s week ends');
  sent = [];
  await R.run({ db, nowMs: at('2026-11-18T03:30:00.000Z') });
  assert.deepEqual(sent.map((m) => m.to), ['asha@example.com'], 'Wednesday 18 Nov: Asha\'s week 1 ends');
  assert.match(sent[0].text, /Wed 18 Nov, 11:59 pm/);
  await R.run({ db, nowMs: at('2026-11-18T09:30:00.000Z') });
  assert.equal(sent.length, 1, 'once that day');
  const logs = await R.logs(db, id);
  assert.ok(logs.some((l) => l.day === '2026-11-18' && l.sent === 1));
});

test('reminders by hand: one intern, everyone behind, and applications missing a detail; each seen first, held back if just sent', async () => {
  const id = await batch();
  const a = await onboarded('Asha Rao', 'asha@example.com', '9000000001');
  const z = await onboarded('Zoya Khan', 'zoya@example.com', '9000000002');
  NOW = at('2026-11-20T06:00:00.000Z'); /* week 2: the law is overdue for both */
  await db.collection('intern_work').doc(S.workId(a.internId, 'law')).set({ internId: a.internId, batchId: id, taskKey: 'law', state: 'accepted', score: 8, history: [] });
  /* one intern: the preview is the email, word for word */
  let r = await admin('POST', { body: { action: 'remind', internId: z.internId, note: 'Do write if you are stuck.', preview: true } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.to, 'zoya@example.com');
  assert.equal(r.json.subject, 'PFA internship: 2 still open');
  assert.match(r.json.html, /Learn the law/);
  assert.match(r.json.html, /Do write if you are stuck\./);
  assert.equal(sent.length, 0);
  assert.equal((await admin('POST', { body: { action: 'remind', internId: z.internId, note: 'Do write if you are stuck.', token: 'made-up' } })).status, 409, 'nothing goes that was not seen');
  r = await admin('POST', { body: { action: 'remind', internId: z.internId, note: 'Do write if you are stuck.', token: r.json.token } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /Learn the law \(25-question quiz\) \(Overdue, due Sun 15 Nov, 11:59 pm\)/);
  assert.match(sent[0].text, /Map your district \(1 district\) \(Due Sun 22 Nov, due Sun 22 Nov, 11:59 pm\)/);
  assert.ok(audits.some((x) => x.action === 'intern-reminded' && x.subject === z.internId));
  /* again within 12 hours: held back, and says when, unless sent anyway */
  let pre = await admin('POST', { body: { action: 'remind', internId: z.internId, preview: true } });
  assert.equal(pre.json.held, true);
  assert.equal(pre.json.last.by, 'priya@pfa.test');
  assert.equal((await admin('POST', { body: { action: 'remind', internId: z.internId, token: pre.json.token } })).status, 409);
  assert.equal((await admin('POST', { body: { action: 'remind', internId: z.internId, token: pre.json.token, force: true } })).status, 200);
  /* everyone behind: Asha has the map open, Zoya was just reminded */
  sent = [];
  pre = await admin('POST', { body: { action: 'remind-behind', batchId: id, preview: true } });
  assert.equal(pre.status, 200, JSON.stringify(pre.json));
  assert.deepEqual(pre.json.interns.map((x) => [x.name, x.items, Boolean(x.skip)]).sort(), [['Asha Rao', 1, false], ['Zoya Khan', 2, true]]);
  r = await admin('POST', { body: { action: 'remind-behind', batchId: id, token: pre.json.token } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.sent, r.json.held], [1, 1]);
  assert.deepEqual(sent.map((m) => m.to), ['asha@example.com']);
  const hand = (await R.logs(db, id)).filter((l) => l.kind === 'hand');
  assert.ok(hand.length >= 2, 'the hand reminders are in the batch\'s log');
  /* applications missing a detail: asked again, each once a day */
  application('PFA-VI-2026-00031', 'Ravi Kumar', 'ravi@example.com', '9000000031', '');
  application('PFA-VI-2026-00032', 'Mira Shah', '', '9000000032', '2003-03-03');
  sent = [];
  pre = await admin('POST', { body: { action: 'ask-missing', preview: true } });
  assert.equal(pre.status, 200, JSON.stringify(pre.json));
  assert.deepEqual(pre.json.applications.map((x) => [x.reference, x.skip]).sort(), [['PFA-VI-2026-00031', ''], ['PFA-VI-2026-00032', 'no email address to write to']]);
  r = await admin('POST', { body: { action: 'ask-missing', token: pre.json.token } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.asked, r.json.skipped], [1, 1]);
  assert.deepEqual(sent.map((m) => m.to), ['ravi@example.com']);
  const again = await admin('POST', { body: { action: 'ask-missing', preview: true } });
  assert.equal(again.json.applications.find((x) => x.reference === 'PFA-VI-2026-00031').skip, 'already asked today');
  const apps = await admin('GET', { query: { applications: '1' } });
  assert.equal(apps.json.applications.find((x) => x.reference === 'PFA-VI-2026-00031').asks, 1);
});

test('every intern in one view, from every batch; reminders to everyone behind in every batch, or to the ones ticked', async () => {
  /* owner, 29 Nov 2026: "make this all in 1 view. instead of week by week.
     make it easy to remind all at once or 1 by 1..", "let there be filters by batch etc.." */
  const nov = await batch();
  const a = await onboarded('Asha Rao', 'asha@example.com', '9000000001');
  const z = await onboarded('Zoya Khan', 'zoya@example.com', '9000000002');
  const dec = (await admin('POST', { body: { action: 'batch-save', name: 'Second batch', startDate: START } })).json.batch.batchId;
  assert.notEqual(dec, nov);
  await db.collection('interns').doc(z.internId).set({ batchId: dec }, { merge: true });
  await db.collection('interns').doc('PFA-IN-NEWABC').set({ internId: 'PFA-IN-NEWABC', name: 'Nisha Rao', email: 'nisha@example.com', status: 'invited', batchId: nov, createdAt: '2026-11-10T06:00:00.000Z' });
  NOW = at('2026-11-20T06:00:00.000Z');
  const all = await admin('GET', { query: { roster: '1' } });
  assert.equal(all.status, 200, JSON.stringify(all.json));
  assert.deepEqual(all.json.interns.map((r) => [r.name, r.batchId]).sort(), [['Asha Rao', nov], ['Nisha Rao', nov], ['Zoya Khan', dec]]);
  assert.equal(all.json.batches.length, 2);
  const asha = all.json.interns.find((r) => r.name === 'Asha Rao');
  assert.ok(asha.open >= 1 && asha.overdue >= 1, 'Asha is behind: the law was due last Sunday');
  assert.equal(all.json.interns.find((r) => r.name === 'Nisha Rao').open, 0, 'not signed in: nothing counted open');
  assert.ok(asha.week >= 1 && asha.target === 50);
  /* the ones ticked, from two batches: one has nothing to remind of, and is shown and never sent to */
  sent = [];
  let pre = await admin('POST', { body: { action: 'remind-behind', internIds: [z.internId, 'PFA-IN-NEWABC'], preview: true } });
  assert.equal(pre.status, 200, JSON.stringify(pre.json));
  assert.deepEqual(pre.json.interns.map((x) => [x.name, x.batch, x.never]).sort(), [['Nisha Rao', 'November 2026', 'not signed in yet'], ['Zoya Khan', 'Second batch', '']]);
  let r = await admin('POST', { body: { action: 'remind-behind', internIds: [z.internId, 'PFA-IN-NEWABC'], token: pre.json.token, force: true } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.sent, r.json.skipped], [1, 1]);
  assert.deepEqual(sent.map((m) => m.to), ['zoya@example.com'], 'sent anyway never reaches one with nothing open');
  assert.ok(audits.some((x) => x.action === 'intern-batch-reminded' && x.subject === '2 chosen'));
  assert.ok((await R.logs(db, dec)).some((l) => l.kind === 'hand' && l.sent === 1), 'kept in the log of the batch it went to');
  /* everyone behind, every open batch: Zoya was reminded a moment ago, so held back */
  sent = [];
  pre = await admin('POST', { body: { action: 'remind-behind', batchId: 'all', preview: true } });
  assert.deepEqual(pre.json.interns.map((x) => [x.name, Boolean(x.skip)]).sort(), [['Asha Rao', false], ['Zoya Khan', true]]);
  r = await admin('POST', { body: { action: 'remind-behind', batchId: 'all', token: pre.json.token } });
  assert.deepEqual([r.json.sent, r.json.held], [1, 1]);
  assert.deepEqual(sent.map((m) => m.to), ['asha@example.com']);
  /* a closed batch is left out of everyone behind */
  await db.collection('intern_batches').doc(nov).set({ status: 'closed' }, { merge: true });
  pre = await admin('POST', { body: { action: 'remind-behind', batchId: 'all', preview: true } });
  assert.deepEqual(pre.json.interns.map((x) => x.name), ['Zoya Khan']);
  /* the panel: one list with filters and ticks, no batch dropdown above it */
  const list = read('assets/admin-intern-list.js');
  for (const bit of ['All batches', 'Behind: something overdue', 'Remind everyone behind', 'Remind the chosen', 'data-il-all', 'data-il-pick']) assert.ok(list.includes(bit), bit);
  assert.doesNotMatch(list, /[\u2013\u2014]/, 'no long dash');
  const html = read('admin.html');
  assert.match(html, /<script src="assets\/admin-intern-list\.js"><\/script>/);
  assert.match(html, /window\.PFAInternList\.draw\(ip\.all, ip\)/);
  assert.match(html, /internship\?roster=1/);
  assert.match(read('scripts/build-firebase.js'), /'assets\/admin-intern-list\.js'/);
  assert.match(read('assets/admin-intern-time.js'), /internIds: st\.ids/);
});

test('more time is previewed before a reason is typed, with the email; saving still needs the reason; the panel has the controls', async () => {
  const id = await batch();
  const a = await onboarded('Asha Rao', 'asha@example.com', '9000000001');
  NOW = at('2026-11-12T06:00:00.000Z');
  for (const body of [{ action: 'extend-batch', batchId: id, fromWeek: 1, days: 3 }, { action: 'extend-intern', internId: a.internId, fromWeek: 1, days: 3 }, { action: 'move-task', internId: a.internId, taskKey: 'map', until: '2026-11-27' }]) {
    const pre = await admin('POST', { body: Object.assign({ preview: true, note: 'A line.' }, body) });
    assert.equal(pre.status, 200, JSON.stringify(pre.json));
    assert.ok(pre.json.rows.length >= 1);
    assert.match(pre.json.email.subject, /more time/);
    assert.match(pre.json.email.html, /A line\./);
    assert.equal((await admin('POST', { body })).status, 400, `${body.action} needs a reason to save`);
  }
  assert.equal(sent.length, 0);
  const js = read('assets/admin-intern-time.js');
  assert.doesNotMatch(js, /[\u2013\u2014]/, 'no long dash');
  for (const a2 of ['remind', 'remind-behind', 'ask-missing', 'extend-batch', 'extend-intern', 'move-task', 'undo-time']) assert.match(js, new RegExp(`action: '${a2}'`), a2);
  const html = read('admin.html');
  assert.match(html, /<script src="assets\/admin-intern-time\.js"><\/script>/);
  /* the rows and their Remind and More time are drawn by assets/admin-intern-list.js since 29 Nov 2026 */
  assert.match(read('assets/admin-intern-list.js'), /\(T \? T\.acts\(r\) : ''\)/);
  assert.match(html, /window\.PFAInternTime\.askAll\(ip\.apps\)/);
  assert.ok(fs.statSync(path.join(ROOT, 'admin.html')).size < 409600, 'the panel stays under its ceiling');
  assert.match(read('scripts/build-firebase.js'), /'assets\/admin-intern-time\.js'/);
});
