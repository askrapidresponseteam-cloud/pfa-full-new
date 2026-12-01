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
/* The links as they stand, made the first time they are asked for. */
async function links(db, who, nowMs) {
  let d = await read(db);
  if (!d) d = await renew(db, who, nowMs);
  return { links: linksOf(d.key), madeBy: d.madeBy || '', madeAt: d.madeAt || '' };
}
/* New links; the old ones stop working. */
async function renew(db, who, nowMs) {
  const d = { key: newKey(), madeBy: (who && (who.email || who.name)) || '', madeAt: new Date(nowMs).toISOString() };
  await db.collection(COLLECTION).doc(DOC).set(d);
  return d;
}

const ist = (ms) => new Date(ms + 330 * 60000).toISOString().slice(0, 10);
/* What the card's page is given for a sample, or null when the key is not the one in use. */
async function view(db, key, kind, nowMs) {
  const k = String(key || '').toUpperCase();
  if (!KEY.test(k) || !KINDS.includes(kind)) return null;
  const d = await read(db);
  if (!d || d.key.length !== k.length || !crypto.timingSafeEqual(Buffer.from(d.key), Buffer.from(k))) return null;
  const today = ist(nowMs);
  const member = kind === 'member';
  return {
    found: true, sample: true, id: '', kind,
    kindLabel: member ? 'Membership card' : 'Colony caregiver card',
    name: 'Your Name', number: 'XX 0000', district: 'Your district', state: 'Your state',
    tier: member ? 'Silver' : '', issuedOn: today,
    validUntil: member ? '' : `${Number(today.slice(0, 4)) + 3}${today.slice(4)}`, lifetime: member,
    standing: 'sample', valid: false, withdrawnOn: '', photo: false, url: urlOf(d.key, kind)
  };
}

module.exports = { COLLECTION, DOC, KEY, KINDS, links, renew, view, urlOf };
