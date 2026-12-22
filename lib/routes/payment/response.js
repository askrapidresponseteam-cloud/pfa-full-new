'use strict';

const REPEAT = require('../../repeat-forms');
const crypto = require('crypto');
const {
  cleanText,
  decodeMerchantData,
  decrypt,
  escapeHtml,
  getBaseUrl,
  merchantAccepted,
  readRequestBody,
  setSecurityHeaders
} = require('../../../lib/ccavenue');
const { applyPaymentResult, claimRecordReference, getTransaction, getDb } = require('../../../lib/firebase');
const CAREGIVER = require('../../../lib/caregiver');
const S = require('../../../lib/submissions');
const documents = require('../caregiver/documents');
const caregiverStore = require('../../../lib/caregiver-store');
const caregiverMail = require('../../../lib/caregiver-mail');
const CONFIRM = require('../../../lib/confirmations');
const FORWARD = require('../../../lib/submission-forward');
const { getCredentials } = require('../../../lib/pfa-ccavenue-flow');
const MT = require('../../../lib/mail-thread');
const RECEIPT = require('../../../lib/donation-receipt');
const TAXID = require('../../../lib/tax-id');
const taxIdDoc = require('./tax-id');
const PAYMENT = require('../../../lib/payment');

function money(value, currency = 'INR') {
  const number = Number(value);
  if (!Number.isFinite(number)) return cleanText(value, 30);
  const locale = String(currency).toUpperCase() === 'USD' ? 'en-US' : 'en-IN';
  return new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: 2, useGrouping: false }).format(number);
}

function currencyFromRequest(request) {
  try {
    const parsed = new URL(request.url, 'https://pfa.local');
    return parsed.searchParams.get('cur') === 'usd' ? 'usd' : 'inr';
  } catch (_) {
    return 'inr';
  }
}

function row(label, value) {
  if (value === undefined || value === null || value === '') return '';
  return `<div class="row"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`;
}

function safeJson(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function statusOf(value) {
  return cleanText(value || 'Invalid', 40).toLowerCase();
}

function callbackFrom(data) {
  return {
    rawStatus: cleanText(data.order_status || 'Invalid', 40),
    status: statusOf(data.order_status),
    trackingId: cleanText(data.tracking_id, 100),
    bankReference: cleanText(data.bank_ref_no, 100),
    paymentMode: cleanText(data.payment_mode, 80),
    failureMessage: cleanText(data.failure_message || data.status_message, 240),
    /* a monthly donation: whether CCAvenue set up the standing instruction */
    standingInstruction: siFrom(data)
  };
}
function siFrom(data) {
  if (!data || (data.si_created === undefined && data.si_ref_no === undefined && data.si_sub_ref_no === undefined && data.si_status === undefined)) return null;
  return {
    created: cleanText(data.si_created, 2).toUpperCase() === 'Y',
    reference: cleanText(data.si_ref_no || data.si_sub_ref_no, 40),
    status: cleanText(data.si_status, 4),
    error: cleanText(data.si_error_desc, 160)
  };
}

function amountMatches(transaction, returnedAmount) {
  const expected = Math.round(Number(transaction.amount) * 100);
  const returned = Math.round(Number(returnedAmount) * 100);
  return Number.isFinite(expected) && Number.isFinite(returned) && expected === returned;
}

function displayMetadata(transaction) {
  const metadata = transaction.metadata || {};
  if (transaction.type === 'membership') return {
    first: row('Membership', metadata.tierLabel || 'PFA membership'),
    second: row('What it includes', Array.isArray(metadata.kit) && metadata.kit.length ? metadata.kit.join(', ') : 'Membership, and the standing of an active working member of PFA.'),
    third: row('What happens next', 'A welcome letter has been emailed to you. PFA will email you a link to send your photograph for the card; your printed card then comes by courier in 20 to 25 days.')
  };
  if (transaction.type === 'caregiver-application') return {
    first: row('Application', 'Colony caregiver card'),
    second: row('Postage', 'The card is free. This is for postage only, to send the printed card to you; it is not payment for a card.'),
    third: row('What happens next', 'A named person at PFA reads it and decides.')
  };
  if (transaction.type === 'caregiver') return {
    first: row('Card', 'Colony Caregiver Card'),
    second: row('Charge', 'Printing and delivery only. The card itself is free.'),
    third: row('Card number', metadata.cardId || '')
  };
  if (transaction.type === 'donate' && metadata.gift && metadata.gift.to) return {
    first: row('A gift for', metadata.gift.to),
    second: row('Their certificate', `A Certificate of Appreciation signed by Smt. Maneka Sanjay Gandhi, posted to ${[metadata.gift.address, metadata.gift.pin].filter(Boolean).join(', ')}`),
    third: row('Cause', metadata.cause || 'Where it is needed most')
  };
  if (transaction.type === 'donate' && metadata.frequency === 'monthly') return {
    first: row('Cause', metadata.cause || 'Where it is needed most'),
    second: row('Every month', 'This is the first month. The same amount is given each month from next month; reply to the receipt email any time to stop it.'),
    third: ''
  };
  if (transaction.type === 'donate') return {
    first: row('Cause', metadata.cause || 'Where it is needed most'),
    second: '',
    third: ''
  };
  return {
    first: '',
    second: '',
    third: ''
  };
}

function renderInvalid(response, baseUrl, message = 'We could not verify the payment response.') {
  response.statusCode = 400;
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Payment response unavailable | PFA</title><style>*{box-sizing:border-box}@font-face{font-family:Marcellus;src:url(/fonts/marcellus-latin.woff2) format("woff2");font-display:swap}body{margin:0;font-family:Helvetica Neue,Helvetica,Arial,sans-serif;color:#111}h1{font-family:Marcellus,Georgia,serif;font-weight:400;letter-spacing:.01em;text-transform:uppercase}.wrap{min-height:100vh;display:grid;place-items:center;padding:24px}.card{width:min(560px,100%);border:1px solid #ddd;padding:32px}.logo{width:180px;max-width:55%;margin-bottom:30px}h1{font-size:32px;margin:0 0 12px}p{color:#555;line-height:1.55}.actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:18px}.btn{display:inline-block;padding:14px 18px;border:1px solid #111;text-decoration:none;font-weight:700}.dark{background:#111;color:#fff}.light{background:#fff;color:#111}</style></head><body><main class="wrap"><section class="card"><img class="logo" src="/img/logo.png" alt="People for Animals"><h1>Payment response unavailable</h1><p>${escapeHtml(message)}</p><div class="actions"><a class="btn dark" href="${escapeHtml(baseUrl)}/donate.html">Donate</a><a class="btn light" href="${escapeHtml(baseUrl)}/index.html">PFA home</a></div></section></main></body></html>`);
}

/* ---- the record a paid payment files -------------------------------------

   One payment, one record, one number, however many callbacks arrive and
   however they overlap (8 Oct 2026, reviews D2 and B3). The steps, each safe
   to run again:
     1. claimReference: the number is issued inside a transaction on the
        payment and written onto it in the same commit, only if the payment
        holds none yet (lib/firebase.js claimRecordReference). Every callback,
        first or repeat, gets the same number.
     2. fileOnce: the record is created with create() under that number; a
        twin callback that got there first is not an error.
     3. the kind's field on the payment (membershipReference and so on) is
        written last, once the record is complete. A payment carrying it is
        finished; settledReference answers from it without doing anything.
   A step that fails leaves the steps before it in place, and the next
   callback (or the panel's repair action, lib/routes/admin/payments-pending.js)
   picks up from there under the same number. */

/* The number of a record already filed in full, or '' when there is work
   left. A callback that did not itself turn the payment successful reads the
   payment again first, in case a twin finished a moment ago. */
async function settledReference(orderId, transaction, field, firstSuccess) {
  if (transaction[field]) return transaction[field];
  if (firstSuccess) return '';
  const fresh = await getTransaction(orderId);
  return (fresh && fresh[field]) || '';
}

function claimReference(orderId, field, allocate) {
  return claimRecordReference({ orderId, field, allocate, threadId: MT.newThreadId() });
}

function alreadyExists(error) {
  return Boolean(error && (error.code === 6 || /ALREADY_EXISTS|already exists/i.test(String(error.message))));
}

/* The order a record was filed for, wherever its kind keeps it. */
function orderOf(data) {
  const d = data || {};
  return String((d.payment && d.payment.orderId) || (d.fields && d.fields.orderId) || d.orderId || '');
}

/* Creates the record, once. Resolves to the record as it stands on file:
   this one, or the one a twin callback of the SAME payment wrote first. A
   record under this number that belongs to another payment is never taken
   for this one (8 Oct 2026: with a counter behind the records, a membership
   was answered with someone else's record, number and letter). The number
   is issued only for a free slot (lib/submissions.js reserveFreeReference),
   so this is the last guard, and it stops loudly rather than cross-link. */
async function fileOnce(db, reference, record) {
  try {
    await db.collection('submissions').doc(reference).create(record);
    return record;
  } catch (error) {
    if (!alreadyExists(error)) throw error;
    const kept = await db.collection('submissions').doc(reference).get();
    if (!kept.exists) return record;
    const mine = orderOf(record);
    const theirs = orderOf(kept.data());
    if (mine && theirs !== mine) {
      throw Object.assign(new Error(`${reference} is already on file for another payment (${theirs || 'none'}); not filing ${mine} over it`), { code: 'REFERENCE_TAKEN' });
    }
    return kept.data();
  }
}

/* The record is complete: the payment says so, and under which number.
   update(), not set-with-merge: the payment was read a moment ago so it
   exists, and this file must contain no merge at all - test/submissions.test.js
   forbids one in any file that touches a submission. A failure here costs a
   repeat of the steps above on the next callback, never a second number. */
async function markFiled(orderId, stamp) {
  try {
    await getDb().collection('transactions').doc(orderId).update(Object.assign({ recordFiledAt: new Date().toISOString() }, stamp));
  } catch (error) {
    console.error('PFA payment record filed but not marked on the payment', { orderId, message: cleanText(error && error.message, 200) });
  }
}

/* The PAN or Aadhaar card a contribution of 5,000 rupees or more carries
   for its 80G receipt (lib/tax-id.js). On the record: the number in full
   for the panel (taxId), and in the fields what the copy to PFA's inbox may
   show (an Aadhaar number by its last four digits only). */
function taxIdOf(meta, customer) {
  const t = meta && meta.taxId;
  if (!t || !TAXID.TYPES[t.type] || !TAXID.isToken(t.token)) return null;
  const number = String((customer || {})[t.type] || '');
  const RULES = require('../../../assets/field-rules.js');
  /* a personal PAN's 5th letter against the name given: a warning for the
     panel, never a refusal (a PAN can be in an older or fuller name) */
  const checks = [];
  if (t.type === 'pan' && !RULES.panNameOk(number, (customer || {}).name)) checks.push(`The 5th letter of this PAN is ${number.charAt(4)}, the first letter of the holder's surname, and no word of "${(customer || {}).name}" starts with it. Check that the card is the donor's own.`);
  return { type: t.type, label: TAXID.TYPES[t.type], number, shown: TAXID.masked(t.type, number), photo: 'pending', holder: t.type === 'pan' ? RULES.panHolder(number) : '', checks };
}

/* The card's photo moved beside the record. Resolves to false when it
   could not be copied just now: the payment is then not marked filed, and
   the next callback (or the panel's repair action) tries again under the
   same number. A photo that is gone for good (swept unpaid, or an unknown
   token) is said on the record as missing, never retried. */
async function attachTaxId(db, reference, filed, meta, createdAt, orderId) {
  const t = meta && meta.taxId;
  if (!filed.taxId || filed.taxId.photo !== 'pending' || !t) return true;
  const recordRef = db.collection('submissions').doc(reference);
  try {
    const got = await taxIdDoc.attachTo(db, t.token, recordRef, createdAt);
    const change = { 'taxId.photo': got ? 'attached' : 'missing', 'taxId.photoAt': createdAt };
    /* what the card's QR code said, and whether it is the number given and
       the donor's name (lib/aadhaar-qr.js) */
    const read = got && got.read;
    if (read) {
      const RULES = require('../../../assets/field-rules.js');
      const number = String(filed.taxId.number || '');
      const same = read.uid ? read.uid === number : read.last4 === number.slice(-4);
      const name = (filed.fields && filed.fields.name) || '';
      change['taxId.read'] = { kind: read.kind, last4: read.last4, name: read.name || '', full: Boolean(read.uid) };
      change['taxId.cardMatch'] = same ? 'matches' : 'differs';
      if (read.name && !RULES.namesAgree(read.name, name)) {
        change['taxId.checks'] = (filed.taxId.checks || []).concat([`The name on the card's QR code is "${read.name}", and the payment is in the name of "${name}". The 80G receipt goes in the donor's own name, so check that the card is theirs.`]);
      }
    } else if (got) {
      change['taxId.cardMatch'] = filed.taxId.type === 'aadhaar' ? 'unread' : 'by-eye';
    }
    await recordRef.update(change);
    return true;
  } catch (error) {
    console.error('PFA 80G card photo not attached yet', { orderId, reference, message: cleanText(error && error.message, 200) });
    return false;
  }
}

/* A member: one record under PFA-MEM. The number is what the welcome letter
   carries and what the admin register and the track page find the member by. */
async function recordMembership(orderId, transaction, callback, siteUrl, firstSuccess, forwards) {
  const db = getDb();
  const existing = await settledReference(orderId, transaction, 'membershipReference', firstSuccess);
  if (existing) return existing;
  const nowMs = Date.now();
  const { reference, threadId } = await claimReference(orderId, 'membershipReference', (scoped) => S.allocateReference(scoped, 'PFA-MEM', nowMs));
  const createdAt = new Date(nowMs).toISOString();
  const meta = transaction.metadata || {};
  const customer = transaction.customer || {};
  const card = taxIdOf(meta, customer);
  const record = {
    reference,
    kind: 'PFA-MEM',
    kindLabel: S.KIND_LABELS['PFA-MEM'],
    fields: {
      name: customer.name || '',
      mobile: customer.mobile || '',
      email: customer.email || '',
      tier: meta.tierLabel || '',
      kit: Array.isArray(meta.kit) ? meta.kit.join(', ') : '',
      address: meta.address || '', city: meta.city || '', district: meta.district || '', state: meta.state || '', pin: meta.pin || '',
      /* a second number for the courier, and the floor on its own (2 Nov 2026) */
      altMobile: meta.altMobile || '', floor: meta.floor || '',
      /* optional, 1990-05-12 (11 Nov 2026) */
      ...(meta.dob ? { dob: meta.dob } : {}),
      amount: transaction.amount, orderId, bankReference: callback.bankReference || '',
      ...(card ? { [card.type]: card.shown } : {}),
      title: `${meta.tierLabel || 'PFA membership'} - ${customer.name || ''}`.trim()
    },
    ...(card ? { taxId: card } : {}),
    /* the month and day of birth alone, so people can be found by the day */
    ...(meta.dob ? { birthday: PAYMENT.birthdayOf(meta.dob) } : {}),
    /* what the track page checks a number against: without these keys a
       member typing their number and email would be told they did not match */
    contactKeys: S.contactKeysFor({ mobile: customer.mobile, email: customer.email }),
    page: 'get-involved.html',
    status: 'new',
    history: [{ status: 'new', at: createdAt, note: 'Paid; membership active.' }],
    createdAt, updatedAt: createdAt,
    threadId,
    threadSubject: CONFIRM.threadSubject({ kind: 'PFA-MEM', reference }),
    /* The admin register lists submissions ordered by this field, and
       Firestore leaves out of an ordered query every document that lacks
       it: without it a paid membership was on record but never in the
       panel's Submissions list (found 7 Oct 2026). */
    receivedAtMs: nowMs
  };
  const filed = await fileOnce(db, reference, record);
  const carded = await attachTaxId(db, reference, filed, meta, createdAt, orderId);
  /* Started by whichever callback gets here, before the payment is marked
     filed, so a callback that stops in between leaves the copy to the next;
     the mail queue keeps one copy per record (lib/submission-forward.js). */
  forwards.push(FORWARD.forward({ record: filed, siteUrl, mail: caregiverMail, queue: caregiverStore, timeoutMs: RECEIPT_TIMEOUT_MS, db }));
  if (carded) await markFiled(orderId, { membershipReference: reference });
  return reference;
}

/* A colony caregiver application: the record first, then the photograph.

   The record is created before the photograph is attached (8 Oct 2026,
   review B4): a paid application always has its record, even when the
   photograph cannot be copied just then. Such a record carries
   photoPending: true, which the panel shows; the payment is not marked
   filed, so the next callback or the panel's repair action attaches the
   photograph under the same number and clears the flag. */
async function recordCaregiverApplication(orderId, transaction, callback, siteUrl, firstSuccess, forwards) {
  const db = getDb();
  const existing = await settledReference(orderId, transaction, 'applicationReference', firstSuccess);
  if (existing) return existing;

  const nowMs = Date.now();
  const { reference, threadId } = await claimReference(orderId, 'applicationReference', (scoped) => S.allocateReference(scoped, 'PFA-CG', nowMs));
  const createdAt = new Date(nowMs).toISOString();
  const meta = transaction.metadata || {};
  const customer = transaction.customer || {};
  const expectsPhoto = documents.isToken(meta.documents);

  const record = {
    reference,
    kind: 'PFA-CG',
    attachments: 0,
    photoPending: expectsPhoto,
    kindLabel: S.KIND_LABELS['PFA-CG'],
    fields: {
      name: customer.name || '',
      mobile: customer.mobile || '',
      email: customer.email || '',
      /* where the card is posted, door first; the colony on its own (29 Oct 2026) */
      address: meta.address || '',
      /* a second number for the courier, and the floor on its own (2 Nov 2026) */
      altMobile: meta.altMobile || '', floor: meta.floor || '',
      colony: meta.colony || '',
      city: meta.city || '',
      /* printed on the back of the card (lib/caregiver-place.js) */
      district: meta.district || customer.district || '',
      state: meta.state || customer.state || '',
      pin: meta.pin || '',
      title: 'Colony caregiver card application',
      notes: [meta.animals ? `About ${meta.animals} animals.` : '', meta.notes || ''].filter(Boolean).join(' ')
    },
    contactKeys: S.contactKeysFor({ mobile: customer.mobile, email: customer.email }),
    page: 'get-involved.html',
    status: 'new',
    history: [{ status: 'new', at: createdAt }],
    /* The fee is part of the record, so the panel can see it was paid without
       going to the payments register. */
    payment: {
      orderId,
      amount: transaction.amount,
      currency: transaction.currency,
      trackingId: callback.trackingId || '',
      bankReference: callback.bankReference || '',
      paidAt: createdAt
    },
    createdAt,
    receivedAtMs: nowMs,
    threadId,
    threadSubject: CONFIRM.threadSubject({ kind: 'PFA-CG', reference })
  };
  const filed = await fileOnce(db, reference, record);
  /* the same person's earlier caregiver card application, tied as every
     other form is when it arrives (lib/repeat-forms.js; review of 27 Nov 2026) */
  await REPEAT.tie(db, reference, filed);
  const recordRef = db.collection('submissions').doc(reference);

  /* The photograph (1, the face for the card) and an old tab's address proof
     (2), sent before the fee. attachTo copies all of them or none, so a
     failure here leaves the staging copy for the next try. */
  let attached = Number(filed.attachments) || 0;
  let photoPending = expectsPhoto && filed.photoPending !== false;
  if (photoPending) {
    try {
      attached = await documents.attachTo(db, meta.documents, recordRef, createdAt);
      /* Nothing to attach although a photograph was sent: the staging copy
         was swept unpaid, or the token is unknown. Said on the record, since
         no retry can bring it back. */
      await recordRef.update({ attachments: attached, photoPending: false, ...(attached ? {} : { photoMissing: true }) });
      photoPending = false;
    } catch (error) {
      console.error('PFA caregiver application photograph not attached yet', { orderId, reference, message: cleanText(error && error.message, 200) });
    }
  }

  forwards.push(FORWARD.forward({ record: { ...filed, attachments: attached, photoPending }, siteUrl, mail: caregiverMail, queue: caregiverStore, timeoutMs: RECEIPT_TIMEOUT_MS, db }));
  /* PFA's inbox cannot open the panel, so a copy that went without the
     photograph is followed, once the photograph is attached, by a second copy
     carrying it (8 Oct 2026: before, the copy counted as sent and the
     photograph never reached the inbox). */
  if (photoPending && !filed.photoForwardPending) {
    try { await recordRef.update({ photoForwardPending: true }); } catch (error) {
      console.warn('PFA caregiver application: could not note the copy went without its photograph', { reference, message: cleanText(error && error.message, 200) });
    }
  } else if (!photoPending && filed.photoForwardPending && attached > 0) {
    forwards.push(FORWARD.forward({ record: { ...filed, attachments: attached, photoPending: false, followUp: 'photo' }, siteUrl, mail: caregiverMail, queue: caregiverStore, timeoutMs: RECEIPT_TIMEOUT_MS, db })
      .then(async (outcomes) => {
        if ((outcomes || []).some((o) => o && (o.state === 'sent' || o.state === 'queued'))) {
          try { await recordRef.update({ photoForwardPending: false }); } catch (_) { /* the key keeps it to one copy anyway */ }
        }
        return outcomes;
      }));
  }
  if (!photoPending) await markFiled(orderId, { applicationReference: reference });
  return reference;
}

/* A donation, on the callback that made it succeed: one record under
   PFA-DON, so the gift reaches PFA's inbox like every other submission,
   Reply-To the donor, and anything said about it afterwards (an 80G
   certificate, a thank-you, a question) is one conversation in the panel.
   The payment itself stays in the Payments register; this is the case
   file, not a second ledger. Re-entrant like the two above.
   One donation, one number (owner, 21 Nov 2026: "for 1 completed donation
   - 1 number only"): the case is filed under the payment's own number,
   PFA-DON- and eight characters at random, made when the donor pressed Pay
   and already on CCAvenue's page, the email and the receipt. Donations
   filed before keep their PFA-DON-2026-00088 numbers. */
async function recordDonation(orderId, transaction, callback, siteUrl, firstSuccess, forwards) {
  const db = getDb();
  const existing = await settledReference(orderId, transaction, 'donationReference', firstSuccess);
  if (existing) return existing;
  const nowMs = Date.now();
  const { reference, threadId } = await claimReference(orderId, 'donationReference', () => orderId);
  const createdAt = new Date(nowMs).toISOString();
  const meta = transaction.metadata || {};
  const customer = transaction.customer || {};
  const usd = String(transaction.currency || 'inr').toLowerCase() === 'usd';
  /* Given as a gift (donate.html, "Give as a gift"): PFA posts a Certificate
     of Appreciation to the person it is for. Those details come straight
     after the amount, so the copy in PFA's inbox says first what to post
     and where. */
  const gift = meta.gift && meta.gift.to ? meta.gift : null;
  const card = taxIdOf(meta, customer);
  const giftFields = gift ? {
    certificate: 'Post a Certificate of Appreciation, signed by Smt. Maneka Sanjay Gandhi',
    giftTo: gift.to,
    giftAddress: [gift.address, gift.pin].filter(Boolean).join(', '),
    giftEmail: gift.email || ''
  } : {};
  const record = {
    reference,
    kind: 'PFA-DON',
    kindLabel: S.KIND_LABELS['PFA-DON'],
    fields: {
      name: customer.name || '',
      mobile: customer.mobile || '',
      email: customer.email || '',
      amount: `${usd ? 'USD' : 'INR'} ${transaction.amount}`,
      ...giftFields,
      cause: meta.cause || 'Where it is needed most',
      /* optional, 1990-05-12 (11 Nov 2026) */
      ...(meta.dob ? { dob: meta.dob } : {}),
      pan: customer.pan || '',
      ...(customer.aadhaar ? { aadhaar: TAXID.masked('aadhaar', customer.aadhaar) } : {}),
      address: [customer.address, customer.city, customer.district, customer.state, customer.pin].filter(Boolean).filter((v, i, all) => all.indexOf(v) === i).join(', '),
      ...(orderId === reference ? {} : { orderId }), bankReference: callback.bankReference || '',
      title: gift
        ? `Gift of INR ${transaction.amount} for ${gift.to}, from ${customer.name || ''}`.trim()
        : `Donation of ${usd ? 'USD' : 'INR'} ${transaction.amount} - ${customer.name || ''}`.trim()
    },
    ...(gift ? { gift: { to: gift.to, address: gift.address, pin: gift.pin, email: gift.email || '', certificate: 'to post' } } : {}),
    ...(card ? { taxId: card } : {}),
    ...(meta.dob ? { birthday: PAYMENT.birthdayOf(meta.dob) } : {}),
    contactKeys: S.contactKeysFor({ mobile: customer.mobile, email: customer.email }),
    page: 'donate.html',
    status: 'new',
    history: [{ status: 'new', at: createdAt, note: 'Paid.' }],
    payment: {
      orderId, amount: transaction.amount, currency: transaction.currency || 'inr',
      trackingId: callback.trackingId || '', bankReference: callback.bankReference || '', paidAt: createdAt
    },
    createdAt,
    receivedAtMs: nowMs,
    threadId,
    threadSubject: CONFIRM.threadSubject({ kind: 'PFA-DON', reference, fields: { orderId } })
  };
  const filed = await fileOnce(db, reference, record);
  const carded = await attachTaxId(db, reference, filed, meta, createdAt, orderId);
  forwards.push(FORWARD.forward({ record: filed, siteUrl, mail: caregiverMail, queue: caregiverStore, timeoutMs: RECEIPT_TIMEOUT_MS, db }));
  if (carded) await markFiled(orderId, { donationReference: reference });
  return reference;
}

const RECEIPT_TIMEOUT_MS = 2500;

/* The letter each paid flow is confirmed in, and what the page calls it. A
   paid colony caregiver application sent nothing at all until v1.354: the fee
   cleared, a number was minted, and the only record the applicant left with
   was the page. */
const RECEIPT_TEMPLATES = {
  donate: 'payment_received',
  membership: 'membership_welcome',
  'caregiver-application': 'caregiver_application_received'
};
const RECEIPT_ITEMS = {
  donate: 'A receipt',
  membership: 'Your welcome letter',
  'caregiver-application': ''
};

/* The receipt and the copy to the inbox, side by side; the copy never
   fails the page. */
async function sendReceiptBeside(forwards, ...args) {
  const [receipt] = await Promise.all([sendReceipt(...args)].concat(forwards.map((f) => Promise.resolve(f).catch(() => null))));
  return receipt;
}

/* The page a donor or member gives the PAN or Aadhaar on, for the 80G
   receipt, after paying (lib/routes/payment/tax-receipt.js). */
function taxUrlFor(siteUrl, transaction, orderId) {
  const t = transaction || {};
  if (!['donate', 'membership'].includes(t.type) || String(t.currency || 'inr').toLowerCase() !== 'inr') return '';
  /* only on ₹5000 or more (owner, 22 Dec 2026: "pan aadhar thing should
     show only for 5k and above . everywhere"): no button on the thank-you
     page and no line in the email below it (lib/tax-id.js needed) */
  if (!TAXID.needed(t.amount, t.currency)) return '';
  if (t.taxIdGiven || (t.customer || {}).pan || (t.customer || {}).aadhaar || !RECEIPT.KEY.test(String(t.receiptKey || ''))) return '';
  const base = cleanText(siteUrl, 200).replace(/\/+$/, '');
  return `${base}/tax-receipt.html#o=${encodeURIComponent(orderId)}&k=${encodeURIComponent(t.receiptKey)}`;
}

/* Sends the confirmation for a paid flow, once, and says what happened to it:
   { state: sent | queued | unsent | none, to }. The row goes on the outbound
   queue first, so a provider that is down at the moment of the callback costs
   a delay, not the email. */
async function sendReceipt(orderId, transaction, callback, firstSuccess, siteUrl) {
  const customer = transaction.customer || {};
  const to = cleanText(customer.email, 160).toLowerCase();
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(to)) return { sent: false, reason: 'NO_EMAIL', state: 'none', to: '' };
  if (!caregiverMail.isConfigured()) return { sent: false, reason: 'MAIL_NOT_CONFIGURED', state: 'unsent', to };
  /* A redelivered callback is not a second payment; the record says whether
     the receipt already went. firstSuccess covers the race where two
     callbacks land before either has written receiptSentAt. */
  if (transaction.receiptSentAt) return { sent: false, reason: 'ALREADY_SENT', state: 'sent', to };
  if (!firstSuccess) {
    const fresh = await getTransaction(orderId);
    if (fresh && fresh.receiptSentAt) return { sent: false, reason: 'ALREADY_SENT', state: 'sent', to };
  }
  const payload = receiptPayload(orderId, transaction, callback, siteUrl);
  const template = RECEIPT_TEMPLATES[transaction.type] || 'payment_received';
  const outcome = await CONFIRM.send({
    to, template, payload,
    dedupeKey: `${template}:${orderId}`,
    mail: caregiverMail,
    queue: caregiverStore,
    timeoutMs: RECEIPT_TIMEOUT_MS
  });
  if (outcome.state === 'sent') {
    await getDb().collection('transactions').doc(orderId).update({
      receiptSentAt: new Date().toISOString(),
      receiptProviderId: cleanText(outcome.providerId, 120) || null
    });
  }
  return { sent: outcome.state === 'sent', state: outcome.state, to };
}

/* The letter a paid flow is confirmed in, as it was sent: built the same
   way for the bank's callback above and for a receipt asked for again
   (lib/routes/assistant/receipt.js), so the two can never differ. */
function receiptPayload(orderId, transaction, callback, siteUrl) {
  const customer = transaction.customer || {};
  const metadata = transaction.metadata || {};
  const destination = metadata.destination || {};
  const payload = {
    type: transaction.type,
    name: cleanText(customer.name, 120),
    orderId,
    amount: transaction.amount,
    currency: transaction.currency || 'inr',
    paidAt: (callback && callback.paidAt) || new Date().toISOString(),
    bankReference: callback.bankReference || '',
    cause: transaction.type === 'donate' ? cleanText(metadata.cause, 120) : '',
    /* a monthly donation: this is its first month */
    monthly: transaction.type === 'donate' && metadata.frequency === 'monthly',
    /* a gift: who the certificate is for, and where it is posted */
    giftTo: transaction.type === 'donate' && metadata.gift ? cleanText(metadata.gift.to, 120) : '',
    giftAddress: transaction.type === 'donate' && metadata.gift ? [cleanText(metadata.gift.address, 300), cleanText(metadata.gift.pin, 6)].filter(Boolean).join(', ') : '',
    pan: cleanText(customer.pan, 12) || (customer.aadhaar ? TAXID.masked('aadhaar', cleanText(customer.aadhaar, 14)) : ''),
    items: Array.isArray(metadata.items) ? metadata.items.map((i) => `${i.name} × ${i.quantity}`).join(', ') : '',
    destination: [destination.locality, destination.district, destination.state].filter(Boolean).join(', '),
    /* for a member: the tier, the kit, the number, and where the letter's links go */
    tierLabel: cleanText(metadata.tierLabel, 60),
    kit: Array.isArray(metadata.kit) ? metadata.kit.map((k) => cleanText(k, 80)).filter(Boolean) : [],
    memberId: cleanText(transaction.membershipReference, 40),
    /* the state member number, when it has been given */
    memberNo: cleanText(transaction.memberNo, 24),
    /* for a caregiver applicant: the application number and the colony */
    applicationRef: cleanText(transaction.applicationReference, 40),
    /* the conversation the letter opens (lib/mail-thread.js) */
    reference: cleanText(transaction.membershipReference || transaction.applicationReference || transaction.donationReference, 40),
    threadId: cleanText(transaction.threadId, 12),
    colony: transaction.type === 'caregiver-application' ? [cleanText(metadata.colony || metadata.address, 160), cleanText(metadata.city, 80)].filter(Boolean).join(', ') : '',
    siteUrl: cleanText(siteUrl, 200).replace(/\/+$/, ''),
    /* a donor's receipt, as a PDF in PFA's own type */
    receiptUrl: transaction.type === 'donate' && transaction.receiptKey ? RECEIPT.urlFor(cleanText(siteUrl, 200), orderId, transaction.receiptKey) : '',
    /* where the PAN or Aadhaar for the 80G receipt is given, after paying
       (owner, 10 Nov 2026); rupees only, and not once it is on record */
    taxUrl: taxUrlFor(siteUrl, transaction, orderId)
  };
  return payload;
}

/* A member's return from CCAvenue. The generic page below is a receipt; a
   member has joined something, so this is a welcome first and a receipt
   second: the name, the number large, what the membership sends, the three
   stages the card and kit go through, whether the letter went, and the
   receipt rows last. Same shell as the receipt - paper, the mark, no
   script - so the two feel like one site. Only reached on success; every
   other outcome keeps the receipt's wording, which already says what to do. */
function renderMembershipWelcome(response, baseUrl, transaction, result, memberRef, mailNote) {
  const customer = transaction.customer || {};
  const metadata = transaction.metadata || {};
  const first = cleanText(customer.name, 120).split(/\s+/)[0] || '';
  const tier = cleanText(metadata.tierLabel, 60) || 'PFA membership';
  const kit = Array.isArray(metadata.kit) ? metadata.kit.filter(Boolean) : [];
  const reference = memberRef || transaction.orderId;
  const number = cleanText(transaction.memberNo, 24) || reference;
  const track = `${baseUrl}/track.html#ref=${encodeURIComponent(reference)}`;
  const stages = ['Paid', 'Your photograph', 'Card by courier'].map((label, i) =>
    `<li class="${i === 0 ? 'done' : ''}"><span>${i + 1}</span>${escapeHtml(label)}</li>`).join('');
  const rows = [row('Membership', tier), row('Amount', money(transaction.amount, transaction.currency || 'INR')),
    row('PFA transaction ID', transaction.orderId), row('CCAvenue tracking ID', result.trackingId), row('Bank reference', result.bankReference)].join('');
  response.statusCode = 200;
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  response.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'");
  response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Welcome to People for Animals | PFA</title><style>*{box-sizing:border-box}@font-face{font-family:Marcellus;src:url(/fonts/marcellus-latin.woff2) format("woff2");font-display:swap}body{margin:0;background:#fff;color:#111;font-family:Helvetica Neue,Helvetica,Arial,sans-serif}h1{font-family:Marcellus,Georgia,serif;font-weight:400;letter-spacing:.01em;text-transform:uppercase}.wrap{min-height:100vh;display:grid;place-items:center;padding:24px}.card{width:min(720px,100%);border:1px solid #d9d9d9;padding:40px}.logo{width:190px;max-width:58%;height:auto;margin-bottom:34px}.eyebrow{margin:0;font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#6b6b6b}h1{font-size:40px;line-height:1.04;margin:12px 0 16px}p{font-size:16px;line-height:1.6;color:#444;margin:0}.number{margin:30px 0 0;padding:22px 0;border-top:2px solid #111;border-bottom:2px solid #111;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:8px 24px}.number span{font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#6b6b6b}.number strong{font-size:26px;letter-spacing:.04em;overflow-wrap:anywhere}.kit{margin:22px 0 0;padding:0 0 0 18px;font-size:15px;line-height:1.7;color:#333}.stages{list-style:none;margin:26px 0 0;padding:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.stages li{border:1px solid #d9d9d9;padding:14px;font-size:13px;font-weight:700;line-height:1.3}.stages li span{display:block;font-size:11px;color:#6b6b6b;margin-bottom:6px}.stages li.done{background:#111;color:#fff;border-color:#111}.stages li.done span{color:#bbb}.mail{margin:24px 0 0;padding:16px 18px;border:1px solid #111}.mail p{margin:0 0 6px;font-size:15px;line-height:1.55;color:#333}.mail strong{color:#111;overflow-wrap:anywhere}.mail .mail__title{font-size:20px;font-weight:800;color:#111;margin-bottom:8px}.mail .mail__ask{margin:12px 0 0;font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#6b6b6b}.mail ol{list-style:decimal;margin:6px 0 0;padding-left:20px;font-size:14px;line-height:1.6;color:#444}.mail li{margin:3px 0}.details{margin:30px 0 0;border-top:1px solid #ddd}.row{display:flex;justify-content:space-between;gap:24px;padding:12px 0;border-bottom:1px solid #ddd;font-size:14px}.row span{color:#666}.row strong{text-align:right;overflow-wrap:anywhere}.actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:28px}.btn{display:inline-block;text-decoration:none;padding:14px 18px;font-weight:700;border:1px solid #111;font-size:14px}.dark{background:#111;color:#fff}.light{background:#fff;color:#111}.fine{margin:26px 0 0;font-size:12px;line-height:1.6;color:#6b6b6b}@media(max-width:560px){.card{padding:26px}h1{font-size:32px}.stages{grid-template-columns:1fr}.row{display:block}.row strong{display:block;text-align:left;margin-top:6px}}</style></head><body><main class="wrap"><section class="card"><img class="logo" src="/img/logo.png" alt="People for Animals"><p class="eyebrow">Payment successful</p><h1>${escapeHtml(first ? `Welcome, ${first}.` : 'Welcome.')}</h1><p>Your ${escapeHtml(tier.toLowerCase())} of People for Animals is active from today. Every member is an active working member: someone PFA can call on when an animal nearby needs help, and someone who can call on PFA.</p><div class="number"><span>Member number</span><strong>${escapeHtml(number)}</strong></div>${number !== reference ? `<p style="margin-top:10px;font-size:13px;color:#6b6b6b">Membership reference ${escapeHtml(reference)}: use it to follow your card.</p>` : ''}${kit.length ? `<p class="eyebrow" style="margin-top:24px">On its way to you</p><ul class="kit">${kit.map((k) => `<li>${escapeHtml(k)}</li>`).join('')}</ul><p style="margin-top:10px;font-size:14px">PFA will email you a private link to send your photograph for the membership card. Your printed card then comes to you by courier, with your kit, in 20 to 25 days.</p>` : `<p style="margin-top:22px;font-size:14px">PFA will email you a private link to send your photograph for the membership card. Your printed card then comes to you by courier in 20 to 25 days.</p>`}<ol class="stages">${stages}</ol>${mailNote || ''}<div class="details">${rows}</div><div class="actions"><a class="btn dark" href="${escapeHtml(track)}">Follow your card and kit</a><a class="btn light" href="${escapeHtml(baseUrl)}/units.html">Find your nearest unit</a><a class="btn light" href="${escapeHtml(baseUrl)}/index.html">PFA home</a></div><p class="fine">People for Animals is a registered trust; membership payments are eligible for exemption under Section 80G of the Income Tax Act, 1961. Quote the member number in any message about your membership. PFA does not receive or store card, bank or UPI details; the payment was taken by CCAvenue.</p></section></main></body></html>`);
}

function renderResult(response, baseUrl, transaction, result, memberId, caregiver, applicationRef, receiptTo, mailNote) {
  const success = result.status === 'success';
  const pending = result.status === 'pending' || result.status === 'initiated' || result.status === 'awaited';
  const typeLabels = { donate: 'Donation', send: 'Give/Send order',
    caregiver: 'Colony Caregiver Card shipping',
    'caregiver-application': 'Colony caregiver application',
    membership: 'PFA membership' };
  const typeLabel = typeLabels[transaction.type] || 'Payment';
  const title = success
    ? `${typeLabel} successful`
    : pending
      ? 'Payment is being confirmed'
      : result.status === 'aborted' || result.status === 'cancelled'
        ? 'Payment was cancelled'
        : 'Payment was not completed';
  const message = success
    ? transaction.type === 'membership'
      ? 'Welcome to People for Animals. Keep the member number below: it is yours from today, and your card and kit follow in 20 to 25 days.'
    : transaction.type === 'caregiver-application'
      ? 'Your application is in. Keep the application number below: a named person at PFA reads every application and decides, and you can follow it with that number. The card is not issued on the spot.'
    : transaction.type === 'caregiver'
        ? 'The fee for printing and posting your Colony Caregiver Card is paid. The printed card is queued, and it will be posted to the address on record.'
      : 'Thank you for supporting People for Animals. Keep the PFA transaction ID for your records.'
    : pending
      ? 'CCAvenue has not returned a final result yet. Keep the PFA transaction ID and check your payment account before trying again.'
      : 'No successful payment was recorded. Check the message below before trying again.';
  const accent = success ? 'success' : pending ? 'pending' : 'failure';
  const nonce = crypto.randomBytes(18).toString('base64');
  const metadata = displayMetadata(transaction);
  /* The card already exists and is already on this device; the only thing the
     browser learns here is that a printed copy is now on its way. */
  const caregiverScript = success && transaction.type === 'caregiver' && caregiver.cardId
    ? `<script nonce="${nonce}">(function(){try{var held=JSON.parse(localStorage.getItem('pfa_caregiver')||'null');if(held&&held.cardId===${safeJson(caregiver.cardId)}){held.printed=true;held.trackingId=${safeJson(caregiver.trackingId || '')};localStorage.setItem('pfa_caregiver',JSON.stringify(held))}}catch(e){}})();</script>`
    : '';

  /* No card link. A caregiver card is issued from the admin panel, and there is
     no end-user page that shows one. The applicant leaves with a number. */
  const isCaregiver = transaction.type === 'caregiver' || transaction.type === 'caregiver-application';
  const action = `<a class="btn dark" href="${escapeHtml(baseUrl)}/${isCaregiver ? 'get-involved.html#caregiver' : transaction.type === 'membership' ? 'get-involved.html#membership' : 'donate.html'}">Return to PFA</a>`;

  response.statusCode = 200;
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  response.setHeader('Content-Security-Policy', `default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'`);
  response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} | PFA</title><style>*{box-sizing:border-box}@font-face{font-family:Marcellus;src:url(/fonts/marcellus-latin.woff2) format("woff2");font-display:swap}body{margin:0;background:#fff;color:#111;font-family:Helvetica Neue,Helvetica,Arial,sans-serif}h1{font-family:Marcellus,Georgia,serif;font-weight:400;letter-spacing:.01em;text-transform:uppercase}.wrap{min-height:100vh;display:grid;place-items:center;padding:24px}.card{width:min(680px,100%);border:1px solid #d9d9d9;padding:36px}.logo{width:190px;max-width:58%;height:auto;margin-bottom:34px}.mark{width:52px;height:52px;display:grid;place-items:center;border:2px solid #111;border-radius:50%;font-size:25px;font-weight:800;margin-bottom:22px}.success .mark{border-color:#16794b;color:#16794b}.failure .mark{border-color:#b42318;color:#b42318}.pending .mark{border-color:#8a6200;color:#8a6200}h1{font-size:36px;line-height:1.06;margin:0 0 14px}p{font-size:17px;line-height:1.55;color:#555;margin:0}.details{margin:28px 0;border-top:1px solid #ddd}.row{display:flex;justify-content:space-between;gap:24px;padding:14px 0;border-bottom:1px solid #ddd}.row span{color:#666}.row strong{text-align:right;overflow-wrap:anywhere}.reason{margin-top:18px;padding:14px;border:1px solid #e3c1bd;background:#fff8f7;color:#7a271a;line-height:1.45}.mail{margin:0 0 6px;padding:16px 18px;border:1px solid #111}.mail p{margin:0 0 6px;font-size:15px;line-height:1.55;color:#333}.mail strong{color:#111;overflow-wrap:anywhere}.mail .mail__title{font-size:20px;font-weight:800;color:#111;margin-bottom:8px}.mail .mail__ask{margin:12px 0 0;font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#6b6b6b}.mail ol{list-style:decimal;margin:6px 0 0;padding-left:20px;font-size:14px;line-height:1.6;color:#444}.mail li{margin:3px 0}.actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:28px}.btn{display:inline-block;text-decoration:none;padding:14px 18px;font-weight:700;border:1px solid #111}.dark{background:#111;color:#fff}.light{background:#fff;color:#111}@media(max-width:560px){.card{padding:25px}.row{display:block}.row strong{display:block;text-align:left;margin-top:6px}h1{font-size:31px}}</style></head><body><main class="wrap"><section class="card ${accent}"><img class="logo" src="/img/logo.png" alt="People for Animals"><div class="mark" aria-hidden="true">${success ? '✓' : pending ? '…' : '!'}</div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p><div class="details">${success && applicationRef ? row(transaction.type === 'membership' ? 'Member number' : 'Application number', applicationRef) : ''}${row('PFA transaction ID', transaction.orderId)}${success && memberId ? row('Permanent Member ID', memberId) : ''}${success && caregiver.cardId ? row('Colony Caregiver Card number', caregiver.cardId) : ''}${success && caregiver.trackingId ? row('Delivery tracking ID', caregiver.trackingId) : ''}${row('Amount', money(transaction.amount, transaction.currency || 'INR'))}${row('CCAvenue tracking ID', result.trackingId)}${row('Bank reference', result.bankReference)}${metadata.first}${metadata.second}${metadata.third}${row('Status', success ? 'Success' : result.rawStatus)}</div>${success && mailNote ? mailNote : ''}${!success && result.failureMessage ? `<div class="reason"><strong>Payment message:</strong> ${escapeHtml(result.failureMessage)}</div>` : ''}<div class="actions">${action}<a class="btn light" href="${escapeHtml(baseUrl)}/index.html">PFA home</a></div></section></main>${caregiverScript}</body></html>`);
}

/* A donation the bank has confirmed: the thank-you (owner, 31 Oct 2026: "let
   the transition happen once the donation is successful and ensure it shows
   up with the thank you message post pg confirmation"). This page is drawn
   only here, after CCAvenue's answer has been checked against the stored
   transaction (merchant, amount, currency) and settled as success, so the
   smile is never shown for a payment that did not go through. The dog on
   donate.html (img/donate-dog.webp: the two halves, before and after) turns
   to its smile by CSS alone a moment after the page opens, the page's own
   type (Marcellus for the heading, Helvetica for the words, as every other page; 3 Nov 2026) and ink on white, then the receipt as a PDF
   (lib/routes/payment/receipt.js) and the details to keep. No script. */
function renderDonationThanks(response, baseUrl, transaction, result, reference, receiptKey, mailNote) {
  const site = escapeHtml(baseUrl);
  const meta = transaction.metadata || {};
  const gift = meta.gift && meta.gift.to ? cleanText(meta.gift.to, 120) : '';
  const first = cleanText((transaction.customer || {}).name, 120).split(/\s+/)[0] || '';
  const amount = money(transaction.amount, String(transaction.currency || 'INR').toUpperCase());
  const receiptUrl = receiptKey ? RECEIPT.urlFor('', transaction.orderId, receiptKey) : '';
  const details = [
    row('Receipt number', reference),
    transaction.orderId === reference ? '' : row('PFA transaction ID', transaction.orderId),
    row('Amount', amount),
    meta.frequency === 'monthly' ? row('Every month', 'This is the first month. The same amount is given each month from next month; reply to the receipt email any time to stop it.') : '',
    gift ? row('A gift for', gift) : '',
    gift ? row('Their certificate', `A Certificate of Appreciation signed by Smt. Maneka Sanjay Gandhi, posted to ${[meta.gift.address, meta.gift.pin].filter(Boolean).join(', ')}`) : '',
    row('Towards', meta.cause || 'Where it is needed most'),
    row('Bank reference', result.bankReference),
    row('CCAvenue tracking ID', result.trackingId)
  ].join('');
  const download = receiptUrl
    ? `<a class="btn dark" href="${escapeHtml(receiptUrl)}" download>Download your receipt (PDF)<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2v9M4 7.5 8 11.5 12 7.5M3 14h10"/></svg></a>`
    : '';
  const lead = `${first ? `${escapeHtml(first)}, your` : 'Your'} ${gift ? 'gift' : meta.frequency === 'monthly' ? 'first monthly donation' : 'donation'} of ${escapeHtml(amount)} has reached People for Animals.`;
  /* the 80G receipt: the PAN or Aadhaar is given after paying (10 Nov 2026) */
  const taxUrl = taxUrlFor('', { ...transaction, receiptKey }, transaction.orderId);
  const tax = taxUrl ? `<a class="btn light" href="${escapeHtml(taxUrl)}">Add PAN or Aadhaar for 80G</a>` : '';
  response.statusCode = 200;
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  response.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; font-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Donation successful. Thank you | PFA</title><style>
@font-face{font-family:Marcellus;src:url(/fonts/marcellus-latin.woff2) format("woff2");font-display:swap}
*{box-sizing:border-box}html,body{margin:0}body{background:#fff;color:#111;font-family:Helvetica Neue,Helvetica,Arial,sans-serif;font-weight:400;-webkit-font-smoothing:antialiased}
.ty{display:grid;grid-template-columns:minmax(0,.9fr) minmax(0,1.1fr);min-height:100vh}
.ty__side{position:sticky;top:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:48px 32px;background:#f4f3f0;animation:warm 1.8s ease 1s forwards}
@keyframes warm{to{background:#eae9db}}
.dog{position:relative;height:min(62vh,600px);width:auto;max-width:100%;aspect-ratio:425/640;overflow:hidden;background:#d8d6d0}
.dog i{position:absolute;inset:0;background:url(/img/donate-dog.webp) no-repeat;background-size:200% 100%}
.dog .was{background-position:left center;animation:fade 1.7s cubic-bezier(.22,1,.36,1) 1s forwards}
.dog .now{background-position:right center;opacity:0;animation:show 1.7s cubic-bezier(.22,1,.36,1) 1s forwards}
@keyframes fade{to{opacity:0;transform:scale(1.025)}}@keyframes show{to{opacity:1;transform:scale(1.025)}}
.cap{position:relative;min-height:1.4em;width:100%;max-width:360px;text-align:center;font-size:13px;letter-spacing:.025em;color:#756c60}
.cap span{display:block}.cap span+span{position:absolute;inset:0;opacity:0;animation:show 1.2s ease 1.6s forwards}.cap span:first-child{animation:out 1s ease 1.2s forwards}
@keyframes out{to{opacity:0}}
.ty__main{display:flex;flex-direction:column;justify-content:center;padding:56px clamp(24px,6vw,88px);max-width:760px}
.logo{width:150px;height:auto;margin:0 0 40px}
.kicker{margin:0 0 14px;font-family:Marcellus,Georgia,serif;font-size:12px;letter-spacing:.22em;text-transform:uppercase;color:#6b6b6b}
h1{margin:0 0 16px;font-family:Marcellus,Georgia,serif;font-weight:400;font-size:clamp(40px,5.2vw,72px);line-height:1.02;text-transform:uppercase;letter-spacing:.01em}
.lead{margin:0;font-size:clamp(19px,1.7vw,23px);line-height:1.5;color:#333}
.lead b{color:#111;font-weight:700}
.acts{display:flex;flex-wrap:wrap;gap:10px;margin:30px 0 8px}
.btn{display:inline-flex;align-items:center;gap:10px;min-height:48px;padding:13px 20px;font-family:Marcellus,Georgia,serif;font-size:13px;letter-spacing:.12em;text-transform:uppercase;text-decoration:none;border:1px solid #111}
.dark{background:#111;color:#fff}.light{background:#fff;color:#111}
.btn:focus-visible{outline:2px solid #111;outline-offset:3px}
.details{margin:30px 0 0;border-top:1px solid #111}
.row{display:flex;justify-content:space-between;align-items:baseline;gap:24px;padding:12px 0;border-bottom:1px solid #e2e0dc}
.row span{flex:none;font-family:Marcellus,Georgia,serif;font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#6b6b6b}
.row strong{font-weight:500;font-size:16px;text-align:right;overflow-wrap:anywhere}
.mail{margin:26px 0 0;padding:16px 18px;border:1px solid #111}.mail p{margin:0 0 6px;font-size:16px;line-height:1.5;color:#333}.mail strong{color:#111;font-weight:500;overflow-wrap:anywhere}.mail .mail__title{font-family:Marcellus,Georgia,serif;font-size:18px;text-transform:uppercase;letter-spacing:.04em;color:#111;margin-bottom:8px}.mail .mail__ask{margin:12px 0 0;font-family:Marcellus,Georgia,serif;font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#6b6b6b}.mail ol{margin:6px 0 0;padding-left:20px;font-size:15px;line-height:1.6;color:#444}
.fine{margin:22px 0 0;font-size:14px;line-height:1.55;color:#6b6b6b}
.more{margin-top:26px;display:flex;flex-wrap:wrap;gap:10px 22px}
.more a{font-family:Marcellus,Georgia,serif;font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:#111;text-decoration:none;border-bottom:1px solid #111;padding-bottom:3px}
@media (max-width:860px){.ty{grid-template-columns:1fr;min-height:0}.ty__side{position:static;height:auto;padding:28px 16px 22px;gap:12px}.dog{height:clamp(220px,62vw,380px)}.ty__main{padding:32px 16px 48px}.logo{width:120px;margin-bottom:28px}.row{display:block}.row strong{display:block;text-align:left;margin-top:4px}.btn{width:100%;justify-content:center}}
@media (prefers-reduced-motion:reduce){.ty__side{animation:none;background:#eae9db}.dog .was,.cap span:first-child{animation:none;opacity:0}.dog .now,.cap span+span{animation:none;opacity:1}}
</style></head><body><main class="ty"><aside class="ty__side" aria-label="The dog from the donate page, smiling now"><div class="dog" role="img" aria-label="A dog, now smiling"><i class="was"></i><i class="now"></i></div><p class="cap"><span>A little kindness. A whole new day.</span><span>You made a little more happiness possible.</span></p></aside><section class="ty__main"><img class="logo" src="/img/mail/logo-ink.png" alt="People for Animals" width="924" height="316"><p class="kicker">Thank you</p><h1>You made their day.</h1><p class="lead">${lead} <b>Thank you for standing with animals.</b></p><div class="acts">${download}${tax}</div>${mailNote || ''}<div class="details">${details}</div>${String(transaction.currency || 'INR').toUpperCase() === 'USD' ? '' : `<p class="fine">Donations to People for Animals are eligible for tax deduction under Section 80G. ${tax ? 'Need the 80G tax receipt? Add your PAN or Aadhaar above; the link is in your receipt email too.' : 'For the 80G certificate, write to PFA quoting the PFA transaction ID.'}</p>`}<div class="more"><a href="${site}/index.html">Back to PFA</a><a href="${site}/wall.html">Watch the wall</a><a href="${site}/donate.html">Give again</a></div></section></main></body></html>`);
}

/* Every prefix lib/pfa-ccavenue-flow.js can mint, including a member's: a
   prefix missing here is a payment that succeeds at CCAvenue and is thrown
   out on the way back, with no record and no letter. */
const ORDER_ID = /^PFA-(?:DON|SND|CAR|CGA|MEM)-[A-Z0-9]{8}$/;
/* 'send' takes no new orders since v1.300, but a food order paid before the
   removal still deserves its settlement: the callback for a stored send
   transaction is honoured with the generic receipt. Only the rails are gone,
   not the ledger. */
const TYPES = ['donate', 'send', 'caregiver', 'caregiver-application', 'membership'];

/* What CCAvenue said, written to the log before anything else is done with
   it (8 Oct 2026, review D3). A Firestore outage during a callback used to
   leave a real payment with no trace at all: the transaction stayed
   'initiated', no event was written, and the log said only "UNAVAILABLE".
   console.error, so it is kept wherever errors are kept. */
function logAnswer(source, data) {
  const d = data || {};
  /* one string, so no log transport can flatten it to [object Object] */
  console.error(`PFA CCAvenue answer received ${JSON.stringify({
    source,
    order_id: cleanText(d.order_id, 80),
    order_status: cleanText(d.order_status, 40),
    amount: cleanText(d.amount, 20),
    currency: cleanText(d.currency, 10),
    tracking_id: cleanText(d.tracking_id, 100),
    bank_ref_no: cleanText(d.bank_ref_no, 100),
    failure_message: cleanText(d.failure_message || d.status_message, 240)
  })}`);
}

/* Everything a successful payment sets in motion: its record, its letter,
   its parcel. Each step is safe to run again, so this runs on every success
   callback, on the panel's status check and on its repair action alike. */
async function fileSuccess({ orderId, transaction, updated, callback, baseUrl }) {
  const firstSuccess = updated.firstSuccess === true;
  /* A paid application becomes a record with a number the applicant can
     track. No card is issued here: a named person at PFA reads it and moves
     it through the stages. */
  let applicationRef = '';
  let donationRef = '';
  /* The copy to PFA's inbox is started by whichever record is opened and
     awaited beside the receipt below, so a mail provider that hangs costs
     the page one wait, not two. */
  const forwards = [];
  /* the member's state member number (lib/member-numbers.js): given once,
     right after the record; a record that cannot be numbered yet (no state,
     or a PIN not in it) is held for PFA and numbered when put right, and the
     page and letter then carry the membership reference meanwhile */
  let memberNo = '';
  if (transaction.type === 'membership') {
    try {
      applicationRef = await recordMembership(orderId, transaction, callback, baseUrl, firstSuccess, forwards);
    } catch (error) {
      console.error('PFA membership record failed', { orderId, message: error && error.message });
    }
    if (applicationRef) {
      try {
        const given = await require('../admin/case').giveMemberNumber(getDb(), applicationRef);
        memberNo = given.ok ? given.number.label : '';
      } catch (error) {
        console.error('PFA member number not given', { orderId, message: cleanText(error && error.message, 200) });
      }
    }
  }
  if (transaction.type === 'caregiver-application') {
    try {
      applicationRef = await recordCaregiverApplication(orderId, transaction, callback, baseUrl, firstSuccess, forwards);
    } catch (error) {
      console.error('PFA caregiver application record failed', { orderId, message: error && error.message });
    }
    /* the caregiver's state number, given now, not when the card is issued
       (owner, 4 Nov 2026: "system has to gen caregiver a cg number for each
       person"); if it cannot be given now, the email worker's next run and
       opening the register give it */
    if (applicationRef) {
      try {
        await require('../admin/case').giveCaregiverNumber(getDb(), applicationRef, { by: 'website' });
      } catch (error) {
        console.error('PFA caregiver number not given', { orderId, message: cleanText(error && error.message, 200) });
      }
    }
  }
  if (transaction.type === 'donate') {
    try {
      donationRef = await recordDonation(orderId, transaction, callback, baseUrl, firstSuccess, forwards);
    } catch (error) {
      console.error('PFA donation record failed', { orderId, message: error && error.message });
    }
  }
  /* The key the donor's PDF receipt is reached with (lib/donation-receipt.js,
     owner, 31 Oct 2026: "hope donation receipt can be downloaded - pdf in pfa
     template!"). Given once and kept, so the page and the email carry the
     same link. A failure here costs the link, never the payment. A member
     is given one too: it opens tax-receipt.html, where the PAN or Aadhaar
     for the 80G receipt is given after paying (owner, 10 Nov 2026). */
  let receiptKey = '';
  if (transaction.type === 'donate' || transaction.type === 'membership') {
    try {
      receiptKey = (await RECEIPT.keyFor(getDb(), orderId)).key;
    } catch (error) {
      console.error('PFA donation receipt key not given', { orderId, message: cleanText(error && error.message, 200) });
    }
  }
  /* the record carries the thread the receipt must open */
  let threadId = transaction.threadId || '';
  if ((applicationRef || donationRef) && !threadId) {
    try { const again = await getTransaction(orderId); threadId = (again && again.threadId) || ''; } catch (_) { threadId = ''; }
  }

  /* The confirmation: a donor's receipt, a member's welcome letter, a
     caregiver applicant's application number. Sent once, on the callback
     that made the payment succeed, and recorded on the transaction so a
     redelivered callback or a refreshed page never sends a second. A slow or
     unset mail provider is not allowed to hold up the page the person is
     waiting on, and that page says what happened to the email. */
  let receipt = { state: 'none', to: '' };
  const confirmed = Boolean(RECEIPT_TEMPLATES[transaction.type]);
  if (confirmed) {
    try {
      receipt = await sendReceiptBeside(forwards, orderId, {
        ...transaction, ...updated,
        membershipReference: transaction.type === 'membership' ? (applicationRef || transaction.membershipReference) : transaction.membershipReference,
        memberNo,
        applicationReference: transaction.type === 'caregiver-application' ? (applicationRef || transaction.applicationReference) : transaction.applicationReference,
        donationReference: transaction.type === 'donate' ? (donationRef || transaction.donationReference) : transaction.donationReference,
        receiptKey: receiptKey || transaction.receiptKey || '',
        threadId
      }, callback, firstSuccess, baseUrl);
    } catch (mailError) {
      console.error('PFA payment receipt not sent', { orderId, message: cleanText(mailError && mailError.message, 200) });
      receipt = { state: 'unsent', to: cleanText((transaction.customer || {}).email, 160).toLowerCase() };
    }
  }
  if (!confirmed && forwards.length) await Promise.all(forwards.map((f) => Promise.resolve(f).catch(() => null)));

  /* A verified shipping payment opens the parcel record. Re-entrant, because
     CCAvenue can and does deliver the same callback more than once. */
  let caregiver = { cardId: '', trackingId: '' };
  if (transaction.type === 'caregiver') {
    try {
      const recorded = await caregiverStore.recordPaidShipping({
        orderId,
        payment: {
          orderId,
          trackingId: callback.trackingId,
          bankReference: callback.bankReference,
          paymentMode: callback.paymentMode,
          rawStatus: callback.rawStatus,
          amount: transaction.amount
        }
      });

      caregiver = {
        cardId: recorded.card.cardId,
        trackingId: recorded.shipment ? recorded.shipment.trackingId : ''
      };

      if (!recorded.alreadyRecorded && recorded.card.email) {
        const cardUrl = `${baseUrl}/caregiver-card.html?id=${encodeURIComponent(recorded.card.cardId)}`;
        const payload = {
          cardId: recorded.card.cardId,
          trackingId: caregiver.trackingId,
          amount: transaction.amount,
          paymentReference: callback.trackingId || orderId,
          cardUrl
        };
        const configured = caregiverMail.isConfigured();
        const queued = await caregiverStore.queueEmail({
          template: 'shipping_paid',
          to: recorded.card.email,
          dedupeKey: `shipping_paid:${orderId}`,
          claim: configured ? 'payment' : undefined,
          payload
        });
        if (queued.created && configured) {
          try {
            const sent = await caregiverMail.deliver({ to: recorded.card.email, template: 'shipping_paid', payload });
            await caregiverStore.recordEmailResult({ emailId: queued.emailId, claimToken: queued.claimToken, ok: true, providerId: sent.providerId });
          } catch (mailError) {
            await caregiverStore.recordEmailResult({ emailId: queued.emailId, claimToken: queued.claimToken, ok: false, error: mailError });
          }
        }
      }
      /* and the payments inboxes are told, as of every other payment
         (owner, 24 Oct 2026: all money to pfadcmho@gmail.com and
         ozairhusain@gmail.com, never gandhim). It used to reach only the
         card holder. */
      if (!recorded.alreadyRecorded) await tellPaymentsInboxes({ transaction, callback, recorded, orderId });
    } catch (shipError) {
      /* The money is taken and verified; a failure to open the parcel record
         must not present as a failed payment. It is logged loudly for the
         admin panel to pick up instead. */
      console.error('PFA caregiver shipment could not be opened for', orderId, CAREGIVER.clean(shipError && shipError.message, 240));
    }
  }
  return { applicationRef, donationRef, receipt, confirmed, caregiver, receiptKey, memberNo };
}

/* The fee for posting a printed card (first or replacement), to each
   payments inbox: one email each, queued so the worker retries one that does
   not go, and keyed so a second callback never sends it twice. Never fails
   the payment. */
async function tellPaymentsInboxes({ transaction, callback, recorded, orderId }) {
  try {
    const FORWARD = require('../../submission-forward');
    const card = recorded.card || {};
    const meta = transaction.metadata || {};
    const delivery = meta.delivery || {};
    const own = delivery.sameAsCardAddress !== false;
    const deliverTo = (own
      ? [card.name, card.address, card.district, `${card.state || ''} ${card.pin || ''}`.trim()]
      : [delivery.recipient || card.name, delivery.address, delivery.pin])
      .map((v) => cleanText(v, 200)).filter(Boolean).join(', ');
    const payload = {
      orderId,
      cardId: card.cardId,
      name: cleanText(card.name, 120),
      mobile: cleanText(card.mobile, 20),
      email: cleanText(card.email, 160),
      amount: transaction.amount,
      replacement: meta.kind === 'caregiver-replacement',
      reason: cleanText(meta.reason, 120),
      deliverTo,
      trackingId: callback.trackingId || '',
      bankReference: callback.bankReference || '',
      shipmentId: recorded.shipment ? recorded.shipment.trackingId : ''
    };
    const configured = caregiverMail.isConfigured();
    await Promise.all(FORWARD.paymentInboxes().map(async (to) => {
      const queued = await caregiverStore.queueEmail({
        template: 'shipping_paid_staff',
        to,
        dedupeKey: `shipping_paid_staff:${orderId}:${to}`,
        claim: configured ? 'payment' : undefined,
        payload
      });
      if (!queued.created || !configured) return;
      try {
        const sent = await caregiverMail.deliver({ to, template: 'shipping_paid_staff', payload });
        await caregiverStore.recordEmailResult({ emailId: queued.emailId, claimToken: queued.claimToken, ok: true, providerId: sent.providerId });
      } catch (mailError) {
        await caregiverStore.recordEmailResult({ emailId: queued.emailId, claimToken: queued.claimToken, ok: false, error: mailError });
      }
    }));
  } catch (error) {
    console.error('PFA printed card fee not told to the payments inboxes', { orderId, message: cleanText(error && error.message, 200) });
  }
}

const NOTHING_FILED = { applicationRef: '', donationRef: '', memberNo: '', receipt: { state: 'none', to: '' }, confirmed: false, caregiver: { cardId: '', trackingId: '' }, receiptKey: '' };

/* One decrypted answer from CCAvenue, applied: checked against the stored
   transaction (merchant, amount to the paisa, currency), settled, and on
   success filed. The callback below and the panel's status check
   (lib/routes/admin/payments-pending.js) both come through here, so a
   payment is settled one way whichever of them arrives first. `currency` is
   the account whose working key read the answer. Throws when the answer
   names no PFA transaction this site holds. */
async function settle({ data, currency, merchantId, baseUrl }) {
  const orderId = cleanText(data.order_id, 80);
  if (!ORDER_ID.test(orderId)) throw new Error('The PFA transaction ID is invalid.');
  const transaction = await getTransaction(orderId);
  if (!transaction || !TYPES.includes(transaction.type)) throw new Error('The stored PFA transaction could not be found.');

  const callback = callbackFrom(data);
  const merchantMatches = merchantAccepted(data.merchant_id, merchantId);
  const amountMatchesResult = amountMatches(transaction, data.amount);
  const currencyMatches = String(transaction.currency || 'inr').toLowerCase() === String(currency || 'inr').toLowerCase();
  const successResult = callback.status === 'success';
  const verified = merchantMatches && amountMatchesResult && currencyMatches && successResult;
  if (!merchantMatches || !amountMatchesResult || !currencyMatches) callback.status = 'verification_failed';

  const updated = await applyPaymentResult({ orderId, callback, verified });
  const effective = updated.status === 'success' ? 'success' : (updated.status || callback.status);
  console.info('PFA CCAvenue payment result', { orderId, type: transaction.type, status: effective, trackingId: callback.trackingId });
  /* When a payment CCAvenue called successful is not filed, the reason is
     named. Until 13 Oct 2026 it was not, and the only way to tell which of the
     three checks had refused was to read this file: the page said "Payment was
     not completed" while printing CCAvenue's own word, "Success", two lines
     below it, and merchant_id, the field that decided it, was in no log. */
  if (successResult && !verified) {
    console.error(`PFA payment refused a successful CCAvenue answer ${JSON.stringify({
      orderId,
      merchant: merchantMatches ? 'ok' : (data.merchant_id ? 'different merchant' : 'not returned by CCAvenue'),
      merchant_id: cleanText(data.merchant_id, 40) || '(absent)',
      amount: amountMatchesResult ? 'ok' : `expected ${transaction.amount}, answered ${cleanText(data.amount, 20)}`,
      currency: currencyMatches ? 'ok' : `expected ${transaction.currency || 'inr'}, read as ${currency || 'inr'}`
    })}`);
  }
  const filed = effective === 'success' ? await fileSuccess({ orderId, transaction, updated, callback, baseUrl }) : NOTHING_FILED;
  return { orderId, transaction, updated, callback, effective, ...filed };
}

/* The panel's repair action: runs the success steps again for a payment
   already settled as successful, without asking CCAvenue anything. Finishes
   what an interrupted callback left (a record whose write failed, a
   photograph that could not be attached) under the same number; anything
   already done is left as it is. */
async function refile({ orderId, baseUrl }) {
  const transaction = await getTransaction(orderId);
  if (!transaction || !TYPES.includes(transaction.type)) return { ok: false, code: 'NOT_FOUND' };
  if (transaction.status !== 'success') return { ok: false, code: 'NOT_PAID', status: transaction.status || '' };
  const cca = transaction.ccaVenue || {};
  const callback = {
    rawStatus: cleanText(cca.responseStatus || 'Success', 40),
    status: 'success',
    trackingId: cleanText(cca.trackingId, 100),
    bankReference: cleanText(cca.bankReference, 100),
    paymentMode: cleanText(cca.paymentMode, 80),
    failureMessage: ''
  };
  const filed = await fileSuccess({ orderId, transaction, updated: { ...transaction, firstSuccess: false }, callback, baseUrl });
  return { ok: true, reference: filed.applicationRef || filed.donationRef || '', receipt: filed.receipt.state };
}

module.exports = async function handler(request, response) {
  setSecurityHeaders(response);
  let baseUrl = '/';
  try { baseUrl = getBaseUrl(request); } catch (_) { baseUrl = 'https://peopleforanimalsindia.org'; }
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    return renderInvalid(response, baseUrl, 'CCAvenue can return payment results only through a POST callback.');
  }

  const currency = currencyFromRequest(request);
  let orderId = '';
  try {
    const { merchantId, workingKey } = getCredentials(currency);
    const body = await readRequestBody(request);
    const encryptedResponse = cleanText(body.encResp || body.enc_resp, 200000);
    if (!encryptedResponse) throw new Error('CCAvenue response is missing.');
    const data = decodeMerchantData(decrypt(encryptedResponse, workingKey));
    orderId = cleanText(data.order_id, 80);
    logAnswer('callback', data);

    const settled = await settle({ data, currency, merchantId, baseUrl });
    const { transaction, updated, callback, effective, applicationRef, receipt, confirmed, caregiver, memberNo } = settled;
    const receiptTo = receipt.state === 'sent' ? receipt.to : '';
    const mailNote = confirmed
      ? CONFIRM.noticeHtml(CONFIRM.notice({
        state: receipt.state,
        to: receipt.to,
        number: transaction.type === 'caregiver-application' && !applicationRef ? CONFIRM.TRANSACTION : CONFIRM.forPayment(transaction.type).number,
        reference: applicationRef || orderId,
        item: RECEIPT_ITEMS[transaction.type],
        reason: receipt.reason
      }))
      : '';

    if (transaction.type === 'donate' && effective === 'success') {
      return renderDonationThanks(response, baseUrl, { ...transaction, ...updated }, { ...callback, status: effective }, settled.donationRef || transaction.donationReference || '', settled.receiptKey || transaction.receiptKey || '', mailNote);
    }
    if (transaction.type === 'membership' && effective === 'success') {
      return renderMembershipWelcome(response, baseUrl, { ...transaction, ...updated, memberNo }, { ...callback, status: effective }, applicationRef, mailNote);
    }
    return renderResult(
      response,
      baseUrl,
      { ...transaction, ...updated },
      { ...callback, status: effective },
      updated.memberId || transaction.memberId || '',
      caregiver,
      applicationRef,
      receiptTo,
      mailNote
    );
  } catch (error) {
    console.error('PFA CCAvenue response error:', cleanText(error && error.message, 240), `(order ${orderId || 'not read'})`);
    return renderInvalid(response, baseUrl, 'We could not verify this payment. Check your bank or UPI account before trying again.');
  }
};

module.exports.settle = settle;
module.exports.receiptPayload = receiptPayload;
module.exports.RECEIPT_TEMPLATES = RECEIPT_TEMPLATES;
module.exports.refile = refile;
module.exports.logAnswer = logAnswer;
module.exports._private = { taxUrlFor, amountMatches, callbackFrom, statusOf, sendReceipt, merchantAccepted, tellPaymentsInboxes, renderDonationThanks };
