'use strict';

/* Owner, 25 Dec 2026, of two cruelty reports from one person listed as two
   tickets: "why do these come as 2 sep tickets. can you build a smart
   logic". The same incident from the same person is one case; two different
   animals from one person stay two; anything doubtful is left for a person
   to decide, and can always be undone. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { memoryFirestore } = require('./_memory-firestore');
const firebase = require('../lib/firebase');
const S = require('../lib/submissions');
const SAME = require('../lib/same-case');
const { createHandler } = require('../lib/routes/pfa-submissions')._private;
const { createHandler: createCase } = require('../lib/routes/admin/case')._private;
const { PLACE } = require('./_place');

const HOUR = 36e5;
const T0 = Date.UTC(2026, 11, 24, 6, 0);
const WHO = { name: 'Kaushal Kumar', mobile: '9876543210', email: 'kaushal@example.com' };
const DOG = Object.assign({}, WHO, { animal: 'Dog', urgency: 'Ongoing', address: 'Gali 4, Shiv Vihar, near Hanuman Mandir', district: 'North East Delhi', state: 'Delhi', pincode: '110094',
  what: 'My neighbour beats a street dog with a stick every morning and has stopped people feeding it.' });
const rec = (fields, at, extra) => Object.assign({ kind: 'PFA-CR', status: 'new', fields: Object.assign({}, DOG, fields), receivedAtMs: T0 + at }, extra || {});
const cmp = (fields, gap, extra, first) => SAME.compare(rec(fields, gap, extra), rec(first || {}, 0, extra && extra.first));

function call(handler, { method = 'POST', body, query = {} }) {
  return new Promise((resolve, reject) => {
    const out = { statusCode: 200 };
    const response = { get statusCode() { return out.statusCode; }, set statusCode(v) { out.statusCode = v; }, setHeader() {},
      end(raw) { try { out.json = JSON.parse(String(raw)); } catch (_) { out.json = null; } resolve(out); } };
    Promise.resolve(handler({ method, url: '/api', query, body, socket: { remoteAddress: '198.51.100.7' }, headers: { host: 'pfa.test', 'content-type': 'application/json' } }, response)).catch(reject);
  });
}
const photo = (n) => 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.alloc(64, n)]).toString('base64');

function world() {
  const db = memoryFirestore(); firebase._setDbForTests(db);
  let at = T0; const mails = [];
  const intake = createHandler({ getDb: () => db, deliver: async (m) => { mails.push(m); return { providerId: 'p' }; }, isConfigured: () => true, smtpConfigured: () => false, now: () => at, queue: null });
  const panel = createCase({ getDb: () => db, fieldValue: firebase.fieldValue, requireAdmin: async () => ({ uid: 'u', email: 'staff@pfa.org' }), deliver: async () => ({}), isConfigured: () => true, now: () => at, queue: null });
  return {
    db, mails,
    async send(fields, after, photos) {
      at = T0 + (after || 0);
      const r = await call(intake, { body: { kind: 'PFA-CR', data: Object.assign({}, PLACE, DOG, fields), photos, page: 'report.html' } });
      assert.equal(r.statusCode, 200, JSON.stringify(r.json));
      return r.json.reference;
    },
    doc: async (ref) => (await db.collection('submissions').doc(ref).get()).data(),
    act: (reference, action, other) => call(panel, { body: { reference, action, other, status: 'handled', text: 'x' } }),
    open: async (reference) => (await call(panel, { method: 'GET', query: { reference } })).json.case,
    track: async (reference) => (await call(intake, { method: 'GET', query: { reference, contact: WHO.email } })).json
  };
}

test.beforeEach(() => { S.resetForTests(); SAME._reset(); process.env.PFA_SUBMISSIONS_INBOX = 'office@pfa.test'; });
test.after(() => { delete process.env.PFA_SUBMISSIONS_INBOX; firebase._setDbForTests(null); });

test('the same incident is known by its words, its place, its timing or a photograph', () => {
  assert.equal(cmp({}, HOUR), 'same', 'word for word');
  assert.equal(cmp({ what: 'A street dog is beaten with a stick by my neighbour. He beats it every morning. Please send someone.' }, 5 * HOUR), 'same', 'said again in other words');
  assert.equal(cmp({ what: 'Photos not going' }, 0.1 * HOUR), 'same', 'a few words, minutes later, the same address');
  assert.equal(cmp({ what: 'He is doing it again', address: 'Shiv Vihar' }, HOUR * 100, { photoKeys: ['k'], first: { photoKeys: ['k'] } }), 'same', 'the same photograph');
  const hindi = { what: 'पड़ोसी रोज सुबह गली के कुत्ते को डंडे से मारता है' };
  assert.equal(cmp({ what: 'पड़ोसी गली के कुत्ते को रोज डंडे से मारता है, मदद करें' }, 2 * HOUR, null, hindi), 'same', 'in Hindi');
});

test('two different incidents are never made one, and a doubtful pair is only suggested', () => {
  assert.equal(cmp({ animal: 'Cow or buffalo', what: 'A cow was hit by a truck and is lying on the road bleeding.' }, HOUR), 'none', 'another animal');
  assert.equal(cmp({ pincode: '122001', address: 'Sector 29, Gurugram', what: 'A dog has been locked on a balcony without water for days.' }, HOUR), 'none', 'another place');
  assert.equal(cmp({ pincode: '122001', address: 'Sector 29, Gurugram' }, HOUR), 'maybe', 'the same words from another place');
  assert.equal(cmp({ what: 'Puppies were thrown into the drain last night by unknown boys on a motorcycle.' }, 30 * HOUR), 'maybe', 'the same address, something else happening');
  assert.equal(cmp({ accused: 'Ramesh the shopkeeper' }, HOUR, null, { accused: 'Suresh next door' , what: DOG.what + ' Again.' }), 'maybe', 'another person named');
  assert.equal(cmp({}, 8 * 24 * HOUR), 'none', 'more than a week apart');
});

test('sent twice: one case, with everything from both, one count, and the inbox still gets both in full', async () => {
  const w = world();
  const a = await w.send({}, 0, [photo(1), photo(2)]);
  const b = await w.send({ what: DOG.what + ' Today he used an iron rod.' }, HOUR);
  const first = await w.doc(a); const second = await w.doc(b);
  assert.equal(second.status, 'joined'); assert.equal(second.sameAs, a); assert.deepEqual(first.joined, [b]);
  assert.equal(first.status, 'new');
  assert.match(second.fields.what, /iron rod/, 'nothing they wrote is changed');
  const c = await w.open(a);
  assert.equal(c.same.parts[0].reference, b); assert.match(c.same.parts[0].fields.what, /iron rod/);
  assert.equal(c.same.parts[0].fields.name, undefined, 'only what it adds');
  /* the list and the tiles */
  const { scanSubmissions, segmentsOf } = require('../lib/routes/admin/records');
  const list = await scanSubmissions(w.db, { kind: '', status: '', cursor: null, limit: 50 });
  assert.deepEqual(list.rows.map((r) => r.reference), [a]); assert.deepEqual(list.rows[0].joined, [b]);
  assert.equal((await segmentsOf(w.db)).find((s) => s.kind === 'PFA-CR').waiting, 1);
  const report = await require('../lib/cruelty-report-read').collect(w.db, '2026-12');
  assert.equal(report.rows.length, 1); assert.equal(report.leftOut.joined, 1);
  /* the inbox */
  const office = w.mails.filter((m) => JSON.stringify(m.to || '').includes('office@pfa.test') && JSON.stringify(m).includes(b));
  assert.ok(office.length, 'the second report was sent on'); 
  const read = require('../lib/caregiver-mail').render('submission_forward', Object.assign({ simple: true }, office[0].payload));
  for (const body of [read.html, read.text]) { assert.match(body, new RegExp('already reported this as ' + a)); assert.match(body, /iron rod/); }
});

test('a joined report is worked in the case it is part of, and its own number follows that case', async () => {
  const w = world();
  const a = await w.send({}, 0); const b = await w.send({}, HOUR);
  for (const action of ['note', 'status', 'assign', 'reply']) assert.equal((await w.act(b, action)).json.code, 'JOINED', action);
  assert.equal((await w.act(a, 'status')).statusCode, 200);
  const t = await w.track(b);
  assert.equal(t.reference, b); assert.equal(t.status, 'handled');
  /* an email back about the second report lands on the case */
  const second = await w.doc(b);
  const mail = require('../lib/inbound-mail').matchThread;
  const got = await mail(w.db, { inReplyTo: [], references: [], subject: `Re: ${b}`, from: WHO.email }, []);
  assert.equal(got.reference, a); assert.equal(got.threadId, (await w.doc(a)).threadId); assert.notEqual(got.threadId, second.threadId);
});

test('a case already closed is not reopened or buried under: the new report stays a ticket of its own', async () => {
  const w = world();
  const a = await w.send({}, 0); await w.act(a, 'status');
  const b = await w.send({}, 24 * HOUR);
  assert.equal((await w.doc(b)).status, 'new'); assert.deepEqual((await w.doc(b)).maybeSame, [a]);
  assert.equal((await w.act(b, 'join', a)).json.code, 'FIRST_CLOSED');
});

test('staff can separate what was joined, join what was suggested, or say they are not the same, for good', async () => {
  const w = world();
  const a = await w.send({}, 0); const b = await w.send({}, HOUR);
  assert.equal((await w.act(b, 'separate')).statusCode, 200);
  assert.equal((await w.doc(b)).status, 'new'); assert.deepEqual((await w.doc(a)).joined, []);
  SAME._reset(); await SAME.markOnce(w.db);
  assert.equal((await w.doc(b)).status, 'new', 'never joined again by itself');
  const c = await w.send({ what: 'Puppies were thrown into the drain last night by boys on a motorcycle.' }, 30 * HOUR);
  assert.ok((await w.doc(c)).maybeSame.includes(a));
  assert.equal((await w.act(a, 'join', c)).json.first, a, 'the earlier one is the case, whichever was open');
  assert.equal((await w.doc(c)).status, 'joined');
  await w.act(c, 'separate');
  const d = await w.send({ what: 'A horse cart driver whipped his dog outside the school gate and shouted.' }, 40 * HOUR);
  const with_ = (await w.doc(d)).maybeSame[0];
  await w.act(d, 'not-same', with_);
  assert.ok(!(await w.doc(d)).maybeSame.includes(with_)); assert.ok(!((await w.doc(with_)).maybeSame || []).includes(d));
});

test('another person, or a case someone has begun work on, is never joined by the site', async () => {
  const w = world();
  const a = await w.send({}, 0);
  const b = await w.send({ name: 'Meena', mobile: '9123456780', email: 'meena@example.com' }, HOUR);
  assert.equal((await w.doc(b)).status, 'new');
  assert.equal((await w.act(b, 'join', a)).json.code, 'OTHER_PERSON');
});

test('kept confidential if either report asked for it', async () => {
  const w = world();
  const a = await w.send({}, 0); const b = await w.send({ confidential: 'Yes' }, HOUR);
  assert.equal((await w.open(a)).fields.confidential, 'Yes');
  assert.equal((await w.doc(a)).fields.confidential, undefined, 'the sender\'s own words are never changed');
  await w.act(b, 'separate');
  assert.equal((await w.open(a)).fields.confidential, undefined);
});

test('reports already on file are joined once: Kaushal\'s two and Sandhya\'s two', async () => {
  const db = memoryFirestore(); firebase._setDbForTests(db);
  const put = (ref, fields, at, extra) => db.collection('submissions').doc(ref).set(Object.assign(rec(fields, at, extra), { reference: ref, contactKeys: S.contactKeysFor(Object.assign({}, DOG, fields)) }));
  const sandhya = { name: 'Sandhya', email: 's@example.com', mobile: '9811111111', address: 'B 12 Lajpat Nagar', pincode: '110024' };
  await put('PFA-CR-2026-00245', {}, 0, { attachments: 0 });
  await put('PFA-CR-2026-00246', { what: DOG.what + ' Please help.' }, 0.2 * HOUR);
  await put('PFA-CR-2026-00248', sandhya, 27 * HOUR, { status: 'in-progress' });
  await put('PFA-CR-2026-00249', sandhya, 27.02 * HOUR);
  await put('PFA-CR-2026-00250', { animal: 'Bird', what: 'Parrots are sold in cages at the weekly market.' }, 28 * HOUR);
  assert.equal(await SAME.markOnce(db), 2);
  const get = async (r) => (await db.collection('submissions').doc(r).get()).data();
  assert.equal((await get('PFA-CR-2026-00246')).sameAs, 'PFA-CR-2026-00245');
  assert.equal((await get('PFA-CR-2026-00249')).sameAs, 'PFA-CR-2026-00248');
  assert.equal((await get('PFA-CR-2026-00248')).status, 'in-progress');
  assert.equal((await get('PFA-CR-2026-00250')).status, 'new');
  SAME._reset(); assert.equal(await SAME.markOnce(db), 0, 'once');
});

test('the panel carries it', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  assert.match(read('admin.html'), /data-same=/); assert.match(read('admin.html'), /assets\/admin-same-case\.js/);
  assert.match(read('scripts/build-firebase.js'), /assets\/admin-same-case\.js/);
});

/* Owner, 27 Dec 2026, of two job applications from one advocate for two
   posts, both New: "i told u to find a way to know that the 2 are the same" */
const { JSDOM } = require('jsdom');
const J = (fields) => Object.assign({}, PLACE, { name: 'Advocate Asha Rao', email: 'asha@example.com', mobile: '9811111111', background: 'Ten years at the bar, and two dogs.', pfaMember: 'No' }, fields);
async function file(w, kind, data, after, status = 200) {
  w.at(T0 + after);
  const r = await call(w.intake, { body: { kind, data, page: 'x.html' } });
  assert.equal(r.statusCode, status, JSON.stringify(r.json));
  return r.json.reference;
}
function office() {
  const db = memoryFirestore(); firebase._setDbForTests(db);
  let now = T0; const mails = [];
  const intake = createHandler({ getDb: () => db, deliver: async (m) => { mails.push(m); return { providerId: 'p' }; }, isConfigured: () => true, smtpConfigured: () => false, now: () => now, queue: null });
  const panel = createCase({ getDb: () => db, fieldValue: firebase.fieldValue, requireAdmin: async () => ({ uid: 'u', email: 'staff@pfa.org' }), deliver: async () => ({}), isConfigured: () => true, now: () => now, queue: null });
  return { db, mails, intake, panel, at: (t) => { now = t; }, doc: async (ref) => (await db.collection('submissions').doc(ref).get()).data() };
}
const posted = { roleId: 'cruelty-response-coordinator' };

test('one job applicant is one ticket, whichever posts they apply for, and the ticket names every post', async () => {
  const w = office();
  const a = await file(w, 'PFA-J', J(posted), 0);
  const b = await file(w, 'PFA-J', J({ roleId: 'social-media-fundraising' }), 0.2 * HOUR);
  const c = await file(w, 'PFA-J', J(posted), HOUR);
  assert.equal((await w.doc(b)).sameAs, a); assert.equal((await w.doc(c)).sameAs, a);
  const { scanSubmissions } = require('../lib/routes/admin/records');
  const { rows } = await scanSubmissions(w.db, { kind: 'PFA-J', status: '', cursor: null, limit: 50 });
  assert.deepEqual(rows.map((r) => r.reference), [a]);
  assert.deepEqual(rows[0].posts, ['cruelty-response-coordinator', 'social-media-fundraising']);
  const open = (await call(w.panel, { method: 'GET', query: { reference: a } })).json.case;
  assert.deepEqual(open.same.posts, ['Cruelty Response Coordinator', 'Social Media and Fundraising']);
  assert.equal(open.same.parts.find((p) => p.reference === b).fields.roleId, 'Social Media and Fundraising');
  await call(w.panel, { body: { reference: b, action: 'separate' } });
  assert.deepEqual(SAME.postsOf(await w.doc(a)), ['cruelty-response-coordinator'], 'separated, its post goes with it');
  assert.equal((await w.doc(b)).status, 'new');
});

test('two people on one mobile, or a unit in another district, are not made one: staff are asked', async () => {
  const w = office();
  const a = await file(w, 'PFA-J', J(posted), 0);
  const b = await file(w, 'PFA-J', J(Object.assign({ name: 'Vikram Shetty', email: 'vikram@example.com' }, posted)), HOUR);
  assert.equal((await w.doc(b)).status, 'new'); assert.deepEqual((await w.doc(b)).maybeSame, [a]);
  const unit = (d, at) => ({ kind: 'PFA-U', receivedAtMs: at, fields: { name: 'Asha Rao', unitDistrict: d } });
  assert.equal(SAME.compareForms(unit('Udupi', 2), unit('Mangaluru', 1)), 'maybe');
  assert.equal(SAME.compareForms(unit('Udupi', 2), unit('Udupi', 1)), 'same');
});

test('any other form joins only when it says the same thing again; what is paid for is never judged', () => {
  const q = (question, at, extra) => ({ kind: 'PFA-Q', receivedAtMs: at, fields: Object.assign({ name: 'Asha Rao', topic: 'Animal law', question }, extra) });
  const said = 'My society has banned feeding the street dogs at our gate. Is that allowed under the law?';
  assert.equal(SAME.compareForms(q(said, 2), q(said, 1)), 'same');
  assert.equal(SAME.compareForms(q(said + ' Please reply.', 2), q(said, 1)), 'same');
  assert.equal(SAME.compareForms(q('Where can I get my dog vaccinated near Udupi this week?', 2), q(said, 1)), 'none');
  assert.equal(SAME.compareForms(q(said, 2, { topic: 'Adoption' }), q(said, 1)), 'none');
  assert.equal(SAME.compareForms(q(said, 9 * 24 * HOUR), q(said, 1)), 'none');
  for (const kind of ['PFA-CG', 'PFA-MEM', 'PFA-DON', 'PFA-SHP', 'PFA-MED', 'PFA-C', 'PFA-VI', 'PFA-VP']) assert.equal(SAME.handles(kind), false, kind);
});

test('the sender is told by email only at the address the first one came from', async () => {
  const w = office();
  const a = await file(w, 'PFA-J', J(posted), 0);
  const told = (ref) => w.mails.find((m) => m.template === 'submission_received' && m.payload.reference === ref);
  const b = await file(w, 'PFA-J', J(posted), HOUR);
  const letter = require('../lib/caregiver-mail').render('submission_received', told(b).payload);
  for (const x of [letter.html, letter.text]) assert.match(x, new RegExp(`You have already sent ${a}`));
  /* someone else typing her number learns nothing */
  const c = await file(w, 'PFA-J', J(Object.assign({ email: 'other@example.com' }, posted)), 2 * HOUR);
  assert.equal(told(c).payload.again, '');
});

test('applications already on file for two posts are joined once', async () => {
  const w = office();
  const put = (ref, fields, at) => w.db.collection('submissions').doc(ref).set({ reference: ref, kind: 'PFA-J', status: 'new', fields, contactKeys: S.contactKeysFor(fields), receivedAtMs: T0 + at });
  await put('PFA-J-2026-00078', J(posted), 0); await put('PFA-J-2026-00079', J({ roleId: 'veterinary-team' }), HOUR);
  /* the first version of the check had already run */
  await w.db.collection('siteMeta').doc('sameCases').set({ version: 1 });
  assert.equal(await SAME.markOnce(w.db), 1);
  assert.equal((await w.doc('PFA-J-2026-00079')).sameAs, 'PFA-J-2026-00078');
});

test('the form tells a person they already sent it, on their own device and only with the same email or mobile', async () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const dom = new JSDOM('<body><form id="f"><input type="email" value="asha@example.com"><input type="tel" value="98111 11111"><button type="submit">Send</button></form></body>', { runScripts: 'outside-only', url: 'https://pfa.test/careers.html' });
  const w = dom.window; const asked = [];
  w.fetch = async (u) => { asked.push(u); return { ok: true, json: async () => ({ ok: true, reference: 'PFA-J-2026-00078' }) }; };
  w.eval(read('pfa-forms.js'));
  const notes = []; w.PFAPreview = { confirm: async (f, o) => { notes.push(o.note); return true; } };
  const form = w.document.getElementById('f');
  await w.PFAForms.preview(form); assert.equal(notes[0], '');
  await w.PFAForms.submit('PFA-J', { email: 'asha@example.com', mobile: '+91 98111 11111' });
  await w.PFAForms.preview(form); assert.match(notes[1], /^You already sent this form on .*PFA-J-2026-00078/);
  form.querySelector('[type=email]').value = 'someone@example.com'; form.querySelector('[type=tel]').value = '9000000000';
  await w.PFAForms.preview(form); assert.equal(notes[2], '', 'the next person on a shared phone is told nothing');
  assert.doesNotMatch(w.localStorage.getItem('pfa:sent'), /asha|98111/, 'no contact is kept');
  assert.equal(asked.length, 1, 'nothing is asked of the server');
});
