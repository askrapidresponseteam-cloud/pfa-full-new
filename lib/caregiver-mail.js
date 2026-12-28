'use strict';

/* Transactional email for the Colony Caregiver Card.

   Sending is deliberately decoupled from the request that caused it: the row is
   written to caregiverEmails inside the originating transaction, and delivery
   is attempted afterwards on a best-effort basis and again by the worker. A
   slow or down mail provider therefore delays an email; it never fails an
   application or loses a payment callback. */

const crypto = require('crypto');
const SHOP = require('./shop');
const CAREGIVER = require('./caregiver');
const CONFIRM = require('./confirmations');
const MT = require('./mail-thread');
const SENT = require('./sent-copy');
const PROVIDER = require('./mail-provider');

const FROM = process.env.PFA_MAIL_FROM || 'People for Animals <cards@peopleforanimalsindia.org>';
const REPLY_TO = process.env.PFA_MAIL_REPLY_TO || '';
const PROVIDER_ENDPOINT = process.env.PFA_MAIL_ENDPOINT || 'https://api.resend.com/emails';

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric' });
}

/* "4 October 2026, 10:47 am", in India's time, for when something arrived.
   A date with no time in it reads as the date alone. */
function formatDateTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (isNaN(date.getTime())) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(iso))) return formatDate(iso);
  const day = date.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
  const time = date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }).toLowerCase().replace(/\s+/g, ' ');
  return `${day}, ${time}`;
}

/* The other emails (a card issued, shipping, a staff invite, the forward to
   PFA's inbox) take the same letter, without the greeting line: their own
   opening sentence already says who they are for. The logo comes from
   public site (lib/public-site.js: never the panel's Firebase address), as
   these are sent outside a page request. */
function shell({ heading, intro, rows, cta, footnote, signoff, contact, photos }) {
  return letter({
    contact,
    photos,
    title: heading,
    headline: heading,
    greeting: null,
    lead: intro,
    rows,
    button: cta,
    signoff,
    fine: [].concat(footnote || []),
    siteUrl: require('./public-site').publicSite()
  });
}

/* ---- the simple email, for the forms inbox ------------------------------

   Owner, 22 Dec 2026: "when the email goes to gandhim- can it go in plain
   without that unnecessary template. just the content and attachments?",
   then, of a plain-text sample, "too bland and might be difficult to
   follow", and of this one, "this is better. hope ma'am can copy the email
   address". No logo, headline, button or footer: the mail app's own sans
   serif, black on white, bold labels with the answers beside them (above
   them on a phone), short headings over a thin line, and the one colour the
   red KEEP CONFIDENTIAL when the person asked for it. An email address or a
   number is plain text that one press selects whole (user-select:all), with
   nothing over it, so it is easy to copy. Photographs and files are normal
   attachments, never shown again inside the email.

   simple({ title, top, sub, intro, blocks })
     top    bold first words, e.g. "Cruelty report", with the reference after
     sub    the line under it, e.g. "Received 21 Dec 2026, 02:56 pm"
     blocks [{ heading, rows: [{ label, value, flag, pick, href, linkText, more }] }
             | { heading, text }   what someone wrote, as paragraphs
             | { line }]           one bold line, e.g. "2 files attached" */
const SIMPLE_FONT = 'Arial,Helvetica,sans-serif';
function simple(o) {
  const t = (x) => escapeHtml(String(x == null ? '' : x));
  const para = (text, size) => String(text || '').trim().split(/\n{2,}/).map((x) => `<p style="margin:0 0 12px;font-size:${size || 15}px;line-height:1.6;color:#1a1a1a">${t(x).replace(/\n/g, '<br>')}</p>`).join('');
  const flag = (f) => f ? ` <b style="margin-left:6px;font-size:12px;letter-spacing:.04em;color:#b42318;white-space:nowrap">${t(String(f).toUpperCase())}</b>` : '';
  const value = (r) => {
    const v = r.pick
      ? `<span style="-webkit-user-select:all;user-select:all;word-break:break-all">${t(r.value)}</span>`
      : /^https?:\/\//i.test(String(r.href || '')) ? `<a href="${t(r.href)}" style="color:#1a57c8">${t(r.linkText || r.value)}</a>` : t(r.value).replace(/\n/g, '<br>');
    const more = r.more && /^https?:\/\//i.test(String(r.more.href || '')) ? `<br><a href="${t(r.more.href)}" style="color:#1a57c8">${t(r.more.label || r.more.href)}</a>` : '';
    return `<span style="color:${r.none ? '#666666' : '#1a1a1a'}">${v}</span>${r.none ? '' : flag(r.flag)}${more}`;
  };
  const rows = (list) => `<table role="presentation" class="pfa-kv" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse">${list.filter((r) => r && r.label && (r.value || r.none)).map((r) => `<tr><th class="pfa-k" align="left" valign="top" style="width:170px;padding:5px 16px 5px 0;font-size:14px;line-height:1.5;font-weight:700;text-align:left;color:#1a1a1a">${t(r.label)}</th><td class="pfa-v" valign="top" style="padding:5px 0;font-size:14px;line-height:1.5">${value(r)}</td></tr>`).join('')}</table>`;
  const head = (h) => `<div style="margin:24px 0 8px;padding:14px 0 0;border-top:1px solid #e6e6e6;font-size:12px;line-height:1.4;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#555555">${t(h)}</div>`;
  const blocks = (o.blocks || []).filter(Boolean).map((b) => {
    if (b.line) return `<p style="margin:18px 0 0;font-size:14px;line-height:1.5;font-weight:700;color:#1a1a1a">${t(b.line)}</p>`;
    if (b.link) return /^(https?:|mailto:)/i.test(String(b.link.href || '')) ? `<p style="margin:16px 0 0;font-size:14px;line-height:1.5"><a href="${t(b.link.href)}" style="color:#1a57c8;font-weight:700">${t(b.link.label || b.link.href)}</a></p>` : '';
    /* the template's own HTML (a report's table), in the mail app's sans serif */
    if (b.html) return (b.heading ? head(b.heading) : '') + `<div style="margin:12px 0 0;font-size:14px;line-height:1.55;color:#1a1a1a">${plainFonts(b.html)}</div>`;
    if (b.text != null) return (b.heading ? head(b.heading) : '<div style="height:14px"></div>') + para(b.text, 15);
    const list = (b.rows || []).filter((r) => r && r.label && (r.value || r.none));
    return list.length ? (b.heading ? head(b.heading) : '<div style="height:14px"></div>') + rows(list) : '';
  }).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting"><meta name="color-scheme" content="light"><title>${t(o.title)}</title>
<style>@media only screen and (max-width:520px){.pfa-kv,.pfa-kv tbody,.pfa-kv tr,.pfa-k,.pfa-v{display:block !important;width:auto !important}.pfa-k{padding:10px 0 0 !important}.pfa-v{padding:0 !important}}</style></head>
<body style="margin:0;padding:0;background:#ffffff">
<div style="max-width:640px;padding:20px 16px 28px;font-family:${SIMPLE_FONT};color:#1a1a1a">
<p style="margin:0 0 4px;font-size:15px;line-height:1.5"><b>${t(o.top)}</b>${o.reference ? `&nbsp; ${t(o.reference)}` : ''}${o.sub ? `<br><span style="font-size:13px;color:#666666">${t(o.sub)}</span>` : ''}</p>
${o.intro ? `<p style="margin:10px 0 0;font-size:14px;line-height:1.5;color:#1a1a1a">${t(o.intro)}</p>` : ''}
${blocks}
${o.foot ? `<p style="margin:26px 0 0;padding:14px 0 0;border-top:1px solid #e6e6e6;font-size:13px;line-height:1.5;color:#555555">${t(o.foot.text)}${o.foot.link && o.foot.link.href ? ` <a href="${t(o.foot.link.href)}" style="color:#1a57c8">${t(o.foot.link.label)}</a>` : ''}</p>` : ''}
</div>
</body></html>`;
}

/* the same, as plain text for a mail app that shows no HTML */
function simpleText(o) {
  const out = [`${o.top}${o.reference ? ` ${o.reference}` : ''}`, o.sub || '', o.intro || ''];
  (o.blocks || []).filter(Boolean).forEach((b) => {
    if (b.line) { out.push('', b.line); return; }
    if (b.link) { out.push('', `${b.link.label}: ${b.link.href}`); return; }
    if (b.html) { out.push('', ...(b.heading ? [String(b.heading).toUpperCase()] : []), textOfHtml(b.html)); return; }
    out.push('');
    if (b.heading) out.push(String(b.heading).toUpperCase());
    if (b.text != null) { out.push(String(b.text).trim()); return; }
    (b.rows || []).filter((r) => r && r.label && (r.value || r.none)).forEach((r) => {
      out.push(`${r.label}: ${r.value}${r.flag && !r.none ? ` (${String(r.flag).toUpperCase()})` : ''}`);
      if (r.more && r.more.href) out.push(`${r.more.label || 'Link'}: ${r.more.href}`);
    });
  });
  if (o.foot) out.push('', o.foot.text);
  return out.filter((x, i, a) => !(x === '' && a[i - 1] === '')).join('\n').trim();
}

/* Every email to the forms inbox is the simple email (owner, 23 Dec 2026:
   "all the emails that go to gandhim need to follow the new theme"). A
   template that has its own simple version (the submission, a reply, the
   case's progress) uses it; every other one is written as a letter, and
   while it is being made for the forms inbox (render with payload.simple)
   the letter is laid out as the simple email instead: the headline as the
   bold first line, what it says, its details as labels and answers, its
   sections and tables, its link, and the fine print at the foot. No logo,
   serif, button, sign-off or footer, and pictures only as attachments. */
let PLAIN = false;
function plainFonts(html) {
  return String(html || '').replace(/font-family:\s*(?:'[^']*'|"[^"]*"|[^;"'])*(?:;|(?="))/g, `font-family:${SIMPLE_FONT};`);
}
function textOfHtml(html) {
  return String(html || '')
    .replace(/<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (m, href, inner) => `${inner.replace(/<[^>]+>/g, '')} (${href})`)
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|h\d|li)>/gi, '\n').replace(/<\/t[dh]>/gi, '  ')
    .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&middot;/g, '·').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
function simpleOfLetter(o) {
  const blocks = [];
  const c = o.contact;
  if (c && (c.email || c.mobile)) {
    blocks.push({ rows: [
      c.email ? { label: 'Their email', value: c.email, pick: true } : null,
      c.mobile ? { label: 'Their mobile', value: c.mobile, pick: true } : null
    ] });
  }
  if (c && c.write && c.write.href) blocks.push({ link: { href: c.write.href, label: c.write.label } });
  (o.bodyHtml || []).filter(Boolean).forEach((h) => blocks.push({ html: h }));
  if (o.urgent) blocks.push({ line: o.urgent });
  let rows = [];
  let heading = '';
  const flush = () => { if (rows.length) blocks.push({ heading, rows }); rows = []; };
  (o.rows || []).filter((r) => r && (r.value || r.section)).forEach((r) => {
    if (r.section) { flush(); heading = r.section; return; }
    rows.push({ label: r.label, value: String(r.value), pick: Boolean(r.pick || r.big), href: r.href, linkText: r.linkText, flag: r.flag, none: r.none });
  });
  flush();
  (o.sections || []).filter((sec) => sec && ((sec.items || []).filter(Boolean).length || sec.note)).forEach((sec) => {
    blocks.push({ heading: sec.title || '', text: [(sec.items || []).filter(Boolean).join('\n'), sec.note || ''].filter(Boolean).join('\n\n') });
  });
  if (o.button && o.button.url) blocks.push({ link: { href: o.button.url, label: o.button.label } });
  if (o.afterHtml) blocks.push({ html: o.afterHtml });
  /* a sign-off that says something ("Sent automatically ... on the 2nd of
     the month") is kept at the foot; a "With thanks" is not */
  const said = typeof o.signoff === 'string' && !/^\s*(with thanks|thanks|thank you|warm|regards|kind regards|yours|best|with love|with gratitude|people for animals)\b/i.test(o.signoff)
    ? String(o.signoff).split('\n').map((x) => x.trim()).filter(Boolean).join(' ') : '';
  const fine = [said].concat(o.fine || []).filter(Boolean).join(' ');
  return {
    title: o.title,
    top: headlineOf(o.headline) || o.title || 'People for Animals',
    sub: o.kicker || '',
    intro: o.lead ? sentence(o.lead) : '',
    blocks,
    foot: fine ? { text: fine } : null
  };
}

function textFrom(parts) {
  return parts.filter(Boolean).join('\n');
}

/* ---- the letter ----------------------------------------------------------

   Every confirmation is this letter (owner, 4 Oct 2026): white paper, black
   type, and the logo the only colour, set as a letter from PFA rather than
   a form's receipt. The logo alone at the top; a serif headline in sentence
   case; "Dear Asha," and the message in serif; the number the person will
   quote set large in bold sans over a black rule; the details below it as
   plain ruled lines, label left and value right; one black button; signed
   "With thanks, People for Animals". No cards, rounded corners, grey panels
   or stage timelines.

   Tables and inline styles throughout, because that is what mail clients
   honour, and no web font, because none arrives in a mail client either.
   The logo is two parts (owner, 8 Oct 2026, a screenshot from Gmail in dark
   mode where the black "PEOPLE FOR ANIMALS" under the mark had vanished into
   the dark ground). The mark, img/mail/logo-mark.png, is the coloured bird
   and hands, which read on paper and on a dark ground alike. The lettering
   under it is TEXT, not part of the picture: a mail app in dark mode
   recolours text (Gmail, Outlook and Apple Mail all turn #111 light) but
   never a picture, and Gmail ignores every way of offering a second, dark
   picture. As text it is ink on paper and light in the dark, with no box
   behind it, and it still reads with images blocked. The old single image,
   img/mail/logo-ink.png, stays in the tree for emails already sent.
   A small style block lets a phone set
   the headline and number smaller; a client that drops it still gets a
   letter that reads, because every number can wrap at its hyphens. */
const INK = '#111111';
const BODY = '#2b2b2b';
const SOFT = '#6b6b6b';
const HAIR = '#d6d6d6';
const SANS = "'Helvetica Neue',Helvetica,Arial,sans-serif";
const SERIF = "Georgia,'Times New Roman',Times,serif";
const ADDRESS = '4-T, DCM Building, 16 Barakhamba Road, New Delhi 110001';
const MARK = '/img/mail/logo-mark.png';
/* The wordmark's face: the logo is set in Trajan, which some readers have;
   the rest get Georgia, in capitals and spaced, which keeps its shape. */
const WORDMARK = "'Trajan Pro',Trajan,Cinzel,Marcellus,Georgia,'Times New Roman',serif";

/* "Asha Rao" is Asha; so are "K. Asha" and "Dr. Asha". An initial or a title
   is not a name to open a letter with. */
function firstName(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  return words.find((word) => !/\.$/.test(word) && word.length > 1) || words[0] || '';
}

/* The site the letter's links and mark point at: the one the request came
   from, never a guess. */
function siteOf(payload) {
  const raw = String((payload && (payload.siteUrl || payload.followUrl)) || '');
  try {
    const url = new URL(raw);
    return /^https?:$/.test(url.protocol) ? url.origin : '';
  } catch (_) {
    return '';
  }
}

/* "Asha," becomes "Dear Asha,"; a greeting that is not a name stays as it is. */
function salutation(greeting) {
  const g = String(greeting || '').trim();
  if (!g) return 'Hello,';
  return /^(hello|hi|thank you|thanks|welcome|dear)\b/i.test(g) ? g : `Dear ${g}`;
}

/* The lead used to follow the greeting on the same line ("Asha, your
   report..."); on its own line it starts with a capital. */
function sentence(text) {
  const t = String(text || '').trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
}

/* The headline was set one thought to a line; as a sentence it is one line. */
function headlineOf(parts) {
  return (Array.isArray(parts) ? parts : [parts]).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

function paragraph(html, extra) {
  return `<tr><td style="padding:14px 0 0;font-family:${SERIF};font-size:17px;line-height:1.65;color:${BODY}${extra || ''}">${html}</td></tr>`;
}

/* How to reach the person, for the inbox (owner, 28 Nov 2026: admins on
   gandhim "cannot copy paste the email ID easily from the form.. make that
   process simpler. though one doesnt actually have to copy them").

   The address sat at the right of a ruled line, beside its label, where a
   phone wraps it and a long press takes the label too, and Gmail makes it a
   link that opens a new email from gandhim's own mailbox, outside the
   thread. Now it has a line of its own, left, large, nothing else on it:
   one tap or double click takes the whole address (user-select: all, where
   the mail app honours it; a long press selects just it everywhere else).
   And the button says the rest: to write to them, nothing needs copying.
   "Write to Asha" opens an email to info@ with this submission's reference
   in the subject, which the site files on it and sends on to them from
   info@, the same way a Reply does. */
function contactHtml(c) {
  if (!c || (!c.email && !c.mobile && !(c.write && c.write.href))) return '';
  const pick = 'font-family:' + SANS + ';font-size:19px;line-height:1.35;font-weight:700;color:' + INK + ';-webkit-user-select:all;user-select:all;word-break:break-all';
  const label = (t) => `<div style="font-family:${SERIF};font-size:14px;font-style:italic;color:${SOFT};padding:0 0 2px">${escapeHtml(t)}</div>`;
  const part = (t, v) => `<tr><td style="padding:14px 0 12px;border-bottom:1px solid ${HAIR}">${label(t)}<div style="${pick}">${escapeHtml(v)}</div></td></tr>`;
  const write = c.write && c.write.href
    ? `<tr><td style="padding:16px 0 0"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="border:1px solid ${INK}"><a href="${escapeHtml(c.write.href)}" style="display:inline-block;padding:12px 20px;font-family:${SANS};font-size:13px;font-weight:700;letter-spacing:.06em;color:${INK};text-decoration:none">${escapeHtml(c.write.label)}</a></td></tr></table></td></tr>`
      + (c.write.note ? `<tr><td style="padding:8px 0 0;font-family:${SERIF};font-size:14px;line-height:1.5;color:${SOFT}">${escapeHtml(c.write.note)}</td></tr>` : '')
    : '';
  return `<tr><td style="padding:22px 0 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${c.email ? part(c.emailLabel || 'Their email', c.email) : ''}${c.mobile ? part('Their mobile', c.mobile) : ''}${write}</table></td></tr>`;
}

/* "Write to Asha": an email to info@ under this one's subject, so it is
   filed on the record and sent on from info@ (lib/inbound-mail.js matches
   the reference in the subject of an email from PFA's own inbox). */
function writeVia(gatewayAt, subject, who) {
  if (!gatewayAt || !CAREGIVER.validEmail(gatewayAt)) return null;
  const s = /^re:/i.test(String(subject || '')) ? String(subject) : `Re: ${subject}`;
  return {
    href: `mailto:${gatewayAt}?subject=${encodeURIComponent(s)}`,
    label: `Write to ${firstName(who) || 'them'}`,
    note: 'No need to copy their address: Reply, or this button, reaches them from info@ and is kept with the record.'
  };
}

/* Rapid Response, on PFA's acknowledgements (owner, 20 Dec 2026): one short
   band at the foot of the letter asking the person to join the RRT network,
   with the one link to rapid-response.in, where the app store links are.
   The hook is what the person gets, worded as what they can ask for, never
   as a promise (owner: people join for what they get); it is not a place
   to report; it is free; and it is an independent initiative, as the
   founder page says. */
const RRT_URL = 'https://rapid-response.in';
const RRT_STORES = {
  ios: { href: 'https://apps.apple.com/in/app/rapid-response/id6758672498', icon: '/img/mail/rrt-iphone.png', small: 'Download on the', big: 'App Store' },
  android: { href: 'https://play.google.com/store/apps/details?id=com.rrt.sos', icon: '/img/mail/rrt-android.png', small: 'Get it on', big: 'Google Play' }
};
const RRT_BLUE = '#2459c9';
const RRT_TINT = '#dde8ff';
const RRT_LINE = '#9fbcf5';
const RRT_ASKS = ['The vet locals trust', 'A foster for a week', 'A lift to the clinic', 'Backup when a feeder is harassed', 'Pet boarding nearby'];
/* one tap to WhatsApp, where most of India shares, with the site's link */
const RRT_SHARE_TEXT = 'Found this: Rapid Response puts animal people in your district in touch. Ask for a vet, a foster, a lift to the clinic. Free. https://rapid-response.in';
const RRT_SHARE = `https://wa.me/?text=${encodeURIComponent(RRT_SHARE_TEXT)}`;
/* The band, in a calm blue (owner, 20 Dec 2026: "not in red"): the SOS
   lens, the line, what you can ask your district for, two store buttons of
   one size, and a single share button asking the reader to bring one more
   person. The hook is always what the reader gets. Images come from the
   site (img/mail), so a mail app that blocks pictures still shows every
   word and every link. */
const RRT_TEXT = [
  'One more thing.',
  '4 crore Indians love animals. Now they can find each other. Rapid Response puts you in touch with the animal people of your district: the vet locals trust, a foster for a week, a lift to the clinic, backup when a feeder is harassed, pet boarding nearby. Free, always.',
  'SOS is for what can\'t wait: a dog hit by a vehicle and bleeding, a feeder being attacked right now. In every note, say what you can do yourself and what you need from others.',
  `Google Play: ${RRT_STORES.android.href}`,
  `App Store: ${RRT_STORES.ios.href}`,
  `Bring one person: ${RRT_URL}`
].join('\n');
function rrtHtml(site) {
  const base = String(site || '').replace(/\/+$/, '') || 'https://peopleforanimalsindia.org';
  const btn = (href, icon, small, big, fill) => `<a href="${href}" style="display:inline-block;width:222px;margin:0 10px 10px 0;background:${fill};border:1px solid ${fill === '#ffffff' ? '#ffffff' : '#111111'};text-decoration:none;vertical-align:top"><table role="presentation" width="222" cellpadding="0" cellspacing="0" border="0" style="width:222px"><tr><td width="46" height="58" style="width:46px;height:58px;padding:0 0 0 14px;vertical-align:middle"><img src="${base}${icon}" width="24" height="24" alt="" style="display:block;width:24px;height:24px;border:0"></td><td style="padding:0 12px 0 6px;vertical-align:middle;font-family:${SANS};white-space:nowrap"><div style="font-size:11px;line-height:1.2;color:${fill === '#ffffff' ? RRT_BLUE : '#d9d9d9'}">${small}</div><div style="font-size:18px;line-height:1.25;font-weight:700;color:${fill === '#ffffff' ? '#111111' : '#ffffff'}">${big}</div></td></tr></table></a>`;
  const chips = RRT_ASKS.map((a) => `<span style="display:inline-block;margin:0 6px 8px 0;padding:7px 11px;border:1px solid ${RRT_LINE};font-family:${SANS};font-size:13px;line-height:1.3;font-weight:600;color:#ffffff">${escapeHtml(a)}</span>`).join('');
  return `<tr><td style="padding:44px 0 10px;font-family:${SERIF};font-size:15px;font-style:italic;color:${SOFT}">One more thing</td></tr>
  <tr><td>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${RRT_BLUE}" style="background:${RRT_BLUE}"><tr><td class="pfa-rrt-in" style="padding:30px 30px 26px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
      <td style="vertical-align:middle;font-family:${SANS};font-size:11px;line-height:1.4;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#ffffff">Rapid Response<br><span style="font-weight:400;letter-spacing:1px;color:${RRT_TINT}">Free, always</span></td>
      <td width="96" align="right" style="vertical-align:middle"><img src="${base}/img/mail/rrt-sos.png" width="96" height="96" alt="SOS" style="display:block;width:96px;height:96px;border:0"></td>
    </tr></table>
    <div class="pfa-rrt" style="padding:14px 0 0;font-family:${SERIF};font-size:34px;line-height:1.08;letter-spacing:-0.4px;color:#ffffff">4 crore Indians love animals. Now they can find each other.</div>
    <div style="padding:14px 0 0;font-family:${SERIF};font-size:17px;line-height:1.55;color:#ffffff">Rapid Response puts you in touch with the animal people of your district. Dogs, cats, cows, pets.</div>
    <div style="padding:22px 0 10px;font-family:${SERIF};font-size:15px;font-style:italic;color:${RRT_TINT}">Ask your district for</div>
    <div>${chips}</div>
    <div style="margin:16px 0 0;padding:14px 16px;background:#1b47a3;font-family:${SERIF};font-size:16px;line-height:1.55;color:#ffffff"><b>SOS is for what can't wait.</b> A dog hit by a vehicle and bleeding. A feeder being attacked right now. Everyone nearby sees it at once.<br><span style="color:${RRT_TINT}">In every note, say what you can do yourself and what you need from others.</span></div>
    <div style="padding:18px 0 12px;font-family:${SERIF};font-size:20px;line-height:1.3;color:#ffffff"><b>Your district, in one app.</b></div>
    <div>${btn(RRT_STORES.android.href, RRT_STORES.android.icon, RRT_STORES.android.small, RRT_STORES.android.big, '#111111')}${btn(RRT_STORES.ios.href, RRT_STORES.ios.icon, RRT_STORES.ios.small, RRT_STORES.ios.big, '#111111')}</div>
    <div style="margin:18px 0 0;padding:18px 0 0;border-top:1px solid ${RRT_LINE};font-family:${SERIF};font-size:20px;line-height:1.3;color:#ffffff"><b>Bring one person.</b></div>
    <div style="padding:6px 0 14px;font-family:${SERIF};font-size:16px;line-height:1.55;color:#ffffff">The more people in your district, the quicker someone has the answer you need.</div>
    <div>${btn(RRT_SHARE, '/img/mail/rrt-share-blue.png', 'Send the link on', 'WhatsApp', '#ffffff')}</div>
    <div style="padding:8px 0 0;font-family:${SANS};font-size:12px;line-height:1.6;color:${RRT_TINT}">More at <a href="${RRT_URL}" style="color:#ffffff;text-decoration:underline">rapid-response.in</a>. An independent community initiative by RapidResponse Labs.</div>
  </td></tr></table>
</td></tr>`;
}

function letter(o) {
  if (PLAIN) return simple(simpleOfLetter(o));
  const site = String(o.siteUrl || '').replace(/\/+$/, '');
  const words = `<span class="pfa-wordmark" style="font-family:${WORDMARK};font-size:15px;line-height:1;letter-spacing:.5px;color:${INK};white-space:nowrap">PEOPLE FOR ANIMALS<span style="font-size:7px;letter-spacing:0;vertical-align:top;padding-left:2px">&trade;</span></span>`;
  const mark = site
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse"><tr><td align="center" style="padding:0"><img src="${escapeHtml(site)}${MARK}" alt="" width="56" style="display:block;width:56px;height:auto;border:0;outline:none;text-decoration:none"></td></tr><tr><td align="center" style="padding:5px 0 0">${words}</td></tr></table>`
    : words;

  /* The number the person will quote: the first row marked big, said as
     theirs ("Your reference"). A big row that is not a number of theirs,
     as in the website alerts, says own: false and keeps its own words
     (20 Dec 2026: an alert read "Your working again since"). */
  const all = (o.rows || []).filter((row) => row && (row.value || row.section));
  const lead = all.find((row) => row.big);
  const rest = all.filter((row) => row !== lead);
  const number = lead
    ? `<tr><td style="padding:36px 0 0;font-family:${SERIF};font-size:15px;font-style:italic;color:${SOFT}">${lead.own === false ? escapeHtml(lead.label) : `Your ${escapeHtml(CONFIRM.inSentence(lead.label))}`}</td></tr>
  <tr><td class="pfa-ref" style="padding:4px 0 14px;font-family:${SANS};font-size:38px;line-height:1.1;font-weight:800;letter-spacing:-0.5px;color:${INK};border-bottom:2px solid ${INK}">${escapeHtml(lead.value)}</td></tr>`
    : (rest.length ? `<tr><td style="padding:30px 0 0;border-bottom:2px solid ${INK};font-size:0;line-height:0">&nbsp;</td></tr>` : '');
  /* a row that only names the block under it (the forms inbox's one layout) */
  const lines = rest.map((row) => (row.section ? `<tr><td colspan="2" style="padding:26px 0 8px;border-bottom:1px solid ${INK};font-family:${SANS};font-size:12px;line-height:1.4;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:${INK}">${escapeHtml(row.section)}</td></tr>` : row.wide ? `<tr><td colspan="2" style="padding:13px 0;border-bottom:1px solid ${HAIR}"><div style="font-family:${SERIF};font-size:15px;line-height:1.4;color:${SOFT};padding:0 0 4px">${escapeHtml(row.label)}</div><div style="font-family:${SANS};font-size:15px;line-height:1.55;color:${row.none ? SOFT : INK};white-space:pre-line;word-break:break-word">${escapeHtml(row.value)}</div></td></tr>` : `<tr>
      <td valign="top" style="padding:13px 16px 13px 0;border-bottom:1px solid ${HAIR};font-family:${SERIF};font-size:15px;line-height:1.4;color:${SOFT};white-space:nowrap">${escapeHtml(row.label)}</td>
      <td valign="top" align="right" style="padding:13px 0;border-bottom:1px solid ${HAIR};font-family:${SANS};font-size:15px;line-height:1.4;font-weight:${row.none ? 400 : 600};color:${row.none ? SOFT : INK}">${/^https?:\/\//i.test(String(row.href || '')) ? `<a href="${escapeHtml(row.href)}" style="color:${INK};text-decoration:underline">${escapeHtml(row.linkText || row.value)}</a>` : row.pick ? `<span style="-webkit-user-select:all;user-select:all;word-break:break-all">${escapeHtml(row.value)}</span>` : escapeHtml(row.value)}${row.flag && !row.none ? `<br><strong style="display:inline-block;margin-top:4px;font-family:${SANS};font-size:13px;font-weight:800;letter-spacing:.5px;text-transform:uppercase;color:#a3251f">${escapeHtml(row.flag)}</strong>` : ''}</td></tr>`)).join('');

  /* What is on its way, what the fee covers: a heading in italic, then the
     items as plain lines. */
  const sections = (o.sections || []).filter((sec) => sec && ((sec.items || []).filter(Boolean).length || sec.note)).map((sec) => {
    const items = (sec.items || []).filter(Boolean);
    return (sec.title ? `<tr><td style="padding:30px 0 4px;font-family:${SERIF};font-size:15px;font-style:italic;color:${SOFT}">${escapeHtml(sec.title)}</td></tr>` : '<tr><td style="padding:16px 0 0"></td></tr>')
      + items.map((item) => `<tr><td style="padding:10px 0;border-bottom:1px solid ${HAIR};font-family:${SERIF};font-size:16px;line-height:1.5;color:${INK}">${escapeHtml(item)}</td></tr>`).join('')
      + (sec.note ? `<tr><td style="padding:${items.length ? 12 : 0}px 0 0;font-family:${SERIF};font-size:15px;line-height:1.6;color:${SOFT}">${escapeHtml(sec.note)}</td></tr>` : '');
  }).join('');

  /* the photographs themselves, in the body (Smt. Maneka Sanjay Gandhi, 6 Dec
     2026: "When i want to see photos, they never come"): each at the width
     of the letter, its own name under it */
  const photos = (o.photos || []).filter((ph) => ph && ph.cid).map((ph) => `<tr><td style="padding:18px 0 0"><img src="cid:${escapeHtml(ph.cid)}" alt="${escapeHtml(ph.label || 'Photograph')}" width="600" style="display:block;width:100%;max-width:600px;height:auto;border:1px solid ${HAIR}"></td></tr>
  <tr><td style="padding:6px 0 0;font-family:${SANS};font-size:12px;line-height:1.4;color:${SOFT}">${escapeHtml(ph.label || '')}</td></tr>`).join('');
  const button = o.button && o.button.url
    ? `<tr><td style="padding:30px 0 0"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="${INK}" style="background:${INK}"><a href="${escapeHtml(o.button.url)}" style="display:inline-block;padding:15px 24px;font-family:${SANS};font-size:15px;font-weight:700;color:#ffffff;text-decoration:none">${escapeHtml(o.button.label)}</a></td></tr></table></td></tr>`
    : '';
  const after = o.afterHtml
    ? `<tr><td style="padding:12px 0 0;font-family:${SERIF};font-size:15px;line-height:1.55;color:${SOFT}">${o.afterHtml}</td></tr>`
    : '';
  const fine = (o.fine || []).filter(Boolean).map(escapeHtml).join(' ');
  const preheader = o.preheader
    ? `<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;color:#ffffff">${escapeHtml(o.preheader)}${'&#847;&zwnj;&nbsp;'.repeat(40)}</div>`
    : '';

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${escapeHtml(o.title)}</title>
<style>@media only screen and (max-width:520px){.pfa-h1{font-size:36px !important}.pfa-ref{font-size:28px !important}.pfa-rrt{font-size:27px !important}.pfa-rrt-in{padding:24px 20px 20px !important}}</style></head>
<body style="margin:0;padding:0;background:#ffffff">${preheader}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="background:#ffffff"><tr><td align="center" style="padding:36px 20px 48px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%">
  <tr><td>${mark}</td></tr>
  ${o.kicker ? `<tr><td style="padding:48px 0 0;font-family:${SERIF};font-size:15px;font-style:italic;color:${SOFT}">${escapeHtml(o.kicker)}</td></tr>` : ''}
  ${headlineOf(o.headline) ? `<tr><td class="pfa-h1" style="padding:${o.kicker ? 6 : 56}px 0 0;font-family:${SERIF};font-size:46px;line-height:1.05;letter-spacing:-0.5px;color:${INK}">${escapeHtml(headlineOf(o.headline))}</td></tr>` : ''}
  ${o.greeting === null ? '<tr><td style="padding:14px 0 0"></td></tr>' : `<tr><td style="padding:28px 0 0;font-family:${SERIF};font-size:18px;line-height:1.6;color:${INK}">${escapeHtml(salutation(o.greeting))}</td></tr>`}
  ${o.lead ? paragraph(escapeHtml(sentence(o.lead))) : ''}
  ${o.contactLast ? '' : contactHtml(o.contact)}
  ${(o.bodyHtml || []).map((html) => paragraph(html)).join('')}
  ${o.contactLast ? contactHtml(o.contact) : ''}
  ${o.urgent ? paragraph(escapeHtml(o.urgent), `;font-weight:bold;color:${INK}`) : ''}
  ${number}
  ${lines ? `<tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${lines}</table></td></tr>` : ''}
  ${photos}${sections}${button}${after}
  ${o.signoff === false ? '' : `<tr><td style="padding:36px 0 0;font-family:${SERIF};font-size:17px;line-height:1.6;color:${BODY}">${o.signoff ? String(o.signoff).split('\n').map((line, i) => i ? `<div style="color:${INK}">${escapeHtml(line)}</div>` : `<div>${escapeHtml(line)}</div>`).join('') : `<div>With thanks,</div><div style="color:${INK}">People for Animals</div>`}</td></tr>`}
  ${o.rrt ? rrtHtml(site) : ''}
  <tr><td style="padding:40px 0 0"><div style="border-top:1px solid ${HAIR};font-size:0;line-height:0">&nbsp;</div></td></tr>
  <tr><td style="padding:14px 0 0;font-family:${SANS};font-size:12px;line-height:1.7;color:${SOFT}">${fine ? `<div>${fine}</div>` : ''}<div>People for Animals &middot; ${ADDRESS}</div></td></tr>
</table>
</td></tr></table>
</body></html>`;
}

/* The 80G receipt, after paying (owner, 10 Nov 2026: "dont ask for
   uploading whatever before the payment. after payment send a link over
   email which asks to upload those in the page if one needs tax exempt
   receipt"): the link to tax-receipt.html, only while nothing is on record
   (lib/routes/payment/response.js taxUrlFor). */
function taxUrlOf(p) {
  const url = String((p && p.taxUrl) || '');
  return /^https:\/\/[^\s"<>]+\/tax-receipt\.html#o=[A-Z0-9-]+&k=[A-Za-z0-9_-]+$/.test(url) ? url : '';
}
function taxLink(p) {
  const url = taxUrlOf(p);
  return url ? `Need the 80G tax receipt? <a href="${escapeHtml(url)}" style="color:#111111;text-decoration:underline">Add your PAN or Aadhaar</a>, with a photo of the card. It takes a minute.` : '';
}
function taxText(p) {
  const url = taxUrlOf(p);
  return url ? `Need the 80G tax receipt? Add your PAN or Aadhaar, with a photo of the card: ${url}` : '';
}

/* The line under a number: what following it asks for. */
const FOLLOW_NOTE = 'To follow it you will be asked for this number and the email or mobile you gave, so that only you can see it.';

/* The threading headers for an email about a submission (lib/mail-thread.js).
   `part` names this email; `answers` names the part it continues, if any,
   so In-Reply-To and References point at it. Nothing is set for a record
   that has no threadId (those written before threads existed), and the
   email still goes. */
function threadHeaders(payload, part, answers) {
  const p = payload || {};
  const reference = p.reference || p.applicationRef || p.memberId;
  if (!reference || !MT.isThreadId(p.threadId)) return { messageId: '', inReplyTo: '', references: '' };
  const domain = MT.domainOf(sender());
  const messageId = MT.messageId({ reference, threadId: p.threadId, part }, domain);
  const earlier = answers ? MT.messageId({ reference, threadId: p.threadId, part: answers }, domain) : '';
  return { messageId, inReplyTo: earlier, references: earlier ? MT.references(p.references || [], earlier) : '' };
}

/* The admin panel, open at the section a report is about (owner, 4 Nov
   2026: "each report should have option to login to admin panel"):
   admin.html#tab=<section>. The panel asks the reader to sign in first,
   then opens that section (or the first one they may see). */
function panelLink(tab) {
  const base = require('./weekly-digest').panelUrl();
  return tab ? `${base}#tab=${encodeURIComponent(tab)}` : base;
}
const PANEL_BUTTON = 'Sign in to the admin panel';
/* each section report's own section of the panel (lib/section-report.js KINDS) */
const SECTION_TABS = { volunteers: 'volunteers', jobs: 'employees', interns: 'internship', shop: 'shop', caregivers: 'caregivers', members: 'membership' };

/* The payments report, monthly or for a period (lib/finance-report.js). */
function paymentsReport(payload, period) {
  const p = payload || {};
  const heads = Array.isArray(p.heads) ? p.heads : [];
  const cell = (v, extra) => `<td style="padding:8px 8px 8px 0;border-bottom:1px solid ${HAIR};font-family:${SANS};font-size:13px;line-height:1.45;color:${INK};vertical-align:top${extra || ''}">${escapeHtml(v)}</td>`;
  const th = (v, extra) => `<th align="left" style="padding:8px 8px 8px 0;border-bottom:2px solid ${INK};font-family:${SANS};font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:${SOFT};font-weight:700${extra || ''}">${escapeHtml(v)}</th>`;
  const summary = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:8px 0 0">`
    + `<tr>${th('Category')}${th('Payments', ';text-align:right')}${th('Subtotal', ';text-align:right')}</tr>`
    + heads.map((h) => `<tr>${cell(h.label)}${cell(String(h.count), ';text-align:right')}${cell(h.subtotal, ';text-align:right;white-space:nowrap')}</tr>`).join('')
    + `<tr><td style="padding:12px 8px 0 0;font-family:${SANS};font-size:15px;font-weight:800;color:${INK}">Grand total</td><td align="right" style="padding:12px 8px 0 0;font-family:${SANS};font-size:15px;font-weight:800;color:${INK}">${escapeHtml(String(p.count || 0))}</td><td align="right" style="padding:12px 0 0;font-family:${SANS};font-size:15px;font-weight:800;color:${INK};white-space:nowrap">${escapeHtml(p.total || '')}</td></tr>`
    + `</table>`;
  const sections = heads.map((h) => {
    const title = `<div style="margin:30px 0 4px;font-family:${SERIF};font-size:20px;color:${INK}">${escapeHtml(h.label)}</div>`
      + `<div style="font-family:${SANS};font-size:13px;color:${SOFT}">${escapeHtml(String(h.count))} payment${h.count === 1 ? '' : 's'} &middot; subtotal ${escapeHtml(h.subtotal)}</div>`;
    if (!h.count) return title;
    const rows = (h.rows || []).map((r) => `<tr>${cell(r.name)}${cell(`${r.date}, ${r.time}`, ';white-space:nowrap')}${cell(r.purpose)}${cell(r.amount, ';text-align:right;white-space:nowrap')}${cell(r.status)}${cell([r.orderId, r.reference].filter(Boolean).join(' / '), ';font-size:12px')}</tr>`).join('');
    return title + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:10px 0 0">`
      + `<tr>${th('Payer')}${th('Paid on (IST)')}${th('Purpose')}${th('Amount', ';text-align:right')}${th('Status')}${th('Transaction / reference')}</tr>${rows}</table>`
      + (h.more > 0 ? `<div style="margin:8px 0 0;font-family:${SANS};font-size:12px;color:${SOFT}">and ${escapeHtml(String(h.more))} more in the attached CSV</div>` : '');
  }).join('');
  /* a month that brings in the old site's payments says how each was counted once */
  const rec = p.reconciliation;
  const recHtml = rec && rec.summary ? (() => {
    const s = rec.summary;
    const line = (label, value) => `<tr><td style="padding:7px 8px 7px 0;border-bottom:1px solid ${HAIR};font-family:${SANS};font-size:13px;color:${INK}">${escapeHtml(label)}</td><td align="right" style="padding:7px 0;border-bottom:1px solid ${HAIR};font-family:${SANS};font-size:13px;font-weight:700;color:${INK}">${escapeHtml(String(value))}</td></tr>`;
    const listOf = (title, items) => (items && items.length ? `<div style="margin:14px 0 4px;font-family:${SANS};font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:${SOFT}">${escapeHtml(title)}</div>` + items.map((t) => `<div style="padding:4px 0;font-family:${SANS};font-size:13px;line-height:1.45;color:${INK}">${escapeHtml(t)}</div>`).join('') : '');
    return `<div style="margin:30px 0 4px;font-family:${SERIF};font-size:20px;color:${INK}">How this month was reconciled</div>`
      + (rec.note ? `<div style="font-family:${SANS};font-size:13px;line-height:1.5;color:${SOFT}">${escapeHtml(rec.note)} Each payment is counted once, matched by its gateway identifiers (CCAvenue order id, tracking number, bank reference), never by name or amount.</div>` : '')
      + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:10px 0 0">`
      + line('Old site records', s.oldSite) + line('New site records', s.newSite) + line('On both sites, counted once', s.matched)
      + line('Counted in this report', s.counted) + line('Confirmed with CCAvenue', s.confirmed) + line('Amount corrected to CCAvenue\u2019s', s.corrected)
      + line('Not confirmed with CCAvenue (counted as recorded)', s.unconfirmed) + line('Left out: not successful at CCAvenue', s.excluded)
      + `</table>`
      + listOf('Counted once', rec.matched) + listOf('Left out', rec.excluded) + listOf('Amount corrected', rec.corrected)
      + listOf('Not confirmed with CCAvenue', rec.unconfirmed) + listOf('Alike, but different payments (both counted)', rec.lookalikes);
  })() : '';
  const html = letter({
    title: `PFA payments report: ${p.label || ''}`,
    preheader: `${p.label}: ${p.count || 0} successful payments, ${p.total || ''}.`,
    siteUrl: siteOf(p),
    kicker: period ? 'Payments report' : 'Monthly payments report',
    headline: p.label || '',
    greeting: null,
    lead: `${period ? `Every successful payment PFA's website took${p.purpose ? ` for ${p.purpose}` : ''} ${periodWords(p.label)}, India time: ` : `Every successful payment PFA's website took in ${p.label}, India time: `}${p.count || 0} payment${Number(p.count) === 1 ? '' : 's'}, ${p.total || ''} in all. They are grouped below by what they were for, each with its subtotal. The full list, with bank and CCAvenue references, is in the attached CSV (${p.csvName || 'CSV'}).`,
    bodyHtml: [summary, recHtml, sections].filter(Boolean),
    button: { label: PANEL_BUTTON, url: panelLink('payments') },
    signoff: period ? 'Sent from the PFA website\u2019s admin panel.' : 'Sent automatically by the PFA website on the 1st of the month.',
    fine: [
      'Only payments that CCAvenue confirmed as successful are counted. Rupee and dollar payments are totalled separately.',
      'Amounts are as paid; refunds, if any, are not shown here.'
    ]
  });
  const text = textFrom([
    `PFA payments report: ${p.label}`,
    `${p.count || 0} successful payments, ${p.total || ''}.`,
    ...heads.map((h) => `${h.label}: ${h.count} payment${h.count === 1 ? '' : 's'}, ${h.subtotal}`),
    `Grand total: ${p.total || ''}`,
    `The full list is in the attached CSV (${p.csvName || 'CSV'}).`,
    `Admin panel: ${panelLink('payments')}`
  ]);
  return { subject: `PFA payments report: ${period && p.purpose ? `${p.purpose}, ` : ''}${p.label} (${p.count || 0} payments, ${p.total || ''})`, html, text };
}

/* A certificate for any purpose but the internship (owner, 15 Nov 2026:
   "create certificate variants for different purposes"): a volunteer
   thanked, a participant, someone recognised, a donor. The certificate is
   attached as a PDF and is online, like the internship's. */
function certificateLetter(p) {
  const K = require('./certificate-kinds');
  const kind = K.kindOf(p.kind) || 'volunteer';
  const title = K.titleOf(kind);
  const first = firstName(p.name);
  const site = siteOf(p);
  const long = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '')); return m ? `${Number(m[3])} ${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][Number(m[2]) - 1]} ${m[1]}` : ''; };
  const safe = (u) => (/^https:\/\/[^\s"'<>]+$/.test(String(u || '')) ? String(u) : '');
  const live = safe(p.certificateUrl);
  const verify = safe(p.verifyUrl);
  const line = String(p.line || K.lineOf({ kind }) || '').trim();
  const day = long(p.date || p.issuedOn);
  const why = {
    volunteer: `thank you for your service: ${line}. People for Animals is grateful for the time and care you have given the animals.`,
    participation: `thank you for taking part in ${line}${p.date ? ` on ${day}` : ''}, and for standing up for the animals around you.`,
    recognition: `People for Animals recognises you for ${line}. Thank you for showing what one person can do for animals.`,
    donor: `thank you for ${line.charAt(0).toLowerCase() + line.slice(1)}. Your kindness feeds, heals and shelters animals across India.`
  }[kind];
  const where = live
    ? 'Your certificate is attached as a PDF, and it is online at the link below, where you can download it again and share it. Anyone with the link can see it is genuine.'
    : 'Your certificate is attached as a PDF. Anyone can check that it is genuine, with its number, at the link below.';
  const html = letter({
    title: `Your PFA ${title.toLowerCase()}`,
    preheader: `Your PFA ${title.toLowerCase()}, ${p.number || ''}, is attached.`,
    siteUrl: site,
    kicker: title,
    headline: 'Your certificate.',
    greeting: first ? `${first},` : 'Hello,',
    lead: `${why} ${where}`,
    rows: [
      { label: 'Certificate number', value: p.number || '', big: true },
      { label: 'Name', value: p.name || '' },
      { label: K.KINDS[kind].line.mail, value: line },
      { label: 'Issued on', value: long(p.issuedOn) }
    ],
    button: live ? { label: 'See your certificate', url: live } : (verify ? { label: 'Check it is genuine', url: verify } : null),
    afterHtml: live
      ? `Your certificate: <a href="${escapeHtml(live)}" style="color:#111111;text-decoration:underline">${escapeHtml(live)}</a>`
      : (verify ? `The check: <a href="${escapeHtml(verify)}" style="color:#111111;text-decoration:underline">${escapeHtml(verify)}</a>` : '')
  });
  const text = textFrom([
    `${first ? `${first}, ` : ''}${why} Your certificate is attached as a PDF.`,
    `Certificate number: ${p.number || ''}`,
    `Name: ${p.name || ''}`,
    `${K.KINDS[kind].line.mail}: ${line}`,
    `Issued on: ${long(p.issuedOn)}`,
    live ? `See it, download it and share it: ${live}` : '',
    verify && !live ? `Anyone can check it is genuine: ${verify}` : ''
  ].filter(Boolean));
  return { subject: `Your PFA ${title.toLowerCase()} - ${p.number || ''}`.trim(), html, text };
}

/* how a period reads inside a sentence: "from 1 Dec 2026 to 7 Dec 2026",
   "on 7 Dec 2026", "up to 7 Dec 2026", "in November 2026" */
function periodWords(label) {
  const l = String(label || '').trim();
  const upTo = /^(?:all time )?up to (.+)$/i.exec(l);
  if (upTo) return `up to ${upTo[1]}`;
  if (/^\d{1,2} \w{3} \d{4} to \d{1,2} \w{3} \d{4}$/.test(l)) return `from ${l}`;
  if (/^\d{1,2} \w{3} \d{4}$/.test(l)) return `on ${l}`;
  return `in ${l}`;
}

const TEMPLATES = {
  /* The back office approved the application and gave the card its
     number (owner, 24 Oct 2026: "card wont be issued to the applicant
     without it being approved by the team at the back office. and only
     physical card will go to the applicant"). So this is a notice, not a
     card: no card number, no link to one, nothing to download or show. The
     printed card is the only copy and it comes by post; the number is on it. */
  card_issued(payload) {
    const p = payload || {};
    const hello = firstName(p.name) ? `${firstName(p.name)}, y` : 'Y';
    const postTo = (Array.isArray(p.postTo) ? p.postTo : [p.postTo]).filter(Boolean).join(', ');
    const ref = p.applicationRef || p.reference || '';
    return {
      subject: `Your Colony Caregiver Card is approved${ref ? ` - ${ref}` : ''}`,
      html: shell({
        heading: 'Your card is approved.',
        intro: `${hello}our application has been approved by People for Animals. ${p.cardUrl ? 'Your Colony Caregiver Card is online now: open it on your phone to show it, and anyone can check it is genuine. The printed card will be posted to you.' : 'Your Colony Caregiver Card is now being printed, and the printed card will be posted to you.'}`,
        rows: [
          { label: 'Application number', value: ref },
          { label: 'Approved on', value: formatDate(p.issuedAt) },
          { label: 'Valid until', value: formatDate(p.validUntil) },
          { label: 'Posting to', value: postTo }
        ],
        cta: /^https:\/\/[^\s"'<>]+$/.test(String(p.cardUrl || '')) ? { label: 'Open your card', url: String(p.cardUrl) } : p.followUrl ? { label: 'Follow your application', url: p.followUrl } : null,
        footnote: 'You will be emailed again when the card is in the post. If the address above is wrong, write to us now through Ask PFA, quoting the application number.'
      }),
      text: textFrom([
        `${hello}our application has been approved by People for Animals. ${p.cardUrl ? 'Your Colony Caregiver Card is online now: open it on your phone to show it, and anyone can check it is genuine. The printed card will be posted to you.' : 'Your Colony Caregiver Card is now being printed, and the printed card will be posted to you.'}`,
        p.cardUrl ? `Your card: ${p.cardUrl}` : '',
        ref ? `Application number: ${ref}` : '',
        `Approved on: ${formatDate(p.issuedAt)}`,
        p.validUntil ? `Valid until: ${formatDate(p.validUntil)}` : '',
        postTo ? `Posting to: ${postTo}` : '',
        p.followUrl ? `Follow your application: ${p.followUrl}` : '',
        'You will be emailed again when the card is in the post. If the address above is wrong, write to us now through Ask PFA, quoting the application number.'
      ])
    };
  },

  /* The printed card has gone into the post (Mark as posted, in the panel).
     Like the approval, it carries no card number: that is on the card. */
  card_posted(payload) {
    const p = payload || {};
    const hello = firstName(p.name) ? `${firstName(p.name)}, y` : 'Y';
    const postTo = (Array.isArray(p.postTo) ? p.postTo : [p.postTo]).filter(Boolean).join(', ');
    const ref = p.applicationRef || p.reference || '';
    return {
      subject: `Your Colony Caregiver Card is in the post${ref ? ` - ${ref}` : ''}`,
      html: shell({
        heading: 'Your card is in the post.',
        intro: `${hello}our printed Colony Caregiver Card was posted to you on ${formatDate(p.postedAt)}. Carry it when you feed, and show it when you are asked.`,
        rows: [
          { label: 'Posted on', value: formatDate(p.postedAt) },
          { label: 'Posted to', value: postTo },
          { label: 'Application number', value: ref }
        ],
        footnote: 'Post within India usually takes a few working days. If the card has not arrived in two weeks, write to us through Ask PFA, quoting the application number.'
      }),
      text: textFrom([
        `${hello}our printed Colony Caregiver Card was posted to you on ${formatDate(p.postedAt)}. Carry it when you feed, and show it when you are asked.`,
        postTo ? `Posted to: ${postTo}` : '',
        ref ? `Application number: ${ref}` : '',
        'Post within India usually takes a few working days. If the card has not arrived in two weeks, write to us through Ask PFA, quoting the application number.'
      ])
    };
  },

  /* A reply written by a member of staff. Their text is the body; it is
     escaped and its line breaks kept, so nothing they type can become
     markup and nothing they meant as a paragraph is lost.

     It answers the confirmation the person was sent: same subject with
     "Re:", In-Reply-To and References naming that confirmation's
     Message-ID, so Gmail and Outlook show it in the same conversation. Its
     own Message-ID names the submission and the thread, so the person's
     answer to it is filed on the same record. */
  submission_reply(payload) {
    const paragraphs = String(payload.text || '').split(/\n{2,}/).map((para) => escapeHtml(para).replace(/\n/g, '<br>'));
    const what = String(payload.kindLabel || 'submission').toLowerCase();
    const thread = threadHeaders(payload, `reply.${Number(payload.n) || 1}`, 'confirm');
    return {
      subject: payload.threadSubject ? `Re: ${payload.threadSubject}` : `Re: ${payload.reference} - a reply from People for Animals`,
      messageId: thread.messageId,
      inReplyTo: thread.inReplyTo,
      references: thread.references,
      html: letter({
        title: `A reply about ${payload.reference}`,
        preheader: `A reply from People for Animals about ${payload.reference}.`,
        siteUrl: siteOf(payload),
        kicker: `About your ${what} ${payload.reference}`,
        headline: '',
        greeting: firstName(payload.name) ? `${firstName(payload.name)},` : 'Hello,',
        bodyHtml: paragraphs,
        button: payload.followUrl ? { label: 'See where it stands', url: payload.followUrl } : null,
        signoff: payload.signoff || '',
        fine: [`${payload.replyHint || 'You can reply to this email and it will reach PFA.'} Please keep the reference number in the subject.`]
      }),
      text: textFrom([
        firstName(payload.name) ? `${firstName(payload.name)},` : 'Hello,',
        '',
        String(payload.text || ''),
        '',
        payload.signoff || 'People for Animals',
        '',
        `About your ${what} ${payload.reference}.`,
        payload.followUrl ? `See where it stands: ${payload.followUrl}` : ''
      ])
    };
  },

  staff_invite(payload) {
    const what = Array.isArray(payload.modules) && payload.modules.length ? payload.modules.join(', ') : '';
    const again = payload.reason === 'reset';
    return {
      subject: again ? 'Set a new password for the PFA admin panel' : 'You have been given access to the PFA admin panel',
      html: shell({
        heading: again ? 'Set a new password.' : 'You are in.',
        intro: `${firstName(payload.name) ? firstName(payload.name) + ', y' : 'Y'}ou ${again ? 'asked for a new password for' : 'have been given access to'} the People for Animals admin panel`
          + (again ? '.' : ` as ${payload.role === 'super' ? 'a super admin' : 'staff'}${what ? `, with: ${what}` : ''}.`)
          + ' Use the button below to set your password.',
        /* owner, 16 Nov 2026, of "it works once and only for a little while":
           "sounds bad"; the plain security line most services send */
        rows: [{ label: 'Sign in at', value: payload.adminUrl }],
        cta: { label: 'Set my password', url: payload.link },
        footnote: [
          /* Firebase's password-reset link lasts one hour (owner, 16 Nov 2026:
             "after a short time is not measurable right.. so be specific") */
          'For your security, this link can be used once and expires 1 hour after this email was sent. If it has expired, open the sign-in page and choose Email me a link to set a new password.',
          'If you did not expect this, ignore it and nothing happens. Nobody at PFA will ever ask you for your password.'
        ]
      }),
      text: textFrom([
        `${firstName(payload.name) ? firstName(payload.name) + ', y' : 'Y'}ou ${again ? 'asked for a new password for' : 'have been given access to'} the People for Animals admin panel${again || !what ? '' : ', with: ' + what}.`,
        `Set your password: ${payload.link}`,
        'For your security, this link can be used once and expires 1 hour after this email was sent.',
        `Then sign in at ${payload.adminUrl}`
      ])
    };
  },

  /* The unit portal (lib/unit-portal.js, owner, 29 Nov 2026). A new unit's
     authorised representative, told their unit's portal is ready and how to
     set their own password; a person a lead adds; a fresh password link.
     The link is the site's own (unit-portal/#setup=...), good for seven
     days and one use (lib/unit-accounts.js). */
  unit_welcome(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const expires = p.expiresAt ? formatDate(p.expiresAt) : '';
    const intro = `${first ? first + ', ' : ''}${p.unitName || 'your unit'} now has its own portal with People for Animals, and you are its lead. Set your password with the button below, then sign in with this email address.`;
    const can = ['Keep the intake diary: every animal rescued or caught, when and from where, with photographs (their time and place are read from the pictures)', 'Keep each animal’s record, treatments, vaccinations and follow-ups', 'Keep the unit’s money: donations, funds received, money disbursed and expenses', 'Add your team, each with their own login', 'Your weekly report goes to PFA headquarters by itself every Monday'];
    return {
      subject: `Your unit's portal is ready: ${p.unitName || 'People for Animals'}`,
      html: letter({
        title: 'Your unit’s portal is ready', preheader: `Set your password for ${p.unitName || 'your unit'}’s portal.`, siteUrl: p.siteUrl || '',
        kicker: p.unitName || 'People for Animals', headline: 'Your unit’s portal is ready.', greeting: null, lead: intro,
        rows: [{ label: 'Your login', value: 'This email address' }, { label: 'Your role', value: p.role || 'Unit lead' }, { label: 'Sign in at', value: p.portalUrl || '' }],
        sections: [{ title: 'What it is for', items: can }],
        button: p.link ? { label: 'Set my password', url: p.link } : null,
        signoff: 'People for Animals, headquarters',
        fine: [`For your security, the link works once and expires in 7 days${expires ? ' (' + expires + ')' : ''}. If it has expired, open the portal and choose Forgot your password.`, 'Nobody at PFA will ever ask you for your password. If you did not expect this email, ignore it.']
      }),
      text: textFrom([intro, '', ...can.map((x) => '- ' + x), '', `Set your password: ${p.link || ''}`, 'The link works once and expires in 7 days.', `Sign in at ${p.portalUrl || ''}`])
    };
  },

  /* The partner portal (19 Dec 2026): a partner's user is added by PFA, or
     asks for a new password, and is sent a link to set their own. */
  partner_portal_link(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const reset = p.reason === 'reset';
    /* a white-labelled partner's own dashboard (lib/channel/brand.js) is
       called by its own name; the shared portal by PFA's */
    const place = p.dashboard ? `the ${p.dashboard}` : 'the People for Animals partner portal';
    const intro = reset
      ? `${first ? first + ', here' : 'Here'} is the link to set a new password for ${place}.`
      : `${first ? first + ', you' : 'You'} have been given access to ${place}${p.dashboard ? '' : ` for ${p.partnerName || 'your organisation'}`}, as ${String(p.role || 'a user').toLowerCase()}. Set your password with the button below, then sign in with this email address.`;
    return {
      subject: reset ? `Set a new password for ${p.dashboard ? `the ${p.dashboard}` : 'the PFA partner portal'}` : (p.dashboard ? `Your access to the ${p.dashboard}` : `Your access to the PFA partner portal for ${p.partnerName || 'your organisation'}`),
      html: letter({
        title: reset ? 'Set a new password' : (p.dashboard ? `Your access to the ${p.dashboard}` : 'Your access to the partner portal'), preheader: 'Set your password to sign in.', siteUrl: p.siteUrl || '',
        kicker: p.partnerName || 'People for Animals', headline: reset ? 'Set a new password.' : 'Welcome.', greeting: null, lead: intro,
        rows: [{ label: 'Your login', value: 'This email address' }].concat(reset ? [] : [{ label: 'Your role', value: p.role || '' }]).concat([{ label: 'Sign in at', value: p.portalUrl || '' }]),
        button: p.link ? { label: reset ? 'Set a new password' : 'Set my password', url: p.link } : null,
        signoff: 'People for Animals',
        fine: ['For your security, the link works once and expires in 7 days.', 'The portal shows only what was referred to your organisation by People for Animals. Nobody at PFA will ever ask you for your password.']
      }),
      text: textFrom([intro, '', `Set your password: ${p.link || ''}`, 'The link works once and expires in 7 days.', `Sign in at ${p.portalUrl || ''}`])
    };
  },
  unit_member_invite(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const intro = `${first ? first + ', ' : ''}${p.invitedBy ? p.invitedBy + ' has' : 'You have been'} ${p.invitedBy ? 'added you to' : 'added to'} ${p.unitName || 'your unit'}’s portal with People for Animals, as ${String(p.role || 'Staff').toLowerCase()}. Set your password with the button below, then sign in with this email address.`;
    return {
      subject: `You have been added to ${p.unitName || 'your unit'}'s portal`,
      html: letter({
        title: 'You have been added to the unit’s portal', preheader: 'Set your password to start.', siteUrl: p.siteUrl || '',
        kicker: p.unitName || 'People for Animals', headline: 'Welcome to the team.', greeting: null, lead: intro,
        rows: [{ label: 'Your login', value: 'This email address' }, { label: 'Your role', value: p.role || 'Staff' }, { label: 'Sign in at', value: p.portalUrl || '' }],
        button: p.link ? { label: 'Set my password', url: p.link } : null,
        signoff: 'People for Animals, headquarters',
        fine: ['For your security, the link works once and expires in 7 days. If it has expired, open the portal and choose Forgot your password.', 'Nobody at PFA will ever ask you for your password.']
      }),
      text: textFrom([intro, '', `Set your password: ${p.link || ''}`, 'The link works once and expires in 7 days.', `Sign in at ${p.portalUrl || ''}`])
    };
  },

  unit_password_link(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const intro = `${first ? first + ', s' : 'S'}et a new password for ${p.unitName || 'your unit'}’s portal with the button below.`;
    return {
      subject: 'Set a new password for your unit\'s portal',
      html: letter({
        title: 'Set a new password', preheader: 'A link to set a new password.', siteUrl: p.siteUrl || '',
        kicker: p.unitName || 'People for Animals', headline: 'Set a new password.', greeting: null, lead: intro,
        rows: [{ label: 'Sign in at', value: p.portalUrl || '' }],
        button: p.link ? { label: 'Set a new password', url: p.link } : null,
        signoff: 'People for Animals, headquarters',
        fine: ['The link works once and expires in 7 days.', 'If you did not ask for this, ignore it: your password stays as it is. Nobody at PFA will ever ask you for your password.']
      }),
      text: textFrom([intro, `Set a new password: ${p.link || ''}`, 'The link works once and expires in 7 days.'])
    };
  },

  /* The weekly report (lib/unit-report.js): to PFA headquarters for every
     unit, with no money (scope 'hq'); or to a unit, its own (scope 'unit'). */
  unit_weekly_report(payload) {
    const p = payload || {};
    const w = p.week || {};
    const span = `${formatDate(w.from)} to ${formatDate(w.to)}`;
    if (p.scope === 'unit') {
      const lead = `${p.unitName || 'Your unit'}’s week, ${span}, as kept in the portal. The same report has gone to PFA headquarters${(p.money || []).length ? ', and the money part to its accounts team' : ''}.`;
      return {
        subject: `${p.unitName || 'Your unit'}: weekly report, ${span}`,
        html: letter({
          title: 'Your weekly report', preheader: (p.animals || [])[0] || '', siteUrl: p.siteUrl || '', kicker: p.unitName || '', headline: 'Your week.', greeting: null, lead,
          sections: [{ title: 'Animals', items: p.animals || [] }, { title: 'Money', items: p.money || [] }],
          button: p.portalUrl ? { label: 'Open the portal', url: p.portalUrl } : null, signoff: 'People for Animals, headquarters',
          fine: ['Sent by the PFA unit portal every Monday morning.']
        }),
        text: textFrom([lead, '', 'Animals:', ...(p.animals || []), '', 'Money:', ...(p.money || [])])
      };
    }
    const units = Array.isArray(p.units) ? p.units : [];
    const lead = `${p.early ? 'An early report, sent from the unit’s portal' : 'The units’ week'}, ${span}: ${units.length} ${units.length === 1 ? 'unit' : 'units'}.${(p.quiet || []).length ? ` Nothing was written all week by: ${p.quiet.join(', ')}.` : ''} Money goes to the accounts team separately.`;
    return {
      subject: `PFA units: weekly report, ${span}`,
      html: letter({
        title: 'Units’ weekly report', preheader: lead.slice(0, 120), siteUrl: p.siteUrl || '', kicker: 'PFA units', headline: 'The units’ week.', greeting: null, lead,
        sections: units.map((u) => ({ title: `${u.name}${u.city && !String(u.name).includes(u.city) ? ', ' + u.city : ''}`, items: u.lines || [] })),
        signoff: false, fine: ['Sent by the PFA unit portal every Monday morning. Each unit’s report is also kept in the panel, under Unit portals.']
      }),
      text: textFrom([lead, '', ...units.map((u) => [u.name, ...(u.lines || []), ''].join('\n'))])
    };
  },

  unit_weekly_money(payload) {
    const p = payload || {};
    const w = p.week || {};
    const span = `${formatDate(w.from)} to ${formatDate(w.to)}`;
    const units = Array.isArray(p.units) ? p.units : [];
    const lead = `The units’ money, ${span}, as each unit wrote it in its portal${p.early ? ' (an early report, sent from the unit’s portal)' : ''}.`;
    return {
      subject: `PFA units: money, ${span}`,
      html: letter({
        title: 'Units’ money', preheader: lead, siteUrl: p.siteUrl || '', kicker: 'PFA units, accounts', headline: 'The units’ money.', greeting: null, lead,
        sections: units.map((u) => ({ title: u.name, items: u.lines || [] })), signoff: false,
        fine: ['Amounts in rupees, as the units wrote them; voided entries are left out.']
      }),
      text: textFrom([lead, '', ...units.map((u) => [u.name, ...(u.lines || []), ''].join('\n'))])
    };
  },

  /* A shop order, paid. The shopper's record of what they bought, what they
     paid and where it is going, with the order number to quote. A purchase
     is not a gift, so nothing here mentions 80G. */
  shop_order_confirmed(payload) {
    const rupees = (n) => '₹' + String(Number(n || 0));
    const delivery = Number(payload.shipping) > 0 ? rupees(payload.shipping) : 'Free';
    const first = firstName(payload.name);
    const site = siteOf(payload);
    const items = (Array.isArray(payload.items) ? payload.items : []).map((i) => `${SHOP.describe(i)}, ${rupees(i.lineTotal)}`);
    const d = payload.delivery || {};
    const address = [...new Set([d.name, d.address, d.city, d.district, `${d.state || ''} ${d.zip || ''}`.trim(), d.tel ? `Mobile ${d.tel}` : ''].filter(Boolean))];
    const html = letter({
      title: 'Your PFA order is placed',
      preheader: `Order ${payload.orderId} is paid and placed. ${rupees(payload.total)}.`,
      siteUrl: site,
      headline: ['Your', 'order', 'is placed.'],
      greeting: first ? `${first},` : 'Thank you,',
      lead: 'your order is paid and placed with People for Animals. PFA packs it and sends it to the address below, and will be in touch on this email or your mobile if anything needs checking. Every purchase supports PFA’s work for animals.',
      rows: [
        { label: 'Order number', value: payload.orderId, big: true },
        { label: 'Paid', value: `${rupees(payload.total)} on ${formatDate(payload.paidAt)}${payload.bankReference ? ` · bank reference ${payload.bankReference}` : ''}` },
        { label: 'Items', value: rupees(payload.subtotal) },
        { label: 'Delivery', value: delivery }
      ],
      sections: [
        { title: 'Your order', items },
        { title: 'Delivering to', items: address }
      ],
      button: site ? { label: 'Back to the shop', url: `${site}/shop.html` } : null,
      fine: [
        'This is a purchase, so no 80G receipt is issued for it.',
        'Quote the order number in any message about this order, or call PFA on +91 99533 13319.',
        'PFA never sees your card, bank or UPI details; the payment was taken by CCAvenue.'
      ]
    });
    return {
      subject: `Your PFA order ${payload.orderId} is placed`,
      messageId: threadHeaders(payload, 'confirm').messageId,
      html,
      text: textFrom([
        `${first ? first + ', y' : 'Y'}our order is paid and placed with People for Animals.`,
        `Order number: ${payload.orderId}`,
        `Paid: ${rupees(payload.total)} on ${formatDate(payload.paidAt)} (items ${rupees(payload.subtotal)}, delivery ${delivery.toLowerCase()})`,
        ...(payload.bankReference ? [`Bank reference: ${payload.bankReference}`] : []),
        'Your order:',
        ...items.map((i) => `  ${i}`),
        'Delivering to:',
        ...address.map((a) => `  ${a}`),
        'PFA packs it and sends it to this address. Quote the order number in any message, or call +91 99533 13319.',
        'This is a purchase, so no 80G receipt is issued for it.'
      ])
    };
  },

  /* The order is on its way (owner, 28 Oct 2026: "enter details of courier
     ... trigger email in the pfa template to the person who ordered - the
     standard tracking id and details. and a ecom style amazing message").
     Sent from Shop orders in the panel (lib/routes/admin/shop-orders.js)
     once the courier and tracking number are saved. A small tracker shows
     where the parcel is; the tracking number is the big line, with the
     courier's link when one was given. It continues the order's own
     conversation, so a reply reaches PFA and is kept on the order. */
  shop_order_shipped(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const site = siteOf(p);
    const courier = String(p.courier || 'the courier');
    const items = (Array.isArray(p.items) ? p.items : []).map((i) => (typeof i === 'string' ? i : SHOP.describe(i))).filter(Boolean);
    const d = p.delivery || {};
    const address = [...new Set([d.name, d.address, d.city, d.district, `${d.state || ''} ${d.zip || ''}`.trim(), d.tel ? `Mobile ${d.tel}` : ''].filter(Boolean))];
    const link = /^https?:\/\//i.test(String(p.trackingUrl || '')) ? String(p.trackingUrl) : '';
    const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }) : '');
    const step = (label, when, done, last) => `<td width="33%" valign="top" style="padding:0${last ? '' : ' 6px 0 0'}"><div style="height:6px;line-height:6px;font-size:0;background:${done ? INK : HAIR}">&nbsp;</div>`
      + `<div style="padding:10px 0 0;font-family:${SANS};font-size:14px;font-weight:700;color:${done ? INK : SOFT}">${escapeHtml(label)}</div>`
      + `<div style="padding:2px 0 0;font-family:${SANS};font-size:12px;color:${SOFT}">${escapeHtml(when)}</div></td>`;
    const tracker = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:6px 0 4px"><tr>`
      + step('Ordered', day(p.paidAt) || 'Done', true) + step('Shipped', day(p.shippedAt) || 'Today', true) + step('Delivered', 'On its way', false, true)
      + '</tr></table>';
    const thread = threadHeaders(Object.assign({}, p, { reference: p.reference || p.orderId }), 'shipped', 'confirm');
    const html = letter({
      title: 'Your PFA order is on its way',
      preheader: `Order ${p.orderId} is with ${courier}. Tracking number ${p.trackingNumber || ''}.`,
      siteUrl: site,
      kicker: `Order ${p.orderId || ''}`,
      headline: ['It’s', 'on', 'its', 'way.'],
      greeting: first ? `${first},` : 'Good news,',
      lead: `your order has left People for Animals and is with ${courier}. Follow it all the way to your door with the tracking number below.`,
      bodyHtml: [tracker],
      rows: [
        { label: 'Tracking number', value: p.trackingNumber || '', big: true },
        { label: 'Courier', value: courier },
        { label: 'Shipped on', value: formatDate(p.shippedAt) },
        { label: 'Order number', value: p.orderId || '' },
        link ? { label: 'Track it', value: link, href: link, linkText: `Follow it on ${courier}` } : null
      ].filter(Boolean),
      sections: [
        { title: 'In the parcel', items },
        { title: 'Coming to', items: address }
      ],
      button: link ? { label: 'Track your parcel', url: link } : (site ? { label: 'Visit the PFA shop', url: `${site}/shop.html` } : null),
      afterHtml: link ? '' : `Track it on ${escapeHtml(courier)}’s website or app with the tracking number above.`,
      fine: [
        'Thank you: every purchase supports PFA’s work for animals.',
        `Something not right when it arrives? Reply to this email or call PFA on +91 99533 13319, quoting order ${p.orderId || 'number'}.`
      ]
    });
    return {
      subject: `${first ? `${first}, your` : 'Your'} PFA order is on its way - ${courier} ${p.trackingNumber || ''}`.trim(),
      gateway: true,
      capture: true,
      messageId: thread.messageId,
      inReplyTo: thread.inReplyTo,
      references: thread.references,
      html,
      text: textFrom([
        `${first ? first + ', y' : 'Y'}our order has left People for Animals and is on its way.`,
        '',
        `Tracking number: ${p.trackingNumber || ''}`,
        `Courier: ${courier}`,
        `Shipped on: ${formatDate(p.shippedAt)}`,
        `Order number: ${p.orderId || ''}`,
        link ? `Track it: ${link}` : `Track it on ${courier}'s website or app with the tracking number above.`,
        '',
        'In the parcel:',
        ...items.map((i) => `  ${i}`),
        'Coming to:',
        ...address.map((a) => `  ${a}`),
        '',
        'Thank you: every purchase supports PFA\u2019s work for animals.',
        `Something not right when it arrives? Reply to this email or call +91 99533 13319, quoting order ${p.orderId || 'number'}.`
      ])
    };
  },

  /* The same order, for the people at PFA who pack it. Sent only when
     PFA_SHOP_ORDERS_EMAIL names an inbox; the order is in the pfa-oldsite
     panel either way. */
  shop_order_staff(payload) {
    const rupees = (n) => '₹' + String(Number(n || 0));
    const d = payload.delivery || {};
    const items = (Array.isArray(payload.items) ? payload.items : []).map((i) => SHOP.describe(i));
    const address = [...new Set([d.name, d.address, d.city, d.district, `${d.state || ''} ${d.zip || ''}`.trim()].filter(Boolean))].join(', ');
    return {
      subject: `New shop order ${payload.orderId}: ${rupees(payload.total)}`,
      html: shell({
        heading: 'A shop order is paid.',
        intro: `${payload.name || 'A shopper'} has paid for ${items.join('; ')}. It is ready to pack, and on record in the admin panel under Payments.`,
        rows: [
          { label: 'Order number', value: payload.orderId },
          { label: 'Paid', value: rupees(payload.total) },
          { label: 'Deliver to', value: address },
          { label: 'Mobile', value: d.tel },
          { label: 'Email', value: payload.email },
          { label: 'CCAvenue tracking ID', value: payload.trackingId }
        ],
        footnote: 'Sent by the PFA shop. Reply to the shopper from the address above, not to this email.',
        signoff: false
      }),
      text: textFrom([
        `Shop order ${payload.orderId} paid: ${rupees(payload.total)}`,
        ...items,
        `Deliver to: ${address}`,
        `Mobile: ${d.tel || ''}`,
        `Email: ${payload.email || ''}`,
        `CCAvenue tracking ID: ${payload.trackingId || ''}`
      ])
    };
  },

  /* A submission, forwarded to PFA's inbox (lib/submission-forward.js).
     Plain and complete: who sent it, how to reach them, and every field they
     filled in, so it can be read and answered from the inbox alone. Reply-To
     is the submitter's own address, so pressing Reply writes to them. */
  submission_forward(payload) {
    const p = payload || {};
    const who = p.name || 'Someone';
    const when = p.receivedAt ? new Date(p.receivedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    /* The address as one line, with a map (24 Oct 2026, owner: "ensure all
       the forms have the address clearly captured and sent to gandhim").
       Where the thing is happening comes straight after what it is; a
       person's own address after how to reach them. */
    /* One layout for everything that reaches the forms inbox (owner, 5 Dec
       2026: "some dont have email ids some no phone number some no message
       ... design 1 template that has everything in 1"). The same four
       blocks in the same order on every form, and a detail that is missing
       is said to be missing, never left out:
         1. Who: name, email, mobile, address, map
         2. Their message
         3. Details from the form
         4. Attachments */
    const NONE = 'Not given';
    const or = (label, value, more) => Object.assign({ label, value: value || NONE, none: !value }, value ? more : null);
    /* The receipt that goes to the payments inboxes for a paid application
       (copy 'payment') is who paid and the payment, nothing else: the
       address, their words and the photograph belong to the application. */
    const receipt = p.copy === 'payment';
    const rows = [
      { label: 'Reference', value: p.reference },
      { label: 'Type', value: p.kindLabel },
      { label: 'Received', value: when },
      { section: '1. Who' },
      /* asked to be kept confidential: said in bold beside the name and the
         number (owner, 7 Dec 2026) */
      or('Name', p.name, p.confidential ? { flag: 'Keep confidential' } : null),
      /* pick: one press takes the whole address or number */
      or('Email', p.email, { pick: true }),
      or('Mobile', p.mobile, Object.assign({ pick: true }, p.confidential ? { flag: 'Keep confidential' } : {})),
      receipt ? null : or((p.place && p.place.label) || 'Address', p.place && p.place.value),
      !receipt && p.place && p.place.map ? { label: 'Map', value: p.place.map, href: p.place.map, linkText: 'Open in Google Maps' } : null,
      receipt ? null : { section: '2. Their message' },
      receipt ? null : (p.message && p.message.value
        ? { label: p.message.label || 'Message', value: p.message.value, wide: true }
        : { label: 'Message', value: 'No message written', wide: true, none: true }),
      { section: receipt ? '2. The payment' : '3. Details from the form' }
    ].filter(Boolean).concat(Array.isArray(p.rows) && p.rows.length ? p.rows : [{ label: 'Details', value: 'Nothing more was asked on this form', none: true }]);
    /* A second copy, carrying a photograph the first could not (8 Oct 2026):
       its own Message-ID, answering the first, so it threads under it. */
    const photoFollowUp = p.followUp === 'photo';
    if (photoFollowUp) rows.unshift({ label: 'Why a second copy', value: 'The photograph could not be attached to the first copy of this submission. It is attached here.' });
    /* a care guide the sender updated when PFA asked (lib/routes/med-notes.js) */
    const updateFollowUp = /^update-\d{1,3}$/.test(String(p.followUp || ''));
    if (updateFollowUp) rows.unshift({ label: 'Why a second copy', value: 'PFA asked the sender to change this note, and they have. This is the updated note, to read again before it is published.' });
    if (!receipt) rows.push({ section: '4. Attachments' });
    if (p.attachments) {
      const n = Number(p.attachedToEmail) || 0;
      const files = Number(p.attachments) === 1 ? 'file' : 'files';
      const seen = (p.inlinePhotos || []).length;
      rows.push({
        label: 'Photographs and documents',
        value: n >= Number(p.attachments)
          ? `${p.attachments} ${files}, ${seen ? 'shown below and ' : ''}attached to this email`
          : n > 0
            ? `${p.attachments} ${files}: ${n} attached to this email, all of them in the admin panel`
            : `${p.attachments} ${files}, in the admin panel`
      });
    } else if (!receipt) rows.push({ label: 'Photographs and documents', value: 'None', none: true });
    const how = p.email
      ? (p.gatewayAt
        ? `To answer ${who}, press Reply. Your reply goes to them from ${p.replyFrom || 'PFA'} and is kept with this submission in the admin panel. Reply is enough: no Reply All, and no address to copy.`
        : `Reply to this email to answer ${who} directly at ${p.email}. Your reply goes from your mailbox to theirs; the website keeps no copy of it.`)
      : `${who} gave no email address, so a reply to this email will not reach them.${p.mobile ? ` Call or message them on ${p.mobile}.` : ''}`;
    const thread = photoFollowUp ? threadHeaders(p, 'forward.photo', 'forward')
      : updateFollowUp ? threadHeaders(p, `forward.${p.followUp}`, 'forward') : threadHeaders(p, 'forward');
    const subject = `${photoFollowUp || updateFollowUp ? 'Re: ' : ''}${p.reference}: ${updateFollowUp ? `${p.kindLabel}, updated,` : p.kindLabel} from ${who}`;
    /* their email and mobile on lines of their own, easy to take, and a
       button that makes taking them unnecessary */
    /* the email and mobile are lines of block 1 now, always in the same
       place; what stays above them is the button that writes to the sender */
    const contact = { write: p.email && p.gatewayAt ? writeVia(p.gatewayAt, subject, p.name) : null };
    const shownRows = rows;
    /* The simple email (owner, 22 Dec 2026): who sent it, what they wrote,
       the form's other answers, and what is attached. Every detail the
       person gave is still here; "KEEP CONFIDENTIAL" beside the name and
       number when they asked for it. */
    const conf = p.confidential ? 'Keep confidential' : null;
    const count = Number(p.attachments) || 0;
    const onEmail = Math.min(Number(p.attachedToEmail) || 0, count);
    const fileWord = (k) => `${k} ${k === 1 ? 'file' : 'files'}`;
    /* one quiet line at the foot: how to answer them without copying
       anything (owner, 28 Nov 2026), the address still there to copy */
    const firstOf = firstName(p.name) || 'them';
    const foot = p.email && p.gatewayAt
      ? { text: `To answer ${firstOf}, press Reply. It reaches them from ${p.replyFrom || 'PFA'} and is kept with this case.`, link: contact.write ? { href: contact.write.href, label: contact.write.label } : null }
      : p.email ? { text: `To answer ${firstOf}, press Reply.` } : null;
    const sim = {
      title: subject,
      foot,
      top: photoFollowUp ? 'The photograph for' : updateFollowUp ? `${p.kindLabel}, updated` : p.kindLabel,
      reference: p.reference,
      sub: when ? `Received ${when}` : '',
      intro: photoFollowUp ? 'It could not be attached to the first email about this submission, so it is attached here.'
        : updateFollowUp ? 'PFA asked the sender to change this note, and they have. Read it again before it is published.'
          /* the same incident sent again (lib/same-case.js) */
          : p.sameCase && p.sameCase.same ? (p.kind === 'PFA-CR' ? `The same person has already reported this as ${p.sameCase.same}. In the panel the two are one case.` : `The same person has already sent ${p.sameCase.same}. In the panel the two are one ticket.`)
            : p.sameCase && p.sameCase.maybe ? (p.kind === 'PFA-CR' ? `This may be the same incident as ${p.sameCase.maybe.join(', ')}, from the same person.` : `This may go with ${p.sameCase.maybe.join(', ')}, sent with the same email or mobile.`) : '',
      blocks: [
        { heading: receipt ? 'Who paid' : 'Who sent it', rows: [
          or('Name', p.name, conf ? { flag: conf } : null),
          or('Mobile', p.mobile, Object.assign({ pick: true }, conf ? { flag: conf } : {})),
          or('Email', p.email, { pick: true }),
          receipt ? null : Object.assign(or((p.place && p.place.label) || 'Address', p.place && p.place.value),
            p.place && p.place.value && p.place.map ? { more: { href: p.place.map, label: 'Open in Google Maps' } } : {})
        ] },
        receipt ? null : (p.message && p.message.value
          ? { heading: p.message.label || 'Their message', text: p.message.value }
          : { heading: 'Their message', rows: [{ label: 'Message', value: 'No message written', none: true }] }),
        Array.isArray(p.rows) && p.rows.length ? { heading: receipt ? 'The payment' : 'Details from the form', rows: p.rows } : null,
        receipt ? null : { line: !count ? 'Nothing attached'
          : onEmail >= count ? `${fileWord(count)} attached`
            : onEmail > 0 ? `${fileWord(count)}: ${onEmail} attached, all of them in the admin panel`
              : `${fileWord(count)}, in the admin panel` }
      ]
    };
    return {
      subject,
      replyTo: p.email || '',
      gateway: true,
      capture: true,
      messageId: thread.messageId,
      inReplyTo: thread.inReplyTo,
      references: thread.references,
      /* the forms inbox (gandhim) gets the simple email; any other inbox
         (the payments inboxes' copy) keeps the letter */
      html: p.simple ? simple(sim) : shell({
        heading: photoFollowUp ? `The photograph for ${p.reference}.` : updateFollowUp ? `The updated note for ${p.reference}.` : `${p.kindLabel}, from ${who}.`,
        intro: how,
        contact,
        rows: shownRows,
        photos: p.inlinePhotos || [],
        /* the case itself, opened once signed in; never the panel's front
           page (6 Dec 2026: it opened on the overview) */
        cta: p.reference && p.caseUrl ? { label: 'Open this case in the panel', url: p.caseUrl } : null,
        footnote: `Sent by the People for Animals website${p.page ? ` from ${p.page}` : ''}. The submission is also on record in the admin panel under ${p.reference}.`,
        signoff: false
      }),
      text: p.simple ? simpleText(sim) : textFrom([
        `${p.reference}: ${p.kindLabel} from ${who}`,
        how,
        '',
        ...rows.filter((r) => r && (r.value || r.section)).map((r) => (r.section ? `\n${r.section.toUpperCase()}` : `${r.label}: ${r.value}${r.flag && !r.none ? ` (${r.flag.toUpperCase()})` : ''}`))
      ])
    };
  },

  /* A message the person wrote to PFA about their submission, relayed to
     PFA's inbox (lib/inbound-mail.js). It continues the copy of the
     submission already in that inbox: In-Reply-To and References name the
     forward, so it lands in the same conversation there, and Reply-To is
     the person again, so a Reply from the inbox answers them directly. */
  submission_followup(payload) {
    const p = payload || {};
    const who = p.name || p.email || 'The sender';
    const when = p.receivedAt ? new Date(p.receivedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    const paragraphs = String(p.text || '').trim().split(/\n{2,}/).map((para) => escapeHtml(para).replace(/\n/g, '<br>'));
    const thread = threadHeaders(p, `relay.${Number(p.n) || 1}${Number(p.part) > 1 ? `.p${Number(p.part)}` : ''}`, 'forward');
    /* What the form captured, below what they wrote now (owner, 26 Nov 2026:
       "capturing details are a must"): name, how to reach them, where they
       are, and every answer they gave, as the first copy listed them. */
    const a = p.application || null;
    const day = (iso) => iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    const place = a && a.place && a.place.value
      ? [{ label: a.place.label || 'Address', value: a.place.value },
        a.place.map ? { label: 'Map', value: a.place.map, href: a.place.map, linkText: 'Open in Google Maps' } : null].filter(Boolean)
      : [];
    const rows = [
      { label: 'Reference', value: p.reference },
      { label: 'Type', value: p.kindLabel },
      { label: 'From', value: p.email },
      { label: 'Received', value: when },
      { label: 'Their subject', value: p.subject || '' }
    ].concat(a ? [
      { label: 'Name', value: a.name || '' },
      { label: 'Email on the form', value: a.email && a.email !== String(p.email || '').toLowerCase() ? a.email : '' },
      { label: 'Mobile', value: a.mobile || '' }
    ].concat(place, a.message && a.message.value ? [
      { section: 'What they first reported' },
      { label: String(a.message.label || 'Their message'), value: String(a.message.value), wide: true }
    ] : [], (a.rows || []).length ? [{ section: 'Details from the form' }] : [], (a.rows || []).map((r) => ({ label: String(r.label || ''), value: String(r.value || '') })), [
      { label: /report/i.test(String(p.kindLabel || '')) ? 'Reported on' : 'Applied on', value: day(a.appliedAt) }
    ]) : []);
    /* Says only what is true of this email (8 Oct 2026): the files actually
       attached, the ones kept only in the panel, and any the site could not
       keep at all (too large, or refused). */
    const files = (k) => `${k} ${k === 1 ? 'file' : 'files'}`;
    const count = Number(p.attachments) || 0;
    if (count) {
      const n = Math.min(Number(p.attachedToEmail) || 0, count);
      rows.push({
        label: 'Attachments',
        value: n >= count
          ? `${files(count)}, ${(p.inlinePhotos || []).length ? 'shown below and ' : ''}attached to this email`
          : n > 0
            ? `${files(count)}: ${n} attached to this email, all of them in the admin panel`
            : `${files(count)}, in the admin panel`
      });
    }
    const lost = Number(p.notKept) || 0;
    if (lost > 0) rows.push({ label: 'Could not be kept', value: `${files(lost)} (too large, or refused); ask them to send ${lost === 1 ? 'it' : 'them'} again` });
    const subject = `Re: ${p.reference}: ${p.kindLabel} from ${p.name || who}`;
    const contact = { email: p.email || '', mobile: (a && a.mobile) || '', write: p.email && p.gatewayAt ? writeVia(p.gatewayAt, subject, (a && a.name) || p.name) : null };
    const shownRows = rows.filter((r) => !(r && ((r.label === 'From' && contact.email) || (r.label === 'Mobile' && contact.mobile))));
    /* The simple email for the forms inbox (owner, 22 Dec 2026): what they
       wrote now, what is attached, then their first report as they gave it.
       A reply whose files are too many for one email comes in parts
       (lib/inbound-mail.js relay): a later part says which, and carries its
       files. */
    const part = Number(p.part) || 1;
    const conf = a && a.confidential ? 'Keep confidential' : null;
    const sentNow = Math.min(Number(p.attachedToEmail) || 0, count);
    const fileLine = !count ? '' : sentNow >= count ? `${files(count)} attached` : sentNow > 0 ? `${files(count)}: ${sentNow} attached, all of them in the admin panel` : `${files(count)}, in the admin panel`;
    const sim = part > 1 ? {
      title: subject,
      top: `More files from ${(a && a.name) || p.name || who}`,
      reference: p.reference,
      sub: `Part ${part} of ${Number(p.of) || part}${when ? `, ${when}` : ''}`,
      intro: 'The rest of the files they sent with their last email, which were too many for one email.',
      blocks: [fileLine ? { line: fileLine } : null]
    } : {
      title: subject,
      foot: p.email ? { text: `To answer ${firstName((a && a.name) || p.name) || 'them'}, press Reply.${p.gatewayAt ? ` It reaches them from ${p.replyFrom || 'PFA'} and is kept with this case.` : ''}`, link: contact.write ? { href: contact.write.href, label: contact.write.label } : null } : null,
      top: `${(a && a.name) || p.name || who} wrote back`,
      reference: p.reference,
      sub: when,
      blocks: [
        { text: String(p.text || '').trim() || '(No words, only what is attached.)' },
        fileLine ? { line: Number(p.of) > 1 ? `${fileLine} (more in the next ${Number(p.of) - 1 === 1 ? 'email' : `${Number(p.of) - 1} emails`})` : fileLine } : null,
        lost > 0 ? { line: `${files(lost)} could not be kept (too large, or refused); ask them to send ${lost === 1 ? 'it' : 'them'} again` } : null,
        a ? { heading: `Their first ${/report/i.test(String(p.kindLabel || '')) ? 'report' : 'form'}${a.appliedAt ? `, ${day(a.appliedAt)}` : ''}`, rows: [
          { label: 'Name', value: a.name || p.name || '', flag: conf },
          { label: 'Mobile', value: a.mobile || '', pick: true, flag: conf },
          { label: 'Email', value: a.email || p.email || '', pick: true },
          a.place && a.place.value ? { label: a.place.label || 'Address', value: a.place.value, more: a.place.map ? { href: a.place.map, label: 'Open in Google Maps' } : null } : null,
          a.message && a.message.value ? { label: String(a.message.label || 'Their message'), value: String(a.message.value) } : null
        ].concat((a.rows || []).map((r) => ({ label: String(r.label || ''), value: String(r.value || '') }))) } : { heading: 'From', rows: [{ label: 'Email', value: p.email || '', pick: true }] }
      ]
    };
    return {
      subject,
      replyTo: p.email || '',
      gateway: true,
      capture: true,
      messageId: thread.messageId,
      inReplyTo: thread.inReplyTo,
      references: thread.references,
      html: p.simple ? simple(sim) : letter({
        title: `${who} wrote about ${p.reference}`,
        siteUrl: p.siteUrl || '',
        kicker: `About ${p.reference}`,
        headline: `${who} wrote back.`,
        greeting: null,
        lead: `${who} sent this to People for Animals about their ${String(p.kindLabel || 'submission').toLowerCase()}. Reply to this email to answer them${p.email ? ` at ${p.email}` : ''}.${a ? ' Their details, as they gave them on the form, are below their message.' : ''}`,
        bodyHtml: paragraphs,
        contact,
        contactLast: true,
        rows: shownRows,
        photos: p.inlinePhotos || [],
        /* the case itself, opened once signed in (6 Dec 2026) */
        button: p.reference ? { label: 'Open the conversation', url: require('./weekly-digest').caseLink(p.reference) } : null,
        signoff: 'Sent by the People for Animals website',
        fine: ['The whole exchange is kept with the submission in the admin panel.']
      }),
      text: p.simple ? simpleText(sim) : textFrom([
        `${who} wrote about ${p.reference} (${p.kindLabel}):`,
        '',
        String(p.text || ''),
        '',
        `Reply to this email to answer them${p.email ? ` at ${p.email}` : ''}.`,
        ...rows.filter((r) => r.value).map((r) => `${r.label}: ${r.value}`)
      ])
    };
  },

  /* What was done on a case in the panel, told to the inbox the case went
     to (lib/case-progress.js; owner, 16 Nov 2026: "gandhim should always be
     aware of the progress"). A reply in the case's own thread there, with the
     same subject as the forward; Reply-To is whoever did it. */
  case_progress(payload) {
    const p = payload || {};
    const thread = threadHeaders(p, `progress.${String(p.eventId || '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 40) || 'x'}`, 'forward');
    const person = p.name || p.email || 'the person who wrote in';
    const when = p.at ? new Date(p.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    const by = p.by || 'Someone at PFA';
    const SAID = {
      reply: { head: `${by} replied to ${person}.`, lead: `${by} sent this reply to ${person}${p.email ? ` (${p.email})` : ''} from the admin panel:` },
      status: { head: `Moved to ${p.to || p.statusLabel}.`, lead: `${by} moved this case from ${p.from || 'its last status'} to ${p.to || p.statusLabel}${p.text ? ', with this note:' : '.'}` },
      note: { head: `${by} added a note.`, lead: `${by} added this note to the case (notes stay inside PFA; ${person} does not see them):` },
      assign: { head: p.assignee ? `With ${p.assignee} now.` : 'No longer assigned.', lead: p.assignee ? `${by} gave this case to ${p.assignee}.` : `${by} took this case off whoever had it.` },
      remove: { head: 'Taken out of the panel.', lead: `${by} took this case out of the admin panel's lists. It is kept, and can be put back.` },
      restore: { head: 'Back in the panel.', lead: `${by} put this case back in the admin panel's lists.` }
    };
    const said = SAID[p.type] || { head: `${by} worked on this case.`, lead: '' };
    const paragraphs = String(p.text || '').trim() ? String(p.text).trim().split(/\n{2,}/).map((para) => escapeHtml(para).replace(/\n/g, '<br>')) : [];
    const rows = [
      { label: 'Reference', value: p.reference },
      { label: 'Type', value: p.kindLabel },
      { label: 'From', value: [p.name, p.email].filter(Boolean).join(', ') },
      { label: 'Status now', value: p.statusLabel },
      { label: 'Done by', value: [by, p.byEmail].filter((x, i, a) => x && a.indexOf(x) === i).join(', ') },
      { label: 'When', value: when }
    ].concat(p.reported && p.reported.value ? [
      /* so an update read on its own still says what the case is about */
      { label: String(p.reported.label || 'What was reported'), value: String(p.reported.value), wide: true }
    ] : []);
    /* the simple email for the forms inbox (owner, 22 Dec 2026) */
    const sim = {
      title: `${p.reference}: ${said.head}`,
      top: said.head,
      reference: p.reference,
      sub: when,
      intro: said.lead || '',
      blocks: [
        String(p.text || '').trim() ? { text: String(p.text).trim() } : null,
        { heading: 'The case', rows: [
          { label: 'Type', value: p.kindLabel || '' },
          { label: 'From', value: p.name || '' },
          { label: 'Email', value: p.email || '', pick: true },
          { label: 'Status now', value: p.statusLabel || '' },
          { label: 'Done by', value: [by, p.byEmail].filter((x, n, all) => x && all.indexOf(x) === n).join(', ') },
          p.reported && p.reported.value ? { label: String(p.reported.label || 'What was reported'), value: String(p.reported.value) } : null
        ] }
      ]
    };
    return {
      subject: `Re: ${p.reference}: ${p.kindLabel} from ${p.name || p.email || 'the website'}`,
      replyTo: p.byEmail || '',
      messageId: thread.messageId,
      inReplyTo: thread.inReplyTo,
      references: thread.references,
      html: p.simple ? simple(sim) : letter({
        title: `${p.reference}: ${said.head}`,
        preheader: said.head,
        siteUrl: p.siteUrl || '',
        kicker: `About ${p.reference}`,
        headline: said.head,
        greeting: null,
        lead: said.lead,
        bodyHtml: paragraphs,
        rows,
        button: p.caseUrl ? { label: 'Open the case', url: p.caseUrl } : null,
        signoff: 'Sent by the People for Animals website',
        fine: [`Every reply, status, note and assignment on this case is sent here as it happens.${p.byEmail ? ` Replying to this email reaches ${by}.` : ''}`]
      }),
      text: p.simple ? simpleText(sim) : textFrom([
        said.head,
        said.lead,
        '',
        String(p.text || ''),
        '',
        ...rows.filter((r) => r.value).map((r) => `${r.label}: ${r.value}`),
        p.caseUrl ? `Open the case: ${p.caseUrl}` : ''
      ])
    };
  },

  /* PFA's own answer, carried to the person who wrote in.

     The other half of the gateway (lib/caregiver-mail.js gatewayAddress). PFA
     replies to the forwarded submission in their own mailbox, as they always
     have; that reply is addressed to this site, so it arrives here, is filed
     against the submission, and goes out to the person from info@ as this.

     What PFA wrote is sent as written and nothing is added to it: a note
     explaining the machinery would be a note the person did not need and PFA
     did not write. Reply-To is the gateway again, so their answer comes back
     and the conversation cannot leave. */
  submission_answer(payload) {
    const p = payload || {};
    const paragraphs = String(p.text || '').trim().split(/\n{2,}/).map((para) => escapeHtml(para).replace(/\n/g, '<br>'));
    const thread = threadHeaders(p, `answer.${Number(p.n) || 1}`, 'confirm');
    const rows = [{ label: 'Reference', value: p.reference }];
    if (p.kindLabel) rows.push({ label: 'About', value: p.kindLabel });
    return {
      subject: p.subject || `Re: ${p.reference}: your ${String(p.kindLabel || 'submission').toLowerCase()}`,
      gateway: true,
      capture: true,
      messageId: thread.messageId,
      inReplyTo: thread.inReplyTo,
      references: thread.references,
      html: letter({
        title: `People for Animals wrote about ${p.reference}`,
        siteUrl: p.siteUrl || '',
        kicker: `About ${p.reference}`,
        headline: 'People for Animals wrote back.',
        greeting: firstName(p.name) ? `Dear ${firstName(p.name)},` : null,
        lead: null,
        bodyHtml: paragraphs,
        rows,
        signoff: 'People for Animals',
        fine: ['Reply to this email to continue the conversation. Please quote ' + String(p.reference || 'your reference') + ' if you write to us separately.']
      }),
      text: textFrom([
        firstName(p.name) ? `Dear ${firstName(p.name)},` : '',
        '',
        String(p.text || ''),
        '',
        'People for Animals',
        '',
        `Reference: ${p.reference}`,
        'Reply to this email to continue the conversation.'
      ])
    };
  },

  /* To someone on the old website's members list, written by a member of
     staff in the panel (owner, 28 Oct 2026: "there should be a section to add
     notes if someone from admin side reaches out to the person and email
     should go out..optional"). What staff wrote, as written, from info@.
     Reply-To is the site's mailbox, as for the forms: their answer is filed
     under them in Old site members and sent on to whoever wrote
     (lib/routes/admin/old-members.js fileReply). */
  /* An answer from the panel to an email that came to info@ about anything
     not a submission: a reply to an intern's start link, to a card being
     posted, or a new email (lib/mail-conversations.js). From info@, threaded
     under what it answers, so the person's next reply comes back to the same
     conversation (owner, 28 Nov 2026: "back and forth"). */
  mail_answer(payload) {
    const p = payload || {};
    const paragraphs = String(p.text || '').trim().split(/\n{2,}/).map((para) => escapeHtml(para).replace(/\n/g, '<br>'));
    const n = Number(p.n) || 1;
    const domain = MT.domainOf(sender());
    const messageId = p.reference && MT.isThreadId(p.threadId) ? MT.messageId({ reference: p.reference, threadId: p.threadId, part: `reply.${n}` }, domain) : '';
    const inReplyTo = MT.idsIn(p.inReplyTo)[0] || '';
    const references = MT.references(p.references || [], inReplyTo);
    const subject = String(p.subject || '').trim() || 'Re: your email to People for Animals';
    const hello = firstName(p.name) ? `Dear ${firstName(p.name)},` : 'Hello,';
    return {
      subject,
      gateway: true,
      capture: true,
      messageId,
      inReplyTo,
      references,
      html: letter({
        title: subject,
        preheader: String(p.text || '').trim().slice(0, 120),
        siteUrl: p.siteUrl || '',
        kicker: 'People for Animals',
        headline: '',
        greeting: hello,
        lead: null,
        bodyHtml: paragraphs,
        signoff: p.signoff || 'People for Animals',
        fine: ['Reply to this email and it reaches People for Animals.']
      }),
      text: textFrom([hello, '', String(p.text || ''), '', p.signoff || 'People for Animals', '', 'Reply to this email and it reaches People for Animals.'])
    };
  },

  old_member_message(payload) {
    const p = payload || {};
    const paragraphs = String(p.text || '').trim().split(/\n{2,}/).map((para) => escapeHtml(para).replace(/\n/g, '<br>'));
    const n = Number(p.n) || 1;
    const thread = threadHeaders(p, `msg.${n}`, n > 1 ? `msg.${n - 1}` : '');
    const subject = String(p.subject || '').trim() || 'A message from People for Animals';
    const hello = firstName(p.name) ? `Dear ${firstName(p.name)},` : 'Hello,';
    return {
      subject,
      gateway: true,
      capture: true,
      messageId: thread.messageId,
      inReplyTo: thread.inReplyTo,
      references: thread.references,
      html: letter({
        title: subject,
        preheader: String(p.text || '').trim().slice(0, 120),
        siteUrl: p.siteUrl || '',
        kicker: 'People for Animals',
        headline: '',
        greeting: hello,
        lead: null,
        bodyHtml: paragraphs,
        signoff: p.signoff || 'People for Animals',
        fine: ['You can reply to this email and it will reach People for Animals.']
      }),
      text: textFrom([hello, '', String(p.text || ''), '', p.signoff || 'People for Animals', '', 'You can reply to this email and it will reach People for Animals.'])
    };
  },

  /* Their answer, carried to the member of staff who wrote to them. Reply
     here and it goes on to them, from info@, and is kept under them. */
  old_member_relay(payload) {
    const p = payload || {};
    const who = p.name || p.from || 'They';
    const paragraphs = String(p.text || '').trim().split(/\n{2,}/).map((para) => escapeHtml(para).replace(/\n/g, '<br>'));
    const thread = threadHeaders(p, `relay.${Number(p.n) || 1}`, p.answers || '');
    return {
      subject: `Re: ${String(p.subject || 'A message from People for Animals').replace(/^re:\s*/i, '')} (from ${who}, old site member)`,
      gateway: true,
      capture: true,
      messageId: thread.messageId,
      inReplyTo: thread.inReplyTo,
      references: thread.references,
      html: letter({
        title: `${who} wrote back`,
        preheader: String(p.text || '').trim().slice(0, 120),
        siteUrl: p.siteUrl || '',
        kicker: 'Old site members',
        headline: `${who} wrote back.`,
        greeting: null,
        lead: 'Their answer to your email, as they wrote it. Reply to this email and your reply goes to them from info@, and is kept under them in Old site members.',
        bodyHtml: paragraphs,
        contact: p.from ? { email: p.from, emailLabel: 'Their email (no need to copy it: Reply reaches them)' } : null,
        contactLast: true,
        rows: [
          { label: 'From', value: p.from || '' },
          { label: 'Received', value: formatDateTime(p.receivedAt) }
        ],
        button: p.panelUrl ? { label: 'Open Old site members', url: p.panelUrl } : null,
        signoff: false
      }),
      text: textFrom([
        `${who} wrote back (${p.from || ''}):`, '', String(p.text || ''), '',
        'Reply to this email and your reply goes to them from info@, and is kept under them in Old site members.',
        p.panelUrl ? `Panel: ${p.panelUrl}` : ''
      ])
    };
  },

  /* An email to info@ that is not about a submission (a reply to a card
     being posted, to an intern's start link, or a new email), carried to the
     inbox it concerns (lib/mail-conversations.js). Reply to this and the
     reply goes to them from info@, threaded, and is kept in the panel under
     Email, Conversations. */
  mail_relay(payload) {
    const p = payload || {};
    const who = p.name || p.from || 'Someone';
    const paragraphs = String(p.text || '').trim().split(/\n{2,}/).map((para) => escapeHtml(para).replace(/\n/g, '<br>'));
    const thread = threadHeaders(p, `relay.${Number(p.n) || 1}`, '');
    const about = p.label ? ` (about: ${p.label})` : ' (a new email to info@)';
    const base = String(p.subject || 'An email to People for Animals').replace(/^(re|fwd?):\s*/i, '');
    const fine = 'Reply to this email and your reply goes to them from info@, and is kept in the admin panel under Email.';
    return {
      subject: `Re: ${base}${about}`,
      gateway: true,
      capture: true,
      messageId: thread.messageId,
      inReplyTo: MT.idsIn(p.inReplyTo)[0] || '',
      references: MT.references(p.references || [], MT.idsIn(p.inReplyTo)[0] || ''),
      html: letter({
        title: `${who} wrote to PFA`,
        preheader: String(p.text || '').trim().slice(0, 120),
        siteUrl: p.siteUrl || '',
        kicker: 'Email to info@',
        headline: `${who} wrote to PFA.`,
        greeting: null,
        lead: `Their email, as they wrote it. ${fine}`,
        bodyHtml: paragraphs,
        contact: p.from ? { email: p.from, emailLabel: 'Their email (no need to copy it: Reply reaches them)' } : null,
        contactLast: true,
        rows: [
          { label: 'From', value: p.from || '' },
          { label: 'About', value: p.label ? `${p.label}${p.aboutSubject ? `: ${p.aboutSubject}` : ''}` : 'A new email, not a reply to the site' },
          p.hintText ? { label: 'Details', value: p.hintText } : null,
          p.attachments ? { label: 'Attachments', value: `${p.attachments} (in the info@ mailbox)` } : null,
          { label: 'Received', value: formatDateTime(p.receivedAt) }
        ].filter(Boolean),
        button: p.panelUrl ? { label: 'Open the conversation', url: p.panelUrl } : null,
        signoff: false
      }),
      text: textFrom([
        `${who} wrote to PFA (${p.from || ''})${about}:`, '', String(p.text || ''), '', fine,
        p.panelUrl ? `Panel: ${p.panelUrl}` : ''
      ])
    };
  },

  /* A test, sent from the admin panel (lib/routes/admin/mail-check.js), so
     the inbox's owner can see that copies of submissions reach it. */
  inbox_test(payload) {
    const p = payload || {};
    const when = p.at ? new Date(p.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    const rows = [
      { label: 'Sent', value: when },
      { label: 'Sent as', value: p.from || '' },
      { label: 'Asked for by', value: p.by || '' }
    ];
    /* What this inbox receives (lib/submission-forward.js): the forms, or
       the records of money, or both. */
    const covers = p.covers === 'payments'
      ? 'every record of money (donations, gifts, shop orders, and the fee paid with a membership or a caregiver application)'
      : p.covers === 'both'
        ? 'every form, and every record of money,'
        : 'every form, every application included (caregiver, membership, volunteer and job) without any payment in it,';
    const intro = `This is a test from the People for Animals website. The site sends a copy of ${covers} to this address, with Reply set to the person who sent it. If this arrived, those copies arrive too.`;
    return {
      subject: 'Test from the PFA website: copies of submissions reach this inbox',
      html: shell({
        heading: 'Submissions reach this inbox.',
        intro,
        rows,
        footnote: 'Nothing needs doing. If this landed in Spam or Junk, mark it Not spam so the copies of submissions land in the inbox.',
        signoff: false
      }),
      text: textFrom([
        'Test from the PFA website: copies of submissions reach this inbox',
        intro,
        '',
        ...rows.filter((r) => r.value).map((r) => `${r.label}: ${r.value}`),
        '',
        'Nothing needs doing. If this landed in Spam or Junk, mark it Not spam so the copies of submissions land in the inbox.'
      ])
    };
  },

  /* The welcome letter, which the other confirmations are now drawn from.
     A member has joined something, and the letter says so before it says
     anything a receipt would. The plain-text twin carries the same facts in
     the same order. */
  /* ---- the membership card (owner, 26 Oct 2026) -------------------------

     A member is asked for a photograph by a private link, sends it, PFA
     approves it, and the card is printed and posted. Four letters: the ask
     (again, with what to change, when a photograph will not do), the
     receipt, the approval, and the office's notice that one is waiting.
     None of them carries money, a card number to show, or a card image:
     the printed card is the only copy. Every one names a way to reach PFA. */
  /* Care Guides (pet-health.html, 16 Nov 2026): the sender is told when
     their note is on the site, asked by a private link when something should
     change, and told when their update has reached PFA. None carries their
     contact details; each names a way to reach PFA. */
  med_note_published(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const site = siteOf(p);
    const url = /^https:\/\/[^\s"'<>]+$/.test(String(p.noteUrl || '')) ? String(p.noteUrl) : (site ? `${site}/pet-health.html` : '');
    const html = letter({
      title: 'Your care guide is on the PFA website',
      preheader: `Your note "${p.title || ''}" is published on the People for Animals website.`,
      siteUrl: site,
      kicker: 'Care Guides',
      headline: 'Your note is published.',
      greeting: first ? `${first},` : 'Hello,',
      lead: 'thank you. PFA has read your note and it is now on the People for Animals website, under your name, for pet parents and caregivers to find.',
      rows: [
        { label: 'Reference', value: p.reference || '', big: true },
        { label: 'Note', value: p.title || '' }
      ],
      button: url ? { label: 'See your note', url } : null,
      afterHtml: site ? `To correct anything in it, <a href="${escapeHtml(site)}/ask.html" style="color:#111111;text-decoration:underline">write to PFA</a> quoting the reference.` : 'To correct anything in it, reply to this email quoting the reference.'
    });
    return {
      subject: `Your care guide is published - ${p.reference || ''}`,
      html,
      text: textFrom([
        `${first ? first + ', t' : 'T'}hank you. PFA has read your note and it is now on the People for Animals website, under your name.`,
        `Reference: ${p.reference || ''}`,
        p.title ? `Note: ${p.title}` : '',
        url ? `See your note: ${url}` : '',
        site ? `To correct anything in it: ${site}/ask.html, quoting the reference.` : ''
      ])
    };
  },

  /* A birthday (owner, 17 Nov 2026: "automatically trigger the birthday
     greetings between 6-7 A.M on that special day"): sent by itself between
     8 and 9 in the morning, India time (lib/birthday-greetings.js). The card
     with their name, drawn on the server exactly as the panel draws it
     (lib/birthday-card.js), shown in the letter and attached; then the wish,
     and nothing after it. No reference, no button, nothing to do. */
  birthday_greeting(payload) {
    const p = payload || {};
    const first = firstName(String(p.name || '').replace(/^(dr|mr|mrs|ms|shri|smt|sri)\.?\s+/i, ''));
    const site = siteOf(p);
    const card = '<img src="cid:pfa-birthday-card" alt="Happy Birthday' + (p.name ? ', ' + escapeHtml(p.name) : '') + '. The world is kinder because of you." width="560" style="display:block;width:100%;max-width:560px;height:auto;border:0;outline:none;text-decoration:none">';
    const html = letter({
      title: 'Happy Birthday from People for Animals',
      preheader: 'A very happy birthday from all of us at People for Animals.',
      siteUrl: site,
      headline: first ? `Happy Birthday, ${first}.` : 'Happy Birthday.',
      greeting: first ? `${first},` : null,
      lead: 'a very happy birthday from all of us at People for Animals. The world is kinder because of you.',
      bodyHtml: [card, 'Wishing you joy, today and always.'],
      /* the greeting ends at the wish (owner, 10 Dec 2026: "we dont need
         the warm regards stuff and ma'am's name") */
      signoff: false
    });
    return {
      subject: first ? `Happy Birthday, ${first}` : 'Happy Birthday from People for Animals',
      html,
      text: textFrom([
        first ? `Dear ${first},` : '',
        'A very happy birthday from all of us at People for Animals. The world is kinder because of you.',
        'Your birthday card is attached.',
        'Wishing you joy, today and always.',
        `People for Animals, ${ADDRESS}`
      ])
    };
  },

  med_note_changes(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const site = siteOf(p);
    const expires = formatDate(p.expiresAt);
    const asked = String(p.text || '').trim();
    const html = letter({
      title: 'A change to your care guide',
      preheader: `PFA has read your note and asks for a change before it goes on the website. The link works until ${expires}.`,
      siteUrl: site,
      kicker: 'Care Guides',
      headline: 'One change, please.',
      greeting: first ? `${first},` : 'Hello,',
      lead: 'thank you for your note. PFA has read it, and before it goes on the website we would like you to change something.',
      rows: [
        { label: 'Reference', value: p.reference || '', big: true },
        { label: 'Note', value: p.title || '' },
        { label: 'Link works until', value: expires }
      ],
      sections: [{ title: 'What to change', items: asked.split(/\n+/).map((x) => x.trim()).filter(Boolean) }],
      button: p.uploadUrl ? { label: 'Update your note', url: p.uploadUrl } : null,
      afterHtml: `The link opens your note as it is now, ready to change, and works once. If it has expired, or you have a question, ${site ? `<a href="${escapeHtml(site)}/ask.html" style="color:#111111;text-decoration:underline">write to PFA</a>` : 'reply to this email'} quoting the reference.`
    });
    return {
      subject: `A change to your care guide - ${p.reference || ''}`,
      html,
      text: textFrom([
        `${first ? first + ', t' : 'T'}hank you for your note. PFA has read it, and before it goes on the website we would like you to change something.`,
        `Reference: ${p.reference || ''}`,
        'What to change:', asked,
        p.uploadUrl ? `Update your note: ${p.uploadUrl}` : '',
        `The link works until ${expires}, once.`,
        site ? `Questions: ${site}/ask.html, quoting the reference.` : 'Questions: reply to this email, quoting the reference.'
      ])
    };
  },

  med_note_update_received(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const site = siteOf(p);
    const html = letter({
      title: 'Your updated note is with PFA',
      preheader: `PFA has your updated note ${p.reference || ''}.`,
      siteUrl: site,
      kicker: 'Care Guides',
      headline: 'Update received.',
      greeting: first ? `${first},` : 'Hello,',
      lead: 'thank you. Your updated note is with PFA, who will read it again. You will get an email when it is published.',
      rows: [
        { label: 'Reference', value: p.reference || '', big: true },
        { label: 'Note', value: p.title || '' },
        { label: 'Received on', value: formatDate(p.receivedAt) }
      ],
      afterHtml: site ? `Questions? <a href="${escapeHtml(site)}/ask.html" style="color:#111111;text-decoration:underline">Write to PFA</a> quoting the reference.` : ''
    });
    return {
      subject: `Updated note received - ${p.reference || ''}`,
      html,
      text: textFrom([
        `${first ? first + ', t' : 'T'}hank you. Your updated note is with PFA, who will read it again. You will get an email when it is published.`,
        `Reference: ${p.reference || ''}`,
        p.title ? `Note: ${p.title}` : '',
        site ? `Questions: ${site}/ask.html` : ''
      ])
    };
  },

  /* a colony caregiver asked for their photograph (lib/caregiver-photo.js,
     owner, 17 Nov 2026: "option to ask for photo should be there") */
  caregiver_photo_request(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const site = siteOf(p);
    const ref = p.cardId || p.reference || '';
    const expires = formatDate(p.expiresAt);
    const steps = [
      'Stand in front of a plain, light wall in daylight.',
      'Face the camera straight on, shoulders up, nothing covering your face.',
      'Open the link below on your phone, take or choose the photograph, and send it.'
    ];
    const lead = 'your PFA colony caregiver card carries your photograph, and we do not have one yet. Please send one.';
    const html = letter({
      title: 'A photograph for your PFA colony caregiver card',
      preheader: `Send your photograph for your PFA colony caregiver card. The link works until ${expires}.`,
      siteUrl: site,
      kicker: 'Colony caregiver card',
      headline: 'Your photograph, please.',
      greeting: first ? `${first},` : 'Hello,',
      lead,
      rows: [
        { label: p.cardId ? 'Card number' : 'Application', value: ref, big: true },
        { label: 'Link works until', value: expires }
      ],
      sections: [{ title: 'How to take it', items: steps }],
      button: p.uploadUrl ? { label: 'Send your photograph', url: p.uploadUrl } : null,
      afterHtml: `This link is only for you and works once. If it has expired, or you have any question, ${site ? `<a href="${escapeHtml(site)}/ask.html" style="color:#111111;text-decoration:underline">write to PFA</a>` : 'reply to this email'}.`,
      fine: ['Your photograph is used only for your colony caregiver card and is kept with your application.']
    });
    return {
      subject: `Your photograph for your PFA colony caregiver card - ${ref}`,
      html,
      text: textFrom([
        `${first ? first + ', ' : ''}${lead}`,
        `${p.cardId ? 'Card number' : 'Application'}: ${ref}`,
        'How to take it:', ...steps,
        p.uploadUrl ? `Send your photograph: ${p.uploadUrl}` : '',
        `The link works until ${expires}, once.`,
        site ? `Questions: ${site}/ask.html` : 'Questions: reply to this email.'
      ])
    };
  },

  caregiver_photo_received(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const site = siteOf(p);
    const ref = p.cardId || p.reference || '';
    const track = site && p.reference ? `${site}/track.html#ref=${encodeURIComponent(p.reference)}` : '';
    const lead = 'thank you. PFA has your photograph for your colony caregiver card. If anything needs changing, we will email you.';
    const html = letter({
      title: 'Photograph received',
      preheader: `PFA has your photograph for colony caregiver card ${ref}.`,
      siteUrl: site,
      kicker: 'Colony caregiver card',
      headline: 'Photograph received.',
      greeting: first ? `${first},` : 'Hello,',
      lead,
      rows: [
        { label: p.cardId ? 'Card number' : 'Application', value: ref, big: true },
        { label: 'Received on', value: formatDate(p.receivedAt) }
      ],
      button: track ? { label: 'Follow your card', url: track } : null,
      afterHtml: site ? `Questions? <a href="${escapeHtml(site)}/ask.html" style="color:#111111;text-decoration:underline">Write to PFA</a>.` : ''
    });
    return {
      subject: `Photograph received - PFA colony caregiver card ${ref}`,
      html,
      text: textFrom([
        `${first ? first + ', ' : ''}${lead}`,
        `${p.cardId ? 'Card number' : 'Application'}: ${ref}`,
        track ? `Follow your card: ${track}` : '',
        site ? `Questions: ${site}/ask.html` : ''
      ])
    };
  },

  member_photo_request(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const site = siteOf(p);
    /* the state member number shown */
    const ref = p.memberNo || p.memberId || p.reference || '';
    const retake = Array.isArray(p.reasons) ? p.reasons.filter(Boolean) : [];
    const expires = formatDate(p.expiresAt);
    const steps = [
      'Stand in front of a plain, light wall in daylight.',
      'Face the camera straight on, shoulders up, nothing covering your face.',
      'Open the link below on your phone, take or choose the photograph, and send it.'
    ];
    const lead = retake.length
      ? 'thank you for your photograph. It cannot be printed on your membership card as it is, so we need one more.'
      : 'your PFA membership card is ready to be made. It carries your photograph, so we need one from you.';
    const html = letter({
      title: 'A photograph for your PFA membership card',
      preheader: `Send your photograph for your PFA membership card. The link works until ${expires}.`,
      siteUrl: site,
      kicker: 'Membership card',
      headline: retake.length ? 'One more photograph, please.' : 'Your photograph, please.',
      greeting: first ? `${first},` : 'Hello,',
      lead,
      rows: [
        { label: 'Member number', value: ref, big: true },
        { label: 'Link works until', value: expires }
      ],
      sections: [
        retake.length ? { title: 'What to change', items: retake } : null,
        { title: 'How to take it', items: steps }
      ],
      button: p.uploadUrl ? { label: 'Send your photograph', url: p.uploadUrl } : null,
      afterHtml: `This link is only for you and works once. If it has expired, or you have any question, ${site ? `<a href="${escapeHtml(site)}/ask.html" style="color:#111111;text-decoration:underline">write to PFA</a>` : 'reply to this email'} quoting your member number.`,
      fine: ['Your photograph is used only to print your membership card and is kept with your membership record.']
    });
    return {
      subject: `${retake.length ? 'One more photograph' : 'Your photograph'} for your PFA membership card - ${ref}`,
      html,
      text: textFrom([
        `${first ? first + ', ' : ''}${lead}`,
        `Member number: ${ref}`,
        ...(retake.length ? ['What to change:', ...retake] : []),
        'How to take it:', ...steps,
        p.uploadUrl ? `Send your photograph: ${p.uploadUrl}` : '',
        `The link works until ${expires}, once.`,
        site ? `Questions: ${site}/ask.html, quoting your member number.` : 'Questions: reply to this email, quoting your member number.'
      ])
    };
  },

  member_photo_received(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const site = siteOf(p);
    /* the state member number shown; the reference the track page knows */
    const ref = p.memberNo || p.memberId || p.reference || '';
    const trackRef = p.memberId || p.reference || '';
    const track = site && ref ? `${site}/track.html#ref=${encodeURIComponent(trackRef)}` : '';
    const html = letter({
      title: 'Photograph received',
      preheader: `PFA has your photograph for membership card ${ref}.`,
      siteUrl: site,
      kicker: 'Membership card',
      headline: 'Photograph received.',
      greeting: first ? `${first},` : 'Hello,',
      lead: 'thank you. Your photograph is with PFA for approval. Once it is approved your membership card is printed and sent to you by courier. If anything needs changing, we will email you.',
      rows: [
        { label: 'Member number', value: ref, big: true },
        { label: 'Received on', value: formatDate(p.receivedAt) }
      ],
      button: track ? { label: 'Follow your card', url: track } : null,
      afterHtml: site ? `Questions? <a href="${escapeHtml(site)}/ask.html" style="color:#111111;text-decoration:underline">Write to PFA</a> quoting your member number.` : ''
    });
    return {
      subject: `Photograph received - PFA membership card ${ref}`,
      html,
      text: textFrom([
        `${first ? first + ', t' : 'T'}hank you. Your photograph is with PFA for approval. Once it is approved your membership card is printed and sent to you by courier.`,
        `Member number: ${ref}`,
        track ? `Follow your card: ${track}` : '',
        site ? `Questions: ${site}/ask.html` : ''
      ])
    };
  },

  member_card_approved(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const site = siteOf(p);
    /* the state member number shown; the reference the track page knows */
    const ref = p.memberNo || p.memberId || p.reference || '';
    const trackRef = p.memberId || p.reference || '';
    const track = site && ref ? `${site}/track.html#ref=${encodeURIComponent(trackRef)}` : '';
    const html = letter({
      title: 'Your membership card is issued',
      preheader: `Your PFA membership card ${ref} is issued${p.cardUrl ? ', and online now' : ''}.`,
      siteUrl: site,
      kicker: 'Membership card',
      headline: 'Your card is issued.',
      greeting: first ? `${first},` : 'Hello,',
      lead: (p.cardUrl ? 'your PFA membership card is issued, and it is online now: open it on your phone to show it, and anyone can check it is genuine. ' : 'your PFA membership card is issued. ') + 'The printed card follows by courier to the address you gave; you will be emailed the courier and tracking number when it leaves.',
      rows: [
        { label: 'Member number', value: ref, big: true },
        { label: 'Membership', value: p.tierLabel || '' },
        { label: 'Valid until', value: p.lifetime ? 'Lifetime' : formatDate(p.validUntil) }
      ],
      button: /^https:\/\/[^\s"'<>]+$/.test(String(p.cardUrl || '')) ? { label: 'Open your card', url: String(p.cardUrl) } : track ? { label: 'Follow your card', url: track } : null,
      afterHtml: site ? `${p.cardUrl && track ? `<a href="${escapeHtml(track)}" style="color:#111111;text-decoration:underline">Follow the printed card</a>. ` : ''}If your address has changed, <a href="${escapeHtml(site)}/ask.html" style="color:#111111;text-decoration:underline">write to PFA</a> now, quoting your member number.` : ''
    });
    return {
      subject: `Your PFA membership card is issued - ${ref}`,
      html,
      text: textFrom([
        `${first ? first + ', y' : 'Y'}our PFA membership card is issued${p.cardUrl ? ', and it is online now: open it on your phone to show it, and anyone can check it is genuine' : ''}. The printed card follows by courier to the address you gave.`,
        p.cardUrl ? `Your card: ${p.cardUrl}` : '',
        `Member number: ${ref}`,
        p.tierLabel ? `Membership: ${p.tierLabel}` : '',
        `Valid until: ${p.lifetime ? 'Lifetime' : formatDate(p.validUntil)}`,
        track ? `Follow your card: ${track}` : '',
        site ? `Address changed? ${site}/ask.html` : ''
      ])
    };
  },

  /* The printed card handed to the courier: the courier and the number to
     follow it by. No card, no image of it, no link to one (a standing rule,
     owner, 26 Oct 2026: only the physical card is issued, by courier). */
  member_card_dispatched(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const site = siteOf(p);
    /* the state member number shown */
    const ref = p.memberNo || p.memberId || p.reference || '';
    const html = letter({
      title: 'Your membership card is on its way',
      preheader: `Your PFA membership card is with ${p.courier || 'the courier'}, tracking number ${p.trackingNumber || ''}.`,
      siteUrl: site,
      kicker: 'Membership card',
      headline: 'Your card is on its way.',
      greeting: first ? `${first},` : 'Hello,',
      lead: 'your printed PFA membership card has been handed to the courier. It comes to the address you gave; follow it with the courier using the tracking number below.',
      rows: [
        { label: 'Tracking number', value: p.trackingNumber || '', big: true },
        { label: 'Courier', value: p.courier || '' },
        { label: 'Dispatched on', value: formatDate(p.dispatchedAt) },
        { label: 'Member number', value: ref }
      ],
      afterHtml: site ? `If it has not reached you in ten days, <a href="${escapeHtml(site)}/ask.html" style="color:#111111;text-decoration:underline">write to PFA</a> quoting your member number.` : ''
    });
    return {
      subject: `Your PFA membership card is on its way - ${p.courier || 'courier'} ${p.trackingNumber || ''}`.trim(),
      html,
      text: textFrom([
        `${first ? first + ', y' : 'Y'}our printed PFA membership card has been handed to the courier. It comes to the address you gave.`,
        `Courier: ${p.courier || ''}`,
        `Tracking number: ${p.trackingNumber || ''}`,
        `Dispatched on: ${formatDate(p.dispatchedAt)}`,
        `Member number: ${ref}`,
        site ? `Not arrived in ten days? ${site}/ask.html` : ''
      ])
    };
  },

  /* The internship certificate, sent from the panel (lib/routes/admin/
     certificates.js; owner, 2 Nov 2026: "issue the cert digitally which can
     be sent to the person completing it over email and there should be a
     publicy verifiable link that it is a genuine certificate"). The PDF is
     attached as the panel drew it; the button opens the public check,
     which anyone the person shows it to can open too. */
  /* A card issued online (owner, 15 Nov 2026: "Add an option to issue
     digital caregiver and membership cards"): the link to it, which the
     holder can open and show, and anyone with it can see is genuine. */
  digital_card(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const what = p.kind === 'member' ? 'membership card' : 'colony caregiver card';
    const url = /^https:\/\/[^\s"'<>]+$/.test(String(p.url || '')) ? String(p.url) : '';
    const html = letter({
      title: `Your PFA ${what}, online`,
      preheader: `Your PFA ${what} is online: open it, show it, and anyone can see it is genuine.`,
      siteUrl: siteOf(p),
      kicker: p.kind === 'member' ? 'Membership card' : 'Colony caregiver card',
      headline: 'Your card, online.',
      greeting: first ? `${first},` : 'Hello,',
      lead: `your ${what} is now online as well. Open it on your phone to show it; tap it to see the back. Anyone you show it to can see it is genuine and valid. Keep the link to yourself unless you want to share it.`,
      rows: [
        { label: 'Card number', value: p.number || '', big: true }
      ],
      button: url ? { label: 'Open your card', url } : null,
      afterHtml: url ? `Your card: <a href="${escapeHtml(url)}" style="color:#111111;text-decoration:underline">${escapeHtml(url)}</a>` : ''
    });
    const text = textFrom([
      `${first ? `${first}, y` : 'Y'}our ${what} is now online as well. Open it on your phone to show it; tap it to see the back. Anyone you show it to can see it is genuine and valid.`,
      `Card number: ${p.number || ''}`,
      url ? `Your card: ${url}` : ''
    ].filter(Boolean));
    return { subject: `Your PFA ${what}, online - ${p.number || ''}`.trim(), html, text };
  },

  /* A letter on PFA's letterhead, issued from the panel's Letter studio
     (owner, 20 Nov 2026; lib/letters.js): the PDF is attached, as issued. */
  pfa_letter(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const site = siteOf(p);
    const subjectLine = String(p.subject || '').trim();
    const appreciation = p.kind === 'appreciation';
    /* a foreign contribution receipt or utilization certificate (26 Nov 2026) */
    const fcDoc = p.kind === 'fc-receipt' ? {
      title: 'Your foreign contribution receipt from People for Animals', kicker: 'Foreign contribution receipt', headline: 'With gratitude.',
      lead: 'thank you. People for Animals has received your contribution, and the official receipt and acknowledgment is attached, signed by Smt. Maneka Sanjay Gandhi.'
    } : p.kind === 'fc-uc' ? {
      title: 'Grant utilization certificate from People for Animals', kicker: 'Grant utilization certificate', headline: 'How your grant was used.',
      lead: 'the utilization certificate and expenditure report for your grant is attached, signed by Smt. Maneka Sanjay Gandhi. It lists every payment made from it.'
    } : null;
    if (fcDoc) {
      const checkUrl = /^https:\/\/[^\s"'<>]+$/.test(String(p.verifyUrl || '')) ? String(p.verifyUrl) : '';
      const html = letter({
        title: fcDoc.title, preheader: `${fcDoc.kicker}, ${p.number || ''}, is attached.`, siteUrl: site, kicker: fcDoc.kicker, headline: fcDoc.headline,
        /* a donor is usually an organisation: no first name to greet */
        greeting: 'Hello,', lead: fcDoc.lead.charAt(0).toUpperCase() + fcDoc.lead.slice(1),
        rows: [{ label: 'Reference', value: p.number || '', big: true }, p.dateWords ? { label: 'Dated', value: p.dateWords } : null].filter(Boolean),
        button: checkUrl ? { label: 'Check it is genuine', url: checkUrl } : null,
        afterHtml: `${checkUrl ? `Anyone can check it is genuine: <a href="${escapeHtml(checkUrl)}" style="color:#111111;text-decoration:underline">${escapeHtml(checkUrl)}</a>. ` : ''}Questions about it? Reply to this email and quote the reference.`
      });
      const text = textFrom(['Hello,', fcDoc.lead.charAt(0).toUpperCase() + fcDoc.lead.slice(1), `Reference: ${p.number || ''}`, p.dateWords ? `Dated: ${p.dateWords}` : '', checkUrl ? `Anyone can check it is genuine: ${checkUrl}` : '', 'Questions about it? Reply to this email and quote the reference.'].filter(Boolean));
      return { subject: `${fcDoc.title} - ${p.number || ''}`, html, text };
    }
    const nice = subjectLine && subjectLine === subjectLine.toUpperCase() ? subjectLine.charAt(0) + subjectLine.slice(1).toLowerCase() : subjectLine;
    const check = /^https:\/\/[^\s"'<>]+$/.test(String(p.verifyUrl || '')) ? String(p.verifyUrl) : '';
    const lead = appreciation
      ? 'thank you. People for Animals is grateful for what you have done for the animals, and your certificate of appreciation is attached, signed by Smt. Maneka Sanjay Gandhi.'
      : `People for Animals has written to you${nice ? ` about ${nice.charAt(0).toLowerCase() + nice.slice(1)}` : ''}. The letter is attached as a PDF, signed by Smt. Maneka Sanjay Gandhi.`;
    const html = letter({
      title: appreciation ? 'Your PFA certificate of appreciation' : 'A letter from People for Animals',
      preheader: `${appreciation ? 'Your certificate of appreciation' : 'A letter from People for Animals'}, ${p.number || ''}, is attached.`,
      siteUrl: site,
      kicker: appreciation ? 'Certificate of appreciation' : 'Letter',
      headline: appreciation ? 'With gratitude.' : 'A letter for you.',
      greeting: first ? `${first},` : 'Hello,',
      lead,
      rows: [
        { label: 'Reference', value: p.number || '', big: true },
        nice ? { label: 'Subject', value: nice } : null,
        p.dateWords ? { label: 'Dated', value: p.dateWords } : null
      ].filter(Boolean),
      /* anyone can check it is genuine (20 Nov 2026): who, when, what for */
      button: check ? { label: 'Check it is genuine', url: check } : null,
      afterHtml: `${check ? `Anyone can check it is genuine: <a href="${escapeHtml(check)}" style="color:#111111;text-decoration:underline">${escapeHtml(check)}</a>. ` : ''}Questions about this letter? Reply to this email and quote the reference.`
    });
    const text = textFrom([
      `${first ? `${first}, ` : ''}${lead}`,
      `Reference: ${p.number || ''}`,
      nice ? `Subject: ${nice}` : '',
      p.dateWords ? `Dated: ${p.dateWords}` : '',
      check ? `Anyone can check it is genuine: ${check}` : '',
      'Questions about this letter? Reply to this email and quote the reference.'
    ].filter(Boolean));
    return { subject: `${appreciation ? 'Your PFA certificate of appreciation' : `A letter from People for Animals${nice ? `: ${nice}` : ''}`} - ${p.number || ''}`.trim(), html, text };
  },

  internship_certificate(payload) {
    const p = payload || {};
    /* any purpose but the internship has its own letter (15 Nov 2026) */
    if (p.kind && p.kind !== 'internship') return certificateLetter(p);
    const first = firstName(p.name);
    const site = siteOf(p);
    const long = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '')); return m ? `${Number(m[3])} ${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][Number(m[2]) - 1]} ${m[1]}` : String(iso || ''); };
    const safe = (u) => (/^https:\/\/[^\s"'<>]+$/.test(String(u || '')) ? String(u) : '');
    const verify = safe(p.verifyUrl);
    /* the certificate online (certificate.html, 11 Nov 2026): to see,
       download as a PDF and share, like a course certificate; the PDF is
       attached as well when PFA sends it from the panel */
    const live = safe(p.certificateUrl);
    const attached = p.attached !== false;
    const where = live
      ? (attached ? 'Your certificate is attached as a PDF, and it is online at the link below, where you can download it again and share it with your college or an employer. Anyone with the link can see it is genuine.'
        : 'Your certificate is online at the link below: see it, download it as a PDF, and share the link with your college or an employer. Anyone with the link can see it is genuine.')
      : 'Your certificate is attached as a PDF. Anyone can check that it is genuine, with its number, at the link below: share it with your college or an employer.';
    const html = letter({
      title: 'Your PFA internship certificate',
      preheader: live && !attached ? `Your PFA internship certificate, ${p.number || ''}, is ready.` : `Your PFA internship certificate, ${p.number || ''}, is attached.`,
      siteUrl: site,
      kicker: 'Internship certificate',
      headline: 'Your certificate.',
      greeting: first ? `${first},` : 'Hello,',
      lead: `you have completed the People for Animals remote internship, from ${long(p.startDate)} to ${long(p.endDate)}. Thank you for the work you did for the animals of your town. ${where}`,
      rows: [
        { label: 'Certificate number', value: p.number || '', big: true },
        { label: 'Name', value: p.name || '' },
        { label: 'Internship', value: `${long(p.startDate)} to ${long(p.endDate)}` },
        { label: 'Issued on', value: long(p.issuedOn) }
      ],
      button: live ? { label: 'See your certificate', url: live } : (verify ? { label: 'Check it is genuine', url: verify } : null),
      afterHtml: live
        ? `Your certificate: <a href="${escapeHtml(live)}" style="color:#111111;text-decoration:underline">${escapeHtml(live)}</a>`
        : (verify ? `The check: <a href="${escapeHtml(verify)}" style="color:#111111;text-decoration:underline">${escapeHtml(verify)}</a>` : '')
    });
    const text = textFrom([
      `${first ? `${first}, y` : 'Y'}ou have completed the People for Animals remote internship, from ${long(p.startDate)} to ${long(p.endDate)}. ${live && !attached ? 'Your certificate is ready.' : 'Your certificate is attached as a PDF.'}`,
      `Certificate number: ${p.number || ''}`,
      `Name: ${p.name || ''}`,
      `Issued on: ${long(p.issuedOn)}`,
      live ? `See it, download it and share it: ${live}` : '',
      verify && !live ? `Anyone can check it is genuine: ${verify}` : ''
    ].filter(Boolean));
    return { subject: `Your PFA internship certificate - ${p.number || ''}`.trim(), html, text };
  },

  /* The standard shipping letter, from the registers in the panel (owner,
     2 Nov 2026: "Admins must be able to update the courier name, tracking
     number, and application status (e.g., Shipped), then send applicants an
     email using a standard template"). One letter for a colony caregiver
     card and a membership card, said from where the card is: being
     prepared, shipped (with the courier and the tracking number), delivered,
     or returned to PFA (asking for the address again). Sent only after the
     administrator has seen it (lib/routes/admin/registers.js). Not
     shipment_update, which is the paid printed card's own letter. */
  card_shipping(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const site = siteOf(p);
    const what = p.kind === 'membership' ? 'membership card' : 'colony caregiver card';
    const ref = p.reference || '';
    const lines = Array.isArray(p.addressLines) ? p.addressLines.filter(Boolean) : [];
    const say = {
      processing: { headline: 'Your card is being prepared.', subject: `Your PFA ${what} is being prepared`, lead: `your PFA ${what} is being prepared. We will write again with the courier and the tracking number when it is sent to the address below.` },
      shipped: { headline: 'Your card is on its way.', subject: `Your PFA ${what} is on its way${p.courier ? ` - ${p.courier}` : ''}${p.trackingNumber ? ` ${p.trackingNumber}` : ''}`, lead: `your PFA ${what} has been handed to ${p.courier || 'the courier'}. It is coming to the address below; follow it with the courier using the tracking number.` },
      delivered: { headline: 'Your card has been delivered.', subject: `Your PFA ${what} has been delivered`, lead: `the courier says your PFA ${what} has been delivered to the address below. If it has not reached you, reply to this email and we will look into it.` },
      returned: { headline: 'Your card came back to us.', subject: `Your PFA ${what} could not be delivered`, lead: `the courier could not deliver your PFA ${what} and it has come back to PFA. Reply to this email with your full address (house or flat number, floor, street, area, PIN code) and a phone number the courier can call, and we will send it again.` }
    }[p.status] || null;
    const W = say || { headline: 'An update on your card.', subject: `An update on your PFA ${what}`, lead: `here is where your PFA ${what} stands.` };
    const rows = [
      p.trackingNumber && p.status !== 'processing' ? { label: 'Tracking number', value: p.trackingNumber, big: true } : null,
      p.courier && p.status !== 'processing' ? { label: 'Courier', value: p.courier } : null,
      { label: 'Status', value: p.statusLabel || '' },
      lines.length ? { label: p.status === 'returned' ? 'Address we have' : 'Address', value: lines.join(', ') } : null,
      ref ? { label: p.kind === 'membership' ? 'Member number' : 'Application number', value: ref } : null,
      p.cardId ? { label: 'Card number', value: p.cardId } : null
    ].filter((r) => r && r.value);
    const html = letter({
      title: W.subject,
      preheader: `${W.headline}${p.trackingNumber && p.status === 'shipped' ? ` ${p.courier || 'Courier'} tracking number ${p.trackingNumber}.` : ''}`,
      siteUrl: site,
      kicker: p.kind === 'membership' ? 'Membership card' : 'Colony caregiver card',
      headline: W.headline,
      greeting: first ? `${first},` : 'Hello,',
      lead: W.lead,
      rows,
      afterHtml: p.status === 'shipped' && site ? `If it has not reached you in ten days, reply to this email or <a href="${escapeHtml(site)}/ask.html" style="color:#111111;text-decoration:underline">write to PFA</a>, quoting the number above.` : ''
    });
    const text = textFrom([
      `${first ? `${first}, ${W.lead}` : W.lead.charAt(0).toUpperCase() + W.lead.slice(1)}`,
      ...rows.map((r) => `${r.label}: ${r.value}`),
      p.status === 'shipped' ? 'Not arrived in ten days? Reply to this email, quoting the number above.' : ''
    ].filter(Boolean));
    return { subject: W.subject, html, text };
  },

  /* To the forms inbox: a member's photograph is waiting for approval. A
     notice, with no money and no photograph in it; the decision is made in
     the panel, where the photograph is. */
  /* a colony caregiver's photograph for their card, sent after the form:
     the office sees it here, shown and attached (6 Dec 2026) */
  caregiver_photo_staff(payload) {
    const p = payload || {};
    const ref = p.reference || '';
    const shown = (p.inlinePhotos || []).length;
    const html = letter({
      title: 'Colony caregiver card photograph',
      preheader: `${p.name || 'A caregiver'} sent the photograph for colony caregiver card ${ref}.`,
      siteUrl: siteOf(p),
      kicker: 'For the office',
      headline: 'A caregiver card photograph came in.',
      greeting: null,
      lead: `${p.name || 'A caregiver'} has sent the photograph for their colony caregiver card.`,
      rows: [
        { label: 'Reference', value: ref, big: true },
        p.cardId ? { label: 'Card', value: p.cardId } : null,
        { label: 'Received on', value: formatDateTime(p.receivedAt) },
        { label: 'Photograph', value: shown ? (p.simple ? 'attached to this email' : 'shown below and attached to this email') : 'in the panel, with the application' }
      ].filter(Boolean),
      photos: p.inlinePhotos || [],
      button: ref ? { label: 'Open this case in the panel', url: require('./weekly-digest').caseLink(ref) } : null,
      signoff: false
    });
    return {
      subject: `Colony caregiver card photograph - ${ref}${p.name ? ` - ${p.name}` : ''}`,
      html,
      text: textFrom([
        `${p.name || 'A caregiver'} has sent the photograph for their colony caregiver card.`,
        `Reference: ${ref}`,
        p.cardId ? `Card: ${p.cardId}` : '',
        `Photograph: ${shown ? 'attached to this email' : 'in the panel, with the application'}`
      ])
    };
  },

  member_photo_staff(payload) {
    const p = payload || {};
    /* the state member number shown */
    const ref = p.memberNo || p.memberId || p.reference || '';
    const html = letter({
      title: 'Membership photograph to approve',
      preheader: `${p.name || 'A member'} sent the photograph for membership card ${ref}.`,
      siteUrl: siteOf(p),
      kicker: 'For the office',
      headline: 'A membership photograph is waiting.',
      greeting: null,
      lead: `${p.name || 'A member'} has sent the photograph for their membership card. Approve it, or ask for another, in the panel under Membership cards.`,
      rows: [
        { label: 'Member number', value: ref, big: true },
        { label: 'Membership', value: p.tierLabel || '' },
        { label: 'Received on', value: formatDateTime(p.receivedAt) },
        { label: 'Photograph', value: (p.inlinePhotos || []).length ? (p.simple ? 'attached to this email' : 'shown below and attached to this email') : 'in the panel, under Membership cards' }
      ],
      photos: p.inlinePhotos || [],
      button: p.panelUrl ? { label: 'Open Membership cards', url: p.panelUrl } : null,
      signoff: false
    });
    return {
      subject: `Membership photograph to approve - ${ref}${p.name ? ` - ${p.name}` : ''}`,
      html,
      text: textFrom([
        `${p.name || 'A member'} has sent the photograph for their membership card. Approve it, or ask for another, in the panel under Membership cards.`,
        `Member number: ${ref}`,
        p.tierLabel ? `Membership: ${p.tierLabel}` : '',
        `Photograph: ${(p.inlinePhotos || []).length ? 'attached to this email' : 'in the panel, under Membership cards'}`,
        p.panelUrl ? `Panel: ${p.panelUrl}` : ''
      ])
    };
  },

  /* To the administrators: replies sent to PFA's emails are not being picked
     up (owner, 27 Oct 2026: "If the info@ check fails or hasn't run for 30
     minutes, you get an email ... Replies can never silently pile up").
     lib/reply-watch.js sends it once when it starts, again every six hours
     while it lasts, and replies_working when it is over. */
  replies_stuck(payload) {
    const p = payload || {};
    const stale = p.kind === 'stale';
    const lead = stale
      ? `The website has not checked ${p.mailbox || 'the info@ mailbox'} for replies since ${formatDateTime(p.lastRunAt) || 'it was deployed'}. It should check every two minutes.`
      : `The website cannot read ${p.mailbox || 'the info@ mailbox'}, so replies to PFA's emails are not being picked up. It has failed ${p.failStreak || 'several'} times in a row since ${formatDateTime(p.since)}.`;
    const html = letter({
      title: 'Replies are not being picked up',
      preheader: lead,
      siteUrl: siteOf(p),
      kicker: 'Website alert',
      headline: 'Replies are not being picked up.',
      greeting: null,
      lead,
      rows: [
        { label: 'Problem', value: stale ? 'The reply check has stopped running' : (p.error || 'The mailbox could not be read'), big: true, own: false },
        { label: 'Mailbox', value: p.mailbox || '' },
        { label: 'Last checked', value: formatDateTime(p.lastRunAt) || 'Never' },
        { label: 'What this means', value: 'Replies wait safely in the mailbox; nothing is lost. They are filed and sent on as soon as the check works again.' },
        { label: 'What to do', value: stale ? 'Open the panel and press Check for replies now on Overview. If it still says not checked, run the deploy again.' : 'If the info@ password was changed, set the new one for the website and deploy again. Then press Check for replies now on Overview.' }
      ],
      button: p.panelUrl ? { label: 'Open the panel', url: p.panelUrl } : null,
      signoff: false
    });
    return {
      subject: `Website alert: replies are not being picked up${p.mailbox ? ` (${p.mailbox})` : ''}`,
      html,
      text: textFrom([
        lead,
        stale ? '' : `Problem: ${p.error || 'The mailbox could not be read'}`,
        'Replies wait safely in the mailbox; nothing is lost. They are filed and sent on as soon as the check works again.',
        p.panelUrl ? `Panel: ${p.panelUrl}` : ''
      ])
    };
  },

  replies_working(payload) {
    const p = payload || {};
    const lead = `The website is reading ${p.mailbox || 'the info@ mailbox'} again. Replies that waited are being filed on their cases and sent on now.`;
    const html = letter({
      title: 'Replies are being picked up again',
      preheader: lead,
      siteUrl: siteOf(p),
      kicker: 'Website alert, over',
      headline: 'Replies are being picked up again.',
      greeting: null,
      lead,
      rows: [
        { label: 'Working again since', value: formatDateTime(p.at), big: true, own: false },
        { label: 'Stopped since', value: formatDateTime(p.since) || '' }
      ],
      button: p.panelUrl ? { label: 'Open the panel', url: p.panelUrl } : null,
      signoff: false
    });
    return {
      subject: `Website: replies are being picked up again${p.mailbox ? ` (${p.mailbox})` : ''}`,
      html,
      text: textFrom([lead, p.panelUrl ? `Panel: ${p.panelUrl}` : ''])
    };
  },

  /* Online vet consultation (20 Dec 2026): the one reminder a visitor can
     get, and never a second (lib/channel/bookings.js tidy). Plain: no
     Rapid Response band, nothing to sell, only the way back. */
  consult_waiting(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const paid = p.kind === 'paid';
    const partner = p.partner || 'the partner';
    const animal = String(p.animal || 'animal').toLowerCase();
    const lead = paid
      ? `your payment to ${partner} is confirmed. Your consultation is waiting: open it and press Connect to a vet whenever you and your ${animal} are ready.`
      : `you started booking an online vet consultation for your ${animal} and stopped before paying. Your details are saved, so it takes a minute to finish.`;
    const html = letter({
      title: paid ? 'Your vet consultation is paid' : 'Finish booking your vet consultation',
      preheader: paid ? 'Your consultation is waiting for you.' : 'Your details are saved. It takes a minute to finish.',
      siteUrl: siteOf(p),
      kicker: 'Online vet consultation',
      headline: paid ? 'Join when you are ready.' : 'Finish your booking.',
      greeting: first ? `${first},` : 'Hello,',
      lead,
      rows: [
        { label: 'Reference', value: p.referralId || '', big: true },
        paid ? { label: `Paid to ${partner}`, value: p.amount ? `\u20b9${Number(p.amount)}` : 'Confirmed' } : { label: `Fee, paid to ${partner}`, value: p.amount ? `\u20b9${Number(p.amount)}` : 'Shown before you pay' },
        { label: 'PFA charges', value: '\u20b90' }
      ],
      button: p.link ? { label: paid ? 'Join the consultation' : 'Finish the booking', url: p.link } : null,
      afterHtml: 'If an animal is badly hurt, go to a veterinary clinic now. If you no longer need this, ignore this email: it is the only one we send about it.'
    });
    return {
      subject: paid ? `Your vet consultation is paid: join when you are ready - ${p.referralId || ''}` : `Finish booking your vet consultation - ${p.referralId || ''}`,
      html,
      text: textFrom([
        `${first ? first + ', ' : ''}${lead}`,
        `Reference: ${p.referralId || ''}`,
        p.link ? `${paid ? 'Join' : 'Finish'}: ${p.link}` : '',
        'If an animal is badly hurt, go to a veterinary clinic now. If you no longer need this, ignore this email: it is the only one we send about it.'
      ])
    };
  },

  /* A booking that needs a person at PFA: someone asked for help, a payment
     the partner never answered, a refund that is late. */
  consult_attention(payload) {
    const p = payload || {};
    const heads = { help: 'Someone needs help with a booking.', payment_unconfirmed: 'A payment is not confirmed.', refund_overdue: 'A refund is late.' };
    const lead = p.kind === 'help'
      ? `A person who booked an online vet consultation pressed Help: ${p.label || 'something went wrong'}. The partner has been asked again; this is what still needs a person.`
      : p.kind === 'payment_unconfirmed'
        ? `The person went to pay ${p.partner || 'the partner'}, and the partner has not said paid or failed. If money left their account, it must be confirmed or refunded.`
        : `${p.partner || 'The partner'} started a refund that has not finished. Ask the partner where it is.`;
    const PAY = { none: 'Not started', initiated: 'Started, not confirmed', paid: 'Paid', failed: 'Failed', refund_initiated: 'Refund started', refunded: 'Refunded' };
    const html = letter({
      title: 'A vet consultation needs attention',
      preheader: lead,
      siteUrl: siteOf(p),
      kicker: 'Online vet consultation',
      headline: heads[p.kind] || 'A booking needs attention.',
      greeting: null,
      lead,
      rows: [
        { label: 'What', value: p.label || heads[p.kind] || '', big: true, own: false },
        p.note ? { label: 'Their words', value: p.note } : null,
        { label: 'PFA reference', value: p.referralId || '' },
        { label: 'Payment', value: PAY[p.payment] || p.payment || '' },
        { label: 'Partner', value: p.partner || '' },
        { label: 'Animal', value: p.animal || '' },
        p.name ? { label: 'Name', value: p.name } : null,
        p.phone ? { label: 'Mobile', value: p.phone } : null,
        p.email ? { label: 'Email', value: p.email } : null,
        { label: 'What to do', value: 'Open Channel Partners in the panel: Needs attention has this booking, with Ask the partner again and Mark as resolved.' }
      ].filter(Boolean),
      button: p.panelUrl ? { label: 'Open the panel', url: p.panelUrl } : null,
      signoff: false
    });
    return {
      subject: `Vet consultation needs attention: ${p.label || heads[p.kind] || ''} - ${p.referralId || ''}`,
      html,
      text: textFrom([lead, p.note ? `Their words: ${p.note}` : '', `PFA reference: ${p.referralId || ''}`, p.name ? `Name: ${p.name}` : '', p.phone ? `Mobile: ${p.phone}` : '', p.email ? `Email: ${p.email}` : '', p.panelUrl ? `Panel: ${p.panelUrl}` : ''])
    };
  },

  membership_welcome(payload) {
    const K = CONFIRM.forKind('PFA-MEM');
    const amount = '\u20b9' + String(Number(payload.amount || 0));
    const first = firstName(payload.name);
    const site = siteOf(payload);
    const tier = String(payload.tierLabel || 'membership').toLowerCase();
    /* the state member number (lib/member-numbers.js), and the membership
       reference the track page knows it by */
    const number = payload.memberNo || payload.memberId || payload.orderId;
    const ref = payload.memberNo && payload.memberId ? payload.memberId : '';
    const kit = Array.isArray(payload.kit) ? payload.kit.filter(Boolean) : [];
    const track = site ? `${site}/track.html#ref=${encodeURIComponent(payload.memberId || '')}` : '';
    /* the card carries the member's photograph, asked for by a private
       link (26 Oct 2026, lib/membership-card.js) */
    const arrives = 'PFA will email you a private link to send your photograph for the membership card. '
      + (kit.length ? 'Your printed card then comes to you by courier, with your kit, in 20 to 25 days.' : 'Your printed card then comes to you by courier in 20 to 25 days.');
    const html = letter({
      title: 'Welcome to People for Animals',
      preheader: `Your ${tier} of People for Animals is active from today. ${K.number} ${number}.`,
      siteUrl: site,
      headline: K.headline,
      greeting: first ? `${first},` : 'Welcome,',
      lead: `your ${tier} of People for Animals is active from today. ${K.lead}`,
      rows: [
        { label: K.number, value: number, big: true },
        ...(ref ? [{ label: 'Membership reference', value: ref }] : []),
        { label: 'Paid', value: `${amount} on ${formatDate(payload.paidAt)} \u00b7 PFA transaction ${payload.orderId}${payload.bankReference ? ` \u00b7 bank reference ${payload.bankReference}` : ''}` }
      ],
      sections: [kit.length ? { title: 'On its way to you', items: kit, note: arrives } : { note: arrives }],
      button: site ? { label: 'Find your nearest unit', url: `${site}/units.html` } : null,
      afterHtml: [site ? `Follow your card${kit.length ? ' and kit' : ''} at <a href="${escapeHtml(track)}" style="color:#111111;text-decoration:underline">${escapeHtml(site.replace(/^https?:\/\//, ''))}/track.html</a> with your ${ref ? `membership reference, ${escapeHtml(ref)},` : 'member number'} and this email address.` : '', taxLink(payload)].filter(Boolean).join('<br><br>'),
      fine: [
        'People for Animals is a registered trust; membership payments are eligible for exemption under Section 80G of the Income Tax Act, 1961, and this letter is your acknowledgement.',
        'Quote the member number in any message about your membership.',
        'PFA never sees your card, bank or UPI details; the payment was taken by CCAvenue.'
      ]
    });
    return {
      /* the subject names the conversation, which later emails keep: the
         membership reference, as the record's thread subject has it */
      subject: `You're one of us now - PFA member ${payload.memberId || number}`,
      messageId: threadHeaders(payload, 'confirm').messageId,
      html,
      text: textFrom([
        `${first ? first + ', y' : 'Y'}our ${tier} of People for Animals is active from today.`,
        `Member number: ${number}`,
        ...(ref ? [`Membership reference: ${ref}`] : []),
        `Paid: ${amount} on ${formatDate(payload.paidAt)} - PFA transaction ${payload.orderId}`,
        ...(payload.bankReference ? [`Bank reference: ${payload.bankReference}`] : []),
        ...(kit.length ? ['On its way to you: ' + kit.join('; ')] : []),
        arrives,
        K.lead,
        ...(site ? [`Find your nearest unit: ${site}/units.html`, `Follow your card${kit.length ? ' and kit' : ''}: ${track}`] : []),
        ...(taxText(payload) ? [taxText(payload)] : []),
        'Membership payments are eligible for exemption under Section 80G; this letter is your acknowledgement.'
      ])
    };
  },

  /* The monthly payments report (lib/finance-report.js; owner, 1 Nov 2026:
     "email a consolidated financial report for the previous calendar month
     to gandhim, CC'ing the accounts team"). A summary table of the five
     heads with their subtotals and the month's grand total, then each
     head's payments: who paid, when, for what, how much, the status and the
     references. The full list is the attached CSV. */
  finance_monthly(payload) {
    return paymentsReport(payload, null);
  },

  /* A payments report for any period, sent from Payments & donations by
     hand (lib/finance-report.js, sendPeriod; owner, 3 Nov 2026: "send report
     from here to selected people with segregation ... for the selected
     duration"). The monthly report's layout and CSV; its own words. */
  finance_period(payload) {
    return paymentsReport(payload, payload || {});
  },

  /* A section's report for a period, sent from the panel
     (lib/section-report.js; owner, 4 Nov 2026: "these also should have date
     and range filters and option to send the report to those email"): how
     many, then the lines with their first columns. The CSV has every column. */
  section_report(payload) {
    const p = payload || {};
    const cols = Array.isArray(p.columns) ? p.columns : [];
    const rows = Array.isArray(p.rows) ? p.rows : [];
    const count = Number(p.count) || 0;
    const what = `${count} ${count === 1 ? 'line' : 'lines'}`;
    const cell = (v) => `<td style="padding:8px 8px 8px 0;border-bottom:1px solid ${HAIR};font-family:${SANS};font-size:13px;line-height:1.45;color:${INK};vertical-align:top">${escapeHtml(v == null ? '' : v)}</td>`;
    const th = (v) => `<th align="left" style="padding:8px 8px 8px 0;border-bottom:2px solid ${INK};font-family:${SANS};font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:${SOFT};font-weight:700">${escapeHtml(v)}</th>`;
    const table = rows.length
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:10px 0 0"><tr>${cols.map(th).join('')}</tr>${rows.map((r) => `<tr>${(r || []).map(cell).join('')}</tr>`).join('')}</table>`
        + (p.more > 0 ? `<div style="margin:8px 0 0;font-family:${SANS};font-size:12px;color:${SOFT}">and ${escapeHtml(String(p.more))} more in the attached CSV</div>` : '')
      : `<div style="font-family:${SANS};font-size:14px;color:${SOFT}">Nothing in this period.</div>`;
    const html = letter({
      title: `PFA ${p.label || 'report'}: ${p.period || ''}`,
      preheader: `${p.label || ''}, ${p.period || ''}: ${what}${p.total ? `, ${p.total}` : ''}.`,
      siteUrl: siteOf(p),
      kicker: `${p.label || 'Report'}`,
      headline: p.period || '',
      greeting: null,
      lead: `${p.label || 'The section'} on PFA's website, ${p.period || ''}, India time: ${what}${p.total ? `, ${p.total} in all` : ''}. Every column is in the attached CSV (${p.csvName || 'CSV'}).`,
      bodyHtml: [table],
      button: { label: PANEL_BUTTON, url: panelLink(SECTION_TABS[p.kind] || '') },
      signoff: 'Sent from the PFA website\u2019s admin panel.',
      fine: ['Spam and removed entries, and the site\u2019s own testing, are left out.']
    });
    const text = textFrom([
      `PFA ${p.label || 'report'}: ${p.period || ''}`,
      `${what}${p.total ? `, ${p.total}` : ''}.`,
      ...rows.slice(0, 50).map((r) => (r || []).filter(Boolean).join(' | ')),
      `Every column is in the attached CSV (${p.csvName || 'CSV'}).`,
      `Admin panel: ${panelLink(SECTION_TABS[p.kind] || '')}`
    ]);
    return { subject: `PFA ${p.label || 'report'}: ${p.period || ''} (${what})`, html, text };
  },

  /* The internship portal (lib/intern-store.js). The welcome carries the
     one link that shows the access key, once; the key itself is never in an
     email. A new link (after PFA verified the intern) says the old key has
     stopped working. */
  intern_welcome(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const html = letter({
      title: p.again ? 'Your new PFA internship access' : 'Your PFA internship access',
      preheader: 'Open the link to get your Intern ID and access key. It works once.',
      siteUrl: siteOf(p),
      kicker: 'Remote internship',
      headline: p.again ? 'A new access key' : 'Welcome to the internship',
      greeting: first ? `${first},` : 'Hello,',
      lead: p.again
        ? 'PFA has made you a new access key. Your old key has stopped working. Open the link below to see your Intern ID and the new key.'
        : `you are in${p.batchName ? ` ${p.batchName}` : ''}. Open the link below to see your Intern ID and access key. Write the key down: it is shown once, and you sign in with it for the whole internship.`,
      rows: [
        { label: 'Starts', value: p.startDate ? formatDate(p.startDate) : '' },
        { label: 'Link works until', value: p.expiresAt ? formatDateTime(p.expiresAt) : '' }
      ],
      button: p.link ? { label: 'Get my access key', url: p.link } : null,
      afterHtml: siteOf(p) ? `New to this? <a href="${escapeHtml(siteOf(p))}/intern-guide" style="color:${INK};text-decoration:underline">Read the two-page guide</a>: how to get in, what to do each week, and how to send your work.` : '',
      fine: [
        'The link works once. If someone else opens it first, write to PFA and ask for a new one.',
        'PFA will never ask you for your access key, and it is never your mobile number.'
      ]
    });
    return {
      subject: p.again ? 'Your new PFA internship access key' : 'Your PFA internship access',
      html,
      text: textFrom([
        `${first ? first + ', ' : ''}${p.again ? 'PFA has made you a new access key. Your old key has stopped working.' : 'you are in the PFA remote internship.'}`,
        'Open this link to see your Intern ID and access key. It works once; write the key down.',
        p.link || '',
        p.expiresAt ? `The link works until ${formatDateTime(p.expiresAt)}.` : '',
        siteOf(p) ? `New to this? The two-page guide: ${siteOf(p)}/intern-guide` : ''
      ])
    };
  },

  /* Approved (owner, 5 Nov 2026: "only on clicking approve, the start
     internship email will go from admin to the applicant and then the
     person can login"): no link to keep, nothing shown once. They sign in
     with what they applied with. */
  intern_start(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const site = siteOf(p);
    const portal = p.link || (site ? `${site}/intern.html` : '');
    const html = letter({
      title: 'Your PFA internship has started',
      preheader: 'Sign in with your email, mobile number and date of birth.',
      siteUrl: site,
      kicker: 'Remote internship',
      headline: 'Your internship has started',
      greeting: first ? `${first},` : 'Hello,',
      lead: `${p.own ? 'thank you for applying. You are in' : 'your application is approved and you are in'}${p.batchName ? ` ${p.batchName}` : ' the PFA remote internship'}. Start by signing in to your dashboard with the three details you applied with: this email address, your mobile number${p.mobileEnd ? ` (ending ${p.mobileEnd})` : ''} and your date of birth.`,
      rows: [
        { label: 'Starts', value: p.startDate ? formatDate(p.startDate) : '' },
        { label: 'Intern ID', value: p.internId || '' }
      ],
      button: portal ? { label: 'Start my internship', url: portal } : null,
      afterHtml: site ? `New to this? <a href="${escapeHtml(site)}/intern-guide" style="color:${INK};text-decoration:underline">Read the two-page guide</a>: how to sign in, what to do each week, and how to send your work.` : '',
      fine: [
        'Your date of birth is part of how you sign in, so do not share it with your email and number together.',
        'Changed your email or number? Write to PFA; they check it is you and change it.'
      ]
    });
    return {
      subject: 'Your PFA internship has started',
      html,
      text: textFrom([
        `${first ? first + ', ' : ''}${p.own ? 'thank you for applying. You are in' : 'your application is approved and you are in'}${p.batchName ? ` ${p.batchName}` : ' the PFA remote internship'}.`,
        p.startDate ? `It starts on ${formatDate(p.startDate)}.` : '',
        `Start by signing in with this email address, your mobile number${p.mobileEnd ? ` (ending ${p.mobileEnd})` : ''} and your date of birth:`,
        portal,
        p.internId ? `Your Intern ID: ${p.internId}` : '',
        site ? `New to this? The two-page guide: ${site}/intern-guide` : ''
      ])
    };
  },

  /* Not started yet (lib/intern-reminders.js remindNotStarted): every
     three days, until they sign in for the first time. */
  intern_not_started(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const site = siteOf(p);
    const portal = p.link || (site ? `${site}/intern.html` : '');
    const every = Number(p.every) || 3;
    const html = letter({
      title: 'Your PFA internship is waiting for you',
      preheader: 'You have not signed in yet. It takes a minute.',
      siteUrl: site,
      kicker: 'Remote internship',
      headline: 'Your internship is waiting',
      greeting: first ? `${first},` : 'Hello,',
      lead: `you applied for the PFA remote internship, and your place${p.batchName ? ` in ${p.batchName}` : ''} is ready, but you have not signed in yet. Sign in with this email address, your mobile number${p.mobileEnd ? ` (ending ${p.mobileEnd})` : ''} and your date of birth, and your first week's tasks are there.`,
      rows: [
        { label: 'Starts', value: p.startDate ? formatDate(p.startDate) : '' },
        { label: 'Intern ID', value: p.internId || '' }
      ],
      button: portal ? { label: 'Start my internship', url: portal } : null,
      afterHtml: site ? `New to this? <a href="${escapeHtml(site)}/intern-guide" style="color:${INK};text-decoration:underline">Read the two-page guide</a>: about five minutes.` : '',
      fine: [`You get this every ${every} days until you sign in. Changed your mind? Write to PFA and they will take you off the list.`]
    });
    return {
      subject: 'Your PFA internship is waiting for you',
      html,
      text: textFrom([
        `${first ? first + ', y' : 'Y'}ou applied for the PFA remote internship, and your place${p.batchName ? ` in ${p.batchName}` : ''} is ready, but you have not signed in yet.`,
        `Sign in with this email address, your mobile number${p.mobileEnd ? ` (ending ${p.mobileEnd})` : ''} and your date of birth:`,
        portal,
        p.internId ? `Your Intern ID: ${p.internId}` : '',
        `You get this every ${every} days until you sign in.`
      ])
    };
  },

  /* PFA asks for what sign-in needs (lib/intern-applications.js askFor):
     the form again, with the same email, lands on the same application. */
  intern_details_needed(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const site = siteOf(p);
    const form = p.formUrl || (site ? `${site}/internship.html` : '');
    const missing = (Array.isArray(p.missing) ? p.missing : []).map((x) => String(x));
    const what = missing.length < 2 ? (missing[0] || 'details') : `${missing.slice(0, -1).join(', ')} and ${missing[missing.length - 1]}`;
    const html = letter({
      title: 'One more step for your PFA internship application',
      preheader: `PFA needs your ${what} to approve your application.`,
      siteUrl: site,
      kicker: 'Remote internship',
      headline: 'One more step',
      greeting: first ? `${first},` : 'Hello,',
      lead: `thank you for applying to the PFA remote internship. To approve your application, PFA needs your ${what}: once approved, you sign in with your email address, mobile number and date of birth. Fill in the internship form again with this same email address. It is added to your application${p.reference ? ` ${p.reference}` : ''}, not filed as a new one.`,
      rows: [{ label: 'Application', value: p.reference || '' }],
      button: form ? { label: 'Open the internship form', url: form } : null,
      fine: ['Use the same email address you applied with, so it reaches the same application.']
    });
    return {
      subject: 'One more step for your PFA internship application',
      html,
      text: textFrom([
        `${first ? first + ', ' : ''}thank you for applying to the PFA remote internship.`,
        `To approve your application, PFA needs your ${what}: once approved, you sign in with your email address, mobile number and date of birth.`,
        `Fill in the internship form again with this same email address. It is added to your application${p.reference ? ` ${p.reference}` : ''}, not filed as a new one:`,
        form
      ])
    };
  },

  intern_reminder(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const items = Array.isArray(p.items) ? p.items : [];
    const html = letter({
      title: `Week ${p.week}: what is still open`,
      preheader: `${items.length} still open. Week ${p.week} closes ${p.due || 'tonight'}.`,
      siteUrl: siteOf(p),
      kicker: `Week ${p.week} of ${p.weeks || 8}`,
      headline: p.weekTitle || `Week ${p.week}`,
      greeting: first ? `${first},` : 'Hello,',
      lead: `week ${p.week} closes ${p.due || 'tonight'}. This is what is still open on your dashboard.`,
      rows: items.map((x) => ({ label: x.state, value: x.line })),
      button: p.link ? { label: 'Open my dashboard', url: p.link } : null,
      afterHtml: p.next ? escapeHtml(`Next: ${p.next}.`) : '',
      fine: ['You get this once a week, only when something is still open.']
    });
    return {
      subject: `PFA internship, week ${p.week}: ${items.length} still open`,
      html,
      text: textFrom([
        `${first ? first + ', w' : 'W'}eek ${p.week} closes ${p.due || 'tonight'}. Still open:`,
        ...items.map((x) => `${x.line} (${x.state})`),
        p.next ? `Next: ${p.next}.` : '',
        p.link ? `Your dashboard: ${p.link}` : ''
      ])
    };
  },

  /* A reminder PFA sends by hand from the panel (owner, 12 Nov 2026: "there
     should be option to send reminder"): what is open now, each with its
     own due date (an extension already applied), and a line from PFA if one
     was written. lib/intern-time.js. */
  intern_nudge(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const items = Array.isArray(p.items) ? p.items : [];
    const note = String(p.note || '').trim();
    const html = letter({
      title: 'A reminder from PFA about your internship',
      preheader: `${items.length} still open on your internship dashboard.`,
      siteUrl: siteOf(p),
      kicker: 'Remote internship',
      headline: 'A reminder from PFA',
      greeting: first ? `${first},` : 'Hello,',
      lead: `this is what is still open on your dashboard${p.week ? `, in week ${p.week} of ${p.weeks || 8}` : ''}. Send each one from your dashboard when it is ready.`,
      rows: (note ? [{ label: 'From PFA', value: note }] : []).concat(items.map((x) => ({ label: x.state, value: x.due ? `${x.line}. Due ${x.due}` : x.line }))),
      button: p.link ? { label: 'Open my dashboard', url: p.link } : null,
      fine: ['Questions about a task? Reply to this email.']
    });
    return {
      subject: `PFA internship: ${items.length} still open`,
      html,
      text: textFrom([
        `${first ? first + ', t' : 'T'}his is what is still open on your internship dashboard.`,
        note ? `From PFA: ${note}` : '',
        ...items.map((x) => `${x.line} (${x.state}${x.due ? `, due ${x.due}` : ''})`),
        p.link ? `Your dashboard: ${p.link}` : ''
      ])
    };
  },

  /* More time: PFA has extended the internship, for the batch or for this
     intern, or moved one task's due date (lib/intern-time.js). */
  intern_extended(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const rows = Array.isArray(p.rows) ? p.rows : [];
    const note = String(p.note || '').trim();
    const html = letter({
      title: 'More time for your internship',
      preheader: p.what || 'PFA has given you more time.',
      siteUrl: siteOf(p),
      kicker: 'Remote internship',
      headline: 'More time',
      greeting: first ? `${first},` : 'Hello,',
      lead: `${p.what || 'PFA has given you more time.'} Your dashboard shows the new dates.`,
      rows: (note ? [{ label: 'From PFA', value: note }] : []).concat(rows.map((r) => ({ label: r.label, value: r.value }))),
      button: p.link ? { label: 'Open my dashboard', url: p.link } : null
    });
    return {
      subject: 'PFA internship: more time',
      html,
      text: textFrom([
        `${first ? first + ', ' : ''}${p.what || 'PFA has given you more time.'} Your dashboard shows the new dates.`,
        note ? `From PFA: ${note}` : '',
        ...rows.map((r) => `${r.label}: ${r.value}`),
        p.link ? `Your dashboard: ${p.link}` : ''
      ])
    };
  },

  /* PFA asks an intern to do their shelter work somewhere else
     (lib/intern-shelters.js askToChange). */
  intern_shelter_change(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const html = letter({
      title: 'Your shelter work: please choose another place',
      preheader: 'PFA has asked you to do your shelter work at another place.',
      siteUrl: siteOf(p),
      kicker: 'Remote internship',
      headline: 'Another place, please',
      greeting: first ? `${first},` : 'Hello,',
      lead: 'PFA has looked at the place you named for your shelter work and asked you to choose another. Name the new place in your dashboard, with its address, a phone number and two or three photographs; then your hours can be sent.',
      rows: [{ label: 'From PFA', value: p.reason || '' }],
      button: p.link ? { label: 'Open my dashboard', url: p.link } : null
    });
    return {
      subject: 'Your shelter work: please choose another place',
      html,
      text: textFrom([
        `${first ? first + ', P' : 'P'}FA has looked at the place you named for your shelter work and asked you to choose another.`,
        p.reason ? `From PFA: ${p.reason}` : '',
        'Name the new place in your dashboard, with its address, a phone number and two or three photographs; then your hours can be sent.',
        p.link ? `Your dashboard: ${p.link}` : ''
      ])
    };
  },

  intern_feedback(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const accepted = p.state === 'accepted';
    const html = letter({
      title: accepted ? `Accepted: ${p.task}` : `Revise: ${p.task}`,
      preheader: accepted ? `Your proof for ${p.task} is accepted.` : `PFA has asked for a revision of ${p.task}.`,
      siteUrl: siteOf(p),
      kicker: 'Remote internship',
      headline: accepted ? 'Accepted' : 'One more go',
      greeting: first ? `${first},` : 'Hello,',
      lead: accepted ? `your proof for ${p.task} has been accepted.` : `PFA has looked at your proof for ${p.task} and asked for a revision. Send it again from your dashboard.`,
      rows: [
        { label: 'Task', value: p.task },
        { label: 'Score', value: accepted && p.score != null ? `${p.score} out of 10` : '' },
        { label: 'From PFA', value: p.feedback || '' }
      ],
      button: p.link ? { label: 'Open my dashboard', url: p.link } : null
    });
    return {
      subject: accepted ? `Accepted: ${p.task}` : `Please revise: ${p.task}`,
      html,
      text: textFrom([
        accepted ? `${first ? first + ', y' : 'Y'}our proof for ${p.task} has been accepted.` : `${first ? first + ', ' : ''}PFA has asked for a revision of ${p.task}.`,
        accepted && p.score != null ? `Score: ${p.score} out of 10` : '',
        p.feedback ? `From PFA: ${p.feedback}` : '',
        p.link ? `Your dashboard: ${p.link}` : ''
      ])
    };
  },

  /* An intern's quiz marks, after each attempt (lib/intern-quiz.js). */
  intern_quiz_result(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const pass = Boolean(p.pass);
    /* no limit on attempts and no wait (owner, 27 Nov 2026) */
    const next = pass
      ? 'Week 1\'s task, Learn the law, is marked done. Every question, with the right answer and why, is open in your dashboard.'
      : 'You can take it again whenever you are ready, as many times as you like; your best counts. Your dashboard shows your marks by topic, to help you prepare.';
    const headline = pass ? 'You passed.' : 'Your quiz marks.';
    const html = letter({
      title: `Your PFA internship quiz: ${p.percent}%`,
      preheader: `Attempt ${p.n}: ${p.percent}%. ${pass ? 'A pass.' : `The pass mark is ${p.passMark}%.`}`,
      siteUrl: siteOf(p),
      kicker: 'Remote internship',
      headline,
      greeting: first ? `${first},` : 'Hello,',
      lead: `here are your marks for attempt ${p.n} of the internship quiz. ${next}`,
      rows: [
        { label: 'Score', value: `${p.percent}% (${p.points} of ${p.max} marks)` },
        { label: 'Result', value: pass ? 'Pass' : `Below the pass mark of ${p.passMark}%` },
        { label: 'Easy', value: p.easy },
        { label: 'Medium', value: p.medium },
        { label: 'Hard', value: p.hard },
        { label: 'Answered', value: `${p.answered} of ${p.count}${p.timedOut ? ', when the time ran out' : ''}` },
        { label: 'Time taken', value: `${p.minutes} minutes` }
      ],
      button: p.link ? { label: 'Open my dashboard', url: p.link } : null
    });
    return {
      subject: pass ? `You passed the PFA internship quiz: ${p.percent}%` : `Your PFA internship quiz: ${p.percent}%, attempt ${p.n}`,
      html,
      text: textFrom([
        `${first ? first + ', h' : 'H'}ere are your marks for attempt ${p.n} of the internship quiz.`,
        `Score: ${p.percent}% (${p.points} of ${p.max} marks). ${pass ? 'Pass.' : `The pass mark is ${p.passMark}%.`}`,
        `Easy ${p.easy}, medium ${p.medium}, hard ${p.hard}. ${p.answered} of ${p.count} answered${p.timedOut ? ', when the time ran out' : ''}, in ${p.minutes} minutes.`,
        next,
        p.link ? `Your dashboard: ${p.link}` : ''
      ])
    };
  },

  /* The Monday digest (lib/weekly-digest.js; owner, 1 Nov 2026: "on each
     Monday, a list of people who have ordered shop items become members,
     applied for caregiver card, applied for volunteer, jobs etc should go to
     gandhim cc anushkapfacampus@gmail.com . and hyperlink to that
     application within the admin portal"). One table per kind of thing
     done; each reference opens that record in the panel, where its status
     is moved along. No amounts. */
  weekly_digest(payload) {
    const p = payload || {};
    const groups = (Array.isArray(p.groups) ? p.groups : []).filter((g) => g && g.count > 0);
    const cell = (v, extra) => `<td style="padding:8px 8px 8px 0;border-bottom:1px solid ${HAIR};font-family:${SANS};font-size:13px;line-height:1.45;color:${INK};vertical-align:top${extra || ''}">${v}</td>`;
    const th = (v) => `<th align="left" style="padding:8px 8px 8px 0;border-bottom:2px solid ${INK};font-family:${SANS};font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:${SOFT};font-weight:700">${escapeHtml(v)}</th>`;
    const safeLink = (u) => (/^https:\/\/[^\s"'<>]+$/.test(String(u || '')) ? String(u) : '');
    const ref = (r) => {
      const u = safeLink(r.link);
      return u ? `<a href="${escapeHtml(u)}" style="color:${INK};font-weight:700;text-decoration:underline">${escapeHtml(r.reference)}</a>` : escapeHtml(r.reference);
    };
    const summary = groups.length
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:8px 0 0">`
        /* just what came in (owner, 16 Nov 2026, of "Still new": "that can
           be confusing. instead. just have the count of things that came in
           that week"); each record's status now is in its own table below */
        + `<tr>${th('This week')}${th('In')}</tr>`
        + groups.map((g) => `<tr>${cell(escapeHtml(g.label))}${cell(escapeHtml(String(g.count)))}</tr>`).join('')
        + `</table>`
      : `<div style="margin:8px 0 0;font-family:${SANS};font-size:15px;line-height:1.6;color:${INK}">Nothing came in this week.</div>`;
    const sections = groups.map((g) => `<div style="margin:30px 0 4px;font-family:${SERIF};font-size:20px;color:${INK}">${escapeHtml(g.label)}</div>`
      + `<div style="font-family:${SANS};font-size:13px;color:${SOFT}">${escapeHtml(String(g.count))} this week</div>`
      + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:10px 0 0">`
      + `<tr>${th('Name')}${th('Reference')}${th('In on (IST)')}${th('Status now')}</tr>`
      + (g.rows || []).map((r) => `<tr>${cell(escapeHtml(r.name) + (r.place ? `<div style="font-size:12px;color:${SOFT}">${escapeHtml(r.place)}</div>` : ''))}${cell(ref(r))}${cell(escapeHtml(r.date), ';white-space:nowrap')}${cell(escapeHtml(r.status))}</tr>`).join('')
      + `</table>`
      + (g.more > 0 ? `<div style="margin:8px 0 0;font-family:${SANS};font-size:12px;color:${SOFT}">and ${escapeHtml(String(g.more))} more in the panel</div>` : '')).join('');
    const panel = safeLink(p.panelUrl);
    const html = letter({
      title: `PFA this week: ${p.label || ''}`,
      preheader: `${p.count || 0} came in this week.`,
      siteUrl: siteOf(p),
      kicker: 'Monday digest',
      headline: p.label || '',
      greeting: null,
      lead: `Everyone who ordered from the shop, became a member, or applied for a caregiver card, to volunteer, for a job or the internship in the week of ${p.label || ''}, India time: ${p.count || 0} in all. Each reference opens that record in the admin panel, where its status can be moved along.`,
      bodyHtml: [summary, sections].filter(Boolean),
      button: { label: PANEL_BUTTON, url: panel || panelLink('submissions') },
      signoff: 'Sent automatically by the PFA website every Monday.',
      fine: ['Donations and amounts are not listed here; payments go to the payments inboxes and the monthly report.']
    });
    const text = textFrom([
      `PFA this week: ${p.label}`,
      `${p.count || 0} came in this week.`,
      ...groups.map((g) => [`${g.label}: ${g.count}`].concat((g.rows || []).map((r) => `  ${r.name}, ${r.reference}, ${r.date}, ${r.status}: ${r.link}`)).join('\n')),
      `Admin panel: ${panel || panelLink('submissions')}`
    ].filter(Boolean));
    return { subject: `PFA this week: ${p.label} (${p.count || 0} new)`, html, text };
  },

  /* The monthly cruelty report (lib/cruelty-report.js; owner, 2 Nov 2026:
     "at 2nd of each month- previous months cruelty reports as 1 pdf has to
     be sent to gandhim. who reported what and when and from where", with "a
     state wise list ... so that PFA team can co-ordinate with govt of that
     state"). The email is the month at a glance, a line per state; the PDF
     attached has every report, each state on its own pages. */
  cruelty_monthly(payload) {
    const p = payload || {};
    const states = Array.isArray(p.states) ? p.states : [];
    const lo = p.leftOut || {};
    const real = states.filter((s) => s.state !== 'State not given').length;
    const now = states.reduce((n, s) => n + (Number(s.now) || 0), 0);
    const cell = (v, extra) => `<td style="padding:8px 8px 8px 0;border-bottom:1px solid ${HAIR};font-family:${SANS};font-size:13px;line-height:1.45;color:${INK};vertical-align:top${extra || ''}">${escapeHtml(v)}</td>`;
    const th = (v, extra) => `<th align="left" style="padding:8px 8px 8px 0;border-bottom:2px solid ${INK};font-family:${SANS};font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:${SOFT};font-weight:700${extra || ''}">${escapeHtml(v)}</th>`;
    const table = states.length
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:8px 0 0">`
        + `<tr>${th('State')}${th('Reports', ';text-align:right')}${th('Happening now', ';text-align:right')}${th('Districts')}</tr>`
        + states.map((s) => `<tr>${cell(s.state, ';font-weight:700')}${cell(String(s.count), ';text-align:right')}${cell(String(s.now || 0), ';text-align:right')}${cell(s.districts || '', ';font-size:12px;color:' + SOFT)}</tr>`).join('')
        + `<tr><td style="padding:12px 8px 0 0;font-family:${SANS};font-size:15px;font-weight:800;color:${INK}">All states</td><td align="right" style="padding:12px 8px 0 0;font-family:${SANS};font-size:15px;font-weight:800;color:${INK}">${escapeHtml(String(p.count || 0))}</td><td align="right" style="padding:12px 8px 0 0;font-family:${SANS};font-size:15px;font-weight:800;color:${INK}">${escapeHtml(String(now))}</td><td></td></tr>`
        + `</table>`
      : `<div style="margin:8px 0 0;font-family:${SANS};font-size:15px;line-height:1.6;color:${INK}">No cruelty reports were filed on the website this month.</div>`;
    const leftOut = [lo.spam ? `${lo.spam} marked as spam` : '', lo.removed ? `${lo.removed} removed` : '', lo.joined ? `${lo.joined} sent again for a case already counted` : ''].filter(Boolean).join(' and ');
    const html = letter({
      title: `PFA cruelty reports: ${p.label || ''}`,
      preheader: `${p.label}: ${p.count || 0} cruelty report${Number(p.count) === 1 ? '' : 's'} from ${real} state${real === 1 ? '' : 's'}.`,
      siteUrl: siteOf(p),
      kicker: 'Monthly cruelty report',
      headline: p.label || '',
      greeting: null,
      lead: `Every cruelty report filed on PFA's website in ${p.label}, India time: ${p.count || 0} report${Number(p.count) === 1 ? '' : 's'} from ${real} state${real === 1 ? '' : 's'}. The attached PDF (${p.pdfName || 'PDF'}) has each one: who reported it, when, from where, and what they saw. Each state starts on its own page, so its pages can be taken up with that state's government as they are.`,
      bodyHtml: [table],
      button: { label: PANEL_BUTTON, url: panelLink('submissions') },
      signoff: 'Sent automatically by the PFA website on the 2nd of the month.',
      fine: [
        '"Happening now" counts the reports whose sender said the cruelty was still going on when they reported it.',
        'Photographs sent with a report are kept in the PFA admin panel, under its reference number.'
      ].concat(leftOut ? [`Left out of this report: ${leftOut} in the admin panel.`] : [])
    });
    const text = textFrom([
      `PFA cruelty reports: ${p.label}`,
      `${p.count || 0} report${Number(p.count) === 1 ? '' : 's'} from ${real} state${real === 1 ? '' : 's'}.`,
      ...states.map((s) => `${s.state}: ${s.count}${s.now ? ` (${s.now} happening now)` : ''}${s.districts ? `. ${s.districts}` : ''}`),
      `Admin panel: ${panelLink('submissions')}`,
      `Every report, state by state, is in the attached PDF (${p.pdfName || 'PDF'}).`
    ]);
    return { subject: `PFA cruelty reports: ${p.label} (${p.count || 0} report${Number(p.count) === 1 ? '' : 's'})`, html, text };
  },

  /* Remote internship applications, each month, to gandhim
     (lib/intern-applications-report.js), in place of a copy of each one. */
  intern_applications_monthly(payload) {
    const p = payload || {};
    const rows = Array.isArray(p.rows) ? p.rows : [];
    const n = Number(p.count) || 0;
    const plural = (k, one, many) => `${k} ${k === 1 ? one : many}`;
    const cell = (v, extra) => `<td style="padding:8px 8px 8px 0;border-bottom:1px solid ${HAIR};font-family:${SANS};font-size:13px;line-height:1.45;color:${INK};vertical-align:top${extra || ''}">${escapeHtml(v)}</td>`;
    const th = (v, extra) => `<th align="left" style="padding:8px 8px 8px 0;border-bottom:2px solid ${INK};font-family:${SANS};font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:${SOFT};font-weight:700${extra || ''}">${escapeHtml(v)}</th>`;
    const para = (v) => `<div style="margin:18px 0 0;font-family:${SANS};font-size:15px;line-height:1.6;color:${INK}">${v}</div>`;
    const table = rows.length
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:8px 0 0">`
        + `<tr>${th('Applied')}${th('Person, and where they stand')}</tr>`
        + rows.map((r) => `<tr>${cell(`${r.applied}`, ';white-space:nowrap')}`
          + `<td style="padding:8px 0;border-bottom:1px solid ${HAIR};font-family:${SANS};font-size:13px;line-height:1.5;color:${INK};vertical-align:top"><b>${escapeHtml(r.name)}</b><br>${escapeHtml([r.email, r.mobile, r.place].filter(Boolean).join(' · '))}`
          + `<br><b>${escapeHtml(r.status)}</b>${r.internId ? ` · <span style="white-space:nowrap">${escapeHtml(r.internId)}</span>` : ''}${r.batch ? ` · ${escapeHtml(r.batch)}` : ''}`
          + `<br><span style="color:${SOFT}">${escapeHtml(r.reference)}</span></td></tr>`).join('')
        + `</table>`
        + (Number(p.more) > 0 ? para(escapeHtml(`And ${p.more} more, in the attached CSV.`)) : '')
      : para('Nobody applied for the remote internship this month.');
    const glance = n
      ? `${plural(n, 'person', 'people')} applied; ${Number(p.started) || 0} started (${Number(p.signedIn) || 0} signed in, ${Number(p.notSignedIn) || 0} not yet)${Number(p.missing) ? `; ${p.missing} missing a detail` : ''}${Number(p.closed) ? `; ${p.closed} turned down` : ''}.`
      : 'Nobody applied this month.';
    const html = letter({
      title: `Remote internship applications: ${p.label || ''}`,
      preheader: `${p.label}: ${glance}`,
      siteUrl: siteOf(p),
      kicker: 'Remote internship, monthly',
      headline: p.label || '',
      greeting: null,
      lead: `Everyone who applied for the remote internship in ${p.label}, India time, and where each stands now. ${glance} The internship starts on its own when someone applies; anyone who has not signed in is reminded every 3 days.${n ? ` The attached CSV (${p.csvName || 'CSV'}) has every line, with what each person wrote.` : ''}`,
      bodyHtml: [table],
      button: { label: PANEL_BUTTON, url: panelLink('internship') },
      signoff: 'Sent automatically by the PFA website on the 1st of every month.'
    });
    const text = textFrom([
      `Remote internship applications: ${p.label}`,
      glance,
      ...rows.map((r) => `${r.applied}: ${r.name} (${r.reference}), ${[r.email, r.mobile, r.place].filter(Boolean).join(', ')}. ${r.status}${r.internId ? `, ${r.internId}` : ''}${r.batch ? `, ${r.batch}` : ''}.`),
      Number(p.more) > 0 ? `And ${p.more} more, in the attached CSV.` : '',
      `Admin panel: ${panelLink('internship')}`
    ]);
    return { subject: `Remote internship applications: ${p.label} (${n ? `${plural(n, 'person', 'people')}, ${Number(p.started) || 0} started` : 'none'})`, html, text };
  },

  /* The internship quiz, each Monday, to gandhim (lib/quiz-report.js). */
  quiz_weekly(payload) {
    const p = payload || {};
    const rows = Array.isArray(p.rows) ? p.rows : [];
    const hardest = Array.isArray(p.hardest) ? p.hardest : [];
    const n = Number(p.count) || 0;
    const plural = (k, one, many) => `${k} ${k === 1 ? one : many}`;
    const cell = (v, extra) => `<td style="padding:8px 8px 8px 0;border-bottom:1px solid ${HAIR};font-family:${SANS};font-size:13px;line-height:1.45;color:${INK};vertical-align:top${extra || ''}">${escapeHtml(v)}</td>`;
    const th = (v, extra) => `<th align="left" style="padding:8px 8px 8px 0;border-bottom:2px solid ${INK};font-family:${SANS};font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:${SOFT};font-weight:700${extra || ''}">${escapeHtml(v)}</th>`;
    const para = (v) => `<div style="margin:18px 0 0;font-family:${SANS};font-size:15px;line-height:1.6;color:${INK}">${v}</div>`;
    const table = rows.length
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:8px 0 0">`
        + `<tr>${th('Intern')}${th('Score', ';text-align:right')}${th('Easy')}${th('Medium')}${th('Hard')}${th('Time')}</tr>`
        + rows.map((r) => `<tr>${cell(`${r.name} (${r.internId}), attempt ${r.attempt}, ${r.finished}`, ';font-weight:700')}`
          + `${cell(`${r.percent}% ${r.pass ? 'Pass' : 'Not passed'}`, ';text-align:right;white-space:nowrap')}${cell(r.easy)}${cell(r.medium)}${cell(r.hard)}`
          + `${cell(`${r.time}${r.timedOut ? ', ran out of time' : ''}`, ';font-size:12px;color:' + SOFT)}</tr>`).join('')
        + `</table>`
        + (Number(p.more) > 0 ? para(escapeHtml(`And ${p.more} more, in the attached CSV.`)) : '')
      : para('No intern finished the quiz this week.');
    const hard = hardest.length
      ? `<div style="margin:28px 0 0;font-family:${SANS};font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:${SOFT};font-weight:700">Most often got wrong</div>`
        + hardest.map((h) => para(`<b>${escapeHtml(`${h.rate}% right`)}</b> ${escapeHtml(`(${h.level}, ${h.seen} ${h.seen === 1 ? 'attempt' : 'attempts'}): ${h.text}`)}`)).join('')
      : '';
    const glance = n ? `${plural(n, 'attempt', 'attempts')} by ${plural(Number(p.interns) || 0, 'intern', 'interns')}; ${Number(p.passed) || 0} passed; average ${p.average}%.` : 'No attempts this week.';
    const html = letter({
      title: `PFA internship quiz: ${p.label || ''}`,
      preheader: `${p.label}: ${glance}`,
      siteUrl: siteOf(p),
      kicker: 'Internship quiz, weekly',
      headline: p.label || '',
      greeting: null,
      lead: `Every internship quiz attempt finished in the week of ${p.label}, India time. ${glance} The pass mark is ${p.passMark || 60}%. Easy, medium and hard show the questions right at each level.${n ? ` The attached CSV (${p.csvName || 'CSV'}) has the same lines for a spreadsheet.` : ''}`,
      bodyHtml: [table, hard],
      button: { label: PANEL_BUTTON, url: panelLink('internship') },
      signoff: 'Sent automatically by the PFA website every Monday.',
      fine: ['25 questions on ten common incidents, in 50 minutes. Marks: easy 1, medium 2, hard 3, out of 50; the Marks and Out of columns give each attempt\'s own total. Attempts are unlimited, with no wait between them; a pass marks the intern\'s law task as done.']
    });
    const text = textFrom([
      `PFA internship quiz: ${p.label}`,
      glance,
      ...rows.map((r) => `${r.name} (${r.internId}), attempt ${r.attempt}, ${r.finished}: ${r.percent}% ${r.pass ? 'Pass' : 'Not passed'}. Easy ${r.easy}, medium ${r.medium}, hard ${r.hard}. ${r.time}${r.timedOut ? ', ran out of time' : ''}.`),
      ...(hardest.length ? ['Most often got wrong:'].concat(hardest.map((h) => `${h.rate}% right (${h.level}): ${h.text}`)) : []),
      `Admin panel: ${panelLink('internship')}`
    ]);
    return { subject: `PFA internship quiz: ${p.label} (${n ? `${plural(n, 'attempt', 'attempts')}, ${Number(p.passed) || 0} passed` : 'no attempts'})`, html, text };
  },

  /* Intern timesheets, to the forms inbox (lib/intern-work-mail.js, 2 Dec
     2026): each intern, the days they submitted, the work and the hours,
     and one link to the full timesheets and their files. */
  intern_timesheets(payload) {
    const p = payload || {};
    const people = Array.isArray(p.people) ? p.people : [];
    const plural = (k, one, many) => `${k} ${k === 1 ? one : many}`;
    const glance = `${plural(Number(p.interns) || 0, 'intern', 'interns')}, ${plural(Number(p.days) || 0, 'day', 'days')}, ${p.hours || '0 h 00 min'} in all.`;
    const para = (v, extra) => `<div style="margin:6px 0 0;font-family:${SANS};font-size:14px;line-height:1.55;color:${INK}${extra || ''}">${v}</div>`;
    const blocks = people.map((x) => {
      const days = (x.days || []).map((d) => {
        const tasks = (d.tasks || []).map((t) => para(`<b>${escapeHtml(t.project)}</b> (${escapeHtml(t.hours)}): ${escapeHtml(t.description)}`
          + (t.outcome ? `<br><span style="color:${SOFT}">Outcome: ${escapeHtml(t.outcome)}</span>` : '')
          + (t.pending ? `<br><span style="color:${SOFT}">Pending or blocked: ${escapeHtml(t.pending)}</span>` : ''))).join('');
        const tail = [d.status, d.late ? 'sent after the deadline' : '', d.again ? 'sent again after changes' : '', d.files ? plural(d.files, 'file', 'files') : '', d.links ? plural(d.links, 'link', 'links') : ''].filter(Boolean).join(', ');
        return `<div style="margin:14px 0 0;padding:10px 0 0;border-top:1px solid ${HAIR}"><div style="font-family:${SANS};font-size:13px;font-weight:700;color:${INK}">${escapeHtml(`${d.date}: ${d.hours}`)}</div>`
          + `<div style="font-family:${SANS};font-size:12px;color:${SOFT}">${escapeHtml(tail)}</div>${tasks}</div>`;
      }).join('');
      return `<div style="margin:26px 0 0"><div style="font-family:${SANS};font-size:16px;font-weight:700;color:${INK};border-bottom:2px solid ${INK};padding:0 0 6px">${escapeHtml(`${x.name} (${x.internId}): ${x.hours}`)}</div>${days}</div>`;
    }).join('');
    const more = Number(p.more) > 0 ? para(escapeHtml(`${plural(Number(p.more), 'more day is', 'more days are')} in the full timesheets, at the link below.`), ';margin-top:18px') : '';
    const html = letter({
      title: `PFA intern timesheets: ${p.label || ''}`,
      preheader: glance,
      siteUrl: siteOf(p),
      kicker: p.kind === 'each' ? 'Intern timesheet, submitted' : 'Intern timesheets, weekly',
      headline: p.period || p.label || '',
      greeting: null,
      lead: `${p.kind === 'each' ? 'An intern has submitted their timesheet.' : 'Every intern timesheet submitted since the last report.'} ${glance} Each day shows its tasks, the time on each, and its status now.`,
      bodyHtml: [blocks, more],
      button: p.link ? { label: 'Open the full timesheets and files', url: p.link } : null,
      signoff: 'Sent automatically by the PFA website.',
      fine: [`The link opens these timesheets and their files without signing in, for ${Number(p.linkDays) || 45} days. Forward it only to someone who should see them.`, 'To approve a day, ask for changes or change how often this email comes: the admin panel, Internship, Timesheets and examination.']
    });
    const text = textFrom([
      `PFA intern timesheets: ${p.label || ''}`, glance,
      ...people.reduce((l, x) => l.concat([`${x.name} (${x.internId}): ${x.hours}`], (x.days || []).reduce((m, d) => m.concat([`  ${d.date}: ${d.hours}, ${d.status}`], (d.tasks || []).map((t) => `    ${t.project} (${t.hours}): ${t.description}`)), [])), []),
      p.link ? `Full timesheets and files: ${p.link}` : ''
    ]);
    return { subject: `PFA intern timesheets: ${p.period || p.label || ''} (${glance.replace(/\.$/, '')})`, html, text };
  },

  /* A reminder to an intern that the week's timesheet is due, or was missed. */
  intern_timesheet_due(payload) {
    const p = payload || {};
    const first = String(p.name || '').trim().split(/\s+/)[0] || '';
    const missed = p.kind === 'missed';
    const drafts = Number(p.drafts) || 0;
    const lead = missed
      ? `your timesheet for the week of ${p.week} to ${p.weekEnd} was due on ${p.dueWords} and has not been submitted.${drafts ? ` You have ${drafts} ${drafts === 1 ? 'day' : 'days'} saved as a draft: open the week and send it.` : ' Fill in the days you worked and send the week.'}`
      : `your timesheet for the week of ${p.week} to ${p.weekEnd} is due by ${p.dueWords}, India time.${drafts ? ` You have ${drafts} ${drafts === 1 ? 'day' : 'days'} saved as a draft; a draft is not sent until you submit it.` : ' Nothing has been filled in yet.'}`;
    const html = letter({
      title: missed ? 'Your internship timesheet was not submitted' : 'Your internship timesheet is due',
      preheader: missed ? `The week of ${p.week} is still open.` : `Due by ${p.dueWords}.`,
      siteUrl: siteOf(p), kicker: 'Remote internship', headline: missed ? 'Timesheet not submitted' : 'Timesheet due',
      greeting: first ? `${first},` : 'Hello,', lead,
      button: p.url ? { label: 'Open my timesheet', url: p.url } : null,
      fine: ['Sign in to your intern dashboard and open Timesheet. Each day you worked needs its tasks and the time spent on each.']
    });
    return { subject: missed ? `PFA internship: timesheet for the week of ${p.week} not submitted` : `PFA internship: timesheet due by ${p.dueWords}`, html, text: textFrom([`${first ? `${first}, ` : ''}${lead}`, p.url ? `Open your timesheet: ${p.url}` : '']) };
  },

  /* What PFA did with one day of an intern's timesheet. */
  intern_timesheet_note(payload) {
    const p = payload || {};
    const first = String(p.name || '').trim().split(/\s+/)[0] || '';
    const words = p.decision === 'approve' ? ['Timesheet approved', `your timesheet for ${p.date} has been approved.`]
      : p.decision === 'changes' ? ['Changes asked for on your timesheet', `PFA has asked for changes to your timesheet for ${p.date}. It is open for you to edit; make the changes and submit it again.`]
        : ['Your timesheet has been reopened', `PFA has reopened your timesheet for ${p.date}. You can edit it and submit it again.`];
    const html = letter({
      title: words[0], preheader: `${p.date}`, siteUrl: siteOf(p), kicker: 'Remote internship', headline: words[0],
      greeting: first ? `${first},` : 'Hello,', lead: words[1],
      rows: p.comment ? [{ label: 'From PFA', value: p.comment }] : [],
      button: p.url ? { label: 'Open my timesheet', url: p.url } : null
    });
    return { subject: `PFA internship: ${words[0].toLowerCase()} (${p.date})`, html, text: textFrom([`${first ? `${first}, ` : ''}${words[1]}`, p.comment ? `From PFA: ${p.comment}` : '', p.url ? `Open your timesheet: ${p.url}` : '']) };
  },

  /* The one email a donor gets. The form asked for an email "for the
     receipt", and this is the acknowledgement, with the PFA transaction id
     they need to quote; the formal 80G certificate is issued by PFA's office
     against that id. The Give/Send order arm of this receipt retired with the
     food flow in v1.300; a donation is the one payment it is for. */
  payment_received(payload) {
    const usd = String(payload.currency || 'INR').toUpperCase() === 'USD';
    const amount = usd
      ? '$' + Number(payload.amount || 0).toFixed(2)
      : '\u20b9' + Number(payload.amount || 0).toFixed(2);
    const first = firstName(payload.name);
    /* only a donation given in someone's name is a gift (21 Oct 2026) */
    const gift = Boolean(payload.giftTo);
    const W = gift ? CONFIRM.GIFT : CONFIRM.DONATION;
    const what = gift ? 'gift' : 'donation';
    const html = letter({
      title: W.subject,
      preheader: `Your ${what} of ${amount} has reached People for Animals. ${CONFIRM.TRANSACTION} ${payload.orderId}.`,
      siteUrl: siteOf(payload),
      headline: W.headline,
      greeting: first ? `${first},` : 'Thank you,',
      lead: `your ${what} of ${amount} has reached People for Animals. ${W.lead}${gift ? ' The 80G receipt stays in your name.' : ''} Quote the transaction ID below in any message about this ${what}${payload.pan ? ', including for your 80G certificate' : ''}.`,
      rows: [
        { label: CONFIRM.TRANSACTION, value: payload.orderId, big: true },
        { label: 'Amount', value: amount },
        { label: 'Paid on', value: formatDate(payload.paidAt) },
        /* the certificate is not promised in the email (owner, 22 Nov 2026:
           "remove the Certificate of Appreciation mention in automated emails") */
        ...(payload.giftTo ? [{ label: 'A gift for', value: payload.giftTo }] : []),
        ...(payload.monthly ? [{ label: 'Every month', value: 'This is the first month. The same amount is given each month from next month. Reply to this email any time to stop it.' }] : []),
        { label: 'Where it goes', value: payload.cause },
        { label: 'Bank reference', value: payload.bankReference }
      ],
      /* the receipt as a PDF, in PFA's own type (31 Oct 2026) */
      button: /^https:\/\//i.test(String(payload.receiptUrl || '')) ? { url: payload.receiptUrl, label: 'Download your receipt (PDF)' } : null,
      /* the 80G receipt: the PAN or Aadhaar is given after paying, never
         before (owner, 10 Nov 2026) */
      afterHtml: taxLink(payload),
      fine: [
        usd ? '' : 'Donations to People for Animals are eligible for tax deduction under Section 80G.',
        'People for Animals does not receive or store card, bank or UPI details; the payment was taken by CCAvenue.'
      ]
    });
    return {
      subject: `Donation received by PFA - ${payload.orderId}`,
      messageId: threadHeaders(payload, 'confirm').messageId,
      html,
      text: textFrom([
        first ? `${first},` : 'Thank you,',
        `Your ${what} of ${amount} has reached People for Animals. ${W.lead}`,
        `PFA transaction ID: ${payload.orderId}`,
        `Amount: ${amount}`,
        `Paid on: ${formatDate(payload.paidAt)}`,
        ...(payload.giftTo ? [`A gift for: ${payload.giftTo}.`] : []),
        ...(payload.monthly ? ['Every month: this is the first month. The same amount is given each month from next month. Reply to this email any time to stop it.'] : []),
        ...(payload.cause ? [`Where it goes: ${payload.cause}`] : []),
        ...(payload.bankReference ? [`Bank reference: ${payload.bankReference}`] : []),
        ...(/^https:\/\//i.test(String(payload.receiptUrl || '')) ? [`Your receipt (PDF): ${payload.receiptUrl}`] : []),
        ...(taxText(payload) ? [taxText(payload)] : []),
        `Quote the transaction ID in any message about this ${what}${payload.pan ? ', including for your 80G certificate' : ''}.`,
        usd ? '' : 'Donations to People for Animals are eligible for tax deduction under Section 80G.'
      ])
    };
  },

  /* Every form that sends to /api/pfa-submissions: a report, a question, an
     application, a request, a film, a field note. Worded for what was sent,
     with its number called what it is (lib/confirmations.js). */
  submission_received(payload) {
    const K = payload.kind
      ? CONFIRM.forKind(payload.kind)
      : Object.assign({}, CONFIRM.forKind(''), { thing: CONFIRM.inSentence(payload.kindLabel || 'submission') });
    const first = firstName(payload.name);
    const reference = String(payload.reference || '');
    const again = payload.again ? `You have already sent ${String(payload.again)}. PFA has put the two together, so there is no need to send it again.` : '';
    const html = letter({
      title: K.subject,
      preheader: `${K.number} ${reference}. ${K.lead}`,
      siteUrl: siteOf(payload),
      headline: K.headline,
      greeting: first ? `${first},` : 'Hello,',
      lead: `your ${K.thing} has reached People for Animals. ${again ? `${again} ` : ''}${K.lead}`,
      urgent: K.urgent,
      rows: [
        { label: K.number, value: reference, big: true },
        { label: 'Received', value: formatDateTime(payload.receivedAt) },
        { label: 'Type', value: payload.kindLabel || CONFIRM.inSentence(K.thing) },
        { label: 'Filed by', value: String(payload.name || '').trim().slice(0, 120) },
        { label: payload.kind === 'PFA-MED' ? 'Files' : 'Photographs', value: Number(payload.attachments) > 0 ? `${Number(payload.attachments)} attached` : '' }
      ],
      button: payload.followUrl ? { label: `Track your ${K.short || 'submission'}`, url: payload.followUrl } : null,
      afterHtml: payload.followUrl ? escapeHtml(FOLLOW_NOTE) : '',
      rrt: true,
      fine: [
        `Quote the ${CONFIRM.inSentence(K.number)} in any message about this.`,
        'Did not send this? Reply to this email and PFA will look into it.'
      ]
    });
    return {
      subject: `${K.subject} - ${reference}`,
      messageId: threadHeaders(payload, 'confirm').messageId,
      html,
      text: textFrom([
        `${first ? first + ', y' : 'Y'}our ${K.thing} has reached People for Animals.`,
        again,
        K.lead,
        K.urgent || '',
        `${K.number}: ${reference}`,
        `Received: ${formatDateTime(payload.receivedAt)}`,
        payload.followUrl ? `Track your ${K.short || 'submission'}: ${payload.followUrl}` : '',
        'You will be asked for this number and the email or mobile you gave.',
        RRT_TEXT
      ])
    };
  },

  /* A paid colony caregiver application. It had no email at all: the fee
     cleared, a number was minted, and the applicant was left with whatever
     the result page said. The letter carries the number, what was paid, and
     what the fee is and is not, in the words of the form. */
  caregiver_application_received(payload) {
    const K = CONFIRM.forKind('PFA-CG');
    const first = firstName(payload.name);
    const site = siteOf(payload);
    const reference = String(payload.applicationRef || '');
    const number = reference || payload.orderId;
    const numberLabel = reference ? K.number : CONFIRM.TRANSACTION;
    const amount = '\u20b9' + String(Number(payload.amount || 0));
    const follow = site && reference ? `${site}/track.html#ref=${encodeURIComponent(reference)}` : '';
    const fee = 'The card is free. The fee is for postage only, to send the printed card to you; it is not payment for a card, and it gives the application this number.';
    const html = letter({
      title: K.subject,
      preheader: `${numberLabel} ${number}. ${K.lead}`,
      siteUrl: site,
      headline: K.headline,
      greeting: first ? `${first},` : 'Hello,',
      lead: `your application for a colony caregiver card has reached People for Animals. ${K.lead}`,
      rows: [
        { label: numberLabel, value: number, big: true },
        { label: 'Paid', value: `${amount} on ${formatDate(payload.paidAt)} \u00b7 PFA transaction ${payload.orderId}${payload.bankReference ? ` \u00b7 bank reference ${payload.bankReference}` : ''}` },
        { label: 'Where you feed', value: payload.colony }
      ],
      sections: [{ title: 'About the fee', note: fee }],
      button: follow ? { label: `Track your ${K.short}`, url: follow } : null,
      afterHtml: follow ? escapeHtml(FOLLOW_NOTE) : '',
      fine: [
        'Quote the application number in any message about this application.',
        'PFA never sees your card, bank or UPI details; the payment was taken by CCAvenue.',
        'Did not apply? Reply to this email and PFA will look into it.'
      ]
    });
    return {
      subject: `${K.subject} - ${number}`,
      messageId: threadHeaders(payload, 'confirm').messageId,
      html,
      text: textFrom([
        `${first ? first + ', y' : 'Y'}our application for a colony caregiver card has reached People for Animals.`,
        K.lead,
        `${numberLabel}: ${number}`,
        `Paid: ${amount} on ${formatDate(payload.paidAt)} - PFA transaction ${payload.orderId}`,
        payload.bankReference ? `Bank reference: ${payload.bankReference}` : '',
        payload.colony ? `Where you feed: ${payload.colony}` : '',
        fee,
        follow ? `Follow it: ${follow}` : ''
      ])
    };
  },

  shipping_paid(payload) {
    return {
      subject: `Printed card confirmed - ${payload.trackingId}`,
      html: shell({
        heading: 'Your printed card is being made.',
        intro: 'People for Animals has your payment for printing and delivery, and your card has gone into production. You can follow it from your card page; you will be emailed when it is dispatched.',
        rows: [
          { label: 'Card number', value: payload.cardId },
          { label: 'Tracking ID', value: payload.trackingId },
          { label: 'Amount paid', value: '₹' + String(Number(payload.amount || 0)) },
          { label: 'Payment reference', value: payload.paymentReference }
        ],
        cta: { label: 'Track your card', url: payload.cardUrl },
        footnote: 'Printing and dispatch usually take a few working days.'
      }),
      text: textFrom([
        'People for Animals has your payment for printing and delivery, and your printed card is in production. You will be emailed when it is dispatched.',
        `Card number: ${payload.cardId}`,
        `Tracking ID: ${payload.trackingId}`,
        `Amount paid: ₹${String(Number(payload.amount || 0))}`,
        `Payment reference: ${payload.paymentReference}`,
        `Track your card: ${payload.cardUrl}`
      ])
    };
  },

  /* The same payment, for the payments inboxes (owner, 24 Oct 2026: every
     record of money goes to pfadcmho@gmail.com and ozairhusain@gmail.com,
     never gandhim). The fee for posting a printed card, first or
     replacement, used to reach only the card holder. */
  shipping_paid_staff(payload) {
    const p = payload || {};
    const rupees = '₹' + String(Number(p.amount || 0));
    const what = p.replacement ? 'a replacement printed card' : 'a printed card';
    return {
      subject: `Printed card fee paid ${p.orderId}: ${rupees}`,
      html: shell({
        heading: 'A printed card is paid for.',
        intro: `${p.name || 'A card holder'} has paid ${rupees} for ${what} to be printed and posted. It is on record in the admin panel under Colony cards.`,
        rows: [
          { label: 'Card number', value: p.cardId },
          { label: 'Paid', value: rupees },
          { label: 'For', value: p.replacement ? `A replacement${p.reason ? ` (${p.reason})` : ''}` : 'The first printed card' },
          { label: 'Deliver to', value: p.deliverTo },
          { label: 'Mobile', value: p.mobile },
          { label: 'Email', value: p.email },
          { label: 'Order ID', value: p.orderId },
          { label: 'CCAvenue tracking ID', value: p.trackingId },
          { label: 'Bank reference', value: p.bankReference },
          { label: 'Delivery tracking ID', value: p.shipmentId }
        ],
        footnote: 'Sent by the PFA website. Reply to the card holder from the address above, not to this email.',
        signoff: false
      }),
      text: textFrom([
        `Printed card fee ${p.orderId} paid: ${rupees}, for ${what}`,
        `Card number: ${p.cardId || ''}`,
        `Card holder: ${p.name || ''}`,
        `Deliver to: ${p.deliverTo || ''}`,
        `Mobile: ${p.mobile || ''}`,
        `Email: ${p.email || ''}`,
        `CCAvenue tracking ID: ${p.trackingId || ''}`,
        `Bank reference: ${p.bankReference || ''}`,
        `Delivery tracking ID: ${p.shipmentId || ''}`
      ])
    };
  },

  /* The donor or member, once they have given the PAN or Aadhaar for the
     80G receipt after paying (lib/routes/payment/tax-receipt.js): what PFA
     now has, by its last four digits for an Aadhaar, and the receipt again,
     which now prints it. */
  tax_id_received(payload) {
    const p = payload || {};
    const first = firstName(p.name);
    const what = p.kind === 'membership' ? 'membership' : 'donation';
    const id = p.idLabel === 'Aadhaar' ? 'Aadhaar' : 'PAN';
    const receipt = /^https:\/\//i.test(String(p.receiptUrl || '')) ? p.receiptUrl : '';
    const amount = '\u20b9' + Number(p.amount || 0).toFixed(2);
    const lead = `PFA has your ${id} for the 80G receipt for your ${what} of ${amount}. PFA's accounts team checks it against the photo and files it, and your 80G certificate is issued against it.`;
    return {
      subject: `Your ${id} is with PFA - ${p.orderId}`,
      messageId: threadHeaders(p, 'tax-id').messageId,
      html: letter({
        title: `Your ${id} is with PFA`,
        preheader: `PFA has your ${id} for the 80G receipt. ${CONFIRM.TRANSACTION} ${p.orderId}.`,
        siteUrl: siteOf(p),
        headline: `Your ${id} is with PFA.`,
        greeting: first ? `${first},` : 'Thank you,',
        lead,
        rows: [
          { label: CONFIRM.TRANSACTION, value: p.orderId, big: true },
          { label: id, value: p.shown },
          { label: 'Amount', value: amount }
        ],
        button: receipt ? { url: receipt, label: 'Download your receipt (PDF)' } : null,
        afterHtml: receipt ? `The receipt now carries your ${id}${id === 'Aadhaar' ? ' by its last four digits' : ''}.` : '',
        fine: [`If the ${id} is wrong, write to PFA quoting ${p.orderId}.`, id === 'Aadhaar' ? 'An Aadhaar number is never shown in full outside PFA\'s accounts team.' : '']
      }),
      text: textFrom([
        first ? `${first},` : 'Thank you,',
        lead,
        `PFA transaction ID: ${p.orderId}`,
        `${id}: ${p.shown || ''}`,
        ...(receipt ? [`Your receipt (PDF), now with your ${id}: ${receipt}`] : []),
        `If the ${id} is wrong, write to PFA quoting ${p.orderId}.`
      ])
    };
  },

  /* The same, for the payments inboxes only (owner, 24 Oct 2026: every
     record of money goes to pfadcmho@gmail.com and ozairhusain@gmail.com,
     never gandhim). The card's photo stays in the admin panel; an Aadhaar
     number is shown by its last four digits only. */
  tax_id_staff(payload) {
    const p = payload || {};
    const id = p.idLabel === 'Aadhaar' ? 'Aadhaar' : 'PAN';
    const rupees = '\u20b9' + String(Number(p.amount || 0));
    const what = p.kind === 'membership' ? `membership${p.tier ? ` (${p.tier})` : ''}` : 'donation';
    const match = { matches: 'Read from the card\'s QR code: it matches', differs: 'Read from the card\'s QR code: it does NOT match', unread: 'The QR code could not be read: check by eye', 'by-eye': 'Check against the photo by eye' }[p.cardMatch] || '';
    const checks = (Array.isArray(p.checks) ? p.checks : []).filter(Boolean);
    return {
      subject: `80G ${id} given ${p.orderId}: ${p.name || 'a donor'}`,
      html: shell({
        heading: `A ${id} for an 80G receipt.`,
        intro: `${p.name || 'A donor'} has given their ${id} for the 80G receipt for a ${what} of ${rupees}, after paying. ${p.photo === 'attached' ? `The photo of the card is with ${p.reference || 'the record'} in the admin panel.` : 'The photo of the card could not be kept; ask them for it.'}${checks.length ? ` ${checks.join(' ')}` : ''}`,
        rows: [
          { label: id, value: p.shown },
          { label: 'Card', value: match },
          { label: 'Amount', value: rupees },
          { label: 'Record', value: p.reference },
          { label: 'Order ID', value: p.orderId },
          { label: 'Email', value: p.email },
          { label: 'Mobile', value: p.mobile }
        ],
        footnote: 'Sent by the PFA website. Reply to the donor from the address above, not to this email.',
        signoff: false
      }),
      text: textFrom([
        `80G ${id} given for ${p.orderId} (${what}, ${rupees}) by ${p.name || ''}`,
        `${id}: ${p.shown || ''}`,
        match ? `Card: ${match}` : '',
        `Record: ${p.reference || ''}`,
        `Email: ${p.email || ''}`,
        `Mobile: ${p.mobile || ''}`,
        ...checks
      ])
    };
  },

  shipment_update(payload) {
    const dispatched = payload.status === 'dispatched';
    const delivered = payload.status === 'delivered';
    const heading = delivered ? 'Your card has been delivered.'
      : dispatched ? 'Your card has been dispatched.'
      : `Delivery update: ${payload.statusLabel}`;
    const intro = delivered
      ? 'Your printed Colony Caregiver Card has been delivered. Carry it when you feed.'
      : dispatched
        ? 'Your printed card has left us and is with the courier.'
        : `The status of your printed card has changed to ${payload.statusLabel}.`;

    return {
      subject: `${payload.statusLabel} - ${payload.trackingId}`,
      html: shell({
        heading,
        intro,
        rows: [
          { label: 'Status', value: payload.statusLabel },
          { label: 'Tracking ID', value: payload.trackingId },
          { label: 'Courier', value: payload.carrier },
          { label: 'Courier tracking', value: payload.carrierTrackingNumber },
          { label: 'Card number', value: payload.cardId }
        ],
        cta: { label: 'View delivery status', url: payload.cardUrl },
        footnote: payload.note || ''
      }),
      text: textFrom([
        heading,
        intro,
        `Status: ${payload.statusLabel}`,
        `Card number: ${payload.cardId}`,
        `Tracking ID: ${payload.trackingId}`,
        payload.carrier ? `Courier: ${payload.carrier}` : '',
        payload.carrierTrackingNumber ? `Courier tracking: ${payload.carrierTrackingNumber}` : '',
        `View status: ${payload.cardUrl}`
      ])
    };
  }
};

function render(template, payload) {
  const build = TEMPLATES[template];
  if (!build) throw new Error(`Unknown email template: ${template}`);
  PLAIN = Boolean(payload && payload.simple);
  let rendered;
  try { rendered = build(payload || {}); } finally { PLAIN = false; }
  if (!rendered.subject || !rendered.html) throw new Error(`Template ${template} produced nothing to send.`);
  return rendered;
}

const CONFIRMATION_TEMPLATES = new Set(['submission_forward', 'submission_followup', 'case_progress', 'submission_answer', 'submission_received', 'payment_received', 'membership_welcome', 'caregiver_application_received', 'shop_order_confirmed', 'shop_order_staff', 'shipping_paid_staff', 'tax_id_received', 'tax_id_staff']);

/* A confirmation the queue retries must not arrive twice when the first
   attempt only looked like a failure: it timed out here but reached the
   provider. The key is the same on every attempt at the same letter, so a
   provider that honours Idempotency-Key, as Resend does, sends it once.
   Emails that staff may deliberately send again carry no key. */
function idempotencyKey(template, to, payload) {
  if (!CONFIRMATION_TEMPLATES.has(template)) return '';
  const p = payload || {};
  const id = p.reference || p.applicationRef || p.memberId || p.orderId;
  if (!id) return '';
  /* a relayed message is one of several about the same submission */
  const part = template === 'submission_followup' ? `:${p.inboundId || p.n || ''}` : template === 'case_progress' ? `:${p.eventId || ''}` : p.followUp ? `:${p.followUp}` : '';
  /* A reference can be issued twice (the counters were emptied on 8 Oct
     2026); the thread tells the two submissions apart, as in the queue's
     own keys (CONTRACT section 4). Records with no thread keep the old key. */
  const thread = MT.isThreadId(p.threadId) ? `:${p.threadId}` : '';
  return crypto.createHash('sha256').update(`${template}:${String(to || '').toLowerCase()}:${id}${thread}${part}`, 'utf8').digest('hex').slice(0, 48);
}

/* Every email the site writes by itself says so (RFC 3834), so that
   out-of-office replies and autoresponders do not answer it, and so that
   the reading of replies can tell such answers from people (8 Oct 2026,
   review C item 7). A reply a member of staff typed in the panel is a
   person writing, and carries nothing. */
const TYPED_BY_STAFF = new Set(['submission_reply', 'old_member_message', 'mail_answer']);
function autoSubmitted(template) {
  return TYPED_BY_STAFF.has(template) ? '' : 'auto-generated';
}

/* ---- what a failure means --------------------------------------------------

   8 Oct 2026, review C items 2 and 5. nodemailer reports a socket that goes
   quiet, or is reset, at ANY point of the conversation as command 'CONN'
   ('Timeout', ESOCKET, 'Connection closed unexpectedly'), including after
   the whole message has been handed over and only the server's "250 OK" is
   missing. Sending that message again through the second server then
   delivered it twice. So the phase is read from what is certain:

     connect   no SMTP conversation took place: the name did not resolve,
               the connection was refused or unreachable, the connection or
               greeting timed out, or TLS could not be set up. Nothing was
               handed over, so the next server may be tried at once.
     answered  the server replied with a code: it is the server's answer.
     before    the error names a command before DATA (EHLO, AUTH, MAIL FROM,
               RCPT TO, or nodemailer's own checks): nothing was handed over.
     unknown   the line went quiet or broke with no answer: the message may
               or may not have gone. Recorded as such; never retried through
               the other server in the same attempt. */
const CONNECT_CODES = /^(EDNS|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ETLS)$/;
const QUIET_CODES = /^(ETIMEDOUT|ESOCKET|ECONNECTION|ECONNRESET|EPIPE|ECONNABORTED|ESTREAM)$/;
function smtpPhase(error) {
  const e = error || {};
  const code = String(e.code || '');
  const message = String(e.message || '');
  const command = String(e.command || '');
  if (CONNECT_CODES.test(code)) return 'connect';
  if (e.syscall === 'connect' || e.syscall === 'getaddrinfo' || /\b(connect|getaddrinfo|query[A-Z]*) E[A-Z]+/.test(message)) return 'connect';
  if (code === 'ETIMEDOUT' && /^(Connection timeout|Greeting never received)\b/i.test(message)) return 'connect';
  if (/before secure TLS connection was established/i.test(message)) return 'connect';
  if (e.responseCode || e.response) return 'answered';
  if (command && command !== 'CONN' && command !== 'DATA') return 'before';
  if (QUIET_CODES.test(code)) return 'unknown';
  return command === 'DATA' ? 'unknown' : 'before';
}

/* The kind the queue counts it as (lib/caregiver-store.js failureKind):
   config     the site's own setup: a refused login, missing credentials,
              our server's name not found, our sender refused. Not the
              email's fault, so not counted, and retried.
   recipient  the receiving side refused this address for good: a 5xx to
              RCPT TO (550 no such mailbox, 551, 553, 554), except 552
              (mailbox full), which may clear. Parked at once.
   unknown    see smtpPhase.
   transient  anything else: tried again later, parked after six. */
function smtpKind(error, phase) {
  const e = error || {};
  const code = String(e.code || '');
  const command = String(e.command || '');
  const rc = Number(e.responseCode) || 0;
  const message = String(e.message || '');
  if (code === 'MAIL_NOT_CONFIGURED' || code === 'EAUTH' || code === 'ENOAUTH' || /^AUTH\b/.test(command)
    || [530, 534, 535, 538].includes(rc) || /Missing credentials/i.test(message)) return 'config';
  if (phase === 'connect' && (code === 'ENOTFOUND' || /ENOTFOUND/.test(message))) return 'config';
  /* Google's daily allowance used up (550 5.4.5), or the mailbox asked to
     slow down: about this mailbox, not the person written to. It waits like
     a setup problem, so a day over the limit never parks an email for good. */
  if (/\b5\.4\.5\b|daily (user )?sending (limit|quota)/i.test(`${message} ${e.response || ''}`)) return 'config';
  if (command === 'MAIL FROM' && rc >= 500) return 'config';
  if (code === 'INVALID_RECIPIENT') return 'recipient';
  if (rc >= 500 && rc < 600 && rc !== 552 && (command === 'RCPT TO' || (!command && [550, 551, 553].includes(rc)))) return 'recipient';
  if (code === 'EENVELOPE' && /Invalid recipient/i.test(message)) return 'recipient';
  if (phase === 'unknown') return 'unknown';
  return 'transient';
}

function marked(error, kind) {
  error.kind = kind;
  error.permanent = kind === 'recipient';
  error.uncertain = kind === 'unknown';
  error.config = kind === 'config';
  return error;
}

/* Two ways to send, the first that is set up wins:

   1. PFA's own mailbox, by SMTP (owner, 7 Oct 2026: "info@peopleforanimalsindia.org
      is ready on godaddy ... all submissions to go to gandhim email id. through
      info"). PFA_SMTP_USER is the mailbox (info@peopleforanimalsindia.org) and
      PFA_SMTP_PASS its password, both in Vercel only. Every email then comes
      from that address, which is what GoDaddy's servers allow and what a strict
      government inbox trusts most. GoDaddy's Professional Email is Titan; its
      help names two servers, so both are tried, GoDaddy's first, unless
      PFA_SMTP_HOST names one.
   2. Resend, by its API (PFA_MAIL_API_KEY), as before.

   Both set (owner, 20 Dec 2026: "send them should send - use the best
   service/ functions to ensure they are sent"): the email service sends
   first, over HTTPS, which GoDaddy's mail servers cannot drop, from the
   same info@ address once the domain is verified there; GoDaddy's SMTP takes
   over for any email the service refuses, is over its daily allowance for,
   or is down for. An email the service may already have taken (no answer in
   time) is never sent the second way: it is retried through the service,
   whose Idempotency-Key sends it once. PFA_MAIL_ROUTE=smtp puts GoDaddy
   first again. */
function serviceConfigured() {
  return Boolean(String(process.env.PFA_MAIL_API_KEY || '').trim());
}
function serviceFirst() {
  return serviceConfigured() && !/^smtp$/i.test(String(process.env.PFA_MAIL_ROUTE || '').trim());
}
/* the free plan's daily allowance, once used, is not asked again until it resets (midnight UTC) */
let servicePausedUntil = 0;
function smtpConfigured() {
  return Boolean(String(process.env.PFA_SMTP_USER || '').trim() && PROVIDER.smtpPassword());
}

function isConfigured() {
  return smtpConfigured() || Boolean(process.env.PFA_MAIL_API_KEY);
}

/* Who the email is from, and through what: one answer for the mailer, the
   page's "search your mail for" line and the admin panel's check. */
function sender() {
  if (smtpConfigured()) {
    const address = String(process.env.PFA_SMTP_USER).trim().toLowerCase();
    return { via: serviceFirst() ? 'resend+smtp' : 'smtp', from: `People for Animals <${address}>`, address, domain: address.split('@').pop() };
  }
  const from = String(FROM).trim();
  const bracketed = /<([^>]+)>/.exec(from);
  const address = (bracketed ? bracketed[1] : from).trim().toLowerCase();
  return { via: 'resend', from, address, domain: address.includes('@') ? address.split('@').pop() : '' };
}

/* The mailbox the site reads replies from (lib/inbound-mail.js). When one is
   set up, the copy of a submission sent to PFA's inbox names it as a second
   Reply-To after the person's own address: a Reply from that inbox is then
   addressed to the person, as before, and to this mailbox, where the site
   picks it up and files it on the submission. Nothing is added when no
   mailbox reads it; PFA_CAPTURE_REPLIES=off switches it off anyway. */
function captureAddress() {
  if (/^off$/i.test(String(process.env.PFA_CAPTURE_REPLIES || '').trim())) return '';
  const named = String(process.env.PFA_IMAP_USER || process.env.PFA_SMTP_USER || '').trim().toLowerCase();
  return CAREGIVER.validEmail(named) ? named : '';
}

/* Where a reply to a forwarded submission is addressed.
 *
 * Until 13 Oct 2026 it was the person who wrote in, with info@ added after
 * them: Reply went to the applicant and carried info@ as a passenger. From the
 * first reply the conversation belonged to two mailboxes the site does not
 * read, and info@ stayed in it only while every person on every message kept a
 * recipient they had not added. Owner, that evening: "if I reply to gandhim
 * without reply all.. things will go missing." They do.
 *
 * Now a reply is addressed to the site and to nothing else. The site files it
 * against the submission and sends it on to the applicant as info@
 * (lib/inbound-mail.js), so the applicant's next Reply comes back here too.
 * Every message in the conversation passes through this mailbox because there
 * is no other path; Reply All stops mattering and nobody has to remember
 * anything. It also answers the other half of the ask, which was that an
 * answer reach the applicant from info@ rather than from a personal mailbox.
 *
 * A per-application address is used when the domain has a catch-all, set as
 * PFA_REPLY_ADDRESS_PATTERN, for example
 * "app-{reference}@peopleforanimalsindia.org". It is not required: a reply is
 * matched to its submission by its In-Reply-To and References headers, with
 * the reference in the subject as a fallback, and both survive a plain Reply
 * (lib/inbound-mail.js matchThread). The pattern only adds a third way for a
 * client that strips headers and edits subjects.
 *
 * Returns '' when no mailbox is read at all, and the caller then keeps the old
 * behaviour: with nothing collecting replies, addressing them here would send
 * them nowhere. */
function gatewayAddress(reference) {
  const mailbox = captureAddress();
  if (!mailbox) return '';
  const pattern = String(process.env.PFA_REPLY_ADDRESS_PATTERN || '').trim().toLowerCase();
  const ref = String(reference == null ? '' : reference).trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
  if (pattern.includes('{reference}') && ref) {
    const made = pattern.replace('{reference}', ref);
    if (CAREGIVER.validEmail(made) && !/[\r\n,;<>]/.test(made)) return made;
  }
  return mailbox;
}

/* Where to send from, in order: { host, port }. GoDaddy's server on its two
   ports, 465 (TLS from the start) and then 587 (STARTTLS). Owner's own Mac,
   19 Dec 2026 (npm run check:mailbox): smtpout.secureserver.net took the
   password, and smtp.titan.email refused it ("535 authentication failed"):
   this mailbox does not live on Titan's own servers, so asking them only
   turned "GoDaddy did not answer in time" into a false "wrong password" in
   the panel. A second port is tried only when the first did not answer. */
function smtpRoutes() {
  const port = PROVIDER.onGoogle() ? 0 : Number(process.env.PFA_SMTP_PORT) || 0;
  const host = PROVIDER.smtpHost();
  return (port ? [port] : [465, 587]).map((p) => ({ host, port: p }));
}
function smtpHosts() {
  return [...new Set(smtpRoutes().map((r) => r.host))];
}

const REACH = require('./mail-reach');
const GATE = require('./mail-gate');
let makeTransport = (options) => require('nodemailer').createTransport(options);
let ledgerDb = () => require('./firebase').getDb();
async function ledgerKeep(entry) {
  let db = null;
  try { db = ledgerDb(); } catch (_) { return false; }   // no database here (a test, a script): the email still went
  return require('./mail-conversations').recordSent(db, entry);
}

/* Sending goes through the mail gate where there is one (lib/mail-gate.js):
   GoDaddy drops connections from the addresses Google's Mumbai servers call
   from, so the finished email is handed to the copy of the API in another
   region, which sends it. What the gate answers is what GoDaddy's server
   said, with the same marks a direct send would carry. Only when the gate
   itself is not reached does the site connect directly. */
async function sendSmtp(body) {
  if (GATE.remote()) {
    const out = await GATE.call('/api/mail-gate', { send: body });
    if (out && out.timedOut) {
      /* handed over and no answer: it may have gone, so it is not sent again from here */
      throw marked(Object.assign(new Error('Mailbox server stopped answering after the email was handed over (outcome not known): the mail gate did not answer in time'), { code: 'ETIMEDOUT' }), 'unknown');
    }
    if (out && out.json.ok) return out.json.sent;
    if (out && out.json.error) {
      const said = out.json.error;
      const error = new Error(String(said.message || 'Mailbox server refused'));
      error.code = said.code || 'SMTP_FAILED';
      error.responseCode = said.responseCode || undefined;
      error.command = said.command || undefined;
      throw marked(error, said.kind || 'unknown');
    }
  }
  return sendSmtpDirect(body);
}

async function sendSmtpDirect(body) {
  /* The Message-ID and date are fixed here, not left to nodemailer, so the
     copy saved into the mailbox's Sent folder (lib/sent-copy.js) is the same
     message gandhim and the sender received. */
  const message = messageOf(body);
  if (body.headers && Object.keys(body.headers).length) message.headers = Object.assign({}, body.headers);
  return smtpWith(message);
}

/* the email as nodemailer composes it: what SMTP sends, and what goes into the Sent folder */
function messageOf(body) {
  const domain = (String(process.env.PFA_SMTP_USER || '').split('@')[1] || 'peopleforanimalsindia.org').trim().toLowerCase();
  return {
    date: new Date(),
    from: body.from,
    to: body.to.join(', '),
    cc: body.cc && body.cc.length ? body.cc.join(', ') : undefined,
    bcc: body.bcc && body.bcc.length ? body.bcc.join(', ') : undefined,
    subject: body.subject,
    html: body.html,
    text: body.text,
    replyTo: body.reply_to || undefined,
    messageId: body.message_id || `<${crypto.randomUUID()}@${domain}>`,
    inReplyTo: body.in_reply_to || undefined,
    references: body.references || undefined,
    attachments: (body.attachments || []).map((a) => Object.assign({ filename: a.filename, content: Buffer.from(a.content, 'base64'), contentType: a.content_type }, a.content_id ? { cid: a.content_id, contentDisposition: 'inline' } : {}))
  };
}

async function smtpWith(message) {
  let last = null;
  let phase = '';
  /* Each address of the sending server is tried by itself, the one that
     last worked first, a few seconds each (lib/mail-reach.js): one address
     that drops the connection no longer fails the email. 30 seconds for
     all of it. */
  const started = Date.now();
  const routes = [];
  const found = {};
  for (const { host, port } of smtpRoutes()) {
    if (!found[host]) found[host] = await REACH.addresses(host);
    for (const address of found[host]) routes.push({ host, port, address });
  }
  for (const { host, port, address } of routes) {
    const numbered = address !== host;
    if (last && Date.now() - started > 30000) break;
    const wait = numbered ? REACH.ATTEMPT_MS : 20000;
    const transport = makeTransport(Object.assign({
      host: address, port, secure: port === 465, requireTLS: port !== 465,
      auth: { user: String(process.env.PFA_SMTP_USER).trim(), pass: PROVIDER.smtpPassword() },
      connectionTimeout: wait, greetingTimeout: wait, socketTimeout: 30000
    }, numbered ? { tls: { servername: host } } : {}));
    try {
      const info = await transport.sendMail(message);
      /* Sent: keep the copy for the Sent folder. Waits only for the database
         write; the mailbox is reached in the background and never holds up
         or fails this email. */
      REACH.remember(host, address);
      await SENT.keep(message).catch(() => {});   // never fails the send: a throw here would try the next server and send twice
      return { providerId: (info && info.messageId) || null, messageId: message.messageId || (info && info.messageId) || null };
    } catch (error) {
      last = error;
      phase = smtpPhase(error);
      /* A wrong password or a refused message is the same on every server,
         and a message that may already have gone must not go again: only a
         server that was never reached is worth trying the next (8 Oct 2026). */
      if (phase !== 'connect') break;
      REACH.forget(host, address);
    } finally {
      if (transport && typeof transport.close === 'function') transport.close();
    }
  }
  const kind = smtpKind(last, phase);
  const said = (last && last.message) || 'no answer';
  const error = new Error((kind === 'unknown'
    ? `Mailbox server stopped answering after the email was handed over (outcome not known): ${said}`
    : `Mailbox server refused: ${said}`).slice(0, 300));
  error.code = (last && last.code) || 'SMTP_FAILED';
  error.responseCode = last && last.responseCode;
  error.command = last && last.command;
  throw marked(error, kind);
}

/* The photographs and documents sent with a submission, read from beside its
   record, for the copy that goes to PFA's inbox (owner, 7 Oct 2026). That
   inbox is a government mailbox with no way into the admin panel, so an
   email that only said "1 photograph, in the admin panel" left the person
   reading it without the photograph. They are read at the moment of sending,
   not carried in the payload, because the payload sits on the outbound queue
   in Firestore and a queued email holding three photographs would be a
   document past Firestore's size limit.

   Never throws: an email without its attachments still carries everything
   written, and says the files are in the panel.

   8 Oct 2026: read with the strict reader (lib/file-store.js readStrict), so
   "Storage could not answer just now" is told apart from "there is no file".
   A passing failure is tried once more after a short pause; if it still fails
   the email goes without that file rather than waiting a day for the next
   worker run (a cruelty report's copy to the inbox must not be late), and the
   row says the files are in the panel. A relayed reply (submission_followup)
   names the files it carries by their ids (payload.attachmentIds). */
const ATTACH_MAX_BYTES = 15 * 1024 * 1024;
/* the emails to the forms inbox that come in the simple layout */
const SIMPLE_TEMPLATES = new Set(['submission_forward', 'submission_followup', 'case_progress']);
/* the files plus the copies shown in the body: a mailbox takes 25 MB, and
   an email grows by a third on its way (base64), so 18 MB of files at most */
const INLINE_MAX_BYTES = 18 * 1024 * 1024;
const INLINE_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/heic': 'heic', 'application/pdf': 'pdf' };

let READ_WAITS = [400, 1500, 4000];
async function readFile(data) {
  const FILES = require('./file-store');
  const strict = FILES.readStrict || FILES.read;
  try {
    return await strict(data);   // the bucket, or the document for older records
  } catch (error) {
    if (error && error.code === 'FILE_MISSING') return null;
    /* never miss an attachment (owner, 22 Dec 2026): Storage that did not
       answer is asked three more times, over about six seconds, before the
       email goes without the file and says it is in the admin panel */
    for (const wait of READ_WAITS) {
      await new Promise((resolve) => setTimeout(resolve, wait));
      try { return await strict(data); } catch (again) {
        if (again && again.code === 'FILE_MISSING') return null;
        if (wait === READ_WAITS[READ_WAITS.length - 1]) {
          console.warn('an attachment could not be read; sending the email without it', { message: String(again && again.message).slice(0, 160) });
          return null;
        }
      }
    }
    return null;
  }
}

async function firestoreAttachments(reference, count, ids) {
  const { getDb } = require('./firebase');
  const db = getDb();
  const out = [];
  const names = Array.isArray(ids) && ids.length
    ? ids.slice(0, 10).map(String)
    : Array.from({ length: Math.min(Number(count) || 0, 6) }, (_, i) => String(i + 1));
  for (let i = 0; i < names.length; i += 1) {
    const snap = await db.collection('submissions').doc(reference).collection('attachments').doc(names[i]).get();
    if (!snap.exists) continue;
    const data = snap.data() || {};
    const bytes = await readFile(data);
    if (!bytes || !bytes.length) continue;
    out.push({ n: i + 1, label: data.label || data.filename || '', contentType: String(data.contentType || 'image/jpeg'), bytes });
  }
  return out;
}

let loadAttachments = firestoreAttachments;

async function attachmentsFor(template, payload) {
  const p = payload || {};
  /* a birthday carries its card, drawn as it is sent, shown in the letter */
  if (template === 'birthday_greeting') {
    try {
      const made = await require('./birthday-card').card(p.name);
      return [{ filename: made.fileName, content: made.jpeg.toString('base64'), content_type: 'image/jpeg', content_id: 'pfa-birthday-card' }];
    } catch (error) {
      console.warn('birthday card not drawn; sending the greeting without it', { message: error && error.message });
      return [];
    }
  }
  /* the monthly payments report carries its month's CSV, as it was made */
  if (template === 'finance_monthly') {
    try {
      const FIN = require('./finance-report');
      const csv = /^\d{4}-\d{2}$/.test(String(p.reportMonth || '')) ? await FIN.readCsv(require('./firebase').getDb(), p.reportMonth) : null;
      return csv ? [{ filename: FIN.fileName(p.reportMonth), content: csv.toString('base64'), content_type: 'text/csv' }] : [];
    } catch (error) {
      console.warn('payments report CSV not read; sending the email without it', { month: p.reportMonth, message: error && error.message });
      return [];
    }
  }
  /* a period's report carries its CSV, as it was made when sent */
  if (template === 'finance_period') {
    try {
      const got = await require('./finance-report').readSentCsv(require('./firebase').getDb(), p.sendId);
      return got ? [{ filename: p.csvName || got.name, content: got.bytes.toString('base64'), content_type: 'text/csv' }] : [];
    } catch (error) {
      console.warn('payments report CSV not read; sending the email without it', { sendId: p.sendId, message: error && error.message });
      return [];
    }
  }
  /* a section's report carries its CSV, as it was made when sent */
  if (template === 'section_report') {
    try {
      const got = await require('./section-report').readSentCsv(require('./firebase').getDb(), p.sendId, p.kind);
      return got ? [{ filename: p.csvName || got.name, content: got.bytes.toString('base64'), content_type: 'text/csv' }] : [];
    } catch (error) {
      console.warn('section report CSV not read; sending the email without it', { sendId: p.sendId, message: error && error.message });
      return [];
    }
  }
  /* a photograph sent after the form, for a membership or colony caregiver
     card: the office's copy carries it, shown and attached (owner, 6 Dec
     2026: "do the photos get sent as attachment with the form to gandhim.
     check for all forms") */
  if ((template === 'member_photo_staff' || template === 'caregiver_photo_staff') && p.reference && p.photoId) {
    try {
      const store = require('./firebase');
      const snap = await require('./routes/admin/case').memberRecord(store.getDb(), String(p.reference)).collection('attachments').doc(String(p.photoId)).get();
      const d = snap.exists ? snap.data() || {} : null;
      const bytes = d ? await require('./file-store').read(d) : null;
      if (!bytes || !bytes.length) return [];
      const type = /^image\/(jpeg|png|webp)$/.test(String(d.contentType)) ? String(d.contentType) : 'image/jpeg';
      const name = `${p.reference}-photo.${type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg'}`;
      const content = Buffer.from(bytes).toString('base64');
      return [
        { filename: name, content, content_type: type },
        { filename: `shown-${name}`, content, content_type: type, content_id: 'pfa-photo-1', label: name }
      ];
    } catch (error) {
      console.warn('card photograph not read; sending the notice without it', { reference: p.reference, message: error && error.message });
      return [];
    }
  }
  /* a letter carries its PDF, as it was issued (lib/letters.js) */
  if (template === 'pfa_letter') {
    try {
      const L = require('./letters');
      const number = String(p.number || '');
      if (!L.isNumber(number)) return [];
      const snap = await require('./firebase').getDb().collection('letters').doc(L.docIdOf(number)).get();
      const l = snap.exists ? snap.data() || {} : {};
      if (l.withdrawn) return [];
      let bytes = l.pdf ? await require('./file-store').read(l.pdf) : null;
      /* kept too large for its record when the bucket was away: made again from the record */
      if (!bytes && snap.exists) bytes = (await L.pdfOf(L.letterOfRecord(l), { number })).bytes;
      return bytes ? [{ filename: L.fileName(number), content: Buffer.from(bytes).toString('base64'), content_type: 'application/pdf' }] : [];
    } catch (error) {
      console.warn('letter PDF not read; sending the email without it', { number: p.number, message: error && error.message });
      return [];
    }
  }
  /* the internship certificate carries its PDF, as the panel drew it */
  if (template === 'internship_certificate') {
    try {
      const number = String(p.number || '');
      if (!require('./certificate-kinds').NUMBER.test(number)) return [];
      const snap = await require('./firebase').getDb().collection('certificates').doc(number).get();
      const c = snap.exists ? snap.data() || {} : {};
      const bytes = c.pdf ? await require('./file-store').read(c.pdf) : null;
      return bytes ? [{ filename: p.pdfName || `PFA-${p.kind || 'internship'}-certificate-${number}.pdf`, content: Buffer.from(bytes).toString('base64'), content_type: 'application/pdf' }] : [];
    } catch (error) {
      console.warn('certificate PDF not read; sending the email without it', { number: p.number, message: error && error.message });
      return [];
    }
  }
  /* the monthly internship applications email carries every line as a CSV */
  if (template === 'intern_applications_monthly') {
    try {
      if (!(Number(p.count) > 0) || !/^\d{4}-\d{2}$/.test(String(p.reportMonth || ''))) return [];
      const AR = require('./intern-applications-report');
      const rows = (await AR.build(require('./firebase').getDb(), p.reportMonth)).rows;
      return [{ filename: p.csvName || AR.fileName(p.reportMonth), content: AR.csvOf(rows).toString('base64'), content_type: 'text/csv' }];
    } catch (error) {
      console.warn('internship applications CSV not made; sending the email without it', { month: p.reportMonth, message: error && error.message });
      return [];
    }
  }
  /* the weekly quiz email carries every attempt of its week as a CSV */
  if (template === 'quiz_weekly') {
    try {
      if (!(Number(p.count) > 0)) return [];
      const QR = require('./quiz-report');
      let rows = Array.isArray(p.rows) ? p.rows : [];
      if (Number(p.more) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(String(p.week || ''))) rows = (await QR.build(require('./firebase').getDb(), p.week)).rows;
      return [{ filename: p.csvName || QR.fileName(p.week), content: QR.csvOf(rows).toString('base64'), content_type: 'text/csv' }];
    } catch (error) {
      console.warn('quiz CSV not made; sending the email without it', { week: p.week, message: error && error.message });
      return [];
    }
  }
  /* the monthly cruelty report carries its month's PDF, as it was made */
  if (template === 'cruelty_monthly') {
    try {
      const CR = require('./cruelty-report');
      const month = /^\d{4}-\d{2}$/.test(String(p.reportMonth || '')) ? p.reportMonth : '';
      const db = month ? require('./firebase').getDb() : null;
      /* kept when it was made; made again if it could not be kept (a month
         too large for its record with no Storage bucket) */
      const pdf = month ? (await CR.readPdf(db, month)) || (await CR.build(db, month)).pdf : null;
      return pdf ? [{ filename: CR.fileName(p.reportMonth), content: pdf.toString('base64'), content_type: 'application/pdf' }] : [];
    } catch (error) {
      console.warn('cruelty report PDF not read; sending the email without it', { month: p.reportMonth, message: error && error.message });
      return [];
    }
  }
  const relay = template === 'submission_followup' && Array.isArray(p.attachmentIds) && p.attachmentIds.length > 0;
  if (!(template === 'submission_forward' || relay) || !p.reference || !(Number(p.attachments) > 0)) return [];
  try {
    const files = await loadAttachments(p.reference, p.attachments, relay ? p.attachmentIds : null);
    const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const out = [];
    let total = 0;
    for (const f of files) {
      if (total + f.bytes.length > ATTACH_MAX_BYTES) break;
      total += f.bytes.length;
      const ext = EXT[f.contentType.toLowerCase()] || 'jpg';
      const name = `${p.reference}-${slug(f.label) || 'photo'}-${f.n}.${ext}`;
      out.push({ filename: name, content: f.bytes.toString('base64'), content_type: f.contentType });
    }
    /* and each picture once more, shown in the body of the email, while the
       whole stays under what a mailbox takes (6 Dec 2026). The attached file
       is the one to save; the shown one is to see without opening anything.
       Not in the simple email to the forms inbox (22 Dec 2026): there the
       attachments are the photographs, once. */
    if (p.simple) return out;
    const shown = [];
    for (const a of out.slice()) {
      if (!INLINE_TYPES.has(String(a.content_type).toLowerCase())) continue;
      const size = Buffer.byteLength(a.content, 'base64');
      if (total + size > INLINE_MAX_BYTES) break;
      total += size;
      const cid = `pfa-photo-${shown.length + 1}`;
      shown.push({ filename: `shown-${a.filename}`, content: a.content, content_type: a.content_type, content_id: cid, label: a.filename });
    }
    return out.concat(shown);
  } catch (error) {
    console.warn('submission attachments not read; sending the email without them', { reference: p.reference, message: error && error.message });
    return [];
  }
}

/* Delivery. Any provider with a JSON API works; the shape below is Resend's,
   which several others accept unchanged. */
/* What the copies of a record carry: its kind, or a reference that starts
   with it (PFA-DON-..., PFA-CG-2026-...). The shop's packing note is always
   a record of money. */
const MONEY_TEMPLATES = new Set(['submission_forward', 'submission_followup', 'case_progress', 'shop_order_staff', 'shipping_paid_staff', 'tax_id_staff', 'unit_weekly_money']);
/* notes to PFA that are about money and nothing else */
const MONEY_NOTES = new Set(['shop_order_staff', 'shipping_paid_staff', 'tax_id_staff', 'unit_weekly_money']);
/* What the payer is sent about their own payment. Their Reply goes wherever
   Reply-To says, so it is never pointed at the forms inbox. */
const MONEY_RECEIPTS = new Set(['payment_received', 'membership_welcome', 'caregiver_application_received', 'shop_order_confirmed', 'shipping_paid', 'tax_id_received']);
function kindOf(payload) {
  const p = payload || {};
  return String(p.kind || (/^(PFA-[A-Z]+)-/i.exec(String(p.reference || '')) || [])[1] || '').toUpperCase();
}
function aboutMoney(template, payload) {
  if (MONEY_NOTES.has(template) || MONEY_RECEIPTS.has(template)) return true;
  /* A caregiver application is a form (owner, 23 Oct 2026: "application
     should go to gandhim"): only the copy that carries its payment is money.
     What the person writes back is about their application. */
  if (require('./submission-forward').split({ kind: kindOf(payload) })) {
    return template === 'submission_forward' && require('./submission-forward').carriesMoney(payload);
  }
  return require('./submission-forward').isPaid({ kind: kindOf(payload) });
}
/* An allow-list, not a deny-list: a copy, relay or packing note about money
   may go to the payments inboxes and nowhere else, so an address any other
   setting names (the forms inbox, an alias of it, a second person) is
   refused as well as gandhim's. */
/* a website alert deliver() refuses for good: to anyone but the site's
   builder, or a stuck-replies alert hours old (a newer one says it better).
   Dropped on purpose, so the panel does not list it as an email that has
   not gone, and Send again leaves it alone (21 Dec 2026). */
function alertSuperseded(to, template, payload, nowMs) {
  if (template !== 'replies_stuck' && template !== 'replies_working') return false;
  const RW = require('./reply-watch');
  if (!RW.alertTo().includes(String(to || '').trim().toLowerCase())) return true;
  return template === 'replies_stuck' && RW.alertIsOld(payload, nowMs || Date.now());
}

function moneyToWrongInbox(to, template, payload) {
  if (!MONEY_TEMPLATES.has(template)) return false;
  if (!MONEY_NOTES.has(template) && !aboutMoney(template, payload)) return false;
  const address = String(to || '').trim().toLowerCase();
  return !require('./submission-forward').paymentInboxes().includes(address);
}

async function deliver({ to, template, payload }) {
  if (!isConfigured()) {
    const error = new Error('No mail is configured: neither PFA_SMTP_USER and PFA_SMTP_PASS nor PFA_MAIL_API_KEY.');
    error.code = 'MAIL_NOT_CONFIGURED';
    throw marked(error, 'config');
  }
  if (!CAREGIVER.validEmail(to)) {
    const error = new Error('The recipient address is not valid.');
    error.code = 'INVALID_RECIPIENT';
    throw marked(error, 'recipient');
  }
  /* A record of money never reaches the forms inbox (owner, 21 Oct 2026:
     "any record of money collected on the website to only go to
     pfadcmho@gmail.com ; ozairhusain@gmail.com not gandhim"), whatever queued
     it: a copy queued before the rule and still waiting to be retried, a
     Resend pressed in the panel, a packing note. Every email passes here, so
     this is the last door. Refused as a recipient error: parked at once with
     this reason, never retried. */
  /* a technical alert (replies not being picked up) goes only to the site's
     builder (owner, 18 Dec 2026: "dont send this to gandhim and all. only to
     karthik.dhanya11@gmail.com"), and not at all once it is hours old */
  if (template === 'replies_stuck' || template === 'replies_working') {
    const RW = require('./reply-watch');
    if (!RW.alertTo().includes(String(to || '').trim().toLowerCase())) {
      const error = new Error('A website alert goes only to the site\'s builder.');
      error.code = 'ALERT_NOT_FOR_THIS_INBOX';
      throw marked(error, 'recipient');
    }
    if (template === 'replies_stuck' && RW.alertIsOld(payload, Date.now())) {
      const error = new Error('An old website alert is not sent: a newer one says it better.');
      error.code = 'ALERT_TOO_OLD';
      throw marked(error, 'recipient');
    }
  }
  /* a payments report sent by hand goes only where money already goes:
     the payments inboxes, or the forms inbox with them in copy */
  if (template === 'finance_period' && !require('./finance-report').periodRecipients().some((x) => x.address === String(to || '').trim().toLowerCase())) {
    const error = new Error('A payments report goes only to the payments inboxes or the forms inbox.');
    error.code = 'MONEY_NOT_FOR_THIS_INBOX';
    throw marked(error, 'recipient');
  }
  /* a section's report goes only to the addresses offered for it; the
     shop's, being money, only where money goes */
  if (template === 'section_report' && !require('./section-report').allowed(String((payload || {}).kind || ''), to)) {
    const error = new Error('A section report goes only to the addresses the panel offers for it.');
    error.code = (payload || {}).kind === 'shop' ? 'MONEY_NOT_FOR_THIS_INBOX' : 'NOT_A_REPORT_INBOX';
    throw marked(error, 'recipient');
  }
  if (moneyToWrongInbox(to, template, payload)) {
    const error = new Error('A record of money is not sent to this inbox. It goes to the payments inboxes (PFA_PAYMENTS_INBOX).');
    error.code = 'MONEY_NOT_FOR_THIS_INBOX';
    throw marked(error, 'recipient');
  }

  /* A caregiver application's copy that is not the payment's carries no
     word about money, whatever was queued (the payload of an older copy, a
     Resend from the panel): stripped here, at the last door, too. */
  const FWD = require('./submission-forward');
  if (template === 'submission_forward' && FWD.split({ kind: kindOf(payload) }) && !FWD.carriesMoney(payload)) payload = FWD.withoutMoney(payload);

  /* The forms inbox (gandhim) gets the case's emails in the simple layout,
     with the files as plain attachments and no second copy shown in the body
     (owner, 22 Dec 2026: "this format applies to only the emails that go to
     gandhim"). From 23 Dec 2026 every email to it, whatever it is ("all
     the emails that go to gandhim need to follow the new theme"); every
     other inbox keeps the letter. */
  const toForms = FWD.formInboxes().map((a) => String(a || '').trim().toLowerCase()).includes(String(to || '').trim().toLowerCase());
  if (toForms) payload = Object.assign({}, payload, { simple: true });
  const attachments = await attachmentsFor(template, payload);
  const capturedAt = captureAddress();
  const gatewayAt = gatewayAddress(payload && payload.reference);
  const filed = attachments.filter((a) => !/^pfa-photo-/.test(String(a.content_id || '')));
  const inline = attachments.filter((a) => /^pfa-photo-/.test(String(a.content_id || ''))).map((a) => ({ cid: a.content_id, label: a.label }));
  const shown = Object.assign({}, payload,
    filed.length ? { attachedToEmail: filed.length } : {},
    inline.length ? { inlinePhotos: inline } : {},
    capturedAt ? { capturedAt } : {},
    gatewayAt ? { gatewayAt, replyFrom: sender().address || capturedAt } : {});
  const { subject, html, text, replyTo, capture, gateway, messageId, inReplyTo, references } = render(template, shown);
  const body = { from: sender().from, to: [to], subject, html, text };
  if (attachments.length) body.attachments = attachments.map((a) => { const c = Object.assign({}, a); delete c.label; return c; });
  /* in the simple email nothing is shown in the body, so a picture made to
     be shown there goes as a plain attachment, never hidden (owner, 22 Dec
     2026: "never miss an attachment") */
  if (toForms && body.attachments) body.attachments.forEach((a) => { if (a.content_id && !String(html).includes(`cid:${a.content_id}`)) delete a.content_id; });
  /* Copies: the monthly payments report alone is copied, and only to the
     payments inboxes (whatever its payload says), so no queued row can copy
     an email to anyone else. */
  if (template === 'finance_monthly') {
    const cc = require('./submission-forward').paymentInboxes().filter((a) => a && a !== String(to).trim().toLowerCase());
    if (cc.length) body.cc = cc;
  }
  /* a period's report to the forms inbox: the payments inboxes in copy, as the monthly one */
  if (template === 'finance_period') {
    const mine = require('./finance-report').periodRecipients().find((x) => x.address === String(to).trim().toLowerCase());
    if (mine && mine.cc.length) body.cc = mine.cc;
  }
  /* the shop's report to the forms inbox: the payments inboxes in copy */
  if (template === 'section_report') {
    const mine = require('./section-report').recipients(String((payload || {}).kind || '')).find((x) => x.address === String(to).trim().toLowerCase());
    if (mine && mine.cc.length) body.cc = mine.cc;
  }
  /* the Monday digest is copied to its fixed list (PFA_DIGEST_CC), never
     to an address a queued payload names */
  if (template === 'weekly_digest') {
    const cc = require('./weekly-digest').ccList().filter((a) => a && a !== String(to).trim().toLowerCase());
    if (cc.length) body.cc = cc;
  }
  /* A certificate of appreciation from the Letter studio ("Your PFA
     certificate of appreciation - PFA-LET-...") goes to the forms inbox as
     well, as a blind copy: the donor sees only their own address (owner,
     1 Dec 2026: "let all Your PFA certificate of appreciation -
     PFA-LET-QKD66R43 be bcc to gandhim email id going fwd"). Sent by hand,
     in a batch or by itself, it all passes here. The address is the
     server's own (PFA_SUBMISSIONS_INBOX), never one a queued payload names. */
  if (template === 'pfa_letter' && String((payload || {}).kind || '') === 'appreciation') {
    const bcc = require('./submission-forward').formInboxes().filter((a) => a && CAREGIVER.validEmail(a) && a !== String(to).trim().toLowerCase());
    if (bcc.length) body.bcc = bcc;
  }
  const key = idempotencyKey(template, to, payload);
  /* A template may name its own Reply-To (a forwarded submission answers
     the person who sent it); every other email keeps the site's. A
     template that asks for its replies to be captured gets the mailbox the
     site reads as a second address, after the person's, never instead. */
  const ownReplyTo = String(replyTo || '').trim().toLowerCase();
  const replyList = [];
  /* A template that asks for the gateway is answered to the site alone, never
     to the person as well: a second address is a second path, and the path
     that skips the site is the one that loses the conversation. With no
     mailbox being read, gatewayAddress() is empty and the old behaviour
     stands, because replies have to go somewhere. */
  if (gateway && gatewayAt) {
    replyList.push(gatewayAt);
  } else {
    if (ownReplyTo && CAREGIVER.validEmail(ownReplyTo) && !/[\r\n,;<>]/.test(ownReplyTo)) replyList.push(ownReplyTo);
    /* PFA_MAIL_REPLY_TO is never where a payer's reply about money goes, if
       it names the forms inbox: with no Reply-To the reply comes to the
       site's mailbox, is filed, and is carried on to the payments inboxes */
    else if (REPLY_TO && !(aboutMoney(template, payload) && !require('./submission-forward').forPayments([REPLY_TO]).length)) replyList.push(REPLY_TO);
    if (capture && capturedAt && !replyList.includes(capturedAt)) replyList.push(capturedAt);
  }
  if (replyList.length) body.reply_to = replyList.length === 1 ? replyList[0] : replyList;
  /* The conversation's headers (lib/mail-thread.js): the id this email
     carries, and the one it answers. */
  const headers = {};
  if (messageId) { body.message_id = messageId; headers['Message-ID'] = messageId; }
  if (inReplyTo) { body.in_reply_to = inReplyTo; headers['In-Reply-To'] = inReplyTo; }
  if (references) { body.references = references; headers['References'] = references; }
  const auto = autoSubmitted(template);
  if (auto) headers['Auto-Submitted'] = auto;

  /* the email service first, when it is set up (see serviceFirst) */
  if (serviceFirst() && Date.now() >= servicePausedUntil) {
    const viaService = Object.assign({}, body);
    if (!viaService.message_id) viaService.message_id = messageOf(body).messageId;
    try {
      return await sendService(viaService, Object.assign({}, headers, { 'Message-ID': viaService.message_id }), key, { template, subject, payload });
    } catch (error) {
      /* may have gone: retried through the service later, never sent a second way now */
      if (!smtpConfigured() || error.uncertain) throw error;
      if (error.quota) servicePausedUntil = nextUtcMidnight();
      console.warn('email service did not send; sending through the mailbox instead', template, String(error.message).slice(0, 160));
      body.message_id = viaService.message_id;
    }
  }
  if (smtpConfigured()) {
    /* nodemailer sets the threading headers from its own fields above;
       only the others are passed as headers */
    if (auto) body.headers = { 'Auto-Submitted': auto };
    const out = await sendSmtp(body);
    /* the ledger: every email that left info@, by its Message-ID, so any
       reply to it is known for what it answers (lib/mail-conversations.js) */
    await ledgerKeep({ messageId: out.messageId || body.message_id, template, to: body.to, subject, payload, money: aboutMoney(template, payload) });
    return out;
  }
  return sendService(body, headers, key, { template, subject, payload });
}

function nextUtcMidnight() {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) + 60000;
}

/* The email service (Resend's API shape; PFA_MAIL_ENDPOINT for another). */
async function sendService(original, headers, key, about) {
  const { template, subject, payload } = about;
  const body = Object.assign({}, original);
  const messageId = body.message_id || headers['Message-ID'] || '';
  const sentCopy = messageOf(original);
  /* Resend takes custom headers under `headers`; the shorthand keys above
     are not part of its API and would be refused as unknown fields. */
  delete body.message_id; delete body.in_reply_to; delete body.references;
  if (Object.keys(headers).length) body.headers = headers;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(PROVIDER_ENDPOINT, {
      method: 'POST',
      headers: Object.assign({
        Authorization: `Bearer ${process.env.PFA_MAIL_API_KEY}`,
        'Content-Type': 'application/json'
      }, key ? { 'Idempotency-Key': key } : {}),
      body: JSON.stringify(body),
      signal: controller.signal
    });

    const raw = await response.text();
    if (!response.ok) {
      const error = new Error(`Mail provider returned ${response.status}: ${raw.slice(0, 200)}`);
      /* 401 and 403 are the account (a bad key, a domain not verified):
         the site's setup, not this email, so it waits uncounted until the
         account is put right. 429 is a request to slow down. Any other 4xx
         is this email refused (an address Resend will not take), and will
         never succeed on retry. 5xx is the provider's own trouble. */
      const s = response.status;
      const kind = s === 401 || s === 403 ? 'config' : s === 429 || s >= 500 ? 'transient' : s >= 400 ? 'recipient' : 'transient';
      /* the free plan's allowance for the day is used up */
      if (s === 429 && /quota|daily|monthly/i.test(raw)) error.quota = true;
      throw marked(error, kind);
    }

    let providerId = null;
    try { providerId = JSON.parse(raw).id || null; } catch (_) { providerId = null; }
    if (messageId) await ledgerKeep({ messageId, template, to: body.to, subject, payload, money: aboutMoney(template, payload) });
    /* the same copy in info@'s Sent folder as an SMTP send keeps (lib/sent-copy.js) */
    if (smtpConfigured()) {
      sentCopy.messageId = messageId || sentCopy.messageId;
      if (headers['Auto-Submitted']) sentCopy.headers = { 'Auto-Submitted': headers['Auto-Submitted'] };
      await SENT.keep(sentCopy).catch(() => {});
    }
    return { providerId, messageId: messageId || null };
  } catch (error) {
    /* no answer in time: the service may have taken it */
    if (error && error.name === 'AbortError') throw marked(Object.assign(new Error('The email service did not answer in time (outcome not known); it is retried through the service, which sends it once.'), { code: 'ETIMEDOUT' }), 'unknown');
    if (error && !error.kind) throw marked(error, 'transient');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = {
  TEMPLATES, deliver, firstName, formatDate, idempotencyKey, isConfigured, letter, render, shell, siteOf,
  attachmentsFor, sender, smtpConfigured, serviceConfigured, serviceFirst, captureAddress, gatewayAddress, threadHeaders, autoSubmitted, smtpPhase, smtpKind, moneyToWrongInbox, alertSuperseded,
  _sendDirect: (body) => sendSmtpDirect(body),
  _resetService: () => { servicePausedUntil = 0; },
  _setSmtpTransport: (fn) => { makeTransport = fn || ((options) => require('nodemailer').createTransport(options)); },
  _setLedgerDb: (fn) => { ledgerDb = fn || (() => require('./firebase').getDb()); },
  _setAttachmentLoader: (fn) => { loadAttachments = fn || firestoreAttachments; },
  _setReadWaits: (list) => { READ_WAITS = Array.isArray(list) && list.length ? list : [400, 1500, 4000]; },
  simple, simpleText, SIMPLE_TEMPLATES
};
