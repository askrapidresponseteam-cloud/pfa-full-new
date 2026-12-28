'use strict';

/* Replies, read from PFA's mailbox and filed on the submission they answer.

   The copy of every submission goes to PFA's inbox with Reply-To naming the
   sender and, after it, the site's own mailbox (lib/caregiver-mail.js,
   captureAddress). A Reply from the inbox therefore goes to the sender, as
   it always did, and a copy arrives here. This module reads that mailbox
   over IMAP (GoDaddy's Titan mail offers it on every mailbox; nothing to
   buy or switch on), or takes the same message from a webhook, and files
   each one on the record it belongs to.

   Which record. Every email the site sends carries a Message-ID that names
   the submission and its thread (lib/mail-thread.js). A reply keeps that id
   in In-Reply-To and References, so the reference is read from the header
   and the threadId checked against the record: no guessing from names,
   addresses or subject lines. Mail that arrives with no threading headers
   at all is matched only by a reference quoted in its subject AND a sender
   already on the conversation, and the record says it was matched that way.

   What is filed. One message document under submissions/{reference}/messages,
   keyed by the email's own Message-ID, so the same email read twice is one
   message; its attachments beside the submission's photographs; and the
   record moved along: replyCount, lastReplyAt, a line in history. The
   message and the record's move are one transaction (8 Oct 2026), so a
   message is never on file without its move, and a retried reading cannot
   find the message filed but the record never moved.

   How the case moves (8 Oct 2026, lib/case-flow.js):
   - PFA's inbox answering a case that is still new takes it up, with a
     status line of its own; a case closed or marked spam meanwhile is left
     as it is (the state is re-read in the transaction).
   - The person writing back to a case that was handled reopens it to new,
     with a 'reopen' line, reason 'sender-replied'. Not a case marked spam.
   - An automatic reply (out of office, an autoresponder, a list) is filed so
     it can be seen, and moves nothing: it never takes a case up, never
     reopens it and is never relayed.
   - A bounce (a delivery report from a mail server) that names one of our
     Message-IDs is linked to its case: a note "The email to X was not
     delivered: why", a 'bounce' line in history and record.mailProblems.

   Which way. A message from PFA's inbox is Madam's reply: the person already
   has it, so it is filed and nothing else. A message from the person
   (answering their confirmation, or Reply-all to Madam) is filed and
   relayed to PFA's inbox under the same conversation, Reply-To the person,
   so the inbox sees both sides and can answer with one click again.

   When. An incoming email's `at` is the moment it was recorded here, so the
   conversation reads in the order things reached PFA; the email's own Date
   header (whatever the sender's clock said) is kept as `sentAt`. */

const crypto = require('crypto');
const S = require('./submissions');
const MT = require('./mail-thread');
const ORDER = require('./message-order');
const FORWARD = require('./submission-forward');
const CONFIRM = require('./confirmations');
const PROVIDER = require('./mail-provider');
const IMAP = require('./imap-open');
const FILES = require('./file-store');
const FLOW = require('./case-flow');
const CLOSE = require('./close-by-email');

const MAX_TEXT = 20000;
/* the email as its sender's mail program drew it, for the panel to show as
   Gmail does (owner, 23 Nov 2026: "can the emails look/render like how they
   render within mailbox/gmail"); larger than this, the text stands in */
const MAX_HTML = 150000;
/* What fits in a Firestore document beside its fields. A larger file is kept
   only in Storage (lib/file-store.js), which has no such limit. */
const MAX_INLINE_BYTES = 950 * 1024;
/* A sane cap for a reply's files (8 Oct 2026): phone photos are 2 to 6 MB. */
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 25 * 1024 * 1024;
const MAX_ATTACHMENTS = 6;
const STATE_DOC = 'inboundMail';
/* A message that fails this many readings in a row is set aside, so one bad
   email cannot hold the mailbox's position back for ever. */
const PARK_AFTER = 5;
/* How long one reading may hold the mailbox before another may start. */
const RUN_LEASE_MS = 4 * 60 * 1000;
const KEEP_PARKED = 50;
const PROBLEM_DAYS = 14;
const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]{2,}$/;
const DAEMON = /^(mailer-daemon|postmaster|mail-daemon)@/i;
const REPORT_PART = /^(message\/(rfc822|delivery-status|global|global-headers|global-delivery-status)|text\/rfc822-headers)/i;

/* ---- what a message looks like once read ----------------------------- */

function address(value) {
  if (!value) return { address: '', name: '' };
  if (typeof value === 'string') {
    const m = /^(.*?)<([^>]+)>\s*$/.exec(value.trim());
    const a = (m ? m[2] : value).trim().toLowerCase();
    return { address: EMAIL.test(a) ? a : '', name: m ? m[1].trim().replace(/^"|"$/g, '') : '' };
  }
  if (Array.isArray(value)) return address(value[0]);
  if (value.value && Array.isArray(value.value)) return address(value.value[0]);
  const a = String(value.address || '').trim().toLowerCase();
  return { address: EMAIL.test(a) ? a : '', name: String(value.name || '').trim() };
}

function addresses(value) {
  if (!value) return [];
  if (typeof value === 'string') return value.split(',').map((v) => address(v).address).filter(Boolean);
  if (Array.isArray(value)) return value.map((v) => address(v).address).filter(Boolean);
  if (value.value && Array.isArray(value.value)) return value.value.map((v) => address(v).address).filter(Boolean);
  return [address(value).address].filter(Boolean);
}

/* The reply itself, without the quoted copy of what it answers. Gmail,
   Outlook and Apple Mail each mark the quote their own way; the first
   marker found ends the new text. The full text is kept as well. */
const QUOTE_MARKERS = [
  /* Gmail wraps a long "On ..., Name <address> wrote:" over two lines */
  /^On [^\n]{0,200}(?:\n[^\n]{0,200})?wrote:\s*$/m,
  /^-{2,}\s*Original Message\s*-{2,}\s*$/mi,
  /^From:\s.+$/m,
  /^_{10,}\s*$/m,
  /^>\s?/m
];

function newText(text) {
  const t = String(text || '').replace(/\r\n/g, '\n');
  let cut = t.length;
  for (const marker of QUOTE_MARKERS) {
    const m = marker.exec(t);
    if (m && m.index < cut && m.index > 0) cut = m.index;
  }
  return t.slice(0, cut).trim();
}

/* A header by name, whichever shape the headers came in: mailparser's Map
   (lower-case keys), a webhook's plain object, or a list of { name, value }. */
function headerReader(m) {
  const h = m && m.headers;
  if (!h) return () => undefined;
  if (typeof h.get === 'function') return (name) => h.get(name);
  if (Array.isArray(h)) {
    return (name) => {
      const hit = h.find((x) => x && String(x.key || x.name || x.Name || '').toLowerCase() === name);
      return hit ? (hit.value !== undefined ? hit.value : hit.Value) : undefined;
    };
  }
  if (typeof h === 'object') {
    const lower = {};
    Object.keys(h).forEach((k) => { lower[k.toLowerCase()] = h[k]; });
    return (name) => lower[name];
  }
  return () => undefined;
}

function headerText(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(headerText).join(', ');
  if (typeof value === 'object' && value.value !== undefined) {
    const params = value.params && typeof value.params === 'object'
      ? Object.keys(value.params).map((k) => `; ${k}=${value.params[k]}`).join('') : '';
    return `${value.value}${params}`;
  }
  if (typeof value === 'object' && value.text !== undefined) return String(value.text);
  return String(value);
}

/* Why a message is an automatic reply, or '' for one a person wrote
   (RFC 3834 Auto-Submitted, the common X- headers, and Precedence). */
function autoReplyOf(get) {
  const submitted = headerText(get('auto-submitted')).split(';')[0].trim().toLowerCase();
  if (submitted && submitted !== 'no') return `Auto-Submitted: ${submitted}`;
  for (const [name, label] of [['x-autoreply', 'X-Autoreply'], ['x-autorespond', 'X-Autorespond']]) {
    const v = headerText(get(name)).trim().toLowerCase();
    if (v && !/^(no|false|0)$/.test(v)) return label;
  }
  const precedence = headerText(get('precedence')).trim().toLowerCase();
  if (/^(auto_reply|bulk|junk|list)$/.test(precedence)) return `Precedence: ${precedence}`;
  return '';
}

/* One shape, whichever way the message arrived: mailparser's parsed mail
   (from IMAP) or a webhook's JSON. */
function normalise(raw) {
  const m = raw || {};
  const get = headerReader(m);
  const messageId = String(m.messageId || headerText(get('message-id')) || '').trim();
  const inReplyTo = MT.idsIn(m.inReplyTo || headerText(get('in-reply-to')) || '');
  const references = MT.idsIn(m.references || headerText(get('references')) || '');
  const from = address(m.from);
  const date = m.date ? new Date(m.date) : new Date();
  const text = String(m.text || (typeof m.html === 'string' ? m.html.replace(/<[^>]+>/g, ' ') : '') || '').replace(/\u0000/g, '').slice(0, MAX_TEXT);
  const all = (Array.isArray(m.attachments) ? m.attachments : []).map((a) => {
    const bytes = Buffer.isBuffer(a.content) ? a.content : (typeof a.content === 'string' ? Buffer.from(a.content, 'base64') : Buffer.alloc(0));
    return { filename: String(a.filename || 'attachment').slice(0, 120), contentType: String(a.contentType || 'application/octet-stream').slice(0, 80), bytes };
  }).filter((a) => a.bytes.length > 0);
  const html = typeof m.html === 'string' && m.html.length <= MAX_HTML ? m.html.replace(/\u0000/g, '') : '';
  const contentType = headerText(get('content-type')).toLowerCase();
  const report = /multipart\/report/.test(contentType) && /report-type="?delivery-status/.test(contentType);
  return {
    messageId,
    inReplyTo,
    references,
    from: from.address,
    fromName: from.name,
    to: addresses(m.to),
    cc: addresses(m.cc),
    subject: String(m.subject || '').slice(0, 500),
    date: isNaN(date.getTime()) ? new Date() : date,
    text,
    html,
    newText: newText(text),
    attachments: all.filter((a) => !REPORT_PART.test(a.contentType)),
    /* the parts of a delivery report: the original message's headers and
       the per-recipient status, read only to link a bounce */
    reportParts: all.filter((a) => REPORT_PART.test(a.contentType)).map((a) => a.bytes.slice(0, 64 * 1024).toString('utf8')),
    autoReply: autoReplyOf(get),
    /* a mailing list or newsletter: never a query to answer */
    bulk: Boolean(get('list-unsubscribe') || get('list-id')),
    bounce: DAEMON.test(from.address) || report
  };
}

/* ---- which record --------------------------------------------------- */

function sameAddress(a, b) {
  return Boolean(a) && Boolean(b) && String(a).toLowerCase() === String(b).toLowerCase();
}

/* The record a message belongs to, or null. */
async function matchThread(db, msg, inboxes) {
  const found = await threadOf(db, msg, inboxes);
  if (!found || found.data.status !== 'joined') return found;
  /* the report is part of another case of the same person's: what is
     written about it belongs there (lib/same-case.js). The address it was
     sent from stays the one an answer goes to. */
  const main = await require('./same-case').caseOf(db, found.reference, found.data);
  if (main.reference === found.reference) return found;
  const email = S.contactOf(found.data.fields).email;
  const data = email ? Object.assign({}, main.data, { fields: Object.assign({}, main.data.fields, { email }) }) : main.data;
  return Object.assign({}, found, { reference: main.reference, data, threadId: main.data.threadId });
}

async function threadOf(db, msg, inboxes) {
  const own = MT.ours({ inReplyTo: msg.inReplyTo, references: msg.references });
  if (own) {
    const snap = await db.collection('submissions').doc(own.reference).get();
    if (snap.exists) {
      const data = snap.data() || {};
      if (data.threadId === own.threadId) return { reference: own.reference, data, how: 'headers', answers: own.part, threadId: own.threadId };
      /* a right reference under a wrong thread id is not a match: an id
         someone made up, or a record re-filed under the same number */
      console.warn('inbound mail names a thread the record does not carry', { reference: own.reference });
    }
    return null;
  }
  /* No threading headers at all. A reference in the subject, from an
     address already on the conversation, is accepted and marked as such. */
  if (msg.inReplyTo.length || msg.references.length) return null;
  const reference = MT.referenceIn(msg.subject);
  if (!reference) return null;
  const snap = await db.collection('submissions').doc(reference).get();
  if (!snap.exists) return null;
  const data = snap.data() || {};
  const contact = S.contactOf(data.fields);
  const known = sameAddress(contact.email, msg.from) || (inboxes || []).some((i) => sameAddress(i, msg.from));
  return known ? { reference, data, how: 'subject', answers: '' } : null;
}

/* Who wrote: PFA's inbox (Madam), the person who sent the submission, or
   somebody else altogether. */
function partyOf(msg, data, inboxes) {
  if ((inboxes || []).some((i) => sameAddress(i, msg.from))) return 'staff';
  const contact = S.contactOf(data.fields);
  if (sameAddress(contact.email, msg.from)) return 'sender';
  return 'other';
}

function messageDocId(msg) {
  const key = msg.messageId || `${msg.from}|${msg.date.toISOString()}|${msg.subject}`;
  return `in-${crypto.createHash('sha256').update(key, 'utf8').digest('hex').slice(0, 24)}`;
}

function alreadyExists(error) {
  return Boolean(error && (error.code === 6 || /already exists/i.test(String(error.message))));
}

/* ---- attachments ------------------------------------------------------ */

/* Keeps a reply's files beside the submission's photographs. Each one is
   either kept (`stored: true`, with the id the panel and the relay read it
   by) or listed with why it was not. A file too large for a Firestore
   document goes to Storage (lib/file-store.js); until 8 Oct 2026 anything
   over 950 KB was dropped while the relay said it was in the admin panel.
   Throws when Storage is there but refused a file just now, so the whole
   message is tried again on the next reading rather than filed without it. */
async function keepAttachments(ref, reference, id, list, recordedAt) {
  const kept = [];
  let total = 0;
  for (const [i, a] of list.entries()) {
    const n = i + 1;
    const base = { n, filename: a.filename, contentType: a.contentType, size: a.bytes.length };
    if (i >= MAX_ATTACHMENTS) { kept.push(Object.assign(base, { stored: false, why: `more than ${MAX_ATTACHMENTS} files in one email` })); continue; }
    if (a.bytes.length > MAX_ATTACHMENT_BYTES) { kept.push(Object.assign(base, { stored: false, why: 'larger than 10 MB' })); continue; }
    if (total + a.bytes.length > MAX_TOTAL_BYTES) { kept.push(Object.assign(base, { stored: false, why: 'over 25 MB for one email' })); continue; }
    const attachmentId = `${id}-${n}`;
    const docRef = ref.collection('attachments').doc(attachmentId);
    const existing = await docRef.get();
    if (!existing.exists) {
      const large = a.bytes.length > MAX_INLINE_BYTES;
      if (large && !(typeof FILES.bucket === 'function' && await FILES.bucket())) {
        kept.push(Object.assign(base, { stored: false, why: 'too large to keep until file storage is switched on' }));
        continue;
      }
      const stored = await FILES.put(`submissions/${reference}/${attachmentId}`, a.bytes, a.contentType);
      if (large && !(stored && stored.storage)) throw new Error(`Attachment ${n} (${a.filename}) could not be stored just now`);
      try {
        await docRef.create(Object.assign({
          contentType: a.contentType, size: a.bytes.length, label: a.filename, messageId: id, createdAt: recordedAt
        }, stored));
      } catch (error) {
        if (!alreadyExists(error)) throw error;
      }
    }
    total += a.bytes.length;
    kept.push(Object.assign(base, { id: attachmentId, stored: true }));
  }
  return kept;
}

/* ---- bounces ------------------------------------------------------------ */

/* What a delivery report says: which of our emails came back, to whom, and
   why. The bounced email is named by the Message-ID line of the original
   headers the report carries (or quotes); a References line there is not
   the bounced email, so it is not read. */
function bounceOf(msg) {
  const texts = (msg.reportParts || []).concat([msg.text || '']);
  const ids = [];
  for (const t of texts) {
    const re = /^[ \t]*message-id:[ \t]*(<[^<>\s]+@[^<>\s]+>)/gim;
    let hit;
    while ((hit = re.exec(t))) if (!ids.includes(hit[1])) ids.push(hit[1]);
  }
  (msg.inReplyTo || []).concat(msg.references || []).forEach((x) => { if (!ids.includes(x)) ids.push(x); });
  /* Each line cut to 1,000 characters before the patterns run: a delivery
     report's fields are short, and a crafted line tens of thousands of
     characters long made the recipient pattern take seconds (QA, 3 Nov 2026). */
  const all = texts.join('\n').split('\n').map((line) => line.slice(0, 1000)).join('\n');
  const diagnostic = /^[ \t]*diagnostic-code:[ \t]*(?:[a-z0-9-]+;[ \t]*)?(.+)$/im.exec(all);
  const smtp = /\b([45]\d\d[ -](?:[245]\.\d{1,3}\.\d{1,3} )?.{2,160})$/m.exec(all);
  const status = /^[ \t]*status:[ \t]*([45]\.\d{1,3}\.\d{1,3})/im.exec(all);
  const recipient = /^[ \t]*(?:final|original)-recipient:[ \t]*(?:[a-z0-9-]+;[ \t]*)?<?([^\s<>;]+@[^\s<>;]+?)>?\s*$/im.exec(all)
    || /<([^\s<>]+@[^\s<>]+)>:/.exec(all);
  const reason = String((diagnostic && diagnostic[1]) || (smtp && smtp[1]) || (status && `status ${status[1]}`) || 'the receiving mail server returned it')
    .replace(/\s+/g, ' ').trim().slice(0, 200);
  return { ours: ids.map(MT.parse).filter(Boolean), reason, to: recipient ? recipient[1].toLowerCase() : '' };
}

/* Who one of our emails went to, by the part of its Message-ID, for a
   report that does not say. */
function recipientOf(part, data, inboxes) {
  if (part === 'forward') return (inboxes || FORWARD.inboxes(data)).join(', ');
  if (/^relay\./.test(part)) return (inboxes || FORWARD.relayInboxes(data)).join(', ');
  return S.contactOf((data || {}).fields).email || '';
}

async function fileBounce(db, msg, o, inboxes, nowMs) {
  const b = bounceOf(msg);
  let target = null;
  for (const own of b.ours) {
    const snap = await db.collection('submissions').doc(own.reference).get();
    if (snap.exists && (snap.data() || {}).threadId === own.threadId) { target = own; break; }
  }
  if (!target) return { filed: false, reason: 'BOUNCE_UNMATCHED', bounce: true, messageId: msg.messageId };

  const reference = target.reference;
  const ref = db.collection('submissions').doc(reference);
  const id = messageDocId(msg);
  const msgRef = ref.collection('messages').doc(id);
  const recordedAt = new Date(nowMs).toISOString();
  const fv = o.fieldValue || require('./firebase').fieldValue;
  const out = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const mine = await tx.get(msgRef);
    if (mine.exists) return { duplicate: true };
    const d = snap.data() || {};
    if (d.threadId !== target.threadId) return { gone: true };
    const to = b.to || recipientOf(target.part, d, o.inboxes) || 'the recipient';
    const problem = { at: recordedAt, to, reason: b.reason, messageId: target.id, part: target.part, report: msg.messageId || '' };
    tx.create(msgRef, {
      id, seq: ORDER.nextSeq(), type: 'note', event: 'bounce', party: 'site', from: msg.from,
      text: `The email to ${to} was not delivered: ${b.reason}`, by: 'Mail system',
      at: recordedAt, recordedAt, sentAt: msg.date.toISOString(), messageId: msg.messageId, bounced: target.id, to
    });
    tx.update(ref, {
      mailProblems: fv().arrayUnion(problem),
      history: fv().arrayUnion({ status: FLOW.currentOf(d), event: 'bounce', to, messageId: target.id, at: recordedAt, by: msg.from }),
      updatedAt: recordedAt
    });
    return { problem };
  });
  if (out.duplicate) return { filed: false, reason: 'DUPLICATE', bounce: true, reference, messageId: msg.messageId };
  if (out.gone) return { filed: false, reason: 'NO_THREAD', bounce: true, messageId: msg.messageId };
  /* The outbound queue row, when lib/caregiver-store.js can mark one. */
  const queue = o.queue || null;
  if (queue && typeof queue.markBounced === 'function') {
    try { await queue.markBounced(Object.assign({ reference }, out.problem)); } catch (error) {
      console.warn('bounce not marked on the outbound queue', { reference, message: error && error.message });
    }
  }
  return { filed: true, bounce: true, reference, to: out.problem.to, reason: out.problem.reason, part: target.part, messageId: msg.messageId };
}

/* ---- filing ---------------------------------------------------------- */

/* The files of one relayed message, in as many emails as they need: each
   under what one email carries (lib/caregiver-mail.js ATTACH_MAX_BYTES,
   15 MB, with room to spare), in the order they came. Always at least one
   part, so a message with no files is still relayed. */
const PART_BYTES = 14 * 1024 * 1024;
function partsOf(files) {
  const out = [[]];
  let size = 0;
  for (const f of files || []) {
    const n = Number(f.size) || 0;
    if (out[out.length - 1].length && size + n > PART_BYTES) { out.push([]); size = 0; }
    out[out.length - 1].push(f);
    size += n;
  }
  return out;
}

/* The person's message, relayed to PFA's inbox in the same conversation. */
async function relay(ref, { reference, data, msg, id, kept, n, recordedAt }, o, inboxes) {
  const contact = S.contactOf(data.fields);
  const site = String(o.siteUrl || process.env.PUBLIC_SITE_URL || '').replace(/\/+$/, '');
  const stored = kept.filter((f) => f.stored);
  const payload = {
    reference, threadId: data.threadId || '', kindLabel: data.kindLabel || S.KIND_LABELS[data.kind] || 'Submission',
    name: contact.name || msg.fromName, email: msg.from, text: msg.newText || msg.text, subject: msg.subject,
    receivedAt: recordedAt, n, inboundId: id, siteUrl: site, adminUrl: site ? `${site}/admin.html` : '',
    references: msg.references,
    /* only what was actually kept: the count the relay states, and the ids
       of the files that go with it (lib/caregiver-mail.js reads them) */
    attachments: stored.length, attachmentIds: stored.map((f) => f.id), notKept: kept.length - stored.length
  };
  /* Everything the form captured, under their message (owner, 26 Nov 2026:
     "how is it that the form doesnt capture details.. i told u capturing
     details are a must"): a reply read on its own, on a phone, out of its
     thread, still says who this is, how to reach them and what they applied
     for. The same rows the first copy carried, never anything about money. */
  try {
    const app = FORWARD.payloadFor(Object.assign({}, data, { reference }), site, { noMoney: true });
    payload.application = {
      name: app.name, email: app.email, mobile: app.mobile, place: app.place || null,
      /* what they first wrote (on a cruelty report, what is happening):
         since 5 Dec 2026 the forward shows it on its own, out of the rows,
         and this copy lost it (owner, 6 Dec 2026: "why the fuck is the
         report not having details of what the issue is") */
      message: app.message && app.message.value ? { label: app.message.label || 'Their message', value: String(app.message.value).slice(0, FORWARD.FULL_TEXT) } : null,
      rows: (app.rows || []).filter((r) => r && r.value), appliedAt: data.createdAt || '',
      /* "Keep my details confidential", said again beside the name and number */
      confidential: Boolean(app.confidential)
    };
  } catch (error) { console.warn('follow-up without the application', { reference, message: error && error.message }); }
  /* Never a file left behind (owner, 22 Dec 2026: "never miss an
     attachment"): files more than one email can carry go on in further
     emails in the same conversation, each part with its own files. */
  const parts = partsOf(stored);
  const sends = [];
  parts.forEach((files, i) => {
    const part = i + 1;
    const one = Object.assign({}, payload, { attachments: files.length, attachmentIds: files.map((f) => f.id) },
      parts.length > 1 ? { part, of: parts.length } : {},
      part > 1 ? { notKept: 0 } : {});
    inboxes.forEach((to) => sends.push(CONFIRM.send({
      to, template: 'submission_followup', payload: one, dedupeKey: `submission_followup:${reference}:${id}${part > 1 ? `:p${part}` : ''}:${to}`,
      mail: o.mail, queue: o.queue || null, timeoutMs: o.timeoutMs || 9000
    }).catch((error) => { console.warn('follow-up not relayed', { reference, part, message: error && error.message }); return { state: 'unsent', to }; })));
  });
  const relayed = await Promise.all(sends);
  const state = relayed.every((r) => r.state === 'sent') ? 'sent' : (relayed[0] && relayed[0].state) || 'unsent';
  const relayId = `${id}-relay`;
  try {
    await ref.collection('messages').doc(relayId).create({
      id: relayId, seq: ORDER.nextSeq(), type: 'email', direction: 'out', party: 'site', to: inboxes.join(', '), from: o.mail.sender ? o.mail.sender().address : '',
      subject: `Re: ${reference}: ${payload.kindLabel} from ${payload.name || msg.from}`,
      text: 'Their message relayed to PFA\'s inbox.', state,
      emailIds: parts.flatMap((_, i) => inboxes.map((to) => require('./caregiver-store').emailIdFor('submission_followup', `submission_followup:${reference}:${id}${i ? `:p${i + 1}` : ''}:${to}`))),
      messageId: (o.mail.threadHeaders ? o.mail.threadHeaders(payload, `relay.${n}`, 'forward').messageId : ''), at: recordedAt
    });
  } catch (_) { /* the relay went or is queued; the note is a courtesy */ }
  try { await ref.collection('messages').doc(id).update({ relay: state }); } catch (_) { /* the queue has it either way */ }
  return relayed;
}

/* The mirror of relay(): PFA's reply, carried to the person who wrote in.
 *
 * relay() has always carried their message to PFA. Nothing carried PFA's
 * answer back, because PFA's answer went straight from their mailbox to the
 * person's: the forwarded submission named the person in Reply-To, so Reply
 * reached them directly and info@ rode along only as a second address that
 * anybody could drop. Owner, 13 Oct 2026: "if I reply to gandhim without reply
 * all.. things will go missing."
 *
 * Now the forwarded submission is answered to this site alone, so PFA's reply
 * lands here. It is filed above like any other message, and this sends it on
 * to the person from info@. Their next reply is addressed here too, and the
 * conversation has no way out of the record.
 *
 * It never throws: the reply is already filed and already in the panel by the
 * time this runs, so a mail failure here loses no correspondence, it only
 * delays a delivery, and the note written against the message says so. */
async function answer(ref, { reference, data, msg, id, n, recordedAt }, o) {
  const contact = S.contactOf(data.fields);
  const to = String(contact.email || '').trim();
  if (!to) return { state: 'unsent', to: '', why: 'no email address' };
  /* to the person: the public site, never the panel's Firebase address (12 Nov 2026) */
  const site = require('./public-site').originOf(o.siteUrl) || require('./public-site').publicSite();
  const payload = {
    reference, threadId: data.threadId || '',
    kindLabel: data.kindLabel || S.KIND_LABELS[data.kind] || 'Submission',
    name: contact.name || '', text: msg.newText || msg.text,
    subject: msg.subject && /^re:/i.test(msg.subject) ? msg.subject : '',
    receivedAt: recordedAt, n, siteUrl: site, references: msg.references
  };
  const sent = await CONFIRM.send({
    to, template: 'submission_answer', payload,
    dedupeKey: `submission_answer:${reference}:${id}`,
    mail: o.mail, queue: o.queue || null, timeoutMs: o.timeoutMs || 9000
  }).catch((error) => {
    console.warn('PFA answer not carried to the sender', { reference, message: error && error.message });
    return { state: 'unsent', to };
  });
  const answerId = `${id}-answer`;
  try {
    await ref.collection('messages').doc(answerId).create({
      id: answerId, seq: ORDER.nextSeq(), type: 'email', direction: 'out', party: 'site', to,
      from: o.mail.sender ? o.mail.sender().address : '',
      subject: `Re: ${reference}: ${payload.kindLabel}`,
      text: "PFA's reply sent on to them.", state: sent.state,
      emailIds: [require('./caregiver-store').emailIdFor('submission_answer', `submission_answer:${reference}:${id}`)],
      messageId: (o.mail.threadHeaders ? o.mail.threadHeaders(payload, `answer.${n}`, 'confirm').messageId : ''),
      at: recordedAt
    });
  } catch (_) { /* it went or is queued; the note is a courtesy */ }
  try { await ref.collection('messages').doc(id).update({ answer: sent.state }); } catch (_) { /* the queue has it either way */ }
  return sent;
}

/* Files one message. Returns what happened:
     { filed: true, reference, party, how, attachments, relayed, auto?, status }
     { filed: true, bounce: true, reference, to, reason }
     { filed: false, reason: 'NO_SENDER' | 'NO_THREAD' | 'DUPLICATE' | 'BOUNCE_UNMATCHED' } */
/* A message no submission claims: a reply to any other email the site sent
   from info@ (a card posted, an intern's start link, a letter), or a new
   email to info@. Until 28 Nov 2026 it was counted as unmatched and left in
   the mailbox, unseen; now it is a conversation in the panel, carried on to
   the inbox it concerns, and answerable from info@ (lib/mail-conversations.js). */
async function unclaimed(db, msg, o, inboxes, nowMs) {
  const CONV = require('./mail-conversations');
  const mailbox = o.mail && o.mail.sender ? String(o.mail.sender().address || '') : '';
  const filed = await CONV.fileUnmatched(db, msg, { inboxes, mailbox, docId: messageDocId(msg), now: () => nowMs });
  if (!filed.filed) return Object.assign({ messageId: msg.messageId }, filed.reason === 'DUPLICATE' ? filed : { filed: false, reason: filed.reason === 'OWN_MAILBOX' ? 'NO_THREAD' : filed.reason });
  let carried = { relayed: [] };
  try {
    carried = await CONV.carry(db, filed, msg, {
      siteUrl: String(o.siteUrl || process.env.PUBLIC_SITE_URL || ''),
      domain: o.mail && o.mail.sender ? MT.domainOf(o.mail.sender()) : MT.DEFAULT_DOMAIN,
      inboxes: { forms: () => (o.formInboxes || o.inboxes || FORWARD.formInboxes()), payments: () => FORWARD.forPayments(o.paymentInboxes || FORWARD.paymentInboxes()) },
      send: (template, to, payload, dedupeKey) => CONFIRM.send({ to, template, payload, dedupeKey, mail: o.mail, queue: o.queue || null, timeoutMs: o.timeoutMs || 9000 })
    });
  } catch (error) { console.warn('conversation filed, not carried on', filed.conversation, error && error.message); }
  return { filed: true, conversation: filed.conversation, how: filed.how, auto: filed.auto, relayed: carried.relayed || [] };
}

async function file(db, raw, options) {
  const o = options || {};
  /* Every mailbox that receives copies, to know a reply from staff; the
     record's own route, once it is found, for anything sent on (a record of
     money goes to the payments inboxes, never the forms inbox). */
  const inboxes = o.inboxes || FORWARD.allInboxes();
  const nowMs = o.now ? o.now() : Date.now();
  const msg = raw && raw.newText !== undefined && raw.date instanceof Date ? raw : normalise(raw);
  if (!msg.from) return { filed: false, reason: 'NO_SENDER' };
  if (msg.bounce) return fileBounce(db, msg, o, inboxes, nowMs);
  /* An answer to an email written from Old site members (28 Oct 2026): its
     ids name PFA-OLD-..., a person on the old website's list, not a
     submission. Filed under them, by the page that keeps that list apart. */
  const oldMember = MT.ours({ inReplyTo: msg.inReplyTo, references: msg.references });
  if (oldMember && /^PFA-OLD-/i.test(oldMember.reference)) {
    const kept = await require('./routes/admin/old-members')._private.fileReply(db, msg, oldMember, Object.assign({}, o, { inboxes, docId: messageDocId(msg), now: () => nowMs }));
    /* a thread the list no longer has (or a forged id) is still an email to info@ */
    return kept.reason === 'NO_THREAD' ? unclaimed(db, msg, o, inboxes, nowMs) : kept;
  }
  const found = await matchThread(db, msg, inboxes);
  if (!found) return unclaimed(db, msg, o, inboxes, nowMs);

  const { reference, data } = found;
  const party = partyOf(msg, data, inboxes);
  /* where the person's own words are carried: a caregiver application's to
     the forms inbox, with the application; a record of money's to the
     payments inboxes */
  const route = o.inboxes || FORWARD.relayInboxes(data);
  const auto = msg.autoReply || '';
  const ref = db.collection('submissions').doc(reference);
  const id = messageDocId(msg);
  const msgRef = ref.collection('messages').doc(id);
  const recordedAt = new Date(nowMs).toISOString();
  const wantsRelay = party === 'sender' && !auto && Boolean(o.mail) && route.length > 0;
  /* PFA answering goes the other way: on to the person who wrote in. An
     automatic reply (out of office) is filed and carried no further. */
  const wantsAnswer = party === 'staff' && !auto && Boolean(o.mail);

  /* attachments first, so the message that names them is written complete;
     an automatic reply's (a signature logo, a banner) are listed, not kept */
  const files = Array.isArray(msg.attachments) ? msg.attachments : [];
  const kept = auto
    ? files.map((a, i) => ({ n: i + 1, filename: a.filename, contentType: a.contentType, size: a.bytes.length, stored: false, why: 'automatic reply' }))
    : await keepAttachments(ref, reference, id, files, recordedAt);

  const message = {
    id,
    type: 'reply',
    direction: 'in',
    party,
    from: msg.from,
    fromName: msg.fromName,
    to: msg.to,
    cc: msg.cc,
    subject: msg.subject,
    text: msg.newText || msg.text,
    fullText: msg.text,
    at: recordedAt,
    recordedAt,
    sentAt: msg.date.toISOString(),
    messageId: msg.messageId,
    inReplyTo: msg.inReplyTo,
    references: msg.references,
    matchedBy: found.how,
    attachments: kept.filter((f) => f.stored).length,
    files: kept,
    by: msg.fromName ? `${msg.fromName} <${msg.from}>` : msg.from
  };
  if (auto) message.auto = auto;
  /* drawn in the panel, made safe there (assets/admin-mail.js) */
  if (msg.html && !auto) message.html = msg.html;

  /* The message and the record's move, in one transaction that re-reads
     the record. update(), never a merge, and never the fields. */
  const fv = o.fieldValue || require('./firebase').fieldValue;
  let closedByEmail = null;
  const out = await db.runTransaction(async (tx) => {
    closedByEmail = null;
    const snap = await tx.get(ref);
    const mine = await tx.get(msgRef);
    if (mine.exists) return { duplicate: true, existing: mine.data() || {} };
    if (!snap.exists) return { gone: true };
    const d = snap.data() || {};
    if (found.how === 'headers' && d.threadId !== found.threadId) return { gone: true };
    const from = FLOW.currentOf(d);
    const by = msg.from;
    const rows = [];
    const update = { updatedAt: recordedAt };
    let next = from;
    let n = 0;
    if (auto) {
      rows.push({ status: from, event: 'auto-reply', direction: 'in', party, at: recordedAt, by });
    } else {
      update.replyCount = fv().increment(1);
      update.lastReplyAt = recordedAt;
      /* Who owes the next word, for the register's "Wrote back" marker
         (21 Oct 2026), so a person's answer is seen in the panel too. */
      if (party === 'sender') { update.awaitingReply = true; update.lastInboundAt = recordedAt; } else if (party === 'staff') update.awaitingReply = false;
      const takeUp = party === 'staff' && from === 'new' ? FLOW.takeUpStatus(d.kind) : null;
      const reopen = party === 'sender' && !FLOW.flowOf(d.kind).staged && from === 'handled';
      /* Does this reply say the case is finished (lib/close-by-email.js, 5
         Dec 2026)? PFA's own inbox saying so beyond doubt closes an open
         case of a kind with no stages of its own; anything less sure, or
         the person saying it is sorted, marks it "May be settled" for
         someone to look. The state was re-read just above, so a case
         closed in the panel meanwhile is left as it is. */
      const said = reopen ? { decision: 'none' } : CLOSE.read(msg.newText || msg.text, party);
      const open = !FLOW.isClosed(d.kind, from);
      const closing = said.decision === 'close' && party === 'staff' && open && !FLOW.flowOf(d.kind).staged;
      const hinted = !closing && open && (said.decision === 'hint' || said.decision === 'close');
      if (closing) {
        next = 'handled';
        const note = `Closed by email from ${by}: "${said.line}"`;
        Object.assign(update, { status: next, handledBy: by, handledAt: recordedAt, handledNote: note, closeHint: null, awaitingReply: false });
        rows.push({ status: from, event: 'reply', direction: 'in', party, at: recordedAt, by });
        rows.push({ status: next, event: 'closed-by-email', at: recordedAt, by, line: said.line });
        closedByEmail = { from, to: next, note };
      } else if (takeUp) {
        next = takeUp;
        Object.assign(update, { status: next, handledBy: by, handledAt: recordedAt });
        rows.push({ status: next, at: recordedAt, by });
        rows.push({ status: next, event: 'reply', direction: 'in', party, at: recordedAt, by });
      } else if (reopen) {
        next = 'new';
        Object.assign(update, { status: next, handledBy: '', handledAt: null, handledNote: '', closes: fv().arrayUnion(FLOW.closeOf(d, from)) });
        rows.push({ status: from, event: 'reply', direction: 'in', party, at: recordedAt, by });
        rows.push({ status: next, event: 'reopen', reason: 'sender-replied', at: recordedAt, by });
      } else {
        rows.push({ status: from, event: 'reply', direction: 'in', party, at: recordedAt, by });
      }
      if (hinted) {
        update.closeHint = { at: recordedAt, by, party, line: said.line };
        rows.push({ status: next, event: 'close-hint', party, at: recordedAt, by, line: said.line });
      } else if (reopen) update.closeHint = null;
      if (wantsRelay) {
        n = Math.max(Number(d.relayN) || 0, Number(d.replyCount) || 0) + 1;
        update.relayN = n;
      }
    }
    update.history = fv().arrayUnion(...rows);
    tx.create(msgRef, Object.assign({ seq: ORDER.nextSeq() }, message, wantsRelay ? { relay: 'pending', relayN: n } : {}));
    tx.update(ref, update);
    return { created: true, data: d, from, next, n, closedByEmail };
  });

  if (out.gone) return unclaimed(db, msg, o, inboxes, nowMs);
  if (out.duplicate) {
    /* Filed by an earlier reading that stopped before relaying it: the relay
       is sent now (the queue's key makes a second send impossible). */
    const e = out.existing;
    if (e.relay === 'pending' && wantsRelay) {
      const snap = await ref.get();
      await relay(ref, { reference, data: snap.data() || data, msg, id, kept: e.files || [], n: Number(e.relayN) || 1, recordedAt: e.recordedAt || recordedAt }, o, route);
    }
    return { filed: false, reason: 'DUPLICATE', reference, messageId: msg.messageId };
  }

  /* closed by an email from one inbox: any other inbox this case goes to
     is told, as it is when the panel closes it (lib/case-progress.js) */
  if (out.closedByEmail) {
    try {
      await require('./case-progress').tell({ reference, record: Object.assign({}, out.data, { status: out.closedByEmail.to }), event: { type: 'status', from: out.closedByEmail.from, to: out.closedByEmail.to, text: out.closedByEmail.note },
        who: { email: msg.from, name: msg.fromName || '' }, at: recordedAt, id: `${id}-close`, mail: o.mail, queue: o.queue || null, site: String(o.siteUrl || process.env.PUBLIC_SITE_URL || '') });
    } catch (error) { console.warn('close by email: the other inboxes were not told', error && error.message); }
  }

  let relayed = [];
  if (wantsRelay) relayed = await relay(ref, { reference, data: out.data, msg, id, kept, n: out.n, recordedAt }, o, route);
  let answered = null;
  if (wantsAnswer) answered = await answer(ref, { reference, data: out.data, msg, id, n: out.n, recordedAt }, o);

  return Object.assign(
    { filed: true, reference, party, how: found.how, attachments: message.attachments, relayed: relayed.map((r) => r.state), status: out.next },
    answered ? { answered: answered.state, answeredTo: answered.to } : {},
    auto ? { auto } : {},
    out.next !== out.from ? { moved: { from: out.from, to: out.next } } : {}
  );
}

/* ---- the mailbox ----------------------------------------------------- */

/* Which server and which login: lib/imap-open.js, shared with the Sent
   folder copies. GoDaddy's imap.secureserver.net first (8 Oct 2026). */
function imapConfigured() { return IMAP.configured(); }
function imapHosts() { return IMAP.hosts(); }

let makeClient = (options) => {
  const { ImapFlow } = require('imapflow');
  return new ImapFlow(options);
};
let parseSource = (source) => require('mailparser').simpleParser(source);

/* The Message-ID of a message that could not be parsed, so the problem line
   can name it. */
function idInSource(source) {
  const head = Buffer.isBuffer(source) ? source.slice(0, 64 * 1024).toString('utf8') : String(source || '').slice(0, 64 * 1024);
  const m = /^message-id:[ \t]*(<[^<>\s]+>)/im.exec(head);
  return m ? m[1] : '';
}

/* Reads what has arrived since the last run: new UIDs in INBOX, at most
   `limit` of them. The first run looks back `firstRunDays`. Each message is
   fetched and parsed on its own (8 Oct 2026): one that cannot be fetched or
   parsed is reported in `failed` and the others are still read; before,
   one bad message threw away the whole batch on every run, for ever.
   Returns the messages, parsed, the UIDs looked at, and the failures. */
async function readMailbox({ lastUid, uidValidity, limit, firstRunDays, readFrom, prefer, quick, quickTurn }) {
  /* tries each server, the address that last worked first; throws with what each said */
  const { client, host, address, passwordFrom } = await IMAP.open(makeClient, { prefer, quick, quickTurn }).catch((error) => {
    error.message = `Mailbox could not be read. ${error.message}`.slice(0, 1200);
    throw error;
  });
  try {
    const lock = await client.getMailboxLock('INBOX');
    try {
      const box = client.mailbox || {};
      const validity = box.uidValidity != null ? String(box.uidValidity) : '';
      /* a mailbox rebuilt by the provider renumbers everything; start over,
         and the per-message ids keep anything already filed from doubling */
      const since = uidValidity && validity && uidValidity !== validity ? 0 : Number(lastUid) || 0;
      let uids;
      if (since > 0) {
        uids = (await client.search(Object.assign({ uid: `${since + 1}:*` }, readFrom ? { since: new Date(readFrom) } : {}), { uid: true }) || []).filter((u) => u > since);
      } else {
        const from = new Date(Date.now() - (Number(firstRunDays) || 14) * 86400000);
        uids = await client.search({ since: from }, { uid: true }) || [];
      }
      uids = uids.sort((a, b) => a - b).slice(0, limit || 40);
      const messages = [];
      const failed = [];
      let highest = since;
      for (const uid of uids) {
        if (uid > highest) highest = uid;
        let fetched;
        try {
          fetched = await client.fetchOne(String(uid), { source: true, uid: true }, { uid: true });
        } catch (error) {
          failed.push({ uid, stage: 'fetch', error: `Could not be fetched: ${IMAP.said(error)}`.slice(0, 200) });
          continue;
        }
        if (!fetched || !fetched.source) continue;   // gone between the search and the fetch: nothing to file
        try {
          const parsed = await parseSource(fetched.source);
          messages.push(Object.assign(normalise(parsed), { uid }));
        } catch (error) {
          failed.push({ uid, stage: 'parse', messageId: idInSource(fetched.source), error: `Could not be read: ${String(error && error.message)}`.slice(0, 200) });
        }
      }
      return { messages, failed, uids, lastUid: highest, uidValidity: validity, host, address: address || '', passwordFrom: passwordFrom || '' };
    } finally {
      lock.release();
    }
  } catch (error) {
    /* Opened, then refused: that is this mailbox's answer, reported as it is. */
    const wrapped = new Error(`Mailbox could not be read: ${host} answered ${IMAP.said(error)}`.slice(0, 400));
    wrapped.code = (error && error.code) || 'IMAP_FAILED';
    wrapped.authentication = false;
    throw wrapped;
  } finally {
    try { await client.logout(); } catch (_) { /* already gone */ }
  }
}

/* The line the panel shows while anything is set aside. */
function problemLine(parked, nowMs) {
  const recent = (parked || []).filter((p) => (nowMs - (Date.parse(p.parkedAt) || 0)) < PROBLEM_DAYS * 86400000);
  if (!recent.length) return '';
  const last = recent[recent.length - 1];
  return `${recent.length === 1 ? 'One email' : `${recent.length} emails`} could not be filed after ${PARK_AFTER} tries and ${recent.length === 1 ? 'was' : 'were'} set aside. The latest: ${last.messageId || `message ${last.uid}`}: ${last.error}. Look for it in the mailbox and add what it says to the case by hand.`;
}

/* One run: read the mailbox, file what belongs to a record, remember where
   the reading got to.

   Where the reading got to (8 Oct 2026): the position moves past a message
   only once it has been filed or deliberately left (not about a submission,
   a duplicate, a bounce or an automatic reply). A message whose fetching,
   parsing or filing failed holds the position, so the next run reads it
   again; its tries are counted in `failing`, and after PARK_AFTER it is set
   aside in `parked` with a problem line the panel shows, and the position
   moves on. Until then a Firestore hiccup while filing a reply skipped it
   for good. Never throws for a message; a mailbox that cannot be reached is
   reported, not hidden. */
const AUTH_BACKOFF_AFTER = 5;
const AUTH_EVERY_MINUTES = 30;
/* A mail server that does not answer at all (19 Dec 2026: "issue keep
   resolving and coming back up"). Knocking every two minutes on a server
   that is dropping the site's connections is what its guard against
   abuse counts; after this many silent runs in a row the schedule asks
   every UNREACHABLE_EVERY_MINUTES until one is answered. "Check now" in the panel requests a bounded probe. */
const UNREACHABLE_BACKOFF_AFTER = 3;
const UNREACHABLE_EVERY_MINUTES = 10;
/* 20 Dec 2026: a block that has lasted about an hour is given real quiet,
   one try every 30 minutes, and while the server is silent a scheduled try
   is one connection to the address that last worked, not every address
   and port. Manual checks use the same bounded probe during an outage. */
const UNREACHABLE_LONG_AFTER = 9;
const UNREACHABLE_LONG_EVERY_MINUTES = 30;
const MANUAL_RETRY_MS = 2 * 60000;
function silentEveryMs(streak) {
  return (streak >= UNREACHABLE_LONG_AFTER ? UNREACHABLE_LONG_EVERY_MINUTES : UNREACHABLE_EVERY_MINUTES) * 60000;
}

async function check(db, options) {
  const o = options || {};
  const nowMs = o.now ? o.now() : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const stateRef = db.collection('counters').doc(STATE_DOC);
  /* One reading at a time (27 Oct 2026). The schedule now runs every two
     minutes, and the panel's button and Vercel's daily run can come at any
     moment: a run holds a lease on the reading's own record, and a second
     run that finds a live lease does nothing, so two never read and move
     the position at once. A run that dies frees it when the lease runs out. */
  const runToken = crypto.randomBytes(12).toString('hex');
  let state;
  try {
    state = await db.runTransaction(async (tx) => {
      const s = await tx.get(stateRef);
      const d = s.exists ? s.data() || {} : {};
      if (d.runningUntil && Date.parse(d.runningUntil) > nowMs) return null;
      tx.set(stateRef, Object.assign({}, d, { runningUntil: new Date(nowMs + RUN_LEASE_MS).toISOString(), runToken }));
      return d;
    });
  } catch (error) {
    /* A failed lease acquisition never opens a mailbox. Doing so could
       overlap another reader, overwrite its cursor and amplify a provider
       rate limit. The scheduler will retry; the existing cursor is untouched. */
    console.warn('inbound mail: lease unavailable', error && error.message);
    return { error: 'Mailbox check paused: could not acquire the database lease. The scheduler will retry.', fetched: 0, filed: 0, problems: [] };
  }
  if (!state) return { busy: true, fetched: 0, filed: 0, duplicates: 0, unmatched: 0, relayed: 0, autoReplies: 0, bounces: 0, problems: [], parked: 0 };
  const free = { runningUntil: '', runToken: '' };
  /* A mailbox that keeps refusing the login is not asked every two minutes
     (owner, 19 Dec 2026: "it shouldnt keep breaking for no reason"). Two
     days of refused logins every two minutes, on two servers, is thousands
     of failed attempts, and a mail server answers that by locking the login
     out, which keeps it refused even once the password is right. After
     AUTH_BACKOFF_AFTER refusals in a row the schedule asks only every
     AUTH_EVERY_MINUTES; a person pressing "Check now" can request a bounded probe. The
     panel keeps showing the problem meanwhile (the last error stands). */
  /* The mailbox moved to another provider (28 Dec 2026, GoDaddy to Google,
     lib/mail-provider.js). Three things belonged to the old one and are not
     carried over:
       - the position. Each provider numbers messages its own way, and two can
         even give the same uidValidity, so a high number from GoDaddy would
         have made every new reply on Google look already read;
       - its address and how long it had been failing;
       - its old mail. The import copies years of it into the new inbox with
         new numbers. `readFrom` is two days before the old mailbox was last
         read in full (earlier, if a message was still being retried): what
         came before was dealt with there, and is not filed or sent on to
         anyone a second time. What came after is read, and the per-message
         ids keep anything already filed from doubling. */
  const here = o.host || imapHosts()[0] || '';
  const atGoogle = (h) => h === PROVIDER.GOOGLE.imap;
  const moved = Boolean(state.host && here) && atGoogle(state.host) !== atGoogle(here);
  const newServer = moved && atGoogle(state.triedHost || state.host) !== atGoogle(here);
  let readFrom = state.readFrom || '';
  if (moved) {
    const marks = [Date.parse(state.lastOkAt || '')].concat(Object.values(state.failing || {}).map((f) => Date.parse((f && f.firstAt) || ''))).filter(Number.isFinite);
    readFrom = new Date((marks.length ? Math.min(...marks) : nowMs - 14 * 86400000) - 2 * 86400000).toISOString();
  }
  if (newServer) state = Object.assign({}, state, { failStreak: 0, failingSince: '', lastAuthFailed: false, lastUnreachable: false });
  const streak = Number(state.failStreak) || 0;
  const sinceLast = nowMs - (Date.parse(state.lastRunAt || '') || 0);
  const refusedWait = state.lastAuthFailed && streak >= AUTH_BACKOFF_AFTER && sinceLast < AUTH_EVERY_MINUTES * 60000;
  /* the wait belongs to the place that was silenced: a reading from another
     region (lib/mail-gate.js) calls from other addresses and asks at once */
  const gateRegion = String(process.env.PFA_MAIL_GATE_HERE === '1' ? process.env.PFA_MAIL_GATE_REGION || 'gate' : 'site');
  const from = gateRegion + (gateRegion !== 'site' && process.env.PFA_MAIL_EXPECTED_IP ? ':' + process.env.PFA_MAIL_EXPECTED_IP : '');
  const silentWait = state.lastUnreachable && (state.lastFrom || 'site') === from && streak >= UNREACHABLE_BACKOFF_AFTER && sinceLast < silentEveryMs(streak);
  // Manual checks can request an earlier recovery probe, but never create
  // a burst of retries. During a known outage, a click is also one probe.
  const manualWait = o.force && streak > 0 && sinceLast < MANUAL_RETRY_MS && (state.lastFrom || 'site') === from;
  if (manualWait || (!o.force && (refusedWait || silentWait))) {
    try { await stateRef.set(Object.assign({}, state, free)); } catch (_) { /* the lease runs out by itself */ }
    return { waiting: true, fetched: 0, filed: 0, duplicates: 0, unmatched: 0, relayed: 0, autoReplies: 0, bounces: 0, problems: [], parked: 0, failStreak: Number(state.failStreak) || 0, error: state.lastError || '' };
  }
  const summary = { fetched: 0, filed: 0, duplicates: 0, unmatched: 0, relayed: 0, autoReplies: 0, bounces: 0, problems: [], parked: 0, lastUid: Number(state.lastUid) || 0 };
  const read = o.read || readMailbox;
  let box;
  try {
    box = await read({ lastUid: moved ? 0 : state.lastUid, uidValidity: moved ? '' : state.uidValidity, limit: o.limit, readFrom,
      firstRunDays: moved ? Math.max(1, Math.ceil((nowMs - Date.parse(readFrom)) / 86400000) + 1) : o.firstRunDays,
      prefer: moved ? {} : { address: state.lastAddress || '', passwordFrom: state.lastPasswordFrom || '' }, quick: Boolean(state.lastUnreachable && (state.lastFrom || 'site') === from), quickTurn: streak });
  } catch (error) {
    summary.error = String(error && error.message || error);
    summary.authentication = Boolean(error && error.authentication);
    /* counted, for lib/reply-watch.js: one failed reading is a blip, several
       in a row are an alert */
    const failStreak = (Number(state.failStreak) || 0) + 1;
    await stateRef.set(Object.assign({}, state, free, { lastRunAt: nowIso, lastError: summary.error, triedHost: here, failStreak, failingSince: state.failingSince || nowIso, lastAuthFailed: summary.authentication, lastUnreachable: Boolean(error && error.code === 'IMAP_UNREACHABLE'), lastFrom: from }));
    summary.failStreak = failStreak;
    return summary;
  }

  const sameBox = !moved && !(state.uidValidity && box.uidValidity && String(state.uidValidity) !== String(box.uidValidity));
  const failing = sameBox && state.failing && typeof state.failing === 'object' ? Object.assign({}, state.failing) : {};
  const parked = (sameBox || moved) && Array.isArray(state.parked) ? state.parked.slice() : [];
  const start = sameBox ? Number(state.lastUid) || 0 : 0;
  const settled = new Map();   // uid -> true (done with) | false (read it again)

  /* Counts a failure; resolves to true once the message is set aside. */
  const failed = (uid, messageId, stage, error) => {
    const key = String(uid);
    const prev = failing[key] || { count: 0, firstAt: nowIso };
    const entry = {
      uid, messageId: messageId || prev.messageId || '', stage,
      error: String((error && error.message) || error || 'failed').slice(0, 200),
      count: (Number(prev.count) || 0) + 1, firstAt: prev.firstAt || nowIso, lastAt: nowIso
    };
    if (entry.count >= PARK_AFTER) {
      delete failing[key];
      parked.push(Object.assign({}, entry, { parkedAt: nowIso }));
      summary.parked += 1;
      summary.problems.push({ uid, messageId: entry.messageId, message: `Set aside after ${entry.count} tries: ${entry.error}`, parked: true });
      return true;
    }
    failing[key] = entry;
    summary.problems.push({ uid, messageId: entry.messageId, message: entry.error, attempts: entry.count });
    return false;
  };

  for (const f of box.failed || []) settled.set(f.uid, failed(f.uid, f.messageId, f.stage || 'fetch', f.error));
  summary.fetched = (box.messages || []).length;
  const fromMs = Date.parse(readFrom) || 0;
  for (const msg of box.messages || []) {
    if (fromMs && msg.date instanceof Date && msg.date.getTime() < fromMs) {
      summary.old = (summary.old || 0) + 1;
      if (msg.uid != null) settled.set(msg.uid, true);
      continue;
    }
    try {
      const out = await file(db, msg, o);
      if (out.filed) {
        summary.filed += 1;
        if (out.bounce) summary.bounces += 1;
        if (out.auto) summary.autoReplies += 1;
        if ((out.relayed || []).length) summary.relayed += 1;
      } else if (out.reason === 'DUPLICATE') summary.duplicates += 1;
      else summary.unmatched += 1;
      if (msg.uid != null) { settled.set(msg.uid, true); delete failing[String(msg.uid)]; }
    } catch (error) {
      if (msg.uid != null) settled.set(msg.uid, failed(msg.uid, msg.messageId, 'file', error));
      else summary.problems.push({ messageId: msg.messageId, message: String(error && error.message).slice(0, 200) });
    }
  }

  /* The position: up to the first message that must be read again. A UID
     looked at with nothing to read (gone before it was fetched) is done. */
  const uids = (Array.isArray(box.uids) && box.uids.length ? box.uids : [...settled.keys()]).slice().sort((a, b) => a - b);
  let lastUid = start;
  if (uids.length) {
    for (const uid of uids) {
      if (settled.get(uid) === false) break;
      if (uid > lastUid) lastUid = uid;
    }
  } else if (!summary.problems.length) {
    lastUid = Math.max(start, Number(box.lastUid) || 0);
  }
  summary.lastUid = lastUid;
  summary.waiting = Object.keys(failing).length;
  summary.problem = problemLine(parked, nowMs);

  await stateRef.set(Object.assign({}, state, free, {
    lastUid, uidValidity: box.uidValidity || '', host: box.host || '', triedHost: box.host || '', readFrom,
    lastRunAt: nowIso, lastError: '', lastOkAt: nowIso, failStreak: 0, failingSince: '', lastAuthFailed: false, lastUnreachable: false,
    /* tried first next time (lib/mail-reach.js) */
    lastAddress: box.address || (moved ? '' : state.lastAddress) || '', lastPasswordFrom: box.passwordFrom || (moved ? '' : state.lastPasswordFrom) || '',
    lastResult: { fetched: summary.fetched, filed: summary.filed, unmatched: summary.unmatched, duplicates: summary.duplicates, autoReplies: summary.autoReplies, bounces: summary.bounces, problems: summary.problems.length },
    failing, parked: parked.slice(-KEEP_PARKED)
  }));
  return summary;
}

async function status(db) {
  const [snap, watchSnap] = await Promise.all([db.collection('counters').doc(STATE_DOC).get(), db.collection('counters').doc('replyWatch').get()]);
  const s = snap.exists ? snap.data() || {} : {};
  const WATCH = require('./reply-watch');
  const health = WATCH.health(s, watchSnap.exists ? watchSnap.data() || {} : {}, Date.now());
  return {
    /* lib/reply-watch.js: whether replies are being picked up at all, and the
       panel's red notice when they are not */
    health, alert: WATCH.sentence(health),
    configured: imapConfigured(),
    mailbox: String(process.env.PFA_IMAP_USER || process.env.PFA_SMTP_USER || '').trim().toLowerCase(),
    captureOff: /^off$/i.test(String(process.env.PFA_CAPTURE_REPLIES || '').trim()),
    lastRunAt: s.lastRunAt || null, lastError: s.lastError || '', lastResult: s.lastResult || null, lastUid: Number(s.lastUid) || 0,
    /* to be read again on the next run, and set aside for good */
    waiting: Object.values(s.failing || {}),
    parked: (Array.isArray(s.parked) ? s.parked : []).slice(-10),
    problem: problemLine(s.parked, Date.now())
  };
}

module.exports = { partsOf, PART_BYTES, AUTH_BACKOFF_AFTER, AUTH_EVERY_MINUTES, UNREACHABLE_BACKOFF_AFTER, UNREACHABLE_EVERY_MINUTES, UNREACHABLE_LONG_AFTER, UNREACHABLE_LONG_EVERY_MINUTES, silentEveryMs,
  normalise, newText, matchThread, partyOf, file, check, status, readMailbox, imapConfigured, imapHosts, messageDocId,
  autoReplyOf: (headers) => autoReplyOf(headerReader({ headers })), bounceOf, PARK_AFTER,
  _setClient: (fn) => { makeClient = fn || ((options) => { const { ImapFlow } = require('imapflow'); return new ImapFlow(options); }); },
  _setParser: (fn) => { parseSource = fn || ((source) => require('mailparser').simpleParser(source)); }
};
