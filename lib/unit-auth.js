'use strict';

/* Who is calling the unit portal (lib/unit-portal.js).

   The only credential is a Firebase ID token, as for the panel. A unit
   account carries two custom claims, set only by the server: unit (the
   unit's slug) and unitRole (lead, staff or viewer). The claims are read
   from the user record, not only the token, so taking someone off a unit
   works within a minute, not when their token runs out (the panel's own
   rule, lib/admin-auth.js).

   Turned away: no token or a bad one (401), a unit that HQ has switched off,
   a person the lead has switched off, or a write by someone who may only
   read (403). The answer never says which of the first two it was.

   PFA headquarters: an administrator whose panel access includes "Unit
   portals" may open any unit by naming it (X-PFA-Unit), and reads only. */

const thisModule = module;
const adminAuth = require('./admin-auth');
const UNITS = require('./unit-portal');

const CLAIMS_TTL_MS = 60 * 1000;
const cache = new Map();

async function claimsOf(auth, uid, fallback) {
  const hit = cache.get(uid);
  if (hit && hit.until > Date.now()) return hit.claims;
  try {
    const user = await auth.getUser(uid);
    const claims = Object.assign({}, user.customClaims || {}, { _disabled: Boolean(user.disabled), _name: user.displayName || '' });
    cache.set(uid, { claims, until: Date.now() + CLAIMS_TTL_MS });
    if (cache.size > 1000) cache.clear();
    return claims;
  } catch (_) { return fallback || {}; }
}

function bearer(request) {
  const h = String((request.headers && request.headers.authorization) || '');
  return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
}

/* { uid, email, name, claims } or null */
async function verify(request) {
  const token = bearer(request);
  if (!token) return null;
  let auth;
  try { require('./firebase').getDb(); auth = require('firebase-admin/auth').getAuth(); } catch (error) {
    console.error('unit sign-in cannot be verified at all:', error && error.message);
    return null;
  }
  let decoded;
  try { decoded = await auth.verifyIdToken(token, true); } catch (_) { return null; }
  if (!decoded) return null;
  const claims = await claimsOf(auth, decoded.uid, decoded);
  if (claims._disabled) return null;
  return { uid: decoded.uid, email: String(decoded.email || '').toLowerCase(), name: claims._name || decoded.name || '', claims };
}

function headers(response) {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('X-Frame-Options', 'DENY');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Robots-Tag', 'noindex, nofollow');
  response.setHeader('Cache-Control', 'no-store');
}

function refuse(response, status, code, message) {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.end(JSON.stringify({ code, message }));
  return null;
}

/* The guard. `need` is 'read', 'write' or 'lead'. Resolves to
   { uid, email, name, role, unit } or writes the refusal and resolves null. */
async function requireUnit(request, response, need, db) {
  headers(response);
  if (adminAuth.tooManyFailures(request)) return refuse(response, 429, 'TOO_MANY_ATTEMPTS', 'Too many failed attempts. Try again later.');
  const who = await thisModule.exports.verify(request);
  if (!who) return refuse(response, 401, 'UNAUTHORISED', 'Sign in to your unit’s portal.');
  const c = who.claims || {};
  let slug = String(c.unit || '');
  let role = UNITS.ROLES.includes(c.unitRole) ? c.unitRole : '';
  const asked = String((request.headers && (request.headers['x-pfa-unit'] || request.headers['X-PFA-Unit'])) || '').trim().toLowerCase();
  /* PFA headquarters, looking into a unit: read only */
  if (asked && c.admin === true && adminAuth.canAccess(require('./admin-modules').accessOf(c), 'unitportals')) {
    slug = asked; role = 'hq';
  }
  if (!slug || !role) return refuse(response, 403, 'NOT_A_UNIT', 'This account is not part of a unit. Ask PFA headquarters.');
  const unit = await UNITS.getUnit(db, slug);
  if (!unit || (unit.status !== 'active' && role !== 'hq')) return refuse(response, 403, 'UNIT_OFF', 'This unit’s portal is switched off. Ask PFA headquarters.');
  if (role !== 'hq') {
    const m = await UNITS.unitRef(db, slug).collection('members').doc(who.uid).get();
    if (!m.exists || (m.data() || {}).active === false) return refuse(response, 403, 'MEMBER_OFF', 'Your access to this unit has been switched off. Ask your unit lead.');
    role = (m.data() || {}).role || role;
  }
  const may = need === 'read' ? true : need === 'write' ? (role === 'lead' || role === 'staff') : role === 'lead';
  if (!may) return refuse(response, 403, 'NOT_ALLOWED', role === 'hq' ? 'PFA headquarters can look, not change.' : role === 'viewer' ? 'Your account can look, not change. Ask your unit lead.' : 'Only the unit lead can do that.');
  return { uid: who.uid, email: who.email, name: who.name, role, unit };
}

module.exports = { verify, requireUnit, headers, _clear: () => cache.clear() };
