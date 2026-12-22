'use strict';

/* The Person map (owner, 22 Dec 2026: "pls add this feature to admin panel.
   stick to existing admin panel pfa theme. but it needs to have the perfect
   logic to track"). lib/person-map.js and assets/admin-person-map.js. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const H = require('./_review-recheck-harness');
const MAP = require('../lib/person-map');

const ROOT = path.join(__dirname, '..');
const ROUTE = () => require('../lib/routes/admin/directory.js');
const at = (d) => `2026-${d}T06:00:00.000Z`;

async function file(db, ref, kind, d, fields, extra) {
  await db.collection('submissions').doc(ref).set(Object.assign({ reference: ref, kind, status: 'new', createdAt: at(d), receivedAtMs: Date.parse(at(d)), fields }, extra || {}));
}

async function world(db) {
  /* Asha: a cruelty report by phone and email; a donation with a new email
     and the same phone; a volunteer form with that new email and a second
     phone; a question from the second phone alone. All one person, along
     the chain. Ravi shares nothing and stays apart. */
  await file(db, 'PFA-CR-2026-00001', 'PFA-CR', '10-25', { name: 'Asha Rao', mobile: '9845000001', email: 'asha@example.com', what: 'A dog tied without water near the bus stop.', city: 'Udupi', state: 'Karnataka' });
  await file(db, 'PFA-DON-2026-00002', 'PFA-DON', '11-02', { name: 'Asha', mobile: '+91 98450 00001', email: 'asha.work@example.com' }, { status: 'paid', payment: { amount: '2500', currency: 'INR' } });
  await file(db, 'PFA-V-2026-00003', 'PFA-V', '11-10', { name: 'Asha Rao', mobile: '9845000002', email: 'Asha.Work@example.com', notes: 'Weekends.' }, { status: 'approved' });
  await file(db, 'PFA-Q-2026-00004', 'PFA-Q', '12-01', { name: 'Ravi Kumar', mobile: '9845000002', email: 'ravi@example.com', question: 'Who do I call for an injured cow?' });
  await file(db, 'PFA-Q-2026-00005', 'PFA-Q', '12-02', { name: 'Someone Else', mobile: '9000011111', email: 'else@example.com', question: 'Hello' });
  /* the site's testing and spam never count */
  await file(db, 'PFA-Q-2026-00006', 'PFA-Q', '12-03', { name: 'Asha Rao', mobile: '9845000001', email: 'asha@example.com', question: 'spam' }, { status: 'spam' });
  /* messages on the cruelty report */
  for (const [id, when] of [['m1', at('10-26')], ['m2', at('10-28')], ['m3', at('11-05')]]) {
    await db.collection('submissions').doc('PFA-CR-2026-00001').collection('messages').doc(id).set({ id, type: 'reply', at: when });
  }
}

test('one person along the chain of shared mobiles and emails, every engagement in order, and how each was joined', async () => {
  const w = H.fresh({ latency: 0 });
  try {
    await world(w.db);
    const p = await MAP.personOf(w.db, 'PFA-V-2026-00003', { money: true, messages: (r) => MAP.messagesOf(w.db, r) });
    assert.deepEqual(p.engagements.map((e) => e.ref), ['PFA-CR-2026-00001', 'PFA-DON-2026-00002', 'PFA-V-2026-00003', 'PFA-Q-2026-00004'], 'oldest first; the stranger and the spam are not in it');
    assert.equal(p.key, 'PFA-CR-2026-00001', 'known by their first record, whichever record opened the map');
    assert.equal(p.name, 'Ravi Kumar', 'the latest name given');
    assert.deepEqual(p.names.map((n) => n.name), ['Asha Rao', 'Ravi Kumar'], '"Asha" is only a shorter "Asha Rao"');
    /* identifiers, normalised: +91 98450 00001 is 9845000001; the email's case is not a new email */
    assert.deepEqual(p.identifiers.map((x) => `${x.type}:${x.value}:${x.firstRef}:${x.records}`).sort(), [
      'email:asha.work@example.com:PFA-DON-2026-00002:2', 'email:asha@example.com:PFA-CR-2026-00001:1', 'email:ravi@example.com:PFA-Q-2026-00004:1',
      'mobile:9845000001:PFA-CR-2026-00001:2', 'mobile:9845000002:PFA-V-2026-00003:2'
    ]);
    /* every join explained */
    assert.deepEqual(p.joins.map((j) => `${j.ref} <- ${j.via.map((v) => `${v.type} ${v.value} on ${v.with}`).join(' + ')}`), [
      'PFA-DON-2026-00002 <- mobile 9845000001 on PFA-CR-2026-00001',
      'PFA-V-2026-00003 <- email asha.work@example.com on PFA-DON-2026-00002',
      'PFA-Q-2026-00004 <- mobile 9845000002 on PFA-V-2026-00003'
    ]);
    /* one number under names that do not agree: still one person, and said */
    assert.deepEqual(p.shared, [{ type: 'mobile', value: '9845000002', names: ['Asha Rao', 'Ravi Kumar'] }]);
    /* what happened on each */
    const cr = p.engagements[0];
    assert.equal(cr.interactions, 4, 'the report and its three messages');
    assert.equal(cr.lastActivity, Date.parse(at('11-05')));
    assert.equal(cr.title, 'A dog tied without water near the bus stop.');
    assert.equal(cr.group, 'cruelty');
    assert.equal(cr.open, true);
    assert.equal(p.engagements[1].amount, '₹ 2500');
    assert.equal(p.engagements[1].channel, 'Payment');
    assert.equal(p.engagements[2].open, false, 'an approved application is done');
    assert.deepEqual(p.totals, { engagements: 4, interactions: 7, open: 2, first: Date.parse(at('10-25')), last: Date.parse(at('12-01')), channels: ['Form on the site', 'Payment'] });
    /* without the Payments section, no amount */
    const plain = await MAP.personOf(w.db, 'PFA-V-2026-00003', { money: false });
    assert.equal(plain.engagements[1].amount, '');
    /* a name alone never joins */
    const other = await MAP.personOf(w.db, 'PFA-Q-2026-00005', {});
    assert.deepEqual(other.engagements.map((e) => e.ref), ['PFA-Q-2026-00005']);
    assert.equal(await MAP.personOf(w.db, 'PFA-Q-2026-00006', {}), null, 'spam is no one');
  } finally { w.restore(); }
});

test('the route: administrators with the directory only, a real record number only', async () => {
  const w = H.fresh({ latency: 0 });
  try {
    await world(w.db);
    const get = (q, token) => H.call(ROUTE(), { method: 'GET', query: q, token });
    const ok = await get({ person: 'PFA-CR-2026-00001' }, 'tok-a');
    assert.equal(ok.statusCode, 200, ok.raw);
    assert.equal(ok.json.person.engagements.length, 4);
    assert.equal(ok.json.canOpen, true);
    assert.equal((await get({ person: 'not a ref' }, 'tok-a')).statusCode, 400);
    assert.equal((await get({ person: 'PFA-Q-2026-09999' }, 'tok-a')).statusCode, 404);
    assert.equal((await get({ person: 'PFA-CR-2026-00001' }, null)).statusCode, 401);
    assert.equal((await get({ person: 'PFA-CR-2026-00001' }, 'tok-desk')).statusCode, 403, 'staff without the People directory');
  } finally { w.restore(); }
});

test('the panel: a name in the directory and Person map on a case open it, drawn in the panel\'s own look', () => {
  const js = fs.readFileSync(path.join(ROOT, 'assets/admin-person-map.js'), 'utf8');
  const dir = fs.readFileSync(path.join(ROOT, 'assets/admin-directory.js'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  assert.match(html, /<script src="assets\/admin-directory\.js"><\/script><script src="assets\/admin-person-map\.js"><\/script>/);
  assert.match(fs.readFileSync(path.join(ROOT, 'scripts/build-firebase.js'), 'utf8'), /'assets\/admin-person-map\.js'/);
  assert.match(dir, /data-dr-person="' \+ esc\(p\.records\[0\]\.id\) \+ '"/);
  assert.match(dir, /person: function \(ref\) \{ wire\(\); person\(ref\); \}/);
  assert.match(js, /A\.api\('\/api\/admin\/directory\?person=' \+ encodeURIComponent\(ref\)\)/);
  assert.match(js, /old\.textContent = 'Person map';/);
  /* the panel's look: its own ink, lines and fonts, no colours of its own */
  const css = (js.match(/style\.textContent = \[([\s\S]*?)\]\.join/) || [])[1];
  assert.ok(css);
  assert.match(css, /var\(--display\)/);
  assert.match(css, /var\(--working\)/);
  assert.doesNotMatch(css, /#(?!fff\b|fafafa\b)[0-9a-f]{3,6}\b/i, 'only the panel\'s own colours');
  assert.doesNotMatch(css + js, /[\u2013\u2014\u2192\u2197]/, 'no long dashes or arrows');
  /* nothing from the record goes in unescaped */
  assert.doesNotMatch(js, /\+ (x|p|j|v|s|g)\.(title|name|form|ref|channel|statusLabel|value|key|place|email|label) \+/);
});
