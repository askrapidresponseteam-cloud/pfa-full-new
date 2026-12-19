'use strict';

/* A partner's secrets: the key its events are signed with, and the key PFA
   calls its API with. Kept in partnerSecrets, which no browser can read,
   and encrypted there with a key made from the site's own secret, so a copy
   of the database alone opens nothing. A secret is shown once, when it is
   made; after that only its last four characters are. */

const crypto = require('crypto');
const { C } = require('./model');

function master() {
  const seed = String(process.env.PFA_PARTNER_KEY || process.env.PFA_AUTH_PEPPER || process.env.CRON_SECRET || process.env.PFA_ADMIN_TOKEN || '');
  if (!seed) return null;
  return crypto.createHash('sha256').update(`pfa-channel-partners:${seed}`).digest();
}
function seal(plain) {
  const key = master();
  if (!key) throw Object.assign(new Error('No key to keep partner secrets with. Set PFA_PARTNER_KEY (or CRON_SECRET) for the site.'), { code: 'NO_KEY' });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), body.toString('base64url')].join('.');
}
function open(sealed) {
  const key = master();
  const parts = String(sealed || '').split('.');
  if (!key || parts.length !== 4 || parts[0] !== 'v1') return '';
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(parts[1], 'base64url'));
    decipher.setAuthTag(Buffer.from(parts[2], 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64url')), decipher.final()]).toString('utf8');
  } catch (_) {
    return '';
  }
}

const KINDS = ['webhook', 'api'];

/* Makes a new secret of `kind`, keeps the one before it for a day (so a
   partner can change over without losing an event), and resolves to the new
   one in the clear: the only time it is ever shown. */
async function rotate(db, partnerId, kind, now, given) {
  if (!KINDS.includes(kind)) throw new Error('Unknown secret');
  const at = new Date(now || Date.now()).toISOString();
  const plain = given ? String(given) : `pfa_${kind === 'webhook' ? 'whsec' : 'key'}_${crypto.randomBytes(24).toString('base64url')}`;
  const ref = db.collection(C.secrets).doc(partnerId);
  const snap = await ref.get();
  const was = snap.exists ? snap.data() || {} : {};
  const next = Object.assign({}, was, { partnerId });
  next[kind] = { sealed: seal(plain), last4: plain.slice(-4), keyId: crypto.randomBytes(4).toString('hex'), createdAt: at };
  if (was[kind] && was[kind].sealed) next[`${kind}Previous`] = Object.assign({}, was[kind], { until: new Date((now || Date.now()) + 24 * 3600000).toISOString() });
  await ref.set(next);
  return { secret: plain, keyId: next[kind].keyId, last4: next[kind].last4, createdAt: at };
}

/* Every secret of `kind` that is good right now, newest first. */
async function current(db, partnerId, kind, now) {
  const snap = await db.collection(C.secrets).doc(partnerId).get();
  const d = snap.exists ? snap.data() || {} : {};
  const out = [];
  if (d[kind] && d[kind].sealed) { const s = open(d[kind].sealed); if (s) out.push(s); }
  const prev = d[`${kind}Previous`];
  if (prev && prev.sealed && Date.parse(prev.until || '') > (now || Date.now())) { const s = open(prev.sealed); if (s) out.push(s); }
  return out;
}

/* What may be shown of them: never the secret. */
async function describe(db, partnerId) {
  const snap = await db.collection(C.secrets).doc(partnerId).get();
  const d = snap.exists ? snap.data() || {} : {};
  const out = {};
  for (const kind of KINDS) out[kind] = d[kind] ? { set: true, keyId: d[kind].keyId || '', last4: d[kind].last4 || '', createdAt: d[kind].createdAt || '' } : { set: false };
  return out;
}

module.exports = { seal, open, rotate, current, describe, KINDS };
