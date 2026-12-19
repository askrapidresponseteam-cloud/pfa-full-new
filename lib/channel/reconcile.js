'use strict';

/* Model C: the partner's booking report, imported.

   When a partner cannot yet send events, it sends PFA its list of bookings
   that came with a PFA referral reference, as a CSV, and an administrator
   (or the partner, from its portal) loads it here. Columns, by name, in any
   order:

     referral_id        PFA's reference (PFA-R-...), required
     booking_id         the partner's own booking number, required
     booking_status     confirmed, completed, cancelled, refunded
     payment_status     paid, failed, refunded
     amount             what was paid, in rupees
     updated_at         when the partner last changed it (ISO date)

   A row counts only when its referral is one PFA made for this partner: a
   row with a reference PFA does not know, or another partner's, is
   reported back and changes nothing. Loading the same report twice changes
   nothing the second time. Every run is kept (reconciliationRuns) with who
   loaded it and what each row did. */

const crypto = require('crypto');
const M = require('./model');
const ATT = require('./attribution');
const BOOK = require('./bookings');
const { C, text } = M;

const MAX_ROWS = 2000;

function parseCsv(source) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const s = String(source || '').replace(/^\ufeff/, '');
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i += 1;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

const STATUS = { confirmed: 'confirmed', booked: 'confirmed', completed: 'fulfilled', fulfilled: 'fulfilled', cancelled: 'cancelled', canceled: 'cancelled', refunded: 'refunded' };
const PAYMENT = { paid: 'paid', success: 'paid', successful: 'paid', failed: 'failed', refunded: 'refunded' };

async function run(db, partnerId, csv, who, deps) {
  const now = (deps && deps.now) || Date.now();
  const at = new Date(now).toISOString();
  const rows = parseCsv(csv);
  if (rows.length < 2) throw Object.assign(new Error('The report has no rows. The first line names the columns.'), { code: 'EMPTY' });
  const head = rows[0].map((h) => h.trim().toLowerCase().replace(/[^a-z_]/g, ''));
  const col = (name) => head.indexOf(name);
  if (col('referral_id') < 0 || col('booking_id') < 0) throw Object.assign(new Error('The report needs the columns referral_id and booking_id.'), { code: 'BAD_COLUMNS' });
  if (rows.length - 1 > MAX_ROWS) throw Object.assign(new Error(`A report holds at most ${MAX_ROWS} rows. Split it and load each part.`), { code: 'TOO_MANY' });
  const runId = `RUN-${M.dayOf(now).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const out = { runId, partnerId, at, by: text(who, 120), rows: rows.length - 1, matched: 0, updated: 0, unchanged: 0, rejected: [] };
  for (let n = 1; n < rows.length; n += 1) {
    const r = rows[n];
    const get = (name) => (col(name) >= 0 ? String(r[col(name)] || '').trim() : '');
    const referralId = get('referral_id').toUpperCase();
    const externalRef = text(get('booking_id'), 80);
    const reject = (why) => { if (out.rejected.length < 200) out.rejected.push({ row: n + 1, referralId: text(referralId, 20), why }); };
    if (!M.REF.test(referralId)) { reject('Not a PFA referral reference'); continue; }
    if (!externalRef) { reject('No booking_id'); continue; }
    const referral = await ATT.get(db, referralId);
    if (!referral) { reject('PFA has no referral with this reference'); continue; }
    if (referral.partnerId !== partnerId) { reject('This referral was not made for this partner'); continue; }
    if (referral.sandbox) { reject('A sandbox referral: not counted'); continue; }
    out.matched += 1;
    const said = { externalRef, at: Number.isFinite(Date.parse(get('updated_at'))) ? new Date(Date.parse(get('updated_at'))).toISOString() : at, eventId: `${runId}:${n}` };
    const status = STATUS[get('booking_status').toLowerCase()];
    const payment = PAYMENT[get('payment_status').toLowerCase()];
    if (status) said.status = status;
    if (payment) said.paymentStatus = payment;
    if (get('amount') && Number.isFinite(Number(get('amount')))) said.amount = Number(get('amount'));
    let booking = referral.bookingId ? await BOOK.load(db, referral.bookingId) : null;
    if (!booking) {
      const made = {
        bookingId: BOOK.newBookingId(), referralId, partnerId, serviceId: referral.serviceId, status: 'handed_over', payment: { status: 'none' }, fulfilment: { status: '' }, externalRef,
        animal: '', issue: '', contact: null, keyHash: '', sandbox: false, model: 'reconcile', createdAt: at, updatedAt: at, lastSyncAt: '', keepContactUntil: '9999', fromPartner: true
      };
      await db.collection(C.bookings).doc(made.bookingId).create(made);
      await ATT.record(db, referralId, 'booking_initiated', { source: 'import', bookingId: made.bookingId, externalRef, runId }, deps);
      booking = made;
    }
    const before = JSON.stringify([booking.status, (booking.payment || {}).status, (booking.payment || {}).amount, booking.externalRef]);
    const after = await BOOK.apply(db, booking.bookingId, said, 'import', deps);
    if (JSON.stringify([after.status, (after.payment || {}).status, (after.payment || {}).amount, after.externalRef]) === before) out.unchanged += 1; else out.updated += 1;
  }
  await db.collection(C.runs).doc(runId).set(out);
  return out;
}

async function recent(db, partnerId, limit) {
  const snap = await db.collection(C.runs).where('partnerId', '==', partnerId).get();
  return snap.docs.map((d) => d.data()).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, limit || 20);
}

const TEMPLATE = 'referral_id,booking_id,booking_status,payment_status,amount,updated_at\r\n';

module.exports = { MAX_ROWS, parseCsv, run, recent, TEMPLATE };
