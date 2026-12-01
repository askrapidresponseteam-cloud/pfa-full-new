'use strict';

/* The donors on the certificate of appreciation (owner, 1 Dec 2026, of the
   panel's Certificates with Donor appreciation chosen: "can you improve the
   UI so that this page also lists the donors, and automatically fills the
   required details so that send can be made simpler, either 1 by 1 or by
   batch. preview letter also should be there").

   The real route against the in-memory database, and the real panel
   scripts in jsdom: who is listed (each donor once, paid donations only,
   never the site's testing), what is filled in for them, the email shown
   before anything is issued, who counts as thanked and when they come
   back, and sending one by one and together. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { memoryFirestore } = require('./_memory-firestore');
const audit = require('../lib/admin-audit');
const ROUTE = require('../lib/routes/admin/certificates');
const DONORS = require('../lib/certificate-donors');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const NOW = Date.parse('2026-12-01T06:00:00.000Z');

let db; let logged; let realRecord;
test.beforeEach(() => { db = memoryFirestore(); logged = []; realRecord = audit.record; audit.record = async (who, row) => { logged.push(row); }; });
test.afterEach(() => { audit.record = realRecord; });

function call(method, { body, query } = {}) {
  const handler = ROUTE.createHandler({ getDb: () => db, requireAdmin: async () => ({ uid: 'u1', email: 'office@pfa.test', name: 'Office', role: 'super' }), now: () => NOW });
  return new Promise((resolve, reject) => {
    const out = { statusCode: 200 };
    const response = { get statusCode() { return out.statusCode; }, set statusCode(v) { out.statusCode = v; }, setHeader() {}, end(raw) { out.json = JSON.parse(String(raw || '{}')); resolve(out); } };
    Promise.resolve(handler({ method, url: '/api/admin/certificates', query: query || {}, body, headers: {} }, response)).catch(reject);
  });
}
const donors = async () => { const r = await call('GET', { query: { donors: '1' } }); assert.equal(r.statusCode, 200, JSON.stringify(r.json)); return r.json.donors; };
const named = (list, name) => list.find((d) => d.name === name);

function give(id, at, name, email, mobile, amount, extra) {
  const x = extra || {};
  return db.collection('submissions').doc(id).set(Object.assign({
    kind: 'PFA-DON', kindLabel: 'Donation', status: 'new', receivedAtMs: Date.parse(at), createdAt: at,
    fields: Object.assign({ name, email, mobile, amount: `INR ${amount}` }, x.fields || {}),
    payment: { orderId: id, amount, currency: x.currency || 'inr', paidAt: at }
  }, x.top || {}));
}
async function world() {
  await give('PFA-DON-AAAA1001', '2026-11-11T06:00:00.000Z', 'Asha Rao', 'asha@example.com', '9876500001', 5000, { fields: { cause: 'Cow shelter' } });
  await give('PFA-DON-AAAA1002', '2026-11-28T06:00:00.000Z', 'asha rao', 'Asha@Example.com', '9876500001', 2500);
  await give('PFA-DON-AAAA1003', '2026-11-20T20:00:00.000Z', 'Imran Khan', '', '9876500005', 750);
  await give('PFA-DON-AAAA1004', '2026-11-25T06:00:00.000Z', 'John Smith', 'john@example.com', '', 25.5, { currency: 'usd' });
  await give('PFA-DON-AAAA1005', '2026-11-26T06:00:00.000Z', 'R2D2 99', 'r2@example.com', '9876500010', 300);
  /* never listed: the site's testing, a donation removed, one with nothing paid, and other kinds of record */
  await give('PFA-DON-TEST0001', '2026-10-15T06:00:00.000Z', 'Test Person', 'test@example.com', '9876500099', 10);
  await give('PFA-DON-GONE0001', '2026-11-22T06:00:00.000Z', 'Removed Person', 'gone@example.com', '9876500098', 100, { top: { status: 'removed' } });
  await give('PFA-DON-ZERO0001', '2026-11-22T06:00:00.000Z', 'Unpaid Person', 'unpaid@example.com', '9876500097', 0);
  await db.collection('submissions').doc('PFA-MEM-2026-00003').set({ kind: 'PFA-MEM', status: 'new', receivedAtMs: Date.parse('2026-11-22T06:00:00.000Z'), fields: { name: 'Member Only', email: 'member@example.com' }, payment: { amount: 500, currency: 'inr' } });
}

test('the donors: each once, paid donations only, those to thank first, with everything a certificate needs filled in', async () => {
  await world();
  const list = await donors();
  assert.deepEqual(list.map((d) => d.email || d.name), ['asha@example.com', 'r2@example.com', 'john@example.com', 'Imran Khan'], 'the latest gift first; no testing, nothing removed or unpaid, no member');
  const asha = named(list, 'Asha Rao');
  assert.equal(asha.status, 'due');
  assert.equal(asha.email, 'asha@example.com');
  assert.deepEqual(asha.gifts.map((g) => [g.reference, g.money, g.day]), [['PFA-DON-AAAA1002', '₹2500', '2026-11-28'], ['PFA-DON-AAAA1001', '₹5000', '2026-11-11']], 'two donations, one donor');
  assert.equal(asha.gifts[1].cause, 'Cow shelter');
  assert.equal(asha.line, 'Generous gifts of ₹7500 to the animals', 'gifts not yet thanked are thanked together, as one sum, with no separators in it');
  assert.equal(asha.linePlain, 'A generous gift to the animals');
  assert.equal(asha.date, '2026-11-28', 'the day of the latest gift');
  assert.deepEqual(asha.thanks, ['PFA-DON-AAAA1002', 'PFA-DON-AAAA1001']);
  const imran = named(list, 'Imran Khan');
  assert.equal(imran.email, '');
  assert.equal(imran.line, 'A generous gift of ₹750 to the animals');
  assert.equal(imran.date, '2026-11-21', 'a gift at 1:30 at night in India is that day in India');
  assert.equal(named(list, 'John Smith').line, 'A generous gift of US$25.50 to the animals');
  const odd = list.find((d) => d.email === 'r2@example.com');
  assert.match(odd.nameProblem, /numbers/i, 'a name that cannot go on a certificate is said, not guessed at');
  for (const d of list) assert.ok(d.line.length <= 70 && !/,/.test(d.line), d.line);
  assert.equal(DONORS.lineFor([{ amount: 1e60, currency: 'inr' }], true), DONORS.PLAIN, 'a line too long for the certificate falls back to the plain one');
  assert.equal(DONORS.moneyOf(2901000, 'inr'), '₹2901000');
});

test('the email is shown before anything is issued: the same letter, the number and its link still to come', async () => {
  await world();
  const asha = named(await donors(), 'Asha Rao');
  const body = { action: 'draft', kind: 'donor', colour: 'gold', name: asha.name, line: asha.line, date: asha.date, issuedOn: '2026-12-01', email: asha.email, gifts: asha.thanks };
  const r = await call('POST', { body });
  assert.equal(r.statusCode, 200, JSON.stringify(r.json));
  assert.equal(r.json.to, 'asha@example.com');
  assert.equal(r.json.subject, 'Your PFA certificate of appreciation');
  assert.match(r.json.html, /generous gifts of ₹7500 to the animals/i);
  assert.match(r.json.html, /Dear Asha|Asha,/);
  assert.match(r.json.html, /Given when it is issued/);
  assert.equal((await db.collection('certificates').get()).size, 0, 'nothing is issued by looking');
  assert.equal(logged.length, 0);
  const bad = await call('POST', { body: Object.assign({}, body, { name: 'R2D2 99' }) });
  assert.equal(bad.statusCode, 422);
  assert.equal(bad.json.field, 'name');
});

test('issued from the list, a certificate keeps the gifts it thanks; the donor is Thanked, and To thank again only for a new gift', async () => {
  await world();
  const asha = named(await donors(), 'Asha Rao');
  const issue = await call('POST', { body: { action: 'issue', kind: 'donor', name: asha.name, line: asha.line, date: asha.date, issuedOn: '2026-12-01', email: asha.email, gifts: asha.thanks } });
  assert.equal(issue.statusCode, 200, JSON.stringify(issue.json));
  const cert = issue.json.certificate;
  assert.match(cert.number, /^PFA-DNR-[A-HJ-NP-Z2-9]{8}$/);
  assert.deepEqual(cert.gifts, ['PFA-DON-AAAA1002', 'PFA-DON-AAAA1001']);
  assert.equal(cert.line, 'Generous gifts of ₹7500 to the animals');
  let now = named(await donors(), 'Asha Rao');
  assert.equal(now.status, 'thanked');
  assert.deepEqual(now.thanks, []);
  assert.equal(now.certificates[0].number, cert.number);
  assert.equal((await donors())[0].status, 'due', 'those still to thank stay first');
  assert.equal((await donors()).at(-1).name, 'Asha Rao');
  /* she gives again */
  await give('PFA-DON-AAAA1009', '2026-12-01T04:00:00.000Z', 'Asha Rao', 'asha@example.com', '9876500001', 1000);
  now = named(await donors(), 'Asha Rao');
  assert.equal(now.status, 'due');
  assert.deepEqual(now.thanks, ['PFA-DON-AAAA1009'], 'for the new gift alone');
  assert.equal(now.line, 'A generous gift of ₹1000 to the animals');
  assert.equal(now.certificates[0].number, cert.number, 'and the earlier certificate is still shown');
  /* a withdrawn certificate thanks nothing */
  const gone = await call('POST', { body: { action: 'revoke', number: cert.number, reason: 'Issued with the wrong amount' } });
  assert.equal(gone.statusCode, 200);
  now = named(await donors(), 'Asha Rao');
  assert.deepEqual(now.thanks, ['PFA-DON-AAAA1009', 'PFA-DON-AAAA1002', 'PFA-DON-AAAA1001']);
  assert.deepEqual(now.certificates, []);
});

test('a donor certificate made by hand before this counts for its donor: by its email, or its exact name when it has none', async () => {
  await world();
  const col = db.collection('certificates');
  await col.doc('PFA-DNR-K7M2Q9XB').set({ number: 'PFA-DNR-K7M2Q9XB', kind: 'donor', name: 'John Smith', email: 'JOHN@example.com', issuedOn: '2026-11-27', issuedAt: '2026-11-27T06:00:00.000Z', revoked: false });
  await col.doc('PFA-DNR-K7M2Q9XC').set({ number: 'PFA-DNR-K7M2Q9XC', kind: 'donor', name: 'Imran Khan', issuedOn: '2026-11-22', issuedAt: '2026-11-22T06:00:00.000Z', revoked: false });
  await col.doc('PFA-VOL-K7M2Q9XD').set({ number: 'PFA-VOL-K7M2Q9XD', kind: 'volunteer', name: 'Asha Rao', email: 'asha@example.com', issuedOn: '2026-11-29', issuedAt: '2026-11-29T06:00:00.000Z', revoked: false });
  const list = await donors();
  assert.equal(named(list, 'John Smith').status, 'thanked');
  assert.equal(named(list, 'Imran Khan').status, 'thanked');
  assert.equal(named(list, 'Asha Rao').status, 'due', 'a volunteer certificate is not thanks for a gift');
  /* a gift after that certificate is new */
  await give('PFA-DON-AAAA1010', '2026-11-30T06:00:00.000Z', 'John Smith', 'john@example.com', '', 40, { currency: 'usd' });
  const john = named(await donors(), 'John Smith');
  assert.equal(john.status, 'due');
  assert.deepEqual(john.thanks, ['PFA-DON-AAAA1010']);
});

test('the gifts a certificate names must be donation numbers; any other certificate takes none', async () => {
  assert.deepEqual(DONORS.giftsOf(['pfa-don-aaaa1001', 'PFA-DON-AAAA1001', 'PFA-DON-2026-00088']), ['PFA-DON-AAAA1001', 'PFA-DON-2026-00088']);
  assert.equal(DONORS.giftsOf(['PFA-MEM-2026-00003']), null);
  assert.equal(DONORS.giftsOf('PFA-DON-AAAA1001'), null);
  assert.equal(DONORS.giftsOf(Array(61).fill('PFA-DON-AAAA1001')), null);
  const bad = await call('POST', { body: { action: 'issue', kind: 'donor', name: 'Asha Rao', issuedOn: '2026-12-01', gifts: ['<script>'] } });
  assert.equal(bad.statusCode, 422);
  assert.equal(bad.json.field, 'gifts');
  const vol = await call('POST', { body: { action: 'issue', kind: 'volunteer', name: 'Asha Rao', line: 'Feeding drives in Udupi', issuedOn: '2026-12-01', gifts: ['PFA-DON-AAAA1001'] } });
  assert.equal(vol.statusCode, 200, JSON.stringify(vol.json));
  assert.deepEqual(vol.json.certificate.gifts, []);
  const plain = await call('POST', { body: { action: 'issue', kind: 'donor', name: 'Asha Rao', issuedOn: '2026-12-01' } });
  assert.equal(plain.statusCode, 200, 'a donor certificate written by hand still needs no gift');
});

test('reading the donors is one query of the donations and one of the certificates, and writes nothing', async () => {
  await world();
  const asked = [];
  const real = db.collection.bind(db);
  db.collection = (name) => { asked.push(name); return real(name); };
  const before = JSON.stringify(db.dump());
  await donors();
  assert.deepEqual(asked.sort(), ['certificates', 'submissions']);
  assert.equal(JSON.stringify(db.dump()), before);
  assert.doesNotMatch(read('lib/certificate-donors.js'), /\.doc\(|\.batch\(|runTransaction/, 'it reaches for no single record and no write');
});

/* ---- the panel ---------------------------------------------------------- */

async function panel(answer) {
  const { JSDOM, VirtualConsole } = require('jsdom');
  const calls = [];
  const dom = new JSDOM('<!doctype html><body><div class="pane" data-pane="certificates"></div></body>', { runScripts: 'outside-only', url: 'https://pfa.test/admin.html', virtualConsole: new VirtualConsole() });
  const w = dom.window;
  w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); this.dispatchEvent(new w.Event('close')); };
  w.HTMLCanvasElement.prototype.getContext = () => null;
  w.Element.prototype.scrollIntoView = function () {};
  const $ = (s) => w.document.querySelector(s);
  w.PFAAdmin = {
    $, esc: (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    say(n, t, tone) { if (!n) return; n.textContent = t || ''; if (tone) n.setAttribute('data-tone', tone); else n.removeAttribute('data-tone'); },
    api(url, o) { const body = o && o.body; calls.push({ url, body }); return Promise.resolve().then(() => answer(url, body)); },
    on(sel, ev, h) { const n = $(sel); if (n) n.addEventListener(ev, h); },
    certificates() { return w.PFACertPane ? w.PFACertPane.rows() : []; }, dayOf: (iso) => String(iso || '').slice(0, 10)
  };
  w.eval(read('assets/certificate.js'));
  w.PFACertificate.draw = () => {};
  w.PFACertificate.load = () => Promise.resolve();
  w.PFACertificate.pdf = (d) => Promise.resolve(new w.Blob([`%PDF-${d.number}`], { type: 'application/pdf' }));
  w.eval(read('assets/admin-donors.js'));
  w.eval(read('assets/admin-cert-pane.js'));
  const settle = async () => { for (let i = 0; i < 60; i += 1) await new Promise((r) => setImmediate(r)); };
  w.PFACertPane.prefill({ kind: 'donor' });
  w.PFACertPane.open();
  await settle();
  w.PFACertPane.prefill({ kind: 'donor' });
  await settle();
  const fire = (node, type) => node.dispatchEvent(new w.Event(type, { bubbles: true }));
  const rowOf = (name) => [...w.document.querySelectorAll('[data-cd-slot] tbody tr')].find((tr) => tr.textContent.includes(name));
  return { w, $, calls, settle, fire, rowOf, close: () => w.close() };
}

test('the panel: the donors open with Donor appreciation; ticked together they are previewed, then issued and sent one after another', async () => {
  await world();
  const sent = [];
  let n = 0;
  const server = async (url, body) => {
    if (!body && url.includes('donors=1')) return { ok: true, donors: await donors(), today: '2026-12-01' };
    if (!body) return { ok: true, certificates: (await call('GET')).json.certificates, today: '2026-12-01', layout: null };
    if (body.action === 'preview') return { ok: true, to: body.email, subject: 's', html: '<p>email</p>', token: `tok-${body.number}` };
    if (body.action === 'email') { sent.push({ number: body.number, to: body.email, token: body.token, pdf: Buffer.from(body.pdf, 'base64').toString() }); return { ok: true, state: 'sent', to: body.email, verifyUrl: 'https://pfa.test/v' }; }
    n += 1;
    const r = await call('POST', { body });
    if (r.statusCode !== 200) { const e = new Error(r.json.message); e.data = r.json; throw e; }
    return r.json;
  };
  const p = await panel(server);
  try {
    assert.equal(p.$('.cd-head p').textContent, '4 to thank · 0 thanked');
    assert.equal(p.w.document.querySelectorAll('[data-cd-slot] tbody tr').length, 4);
    const html = p.$('[data-cd-slot]').innerHTML;
    assert.ok(html.indexOf('Donors') < html.length && p.$('[data-pane="certificates"] .ct').innerHTML.indexOf('data-cd-slot') < p.$('[data-pane="certificates"] .ct').innerHTML.indexOf('ct-fields'), 'the donors come before the form');
    assert.match(p.rowOf('Asha Rao').textContent, /₹2500.*28 Nov 2026.*and 1 earlier gift.*Generous gifts of ₹7500 to the animals/);
    assert.match(p.rowOf('Imran Khan').textContent, /No email on record/);
    const odd = p.rowOf('r2@example.com');
    assert.equal(odd.querySelector('[data-cd="pick"]').disabled, true, 'a name that cannot be printed is not sent blind');
    assert.equal(odd.querySelector('[data-cd="preview"]'), null);
    assert.ok(odd.querySelector('[data-cd="fill"]'));
    assert.equal(p.$('[data-cd="batch"]').disabled, true);

    /* without the amount: one tick */
    const amount = p.$('[data-cd="amount"]'); amount.checked = false; p.fire(amount, 'change');
    assert.match(p.rowOf('Asha Rao').textContent, /A generous gift to the animals/);
    const again = p.$('[data-cd="amount"]'); again.checked = true; p.fire(again, 'change');

    /* fill in the form: the old way, with the donor already in */
    p.rowOf('Asha Rao').querySelector('[data-cd="fill"]').click();
    assert.deepEqual(['#ctName', '#ctLine', '#ctDate', '#ctEmail'].map((id) => p.$(id).value), ['Asha Rao', 'Generous gifts of ₹7500 to the animals', '2026-11-28', 'asha@example.com']);
    assert.deepEqual(p.w.PFACertPane.data().gifts, ['PFA-DON-AAAA1002', 'PFA-DON-AAAA1001']);
    p.$('#ctName').value = 'Someone Else';
    assert.equal(p.w.PFACertPane.data().gifts, undefined, 'a different name typed over it is not thanked for her gifts');
    p.$('#ctName').value = '';

    /* three together: one has no email */
    for (const name of ['Asha Rao', 'John Smith', 'Imran Khan']) { const c = p.rowOf(name).querySelector('[data-cd="pick"]'); c.checked = true; p.fire(c, 'change'); }
    assert.equal(p.$('[data-cd="batch"]').textContent, 'Preview and send to 3 chosen');
    p.$('[data-cd="batch"]').click();
    await p.settle();
    const dlg = p.$('#cdSend-cert');
    assert.ok(dlg.hasAttribute('open'));
    assert.match(dlg.querySelector('.rgm-sub').textContent, /3 certificates\..*1 has no email on record: issued and kept to download, not sent\./);
    assert.equal(dlg.querySelector('[data-cdm="send"]').textContent, 'Issue all 3 and send 2');
    assert.equal(dlg.querySelector('[data-cdm-at]').textContent, '1 of 3');
    assert.equal(dlg.querySelector('[data-cdm-name]').textContent, 'Asha Rao');
    assert.match(dlg.querySelector('[data-cdm-frame]').getAttribute('srcdoc'), /generous gifts of ₹7500/i, 'her email, as it will go');
    assert.equal(n, 1, 'only the email was asked for: nothing issued yet');
    assert.equal((await db.collection('certificates').get()).size, 0);
    dlg.querySelector('[data-cdm="next"]').click(); await p.settle();
    dlg.querySelector('[data-cdm="next"]').click(); await p.settle();
    assert.equal(dlg.querySelector('[data-cdm-name]').textContent, 'Imran Khan');
    assert.equal(dlg.querySelector('[data-cdm-to]').textContent, 'No email on record');
    assert.match(dlg.querySelector('[data-cdm-none]').textContent, /Nothing is emailed/);

    dlg.querySelector('[data-cdm="send"]').click();
    await p.settle(); await p.settle();
    assert.equal(dlg.querySelector('.rgm-head h3').textContent, 'Done');
    assert.equal(dlg.querySelector('.rgm-sub').textContent, '3 of 3 went through.');
    const kept = (await db.collection('certificates').get()).docs.map((d) => d.data());
    assert.equal(kept.length, 3);
    assert.deepEqual(kept.map((c) => c.name).sort(), ['Asha Rao', 'Imran Khan', 'John Smith']);
    assert.deepEqual(kept.find((c) => c.name === 'Asha Rao').gifts, ['PFA-DON-AAAA1002', 'PFA-DON-AAAA1001']);
    assert.deepEqual(sent.map((s) => s.to), ['asha@example.com', 'john@example.com'], 'in the order chosen, never to the one without an email');
    for (const s of sent) {
      assert.equal(s.token, `tok-${s.number}`, 'each sent with the token of its own preview');
      assert.equal(s.pdf, `%PDF-${s.number}`, 'and its own certificate, with its number on it');
    }
    assert.equal(logged.filter((l) => l.action === 'certificate-issued').length, 3, 'each one in the audit log');
    dlg.querySelector('[data-cdm="cancel"]').click();
    await p.settle();
    assert.equal(p.$('.cd-head p').textContent, '1 to thank · 3 thanked');
    assert.match(p.$('details.ct-list summary').textContent, /Issued certificates \(3\)/);
    assert.equal(p.$('[data-cd-say]').textContent, '3 of 3 certificates went through.');
  } finally { p.close(); }
});

test('the panel: one that fails is said by name and the rest still go; nobody is sent twice', async () => {
  await world();
  const sent = [];
  const server = async (url, body) => {
    if (!body && url.includes('donors=1')) return { ok: true, donors: await donors(), today: '2026-12-01' };
    if (!body) return { ok: true, certificates: [], today: '2026-12-01', layout: null };
    if (body.action === 'preview') return { ok: true, to: body.email, subject: 's', html: '<p>email</p>', token: 't' };
    if (body.action === 'email') { if (body.email === 'john@example.com') throw new Error('The mail server did not answer.'); sent.push(body.email); return { ok: true, state: 'sent', to: body.email, verifyUrl: 'v' }; }
    const r = await call('POST', { body });
    if (r.statusCode !== 200) { const e = new Error(r.json.message); e.data = r.json; throw e; }
    return r.json;
  };
  const p = await panel(server);
  try {
    for (const name of ['John Smith', 'Asha Rao']) { const c = p.rowOf(name).querySelector('[data-cd="pick"]'); c.checked = true; p.fire(c, 'change'); }
    p.$('[data-cd="batch"]').click(); await p.settle();
    const dlg = p.$('#cdSend-cert');
    dlg.querySelector('[data-cdm="send"]').click();
    await p.settle(); await p.settle();
    assert.equal(dlg.querySelector('.rgm-head h3').textContent, 'Done, with some to look at');
    const rows = [...dlg.querySelectorAll('.cdm-done tr')].map((tr) => tr.textContent);
    assert.match(rows.find((r) => r.includes('John Smith')), /Issued PFA-DNR-[A-Z0-9]{8}, not emailed: The mail server did not answer\. Use Email in Issued certificates\./);
    assert.match(rows.find((r) => r.includes('Asha Rao')), /Sent to asha@example\.com/);
    assert.deepEqual(sent, ['asha@example.com']);
    dlg.querySelector('[data-cdm="cancel"]').click(); await p.settle();
    /* John's certificate stands, so he is not offered again: it is emailed from the list */
    p.$('[data-cd="show"]').value = 'thanked'; p.fire(p.$('[data-cd="show"]'), 'change');
    const john = p.rowOf('John Smith');
    assert.match(john.textContent, /not emailed yet/);
    assert.ok(john.querySelector('[data-ct-mail]'), 'with Email it beside him');
    assert.equal(john.querySelector('[data-cd="pick"]'), null);
  } finally { p.close(); }
});

test('the panel carries it: loaded with the page, in the build, nothing cut off, the tick clear of its words', () => {
  const admin = read('admin.html');
  assert.match(admin, /<script src="assets\/admin-donors\.js"><\/script>\s*<script src="assets\/admin-cert-pane\.js"><\/script>/);
  assert.match(read('scripts/build-firebase.js'), /'assets\/admin-donors\.js'/);
  assert.ok(fs.statSync(path.join(ROOT, 'admin.html')).size < 409600, 'the panel stays under its ceiling');
  const js = read('assets/admin-donors.js');
  assert.doesNotMatch(js, /text-overflow|[\u2013\u2014\u2192\u2197]/, 'no ellipsis, no long dashes, no arrows');
  assert.match(js, /\.cd-tick\{display:inline-flex;align-items:center;gap:10px/, 'a tick stands 10 pixels clear of its words');
  assert.match(js, /\.cd td\{overflow-wrap:anywhere\}/);
  assert.match(js, /@media \(max-width:760px\)\{\.cd thead\{display:none\}/, 'a card for each donor on a phone');
  /* the old email card no longer says " to " with no dates for a certificate that has none */
  assert.match(read('assets/admin-certificates.js'), /\(cert\.kind \|\| 'internship'\) === 'internship' \? long\(cert\.startDate\) \+ ' to ' \+ long\(cert\.endDate\) : \(cert\.line/);
});

/* ---- the Letter studio, and who it has been sent to ------------------------ */

/* Owner, 1 Dec 2026, of the Letter studio's certificate of appreciation:
   "this as well"; and: "there has to be audit trail of to who it has been
   sent". */

const LROUTE = require('../lib/routes/admin/letters');
const L = require('../lib/letters');

function lcall(method, { body, query } = {}) {
  const mailed = lcall.mailed;
  const handler = LROUTE.createHandler({
    getDb: () => db, requireAdmin: async () => ({ uid: 'u1', email: 'office@pfa.test', name: 'Office', role: 'super' }), now: () => NOW,
    fileStore: { put: async (p) => ({ storage: 'gcs', bucket: 't', path: p }), read: async () => null },
    signatureVault: { pictureFor: async () => null },
    queue: { queueEmail: async (m) => { mailed.push(m.to); return { created: true, emailId: `e${mailed.length}`, claimToken: 'c' }; }, recordEmailResult: async () => {} },
    mail: { isConfigured: () => true, deliver: async () => ({ providerId: 'p' }) }
  });
  return new Promise((resolve, reject) => {
    const out = { statusCode: 200 };
    const response = { get statusCode() { return out.statusCode; }, set statusCode(v) { out.statusCode = v; }, setHeader() {}, end(raw) { try { out.json = JSON.parse(String(raw || '{}')); } catch (_) { out.json = null; } resolve(out); } };
    Promise.resolve(handler({ method, url: '/api/admin/letters', query: query || {}, body, headers: {} }, response)).catch(reject);
  });
}
lcall.mailed = [];
const letterDonors = async () => { const r = await lcall('GET', { query: { donors: '1' } }); assert.equal(r.statusCode, 200, JSON.stringify(r.json)); return r.json; };
function letterTo(d) {
  const t = L.TEMPLATES.appreciation;
  const fill = (s) => String(s || '').split('[Name]').join(d.name).split('[Amount]').join(d.amount);
  return { kind: 'appreciation', date: '2026-12-01', recipient: d.addressBlock, subject: fill(t.subject), salutation: fill(t.salutation), body: fill(t.body), closing: fill(t.closing), person: { id: '', name: d.name, email: d.email, mobile: d.mobile }, email: d.email, amount: d.amount, donation: d.thanks[0], gifts: d.thanks };
}

test('the Letter studio lists the same donors, with the address and the sum for the letter; its email is shown before issuing', async () => {
  await world();
  await db.collection('submissions').doc('PFA-DON-AAAA1002').set({ fields: { name: 'asha rao', email: 'Asha@Example.com', mobile: '9876500001', address: '14 Lake Road, Kadri', city: 'Mangaluru', pin: '575002', state: 'Karnataka' } }, { merge: true });
  const out = await letterDonors();
  assert.equal(out.donors.length, 4);
  const asha = named(out.donors, 'Asha Rao');
  assert.equal(asha.status, 'due');
  assert.equal(asha.amount, '₹7500', 'the gifts not yet thanked, as one sum');
  assert.match(asha.addressBlock, /14 Lake Road, Kadri, Mangaluru 575002/);
  assert.match(asha.recipient, /^Asha Rao\n14 Lake Road/);
  assert.equal(asha.donations.length, 2, 'their donations, as the studio lists them');
  assert.deepEqual(out.trail, []);
  const draft = await lcall('POST', { body: { action: 'mail-draft', letter: letterTo(asha) } });
  assert.equal(draft.statusCode, 200, JSON.stringify(draft.json));
  assert.equal(draft.json.to, 'asha@example.com');
  assert.match(draft.json.subject, /certificate of appreciation/i);
  assert.doesNotMatch(draft.json.subject, /Given when/);
  assert.match(draft.json.html, /Given when it is issued/);
  assert.equal((await db.collection('letters').get()).size, 0, 'nothing issued by looking');
  const blank = await lcall('POST', { body: { action: 'mail-draft', letter: Object.assign(letterTo(asha), { body: 'Thank you for [Amount].' }) } });
  assert.equal(blank.statusCode, 422, 'a letter with a blank left in it is not shown as ready');
});

test('a letter issued from the list thanks its gifts; the trail says who it was sent to, when, by whom; withdrawn, they are To thank again', async () => {
  await world();
  lcall.mailed = [];
  const asha = named((await letterDonors()).donors, 'Asha Rao');
  const issued = await lcall('POST', { body: { action: 'issue', letter: letterTo(asha) } });
  assert.equal(issued.statusCode, 200, JSON.stringify(issued.json).slice(0, 300));
  const number = issued.json.letter.number;
  const kept = (await db.collection('letters').get()).docs[0].data();
  assert.deepEqual(kept.gifts, ['PFA-DON-AAAA1002', 'PFA-DON-AAAA1001']);
  assert.equal(kept.amount, '₹7500');
  let out = await letterDonors();
  assert.equal(named(out.donors, 'Asha Rao').status, 'thanked');
  assert.equal(named(out.donors, 'Asha Rao').certificates[0].number, number);
  assert.equal(named(out.donors, 'Asha Rao').certificates[0].sentTo, '', 'issued, not emailed yet');
  assert.deepEqual(out.trail, [], 'nothing sent yet, nothing on the trail');
  /* a letter is not a certificate, nor a certificate a letter */
  assert.equal(named(await donors(), 'Asha Rao').status, 'due', 'the Certificates page still has her to thank');

  const sent = await lcall('POST', { body: { action: 'email', number, email: asha.email } });
  assert.equal(sent.statusCode, 200, JSON.stringify(sent.json));
  assert.deepEqual(lcall.mailed, ['asha@example.com']);
  out = await letterDonors();
  assert.equal(out.trail.length, 1);
  assert.deepEqual([out.trail[0].to, out.trail[0].name, out.trail[0].number, out.trail[0].by, out.trail[0].state, out.trail[0].withdrawn], ['asha@example.com', 'Asha Rao', number, 'office@pfa.test', 'sent', false]);
  assert.equal(out.trail[0].at, new Date(NOW).toISOString());
  assert.equal(named(out.donors, 'Asha Rao').certificates[0].sentTo, 'asha@example.com');
  assert.ok(logged.some((l) => l.action === 'letter-emailed' && /Asha Rao, to asha@example\.com: sent/.test(l.detail)), 'and the audit log has its own line');
  /* sent again to another address: both stay on the trail */
  await lcall('POST', { body: { action: 'email', number, email: 'asha.office@example.com' } });
  out = await letterDonors();
  assert.deepEqual(out.trail.map((t) => t.to).sort(), ['asha.office@example.com', 'asha@example.com']);

  const off = await lcall('POST', { body: { action: 'withdraw', number, reason: 'Wrong amount on it' } });
  assert.equal(off.statusCode, 200);
  out = await letterDonors();
  assert.equal(named(out.donors, 'Asha Rao').status, 'due');
  assert.equal(out.trail.length, 2, 'what was sent stays on the trail');
  assert.ok(out.trail.every((t) => t.withdrawn), 'marked as withdrawn since');
});

test('the trail of the donor certificates: every send, the latest first, and only donor certificates', async () => {
  await world();
  const col = db.collection('certificates');
  await col.doc('PFA-DNR-K7M2Q9XB').set({ number: 'PFA-DNR-K7M2Q9XB', kind: 'donor', name: 'John Smith', email: 'john@example.com', issuedOn: '2026-11-27', issuedAt: '2026-11-27T06:00:00.000Z', revoked: false,
    sends: [{ at: '2026-11-27T06:05:00.000Z', by: 'office@pfa.test', to: 'jon@example.com', state: 'queued', emailId: 'e1' }, { at: '2026-11-28T09:00:00.000Z', by: 'desk@pfa.test', to: 'john@example.com', state: 'sent', emailId: 'e2' }] });
  await col.doc('PFA-DNR-K7M2Q9XC').set({ number: 'PFA-DNR-K7M2Q9XC', kind: 'donor', name: 'Imran Khan', issuedOn: '2026-11-22', issuedAt: '2026-11-22T06:00:00.000Z', revoked: false });
  await col.doc('PFA-INT-K7M2Q9XD').set({ number: 'PFA-INT-K7M2Q9XD', kind: 'internship', name: 'An Intern', sends: [{ at: '2026-11-29T06:00:00.000Z', to: 'intern@example.com', state: 'sent' }] });
  const r = await call('GET', { query: { donors: '1' } });
  assert.deepEqual(r.json.trail.map((t) => [t.at, t.to, t.state, t.by, t.number, t.name]), [
    ['2026-11-28T09:00:00.000Z', 'john@example.com', 'sent', 'desk@pfa.test', 'PFA-DNR-K7M2Q9XB', 'John Smith'],
    ['2026-11-27T06:05:00.000Z', 'jon@example.com', 'queued', 'office@pfa.test', 'PFA-DNR-K7M2Q9XB', 'John Smith']
  ]);
  assert.deepEqual(DONORS.trailOf([{ number: 'X', sends: [null, { at: '2026-01-01T00:00:00.000Z' }, 'x'] }]), [], 'a send with no address is not a send');
});

test('the panel, Letter studio: the letter in the form, made out to each donor; the trail under the list, and as a CSV', async () => {
  await world();
  const { JSDOM, VirtualConsole } = require('jsdom');
  const dom = new JSDOM('<!doctype html><body><div class="pane" data-pane="letters"><section class="cd" data-cd-slot="letter"></section></div></body>', { runScripts: 'outside-only', url: 'https://pfa.test/admin.html', virtualConsole: new VirtualConsole() });
  const w = dom.window;
  w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); this.dispatchEvent(new w.Event('close')); };
  const $ = (s) => w.document.querySelector(s);
  const posted = [];
  const out = await letterDonors();
  const trail = [{ at: '2026-11-30T10:30:00.000Z', to: 'old@example.com', state: 'sent', by: 'desk@pfa.test', number: 'PFA-LET-AAAAAAAA', name: 'Old, "Donor"', withdrawn: false }];
  let n = 0;
  w.PFAAdmin = {
    $, esc: (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    say(node, t, tone) { if (!node) return; node.textContent = t || ''; if (tone) node.setAttribute('data-tone', tone); },
    api(url, o) {
      const body = o && o.body;
      if (!body) return Promise.resolve({ ok: true, donors: out.donors, trail });
      posted.push(body);
      if (body.action === 'preview') return Promise.resolve({ ok: true, pdf: 'JVBERi0=' });
      if (body.action === 'mail-draft') return Promise.resolve({ ok: true, to: body.letter.email, subject: 'Your PFA certificate of appreciation', html: '<p>mail</p>' });
      if (body.action === 'issue') { n += 1; return Promise.resolve({ ok: true, letter: { number: `PFA-LET-BBBBBBB${n}`, name: body.letter.name } }); }
      return Promise.resolve({ ok: true, state: 'sent', to: body.email, letter: { number: body.number, sent: { to: body.email } } });
    },
    on() {}
  };
  const form = { kind: 'appreciation', date: '2026-12-01', recipient: 'Somebody Else Road', subject: 'CERTIFICATE OF APPRECIATION', salutation: 'Dear Nishad Shally,', body: 'This Certificate is proudly presented to\n\n**Nishad Shally**\n\nfor your generous contribution of [Amount] to **People for Animals**.', closing: 'With heartfelt gratitude and best wishes.', signed: true, sealed: true, signName: 'Smt. Maneka Sanjay Gandhi', layout: { sigY: 0 }, email: 'nishad@example.com', person: { id: 'P1', name: 'Nishad Shally', email: 'nishad@example.com' }, amount: '', donation: '' };
  const filled = []; const drawn = []; const joined = [];
  w.PFALetters = { values: () => JSON.parse(JSON.stringify(form)), shown: () => ({ name: 'Nishad Shally', amount: '' }), choose: (d) => filled.push(d.name), added: (rows) => joined.push(...rows), drawInto: (holder, b64) => { drawn.push(b64); return Promise.resolve(); } };
  w.eval(read('assets/admin-donors.js'));
  const settle = async () => { for (let i = 0; i < 60; i += 1) await new Promise((r) => setImmediate(r)); };
  w.PFADonors.letters.mount($('[data-cd-slot="letter"]'));
  await settle();
  try {
    const rowOf = (name) => [...w.document.querySelectorAll('[data-cd-slot] tbody tr[data-cd-key]')].find((tr) => tr.textContent.includes(name));
    assert.match(rowOf('Asha Rao').textContent, /Thanked for ₹7500/);
    assert.equal($('[data-cd="amount"]'), null, 'the letter itself says whether there is an amount: no tick here');
    assert.equal(rowOf('r2@example.com').querySelector('[data-cd="pick"]').disabled, false, 'a letter takes a name as it is written');
    rowOf('John Smith').querySelector('[data-cd="fill"]').click();
    assert.deepEqual(filled, ['John Smith']);

    /* the trail */
    assert.equal($('[data-cd-trail] summary').textContent, 'Who it has been sent to (1)');
    assert.match($('[data-cd-trail] tbody tr').textContent, /30 Nov 2026.*Old, "Donor"old@example\.com.*PFA-LET-AAAAAAAA.*desk@pfa\.test.*Sent/);
    let csvText = '';
    w.Blob = class { constructor(parts) { csvText = parts.join(''); } };
    w.URL.createObjectURL = () => 'blob:x';
    w.HTMLAnchorElement.prototype.click = function () {};
    $('[data-cd="csv"]').click();
    assert.match(csvText, /^\ufeffWhen \(India\),Name,Sent to,Letter number,Sent by,Result,Withdrawn since\r\n/);
    assert.match(csvText, /"Old, ""Donor""",old@example\.com,PFA-LET-AAAAAAAA,desk@pfa\.test,Sent,\r\n$/);

    for (const name of ['Asha Rao', 'Imran Khan']) { const c = rowOf(name).querySelector('[data-cd="pick"]'); c.checked = true; c.dispatchEvent(new w.Event('change', { bubbles: true })); }
    $('[data-cd="batch"]').click();
    await settle();
    const dlg = $('#cdSend-letter');
    assert.match(dlg.querySelector('.rgm-sub').textContent, /2 letters\./);
    assert.deepEqual(drawn, ['JVBERi0='], 'the letter itself is shown, as the server makes it');
    const shown = posted.find((b) => b.action === 'preview').letter;
    assert.equal(shown.salutation, 'Dear Asha Rao,', 'her name where the form names whoever is in it now');
    assert.match(shown.body, /\*\*Asha Rao\*\*[\s\S]*contribution of ₹7500 to/);
    assert.doesNotMatch(JSON.stringify(shown), /Nishad|\[Amount\]|\[Name\]|Somebody Else Road/);
    assert.equal(shown.recipient, named(out.donors, 'Asha Rao').addressBlock, 'her address alone, as the letter names her');
    assert.deepEqual([shown.email, shown.amount, shown.donation, shown.gifts], ['asha@example.com', '₹7500', 'PFA-DON-AAAA1002', ['PFA-DON-AAAA1002', 'PFA-DON-AAAA1001']]);
    assert.deepEqual(shown.layout, { sigY: 0 }, 'the signature and seal where the form has them');
    /* owner, 1 Dec 2026: "how come date is 21nov for all.. the date has to be
       date when the donation came in" */
    assert.equal(form.date, '2026-12-01');
    assert.equal(shown.date, '2026-11-28', 'dated the day her latest gift came in, not the day in the form');
    assert.match(rowOf('Asha Rao').textContent, /Thanked for \u20b97500, dated 28 Nov 2026/);
    assert.match(rowOf('Imran Khan').textContent, /dated 21 Nov 2026/, 'each donor their own day, in India');
    assert.match(dlg.querySelector('[data-cdm-line]').textContent, /Dated 28 Nov 2026/);
    assert.equal(posted.filter((b) => b.action === 'issue').length, 0);
    dlg.querySelector('[data-cdm="send"]').click();
    await settle(); await settle();
    assert.deepEqual(posted.filter((b) => b.action === 'issue').map((b) => b.letter.name), ['Asha Rao', 'Imran Khan']);
    assert.deepEqual(posted.filter((b) => b.action === 'issue').map((b) => b.letter.date), ['2026-11-28', '2026-11-21'], 'issued with each donor\'s own date');
    assert.deepEqual(posted.filter((b) => b.action === 'email').map((b) => [b.number, b.email]), [['PFA-LET-BBBBBBB1', 'asha@example.com']], 'emailed with its own reference; never the one without an email');
    assert.equal(dlg.querySelector('.rgm-sub').textContent, '2 of 2 went through.');
    dlg.querySelector('[data-cdm="cancel"]').click();
    await settle();
    assert.deepEqual(joined.map((r) => r.number), ['PFA-LET-BBBBBBB1', 'PFA-LET-BBBBBBB2'], 'they join Letters issued');
  } finally { w.close(); }

  const studio = read('assets/admin-letters.js');
  /* in the studio itself too: a donor filled in, a person picked with a donation, a donation chosen from theirs */
  assert.match(studio, /dateFrom\(d\.date\);\s*setAmount\(d\.amount\);/);
  assert.match(studio, /if \(d\) dateFrom\(istDay\(d\.at\)\);/);
  assert.match(studio, /if \(chosen\) \{ dateFrom\(istDay\(chosen\.at\)\); return setAmount\(chosen\.money\); \}/);
  assert.match(studio, /new Date\(ms \+ 330 \* 60000\)\.toISOString\(\)\.slice\(0, 10\)/, 'the day in India');
  assert.match(studio, /<section class="cd ls-donors" data-cd-slot="letter" aria-label="Donors" hidden><\/section><div class="ls">/, 'the donors come before the form');
  assert.match(studio, /var on = Boolean\(field\('kind'\)\) && field\('kind'\)\.value === 'appreciation';/, 'only with the certificate of appreciation');
  assert.match(read('admin.html'), /<script src="assets\/admin-donors\.js"><\/script>[\s\S]*<script src="assets\/admin-letters\.js"><\/script>/);
});

test('the time of a donation reaches the studio as a plain time, whatever way the record kept it', async () => {
  const { Timestamp } = require('firebase-admin/firestore');
  await db.collection('submissions').doc('PFA-DON-AAAA2001').set({ kind: 'PFA-DON', fields: { name: 'A' }, payment: { amount: 100, currency: 'inr', paidAt: '2026-11-20T20:00:00.000Z' } });
  await db.collection('submissions').doc('PFA-DON-AAAA2002').set({ kind: 'PFA-DON', fields: { name: 'A' }, payment: { amount: 200, currency: 'inr' }, receivedAtMs: Date.parse('2026-11-25T06:00:00.000Z') });
  await db.collection('submissions').doc('PFA-DON-AAAA2003').set({ kind: 'PFA-DON', fields: { name: 'A' }, payment: { amount: 300, currency: 'inr' }, createdAt: Timestamp.fromMillis(Date.parse('2026-11-27T06:00:00.000Z')) });
  const list = await L.donationsOf(db, { records: ['PFA-DON-AAAA2001', 'PFA-DON-AAAA2002', 'PFA-DON-AAAA2003'].map((id) => ({ id, category: 'donor' })) });
  assert.deepEqual(list.map((g) => [g.reference, g.at]), [['PFA-DON-AAAA2003', '2026-11-27T06:00:00.000Z'], ['PFA-DON-AAAA2002', '2026-11-25T06:00:00.000Z'], ['PFA-DON-AAAA2001', '2026-11-20T20:00:00.000Z']], 'the latest first');
});
