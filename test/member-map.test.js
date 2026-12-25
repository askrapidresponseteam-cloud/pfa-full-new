'use strict';

/* The Member map, under Members (owner, 23 Dec 2026: "can you build a member
   map. that gives a count of members. and by state and dist if possible..
   you built it for rapid-response.in").

     - every membership counted once, by the state and district given,
       declined applications and other people left out;
     - this month, last month and the twelve months;
     - placed by PIN code (or their district), a few hundred metres to a dot,
       so no dot is a home; counts only, no name, phone, email or address;
     - behind Members: a staffer without it is refused;
     - the map's shapes: India whole, credited, drawn without any library. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const H = require('./_review-recheck-harness');
H.USERS['tok-mem'] = { uid: 'um', email: 'mem@pfa.test', claims: { admin: true, role: 'staff', modules: ['membership'] } };
const ROUTE = require('../lib/routes/admin/member-map.js');
const ROOT = path.join(__dirname, '..');

const NOW = Date.parse('2026-12-23T08:00:00.000Z');
const at = (iso) => Date.parse(iso);

function person(over) {
  return Object.assign({ name: 'Asha Rao', mobile: '9845000001', email: 'asha@example.com', address: '12 Temple Road', categories: ['member'], state: 'Karnataka', district: 'Udupi', pin: '576101', at: at('2026-12-05T05:00:00Z') }, over);
}

test('counted once each, by state and district; this month, last month and the year', () => {
  const people = [
    person(),
    person({ name: 'Ravi', mobile: '9845000002', district: 'Udupi', pin: '576102' }),
    person({ name: 'Meera', state: 'Maharashtra', district: 'Pune', pin: '411001', at: at('2026-11-10T05:00:00Z') }),
    person({ name: 'No place', state: '', district: '', pin: '', at: at('2026-06-10T05:00:00Z') })
  ];
  const c = ROUTE._private.countsOf(people, NOW);
  assert.equal(c.total, 4);
  assert.equal(c.thisMonth, 2);
  assert.equal(c.lastMonth, 1);
  assert.equal(c.months.length, 12);
  assert.equal(c.months[11].month, '2026-12');
  assert.equal(c.months[11].n, 2);
  assert.deepEqual(c.states[0], { state: 'Karnataka', n: 2 });
  assert.ok(c.states.some((s) => s.state === 'State not given' && s.n === 1));
  assert.deepEqual(c.districts[0], { state: 'Karnataka', district: 'Udupi', n: 2 });
  assert.equal(c.placed, 3, 'the member with no PIN and no district is counted but not placed');
});

test('counts only: nobody can be picked out of what the map is sent', () => {
  const c = ROUTE._private.countsOf([person(), person({ name: 'Ravi', mobile: '9845000002', pin: '576102' })], NOW);
  const text = JSON.stringify(c);
  for (const bit of ['Asha', 'Ravi', '9845000001', 'asha@example.com', 'Temple Road', '576101']) assert.ok(!text.includes(bit), bit);
  c.points.forEach((p) => {
    assert.equal(Math.round(p.at[0] * 20) / 20, p.at[0], 'to a twentieth of a degree');
    assert.equal(Math.round(p.at[1] * 20) / 20, p.at[1]);
  });
});

test('behind Members: refused without it, read with it', async () => {
  const w = H.fresh();
  try {
    assert.equal((await H.call(ROUTE, { method: 'GET', token: '' })).statusCode, 401);
    assert.equal((await H.call(ROUTE, { method: 'GET', token: 'tok-desk' })).statusCode, 403);
    const createdAt = '2026-12-10T05:00:00.000Z';
    await H.seed(w.db, 'PFA-MEM-2026-00004', { kind: 'PFA-MEM', status: 'approved', createdAt, receivedAtMs: at(createdAt), fields: { name: 'Asha Rao', mobile: '9845000001', state: 'Karnataka', district: 'Udupi', pincode: '576101' } });
    await H.seed(w.db, 'PFA-MEM-2026-00005', { kind: 'PFA-MEM', status: 'approved', createdAt, receivedAtMs: at(createdAt), fields: { name: 'Asha Rao', mobile: '9845000001', state: 'Karnataka', district: 'Udupi', pincode: '576101' } });
    await H.seed(w.db, 'PFA-V-2026-00006', { kind: 'PFA-V', createdAt, receivedAtMs: at(createdAt), fields: { name: 'Vol', mobile: '9845000009', state: 'Delhi' } });
    const r = await H.call(ROUTE, { method: 'GET', token: 'tok-mem' });
    assert.equal(r.statusCode, 200, r.raw);
    assert.equal(r.json.total, 2, 'every membership, as the register counts them');
    assert.deepEqual(r.json.states, [{ state: 'Karnataka', n: 2 }]);
    assert.doesNotMatch(r.raw, /Asha|9845000001/);
  } finally { w.restore(); }
});

test('the map: India whole and credited, its own paths, loaded only when the map is opened', () => {
  const box = {};
  new Function('window', fs.readFileSync(path.join(ROOT, 'assets/india-map-shapes.js'), 'utf8'))(box);
  const M = box.PFAIndiaMap;
  assert.ok(M.districts.length >= 600, 'every district');
  assert.equal(M.states.length, 36, 'every state and union territory');
  assert.match(M.credit, /DataMeet India community.*CC BY 4\.0/);
  assert.ok(M.districts.every((d) => /^M[\d. MZ-]+Z$/.test(d.d) && d.b.length === 4));
  /* the north reaches beyond 37 degrees: Jammu and Kashmir and Ladakh whole */
  assert.ok(M.latTop >= 37.1);
  const panel = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  assert.doesNotMatch(panel, /india-map-shapes\.js/, 'not on every page load');
  /* its own section after Members: Members keeps the four parts Caregivers has */
  assert.match(panel, /data-tab="membership">Members<span[^\n]*\n\s*<button class="tab" type="button" data-tab="memmap">Member map<\/button>/);
  assert.match(panel, /memmap: \{ title: 'Member map', module: 'membership', needs: 'membership' \}/);
  assert.match(panel, /<script src="assets\/admin-member-map\.js"><\/script>/);
  const ui = fs.readFileSync(path.join(ROOT, 'assets/admin-member-map.js'), 'utf8');
  assert.match(ui, /s\.src = 'assets\/india-map-shapes\.js'/);
  assert.doesNotMatch(ui + fs.readFileSync(path.join(ROOT, 'lib/routes/admin/member-map.js'), 'utf8'), /[\u2013\u2014]/);
  const build = fs.readFileSync(path.join(ROOT, 'scripts/build-firebase.js'), 'utf8');
  assert.match(build, /'assets\/admin-member-map\.js', 'assets\/india-map-shapes\.js'/);
});

/* owner, 25 Dec 2026, of 67 in Members and 62 on the Member map: "we cant
   have diff numbers. membership count cannot be different" */
test('one number of members, on every screen that says one', async () => {
  const w = H.fresh();
  try {
    const add = (n, over) => {
      const createdAt = `2026-1${n % 2 ? 1 : 2}-0${(n % 8) + 1}T05:00:00.000Z`;
      return H.seed(w.db, `PFA-MEM-2026-000${10 + n}`, Object.assign({ kind: 'PFA-MEM', status: 'new', createdAt, receivedAtMs: at(createdAt), fields: { name: `Member ${n}`, mobile: `98450000${10 + n}`, email: `m${n}@example.com`, state: 'Karnataka', district: 'Udupi' } }, over));
    };
    for (let n = 0; n < 6; n += 1) await add(n);
    /* a family on one phone, one person twice, a revoked card, one with no way to reach them */
    await add(20, { fields: { name: 'Father', mobile: '9845000099', state: 'Punjab', district: 'Patiala' } });
    await add(21, { fields: { name: 'Daughter', mobile: '9845000099', state: 'Punjab', district: 'Patiala' } });
    await add(22, { status: 'revoked' });
    await add(23, { fields: { state: 'Haryana' } });
    /* and what is nowhere a member */
    for (const [i, status] of ['rejected', 'withdrawn', 'removed', 'spam'].entries()) await add(30 + i, { status });
    const get = async (route, query) => (await H.call(route, { method: 'GET', token: 'tok-a', query })).json;
    const register = await get(require('../lib/routes/admin/registers.js'), { kind: 'membership' });
    const map = await get(ROUTE);
    const dir = await get(require('../lib/routes/admin/directory.js'));
    const asked = await require('../lib/admin-claude-count').listSubmissions(w.db, { kind: 'PFA-MEM' }, NOW + 9e8);
    assert.equal(register.rows.length, 10);
    assert.equal(map.total, 10, 'the Member map');
    assert.equal(map.states.reduce((a, x) => a + x.n, 0), 10, 'its states add up to it');
    assert.equal(map.districts.reduce((a, x) => a + x.n, 0), 10, 'and its districts');
    assert.equal(dir.categories.find((c) => c.key === 'member').count, 10, 'the People directory');
    assert.equal(asked.data.total, 10, 'Ask PFA');
  } finally { w.restore(); }
});
