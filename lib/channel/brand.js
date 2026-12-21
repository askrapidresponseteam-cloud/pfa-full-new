'use strict';

/* A partner's own, white-labelled dashboard (owner, 21 Dec 2026: "create a
   separate dashboard- white labelled for pfa partner. like for conbun").

   The partner portal (partner-portal/) is the same tool for every partner.
   With white label on, a partner's team opens it at its own address,
   /partner/<partner id>, in the partner's dress: its logo and name in the
   header, its colour on buttons and the active section, its own name for
   the dashboard on the sign-in page, in the browser tab and in the emails
   that invite its people. "Referrals from People for Animals" sits at the
   foot unless PFA turns it off. Type stays the site's own.

   What a partner looks like is public (anyone with the address sees the
   sign-in page in its dress), so the public answer carries only the name,
   logo, colour, the dashboard's name and the PFA line: nothing else of the
   partner's record. A partner that is archived, or has white label off,
   has no such page. */

const M = require('./model');

const HEX = /^#[0-9a-f]{6}$/i;
const DEFAULT_COLOUR = '#111111';

function clean(input, was) {
  const b = Object.assign({ on: false, colour: DEFAULT_COLOUR, title: '', pfaMark: true }, was || {});
  const i = input || {};
  if (i.on !== undefined) b.on = i.on === true;
  if (i.colour !== undefined) b.colour = HEX.test(String(i.colour || '')) ? String(i.colour).toLowerCase() : DEFAULT_COLOUR;
  if (i.title !== undefined) b.title = M.text(i.title, 60);
  if (i.pfaMark !== undefined) b.pfaMark = i.pfaMark !== false;
  return b;
}

/* how bright a colour looks (WCAG relative luminance) */
function luminance(hex) {
  const n = parseInt(String(hex).slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}
function contrast(a, b) { const x = luminance(a); const y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }

/* The colours the page uses, always readable: the partner's colour on
   buttons with white or near-black writing, whichever reads better on it;
   the line under the header and the active section in the same colour;
   and writing in the partner's colour on the white page only where it can
   be read (at least 4.5 to 1), near-black otherwise. */
function palette(colour) {
  const c = HEX.test(String(colour || '')) ? String(colour).toLowerCase() : DEFAULT_COLOUR;
  const onC = contrast(c, '#ffffff') >= contrast(c, '#111111') ? '#ffffff' : '#111111';
  return { accent: c, onAccent: onC, text: contrast(c, '#ffffff') >= 4.5 ? c : '#111111' };
}

const isOn = (partner) => Boolean(partner && partner.brand && partner.brand.on === true && partner.status !== 'archived');
const titleOf = (partner) => (partner.brand && partner.brand.title) || `${partner.name} dashboard`;

/* where a partner's people sign in */
function address(partner, site) {
  const base = String(site || require('../public-site').publicSite()).replace(/\/+$/, '');
  return isOn(partner) ? `${base}/partner/${partner.partnerId}/` : `${base}/partner-portal/`;
}

/* what anyone may see of a white-labelled partner: its dress, nothing more */
function publicView(partner) {
  if (!isOn(partner)) return null;
  const p = palette(partner.brand.colour);
  return { slug: partner.partnerId, name: partner.name, logo: partner.logo || '', title: titleOf(partner), pfaMark: partner.brand.pfaMark !== false, colour: p.accent, onColour: p.onAccent, textColour: p.text };
}

/* what the invitation and password emails say about where to sign in */
function mailBits(partner, site) {
  if (!partner) return { portalUrl: address(null, site) };
  return isOn(partner) ? { portalUrl: address(partner, site), dashboard: titleOf(partner) } : { portalUrl: address(partner, site) };
}

module.exports = { mailBits, clean, palette, contrast, address, publicView, isOn, titleOf, DEFAULT_COLOUR };
