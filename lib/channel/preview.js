'use strict';

/* The preview key: lets PFA's own staff, and nobody else, open a service
   that is in sandbox and try its whole journey against the mock partner.
   It is made in the panel (and the partner's portal), is good for the day
   it is made and the day after, and is bound to one partner. Everything a
   preview makes is marked sandbox and stays out of every real number. */

const crypto = require('crypto');
const M = require('./model');

function seed() {
  return String(process.env.PFA_PARTNER_KEY || process.env.PFA_AUTH_PEPPER || process.env.CRON_SECRET || process.env.PFA_ADMIN_TOKEN || '');
}
function make(partnerId, now) {
  if (!seed()) return '';
  const day = M.dayOf(now || Date.now());
  return crypto.createHmac('sha256', seed()).update(`preview:${partnerId}:${day}`).digest('base64url').slice(0, 32);
}
function valid(partnerId, key, now) {
  const k = String(key || '');
  if (!seed() || k.length !== 32) return false;
  const t = now || Date.now();
  return [t, t - 86400000].some((at) => {
    const a = Buffer.from(make(partnerId, at));
    const b = Buffer.from(k);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  });
}

module.exports = { make, valid };
