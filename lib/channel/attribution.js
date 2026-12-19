'use strict';

/* PFA's own record of who it sent where, and how far they got.

   A referral is one journey: a visitor who opened a partner's service on
   PFA's website. It is PFA's authoritative record, kept on PFA's own
   server, not worked out from Google Analytics, a cookie or an address. It
   holds no name, phone, email or network address: the visitor is a random
   id their own browser made, and the place is a state at most.

   Each step of the journey is an event, added once and never changed
   (referralEvents). Who may say a step happened is fixed by the stage
   (lib/channel/model.js): PFA's pages can say what happened on PFA's pages;
   that a payment went through, a booking was confirmed or a service was
   given can be said only on the partner's verified word. So a visitor being
   sent to the partner is never counted as a booking.

   Views and clicks of a service's card are counted by day, without a
   referral each (partnerDailyMetrics): there are too many, and none is a
   journey yet. */

const crypto = require('crypto');
const M = require('./model');
const { C, text } = M;

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function code(n) {
  const bytes = crypto.randomBytes(n);
  let out = '';
  for (let i = 0; i < n; i += 1) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}
const newReferralId = () => `PFA-R-${code(10)}`;
const VISITOR = /^[A-Za-z0-9_-]{12,40}$/;
const PLACEMENT = /^[a-z][a-z0-9-]{0,30}$/;
const fieldKey = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'none';

function fieldValue(deps) { return (deps && deps.fieldValue) || require('../firebase').fieldValue(); }

/* A card was shown or pressed: counted for the day, by placement, and the
   visitor counted once a day. Never throws for a visitor. */
async function count(db, input, deps) {
  const i = input || {};
  const kind = i.kind === 'click' ? 'clicks' : 'impressions';
  if (!M.ID.test(String(i.partnerId || '')) || !M.ID.test(String(i.serviceId || ''))) return { ok: false };
  const now = (deps && deps.now) || Date.now();
  const day = M.dayOf(now);
  const FV = fieldValue(deps);
  const placement = PLACEMENT.test(String(i.placement || '')) ? String(i.placement) : 'page';
  const ref = db.collection(C.daily).doc(`${i.partnerId}__${i.serviceId}__${day}${i.sandbox ? '__sandbox' : ''}`);
  const data = { partnerId: i.partnerId, serviceId: i.serviceId, day, sandbox: i.sandbox === true, [kind]: FV.increment(1), [`${kind}By`]: { [placement]: FV.increment(1) } };
  if (VISITOR.test(String(i.visitorId || ''))) {
    const seen = db.collection(C.visitors).doc(`${i.partnerId}__${i.serviceId}__${day}__${crypto.createHash('sha256').update(String(i.visitorId)).digest('hex').slice(0, 24)}${i.sandbox ? '__sandbox' : ''}`);
    try {
      await seen.create({ day, partnerId: i.partnerId, serviceId: i.serviceId, at: new Date(now).toISOString() });
      data.visitors = FV.increment(1);
    } catch (_) { /* already counted today */ }
  }
  await ref.set(data, { merge: true });
  return { ok: true };
}

/* A journey begins. `request` gives the device and the state, nothing more. */
async function start(db, input, request, deps) {
  const i = input || {};
  const now = (deps && deps.now) || Date.now();
  const at = new Date(now).toISOString();
  const A = require('../analytics');
  const headers = (request && request.headers) || {};
  const ua = String(headers['user-agent'] || '');
  let region = '';
  try { region = A.placeOf(headers, require('../client-ip').clientIp(request)).region || ''; } catch (_) { region = ''; }
  const utm = {};
  for (const k of ['source', 'medium', 'campaign', 'term', 'content']) { const v = text((i.utm || {})[k], 60); if (v) utm[k] = v; }
  const referral = {
    referralId: newReferralId(), partnerId: i.partnerId, serviceId: i.serviceId,
    visitorId: VISITOR.test(String(i.visitorId || '')) ? String(i.visitorId) : '', sessionId: VISITOR.test(String(i.sessionId || '')) ? String(i.sessionId) : '',
    sourcePage: text(i.sourcePage, 80).replace(/[^A-Za-z0-9._/#-]/g, ''), placement: PLACEMENT.test(String(i.placement || '')) ? String(i.placement) : 'page',
    campaign: fieldKey(i.campaign || utm.campaign || ''), utm, at, day: M.dayOf(now),
    device: A.deviceOf(i.width, ua), region, returning: i.returning === true,
    stage: '', stageN: 0, stages: {}, side: {}, bookingId: '', externalRef: '', sandbox: i.sandbox === true, lastAt: at
  };
  for (let tries = 0; tries < 3; tries += 1) {
    try { await db.collection(C.referrals).doc(referral.referralId).create(referral); return referral; } catch (_) { referral.referralId = newReferralId(); }
  }
  throw new Error('A referral reference could not be made.');
}

async function get(db, referralId) {
  if (!M.REF.test(String(referralId || ''))) return null;
  const snap = await db.collection(C.referrals).doc(referralId).get();
  return snap.exists ? snap.data() : null;
}

/* One step. `source` is 'pfa' (PFA's own pages), 'partner' (a signed event
   or the partner's API), or 'import' (the partner's report). Resolves to
   { recorded, reason? }. A funnel stage is recorded once per referral; a
   side event (a failed payment) each time, unless it carries an eventId
   already seen. */
async function record(db, referralId, key, details, deps) {
  const d = details || {};
  const stage = M.STAGE[key];
  if (!stage) return { recorded: false, reason: 'UNKNOWN_STAGE' };
  const source = d.source || 'pfa';
  if (stage.by === 'partner' && source === 'pfa') return { recorded: false, reason: 'NEEDS_PARTNER' };
  const now = (deps && deps.now) || Date.now();
  const at = d.at && Number.isFinite(Date.parse(d.at)) ? new Date(Date.parse(d.at)).toISOString() : new Date(now).toISOString();
  const ref = db.collection(C.referrals).doc(referralId);
  const funnel = Boolean(stage.n);
  const eventDocId = funnel ? `${referralId}__${key}` : `${referralId}__${key}__${d.eventId ? crypto.createHash('sha256').update(String(d.eventId)).digest('hex').slice(0, 16) : crypto.randomBytes(8).toString('hex')}`;
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { recorded: false, reason: 'NO_REFERRAL' };
    const r = snap.data() || {};
    const evRef = db.collection(C.events).doc(eventDocId);
    const seen = await tx.get(evRef);
    if (seen.exists) return { recorded: false, reason: 'DUPLICATE' };
    const meta = {};
    for (const k of ['amount', 'currency', 'status', 'reason', 'externalRef', 'runId']) if (d[k] != null && d[k] !== '') meta[k] = typeof d[k] === 'number' ? d[k] : text(d[k], 120);
    tx.set(evRef, { referralId, partnerId: r.partnerId, serviceId: r.serviceId, key, n: stage.n || 0, at, recordedAt: new Date(now).toISOString(), source, verified: source !== 'pfa', sandbox: r.sandbox === true, meta });
    const next = { lastAt: new Date(now).toISOString() };
    if (funnel) {
      next.stages = Object.assign({}, r.stages, { [key]: at });
      if (stage.n > (Number(r.stageN) || 0)) { next.stage = key; next.stageN = stage.n; }
    } else {
      next.side = Object.assign({}, r.side, { [key]: (Number((r.side || {})[key]) || 0) + 1 });
    }
    if (d.externalRef && !r.externalRef) next.externalRef = text(d.externalRef, 80);
    if (d.bookingId && !r.bookingId) next.bookingId = d.bookingId;
    if (Number.isFinite(Number(d.amount)) && (key === 'payment_successful' || key === 'booking_confirmed')) next.value = Number(d.amount);
    tx.set(ref, Object.assign({}, r, next));
    return { recorded: true };
  });
}

async function timeline(db, referralId) {
  const snap = await db.collection(C.events).where('referralId', '==', referralId).get();
  return snap.docs.map((d) => d.data()).sort((a, b) => String(a.at).localeCompare(String(b.at)) || (a.n || 99) - (b.n || 99));
}

module.exports = { newReferralId, code, count, start, get, record, timeline, fieldKey, VISITOR };
