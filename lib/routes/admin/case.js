/* GET  /api/admin/case?reference=PFA-C-2026-00042
   POST /api/admin/case  { reference, action: 'reply' | 'note' | 'assign' | 'status' | 'wall' | 'approve' | 'reject', ... }

   One submission, in full, and everything that can be done to it. The
   register lists; this is where a case is worked.

   - reply   { text, requestId? }  emails the sender; recorded; a new case is taken up
   - note    { text }              internal, never sent
   - assign  { to }                a staff email, or '' to clear
   - status  { status, note? }     a legal next state (lib/case-flow.js); case.moves lists them
   - wall    { published }         a film or field note on the public wall, or off it
   - approve                       a caregiver application becomes a card (needs Caregivers too)
   - reject  { reason, text? }     a caregiver application is closed as Not issued; text emails the applicant

   Every action lands in the case's conversation with who did it and when,
   and in the audit log before the answer is sent. Every answer to a POST
   carries `case`, the same shape GET returns, so the panel redraws from what
   is actually on file. Nothing here deletes; a case can be closed or
   reopened, never erased.

   Since 8 Oct 2026 every read-modify-write of the record runs in a
   transaction that re-reads it and checks the state it moves from: before
   that, an administrator's close could be undone by a reply that had read
   the case a moment earlier. A reply is reserved under its requestId before
   it is sent, so a double click or a retried request sends one email, and
   its number (reply.N in the Message-ID) is allocated in a transaction, so
   two replies never share a Message-ID. */

'use strict';

const crypto = require('crypto');
const firebase = require('../../firebase');
const mail = require('../../caregiver-mail');
const adminAuth = require('../../admin-auth');
const S = require('../../submissions');
const audit = require('../../admin-audit');
const CAREGIVER = require('../../caregiver');
const caregiverStore = require('../../caregiver-store');
const PLACE = require('../../caregiver-place');
const FORWARD = require('../../submission-forward');
const CONFIRM = require('../../confirmations');
const MT = require('../../mail-thread');
const ORDER = require('../../message-order');
const FLOW = require('../../case-flow');
const SAME = require('../../same-case');
const PROGRESS = require('../../case-progress');
const PRINT = require('../../../assets/card-print.js');
const RULES = require('../../../assets/field-rules.js');

const MAX_TEXT = 4000;
const MAX_MESSAGES = 200;
const MAX_REQUEST_ID = 80;
const REQUESTS = 'caseRequests';
/* A reply sent with no requestId (a panel from before 8 Oct 2026) is matched
   on its text instead: the same words from the same person to the same case
   within two minutes are the same click. */
const REPEAT_WINDOW_MS = 2 * 60 * 1000;

function sendJson(response, status, payload) {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.end(JSON.stringify(payload));
}

function readBody(request) {
  if (request.body && typeof request.body === 'object') return Promise.resolve(request.body);
  return new Promise((resolve) => {
    let raw = typeof request.body === 'string' ? request.body : '';
    if (raw) { try { return resolve(JSON.parse(raw)); } catch (_) { return resolve({}); } }
    request.on('data', (chunk) => { raw += chunk; if (raw.length > 64000) raw = raw.slice(0, 64000); });
    request.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (_) { resolve({}); } });
    request.on('error', () => resolve({}));
  });
}

function clean(value, max) {
  return String(value == null ? '' : value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

/* the tracking link people get: the public site, never the panel's
   Firebase address (lib/public-site.js, 12 Nov 2026) */
function siteUrl() {
  return require('../../public-site').publicSite();
}

function whoLabel(who) {
  return (who && (who.email || who.name || who.uid)) || 'staff';
}

function alreadyExists(error) {
  return Boolean(error && (error.code === 6 || /already exists/i.test(String(error.message))));
}

function caseView(reference, data, messages, window, parts) {
  const contact = S.contactOf(data.fields);
  const kind = data.kind || '';
  /* currentOf knows the flows' statuses and reads anything else as 'new',
     which is right for a stray value and wrong for a removed record: that
     would draw it as Waiting with a full set of moves. Removed is its own
     state, outside every flow (the 'remove' action below). */
  const removed = data.status === 'removed' ? (data.removed || {}) : null;
  const joined = data.status === SAME.JOINED;
  const status = removed ? 'removed' : joined ? SAME.JOINED : FLOW.currentOf(data);
  const w = window || {};
  const older = Number(w.olderNotShown) || 0;
  return {
    reference,
    kind,
    cardId: data.cardId || '',
    printName: data.printName || '',
    handledAt: data.handledAt || null,
    kindLabel: data.kindLabel || S.KIND_LABELS[kind] || 'Submission',
    status,
    statusLabel: FLOW.labelOf(kind, status),
    removed,
    /* The legal next states, for the panel's "Move to" list (lib/case-flow.js).
       A removed record has none: it is read only until it is restored. */
    moves: removed || joined ? [] : FLOW.movesFor(data),
    /* one incident reported more than once (lib/same-case.js): the case this
       is part of, the reports that are part of this one, and the ones that
       may be */
    same: joined || (data.joined || []).length || (data.maybeSame || []).length
      ? { kind: data.kind || '', posts: SAME.postsOf(data).map((x) => SAME.POSTS[x] || x), of: joined ? data.sameAs || '' : '', parts: parts || [], maybe: (data.maybeSame || []).slice(0, 5) } : null,
    /* Whether this film is on the public wall, which is a separate
       question from where it sits in the queue. */
    onWall: !!(data.wall && data.wall.published),
    createdAt: data.createdAt || null,
    receivedAtMs: Number(data.receivedAtMs) || 0,
    page: data.page || '',
    fields: SAME.fieldsOf(data),
    /* the forms' own wording for each field, the same the inbox copy uses */
    labels: Object.fromEntries(Object.keys(data.fields || {}).map((key) => [key, FORWARD.labelIn(kind, key)])),
    attachments: Number(data.attachments) || 0,
    /* a paid caregiver application whose photograph is not attached yet, or
       could not be (lib/routes/payment/response.js, 8 Oct 2026), and the
       payment it came with, so the panel can attach it again */
    photoPending: data.photoPending === true,
    photoMissing: data.photoMissing === true,
    /* the PAN or Aadhaar card given for an 80G receipt on 5,000 rupees or
       more (lib/tax-id.js): the number in full, and whether its photo is
       beside the record (opened with /api/admin/attachment?n=tax-id) */
    taxId: data.taxId && data.taxId.type ? {
      type: String(data.taxId.type), label: String(data.taxId.label || ''), number: String(data.taxId.number || ''), photo: String(data.taxId.photo || ''),
      holder: String(data.taxId.holder || ''), cardMatch: String(data.taxId.cardMatch || ''),
      read: data.taxId.read ? { last4: String(data.taxId.read.last4 || ''), name: String(data.taxId.read.name || ''), full: data.taxId.read.full === true } : null,
      checks: Array.isArray(data.taxId.checks) ? data.taxId.checks.map(String).slice(0, 4) : []
    } : null,
    payment: data.payment && data.payment.orderId
      ? { orderId: String(data.payment.orderId), amount: Number(data.payment.amount) || 0, currency: String(data.payment.currency || 'INR').toUpperCase() }
      : null,
    contact,
    assignedTo: data.assignedTo || null,
    handledBy: data.handledBy || '',
    handledNote: data.handledNote || '',
    /* every earlier close, kept when the case was reopened */
    closes: Array.isArray(data.closes) ? data.closes : [],
    /* emails about this case that came back undelivered (lib/inbound-mail.js) */
    mailProblems: Array.isArray(data.mailProblems) ? data.mailProblems : [],
    threadId: data.threadId || '',
    replyCount: Number(data.replyCount) || 0,
    noteCount: Number(data.noteCount) || 0,
    lastReplyAt: data.lastReplyAt || null,
    history: Array.isArray(data.history) ? data.history : [{ status: 'new', at: data.createdAt || null }],
    messages,
    /* The newest messages are the ones shown. When there are more, say so. */
    messagesShown: messages.length,
    olderNotShown: older,
    olderNote: older ? `Only the newest ${messages.length} messages are shown; ${older === 1 ? 'one older message is' : `${older} older messages are`} not.` : ''
  };
}

function createHandler(deps) {
  const { getDb, fieldValue, deliver, isConfigured, now } = deps;
  const allowRemove = deps.allowRemove === true;
  /* the office told what was done (lib/case-progress.js): the same way out
     as every notice, queued and retried */
  const officeMail = { deliver, isConfigured, smtpConfigured: deps.smtpConfigured || (() => false) };
  const officeQueue = deps.queue === undefined ? caregiverStore : deps.queue;
  const issueCard = deps.issueCard || caregiverStore.issueCard;
  const queueEmail = deps.queueEmail || caregiverStore.queueEmail;
  const recordEmailResult = deps.recordEmailResult || caregiverStore.recordEmailResult;
  const requireAdmin = deps.requireAdmin || adminAuth.requireAdmin;

  /* The newest MAX_MESSAGES, presented oldest first (8 Oct 2026: it used to
     read the oldest 200, so a long case hid everything said since). */
  /* Messages written in the same millisecond tie on `at`, and the database
     breaks that tie by document id, which says nothing about order: cutting
     the window there could keep an older message and drop a newer one
     (8 Oct 2026, seen on a fast Mac: note 4 shown, note 5 dropped). So a
     margin past the window is read, put in true order (when recorded, then
     seq), and the newest MAX_MESSAGES of those are shown. */
  const WINDOW_MARGIN = 50;
  async function loadMessages(ref) {
    const snap = await ref.collection('messages').orderBy('at', 'desc').limit(MAX_MESSAGES + WINDOW_MARGIN).get();
    const docs = snap.docs || [];
    const ordered = ORDER.sortMessages(docs.map((d) => Object.assign({ id: d.id }, d.data())));
    const shown = ordered.slice(-MAX_MESSAGES);
    let olderNotShown = 0;
    if (docs.length > MAX_MESSAGES) {
      olderNotShown = 1;
      try {
        const counted = await ref.collection('messages').count().get();
        olderNotShown = Math.max(1, (Number(counted.data().count) || 0) - MAX_MESSAGES);
      } catch (_) { /* at least one; the exact number is a courtesy */ }
    }
    return { messages: shown, olderNotShown };
  }

  async function loadCase(db, reference) {
    const ref = db.collection('submissions').doc(reference);
    const snapshot = await ref.get();
    if (!snapshot.exists) return null;
    const window = await loadMessages(ref);
    const data = snapshot.data() || {};
    await liveMailStates(db, ref, reference, data, window.messages);
    return { ref, data, messages: window.messages, window };
  }

  /* An email line in the conversation is written once, when the form
     answers, and said "Waiting to send" for good if the send was still going
     at that moment, even after it went (owner, 26 Oct 2026: "why some show
     waiting to send.. nothing should wait"). So every line not yet known to
     have gone is read against its row on the outbound queue each time the
     case opens: it shows what has happened since, and a line that has gone
     is written as sent, so it is not read again. A copy filed before its
     line carried the row's id (emailIds) is found from its key. */
  const LIVE_PENDING = new Set(['queued', 'retry', 'sending', 'unsent']);
  async function liveMailStates(db, ref, reference, data, messages) {
    const pending = (messages || []).filter((m) => m && m.type === 'email' && m.direction === 'out' && LIVE_PENDING.has(String(m.state || '')));
    await Promise.all(pending.map(async (m) => {
      let ids = Array.isArray(m.emailIds) ? m.emailIds.filter(Boolean) : [];
      if (!ids.length && /^out-forward/.test(String(m.id || '')) && m.to) {
        const followUp = (/^out-forward-([a-z0-9-]+)-[0-9a-f]{12}$/.exec(String(m.id)) || [])[1] || '';
        ids = [caregiverStore.emailIdFor('submission_forward', FORWARD.forwardKey({ reference, threadId: data.threadId, followUp }, m.to))];
      }
      if (!ids.length) return;
      try {
        const rows = await Promise.all(ids.map((id) => db.collection('caregiverEmails').doc(id).get()));
        const statuses = rows.map((r) => (r.exists ? String((r.data() || {}).status || '') : ''));
        if (statuses.some((s) => !s)) return;
        const live = statuses.every((s) => s === 'sent') ? 'sent' : statuses.find((s) => s !== 'sent');
        if (!live || live === m.state) return;
        m.state = live;
        if (live === 'sent' && m.id) await ref.collection('messages').doc(m.id).set({ state: 'sent' }, { merge: true });
      } catch (error) {
        console.warn('mail state not read', { reference, message: error && error.message });
      }
    }));
  }

  async function viewOf(db, reference) {
    const found = await loadCase(db, reference);
    if (!found) return null;
    /* a caregiver application filed before v1.450 is shown with the district
       and state its payment kept, so the drawer's card preview prints them */
    const data = await PLACE.withPlace(db, found.data);
    const parts = await SAME.partsOf(db, data);
    parts.forEach((p) => { p.labels = Object.fromEntries(Object.keys(p.fields).map((k) => [k, FORWARD.labelIn(data.kind || '', k)])); });
    return caseView(reference, data, found.messages, found.window, parts);
  }

  async function addMessage(ref, message) {
    await ref.collection('messages').doc(message.id).create(Object.assign({ seq: ORDER.nextSeq() }, message));
  }

  /* Holds a reply's requestId before anything is sent. Resolves to
     { ref, duplicate: true } for a repeat, or { ref } to go ahead. A
     requestId whose earlier attempt failed may try again; one that is still
     sending, or has sent, is a repeat. */
  async function reserveReply(db, reference, { requestId, by, text, at, nowMs }) {
    const basis = requestId ? `id\n${requestId}` : `text\n${by}\n${text}`;
    const key = crypto.createHash('sha256').update(`${reference}\n${basis}`, 'utf8').digest('hex').slice(0, 40);
    const ref = db.collection(REQUESTS).doc(key);
    const row = { reference, action: 'reply', requestId: requestId || '', by, at, atMs: nowMs, state: 'sending', attempts: 1 };
    try {
      await ref.create(row);
      return { ref };
    } catch (error) {
      if (!alreadyExists(error)) throw error;
    }
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const prev = snap.exists ? snap.data() || {} : {};
      const lapsed = !requestId && nowMs - (Number(prev.atMs) || 0) > REPEAT_WINDOW_MS;
      if (snap.exists && prev.state !== 'failed' && !lapsed) return { ref, duplicate: true };
      tx.set(ref, Object.assign({}, row, { attempts: (Number(prev.attempts) || 0) + 1 }), { merge: true });
      return { ref };
    });
  }

  return async function handler(request, response) {
    const who = await requireAdmin(request, response, 'submissions');
    if (!who) return;
    const nowMs = now();
    const at = new Date(nowMs).toISOString();
    const by = whoLabel(who);
    let db = null;
    let reference = '';

    /* What was done, told to the inbox this case went to, from the record
       as it now stands. Never holds up or fails the action. */
    async function toOffice(event, eventId) {
      try {
        const snap = await db.collection('submissions').doc(reference).get();
        if (!snap.exists || !PROGRESS.tells(snap.data(), event)) return;
        await PROGRESS.tell({ reference, record: snap.data(), event, who, at, id: eventId, mail: officeMail, queue: officeQueue, site: siteUrl() });
      } catch (error) {
        console.warn('case progress not told', error && error.message);
      }
    }

    /* Every POST answer carries the case as it now stands. */
    async function answer(status, payload) {
      let view = null;
      try { view = db && reference ? await viewOf(db, reference) : null; } catch (error) {
        console.error('admin case: the case could not be re-read for the answer', error && error.message);
      }
      return sendJson(response, status, Object.assign({}, payload, view ? { case: view, mailConfigured: isConfigured() } : {}));
    }

    try {
      db = getDb();

      if (request.method === 'GET') {
        reference = clean((request.query || {}).reference, 40).toUpperCase().replace(/\s+/g, '');
        if (!S.isReference(reference)) return sendJson(response, 400, { code: 'BAD_REFERENCE', message: 'That is not a reference.' });
        const view = await viewOf(db, reference);
        if (!view) return sendJson(response, 404, { code: 'NOT_FOUND', message: 'No submission carries that reference.' });
        /* opened: the Submissions tiles stop marking it unread (owner, 26 Nov
           2026: "when something is unread- have that unread notification
           type thingie"). Kept on the record, so it is read for every
           administrator once one has opened it. Never holds up the case. */
        /* read by the Claude assistant for someone: it is not opened, so it stays unread */
        const byClaude = Boolean(request[adminAuth.ASSISTANT_WHO]);
        if (!byClaude) try { await db.collection('submissions').doc(reference).set({ lastOpenedAt: at, lastOpenedBy: by, joinedUnread: false }, { merge: true }); } catch (error) {
          console.error('admin case: the opening could not be noted', error && error.message);
        }
        return sendJson(response, 200, { ok: true, case: view, mailConfigured: isConfigured() });
      }

      if (request.method !== 'POST') {
        response.setHeader('Allow', 'GET, POST');
        return sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' });
      }

      const body = await readBody(request);
      reference = clean(body.reference, 40).toUpperCase().replace(/\s+/g, '');
      const action = clean(body.action, 20);
      if (!S.isReference(reference)) { reference = ''; return sendJson(response, 400, { code: 'BAD_REFERENCE', message: 'That is not a reference.' }); }
      const ref = db.collection('submissions').doc(reference);
      const snapshot = await ref.get();
      if (!snapshot.exists) { reference = ''; return sendJson(response, 404, { code: 'NOT_FOUND', message: 'No submission carries that reference.' }); }
      const data = snapshot.data() || {};
      const kind = data.kind || '';
      const id = `${nowMs}-${Math.random().toString(36).slice(2, 8)}`;

      /* A removed record is read only until it is restored. Without this, a
         note or a reply would quietly build on a record nobody can see. */
      if (data.status === 'removed' && action !== 'restore' && action !== 'remove') {
        return answer(409, { code: 'REMOVED', message: 'This record is removed. Restore it first.' });
      }

      /* One incident reported more than once (lib/same-case.js). A joined
         report is read only: it is worked where it now is. */
      if (action === 'separate') {
        const done = await SAME.separate(db, reference, { at });
        if (!done.ok) return answer(done.http || 409, { code: done.code, message: done.message });
        await audit.record(who, { module: 'submissions', action: 'separate', subject: reference, detail: `Made a case of its own again (was part of ${done.first})` }, request);
        return answer(200, { ok: true, action, first: done.first });
      }
      if (action === 'join' || action === 'not-same') {
        const other = clean(body.other, 40).toUpperCase().replace(/\s+/g, '');
        const two = S.isReference(other) && other !== reference ? await db.collection('submissions').doc(other).get() : null;
        if (!two || !two.exists) return answer(400, { code: 'BAD_REFERENCE', message: 'Say which one it is the same as.' });
        const o = two.data() || {};
        if (!SAME.handles(kind) || o.kind !== kind) return answer(400, { code: 'NOT_ALIKE', message: 'Only two forms of the same type can be made one ticket.' });
        if (action === 'not-same') {
          await SAME.maybe(db, reference, other, { drop: true });
          await audit.record(who, { module: 'submissions', action: 'not-same', subject: reference, detail: `Not the same as ${other}` }, request);
          return answer(200, { ok: true, action });
        }
        /* the earlier report is the case */
        const later = (Number(data.receivedAtMs) || 0) >= (Number(o.receivedAtMs) || 0);
        const [first, second] = later ? [other, reference] : [reference, other];
        const [f, l] = later ? [o, data] : [data, o];
        if (FLOW.isClosed(f.kind, FLOW.currentOf(f)) && !FLOW.isClosed(l.kind, FLOW.currentOf(l))) {
          return answer(409, { code: 'FIRST_CLOSED', message: `${first} is closed. Open it again first, or ${second} would be closed with it.` });
        }
        const done = await SAME.join(db, second, first, { by, at });
        if (!done.ok) return answer(done.http || 409, { code: done.code, message: done.message });
        await audit.record(who, { module: 'submissions', action: 'join', subject: second, detail: `Made part of ${first}` }, request);
        return answer(200, { ok: true, action, first, later: second });
      }
      if (data.status === SAME.JOINED) {
        return answer(409, { code: 'JOINED', message: `This is part of ${data.sameAs}. Work on it there.` });
      }

      if (action === 'note') {
        const text = clean(body.text, MAX_TEXT);
        if (!text) return answer(400, { code: 'EMPTY', message: 'Write the note first.' });
        await addMessage(ref, { id, type: 'note', text, by, at });
        await ref.set({ noteCount: fieldValue().increment(1), updatedAt: at }, { merge: true });
        await audit.record(who, { module: 'submissions', action: 'note', subject: reference, detail: `Internal note on ${reference}` }, request);
        await toOffice({ type: 'note', text }, id);
        return answer(200, { ok: true, action, at, by });
      }

      if (action === 'assign') {
        const to = clean(body.to, 254).toLowerCase();
        if (to && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(to)) return answer(400, { code: 'BAD_ASSIGNEE', message: 'Assign to a staff email address.' });
        const assignedTo = to ? { email: to, at, by } : null;
        /* The history line names the status the case is in now, read in the
           same transaction that writes it. */
        const changed = await db.runTransaction(async (tx) => {
          const snap = await tx.get(ref);
          const d = snap.data() || {};
          const was = (d.assignedTo && d.assignedTo.email) || '';
          if (was === to) return false;
          tx.set(ref, { assignedTo, history: fieldValue().arrayUnion({ status: FLOW.currentOf(d), event: 'assign', to, at, by }), updatedAt: at }, { merge: true });
          return true;
        });
        if (!changed) return answer(200, { ok: true, action, unchanged: true, assignedTo: data.assignedTo || null });
        await audit.record(who, { module: 'submissions', action: 'assign', subject: reference, detail: to ? `Assigned to ${to}` : 'Assignment cleared' }, request);
        await toOffice({ type: 'assign', assignee: to }, id);
        return answer(200, { ok: true, action, assignedTo });
      }

      /* Putting a film on the wall is not a status. The vocabulary above is
         about this queue: new, in progress, handled, spam. `handled` means
         dealt with, and most submissions end up handled and should never
         appear on a public page, so publishing on that field would put every
         rejected and awkward one on the wall the moment someone tidied up.
         This is its own flag, its own action and its own line in the audit,
         and it can be taken back. */
      if (action === 'wall') {
        /* The same flag publishes a newsroom field note (PFA-W): one action,
           one audit line, one way to take it back, read by /api/field-notes
           the way /api/wall reads films. */
        if (data.kind !== 'PFA-S' && data.kind !== 'PFA-W') {
          return answer(400, { code: 'NOT_A_FILM', message: 'Only a wall submission or a newsroom field note can be published.' });
        }
        const published = body.published === true || body.published === 'true';
        /* the wall plays YouTube and Vimeo only (lib/routes/wall.js): a film
           it cannot play is not put on it, where it would silently never show
           (owner, 4 Nov 2026, The Wall section) */
        if (published && data.kind === 'PFA-S') {
          const WALL = require('../wall');
          const url = String((data.fields || data.data || {}).url || '');
          if (!WALL.hostAllowed(url) || !WALL.playable(url)) {
            return answer(422, { code: 'CANNOT_PLAY', message: 'This film cannot play on the wall: the wall plays YouTube and Vimeo links only. Ask the sender for one.' });
          }
        }
        await db.runTransaction(async (tx) => {
          const snap = await tx.get(ref);
          tx.set(ref, {
            wall: { published, by, at },
            history: fieldValue().arrayUnion({ status: FLOW.currentOf(snap.data() || {}), event: published ? 'wall-publish' : 'wall-remove', at, by }),
            updatedAt: at
          }, { merge: true });
        });
        await audit.record(who, { module: 'submissions', action: 'wall', subject: reference,
          detail: published ? 'Put on the wall' : 'Taken off the wall' }, request);
        return answer(200, { ok: true, action, published, at, by });
      }

      /* Removing is not deleting, by the oldest rule this panel has: an
         earlier admin destroyed records outright in four places - posts,
         replies and whole member profiles - and test/admin-master-record.test.js
         exists so nothing here can ever do that again. (Two scanners hold the
         rule, and the one in test/submissions.test.js reads comments too, so
         the word pair it hunts for cannot even be quoted here.) So a removed record
         keeps everything it has - its messages, its files, its history - and
         simply leaves every register, count, search and public page, under a
         status no flow can reach. What put it aside is written on it and in
         the audit, and restore puts it back exactly where it stood, wall
         placement included. */
      if (action === 'remove') {
        /* No case is removed any more (owner, 5 Dec 2026: "no cases
           can/should be deletable"). The panel has no button for it and the
           server refuses it; a case that is not wanted is marked Spam or
           Handled, and stays on record. One removed before this can still
           be restored. (allowRemove exists for the tests of that restore.) */
        if (!allowRemove) {
          await audit.record(who, { module: 'submissions', action: 'remove', subject: reference, detail: 'Refused: cases are never removed', outcome: 'refused' }, request);
          return answer(403, { code: 'CASES_ARE_KEPT', message: 'A case is never removed. Mark it Spam or Handled instead; it stays on record.' });
        }
        const done = await db.runTransaction(async (tx) => {
          const snap = await tx.get(ref);
          const d = snap.data() || {};
          if (d.status === 'removed') return null;
          const was = FLOW.currentOf(d);
          const wasWall = Boolean(d.wall && d.wall.published === true);
          tx.set(ref, Object.assign(
            {
              status: 'removed',
              removed: { at, by, was, wasWall },
              history: fieldValue().arrayUnion({ status: was, event: 'remove', at, by }),
              updatedAt: at
            },
            wasWall ? { wall: { published: false, by, at } } : {}
          ), { merge: true });
          return { was, wasWall };
        });
        if (!done) return answer(200, { ok: true, action, unchanged: true });
        await audit.record(who, { module: 'submissions', action: 'remove', subject: reference,
          detail: `Removed from the panel (was ${done.was}${done.wasWall ? ', taken off the wall' : ''})` }, request);
        await toOffice({ type: 'remove', status: done.was }, id);
        return answer(200, { ok: true, action, status: 'removed', statusLabel: FLOW.labelOf(kind, 'removed'), at, by });
      }

      if (action === 'restore') {
        const done = await db.runTransaction(async (tx) => {
          const snap = await tx.get(ref);
          const d = snap.data() || {};
          if (d.status !== 'removed') return null;
          const r = d.removed || {};
          const back = r.was || 'new';
          tx.set(ref, Object.assign(
            {
              status: back,
              removed: null,
              history: fieldValue().arrayUnion({ status: back, event: 'restore', at, by }),
              updatedAt: at
            },
            r.wasWall ? { wall: { published: true, by, at } } : {}
          ), { merge: true });
          return { back, wasWall: Boolean(r.wasWall) };
        });
        if (!done) return answer(200, { ok: true, action, unchanged: true });
        await audit.record(who, { module: 'submissions', action: 'restore', subject: reference,
          detail: `Restored to ${done.back}${done.wasWall ? ', back on the wall' : ''}` }, request);
        await toOffice({ type: 'restore' }, id);
        return answer(200, { ok: true, action, status: done.back, statusLabel: FLOW.labelOf(kind, done.back), at, by });
      }

      if (action === 'status') {
        const status = clean(body.status, 30).toLowerCase();
        const note = clean(body.note, MAX_TEXT);
        const moved = await FLOW.changeStatus({ db, ref, to: status, note, handledBy: by, at, fieldValue, noteId: id });
        if (!moved.ok) {
          return answer(moved.http || 409, { ok: false, code: moved.code, message: moved.message, status: moved.from, statusLabel: FLOW.labelOf(kind, moved.from) });
        }
        await audit.record(who, { module: 'submissions', action: moved.reopen ? 'reopen' : 'status', subject: reference,
          detail: `${moved.from} to ${moved.to}${moved.reopen ? ' (reopened)' : ''}` }, request);
        await toOffice({ type: 'status', from: moved.from, to: moved.to, text: note }, id);
        return answer(200, { ok: true, action, status: moved.to, statusLabel: FLOW.labelOf(kind, moved.to), reopened: moved.reopen, at, by });
      }

      /* Emails the sender as a reply in the case's own thread: reserved
         under its requestId first, so a repeat sends nothing; numbered in a
         transaction, so two replies never share a Message-ID; recorded in the
         conversation; and a new case taken up. Reply uses it, and Reject, to
         tell an applicant why. Resolves { duplicate } or { delivered, error,
         n, status }. */
      async function emailReply(contact, text, requestId, messageDocId) {
        /* 1. Held before anything is sent: a repeat sends nothing. */
        const held = await reserveReply(db, reference, { requestId, by, text, at, nowMs });
        if (held.duplicate) return { duplicate: true };

        /* Whatever happens next, the reservation ends up saying whether the
           email went: 'failed' lets the same requestId try again, 'sent'
           refuses a repeat. Left as 'sending' only if even that write fails,
           which refuses a repeat: the safe side. */
        let delivered = false, error = '', messageId = '';
        const settle = async (state, extra) => {
          try {
            await held.ref.set(Object.assign({ state, error, messageId, finishedAt: new Date(now()).toISOString() }, extra || {}), { merge: true });
          } catch (markError) {
            console.warn('reply reservation not updated', markError && markError.message);
          }
        };
        try {
          /* 2. The reply's number, and the thread id of a record from before
             conversations had one, in one transaction: two replies at once get
             reply.1 and reply.2, and a legacy record gets exactly one thread. */
          const slot = await db.runTransaction(async (tx) => {
            const snap = await tx.get(ref);
            const d = snap.data() || {};
            const threadId = MT.isThreadId(d.threadId) ? d.threadId : MT.newThreadId();
            const threadSubject = d.threadSubject || CONFIRM.threadSubject(Object.assign({ reference }, d));
            const n = Math.max(Number(d.replyN) || 0, Number(d.replyCount) || 0) + 1;
            const update = { replyN: n };
            if (threadId !== d.threadId) { update.threadId = threadId; update.threadSubject = threadSubject; }
            tx.set(ref, update, { merge: true });
            return { threadId, threadSubject, n };
          });
          const { threadId, threadSubject, n } = slot;

          const captured = Boolean(mail.captureAddress && mail.captureAddress());
          const payload = {
            name: contact.name, reference, threadId, threadSubject, n, kindLabel: data.kindLabel || S.KIND_LABELS[kind], text,
            signoff: `${who.name || (who.email ? who.email.split('@')[0].replace(/[._-]+/g, ' ') : 'People for Animals')}, People for Animals`,
            followUrl: `${siteUrl(request)}/track.html#ref=${encodeURIComponent(reference)}`,
            replyHint: captured || process.env.PFA_MAIL_REPLY_TO ? 'You can reply to this email and it will reach PFA.' : 'Reply through the site using your reference number.'
          };
          try {
            const sent = await deliver({ to: contact.email, template: 'submission_reply', payload });
            messageId = (sent && sent.messageId) || '';
            delivered = true;
          } catch (e) {
            error = clean(e && e.message, 200);
          }
          await addMessage(ref, { id: messageDocId, type: 'reply', direction: 'out', party: 'staff', from: who.email || '', to: contact.email, subject: `Re: ${threadSubject}`, text, by, at, delivered, error, messageId, n, requestId });

          let status = FLOW.currentOf(data);
          if (delivered) {
            /* 3. A reply means somebody is on it, but only a case that is still
               new is taken up: one closed while this was sending stays closed. */
            status = await db.runTransaction(async (tx) => {
              const snap = await tx.get(ref);
              const d = snap.data() || {};
              const from = FLOW.currentOf(d);
              const target = from === 'new' ? FLOW.takeUpStatus(d.kind) : null;
              const next = target || from;
              /* PFA has answered: the register's "Wrote back" marker goes */
              const update = { replyCount: fieldValue().increment(1), lastReplyAt: at, updatedAt: at, awaitingReply: false };
              /* Taken up first, then the reply, so the story reads in order:
                 two rows, one write each, applied in order in one commit. */
              if (target) Object.assign(update, { status: target, handledBy: by, handledAt: at, history: fieldValue().arrayUnion({ status: target, at, by }) });
              tx.set(ref, update, { merge: true });
              tx.set(ref, { history: fieldValue().arrayUnion({ status: next, event: 'reply', direction: 'out', at, by, n }) }, { merge: true });
              return next;
            });
          } else {
            await ref.set({ updatedAt: at }, { merge: true });
          }
          await settle(delivered ? 'sent' : 'failed', { n });
          return { delivered, error, n, status };
        } catch (failure) {
          await settle(delivered ? 'sent' : 'failed', { error: clean(failure && failure.message, 200) });
          throw failure;
        }
      }

      if (action === 'reply') {
        const text = clean(body.text, MAX_TEXT);
        if (!text) return answer(400, { code: 'EMPTY', message: 'Write the reply first.' });
        const requestId = clean(body.requestId, 200);
        if (requestId.length > MAX_REQUEST_ID) return answer(400, { code: 'BAD_REQUEST_ID', message: `requestId is at most ${MAX_REQUEST_ID} characters.` });
        const contact = S.contactOf(data.fields);
        if (!contact.email) return answer(409, { code: 'NO_EMAIL', message: contact.mobile ? `No email was given. Call ${contact.mobile} and add a note of what was said.` : 'No email or mobile was given with this submission.' });
        if (!isConfigured()) return answer(503, { code: 'MAIL_NOT_CONFIGURED', message: 'Email is not set up on the server (PFA_SMTP_USER and PFA_SMTP_PASS, or PFA_MAIL_API_KEY), so replies cannot be sent yet.' });
        const sent = await emailReply(contact, text, requestId, id);
        if (sent.duplicate) {
          return answer(200, { ok: true, action, duplicate: true, message: 'That reply was already sent (or is being sent). Nothing was sent again.' });
        }
        const { delivered, error, n, status } = sent;
        await audit.record(who, {
          module: 'submissions', action: 'reply', subject: reference,
          detail: delivered ? `Replied by email to ${contact.email}` : `Reply to ${contact.email} was not delivered`,
          outcome: delivered ? 'done' : 'refused'
        }, request);
        /* what was told, to the office: only a reply that reached them */
        if (delivered) await toOffice({ type: 'reply', text }, id);
        return answer(delivered ? 200 : 502, {
          ok: delivered, action, delivered, to: contact.email, at, by, n, status, statusLabel: FLOW.labelOf(kind, status),
          message: delivered ? '' : `The email was not delivered: ${error || 'the mail provider refused it'}. The reply is kept on the case; try again or call them.`
        });
      }

      /* Reject a colony caregiver application (owner, 24 Oct 2026: "there
         should be issue or reject"). The reason is required: it closes the
         application as "Not issued", is kept on it as the close note, and is
         what the applicant is told, in an email they can answer (the case's
         own thread, as a reply). The same guards as issuing: an application
         with a card is revoked, never rejected; a closed one is reopened
         first. The status moves in a transaction that re-reads it, so a card
         issued by someone else a moment earlier is never contradicted. */
      if (action === 'reject') {
        if (kind !== 'PFA-CG') return answer(400, { code: 'NOT_AN_APPLICATION', message: 'Only a colony caregiver application is rejected here.' });
        if (!(await requireAdmin(request, response, 'caregivers'))) return undefined;
        if (data.cardId) return answer(409, { code: 'ALREADY_ISSUED', message: `A card was already issued for this application (${data.cardId}). Revoke the card instead.` });
        const current = FLOW.currentOf(data);
        if (FLOW.isClosed(kind, current)) return answer(409, { code: 'CLOSED', message: `This application is ${FLOW.labelOf(kind, current)} already.` });
        const reason = clean(body.reason, 1000);
        if (!reason) return answer(400, { code: 'NO_REASON', message: 'Say why the card is not being issued.' });
        const text = clean(body.text, MAX_TEXT);
        const moved = await FLOW.changeStatus({ db, ref, to: 'rejected', note: `Not issued. ${reason}`, handledBy: by, at, fieldValue, noteId: id });
        if (!moved.ok) {
          return answer(moved.http || 409, { ok: false, code: moved.code, message: moved.message, status: moved.from, statusLabel: FLOW.labelOf(kind, moved.from) });
        }
        /* Then the applicant is told. The application is already closed
           whatever happens to the email; the answer says which. */
        const contact = S.contactOf(data.fields);
        let emailed = false;
        let emailNote = '';
        if (!text) emailNote = 'No email was written, so none was sent.';
        else if (!contact.email) emailNote = contact.mobile ? `No email on the application. Call ${contact.mobile} to tell them.` : 'No email or mobile on the application.';
        else if (!isConfigured()) emailNote = 'Email is not set up on the server, so the applicant was not emailed.';
        else {
          const sent = await emailReply(contact, text, clean(body.requestId, 80) || `reject:${reference}`, `${id}-r`);
          emailed = Boolean(sent.duplicate || sent.delivered);
          if (!emailed) emailNote = `The email did not go: ${sent.error || 'the mail provider refused it'}. It is kept on the application; send it again as a reply.`;
        }
        await audit.record(who, { module: 'submissions', action: 'reject', subject: reference,
          detail: `Not issued: ${reason.slice(0, 200)}${emailed ? `; ${contact.email} emailed` : ''}` }, request);
        return answer(200, { ok: true, action, status: 'rejected', statusLabel: FLOW.labelOf(kind, 'rejected'), emailed, to: emailed ? contact.email : '', message: emailNote });
      }

      /* Approve a paid colony caregiver application: the card is issued on
         the register from what the applicant sent, the application records
         the card number and moves to its "Card issued" stage, and the
         applicant is emailed that it is approved and will be posted. The card
         then shows on Print and post. What the reviewer approved is the card
         they previewed: the same fields, drawn by the same renderer. This is
         the only way a card comes to exist (lib/routes/caregiver/apply.js is
         retired), and only the back office can do it: Submissions and
         Caregivers both. The applicant never sees the card drawn; the
         printed card is the only copy. */
      if (action === 'approve') {
        if (kind !== 'PFA-CG') return answer(400, { code: 'NOT_AN_APPLICATION', message: 'Only a colony caregiver application can be approved into a card.' });
        /* Issuing a card is the Caregivers register's business as well as the
           case's (8 Oct 2026): an account with Submissions alone could issue
           cards it could not see. The guard answers the refusal itself. */
        if (!(await requireAdmin(request, response, 'caregivers'))) return undefined;
        if (data.cardId) return answer(409, { code: 'ALREADY_ISSUED', message: `A card was already issued for this application: ${data.cardId}.` });
        const current = FLOW.currentOf(data);
        if (current === 'spam') return answer(409, { code: 'SPAM', message: 'This application is marked spam. Move it back first.' });
        if (FLOW.isClosed(kind, current)) return answer(409, { code: 'CLOSED', message: `This application is ${FLOW.labelOf(kind, current)}. Reopen it before issuing a card.` });
        /* the district and state print on the card (lib/caregiver-place.js) */
        const f = (await PLACE.withPlace(db, data)).fields || {};
        const name = clean(f.name, 60);
        const mobile = CAREGIVER.normaliseMobile(clean(f.mobile, 20));
        const addressLine = [clean(f.address, 200), clean(f.city, 80)].filter(Boolean).join(', ');
        const pin = CAREGIVER.extractPin(addressLine) || CAREGIVER.extractPin(clean(f.pin, 10)) || '';
        if (!name || !mobile) return answer(422, { code: 'INCOMPLETE', message: 'The application has no usable name or mobile. Ask the applicant for them first.' });
        /* The name as the card prints it (owner, 24 Oct 2026: one size for
           every card, nothing cut or squeezed). The reviewer's, when they
           confirmed or edited it; otherwise the whole name, if it fits. A
           shortened name is never issued on the rule's say alone. */
        const suggestion = PRINT.suggestName(RULES.nameCase(name));
        const printName = clean(body.printName, 80).replace(/\s+/g, ' ') || (suggestion.fits && !suggestion.shortened ? suggestion.text : '');
        if (!printName) {
          return answer(422, { code: 'PRINT_NAME_NEEDED', suggestion: suggestion.fits ? suggestion.text : '',
            message: suggestion.fits
              ? `The full name does not fit the card. Confirm the name to print: ${suggestion.text}.`
              : 'The name does not fit the card at its fixed size. Type the name to print, for example with initials.' });
        }
        const nameProblem = PRINT.nameProblem(printName);
        if (nameProblem) return answer(422, { code: 'PRINT_NAME_BAD', message: nameProblem, suggestion: suggestion.fits ? suggestion.text : '' });
        const place = { district: PRINT.placeName(clean(f.district, 60)), state: PRINT.placeName(clean(f.state, 40)) };
        if (!place.district || !place.state) return answer(422, { code: 'NO_PLACE', message: 'The card prints the district and the state. Ask the applicant for them first.' });
        if (!PRINT.fits(place.district) || !PRINT.fits(place.state)) return answer(422, { code: 'PLACE_TOO_LONG', message: 'The district or state is not one the card can print. Correct it on the application first.' });
        /* The printed card is the only copy, and it goes by post (owner, 24
           Oct 2026), so a card with nowhere to go is not issued. */
        if (!CAREGIVER.postable({ address: addressLine, pin })) return answer(422, { code: 'NO_ADDRESS', message: 'The card is posted to the applicant, and the application has no full postal address with a 6-digit PIN. Ask the applicant for it first.' });
        const application = { name, printName, mobile, email: clean(f.email, 254).toLowerCase(), address: addressLine, pin,
          district: clean(f.district, 60), state: clean(f.state, 40),
          /* the number the reviewer saw on the preview (reserveCardNumber) */
          cardId: /^PFA-CCT-[A-Z0-9]{8}$/.test(String(data.reservedCardId || '')) ? data.reservedCardId : '' };
        const result = await issueCard({ application, idempotencyKey: `application:${reference}`, requestMeta: { ip: '' } });
        const card = result.card;
        if (result.reissued && !result.sameRequest) {
          return answer(409, { code: 'MOBILE_HELD', cardId: card.cardId,
            message: `This mobile number already holds card ${card.cardId} (${card.name}). Reply to the applicant rather than issuing a second card.` });
        }
        /* Point the card back at the application so the panel can print it
           with the photograph the applicant sent. */
        await db.collection('caretakerCards').doc(card.cardId).set({ applicationRef: reference, approvedBy: by, approvedAt: at }, { merge: true });
        /* Recorded in a transaction that re-reads the application. Two
           approves at once get the same card from the register (one
           idempotency key); only the first records it. */
        const recorded = await db.runTransaction(async (tx) => {
          const snap = await tx.get(ref);
          const d = snap.data() || {};
          if (d.cardId) return d.cardId === card.cardId ? 'already' : 'other';
          const from = FLOW.currentOf(d);
          if (FLOW.isClosed(kind, from)) {
            /* closed by someone else while the card was being issued: the
               card exists, so the link is kept, and the status is left alone */
            tx.set(ref, { cardId: card.cardId, updatedAt: at }, { merge: true });
            return 'closed';
          }
          tx.set(ref, {
            cardId: card.cardId, printName: card.printName || printName, status: 'approved', handledBy: by, handledAt: at, handledNote: '', updatedAt: at,
            history: fieldValue().arrayUnion({ status: 'approved', at, by })
          }, { merge: true });
          tx.set(ref.collection('messages').doc(id), { id, seq: ORDER.nextSeq(), type: 'note', text: `Approved. Card ${card.cardId} issued.`, by, at, status: 'approved' });
          return 'done';
        });
        /* the caregiver's state number, now the card is theirs (3 Nov 2026) */
        if (recorded === 'done') await giveCaregiverNumber(db, reference, { by }).catch((error) => console.error('caregiver number not given', reference, error && error.message));
        if (recorded === 'already') return answer(409, { code: 'ALREADY_ISSUED', cardId: card.cardId, message: `A card was already issued for this application: ${card.cardId}.` });
        if (recorded === 'other') return answer(409, { code: 'ALREADY_ISSUED', message: 'Another card was recorded on this application meanwhile. Check it before going on.' });
        if (recorded === 'closed') {
          await audit.record(who, { module: 'submissions', action: 'approve', subject: reference, detail: `Card ${card.cardId} issued; the application had been closed meanwhile`, outcome: 'refused' }, request);
          return answer(409, { code: 'STATUS_CHANGED', cardId: card.cardId, message: `Card ${card.cardId} was issued, but the application was closed by someone else meanwhile. Its status was left as it is; check it before emailing the holder.` });
        }
        /* Queued first, so it survives a mail outage and the worker will send
           it; then sent now, because "the holder emailed" has to be true when
           the panel says it. It used to be queued only, which meant the card
           email waited for the daily worker - up to a day - while the note on
           the case said it had gone. */
        /* the card online at once (owner, 15 Nov 2026: "there should be
           option to issue the membership card. which should instantly
           create online link for verification. same for colony
           caregiver"), with the photograph the applicant sent; without a
           usable one, the panel's Card online issues it from the studio */
        let digital = null;
        try {
          const shot = await db.collection('submissions').doc(reference).collection('attachments').doc('1').get();
          const bytes = shot.exists ? await require('../../file-store').readStrict(shot.data() || {}) : null;
          const type = bytes ? S.imageType(bytes) : '';
          if (bytes && /^image\/(jpeg|png)$/.test(type)) {
            const DC = require('../../digital-cards');
            const online = await DC.issue(db, { kind: 'caregiver', ref: card.cardId, photoFile: { bytes, type }, who: { email: by }, nowMs: Date.parse(at) });
            if (online.ok) digital = { id: online.id, url: online.url };
            else console.error('caregiver card not put online', card.cardId, online.message);
          }
        } catch (error) { console.error('caregiver card not put online', card.cardId, error && error.message); }
        let emailed = false;
        if (application.email) {
          /* the approval, with the card online when it is; the printed card
             is posted, and the applicant follows the application by its
             number (lib/caregiver-mail.js card_issued) */
          const payload = { name: card.name, applicationRef: reference, issuedAt: card.issuedAt, validUntil: card.validUntil,
            postTo: CAREGIVER.postalLines({ address: addressLine, district: application.district, state: application.state, pin }),
            followUrl: `${siteUrl(request)}/track.html#ref=${encodeURIComponent(reference)}`, cardUrl: digital ? digital.url : '' };
          try {
            /* written already claimed, so the worker or Resend cannot send it
               while this request does (lib/caregiver-store.js lease, 8 Oct 2026) */
            const configured = isConfigured();
            const queued = await queueEmail({ template: 'card_issued', to: application.email, dedupeKey: `card_issued:${card.cardId}`, payload, claim: configured ? 'approve' : undefined });
            if (queued.created && configured) {
              try {
                const sent = await deliver({ to: application.email, template: 'card_issued', payload });
                await recordEmailResult({ emailId: queued.emailId, claimToken: queued.claimToken, ok: true, providerId: sent && sent.providerId });
                emailed = true;
              } catch (mailError) {
                await recordEmailResult({ emailId: queued.emailId, claimToken: queued.claimToken, ok: false, error: mailError });
                console.error('approve: card email not sent now; the worker will retry it', mailError && mailError.message);
              }
            } else if (!queued.created) {
              emailed = queued.status === 'sent';      /* sent on an earlier approve of the same card */
            }
          } catch (e) { console.error('approve: card email not queued', e && e.message); }
        }
        await audit.record(who, { module: 'submissions', action: 'approve', subject: reference, detail: `Card ${card.cardId} issued from the application${printName !== RULES.nameCase(name) ? `, printed as ${printName}` : ''}${digital ? `; online at ${digital.url}` : '; not online yet (no usable photograph)'}` }, request);
        return answer(200, { ok: true, action, cardId: card.cardId, status: 'approved', statusLabel: FLOW.labelOf(kind, 'approved'), emailed, digital, softDuplicateOf: result.softDuplicateOf || null });
      }

      return answer(400, { code: 'BAD_ACTION', message: 'action must be reply, note, assign, status, wall, approve or reject.' });
    } catch (error) {
      console.error('admin case failed', error && error.message);
      return sendJson(response, 500, { code: 'SERVER_ERROR', message: 'That could not be done right now.' });
    }
  };
}

/* The printed card's two steps on the application it came from, "Card
   printed" and "Card posted" (lib/submissions.js shows them to the
   applicant). Print and post (lib/routes/admin/cards.js) records them, in
   its own batch, through here: every write to a case lives in this file and
   submission-status.js, and none of them touches what the sender wrote. */
function cardStepOnApplication(db, batch, fieldValue, { reference, cardId, event, at, by }) {
  if (!reference || !['card-printed', 'card-posted'].includes(event)) return false;
  batch.set(db.collection('submissions').doc(reference), {
    history: fieldValue().arrayUnion({ status: 'approved', event, cardId, at, by }),
    updatedAt: at
  }, { merge: true });
  return true;
}

/* ---- the membership card's steps on the member's record ------------------

   Owner, 26 Oct 2026: a member is emailed a link for their photograph, sends
   it, and PFA approves it into a card. Every write to a case lives here and
   in submission-status.js, so these steps do too; the routes that drive
   them (lib/routes/admin/membership.js, lib/routes/membership/photo.js)
   call these inside their own transaction, after reading the record and
   checking the step is allowed (lib/membership-card.js). Each touches the
   status, the photo and card state, the history and the conversation, and
   never what the member wrote. */
const MEMBER_STEPS = new Set(['photo-requested', 'photo-received', 'card-approved', 'card-printed', 'card-dispatched']);

function memberRecord(db, reference) {
  return db.collection('submissions').doc(reference);
}

/* Every membership on the register, for the Membership cards queues. */
function memberRecords(db, limit) {
  return db.collection('submissions').where('kind', '==', 'PFA-MEM').limit(limit).get();
}

function memberStep(tx, ref, fieldValue, { step, at, by, photo, card, attachment, note, noteId }) {
  if (!MEMBER_STEPS.has(step)) return false;
  const update = { updatedAt: at };
  if (step === 'photo-requested' || step === 'photo-received') {
    update.status = step;
    if (photo) update.memberPhoto = photo;
  } else if (step === 'card-approved') {
    Object.assign(update, { status: step, memberCard: card, handledBy: by, handledAt: at, handledNote: '' });
  } else if (step === 'card-dispatched') {
    /* by courier, the only way a membership card reaches the member */
    Object.assign(update, { status: 'dispatched', memberCard: card });
  } else {
    update.memberCard = card;
  }
  update.history = fieldValue().arrayUnion(step === 'card-printed'
    ? { status: 'card-approved', event: 'card-printed', at, by }
    : step === 'card-dispatched'
      ? { status: 'dispatched', event: 'card-dispatched', at, by, courier: (card && card.courier) || '', trackingNumber: (card && card.trackingNumber) || '' }
      : { status: step, at, by });
  if (attachment && attachment.id) tx.create(ref.collection('attachments').doc(attachment.id), attachment.data);
  tx.set(ref, update, { merge: true });
  if (note) {
    const id = noteId || `${Date.parse(at) || Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    tx.set(ref.collection('messages').doc(id), { id, seq: ORDER.nextSeq(), type: 'note', text: String(note).slice(0, MAX_TEXT), by, at, status: update.status || 'card-approved' });
  }
  return true;
}

/* A colony caregiver asked for their photograph, and sending it (owner, 17
   Nov 2026: "option to ask for photo should be there. for each and for all
   at once"). The request is kept on the application; the photograph sent
   becomes its first attachment, the one the card is drawn from, and a
   photograph sent with the application before is kept beside it, never
   overwritten. The status is not touched. lib/caregiver-photo.js drives it. */
function caregiverPhotoStep(tx, ref, fieldValue, { step, at, by, status, photo, attachment, previous, count, note, noteId }) {
  if (step !== 'photo-requested' && step !== 'photo-received') return false;
  const update = { updatedAt: at, caregiverPhoto: photo };
  if (step === 'photo-received' && attachment) {
    if (previous && previous.id) tx.set(ref.collection('attachments').doc(previous.id), previous.data);
    tx.set(ref.collection('attachments').doc('1'), attachment);
    Object.assign(update, { attachments: Math.max(1, (Number(count) || 0) + (previous && previous.id ? 1 : 0)), photoPending: false, photoMissing: false });
  }
  update.history = fieldValue().arrayUnion({ status: status || 'new', event: step, at, by });
  tx.set(ref, update, { merge: true });
  if (note) {
    const id = noteId || `${Date.parse(at) || Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    tx.set(ref.collection('messages').doc(id), { id, seq: ORDER.nextSeq(), type: 'note', text: String(note).slice(0, MAX_TEXT), by, at, status: status || 'new' });
  }
  return true;
}

/* The name printed on a membership card, corrected from Check the cards
   (lib/digital-cards.js correct, 17 Nov 2026): the membership's copy of its
   card, so the printed card says what the card online says. Only that one
   field, never what the member wrote. Nothing when there is no card. */
async function memberCardName(db, reference, printName, { at }) {
  const ref = memberRecord(db, reference);
  const snap = await ref.get();
  if (!snap.exists || !((snap.data() || {}).memberCard || {}).cardId) return false;
  await ref.update({ 'memberCard.printName': String(printName || '').slice(0, 80), updatedAt: at });
  return true;
}

/* Where a card stands on its way to the person, set from the registers in
   the panel (lib/routes/admin/registers.js; owner, 2 Nov 2026): the courier,
   the tracking number, and processing, shipped, delivered or returned. Kept
   on the application or membership as `shipment`, beside what the person
   wrote and never over it; each change and each letter sent is a line in
   its history (internal: the track page does not show it) and a note. */
const SHIPMENT_EVENTS = new Set(['shipment', 'shipment-emailed']);
function shipmentStep(tx, ref, fieldValue, { event, at, by, status, shipment, note, noteId }) {
  if (!SHIPMENT_EVENTS.has(event) || !shipment) return false;
  tx.set(ref, {
    updatedAt: at,
    shipment,
    history: fieldValue().arrayUnion({ status: status || 'new', event, at, by, shipStatus: shipment.status || '', courier: shipment.courier || '', trackingNumber: shipment.trackingNumber || '' })
  }, { merge: true });
  if (note) {
    const id = noteId || `${Date.parse(at) || Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    tx.set(ref.collection('messages').doc(id), { id, seq: ORDER.nextSeq(), type: 'note', text: String(note).slice(0, MAX_TEXT), by, at, status: status || 'new' });
  }
  return true;
}

/* A membership's state member number (lib/member-numbers.js; owner, 3 Nov
   2026). Given once, from the state on the record, in the same transaction
   as the register's own writes, so the record, the register and the count
   agree or none of them changes. A record with no state, or a PIN code that
   is not in its state, is not numbered: the reason is kept on it
   (memberNumberHold) for a person to put right, and the next run numbers it
   once it is right. Resolves to { ok, number } or { ok: false, reason }. */
async function giveMemberNumber(db, reference, { nowMs = Date.now(), by = 'website', readOld } = {}) {
  const NUM = require('../../member-numbers');
  const ref = db.collection('submissions').doc(String(reference || ''));
  const snap = await ref.get();
  if (!snap.exists) return { ok: false, reason: 'No such membership.' };
  const d = snap.data() || {};
  if (d.kind !== 'PFA-MEM') return { ok: false, reason: 'Not a membership.' };
  /* four digits (3 Nov 2026): a short number given before is replaced, once */
  if (d.memberNo && d.memberNo.label && Number(d.memberNo.n) >= NUM.FLOOR) return { ok: true, number: d.memberNo, already: true };
  /* the state from the form, else the PIN, the address or the district
     (lib/member-numbers.js stateOf): never held for a blank state */
  const where = NUM.stateOf(d.fields);
  const place = where.state ? NUM.placeOf(where.state) : null;
  const reason = place ? '' : (where.problem || 'No state on the membership: put the state right, then it is numbered.');
  const at = new Date(nowMs).toISOString();
  if (reason) {
    if (!d.memberNumberHold || d.memberNumberHold.reason !== reason) {
      await db.runTransaction(async (tx) => { tx.set(ref, { memberNumberHold: { reason, at } }, { merge: true }); });
    }
    return { ok: false, reason };
  }
  const fieldValue = firebase.fieldValue;
  let r;
  try {
    r = await NUM.allocate(db, {
      state: place.state, holderKey: reference, holder: { by }, nowMs, readOld,
      prepare: async (tx) => (await tx.get(ref)).data() || {},
      attach: (tx, number, now) => {
        if (now && now.memberNo && now.memberNo.label && Number(now.memberNo.n) >= NUM.FLOOR && now.memberNo.label === number.label) return;
        const was = now && now.memberNo && now.memberNo.label && now.memberNo.label !== number.label ? now.memberNo.label : '';
        tx.set(ref, Object.assign({
          memberNo: Object.assign({}, number, where.from !== 'form' || where.note ? { stateFrom: where.from, note: where.note } : {}), memberNumberHold: null, updatedAt: at,
          history: fieldValue().arrayUnion(Object.assign({ status: now && now.status ? now.status : 'new', event: was ? 'member-renumbered' : 'member-number', at, by, number: number.label }, was ? { was } : {}))
        }, was ? { memberNoBefore: fieldValue().arrayUnion(was) } : {}, where.from !== 'form' ? { fields: { state: place.state } } : {}), { merge: true });
      }
    });
  } catch (error) {
    /* said on the record and in the panel, never lost in a log (owner,
       3 Nov 2026: "still dont see the membership number issue sorted") */
    const why = `Not given yet: ${String((error && error.message) || error).slice(0, 160)}`;
    console.error('member number not given', { reference, message: why });
    await db.runTransaction(async (tx) => { tx.set(ref, { memberNumberHold: { reason: why, at, failed: true } }, { merge: true }); }).catch(() => {});
    return { ok: false, reason: why, failed: true };
  }
  return { ok: true, number: r.number, already: r.already };
}

/* The state codes of 11 Nov 2026 on every number already given, once
   (lib/member-numbers.js relabel): the registers there, the records and
   their cards here. PB 1378 becomes PNB 1378 and keeps "PB 1378" as the
   number it was: on the number (was), among the numbers search finds it by
   (memberNoBefore, caregiverNoBefore) and in its history. */
function applyStateCodes(db, { nowMs = Date.now(), force = false } = {}) {
  const NUM = require('../../member-numbers');
  const fieldValue = firebase.fieldValue;
  return NUM.relabel(db, {
    nowMs, force,
    records: async ({ writes, at, out }) => {
      const recs = await db.collection('submissions').where('kind', 'in', ['PFA-MEM', 'PFA-CG']).get();
      for (const doc of recs.docs || []) {
        const d = doc.data() || {};
        const ref = db.collection('submissions').doc(doc.id);
        const field = d.kind === 'PFA-CG' ? 'caregiverNo' : 'memberNo';
        /* a short number is replaced by a four-digit one anyway, in the new code */
        const r = d[field] && Number(d[field].n) >= NUM.FLOOR ? NUM.relabelled(d[field]) : null;
        if (!r) continue;
        const old = d[field].label;
        const update = {
          [field]: r, updatedAt: at,
          history: fieldValue().arrayUnion({ status: d.status || 'new', event: 'number-relabelled', at, by: 'state codes', number: r.label, was: old })
        };
        if (field === 'memberNo') {
          update.memberNoBefore = fieldValue().arrayUnion(old);
          /* the card's number is the member number */
          if (d.memberCard && d.memberCard.cardId === old) update.memberCard = { cardId: r.label };
          out.members.push({ reference: doc.id, number: r.label, was: old });
        } else {
          update.caregiverNoBefore = fieldValue().arrayUnion(old);
          if (d.cardId) {
            const card = await db.collection('caretakerCards').doc(String(d.cardId)).get();
            if (card.exists && (card.data() || {}).caregiverNo === old) {
              writes.push([db.collection('caretakerCards').doc(String(d.cardId)), { caregiverNo: r.label }]);
              writes.push([db.collection('caretakerPublic').doc(String(d.cardId)), { caregiverNo: r.label }]);
            }
          }
          out.caregivers.push({ reference: doc.id, number: r.label, was: old });
        }
        writes.push([ref, update]);
      }
    }
  });
}

/* Every paid membership without a member number, oldest first, a few at a
   time: the members who joined before numbers were given (owner, 3 Nov
   2026: "Give them state numbers"), and any whose state has been put right
   since. The email worker calls it on each run. */
async function numberWaitingMembers(db, { limit = 25, nowMs = Date.now(), readOld, by = 'catch-up' } = {}) {
  /* the state codes of 11 Nov 2026 on every number already given (once) */
  await applyStateCodes(db, { nowMs }).catch((error) => console.warn('state codes not applied yet', error && error.message));
  const snap = await db.collection('submissions').where('kind', '==', 'PFA-MEM').get();
  const TEST = require('../../test-data');
  const NUM = require('../../member-numbers');
  const waiting = (snap.docs || []).map((x) => ({ id: x.id, d: x.data() || {} }))
    .filter(({ d }) => !(d.memberNo && d.memberNo.label && Number(d.memberNo.n) >= NUM.FLOOR) && !TEST.isTest(d) && !['rejected', 'removed', 'spam', 'withdrawn'].includes(String(d.status || '')))
    .sort((a, b) => (Number(a.d.receivedAtMs) || 0) - (Number(b.d.receivedAtMs) || 0) || a.id.localeCompare(b.id));
  /* the ones with a state first: a record held for its state never takes
     the turn of one that can be numbered now (before 3 Nov 2026 the first
     twenty-five held records could keep every later member waiting) */
  const ready = waiting.filter(({ d }) => NUM.stateOf(d.fields).state);
  const unready = waiting.filter(({ d }) => !NUM.stateOf(d.fields).state);
  const out = { numbered: [], held: [], failed: [], waiting: waiting.length };
  for (const { id } of ready.slice(0, limit).concat(unready.slice(0, limit))) {
    const r = await giveMemberNumber(db, id, { nowMs, by, readOld });
    if (r.ok) out.numbered.push({ reference: id, number: r.number.label });
    else if (r.failed) out.failed.push({ reference: id, reason: r.reason });
    else out.held.push({ reference: id, reason: r.reason });
  }
  return out;
}

/* A colony caregiver's state number (owner, 3 Nov 2026: "always have
   membership , caregiver numbers in 4 digits"): the members' rules in a
   register of their own (lib/member-numbers.js, book 'caregivers'), from the
   state on the application, four digits, never starting low. Given to every
   caregiver as soon as their paid application is filed (owner, 4 Nov 2026:
   "system has to gen caregiver a cg number for each person. ensure it works
   fool proof"), not only once the card is issued: at filing
   (lib/routes/payment/response.js), again when the card is issued, on every
   email-worker run and whenever the register is opened, so one missed step
   is made good by the next. An application turned down, removed or marked
   spam is not numbered. The card's own random number stays what checks a card
   is real; this is the number PFA and the caregiver go by. A missing state
   or a PIN not in it is held with the reason, as for members. */
const CG_LEFT_OUT = new Set(['rejected', 'removed', 'spam', 'withdrawn']);
async function giveCaregiverNumber(db, reference, { nowMs = Date.now(), by = 'website' } = {}) {
  const NUM = require('../../member-numbers');
  const ref = db.collection('submissions').doc(String(reference || ''));
  const snap = await ref.get();
  if (!snap.exists) return { ok: false, reason: 'No such application.' };
  const d = snap.data() || {};
  if (d.kind !== 'PFA-CG') return { ok: false, reason: 'Not a caregiver application.' };
  if (CG_LEFT_OUT.has(String(d.status || ''))) return { ok: false, reason: 'Not numbered: the application was turned down or removed.', notYet: true };
  if (d.caregiverNo && Number(d.caregiverNo.n) >= NUM.FLOOR) {
    /* numbered before the card was issued: the card carries it too */
    if (d.cardId) {
      const label = String(d.caregiverNo.label || '');
      const card = await db.collection('caretakerCards').doc(String(d.cardId)).get();
      if (label && (!card.exists || (card.data() || {}).caregiverNo !== label)) {
        await db.runTransaction(async (tx) => {
          tx.set(db.collection('caretakerCards').doc(String(d.cardId)), { caregiverNo: label }, { merge: true });
          tx.set(db.collection('caretakerPublic').doc(String(d.cardId)), { caregiverNo: label }, { merge: true });
        });
      }
    }
    return { ok: true, number: d.caregiverNo, already: true };
  }
  /* the state from the form, else the PIN, the address or the district
     (lib/member-numbers.js stateOf, 5 Nov 2026: "you can never miss it");
     the state is optional on the caregiver form, the PIN is not */
  const where = NUM.stateOf(d.fields);
  const place = where.state ? NUM.placeOf(where.state) : null;
  const reason = place ? '' : (where.problem || 'No state on the application: put the state right, then it is numbered.');
  const at = new Date(nowMs).toISOString();
  if (reason) {
    if (!d.caregiverNumberHold || d.caregiverNumberHold.reason !== reason) {
      await db.runTransaction(async (tx) => { tx.set(ref, { caregiverNumberHold: { reason, at } }, { merge: true }); });
    }
    return { ok: false, reason };
  }
  const fieldValue = firebase.fieldValue;
  try {
    const r = await NUM.allocate(db, {
      book: 'caregivers', state: place.state, holderKey: reference, holder: { by }, nowMs,
      prepare: async (tx) => (await tx.get(ref)).data() || {},
      attach: (tx, number, now) => {
        if (now && now.caregiverNo && now.caregiverNo.label === number.label) return;
        /* on the card's own record and its public face, so a card check shows it */
        const found = where.from !== 'form';
        if (now && now.cardId) {
          /* a state found from the PIN also prints on the card, which had none */
          const onCard = Object.assign({ caregiverNo: number.label }, found ? { state: place.state } : {});
          tx.set(db.collection('caretakerCards').doc(String(now.cardId)), onCard, { merge: true });
          tx.set(db.collection('caretakerPublic').doc(String(now.cardId)), onCard, { merge: true });
        }
        tx.set(ref, Object.assign({
          caregiverNo: Object.assign({}, number, found || where.note ? { stateFrom: where.from, note: where.note } : {}), caregiverNumberHold: null, updatedAt: at,
          history: fieldValue().arrayUnion({ status: now && now.status ? now.status : 'approved', event: 'caregiver-number', at, by, number: number.label })
        }, found ? { fields: { state: place.state } } : {}), { merge: true });
      }
    });
    return { ok: true, number: r.number, already: r.already };
  } catch (error) {
    const why = `Not given yet: ${String((error && error.message) || error).slice(0, 160)}`;
    console.error('caregiver number not given', { reference, message: why });
    await db.runTransaction(async (tx) => { tx.set(ref, { caregiverNumberHold: { reason: why, at, failed: true } }, { merge: true }); }).catch(() => {});
    return { ok: false, reason: why, failed: true };
  }
}

/* Every caregiver application not yet numbered, oldest first. */
async function numberWaitingCaregivers(db, { limit = 25, nowMs = Date.now(), by = 'catch-up' } = {}) {
  const NUM = require('../../member-numbers');
  await applyStateCodes(db, { nowMs }).catch((error) => console.warn('state codes not applied yet', error && error.message));
  const TEST = require('../../test-data');
  const snap = await db.collection('submissions').where('kind', '==', 'PFA-CG').get();
  const waiting = (snap.docs || []).map((x) => ({ id: x.id, d: x.data() || {} }))
    .filter(({ d }) => !(d.caregiverNo && Number(d.caregiverNo.n) >= NUM.FLOOR) && !TEST.isTest(d) && !CG_LEFT_OUT.has(String(d.status || '')))
    .sort((a, b) => (Number(a.d.receivedAtMs) || 0) - (Number(b.d.receivedAtMs) || 0) || a.id.localeCompare(b.id));
  const ready = waiting.filter(({ d }) => NUM.stateOf(d.fields).state);
  const unready = waiting.filter(({ d }) => !NUM.stateOf(d.fields).state);
  const out = { numbered: [], held: [], failed: [], waiting: waiting.length };
  for (const { id } of ready.slice(0, limit).concat(unready.slice(0, limit))) {
    const r = await giveCaregiverNumber(db, id, { nowMs, by });
    if (r.ok) out.numbered.push({ reference: id, number: r.number.label });
    else if (r.failed) out.failed.push({ reference: id, reason: r.reason });
    else out.held.push({ reference: id, reason: r.reason });
  }
  return out;
}

/* A colony caregiver application's card number, chosen before the card is
   issued, so the reviewer sees on the preview the very number the card will
   carry (owner, 29 Oct 2026: "show the number. and let it not be like 001..
   it has to be randomised so that people cant fake"). The number is drawn
   at random (lib/caregiver.js createCardId: eight characters from 32, about
   a trillion possible, never in order) and kept on the application as
   reservedCardId; issuing uses it (lib/caregiver-store.js issueCard) unless
   a card already carries it. Resolves to the number, or '' for an
   application that is gone or already has its card. */
async function reserveCardNumber(db, reference, makeId) {
  const ref = db.collection('submissions').doc(String(reference || ''));
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return '';
    const d = snap.data() || {};
    if (d.kind !== 'PFA-CG' || d.cardId) return '';
    if (/^PFA-CCT-[A-Z0-9]{8}$/.test(String(d.reservedCardId || ''))) return d.reservedCardId;
    let id = '';
    for (let i = 0; i < 5 && !id; i += 1) {
      const candidate = makeId();
      const taken = await tx.get(db.collection('caretakerCards').doc(candidate));
      if (!taken.exists) id = candidate;
    }
    if (!id) return '';
    tx.set(ref, { reservedCardId: id }, { merge: true });
    return id;
  });
}

/* A shop order's case (lib/routes/shop/response.js files one per paid order,
   under the order number): its thread, for the shipping email to continue
   the conversation, and a line on it when the order ships or the customer is
   emailed (owner, 28 Oct 2026, lib/routes/admin/shop-orders.js). The case's
   stage is left alone: shipping is not the end of an order. Resolves to the
   case's thread id, or '' when the order has no case. */
async function shopCase(db, reference) {
  const snap = await db.collection('submissions').doc(String(reference || '')).get();
  if (!snap.exists) return { exists: false, threadId: '' };
  const d = snap.data() || {};
  return { exists: d.kind === 'PFA-SHP', threadId: d.kind === 'PFA-SHP' ? String(d.threadId || '') : '' };
}

async function shopNote(db, fieldValue, reference, { at, by, event, text, detail }) {
  const ref = db.collection('submissions').doc(String(reference || ''));
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || (snap.data() || {}).kind !== 'PFA-SHP') return false;
    const d = snap.data() || {};
    const status = FLOW.currentOf(d);
    tx.set(ref, { updatedAt: at, history: fieldValue().arrayUnion(Object.assign({ status, event, at, by }, detail || {})) }, { merge: true });
    const id = `${Date.parse(at) || Date.now()}-${event}-${crypto.randomBytes(3).toString('hex')}`;
    tx.set(ref.collection('messages').doc(id), { id, seq: ORDER.nextSeq(), type: 'note', text: String(text || '').slice(0, MAX_TEXT), by, at, status });
    return true;
  });
}

module.exports = createHandler({
  getDb: firebase.getDb,
  fieldValue: firebase.fieldValue,
  deliver: mail.deliver,
  isConfigured: mail.isConfigured,
  smtpConfigured: mail.smtpConfigured,
  now: () => Date.now()
});
/* for the tests of restoring a case removed before 5 Dec 2026; no route uses it */
module.exports.withRemove = createHandler({
  getDb: firebase.getDb,
  fieldValue: firebase.fieldValue,
  deliver: mail.deliver,
  isConfigured: mail.isConfigured,
  smtpConfigured: mail.smtpConfigured,
  now: () => Date.now(),
  allowRemove: true
});
module.exports.cardStepOnApplication = cardStepOnApplication;
module.exports.memberRecord = memberRecord;
module.exports.memberRecords = memberRecords;
module.exports.memberStep = memberStep;
module.exports.memberCardName = memberCardName;
module.exports.caregiverPhotoStep = caregiverPhotoStep;
module.exports.shipmentStep = shipmentStep;
module.exports.giveMemberNumber = giveMemberNumber;
module.exports.numberWaitingMembers = numberWaitingMembers;
module.exports.giveCaregiverNumber = giveCaregiverNumber;
module.exports.numberWaitingCaregivers = numberWaitingCaregivers;
module.exports.applyStateCodes = applyStateCodes;
module.exports.shopCase = shopCase;
module.exports.reserveCardNumber = reserveCardNumber;
module.exports.shopNote = shopNote;
module.exports._private = { createHandler, caseView, STATUS_LABELS: FLOW.GENERIC_LABELS };
