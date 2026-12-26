/* GET /api/admin/records?type=members|caregivers&q=&limit=&cursor=
   GET /api/admin/records?type=session

   One route behind the admin panel: who am I, and show me the records.

   Members and caregivers are read from their own collections and never merged,
   so the two registers stay separate in the panel exactly as they are in
   Firestore. Search is a prefix match on the document id (the card number)
   plus an exact match on mobile, because Firestore cannot do substring search
   without a separate index - anything cleverer would need Algolia or similar,
   and is not worth adding until the registers are large enough to need it. */

'use strict';

const { requireAdmin } = require('../../../lib/admin-auth');
const { getDb, normalizedMobile } = require('../../../lib/firebase');
const audit = require('../../../lib/admin-audit');

const MAX_LIMIT = 100;

/* Each register is its own module; the session check needs none. The audit log
   is the exception: it is not a register of the public's records but of the
   office's own actions, so it sits behind People, which is super-only. */
const MODULE_FOR = {
  members: 'members', caregivers: 'caregivers', submissions: 'submissions',
  payments: 'payments', audit: 'people', segments: 'submissions'
};

function sendJson(response, status, payload) {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.end(JSON.stringify(payload));
}

function memberRow(id, data) {
  return {
    id,
    cardId: data.memberId || id,
    name: data.name || '',
    email: data.email || '',
    mobile: data.mobile || '',
    status: data.status || '',
    physicalCard: Boolean(data.physicalCard),
    memberSince: data.memberSince || '',
    validUntil: data.validUntil || '',
    hasPassword: Boolean(data.hasPassword),
    source: data.source || ''
  };
}

function caregiverRow(id, data) {
  return {
    id,
    cardId: data.cardId || id,
    name: data.name || '',
    issuedAt: data.issuedAt || '',
    validUntil: data.validUntil || '',
    printed: Boolean(data.printed),
    status: data.status || ''
  };
}

/* One vocabulary for kinds, shared with the intake route and the public tracker. */
const { KIND_LABELS, OFF_REGISTER, isReference } = require('../../submissions');
const FLOW = require('../../case-flow');

/* Unread, as a notification is (owner, 26 Nov 2026): a form nobody in the
   office has opened yet, or one whose sender wrote back after it was last
   opened. A form from before openings were kept counts as unread only while
   it is still Waiting, so the old ones already dealt with are not lit up. */
function unreadOf(data) {
  const opened = data.lastOpenedAt || '';
  const inbound = data.lastInboundAt || '';
  if (data.status === 'joined') return false;   // read where it now is
  /* another report of the same incident came in (lib/same-case.js) */
  if (data.joinedUnread) return true;
  if (data.awaitingReply && (!opened || (inbound && String(inbound) > String(opened)))) return true;
  return !opened && (data.status || 'new') === 'new';
}

function submissionRow(id, data) {
  return {
    id,
    reference: data.reference || id,
    kind: data.kind || '',
    kindLabel: data.kindLabel || KIND_LABELS[data.kind] || data.kind || '',
    status: data.status || 'new',
    statusLabel: FLOW.labelOf(data.kind || '', data.status || 'new'),
    page: data.page || '',
    createdAt: data.createdAt || '',
    receivedAtMs: data.receivedAtMs || 0,
    attachments: Number(data.attachments) || 0,
    replyCount: Number(data.replyCount) || 0,
    noteCount: Number(data.noteCount) || 0,
    lastReplyAt: data.lastReplyAt || null,
    awaitingReply: Boolean(data.awaitingReply),
    /* an email reads as if the case is finished (lib/close-by-email.js) */
    maySettled: Boolean(data.closeHint && data.closeHint.line),
    lastInboundAt: data.lastInboundAt || null,
    assignedTo: data.assignedTo && data.assignedTo.email ? data.assignedTo.email : '',
    lastOpenedAt: data.lastOpenedAt || null,
    unread: unreadOf(data),
    /* the same person's form for the same thing, sent before or since (lib/repeat-forms.js) */
    repeatOf: data.repeatOf || null,
    repeats: Array.isArray(data.repeats) ? data.repeats.slice(0, 10) : [],
    /* one incident reported more than once (lib/same-case.js) */
    sameAs: data.status === 'joined' ? data.sameAs || null : null,
    joined: Array.isArray(data.joined) ? data.joined.slice(0, 10) : [],
    maybeSame: Array.isArray(data.maybeSame) ? data.maybeSame.slice(0, 5) : [],
    /* a job applicant's posts, when more than one */
    posts: data.kind === 'PFA-J' ? require('../../same-case').postsOf(data) : undefined,
    updatedAt: data.updatedAt || data.handledAt || data.createdAt || null,
    /* on The Wall now (admin-wall.js): the film is published */
    onWall: Boolean(data.wall && data.wall.published === true),
    fields: require('../../same-case').fieldsOf(data)
  };
}

function isoOf(value) {
  if (!value) return '';
  if (typeof value.toDate === 'function') return value.toDate().toISOString();
  const d = new Date(value);
  return isNaN(d.getTime()) ? '' : d.toISOString();
}

function paymentRow(id, data) {
  const customer = data.customer || {};
  const cca = data.ccaVenue || {};
  const meta = data.metadata || {};
  return {
    id,
    orderId: data.orderId || id,
    type: data.type || '',
    amount: Number(data.amount) || 0,
    currency: String(data.currency || 'INR').toUpperCase(),
    status: data.status || '',
    name: customer.name || '',
    email: customer.email || '',
    mobile: customer.mobile || '',
    address: [customer.address, customer.district, customer.state, customer.pin].filter(Boolean).join(', '),
    trackingId: cca.trackingId || '',
    bankReference: cca.bankReference || '',
    paymentMode: cca.paymentMode || '',
    responseStatus: cca.responseStatus || '',
    failureMessage: cca.failureMessage || '',
    memberId: data.memberId || meta.memberId || '',
    cardId: data.cardId || meta.cardId || '',
    note: meta.note || meta.purpose || meta.message || '',
    /* a monthly donation, and whether CCAvenue set up its standing instruction */
    monthly: meta.frequency === 'monthly',
    mandate: cca.standingInstruction ? (cca.standingInstruction.created ? 'set up' : 'not set up') : '',
    /* a payment that settled an order already cancelled (lib/shop-backend.js) */
    needsAttention: data.needsAttention === true,
    /* a checkout CCAvenue has no record of, two hours on (lib/payment-reconcile.js) */
    abandoned: data.abandoned === true,
    attentionNote: data.attentionNote || '',
    settledAfter: data.settledAfter || '',
    createdAt: isoOf(data.createdAt),
    updatedAt: isoOf(data.updatedAt)
  };
}

function expired(validUntil) {
  if (!validUntil) return null;
  const until = new Date(validUntil);
  if (isNaN(until.getTime())) return null;
  return until.getTime() < Date.now();
}

module.exports = async function handler(request, response) {
  if (request.method !== 'GET') {
    response.setHeader('Allow', 'GET');
    return sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' });
  }

  const query = request.query || {};
  const type = String(query.type || 'session');
  const who = await requireAdmin(request, response, MODULE_FOR[type]);
  if (!who) return;

  if (type === 'audit') {
    try {
      const page = await audit.read(getDb(), {
        limit: query.limit, cursor: query.cursor,
        actor: String(query.actor || '').trim().toLowerCase(),
        action: String(query.action || '').trim()
      });
      return sendJson(response, 200, { ok: true, type, rows: page.rows, total: page.rows.length, done: page.done, cursor: page.cursor });
    } catch (error) {
      console.error('admin audit read failed', error && error.message);
      return sendJson(response, 500, { code: 'SERVER_ERROR', message: 'The log could not be read.' });
    }
  }

  /* The tiles over Submissions, one a kind of form (owner, 26 Nov 2026:
     "make these tiles- for segments. and when something is unread- have
     that unread notification type thingie"): how many of each are Waiting,
     and how many are unread. Two reads on single fields, so no index is
     needed: the forms still Waiting, and the ones whose sender wrote back. */
  if (type === 'segments') {
    try {
      const segments = await segmentsOf(getDb());
      return sendJson(response, 200, { ok: true, type, segments, unread: segments.reduce((n, s) => n + s.unread, 0) });
    } catch (error) {
      console.error('admin segments read failed', error && error.message);
      return sendJson(response, 500, { code: 'SERVER_ERROR', message: 'The kinds of form could not be counted.' });
    }
  }

  if (type === 'session') {
    return sendJson(response, 200, {
      ok: true,
      admin: { uid: who.uid, email: who.email, name: who.name, mode: who.mode, role: who.role, modules: who.modules, legacy: Boolean(who.legacy) }
    });
  }

  const TYPES = {
    members: 'members',
    caregivers: 'caretakerPublic',
    submissions: 'submissions',
    payments: 'transactions'
  };
  if (!TYPES[type]) {
    return sendJson(response, 400, {
      code: 'BAD_TYPE',
      message: 'type must be members, caregivers, submissions or payments.'
    });
  }
  const isMembers = type === 'members';

  const term = String(query.q || '').trim();
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 25, 1), MAX_LIMIT);

  try {
    const db = getDb();
    const collection = TYPES[type];

    /* A submission is found by its reference, the number the sender was given. */
    if (type === 'submissions' && term) {
      const reference = term.toUpperCase().replace(/\s+/g, '');
      /* Checked before it is used as a document id (8 Oct 2026): "PFA-Q/2026"
         made the Firestore client throw ("must point to a document") and the
         register answered 500. Something that is not a reference simply
         finds nothing. */
      if (!isReference(reference)) {
        return sendJson(response, 200, {
          ok: true, type, rows: [], total: 0, done: true, cursor: null,
          message: 'That is not a reference. A reference reads like PFA-C-2026-00042.'
        });
      }
      const doc = await db.collection('submissions').doc(reference).get();
      const rows = doc.exists ? [withState(submissionRow(doc.id, doc.data()))] : [];
      return sendJson(response, 200, {
        ok: true, type, rows, total: rows.length, done: true, cursor: null,
        message: rows.length ? '' : 'No submission carries that reference. It reads like PFA-C-2026-00042.'
      });
    }

    /* A single record: either a card number or a mobile. Answered directly so
       the commonest thing an administrator does - look up one person who is on
       the phone - never pages through the register. */
    if (term && type !== 'payments') {
      const upper = term.toUpperCase();

      if (/^PFA-(MBR|CCT)-[A-Z0-9]{8}$/.test(upper)) {
        const snapshot = isMembers
          ? await db.collection('members').doc(upper).get()
          : await db.collection('caretakerPublic').doc(upper).get();
        const rows = snapshot.exists
          ? [isMembers ? memberRow(snapshot.id, snapshot.data()) : caregiverRow(snapshot.id, snapshot.data())]
          : [];
        return sendJson(response, 200, { ok: true, type, rows: rows.map(withState), total: rows.length, done: true });
      }

      const mobile = normalizedMobile(term);
      if (mobile && isMembers) {
        const snapshot = await db.collection('members').where('mobile', '==', mobile).limit(limit).get();
        const rows = snapshot.docs.map((doc) => withState(memberRow(doc.id, doc.data())));
        return sendJson(response, 200, { ok: true, type, rows, total: rows.length, done: true });
      }

      return sendJson(response, 200, {
        ok: true, type, rows: [], total: 0, done: true,
        message: 'Search by full card number, or by mobile number for members.'
      });
    }

    /* Browsing.

       Submissions are the one register where recency is what matters - an
       administrator wants what just arrived - so they are read newest-first on
       the timestamp the intake route writes. Firestore will only combine that
       ordering with a status or category filter if a composite index has been
       built in the console, and a register that goes blank until someone
       clicks an index link is not a register. So the filters are applied
       here, to pages read in arrival order, which needs nothing but the
       single-field index every field has by default. */
    if (type === 'submissions') {
      /* forms filed before repeats were tied: tied once (lib/repeat-forms.js) */
      if (!cursor0(query)) {
        await require('../../repeat-forms').markOnce(db);
        await require('../../same-case').markOnce(db);
      }
      const page = await scanSubmissions(db, {
        kind: String(query.kind || ''), status: String(query.status || ''),
        cursor: query.cursor ? Number(query.cursor) : null, limit
      });
      return sendJson(response, 200, {
        ok: true, type, rows: page.rows.map((r) => withState(r)), total: page.rows.length, done: page.done, cursor: page.cursor
      });
    }

    if (type === 'payments') {
      const f = paymentFilters(query);
      const wantCsv = String(query.format || '') === 'csv';
      const page = await scanPayments(db, f, {
        cursor: query.cursor ? Number(query.cursor) : null, limit,
        wantSummary: wantCsv || !query.cursor, cap: wantCsv ? 5000 : undefined
      });
      if (wantCsv) {
        response.statusCode = 200;
        response.setHeader('Content-Type', 'text/csv; charset=utf-8');
        response.setHeader('Content-Disposition', `attachment; filename="pfa-payments-${new Date().toISOString().slice(0, 10)}.csv"`);
        response.setHeader('Cache-Control', 'no-store');
        return response.end('\ufeff' + csvOf(page.all));
      }
      /* Sorting by anything but arrival needs the whole filtered set; in that
         case the page is a slice of it and the cursor is an offset. */
      let rows = page.rows, done = page.done, cursor = page.cursor;
      if (f.sort !== 'newest') {
        const offset = Number(query.offset) || 0;
        rows = page.all.slice(offset, offset + limit);
        done = offset + limit >= page.all.length;
        cursor = null;
      }
      return sendJson(response, 200, {
        ok: true, type, rows, total: rows.length, done, cursor,
        offset: f.sort !== 'newest' ? (Number(query.offset) || 0) + rows.length : undefined,
        summary: page.summary, capped: page.capped, filters: f
      });
    }

    /* The others page on document id, which needs no composite index either;
       store orders on their creation time. */
    const newestFirst = type === 'store';
    const orderField = type === 'store' ? 'createdAt' : '__name__';

    let base = db.collection(collection);

    let ref = newestFirst
      ? base.orderBy(orderField, 'desc').limit(limit + 1)
      : base.orderBy(orderField).limit(limit + 1);
    if (query.cursor) {
      ref = newestFirst
        ? base.orderBy(orderField, 'desc').startAfter(String(query.cursor)).limit(limit + 1)
        : base.orderBy(orderField).startAfter(String(query.cursor)).limit(limit + 1);
    }

    const snapshot = await ref.get();
    const docs = snapshot.docs.slice(0, limit);
    const shape = { members: memberRow, caregivers: caregiverRow, payments: paymentRow }[type];
    const rows = docs.map((doc) => withState(shape(doc.id, doc.data())));

    return sendJson(response, 200, {
      ok: true,
      type,
      rows,
      total: rows.length,
      done: snapshot.docs.length <= limit,
      cursor: docs.length
        ? (type === 'store' ? docs[docs.length - 1].data().createdAt : docs[docs.length - 1].id)
        : null
    });
  } catch (error) {
    console.error('admin records failed', error && error.message);
    const needsIndex = error && (error.code === 9 || /requires an index/i.test(String(error.message)));
    return sendJson(response, 500, {
      code: needsIndex ? 'INDEX_REQUIRED' : 'SERVER_ERROR',
      message: needsIndex
        ? 'Firestore needs an index for that filter. Open the Vercel function logs: the error there carries a one-click link to create it.'
        : 'Those records could not be read.'
    });
  }
};

/* Reads submissions newest-first in slices and keeps the ones that match,
   until a page is full or the register runs out. A few hundred documents is
   the normal case; the scan is capped so a pathological filter cannot read
   the whole collection in one request. */
const SCAN_SLICE = 200;
const SCAN_CAP = 2000;

/* Memberships recorded before 7 Oct 2026 carry no receivedAtMs, and an
   ordered query skips any document without the field it orders by, so they
   were on record and invisible here. Once per server instance, the first
   time the register is read, each one gets the field from its own createdAt.
   update(), never a merge: test/submissions.test.js forbids merging into a
   submission. A failure is logged and the register is still read. */
let healed = null;
function healUnlisted(db) {
  if (healed) return healed;
  healed = (async () => {
    const snap = await db.collection('submissions').where('kind', '==', 'PFA-MEM').limit(500).get();
    for (const doc of snap.docs) {
      const data = doc.data() || {};
      if (Number.isFinite(Number(data.receivedAtMs)) && Number(data.receivedAtMs) > 0) continue;
      const at = Date.parse(data.createdAt || '') || Date.now();
      await doc.ref.update({ receivedAtMs: at });
    }
  })().catch((error) => {
    console.warn('membership records not relisted', error && error.message);
    healed = null;
  });
  return healed;
}

/* The register's status filter names the four generic states. A kind with
   stages (lib/case-flow.js, 8 Oct 2026) is found under the one its stage
   means: its first stage under new, a closing stage (a card issued, an
   application not taken forward) under handled, any other stage under in
   progress. A stage asked for by its own key matches exactly. */
function inBucket(data, wanted) {
  const status = data.status || 'new';
  if (status === wanted) return true;
  const kind = data.kind || '';
  if (!FLOW.flowOf(kind).staged || ['new', 'in-progress', 'handled', 'spam'].includes(status)) return false;
  const bucket = status === 'new' ? 'new' : FLOW.isClosed(kind, status) ? 'handled' : 'in-progress';
  return bucket === wanted;
}

const SEGMENT_FIELDS = ['kind', 'status', 'lastOpenedAt', 'awaitingReply', 'lastInboundAt', 'joinedUnread'];
const SEGMENT_CAP = 2000;
function cursor0(query) { return Boolean(query && query.cursor); }

async function segmentsOf(db) {
  const col = db.collection('submissions');
  const read = (q) => (typeof q.select === 'function' ? q.select(...SEGMENT_FIELDS) : q).limit(SEGMENT_CAP).get();
  const [waiting, replied, again] = await Promise.all([read(col.where('status', '==', 'new')), read(col.where('awaitingReply', '==', true)), read(col.where('joinedUnread', '==', true))]);
  const kinds = Object.keys(KIND_LABELS).filter((k) => !OFF_REGISTER.has(k));
  const by = {};
  kinds.forEach((k) => { by[k] = { kind: k, label: KIND_LABELS[k], waiting: 0, unread: 0 }; });
  const seen = new Set();
  waiting.docs.concat(replied.docs, again.docs).forEach((doc) => {
    if (seen.has(doc.id)) return;
    seen.add(doc.id);
    const d = doc.data() || {};
    const seg = by[d.kind];
    if (!seg || d.status === 'removed' || d.status === 'joined') return;
    if ((d.status || 'new') === 'new') seg.waiting += 1;
    if (unreadOf(d)) seg.unread += 1;
  });
  return kinds.map((k) => by[k]);
}

async function scanSubmissions(db, { kind, status, cursor, limit }) {
  await healUnlisted(db);
  const rows = [];
  let after = cursor;
  let scanned = 0;
  let exhausted = false;
  while (rows.length <= limit && !exhausted && scanned < SCAN_CAP) {
    let ref = db.collection('submissions').orderBy('receivedAtMs', 'desc').limit(SCAN_SLICE);
    if (after !== null && after !== undefined && Number.isFinite(after)) ref = ref.startAfter(after);
    const snapshot = await ref.get();
    if (snapshot.empty) { exhausted = true; break; }
    for (const doc of snapshot.docs) {
      scanned += 1;
      const data = doc.data();
      after = Number(data.receivedAtMs) || 0;
      /* A removed record is off the register. It is listed only when asked
         for by name (status=removed), which is how one is found to restore;
         the audit log carries the reference either way. */
      /* nor is a report that is part of another case (lib/same-case.js):
         that case carries it, and its own number still finds it */
      const hidden = data.status === 'removed' || data.status === 'joined';
      if (hidden ? data.status !== status : status === 'removed' || status === 'joined') continue;
      /* a donation is not on the register unless asked for by kind */
      if (OFF_REGISTER.has(data.kind) && kind !== data.kind) continue;
      if ((!kind || data.kind === kind) && (hidden || !status || inBucket(data, status))) {
        rows.push(submissionRow(doc.id, data));
        if (rows.length > limit) break;
      }
    }
    if (snapshot.size < SCAN_SLICE) exhausted = true;
  }
  const page = rows.slice(0, limit);
  const more = rows.length > limit || (!exhausted && scanned >= SCAN_CAP);
  return { rows: page, done: !more, cursor: more && page.length ? page[page.length - 1].receivedAtMs : null };
}

/* Payments: every filter at once, newest first, with no composite index.
   The date range rides on the query itself (a single field, createdAt);
   purpose, status, amount and search are applied to each slice here. The
   summary is the whole filtered set, not the page, so totals are honest. */
const PAYMENT_STATUSES = { paid: ['success'], failed: ['failed'], unverified: ['verification_failed'], abandoned: ['aborted', 'cancelled'], started: ['initiated', 'pending', 'awaited'] };
const { timestampFromMillis } = require('../../firebase');

/* A day or a month is India's (owner, 3 Nov 2026: "this needs to have filter
   by month, and date range"): 2026-11-01 starts at midnight IST, not UTC, so
   a payment at 2 am on the 1st is in November. */
const IST_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
function istDayStart(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').trim());
  if (m) return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - IST_MS;
  const d = new Date(String(v || ''));
  return v && !isNaN(d.getTime()) ? d.getTime() : null;
}
function istMonth(v) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(v || '').trim());
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return null;
  const from = Date.UTC(Number(m[1]), Number(m[2]) - 1, 1) - IST_MS;
  return { from, to: Date.UTC(Number(m[1]), Number(m[2]), 1) - IST_MS - 1 };
}

function paymentFilters(query) {
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
  const month = istMonth(query.month);
  let from = month ? month.from : istDayStart(query.from);
  let to = month ? month.to : (query.to && istDayStart(query.to) !== null ? istDayStart(query.to) + DAY_MS - 1 : null);
  /* the two dates the wrong way round: read as the range they plainly mean */
  if (from !== null && to !== null && to < from) { const a = from; from = to - DAY_MS + 1; to = a + DAY_MS - 1; }
  const statuses = String(query.status || '').split(',').map((s) => s.trim()).filter(Boolean)
    .flatMap((s) => PAYMENT_STATUSES[s] || [s]);
  return {
    types: String(query.purpose || query.type2 || '').split(',').map((s) => s.trim()).filter(Boolean),
    statuses,
    currency: String(query.currency || '').toUpperCase(),
    from,
    to,
    min: num(query.min),
    max: num(query.max),
    q: String(query.q || '').trim().toLowerCase(),
    sort: ['newest', 'oldest', 'amount-desc', 'amount-asc'].includes(String(query.sort)) ? String(query.sort) : 'newest'
  };
}

function paymentMatches(row, f) {
  if (f.types.length && !f.types.includes(row.type)) return false;
  if (f.statuses.length && !f.statuses.includes(row.status)) return false;
  if (f.currency && row.currency !== f.currency) return false;
  if (f.min !== null && row.amount < f.min) return false;
  if (f.max !== null && row.amount > f.max) return false;
  if (f.q) {
    const hay = [row.orderId, row.name, row.email, row.mobile, row.trackingId, row.bankReference, row.memberId, row.cardId].join(' ').toLowerCase();
    if (!hay.includes(f.q)) return false;
  }
  return true;
}

async function scanPayments(db, f, { cursor, limit, wantSummary, cap }) {
  const base = () => {
    let q = db.collection('transactions');
    if (f.from !== null) q = q.where('createdAt', '>=', timestampFromMillis(f.from));
    if (f.to !== null) q = q.where('createdAt', '<=', timestampFromMillis(f.to));
    return q.orderBy('createdAt', 'desc');
  };
  const rows = [];
  /* byPurpose: what was paid, purpose by purpose, for the period chosen
     (owner, 3 Nov 2026: "this view also should include the summary, total
     for the selected duration at all times") */
  const summary = { count: 0, paidCount: 0, paidInr: 0, paidUsd: 0, failed: 0, abandoned: 0, started: 0, unverified: 0, byPurpose: {} };
  let after = cursor;
  let scanned = 0;
  let exhausted = false;
  const bySort = f.sort !== 'newest';
  const needAll = wantSummary || bySort;
  while ((needAll || rows.length <= limit) && !exhausted && scanned < (cap || SCAN_CAP)) {
    let ref = base().limit(SCAN_SLICE);
    if (after) ref = ref.startAfter(timestampFromMillis(after));
    const snapshot = await ref.get();
    if (snapshot.empty) { exhausted = true; break; }
    for (const doc of snapshot.docs) {
      scanned += 1;
      const row = paymentRow(doc.id, doc.data());
      after = new Date(row.createdAt).getTime() || after;
      if (!paymentMatches(row, f)) continue;
      summary.count += 1;
      if (row.status === 'success') {
        summary.paidCount += 1;
        const p = summary.byPurpose[row.type || 'other'] || (summary.byPurpose[row.type || 'other'] = { count: 0, inr: 0, usd: 0 });
        p.count += 1;
        if (row.currency === 'USD') { summary.paidUsd += row.amount; p.usd += row.amount; } else { summary.paidInr += row.amount; p.inr += row.amount; }
      } else if (row.status === 'failed') summary.failed += 1;
      else if (row.status === 'verification_failed') summary.unverified += 1;
      else if (row.status === 'aborted' || row.status === 'cancelled') summary.abandoned += 1;
      else summary.started += 1;
      rows.push(row);
      if (!needAll && rows.length > limit) break;
    }
    if (snapshot.size < SCAN_SLICE) exhausted = true;
  }
  if (bySort) {
    rows.sort((a, b) => f.sort === 'oldest' ? a.createdAt.localeCompare(b.createdAt) : f.sort === 'amount-desc' ? b.amount - a.amount : a.amount - b.amount);
  }
  const page = rows.slice(0, limit);
  const more = rows.length > limit || (!exhausted && scanned >= (cap || SCAN_CAP));
  return {
    rows: page, done: !more, all: rows,
    /* In arrival order the cursor is the last row's time, whether or not the
       whole set was scanned for the summary; sorted views page by offset. */
    cursor: !bySort && more && page.length ? new Date(page[page.length - 1].createdAt).getTime() : null,
    summary: wantSummary ? summary : null,
    capped: !exhausted && scanned >= (cap || SCAN_CAP)
  };
}

function csvOf(rows) {
  const cols = ['orderId', 'createdAt', 'type', 'status', 'amount', 'currency', 'name', 'email', 'mobile', 'paymentMode', 'trackingId', 'bankReference', 'memberId', 'cardId', 'failureMessage'];
  const cell = (v) => { const t = String(v == null ? '' : v); return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  return cols.join(',') + '\n' + rows.map((r) => cols.map((c) => cell(r[c])).join(',')).join('\n') + '\n';
}

function withState(row) {
  const isExpired = expired(row.validUntil);
  return Object.assign({}, row, {
    expired: isExpired,
    state: isExpired === null ? 'unknown' : (isExpired ? 'expired' : 'valid')
  });
}


/* for tests: forget that the relisting has run in this process */
module.exports._resetHeal = () => { healed = null; };
/* Overview's money tile reads the same total the same way (owner, 20 Nov
   2026: "in 1 it says 340. in another 229 ... everything needs to be
   realtime and perfectly calculated"). */
module.exports.paidAllTime = async (db) => {
  const r = await scanPayments(db, paymentFilters({ status: 'paid' }), { limit: 0, wantSummary: true });
  return { inr: r.summary.paidInr, usd: r.summary.paidUsd, count: r.summary.paidCount, capped: r.capped };
};
module.exports.unreadOf = unreadOf;
module.exports.segmentsOf = segmentsOf;
module.exports.scanSubmissions = scanSubmissions;
module.exports.submissionRow = submissionRow;
