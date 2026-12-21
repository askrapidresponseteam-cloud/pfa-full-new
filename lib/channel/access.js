'use strict';

/* Who may see and do what in the partner platform.

   PFA's side: the panel's own accounts (lib/admin-auth.js). Three modules
   of the panel carry the three PFA roles beside the super administrator:
     channels          PFA Analytics Viewer   opens the section; numbers and
                                              referrals, read only
     channelsmanage    PFA Partner Manager    with it: everything but money
     channelsfinance   PFA Finance Viewer     with it: booking value and the
                                              commercial arrangement
   A super administrator has all of it.

   The partner's side: a Firebase account that carries two claims set only
   by PFA's server: partner (the partner's id) and partnerRole (admin, ops or
   viewer). Which partner an account belongs to is read from that claim and
   from nowhere else: no address, form field or header can name another
   partner, so one partner can never open another's records. The claims are
   read from the user record (not only the token), so switching someone off
   works within a minute.

   A partner's user never sees PFA's donors, members or other registers:
   the portal's routes read only the partner platform's own collections,
   filtered by the claim's partner id. */

const crypto = require('crypto');
const thisModule = module;
const M = require('./model');
const CAT = require('./catalogue');
const { C, text } = M;

const SETUP = 'partnerSetup';
const SETUP_DAYS = 7;
const PASSWORD_MIN = 10;
const CLAIMS_TTL_MS = 60 * 1000;
const cache = new Map();
const hash = (t) => crypto.createHash('sha256').update(String(t || ''), 'utf8').digest('hex');

function pfaRole(who) {
  if (!who) return null;
  if (who.role === 'super') return Object.assign({ key: 'super' }, M.PFA_ROLES.super);
  const mods = Array.isArray(who.modules) ? who.modules : [];
  if (mods.includes('channelsmanage')) return Object.assign({ key: 'manager' }, M.PFA_ROLES.manager, { finance: mods.includes('channelsfinance') });
  if (mods.includes('channelsfinance')) return Object.assign({ key: 'finance' }, M.PFA_ROLES.finance);
  if (mods.includes('channels')) return Object.assign({ key: 'analytics' }, M.PFA_ROLES.analytics);
  return null;
}

function bearer(request) {
  const h = String((request.headers && request.headers.authorization) || '');
  return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
}
async function verify(request) {
  const token = bearer(request);
  if (!token) return null;
  let auth;
  try { require('../firebase').getDb(); auth = require('firebase-admin/auth').getAuth(); } catch (_) { return null; }
  let decoded;
  try { decoded = await auth.verifyIdToken(token, true); } catch (_) { return null; }
  if (!decoded) return null;
  let claims = decoded;
  const hit = cache.get(decoded.uid);
  if (hit && hit.until > Date.now()) claims = hit.claims;
  else {
    try {
      const user = await auth.getUser(decoded.uid);
      claims = Object.assign({}, user.customClaims || {}, { _disabled: Boolean(user.disabled), _name: user.displayName || '' });
      cache.set(decoded.uid, { claims, until: Date.now() + CLAIMS_TTL_MS });
      if (cache.size > 1000) cache.clear();
    } catch (_) { claims = decoded; }
  }
  if (claims._disabled) return null;
  return { uid: decoded.uid, email: String(decoded.email || '').toLowerCase(), name: claims._name || decoded.name || '', claims };
}

function refuse(response, status, code, message) {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.end(JSON.stringify({ code, message }));
  return null;
}
function headers(response) {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('X-Frame-Options', 'DENY');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Robots-Tag', 'noindex, nofollow');
  response.setHeader('Cache-Control', 'no-store');
}

/* The portal's guard. `need` is 'analytics', 'operate' or 'integration'.
   Resolves to { uid, email, name, role, can, partner } or writes the refusal. */
async function requirePartner(request, response, need, db) {
  headers(response);
  const adminAuth = require('../admin-auth');
  if (adminAuth.tooManyFailures(request)) return refuse(response, 429, 'TOO_MANY_ATTEMPTS', 'Too many failed attempts. Try again later.');
  const who = await thisModule.exports.verify(request);
  if (!who) return refuse(response, 401, 'UNAUTHORISED', 'Sign in to the partner portal.');
  const partnerId = String((who.claims || {}).partner || '');
  const role = M.PARTNER_ROLES[(who.claims || {}).partnerRole] ? who.claims.partnerRole : '';
  if (!M.ID.test(partnerId) || !role) return refuse(response, 403, 'NOT_A_PARTNER', 'This account is not part of a partner. Ask People for Animals.');
  const partner = await CAT.getPartner(db, partnerId);
  if (!partner || partner.status === 'archived') return refuse(response, 403, 'PARTNER_OFF', 'This partnership is closed. Ask People for Animals.');
  const member = await db.collection(C.users).doc(who.uid).get();
  const m = member.exists ? member.data() || {} : null;
  /* the record must agree with the claim, and be switched on */
  if (!m || m.partnerId !== partnerId || m.active === false) return refuse(response, 403, 'USER_OFF', 'Your access has been switched off. Ask your administrator or People for Animals.');
  const can = M.PARTNER_ROLES[m.role] || M.PARTNER_ROLES[role];
  if (need && !can[need]) return refuse(response, 403, 'NOT_ALLOWED', 'Your account cannot do this. Ask your administrator.');
  return { uid: who.uid, email: who.email, name: who.name || m.name || '', role: m.role || role, can, partner };
}

async function listUsers(db, partnerId) {
  const snap = await db.collection(C.users).where('partnerId', '==', partnerId).get();
  return snap.docs.map((d) => d.data()).sort((a, b) => String(a.email).localeCompare(String(b.email)))
    .map((u) => ({ uid: u.uid, email: u.email, name: u.name || '', role: u.role, active: u.active !== false, addedAt: u.addedAt || '', addedBy: u.addedBy || '', setUp: u.setUp === true }));
}

/* where a partner's people sign in: its own white-labelled address when it
   has one (lib/channel/brand.js), the shared partner portal otherwise */
function portalUrl(site, partner) {
  if (partner) return require('./brand').address(partner, site);
  return `${String(site || require('../public-site').publicSite()).replace(/\/+$/, '')}/partner-portal/`;
}

/* Adds a person to a partner: their account is made (or found), given the
   partner's claims, and a link to set their own password is made. */
async function addUser(db, auth, partnerId, person, by, now) {
  const email = text(person && person.email, 120).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(email)) throw Object.assign(new Error('Enter a full email address.'), { code: 'BAD_EMAIL' });
  const role = M.PARTNER_ROLES[person.role] ? person.role : 'viewer';
  const name = text(person.name, 80);
  let user;
  try { user = await auth.getUserByEmail(email); } catch (_) { user = null; }
  if (user) {
    const c = user.customClaims || {};
    if (c.partner && c.partner !== partnerId) throw Object.assign(new Error('This person already belongs to another partner.'), { code: 'OTHER_PARTNER' });
    /* PFA's own staff are never also a partner's user: the two must not mix */
    if (c.admin === true) throw Object.assign(new Error('This is a PFA panel account. Use a different email address for the partner.'), { code: 'PFA_ACCOUNT' });
  } else user = await auth.createUser({ email, displayName: name || undefined, emailVerified: false, disabled: false });
  await auth.setCustomUserClaims(user.uid, Object.assign({}, user.customClaims || {}, { partner: partnerId, partnerRole: role }));
  cache.delete(user.uid);
  const at = new Date(now || Date.now()).toISOString();
  const was = await db.collection(C.users).doc(user.uid).get();
  await db.collection(C.users).doc(user.uid).set(Object.assign({}, was.exists ? was.data() : { addedAt: at, addedBy: text(by, 120), setUp: false }, { uid: user.uid, partnerId, email, name, role, active: true, updatedAt: at }));
  return { uid: user.uid, email, name, role };
}
async function setUser(db, auth, partnerId, uid, change, now) {
  const ref = db.collection(C.users).doc(String(uid || ''));
  const snap = await ref.get();
  const u = snap.exists ? snap.data() : null;
  if (!u || u.partnerId !== partnerId) throw Object.assign(new Error('No such person in this partner.'), { code: 'NOT_FOUND' });
  const next = Object.assign({}, u, { updatedAt: new Date(now || Date.now()).toISOString() });
  if (change.role !== undefined && M.PARTNER_ROLES[change.role]) next.role = change.role;
  if (change.active !== undefined) next.active = change.active === true;
  await ref.set(next);
  const user = await auth.getUser(uid);
  const claims = Object.assign({}, user.customClaims || {});
  if (next.active) { claims.partner = partnerId; claims.partnerRole = next.role; } else { delete claims.partner; delete claims.partnerRole; }
  await auth.setCustomUserClaims(uid, claims);
  if (!next.active) { try { await auth.revokeRefreshTokens(uid); } catch (_) { /* ends by itself */ } }
  cache.delete(uid);
  return next;
}

async function setupLink(db, { uid, email, partnerId, site, now, reason }) {
  const token = crypto.randomBytes(32).toString('base64url');
  const at = now || Date.now();
  await db.collection(SETUP).doc(hash(token)).set({ uid, email, partnerId, reason: reason || 'welcome', createdAt: new Date(at).toISOString(), expiresAt: new Date(at + SETUP_DAYS * 864e5).toISOString(), usedAt: '' });
  const partner = partnerId ? await CAT.getPartner(db, partnerId) : null;
  return { link: `${portalUrl(site, partner ? Object.assign({ partnerId }, partner) : null)}#setup=${token}`, expiresAt: new Date(at + SETUP_DAYS * 864e5).toISOString() };
}
function passwordProblem(p, email) {
  const s = String(p || '');
  if (s.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (s.length > 128) return 'Use at most 128 characters.';
  if (/^(password|qwerty|12345|11111|00000|abc123|admin|welcome|letmein|conbun|pfa)/i.test(s) || /^(.)\1+$/.test(s)) return 'That password is too easy to guess. Try a short sentence you will remember.';
  const local = String(email || '').split('@')[0].toLowerCase();
  if (local.length >= 4 && s.toLowerCase().includes(local)) return 'Do not use your email address in your password.';
  return '';
}
async function completeSetup(db, auth, token, password, now) {
  const ref = db.collection(SETUP).doc(hash(token));
  const snap = await ref.get();
  const bad = { ok: false, status: 400, code: 'LINK_INVALID', message: 'This link has expired or has been used. Ask for a new one.' };
  if (!token || !snap.exists) return bad;
  const s = snap.data() || {};
  if (s.usedAt || Date.parse(s.expiresAt) < (now || Date.now())) return bad;
  const problem = passwordProblem(password, s.email);
  if (problem) return { ok: false, status: 422, code: 'WEAK_PASSWORD', message: problem };
  const member = await db.collection(C.users).doc(s.uid).get();
  if (!member.exists || (member.data() || {}).active === false) return bad;
  const used = await db.runTransaction(async (tx) => {
    const again = await tx.get(ref);
    if (!again.exists || (again.data() || {}).usedAt) return false;
    tx.set(ref, Object.assign({}, again.data(), { usedAt: new Date(now || Date.now()).toISOString() }));
    return true;
  });
  if (!used) return bad;
  await auth.updateUser(s.uid, { password: String(password), emailVerified: true });
  try { await auth.revokeRefreshTokens(s.uid); } catch (_) { /* old sessions end on their own */ }
  await db.collection(C.users).doc(s.uid).set(Object.assign({}, member.data(), { setUp: true }));
  return { ok: true, email: s.email };
}
/* says the same whether or not the address has an account */
async function forgot(db, auth, mail, email, site, now) {
  const e = text(email, 120).toLowerCase();
  try {
    const user = await auth.getUserByEmail(e);
    const m = await db.collection(C.users).doc(user.uid).get();
    if (m.exists && (m.data() || {}).active !== false) {
      const partner = await CAT.getPartner(db, (m.data() || {}).partnerId);
      const made = await setupLink(db, { uid: user.uid, email: e, partnerId: (m.data() || {}).partnerId, site, now, reason: 'reset' });
      const pid = (m.data() || {}).partnerId;
      await mail.deliver({ to: e, template: 'partner_portal_link', payload: Object.assign({ reason: 'reset', name: (m.data() || {}).name || '', partnerName: partner ? partner.name : '', link: made.link, siteUrl: site || '' }, require('./brand').mailBits(partner ? Object.assign({ partnerId: pid }, partner) : null, site)) });
    }
  } catch (_) { /* nothing is said either way */ }
  return { ok: true };
}

module.exports = { pfaRole, verify, requirePartner, headers, listUsers, addUser, setUser, setupLink, completeSetup, passwordProblem, forgot, portalUrl, SETUP, _clear: () => cache.clear() };
