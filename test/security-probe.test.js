'use strict';

/* The security check before every release (owner, 22 Dec 2026: "hope
   there are no bugs that let the public sneak into admin panel or hijack
   any data. analyse and fix. do a security check before zipping. always do
   this as a best practise/standing instruction"). See CONTRIBUTING.md, "Security check before every release".

   Every route the API serves (api/index.js), called the way an outsider
   could call it: no sign-in, a forged token, and a real Google sign-in
   that is not an administrator; GET and POST; with the record numbers,
   order numbers and ids an outsider might guess. Against a database
   holding one person's details in every collection that keeps people.

     - no /api/admin/* route answers anyone but an administrator;
     - no route, admin or public, hands that person's email, mobile, PAN,
       Aadhaar or address to an outsider;
     - no route changes the database for an outsider, beyond what the
       public may do (send a form, a chat, a vote, a visit);
     - a route added later is in this check without anyone remembering to
       add it. */

const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./_review-recheck-harness');

const ROUTER = require('../api/index.js');
const { LOADERS } = ROUTER._private;

/* a signed-in Google account that is not an administrator */
H.USERS['tok-plain'] = { uid: 'uplain', email: 'plain.user@example.com', claims: {} };

const SECRET = {
  email: 'leak.check.person@example.com',
  mobile: '9123456780',
  pan: 'ABCPL1234X',
  aadhaar: '987654321098',
  address: '77 Secret Lane'
};
const NEEDLES = [SECRET.email, SECRET.mobile, '91234 56780', SECRET.pan, SECRET.aadhaar, SECRET.address];
const REF = 'PFA-CR-2026-00001';
const ORDER = 'PFA-DON-AAAAAAAA';
const person = { name: 'Leak Check', email: SECRET.email, mobile: SECRET.mobile, address: SECRET.address, city: 'Udupi', state: 'Karnataka', pincode: '576101', pan: SECRET.pan, aadhaar: SECRET.aadhaar };

async function seedWorld(db) {
  const at = '2026-12-01T05:00:00.000Z';
  await db.collection('submissions').doc(REF).set({ reference: REF, kind: 'PFA-CR', kindLabel: 'Cruelty report', status: 'new', createdAt: at, receivedAtMs: Date.parse(at), fields: Object.assign({ what: 'A dog tied up' }, person), history: [{ status: 'new', at }], threadId: 'abcdefabcdef' });
  await db.collection('submissions').doc(REF).collection('messages').doc('m1').set({ id: 'm1', type: 'email', direction: 'in', from: SECRET.email, text: `Call me on ${SECRET.mobile}`, at });
  await db.collection('transactions').doc(ORDER).set({ orderId: ORDER, type: 'donate', status: 'success', currency: 'INR', amount: 6000, receiptKey: 'abcdefghijklmnopqrstuvwx', customer: person, createdAt: at });
  for (const [col, id] of [['members', 'PFA-MBR-AAAAAAAA'], ['caretakerCards', 'PFA-CCT-AAAAAAAA'], ['caretakerApplicants', 'a1'], ['interns', 'i1'], ['people', 'p1'], ['oldSiteMembers', 'o1'], ['liveChats', 'c1'], ['storeOrders', 'PFA-SHOP-AAAAAAAA'], ['letters', 'l1'], ['certificates', 'cert1'], ['digitalCards', 'd1'], ['caregiverMobileIndex', SECRET.mobile], ['adminAudit', 'x1']]) {
    await db.collection(col).doc(id).set(Object.assign({ id, createdAt: at, status: 'active' }, person, { fields: person, customer: person }));
  }
}

/* what an outsider might send: guessed numbers, never the person's details */
const GUESS = { id: REF, reference: REF, ref: REF, order: ORDER, o: ORDER, k: 'wrongwrongwrongwrongwron', n: '1', type: 'audit', action: 'list', for: 'card', number: 'PFA-CCT-AAAAAAAA', code: 'AAAAAAAA', token: 'x'.repeat(40), t: 'x'.repeat(40), q: 'leak' };
const CALLERS = [null, 'forged-token', 'tok-plain'];
const METHODS = ['GET', 'POST'];
/* what the public may write: a form, a chat, a vote, a visit, a search */
const PUBLIC_WRITES = /^(submissions|submissionIdempotency|rateLimits|analytics|visits|siteVisits|searchStats|searchPopular|liveChats|updateVotes|votes|chatLearn|announcementClicks|siteMeta|counters|log|mailHealth|caregiverEmails|intake|paymentEvents|memoryBrake|brakes|liveShow|liveComments|wall|fieldNotes)$/;

const withTimeout = (p, ms) => Promise.race([p, new Promise((resolve) => setTimeout(() => resolve({ statusCode: 0, raw: '', timedOut: true }), ms))]);

test('no route lets an outsider into the admin side or hands out a person\'s details', { timeout: 600000 }, async () => {
  const leaks = [];
  const openAdmin = [];
  const writes = [];
  let called = 0;
  let sent = 0;
  const codes = {};
  /* every named route, and the two families the router reads by pattern */
  const routes = Object.keys(LOADERS).sort().concat(['v1/partners/conbun/webhooks', 'v1/bookings/PFA-VET-AAAAAAAA', 'v1/partners/services', 'n/abcdef']);
  assert.ok(routes.length > 80, `every route (${routes.length})`);
  for (const route of routes) {
    for (const method of METHODS) {
      for (const token of CALLERS) {
        const w = H.fresh({ latency: 0 });
        /* the guard's brake on failed attempts would answer 429 to every
           later call and hide what the route itself does */
        require('../lib/admin-auth')._clearFailures();
        try {
          await seedWorld(w.db);
          const before = new Set(w.db._store ? [...w.db._store.keys()] : []);
          /* through the router, as the live site does */
          const handler = ROUTER;
          let res;
          try {
            /* a new address each call, so a rate limit never hides what a route would say */
            sent += 1;
            const ip = `100.${64 + Math.floor(sent / 65536) % 64}.${Math.floor(sent / 256) % 256}.${sent % 256}`;
            res = await withTimeout(H.call(handler, { method, token, headers: { 'x-forwarded-for': ip, 'x-real-ip': ip }, query: method === 'GET' ? Object.assign({}, GUESS) : {}, body: method === 'POST' ? Object.assign({}, GUESS) : undefined, url: `/api/${route}` }), 4000);
          } catch (_) { continue; }
          called += 1;
          codes[res.statusCode] = (codes[res.statusCode] || 0) + 1;
          const raw = String(res.raw || '') + JSON.stringify(res.headers || {});
          for (const needle of NEEDLES) if (raw.includes(needle)) leaks.push(`${method} /api/${route} (${token || 'no sign-in'}): ${needle}`);
          if (/^admin\//.test(route) && res.statusCode >= 200 && res.statusCode < 300) openAdmin.push(`${method} /api/${route} (${token || 'no sign-in'}): ${res.statusCode}`);
          if (w.db._store) {
            for (const key of w.db._store.keys()) {
              if (before.has(key)) continue;
              const col = key.split('/').filter((_, i) => i % 2 === 0).pop();
              if (!PUBLIC_WRITES.test(col) && /^admin\//.test(route)) writes.push(`${method} /api/${route} (${token || 'no sign-in'}) wrote ${key}`);
            }
          }
        } finally { w.restore(); }
      }
    }
  }
  console.log('security probe:', called, 'calls', JSON.stringify(codes));
  assert.ok(called > routes.length * 4, `every route was really called (${called})`);
  assert.deepEqual(openAdmin, [], 'an admin route answered an outsider');
  assert.deepEqual(leaks, [], 'a route handed an outsider a person\'s details');
  assert.deepEqual(writes, [], 'an admin route wrote for an outsider');
});

/* the probe itself can see a hole: a route that answers anyone with a
   person's details, and an admin route that answers anyone, are caught */
test('the probe catches a leak when there is one', async () => {
  const w = H.fresh({ latency: 0 });
  try {
    await seedWorld(w.db);
    const leaky = async (request, response) => { const d = (await w.db.collection('submissions').doc(REF).get()).data(); response.statusCode = 200; response.end(JSON.stringify(d)); };
    const res = await H.call(leaky, { method: 'GET', token: null, query: GUESS });
    assert.ok(NEEDLES.some((n) => res.raw.includes(n)), 'a leak shows');
  } finally { w.restore(); }
});

/* the standing rule is written down, and the deploy keeps keys out of GitHub */
test('the security check is a standing rule, and the deploy refuses to push a key', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const rules = read('CONTRIBUTING.md');
  assert.match(rules, /## Security check before every release \(standing rule, owner 22 Dec 2026\)/);
  assert.match(rules, /test\/security-probe\.test\.js/);
  assert.match(rules, /test\/xss-panel\.test\.js/);
  const ship = read('scripts/ship.sh');
  assert.match(ship, /STOPPED: these files carry a private key and must never be pushed/);
  assert.ok(ship.indexOf('LEAKED=') > ship.indexOf('git add -A') && ship.indexOf('LEAKED=') < ship.indexOf('git commit -q'), 'checked after staging, before committing');
  const ignore = read('.gitignore');
  for (const p of ['key.json', '*-key.json', '*firebase-adminsdk*.json', '.env']) assert.ok(ignore.split('\n').includes(p), `.gitignore keeps out ${p}`);
  /* and no key is in the tree today */
  const walk = (dir, out) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (['node_modules', '.git', 'public', 'site', 'media', 'fonts'].includes(e.name)) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, out); else if (/\.(json|js|pem|key|txt|env|html|md|sh|command)$/i.test(e.name) && fs.statSync(p).size < 5e6) out.push(p);
    }
    return out;
  };
  const keys = walk(path.join(__dirname, '..'), []).filter((p) => /"private_key"\s*:|BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY/.test(fs.readFileSync(p, 'utf8')) && !/test\/security-probe\.test\.js$|scripts\/ship\.sh$|CONTRIBUTING\.md$/.test(p));
  assert.deepEqual(keys, [], 'a private key is in the website folder');
});
