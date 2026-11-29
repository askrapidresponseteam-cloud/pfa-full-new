'use strict';

/* Accounts for the unit portal: made, set up, recovered, switched off.

   When PFA headquarters adds a unit (lib/routes/admin/units.js), its
   authorised representative's account is made at once, as the unit's lead,
   and they are emailed how to set their own password. A lead adds the rest
   of the team the same way (lib/routes/unit/portal.js).

   The setup link is the site's own, on the public site, never Firebase's
   page or the HQ panel's address: unit-portal/#setup=<token>. The token
   is 32 random bytes, kept only as its SHA-256 (unitSetup/{hash}), good for
   seven days and for one use. Setting the password with it signs the person
   in. "Forgot your password?" sends a fresh link, and says the same whether
   or not the address has an account, so nobody can use it to find out who
   does.

   A person belongs to one unit. Their Firebase user carries unit and
   unitRole; any panel claims they already had (an HQ administrator who is
   also a unit lead) are kept. */

const crypto = require('crypto');
const UNITS = require('./unit-portal');

const SETUP = 'unitSetup';
const SETUP_DAYS = 7;
const PASSWORD_MIN = 10;
const COMMON = /^(password|qwerty|12345|11111|00000|abc123|iloveyou|admin|welcome|letmein|pfa|peopleforanimals)/i;

const hash = (t) => crypto.createHash('sha256').update(String(t || ''), 'utf8').digest('hex');

function portalUrl(site) { return `${String(site || require('./public-site').publicSite()).replace(/\/+$/, '')}/unit-portal/`; }

async function setupLink(db, { uid, email, unit, site, nowMs, reason }) {
  const token = crypto.randomBytes(32).toString('base64url');
  const at = nowMs || Date.now();
  await db.collection(SETUP).doc(hash(token)).set({
    uid, email, unit, reason: reason || 'welcome', createdAt: new Date(at).toISOString(), expiresAt: new Date(at + SETUP_DAYS * 864e5).toISOString(), usedAt: ''
  });
  return { link: `${portalUrl(site)}#setup=${token}`, expiresAt: new Date(at + SETUP_DAYS * 864e5).toISOString() };
}

/* The account for one person in one unit: made if new, given the unit's
   claims, and written to the unit's team. Resolves to
   { ok, uid, created } or { ok: false, status, message }. */
async function provision(db, auth, unit, person, by, nowMs) {
  const email = String(person.email || '').trim().toLowerCase();
  const name = UNITS.oneLine(person.name, 80);
  const role = UNITS.ROLES.includes(person.role) ? person.role : 'staff';
  if (!UNITS.EMAIL.test(email)) return { ok: false, status: 400, message: 'Enter a real email address.' };
  let user = null;
  try { user = await auth.getUserByEmail(email); } catch (error) {
    if (!/not-found|no user record/i.test(String(error && (error.code || error.message)))) throw error;
  }
  let created = false;
  if (!user) {
    user = await auth.createUser({ email, displayName: name || undefined, emailVerified: false, disabled: false });
    created = true;
  }
  const claims = Object.assign({}, user.customClaims || {});
  if (claims.unit && claims.unit !== unit.slug) {
    return { ok: false, status: 409, message: `${email} already belongs to another unit (${claims.unit}). One person, one unit: ask PFA headquarters to move them.` };
  }
  claims.unit = unit.slug; claims.unitRole = role;
  await auth.setCustomUserClaims(user.uid, claims);
  if (name && name !== (user.displayName || '')) { try { await auth.updateUser(user.uid, { displayName: name }); } catch (_) { /* the team list keeps the name */ } }
  const now = new Date(nowMs || Date.now()).toISOString();
  const ref = UNITS.unitRef(db, unit.slug).collection('members').doc(user.uid);
  const was = await ref.get();
  await ref.set(Object.assign(
    { uid: user.uid, email, name: name || (was.exists ? (was.data() || {}).name : '') || '', role, phone: UNITS.PHONE(person.phone), active: true, updatedAt: now },
    was.exists ? {} : { addedAt: now, addedBy: by ? { uid: by.uid || '', email: by.email || '', name: by.name || '' } : null }
  ), { merge: true });
  return { ok: true, uid: user.uid, email, name, role, created };
}

/* Emails the setup link. Resolves to { sent, link?, why? }: the link comes
   back only when the email did not certainly go, so whoever pressed the
   button can pass it on themselves (the People page's rule). */
async function sendSetup(db, mail, unit, person, opts) {
  const o = opts || {};
  const { link, expiresAt } = await setupLink(db, { uid: person.uid, email: person.email, unit: unit.slug, site: o.site, nowMs: o.nowMs, reason: o.reason });
  if (!mail.isConfigured()) return { sent: false, link, why: 'off' };
  try {
    await mail.deliver({ to: person.email, template: o.reason === 'reset' ? 'unit_password_link' : person.role === 'lead' && o.reason === 'welcome' ? 'unit_welcome' : 'unit_member_invite', payload: {
      name: person.name || '', unitName: unit.name, city: unit.city || '', role: UNITS.ROLE_LABEL[person.role] || 'Staff', link, expiresAt,
      portalUrl: portalUrl(o.site), invitedBy: o.invitedBy || '', siteUrl: o.site || ''
    } });
    return { sent: true };
  } catch (error) {
    console.error('unit portal: the setup email did not go', { to: person.email, message: error && error.message });
    return { sent: false, link, why: error && error.uncertain ? 'unknown' : 'failed', error: String((error && error.message) || '').slice(0, 200) };
  }
}

function passwordProblem(p, email) {
  const s = String(p || '');
  if (s.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (s.length > 128) return 'Use at most 128 characters.';
  if (COMMON.test(s) || /^(.)\1+$/.test(s)) return 'That password is too easy to guess. Try a short sentence you will remember.';
  const local = String(email || '').split('@')[0].toLowerCase();
  if (local.length >= 4 && s.toLowerCase().includes(local)) return 'Do not use your email address in your password.';
  return '';
}

/* Sets the password with a setup token. Resolves to { ok, email } or
   { ok: false, status, message }. */
async function completeSetup(db, auth, token, password, nowMs) {
  const ref = db.collection(SETUP).doc(hash(token));
  const snap = await ref.get();
  const bad = { ok: false, status: 400, code: 'LINK_INVALID', message: 'This link has expired or has been used. Ask for a new one below.' };
  if (!token || !snap.exists) return bad;
  const s = snap.data() || {};
  if (s.usedAt || Date.parse(s.expiresAt) < (nowMs || Date.now())) return bad;
  const problem = passwordProblem(password, s.email);
  if (problem) return { ok: false, status: 422, code: 'WEAK_PASSWORD', message: problem };
  const member = await UNITS.unitRef(db, s.unit).collection('members').doc(s.uid).get();
  if (!member.exists || (member.data() || {}).active === false) return bad;
  /* one use, even if two presses race */
  const used = await db.runTransaction(async (tx) => {
    const again = await tx.get(ref);
    if (!again.exists || (again.data() || {}).usedAt) return false;
    tx.set(ref, { usedAt: new Date(nowMs || Date.now()).toISOString() }, { merge: true });
    return true;
  });
  if (!used) return bad;
  await auth.updateUser(s.uid, { password: String(password), emailVerified: true });
  try { await auth.revokeRefreshTokens(s.uid); } catch (_) { /* old sessions end on their own */ }
  await UNITS.log(db, s.unit, { uid: s.uid, email: s.email }, 'password-set', s.email, s.reason === 'reset' ? 'new password' : 'account set up', nowMs);
  return { ok: true, email: s.email, unit: s.unit };
}

/* What a setup link is for, without using it: the page shows the email. */
async function peek(db, token, nowMs) {
  const snap = await db.collection(SETUP).doc(hash(token)).get();
  if (!snap.exists) return null;
  const s = snap.data() || {};
  if (s.usedAt || Date.parse(s.expiresAt) < (nowMs || Date.now())) return null;
  const unit = await UNITS.getUnit(db, s.unit);
  return { email: s.email, unitName: unit ? unit.name : '', reason: s.reason };
}

/* "Forgot your password?": a fresh link, if the address is an active member
   of an active unit. The caller says the same thing either way. */
async function forgot(db, auth, mail, email, site, nowMs) {
  const e = String(email || '').trim().toLowerCase();
  if (!UNITS.EMAIL.test(e)) return { ok: true };
  let user = null;
  try { user = await auth.getUserByEmail(e); } catch (_) { return { ok: true }; }
  const slug = user && user.customClaims && user.customClaims.unit;
  if (!slug || user.disabled) return { ok: true };
  const unit = await UNITS.getUnit(db, slug);
  const m = unit ? await UNITS.unitRef(db, slug).collection('members').doc(user.uid).get() : null;
  if (!unit || unit.status !== 'active' || !m || !m.exists || (m.data() || {}).active === false) return { ok: true };
  const person = Object.assign({ uid: user.uid }, m.data() || {});
  const out = await sendSetup(db, mail, unit, person, { site, nowMs, reason: 'reset' });
  await UNITS.log(db, slug, null, 'password-link', e, out.sent ? 'emailed' : 'not emailed', nowMs);
  return { ok: true };
}

/* Switches a person off (or on again). Their sessions end at once. */
async function setActive(db, auth, unit, uid, active, by, nowMs) {
  const ref = UNITS.unitRef(db, unit.slug).collection('members').doc(String(uid || ''));
  const snap = await ref.get();
  if (!snap.exists) return { ok: false, status: 404, message: 'That person is not on this unit’s team.' };
  await ref.set({ active: Boolean(active), updatedAt: new Date(nowMs || Date.now()).toISOString() }, { merge: true });
  try {
    const user = await auth.getUser(uid);
    const claims = Object.assign({}, user.customClaims || {});
    if (active) { claims.unit = unit.slug; claims.unitRole = (snap.data() || {}).role || 'staff'; } else { delete claims.unit; delete claims.unitRole; }
    await auth.setCustomUserClaims(uid, claims);
    if (!active) await auth.revokeRefreshTokens(uid);
  } catch (error) { console.warn('unit member claims not changed', uid, error && error.message); }
  require('./unit-auth')._clear();
  await UNITS.log(db, unit.slug, by, active ? 'member-on' : 'member-off', (snap.data() || {}).email, '', nowMs);
  return { ok: true };
}

module.exports = { provision, sendSetup, setupLink, completeSetup, peek, forgot, setActive, passwordProblem, portalUrl, SETUP, SETUP_DAYS, PASSWORD_MIN, _hash: hash };
