'use strict';

/* A sample card to share (owner, 1 Dec 2026: "super admin should have a link
   to share - sample card- with whoever. only super admin").

   A super administrator has two links, one for each kind of card, that show
   a sample on the card's own page (card.html): the real design, made out to
   "Your Name", marked Sample on the page and on the card, never Verified.
   Nobody's details are in it and it is not in PFA's register, so it cannot
   be mistaken for a card PFA issued: the QR code on it opens the same
   sample page.

   The link carries a key only the panel hands out (siteSettings/sampleCard),
   so the page is not found by guessing, and only a super administrator is
   shown it. Making a new link stops the old one. */

const crypto = require('node:crypto');

const COLLECTION = 'siteSettings';
const DOC = 'sampleCard';
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const KEY = /^[A-HJ-NP-Z2-9]{16}$/;
const KINDS = ['member', 'caregiver'];

function siteUrl() { return String(process.env.PUBLIC_SITE_URL || 'https://peopleforanimalsindia.org').replace(/\/+$/, ''); }
function newKey() { const b = crypto.randomBytes(16); let out = ''; for (let i = 0; i < 16; i += 1) out += ALPHABET[b[i] % 32]; return out; }
function urlOf(key, kind) { return `${siteUrl()}/card?sample=${key}&kind=${kind}`; }
function linksOf(key) { return { member: urlOf(key, 'member'), caregiver: urlOf(key, 'caregiver') }; }

async function read(db) {
  const snap = await db.collection(COLLECTION).doc(DOC).get();
  const d = snap.exists ? snap.data() || {} : {};
  return KEY.test(String(d.key || '')) ? d : null;
}

/* What the sample says unless a super administrator has written their own. */
const DEFAULTS = {
  member: { name: 'Your Name', number: 'XX 0000', district: 'Your district', state: 'Your state', tier: 'Silver', validUntil: '' },
  caregiver: { name: 'Your Name', number: 'XX 0000', district: 'Your district', state: 'Your state', tier: '', validUntil: '' }
};
const LIMITS = { name: 80, number: 40, district: 60, state: 40, tier: 40 };
const clean = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
/* The details of one kind of sample, as kept or as it starts. */
function detailsOf(d, kind) {
  const kept = (d && d.cards && d.cards[kind]) || {};
  const out = {};
  Object.keys(LIMITS).forEach((k) => { out[k] = kept[k] == null ? DEFAULTS[kind][k] : String(kept[k]); });
  if (kind !== 'member') out.tier = '';
  out.validUntil = kind === 'caregiver' && /^\d{4}-\d{2}-\d{2}$/.test(String(kept.validUntil || '')) ? kept.validUntil : '';
  out.photo = Boolean(kept.photo);
  out.changed = Boolean(d && d.cards && d.cards[kind]);
  return out;
}
/* The links and both samples as they stand, made the first time they are asked for. */
async function links(db, who, nowMs) {
  let d = await read(db);
  if (!d) d = await renew(db, who, nowMs);
  const cards = {};
  KINDS.forEach((k) => { cards[k] = Object.assign(detailsOf(d, k), { photoUrl: (d.cards && d.cards[k] && d.cards[k].photo) ? `/api/digital-card?sample=${d.key}&kind=${k}&photo=1&v=${encodeURIComponent(d.cards[k].savedAt || '')}` : '' }); });
  return { links: linksOf(d.key), cards, madeBy: d.madeBy || '', madeAt: d.madeAt || '' };
}
/* New links; the old ones stop working. What the samples say is kept. */
async function renew(db, who, nowMs) {
  const before = await read(db);
  const d = Object.assign({}, before || {}, { key: newKey(), madeBy: (who && (who.email || who.name)) || '', madeAt: new Date(nowMs).toISOString() });
  await db.collection(COLLECTION).doc(DOC).set(d);
  return d;
}

/* The name, the photograph and the other details on one kind of sample,
   written by a super administrator (owner, 1 Dec 2026: "Allow the super
   admin to add a photo and edit the name and other details on the sample
   card. (both caregiver and membership)"). `body.photo` is a new photograph
   (base64 or a data address), `body.removePhoto` takes it off; without
   either the photograph it has stays. */
async function saveDetails(db, kind, body, who, nowMs, deps) {
  if (!KINDS.includes(kind)) return { ok: false, field: 'kind', message: 'Say which sample: the membership card or the colony caregiver card.' };
  const b = body || {};
  const v = {};
  Object.keys(LIMITS).forEach((k) => { v[k] = clean(b[k], LIMITS[k]); });
  if (!v.name) return { ok: false, field: 'name', message: 'Write the name to show on the sample.' };
  if (!v.number) return { ok: false, field: 'number', message: 'Write the card number to show on the sample.' };
  if (kind !== 'member') v.tier = '';
  v.validUntil = '';
  if (kind === 'caregiver' && b.validUntil) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(b.validUntil));
    const t = m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : NaN;
    if (!m || !Number.isFinite(t) || new Date(t).getUTCDate() !== Number(m[3])) return { ok: false, field: 'validUntil', message: 'Choose the date the sample is valid until, or leave it empty for three years from today.' };
    v.validUntil = m[0];
  }
  let d = await read(db);
  if (!d) d = await renew(db, who, nowMs);
  const was = (d.cards && d.cards[kind]) || {};
  let photo = was.photo || null;
  if (b.removePhoto) photo = null;
  if (b.photo) {
    const pic = require('./digital-cards').photoOf(b.photo);
    if (!pic || pic.error) return { ok: false, field: 'photo', message: (pic && pic.error) || 'The photograph could not be read.' };
    const store = (deps && deps.fileStore) || require('./file-store');
    const kept = await store.put(`sample-cards/${kind}`, pic.bytes, pic.type);
    photo = Object.assign({ contentType: pic.type, size: pic.bytes.length }, kept);
  }
  const at = new Date(nowMs).toISOString();
  const cards = Object.assign({}, d.cards || {}, { [kind]: Object.assign({}, v, { photo, savedAt: at, savedBy: (who && (who.email || who.name)) || '' }) });
  await db.collection(COLLECTION).doc(DOC).set(Object.assign({}, d, { cards }));
  return { ok: true, name: v.name, photo: Boolean(photo) };
}
/* Back to "Your Name", with no photograph. */
async function resetDetails(db, kind) {
  const d = await read(db);
  if (!d || !KINDS.includes(kind)) return;
  const cards = Object.assign({}, d.cards || {});
  delete cards[kind];
  await db.collection(COLLECTION).doc(DOC).set(Object.assign({}, d, { cards }));
}

const ist = (ms) => new Date(ms + 330 * 60000).toISOString().slice(0, 10);
async function keyed(db, key, kind) {
  const k = String(key || '').toUpperCase();
  if (!KEY.test(k) || !KINDS.includes(kind)) return null;
  const d = await read(db);
  if (!d || d.key.length !== k.length || !crypto.timingSafeEqual(Buffer.from(d.key), Buffer.from(k))) return null;
  return d;
}
/* What the card's page is given for a sample, or null when the key is not the one in use. */
async function view(db, key, kind, nowMs) {
  const d = await keyed(db, key, kind);
  if (!d) return null;
  const today = ist(nowMs);
  const member = kind === 'member';
  const x = detailsOf(d, kind);
  return {
    found: true, sample: true, id: '', kind,
    kindLabel: member ? 'Membership card' : 'Colony caregiver card',
    name: x.name, number: x.number, district: x.district, state: x.state,
    tier: member ? x.tier : '', issuedOn: today,
    validUntil: member ? '' : (x.validUntil || `${Number(today.slice(0, 4)) + 3}${today.slice(4)}`), lifetime: member,
    standing: 'sample', valid: false, withdrawnOn: '', photo: x.photo, named: x.changed, url: urlOf(d.key, kind)
  };
}
/* The photograph on a sample: { bytes, contentType } or null. */
async function photo(db, key, kind, deps) {
  const d = await keyed(db, key, kind);
  const kept = d && d.cards && d.cards[kind] && d.cards[kind].photo;
  if (!kept) return null;
  const bytes = await ((deps && deps.fileStore) || require('./file-store')).read(kept);
  return bytes ? { bytes, contentType: kept.contentType === 'image/png' ? 'image/png' : 'image/jpeg' } : null;
}

module.exports = { COLLECTION, DOC, KEY, KINDS, DEFAULTS, links, renew, view, photo, saveDetails, resetDetails, detailsOf, urlOf };
