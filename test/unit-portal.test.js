'use strict';

/* The unit portal end to end (owner, 29 Nov 2026: "an enterprise-grade admin
   portal with individual logins for each PFA unit ... Whenever a new unit is
   added, the system should automatically create its account and send secure
   login setup instructions directly to its authorised representative").

   The real route handlers over an in-memory Firestore, a stand-in for
   Firebase Auth, a mail stand-in that records what went where, and a file
   store in memory. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { memoryFirestore } = require('./_memory-firestore');

const ROOT = path.join(__dirname, '..');
const UNITS = require('../lib/unit-portal');
const ACCOUNTS = require('../lib/unit-accounts');
const REPORT = require('../lib/unit-report');
const UAUTH = require('../lib/unit-auth');

const NOW = Date.parse('2026-11-29T06:00:00Z'); // a Sunday, 11:30 am in India

function fakeAuth() {
  const users = new Map(); let n = 0;
  const byEmail = (e) => [...users.values()].find((u) => u.email === e);
  return {
    users,
    async getUserByEmail(e) { const u = byEmail(e); if (!u) { const err = new Error('no user record'); err.code = 'auth/user-not-found'; throw err; } return u; },
    async createUser(o) { n += 1; const u = Object.assign({ uid: 'u' + n, customClaims: {}, disabled: false }, o); users.set(u.uid, u); return u; },
    async getUser(uid) { const u = users.get(uid); if (!u) throw new Error('no user record'); return u; },
    async setCustomUserClaims(uid, c) { users.get(uid).customClaims = c; },
    async updateUser(uid, p) { Object.assign(users.get(uid), p); return users.get(uid); },
    async revokeRefreshTokens(uid) { users.get(uid).revoked = (users.get(uid).revoked || 0) + 1; }
  };
}
function fakeMail(on) {
  const sent = [];
  return { sent, isConfigured: () => on !== false, async deliver(m) { sent.push(m); return { ok: true }; } };
}
const files = new Map();
UNITS._setFiles({ async put(p, bytes, type) { files.set(p, bytes); return { path: p, type }; }, async read(doc) { return files.get(doc.path) || null; } });

function call(handler, method, body, opts) {
  const o = opts || {};
  return new Promise((resolve) => {
    const headers = Object.assign({ authorization: 'Bearer ' + (o.token || 'x') }, o.headers || {});
    const req = { method, headers, url: o.url || '/', query: o.query || {}, body: body || undefined, socket: { remoteAddress: '10.0.0.' + (o.ip || 1) } };
    const res = {
      statusCode: 200, _h: {}, setHeader(k, v) { this._h[k.toLowerCase()] = v; }, getHeader(k) { return this._h[k.toLowerCase()]; },
      end(data) { let json = null; try { json = JSON.parse(String(data)); } catch (_) { /* a file */ } resolve({ status: this.statusCode, json, raw: data, headers: this._h }); }
    };
    handler(req, res);
  });
}

/* who is signed in: the token names the user, the claims are theirs */
function signedIn(auth) {
  UAUTH._clear();
  UAUTH.verify = async (req) => {
    const uid = String(req.headers.authorization || '').replace('Bearer ', '');
    const u = auth.users.get(uid);
    if (!u || u.disabled) return null;
    return { uid, email: u.email, name: u.displayName || '', claims: u.customClaims || {} };
  };
}

function world(opts) {
  const db = memoryFirestore();
  const auth = fakeAuth();
  const mail = fakeMail(opts && opts.mailOff ? false : true);
  signedIn(auth);
  const deps = { getDb: () => db, getAuth: () => auth, mail, now: () => NOW };
  const admin = require('../lib/routes/admin/units').createHandler(Object.assign({}, deps, { requireAdmin: async () => ({ uid: 'hq1', email: 'hq@pfa.test', name: 'HQ', role: 'super' }) }));
  const portal = require('../lib/routes/unit/portal').createHandler(deps);
  const setup = require('../lib/routes/unit/setup').createHandler(deps);
  const photo = require('../lib/routes/unit/photo').createHandler(deps);
  return { db, auth, mail, admin, portal, setup, photo };
}

async function addKhamgaon(w) {
  return call(w.admin, 'POST', { action: 'add', slug: 'khamgaon', city: 'Khamgaon', state: 'Maharashtra', district: 'Buldhana', repName: 'Sunita Ailani', repEmail: 'ailanisunita84@gmail.com', repPhone: '9423118333', email: 'ailanisunita84@gmail.com' });
}
const tokenOf = (link) => /#setup=([A-Za-z0-9_-]+)/.exec(link)[1];

test('adding a unit makes its portal and its lead\'s login, and emails the lead a setup link at once', async () => {
  const w = world();
  const r = await addKhamgaon(w);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.code, 'KHA');
  assert.equal(r.json.invite.sent, true);
  const unit = await UNITS.getUnit(w.db, 'khamgaon');
  assert.equal(unit.status, 'active');
  assert.equal(unit.rep.email, 'ailanisunita84@gmail.com');
  const lead = [...w.auth.users.values()][0];
  assert.deepEqual(lead.customClaims, { unit: 'khamgaon', unitRole: 'lead' });
  const team = await UNITS.members(w.db, 'khamgaon');
  assert.equal(team.length, 1); assert.equal(team[0].role, 'lead');
  assert.equal(w.mail.sent.length, 1);
  const m = w.mail.sent[0];
  assert.equal(m.to, 'ailanisunita84@gmail.com'); assert.equal(m.template, 'unit_welcome');
  assert.match(m.payload.link, /^https:\/\/[^/]+\/unit-portal\/#setup=[A-Za-z0-9_-]{40,}$/);
  /* only a hash of the token is kept, never the token itself */
  const dump = JSON.stringify(w.db.dump());
  assert.ok(!dump.includes(tokenOf(m.payload.link)), 'the setup token is stored in the clear');
  /* the same unit twice is refused */
  const again = await addKhamgaon(w);
  assert.equal(again.status, 409);
});

test('when the email cannot go, the panel is given the link to pass on', async () => {
  const w = world({ mailOff: true });
  const r = await addKhamgaon(w);
  assert.equal(r.status, 200);
  assert.equal(r.json.invite.sent, false);
  assert.match(r.json.invite.link, /#setup=/);
  assert.match(r.json.message, /did not go/);
});

test('the setup link sets a password once, is refused after, and weak passwords are refused', async () => {
  const w = world();
  await addKhamgaon(w);
  const token = tokenOf(w.mail.sent[0].payload.link);
  const peek = await call(w.setup, 'GET', null, { query: { token } });
  assert.equal(peek.status, 200); assert.equal(peek.json.email, 'ailanisunita84@gmail.com'); assert.equal(peek.json.unitName, 'PFA Khamgaon');
  const weak = await call(w.setup, 'POST', { action: 'setup', token, password: 'password123' }, { ip: 2 });
  assert.ok([400, 422].includes(weak.status), 'a common password was taken');
  const short = await call(w.setup, 'POST', { action: 'setup', token, password: 'short' }, { ip: 3 });
  assert.ok([400, 422].includes(short.status), 'a short password was taken');
  const ok = await call(w.setup, 'POST', { action: 'setup', token, password: 'Seven rescued pups at Khamgaon' }, { ip: 4 });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  const lead = [...w.auth.users.values()][0];
  assert.equal(lead.password, 'Seven rescued pups at Khamgaon');
  assert.equal(lead.emailVerified, true);
  const twice = await call(w.setup, 'POST', { action: 'setup', token, password: 'Another long password here' }, { ip: 5 });
  assert.notEqual(twice.status, 200);
  const gone = await call(w.setup, 'GET', null, { query: { token } });
  assert.equal(gone.status, 404);
  /* forgot: the same answer for a stranger and a member */
  const a = await call(w.setup, 'POST', { action: 'forgot', email: 'nobody@example.com' }, { ip: 6 });
  const b = await call(w.setup, 'POST', { action: 'forgot', email: 'ailanisunita84@gmail.com' }, { ip: 7 });
  assert.equal(a.json.message, b.json.message);
  assert.equal(w.mail.sent.filter((x) => x.template === 'unit_password_link').length, 1);
});

test('a setup link expires after 7 days', async () => {
  const w = world();
  await addKhamgaon(w);
  const token = tokenOf(w.mail.sent[0].payload.link);
  const later = require('../lib/routes/unit/setup').createHandler({ getDb: () => w.db, getAuth: () => w.auth, mail: w.mail, now: () => NOW + 8 * 864e5 });
  const r = await call(later, 'POST', { action: 'setup', token, password: 'Seven rescued pups at Khamgaon' }, { ip: 9 });
  assert.notEqual(r.status, 200);
});

async function khamgaonWithTeam() {
  const w = world();
  await addKhamgaon(w);
  const lead = [...w.auth.users.values()][0].uid;
  const add = (email, role) => call(w.portal, 'POST', { action: 'team-add', email, name: email.split('@')[0], role }, { token: lead });
  const s = await add('ravi@example.com', 'staff');
  assert.equal(s.status, 200, JSON.stringify(s.json));
  const v = await add('vol@example.com', 'viewer');
  assert.equal(v.status, 200);
  const users = [...w.auth.users.values()];
  return Object.assign(w, { lead, staff: users[1].uid, viewer: users[2].uid });
}

test('the lead adds a team; each person is emailed their own link; roles decide what they can do', async () => {
  const w = await khamgaonWithTeam();
  assert.deepEqual(w.mail.sent.map((m) => [m.to, m.template]), [
    ['ailanisunita84@gmail.com', 'unit_welcome'], ['ravi@example.com', 'unit_member_invite'], ['vol@example.com', 'unit_member_invite']]);
  const me = await call(w.portal, 'GET', null, { token: w.viewer, query: { view: 'me' } });
  assert.equal(me.json.me.role, 'viewer');
  /* a viewer reads the diary, not the money, and writes nothing */
  assert.equal((await call(w.portal, 'GET', null, { token: w.viewer, query: { view: 'intake' } })).status, 200);
  assert.equal((await call(w.portal, 'GET', null, { token: w.viewer, query: { view: 'money' } })).status, 403);
  assert.equal((await call(w.portal, 'POST', { action: 'intake-add', species: 'dog', place: { text: 'Bus stand' } }, { token: w.viewer })).status, 403);
  const dash = await call(w.portal, 'GET', null, { token: w.viewer, query: { view: 'dashboard' } });
  assert.equal(dash.json.money, undefined, 'the viewer\'s dashboard shows money');
  /* staff write, but do not run the team or void money */
  assert.equal((await call(w.portal, 'GET', null, { token: w.staff, query: { view: 'team' } })).status, 403);
  assert.equal((await call(w.portal, 'POST', { action: 'team-add', email: 'x@example.com', role: 'lead' }, { token: w.staff })).status, 403);
  /* nobody from outside the unit gets in */
  const outsider = await w.auth.createUser({ email: 'out@example.com' });
  assert.equal((await call(w.portal, 'GET', null, { token: outsider.uid, query: { view: 'me' } })).status, 403);
  assert.equal((await call(w.portal, 'GET', null, { token: 'nobody', query: { view: 'me' } })).status, 401);
  /* one person, one unit */
  const other = Object.assign({}, await UNITS.getUnit(w.db, 'khamgaon'), { slug: 'agra', name: 'PFA Agra', code: 'AGR' });
  await UNITS.unitRef(w.db, 'agra').set(other);
  const twice = await ACCOUNTS.provision(w.db, w.auth, other, { email: 'ravi@example.com', role: 'staff' }, null, NOW);
  assert.equal(twice.ok, false); assert.equal(twice.status, 409);
});

test('switching someone off shuts them out at once; switching the unit off shuts everyone out', async () => {
  const w = await khamgaonWithTeam();
  const off = await call(w.portal, 'POST', { action: 'team-off', uid: w.staff }, { token: w.lead });
  assert.equal(off.status, 200, JSON.stringify(off.json));
  UAUTH._clear();
  assert.equal((await call(w.portal, 'GET', null, { token: w.staff, query: { view: 'me' } })).status, 403);
  assert.equal((await call(w.portal, 'POST', { action: 'team-off', uid: w.lead }, { token: w.lead })).status, 409, 'the lead cannot switch themself off');
  const unitOff = await call(w.admin, 'POST', { action: 'status', slug: 'khamgaon', status: 'suspended' });
  assert.equal(unitOff.status, 200);
  assert.equal((await call(w.portal, 'GET', null, { token: w.lead, query: { view: 'me' } })).status, 403);
  assert.ok(w.auth.users.get(w.lead).revoked >= 1, 'the lead was not signed out');
  await call(w.admin, 'POST', { action: 'status', slug: 'khamgaon', status: 'active' });
  assert.equal((await call(w.portal, 'GET', null, { token: w.lead, query: { view: 'me' } })).status, 200);
  /* nothing was deleted */
  assert.equal((await UNITS.members(w.db, 'khamgaon')).length, 3);
});

test('an intake with a photograph: the photo is kept privately with what it said, the animal goes into care, numbers run per unit', async () => {
  const w = await khamgaonWithTeam();
  const jpg = fs.readFileSync(path.join(ROOT, 'test/fixtures/unit-intake-gps.jpg'));
  const EXIF = require('../assets/unit-exif.js');
  const meta = EXIF.fromBytes(jpg.buffer.slice(jpg.byteOffset, jpg.byteOffset + jpg.length), 'unit-intake-gps.jpg', 0);
  const ph = await call(w.portal, 'POST', { action: 'photo-add', type: 'image/jpeg', data: 'data:image/jpeg;base64,' + jpg.toString('base64'), meta }, { token: w.staff });
  assert.equal(ph.status, 200, JSON.stringify(ph.json));
  assert.match(ph.json.id, /^PH-KHA-2026-00001$/);
  assert.equal(ph.json.meta.lat, 20.708433); assert.equal(ph.json.meta.source, 'exif'); assert.equal(ph.json.meta.takenAt, '2026-11-28T04:11:17.000Z');
  /* a file that is not the picture it says it is */
  const fake = await call(w.portal, 'POST', { action: 'photo-add', type: 'image/jpeg', data: 'data:image/jpeg;base64,' + Buffer.from('<svg/>').toString('base64') }, { token: w.staff });
  assert.equal(fake.status, 422);
  const r = await call(w.portal, 'POST', {
    action: 'intake-add', at: meta.takenAt, atSource: 'photo', species: 'dog', reason: 'accident', count: 1, sex: 'female', colour: 'brown',
    place: { text: 'Near Agnishaman Building', lat: meta.lat, lng: meta.lng, pincode: '444303', source: 'photo' }, rescuer: 'Ravi', caller: 'Shopkeeper', callerPhone: '98765 43210', photos: [ph.json.id], admit: true
  }, { token: w.staff });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.id, 'IN-KHA-2026-0001'); assert.equal(r.json.animalId, 'AN-KHA-00001');
  const second = await call(w.portal, 'POST', { action: 'intake-add', at: '2026-11-29T05:00:00Z', species: 'cow', reason: 'injured', place: { text: 'Station road' }, admit: false }, { token: w.lead });
  assert.equal(second.json.id, 'IN-KHA-2026-0002'); assert.equal(second.json.animalId, '');
  /* where is required, and so is what */
  assert.equal((await call(w.portal, 'POST', { action: 'intake-add', species: 'dog' }, { token: w.staff })).status, 422);
  assert.equal((await call(w.portal, 'POST', { action: 'intake-add', place: { text: 'x' } }, { token: w.staff })).status, 422);
  /* the photograph is served to the unit only */
  const got = await call(w.photo, 'GET', null, { token: w.viewer, query: { id: ph.json.id } });
  assert.equal(got.status, 200);
  assert.ok(Buffer.from(got.raw).equals(jpg));
  assert.equal((await call(w.photo, 'GET', null, { token: 'nobody', query: { id: ph.json.id } })).status, 401);
  /* the diary search finds it by place */
  const found = await call(w.portal, 'GET', null, { token: w.viewer, query: { view: 'intake', q: 'agnishaman' } });
  assert.deepEqual(found.json.rows.map((x) => x.id), ['IN-KHA-2026-0001']);
  const a = await call(w.portal, 'GET', null, { token: w.viewer, query: { view: 'animal', id: 'AN-KHA-00001' } });
  assert.equal(a.json.animal.status, 'in-care'); assert.deepEqual(a.json.animal.photos, [ph.json.id]);
});

test('care, vaccinations and follow-ups: due dates surface, recording care answers the follow-up, adoption books a check-in', async () => {
  const w = await khamgaonWithTeam();
  await call(w.portal, 'POST', { action: 'intake-add', at: '2026-11-20T05:00:00Z', species: 'dog', place: { text: 'Market' } }, { token: w.staff });
  const vax = await call(w.portal, 'POST', { action: 'care-add', animalId: 'AN-KHA-00001', kind: 'vaccination', date: '2026-11-22', vaccine: 'Anti-rabies', nextDue: '2026-11-25', nextWhat: 'Second dose' }, { token: w.staff });
  assert.equal(vax.status, 200, JSON.stringify(vax.json));
  assert.equal((await call(w.portal, 'POST', { action: 'care-add', animalId: 'AN-KHA-00001', kind: 'vaccination', date: '2026-11-22' }, { token: w.staff })).status, 422, 'a vaccination without the vaccine');
  assert.equal((await call(w.portal, 'POST', { action: 'care-add', animalId: 'AN-KHA-00001', kind: 'treatment', date: '2026-11-22', given: 'x', cost: '1,200' }, { token: w.staff })).status, 422, 'an amount with a comma');
  let fu = await call(w.portal, 'GET', null, { token: w.viewer, query: { view: 'followups' } });
  assert.equal(fu.json.rows.length, 1); assert.equal(fu.json.rows[0].overdue, true);
  const dash = await call(w.portal, 'GET', null, { token: w.lead, query: { view: 'dashboard' } });
  assert.equal(dash.json.counts.overdue, 1); assert.equal(dash.json.counts.inCare, 1);
  const done = await call(w.portal, 'POST', { action: 'care-add', animalId: 'AN-KHA-00001', kind: 'vaccination', date: '2026-11-29', vaccine: 'Anti-rabies', answers: vax.json.id }, { token: w.staff });
  assert.equal(done.status, 200);
  fu = await call(w.portal, 'GET', null, { token: w.viewer, query: { view: 'followups' } });
  assert.equal(fu.json.rows.length, 0);
  await call(w.portal, 'POST', { action: 'care-add', animalId: 'AN-KHA-00001', kind: 'sterilisation', date: '2026-11-29', vet: 'Dr Patil' }, { token: w.staff });
  const noPerson = await call(w.portal, 'POST', { action: 'animal-status', id: 'AN-KHA-00001', status: 'adopted' }, { token: w.staff });
  assert.equal(noPerson.status, 422, 'an adoption with nobody to follow up with');
  const adopted = await call(w.portal, 'POST', { action: 'animal-status', id: 'AN-KHA-00001', status: 'adopted', on: '2026-11-29', personName: 'Meena Joshi', personPhone: '9876543210' }, { token: w.staff });
  assert.equal(adopted.status, 200);
  fu = await call(w.portal, 'GET', null, { token: w.viewer, query: { view: 'followups' } });
  assert.equal(fu.json.rows.length, 1); assert.equal(fu.json.rows[0].due, '2026-12-06'); assert.match(fu.json.rows[0].what, /Meena Joshi/);
  const a = await call(w.portal, 'GET', null, { token: w.viewer, query: { view: 'animal', id: 'AN-KHA-00001' } });
  assert.equal(a.json.animal.sterilised, true); assert.equal(a.json.animal.status, 'adopted');
});

test('money: donations get receipt numbers, totals add up in paise, entries are voided and never deleted', async () => {
  const w = await khamgaonWithTeam();
  const d = await call(w.portal, 'POST', { action: 'money-add', kind: 'donation', date: '2026-11-28', amount: '2500', party: 'Asha Rao', mode: 'upi', partyPan: 'abcde1234f' }, { token: w.staff });
  assert.equal(d.status, 200, JSON.stringify(d.json));
  assert.match(d.json.receiptNo, /^RC-KHA-2026-0001$/);
  await call(w.portal, 'POST', { action: 'money-add', kind: 'expense', date: '2026-11-28', amount: '450.50', party: 'Vet store', category: 'medicine' }, { token: w.staff });
  const wrong = await call(w.portal, 'POST', { action: 'money-add', kind: 'expense', date: '2026-11-28', amount: '999', party: 'Typo' }, { token: w.staff });
  assert.equal((await call(w.portal, 'POST', { action: 'money-add', kind: 'donation', date: '2026-11-28', amount: '2,500', party: 'X' }, { token: w.staff })).status, 422);
  assert.equal((await call(w.portal, 'POST', { action: 'money-void', id: wrong.json.id, reason: 'entered twice' }, { token: w.staff })).status, 403, 'staff voided money');
  assert.equal((await call(w.portal, 'POST', { action: 'money-void', id: wrong.json.id, reason: 'entered twice' }, { token: w.lead })).status, 200);
  const m = await call(w.portal, 'GET', null, { token: w.staff, query: { view: 'money', from: '2026-11-01', to: '2026-11-30' } });
  assert.equal(m.json.totals.received, 250000); assert.equal(m.json.totals.spent, 45050); assert.equal(m.json.totals.balance, 204950);
  assert.equal(m.json.rows.length, 3, 'a voided entry was removed');
  const tx = m.json.rows.find((r) => r.id === wrong.json.id);
  assert.equal(tx.voided.reason, 'entered twice');
  const csv = await call(w.portal, 'GET', null, { token: w.staff, query: { view: 'export', what: 'money' } });
  assert.equal(csv.status, 200);
  assert.match(String(csv.raw), /"Asha Rao"/);
  assert.doesNotMatch(String(csv.raw), /\d,\d{3}/, 'thousands separators in the export');
  assert.equal((await call(w.portal, 'GET', null, { token: w.viewer, query: { view: 'export', what: 'money' } })).status, 403);
});

test('the weekly report: due from Monday 9 am in India, sent once, money only to the payments inboxes, each unit its own copy', async () => {
  const w = await khamgaonWithTeam();
  await UNITS.unitRef(w.db, 'khamgaon').set({ createdAt: '2026-11-20T00:00:00.000Z' }, { merge: true });
  await call(w.portal, 'POST', { action: 'intake-add', at: '2026-11-25T05:00:00Z', species: 'dog', place: { text: 'Market' } }, { token: w.staff });
  await call(w.portal, 'POST', { action: 'money-add', kind: 'donation', date: '2026-11-26', amount: '1000', party: 'Asha Rao' }, { token: w.staff });
  assert.deepEqual(REPORT.dueWeek(Date.parse('2026-11-30T03:00:00Z')), null, 'before 9 am on Monday');
  const mondayTen = Date.parse('2026-11-30T04:30:00Z');
  assert.deepEqual(REPORT.dueWeek(mondayTen), { from: '2026-11-23', to: '2026-11-29' });
  w.mail.sent.length = 0;
  const prev = process.env.PFA_UNIT_REPORT_INBOX;
  process.env.PFA_UNIT_REPORT_INBOX = 'hq@pfa.test';
  try {
    const ran = await REPORT.runIfDue(w.db, w.mail, mondayTen);
    assert.equal(ran.due, true);
    const again = await REPORT.runIfDue(w.db, w.mail, mondayTen + 600000);
    assert.equal(again.due, false, 'sent twice');
    const hq = w.mail.sent.filter((m) => m.template === 'unit_weekly_report' && m.payload.scope === 'hq');
    assert.deepEqual(hq.map((m) => m.to), ['hq@pfa.test']);
    assert.doesNotMatch(JSON.stringify(hq[0].payload), /Rs |received/i, 'money in the headquarters email');
    const money = w.mail.sent.filter((m) => m.template === 'unit_weekly_money');
    assert.deepEqual(money.map((m) => m.to).sort(), require('../lib/submission-forward').paymentInboxes().slice().sort());
    assert.ok(money.length >= 1, 'the money report went nowhere');
    for (const m of money) assert.ok(['pfadcmho@gmail.com', 'ozairhusain@gmail.com'].includes(m.to), `money went to ${m.to}`);
    const own = w.mail.sent.filter((m) => m.template === 'unit_weekly_report' && m.payload.scope === 'unit');
    assert.deepEqual(own.map((m) => m.to), ['ailanisunita84@gmail.com']);
    assert.ok(own[0].payload.animals.some((l) => /Intakes: 1/.test(l)));
    const kept = await UNITS.all(w.db, 'khamgaon', 'reports');
    assert.deepEqual(kept.map((r) => r.id), ['2026-11-23']);
  } finally {
    if (prev === undefined) delete process.env.PFA_UNIT_REPORT_INBOX; else process.env.PFA_UNIT_REPORT_INBOX = prev;
  }
});

test('a unit set up after the week ended is not reported for it', async () => {
  const w = await khamgaonWithTeam();
  await UNITS.unitRef(w.db, 'khamgaon').set({ createdAt: '2026-12-01T00:00:00.000Z' }, { merge: true });
  w.mail.sent.length = 0;
  const ran = await REPORT.runIfDue(w.db, w.mail, Date.parse('2026-11-30T04:30:00Z'));
  assert.equal(ran.units, 0);
  assert.equal(w.mail.sent.length, 0);
});

test('headquarters can look into a unit, and only look', async () => {
  const w = await khamgaonWithTeam();
  const hq = await w.auth.createUser({ email: 'hq@pfa.test', customClaims: { admin: true, role: 'staff', modules: ['unitportals'] } });
  const look = await call(w.portal, 'GET', null, { token: hq.uid, headers: { 'x-pfa-unit': 'khamgaon' }, query: { view: 'dashboard' } });
  assert.equal(look.status, 200);
  assert.equal((await call(w.portal, 'POST', { action: 'intake-add', species: 'dog', place: { text: 'x' } }, { token: hq.uid, headers: { 'x-pfa-unit': 'khamgaon' } })).status, 403);
  const plain = await w.auth.createUser({ email: 'staff@pfa.test', customClaims: { admin: true, role: 'staff', modules: ['shop'] } });
  assert.equal((await call(w.portal, 'GET', null, { token: plain.uid, headers: { 'x-pfa-unit': 'khamgaon' }, query: { view: 'dashboard' } })).status, 403);
});

test('the panel lists units with how each is doing, and fills a new one from the directory', async () => {
  const w = await khamgaonWithTeam();
  const list = await call(w.admin, 'GET', null, { query: {} });
  assert.equal(list.status, 200);
  assert.equal(list.json.units.length, 1);
  assert.equal(list.json.units[0].team, 3);
  const dir = await call(w.admin, 'GET', null, { query: { directory: '1' } });
  const k = dir.json.units.find((u) => u.slug === 'khamgaon');
  assert.ok(k && k.hasPortal, 'the directory does not know Khamgaon has a portal');
  assert.ok(dir.json.units.length >= 50);
});

test('the photograph reader: EXIF time zone, GPS and caption; WhatsApp file names; nothing at all', () => {
  const X = require('../assets/unit-exif.js');
  const buf = (f) => { const b = fs.readFileSync(path.join(ROOT, 'test/fixtures', f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };
  const a = X.fromBytes(buf('unit-intake-gps.jpg'), 'unit-intake-gps.jpg', 0);
  assert.equal(a.takenAt, '2026-11-28T04:11:17.000Z');
  assert.equal(a.lat, 20.708433); assert.equal(a.lng, 76.551389); assert.equal(a.altitude, 282);
  assert.equal(a.make, 'Samsung'); assert.equal(a.description, 'Near Agnishaman Building, Khamgaon');
  const b = X.fromBytes(buf('IMG-20261127-WA0012.jpg'), 'IMG-20261127-WA0012.jpg', 0);
  assert.equal(b.source, 'filename'); assert.equal(b.timeKnown, false); assert.equal(b.takenAt.slice(0, 10), '2026-11-27');
  const c = X.fromName('IMG_20261129_143205.jpg');
  assert.equal(c.takenAt, '2026-11-29T09:02:05.000Z'); assert.equal(c.timeKnown, true);
  const d = X.fromBytes(new ArrayBuffer(16), 'photo.jpg', Date.parse('2026-11-01T10:00:00Z'));
  assert.equal(d.source, 'file');
  assert.equal(X.fromBytes(new ArrayBuffer(16), 'photo.jpg', 0).source, 'none');
});

test('the portal page: noindex, signed-in only, and in the house style', () => {
  const html = fs.readFileSync(path.join(ROOT, 'unit-portal/index.html'), 'utf8');
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(fs.readFileSync(path.join(ROOT, 'robots.txt'), 'utf8'), /Disallow: \/unit-portal\//);
  const js = fs.readFileSync(path.join(ROOT, 'assets/unit-portal.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'assets/unit-portal.css'), 'utf8');
  for (const [name, text] of [['page', html], ['script', js], ['styles', css], ['reader', fs.readFileSync(path.join(ROOT, 'assets/unit-exif.js'), 'utf8')], ['panel', fs.readFileSync(path.join(ROOT, 'assets/admin-units.js'), 'utf8')]]) {
    assert.doesNotMatch(text, /[–—]/, `${name} has a long dash`);
    assert.doesNotMatch(text, /[←-⇿➔➡]/, `${name} has a typed arrow`);
  }
  assert.doesNotMatch(js, /toLocaleString\('en-IN'\)|\.toLocaleString\(\)/, 'a number printed with separators');
  assert.match(js, /function rs\(p\)/);
  assert.doesNotMatch(js, /innerHTML = [^;]*\+ (?:i|a|e|m|l|u)\.[a-z]+ \+/, 'a record written into the page without escaping');
  /* panel wiring */
  const panel = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  assert.match(panel, /data-tab="unitportals"/); assert.match(panel, /data-pane="unitportals"/); assert.match(panel, /assets\/admin-units\.js/);
  assert.ok(require('../scripts/build-firebase.js').PANEL_ASSETS.includes('assets/admin-units.js'));
  assert.ok(require('../lib/admin-modules').MODULES.some((m) => m.key === 'unitportals'));
  const api = fs.readFileSync(path.join(ROOT, 'api/index.js'), 'utf8');
  for (const r of ['admin/units', 'unit/portal', 'unit/photo', 'unit/setup']) assert.equal((api.match(new RegExp(`'${r}'`, 'g')) || []).length, 2, `${r} is not in both route maps`);
  assert.match(fs.readFileSync(path.join(ROOT, 'functions/index.js'), 'utf8'), /unit-report\.js'\);[\s\S]{0,200}runIfDue/);
});
