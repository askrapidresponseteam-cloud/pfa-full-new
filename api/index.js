'use strict';

// Single Vercel function that serves every /api/* route (see vercel.json rewrites).
// Vercel Hobby allows 12 Serverless Functions per deployment; the 23 handlers
// now live in lib/routes and are required lazily, so only the module for the
// requested route is loaded per invocation. Public URLs are unchanged.

const ROUTES = {
  'admin/applications': './admin/applications.js',
  'admin/attachment': './admin/attachment.js',
  'admin/cards': './admin/cards.js',
  'admin/certificates': './admin/certificates.js',
  'admin/card-signature': './admin/card-signature.js',
  'admin/digital-cards': './admin/digital-cards.js',
  'admin/finance-report': './admin/finance-report.js',
  'admin/cruelty-report': './admin/cruelty-report.js',
  'admin/registers': './admin/registers.js',
  'admin/weekly-digest': './admin/weekly-digest.js',
  'admin/internship': './admin/internship.js',
  'intern/onboard': './intern/portal.js',
  'intern/session': './intern/portal.js',
  'intern/me': './intern/portal.js',
  'intern/work': './intern/portal.js',
  'intern/file': './intern/portal.js',
  'intern/quiz': './intern/portal.js',
  'intern/shelter': './intern/portal.js',
  'intern/timesheet': './intern/portal.js',
  'intern/sheetfile': './intern/portal.js',
  'intern/exam': './intern/portal.js',
  'intern-sheet': './intern-sheet.js',
  'admin/intern-work': './admin/intern-work.js',
  'admin/intern-onsite': './admin/intern-onsite.js',
  'admin/case': './admin/case.js',
  'admin/mail-check': './admin/mail-check.js',
  'admin/units': './admin/units.js',
  'unit/portal': './unit/portal.js',
  'unit/photo': './unit/photo.js',
  'unit/setup': './unit/setup.js',
  'admin/conversations': './admin/conversations.js',
  'admin/membership': './admin/membership.js',
  'admin/metrics': './admin/metrics.js',
  'admin/analytics': './admin/analytics.js',
  'admin/section-report': './admin/section-report.js',
  'analytics': './analytics.js',
  'admin/old-members': './admin/old-members.js',
  'admin/shop-orders': './admin/shop-orders.js',
  'admin/payments-pending': './admin/payments-pending.js',
  'admin/people': './admin/people.js',
  'admin/records': './admin/records.js',
  'admin/search': './admin/search.js',
  'admin/site': './admin/site.js',
  'admin/gifts': './admin/gifts.js',
  'admin/directory': './admin/directory.js',
  'admin/birthdays': './admin/birthdays.js',
  'admin/staff': './admin/staff.js',
  'admin/submission-status': './admin/submission-status.js',
  'admin/test-data': './admin/test-data.js',
  'caregiver/admin-shipment': './caregiver/admin-shipment.js',
  'caregiver/apply': './caregiver/apply.js',
  'caregiver/card': './caregiver/card.js',
  'caregiver/documents': './caregiver/documents.js',
  'caregiver/email-worker': './caregiver/email-worker.js',
  'caregiver/order': './caregiver/order.js',
  'caregiver/replace': './caregiver/replace.js',
  'inbound-mail': './inbound-mail.js',
  'mail-gate': './mail-gate.js',
  /* the partner platform (19 Dec 2026): its panel section, the partner's own portal, and every /api/v1/... address */
  'admin/channel-partners': './admin/channel-partners.js',
  'partner/portal': './partner-portal.js',
  'channel/v1': './channel/v1.js',
  'email-check': './email-check.js',
  'location-lookup': './location-lookup.js',
  'membership/photo': './membership/photo.js',
  'payment/create': './payment/create.js',
  'payment/health': './payment/health.js',
  'payment/receipt': './payment/receipt.js',
  'payment/response': './payment/response.js',
  'payment/tax-id': './payment/tax-id.js',
  'payment/tax-receipt': './payment/tax-receipt.js',
  'pfa-submissions': './pfa-submissions.js',
  'shop/checkout': './shop/checkout.js',
  'shop/pieces': './shop/pieces.js',
  'shop/response': './shop/response.js',
  'visits': './visits.js',
  'wall': './wall.js',
  'field-notes': './field-notes.js',
  'field-note-photo': './field-note-photo.js',
  'search-popular': './search-popular.js',
  'site-visibility': './site-visibility.js',
  'certificate-layout': './certificate-layout.js',
  'digital-card': './digital-card.js',
  'gifts': './gifts.js',
  'photo/remove-background': './photo/remove-background.js',
  'verify-card': './verify-card.js',
  'verify-certificate': './verify-certificate.js',
  'assistant/receipt': './assistant/receipt.js',
  'live-chat': './live-chat.js',
  'admin/live-chat': './admin/live-chat.js',
  'admin/claude': './admin/claude.js',
  'admin/member-map': './admin/member-map.js',
  'med-notes': './med-notes.js',
  'admin/med-notes': './admin/med-notes.js',
  'admin/letters': './admin/letters.js',
  'admin/signatures': './admin/signatures.js',
  'signature': './signature.js',
  'admin/chat-learn': './admin/chat-learn.js',
  'chat-taught': './chat-taught.js',
  'assist': './assist.js',
  'updates': './updates.js',
  'admin/updates': './admin/updates.js',
  'announcement': './announcement.js',
  'admin/announcements': './admin/announcements.js',
  'partners': './partners.js',
  'admin/partners': './admin/partners.js',
  'live': './live.js',
  'admin/live': './admin/live.js',
};

// Static requires so Vercel's file tracer bundles every handler.
const LOADERS = {
  'admin/applications': () => require('../lib/routes/admin/applications.js'),
  'admin/attachment': () => require('../lib/routes/admin/attachment.js'),
  'admin/cards': () => require('../lib/routes/admin/cards.js'),
  'admin/certificates': () => require('../lib/routes/admin/certificates.js'),
  'admin/card-signature': () => require('../lib/routes/admin/card-signature.js'),
  'admin/digital-cards': () => require('../lib/routes/admin/digital-cards.js'),
  'admin/finance-report': () => require('../lib/routes/admin/finance-report.js'),
  'admin/cruelty-report': () => require('../lib/routes/admin/cruelty-report.js'),
  'admin/registers': () => require('../lib/routes/admin/registers.js'),
  'admin/weekly-digest': () => require('../lib/routes/admin/weekly-digest.js'),
  'admin/internship': () => require('../lib/routes/admin/internship.js'),
  'intern/onboard': () => require('../lib/routes/intern/portal.js').onboard,
  'intern/session': () => require('../lib/routes/intern/portal.js').session,
  'intern/me': () => require('../lib/routes/intern/portal.js').me,
  'intern/work': () => require('../lib/routes/intern/portal.js').work,
  'intern/file': () => require('../lib/routes/intern/portal.js').file,
  'intern/quiz': () => require('../lib/routes/intern/portal.js').quiz,
  'intern/shelter': () => require('../lib/routes/intern/portal.js').shelter,
  'intern/timesheet': () => require('../lib/routes/intern/portal.js').timesheet,
  'intern/sheetfile': () => require('../lib/routes/intern/portal.js').sheetfile,
  'intern/exam': () => require('../lib/routes/intern/portal.js').exam,
  'intern-sheet': () => require('../lib/routes/intern-sheet.js'),
  'admin/intern-work': () => require('../lib/routes/admin/intern-work.js'),
  'admin/intern-onsite': () => require('../lib/routes/admin/intern-onsite.js'),
  'admin/case': () => require('../lib/routes/admin/case.js'),
  'admin/mail-check': () => require('../lib/routes/admin/mail-check.js'),
  'admin/units': () => require('../lib/routes/admin/units.js'),
  'unit/portal': () => require('../lib/routes/unit/portal.js'),
  'unit/photo': () => require('../lib/routes/unit/photo.js'),
  'unit/setup': () => require('../lib/routes/unit/setup.js'),
  'admin/conversations': () => require('../lib/routes/admin/conversations.js'),
  'admin/membership': () => require('../lib/routes/admin/membership.js'),
  'admin/metrics': () => require('../lib/routes/admin/metrics.js'),
  'admin/analytics': () => require('../lib/routes/admin/analytics.js'),
  'admin/section-report': () => require('../lib/routes/admin/section-report.js'),
  'analytics': () => require('../lib/routes/analytics.js'),
  'admin/old-members': () => require('../lib/routes/admin/old-members.js'),
  'admin/shop-orders': () => require('../lib/routes/admin/shop-orders.js'),
  'admin/payments-pending': () => require('../lib/routes/admin/payments-pending.js'),
  'admin/people': () => require('../lib/routes/admin/people.js'),
  'admin/records': () => require('../lib/routes/admin/records.js'),
  'admin/search': () => require('../lib/routes/admin/search.js'),
  'admin/site': () => require('../lib/routes/admin/site.js'),
  'admin/gifts': () => require('../lib/routes/admin/gifts.js'),
  'admin/directory': () => require('../lib/routes/admin/directory.js'),
  'admin/birthdays': () => require('../lib/routes/admin/birthdays.js'),
  'admin/staff': () => require('../lib/routes/admin/staff.js'),
  'admin/submission-status': () => require('../lib/routes/admin/submission-status.js'),
  'admin/test-data': () => require('../lib/routes/admin/test-data.js'),
  'caregiver/admin-shipment': () => require('../lib/routes/caregiver/admin-shipment.js'),
  'caregiver/apply': () => require('../lib/routes/caregiver/apply.js'),
  'caregiver/card': () => require('../lib/routes/caregiver/card.js'),
  'caregiver/documents': () => require('../lib/routes/caregiver/documents.js'),
  'caregiver/email-worker': () => require('../lib/routes/caregiver/email-worker.js'),
  'caregiver/order': () => require('../lib/routes/caregiver/order.js'),
  'caregiver/replace': () => require('../lib/routes/caregiver/replace.js'),
  'inbound-mail': () => require('../lib/routes/inbound-mail.js'),
  'mail-gate': () => require('../lib/routes/mail-gate.js'),
  'admin/channel-partners': () => require('../lib/routes/admin/channel-partners.js'),
  'partner/portal': () => require('../lib/routes/partner-portal.js'),
  'channel/v1': () => require('../lib/routes/channel/v1.js'),
  'email-check': () => require('../lib/routes/email-check.js'),
  'location-lookup': () => require('../lib/routes/location-lookup.js'),
  'membership/photo': () => require('../lib/routes/membership/photo.js'),
  'payment/create': () => require('../lib/routes/payment/create.js'),
  'payment/health': () => require('../lib/routes/payment/health.js'),
  'payment/receipt': () => require('../lib/routes/payment/receipt.js'),
  'payment/response': () => require('../lib/routes/payment/response.js'),
  'payment/tax-id': () => require('../lib/routes/payment/tax-id.js'),
  'payment/tax-receipt': () => require('../lib/routes/payment/tax-receipt.js'),
  'pfa-submissions': () => require('../lib/routes/pfa-submissions.js'),
  'shop/checkout': () => require('../lib/routes/shop/checkout.js'),
  'shop/pieces': () => require('../lib/routes/shop/pieces.js'),
  'shop/response': () => require('../lib/routes/shop/response.js'),
  'visits': () => require('../lib/routes/visits.js'),
  'wall': () => require('../lib/routes/wall.js'),
  'field-notes': () => require('../lib/routes/field-notes.js'),
  'field-note-photo': () => require('../lib/routes/field-note-photo.js'),
  'search-popular': () => require('../lib/routes/search-popular.js'),
  'site-visibility': () => require('../lib/routes/site-visibility.js'),
  'certificate-layout': () => require('../lib/routes/certificate-layout.js'),
  'digital-card': () => require('../lib/routes/digital-card.js'),
  'gifts': () => require('../lib/routes/gifts.js'),
  'photo/remove-background': () => require('../lib/routes/photo/remove-background.js'),
  'verify-card': () => require('../lib/routes/verify-card.js'),
  'verify-certificate': () => require('../lib/routes/verify-certificate.js'),
  'assistant/receipt': () => require('../lib/routes/assistant/receipt.js'),
  'live-chat': () => require('../lib/routes/live-chat.js'),
  'admin/live-chat': () => require('../lib/routes/admin/live-chat.js'),
  'admin/claude': () => require('../lib/routes/admin/claude.js'),
  'admin/member-map': () => require('../lib/routes/admin/member-map.js'),
  'med-notes': () => require('../lib/routes/med-notes.js'),
  'admin/med-notes': () => require('../lib/routes/admin/med-notes.js'),
  'admin/letters': () => require('../lib/routes/admin/letters.js'),
  'admin/signatures': () => require('../lib/routes/admin/signatures.js'),
  'signature': () => require('../lib/routes/signature.js'),
  'admin/chat-learn': () => require('../lib/routes/admin/chat-learn.js'),
  'chat-taught': () => require('../lib/routes/chat-taught.js'),
  'assist': () => require('../lib/routes/assist.js'),
  'updates': () => require('../lib/routes/updates.js'),
  'updates/vote': () => require('../lib/routes/update-vote.js'),
  /* a Newsroom piece's short link, /n/<code> (firebase.json sends /n/** here) */
  'n': () => require('../lib/routes/short-link.js'),
  'admin/updates': () => require('../lib/routes/admin/updates.js'),
  'announcement': () => require('../lib/routes/announcement.js'),
  'admin/announcements': () => require('../lib/routes/admin/announcements.js'),
  'partners': () => require('../lib/routes/partners.js'),
  'admin/partners': () => require('../lib/routes/admin/partners.js'),
  'live': () => require('../lib/routes/live.js'),
  'admin/live': () => require('../lib/routes/admin/live.js'),
};

function routeKey(request) {
  // vercel.json rewrites /api/<anything> here with ?__route=<anything>.
  const q = request.query || {};
  const rewritten = q.__route;
  if (Array.isArray(rewritten) && rewritten.length) return rewritten.join('/');
  if (typeof rewritten === 'string' && rewritten) return rewritten.replace(/^\/+|\/+$/g, '');
  const segments = q.path;
  if (Array.isArray(segments) && segments.length) return segments.join('/');
  if (typeof segments === 'string' && segments) return segments;
  try {
    const pathname = new URL(request.url, 'https://pfa.local').pathname;
    /* /api/<route>, or a page-level address firebase.json sends here (/n/<code>) */
    return pathname.replace(/^\/api\/?/, '').replace(/^\/+|\/+$/g, '');
  } catch (_) {
    return '';
  }
}

module.exports = async function handler(request, response) {
  const key = routeKey(request);
  // hasOwnProperty, not LOADERS[key]: a plain object answers for every name on
  // Object.prototype, so /api/constructor and /api/__proto__ used to find a
  // "handler" that was not one and throw, where every other unknown route
  // returns the JSON 404 below.
  /* /api/v1/... is the partner platform's versioned API: its addresses carry
     ids (a partner, a booking), so the whole family goes to one handler,
     which reads the rest of the path itself (lib/routes/channel/v1.js). */
  const load = Object.prototype.hasOwnProperty.call(LOADERS, key) ? LOADERS[key] : (/^v1\/[A-Za-z0-9/_-]{1,120}$/.test(key) ? LOADERS['channel/v1'] : /^n\/[a-z0-9]{6}$/.test(key) ? LOADERS.n : null);
  if (!load) {
    response.statusCode = 404;
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    return response.end(JSON.stringify({ code: 'NOT_FOUND', message: 'Unknown API route.' }));
  }
  // Remove the catch-all segment so handlers see the same query they always did.
  if (request.query && typeof request.query === 'object') { delete request.query.path; delete request.query.__route; }
  // Handlers that parse request.url themselves must not see the routing param.
  if (typeof request.url === 'string' && request.url.includes('__route=')) {
    const u = new URL(request.url, 'https://pfa.local');
    u.searchParams.delete('__route');
    request.url = u.pathname + (u.search || '');
  }
  return load()(request, response);
};

module.exports._private = { routeKey, ROUTES, LOADERS };
