'use strict';

/* Channel partners: the shared words of the platform.

   Owner, 19 Dec 2026: PFA as a channel that connects its visitors with
   services of approved partners, Conbun (online vet consultation) first.
   "Do not build this as a standalone Conbun-specific module. Build a
   centralised partner ecosystem with Conbun as its first implementation."

   Everything here is about ANY partner. What is particular to one partner
   lives in its adapter (lib/channel/adapters) and in its records.

   The collections (all read and written by the server only; firestore.rules
   refuses every browser):

     channelPartners        the partner, its status and its integration model
     partnerServices        what each partner offers, each with its own switch
     partnerLocations       where a partner works
     partnerUsers           who of the partner may open its portal, and as what
     partnerIntegrations    endpoints, health, webhook delivery
     partnerSecrets         signing and API secrets, encrypted
     partnerPlacements      where on the website a service shows
     referrals              one per journey a visitor starts, PFA's own record
     referralEvents         every step of every journey, only ever added to
     partnerBookings        a booking, with the contact details PFA keeps
     partnerWebhookEvents   every event a partner sent, once
     partnerDailyMetrics    views and clicks by day
     partnerCampaigns       campaign names that may be credited
     integrationErrors      what failed between PFA and a partner
     reconciliationRuns     each import of a partner's booking report
     partnerAgreements      the commercial arrangement, off unless approved */

const C = {
  partners: 'channelPartners', services: 'partnerServices', locations: 'partnerLocations',
  users: 'partnerUsers', integrations: 'partnerIntegrations', secrets: 'partnerSecrets',
  placements: 'partnerPlacements', referrals: 'referrals', events: 'referralEvents',
  bookings: 'partnerBookings', webhooks: 'partnerWebhookEvents', daily: 'partnerDailyMetrics',
  visitors: 'partnerDailyVisitors', campaigns: 'partnerCampaigns', errors: 'integrationErrors',
  runs: 'reconciliationRuns', agreements: 'partnerAgreements',
  /* a visitor's "Help with this booking" (20 Dec 2026) */
  help: 'partnerHelp'
};

/* The sixteen stages of a journey, in order. `by` is who can say it
   happened: 'pfa' sees it on its own pages; 'partner' means only the
   partner's verified word (a signed webhook, its API, or its imported
   report) can mark it. A redirect to the partner is never a booking. */
const STAGES = [
  { n: 1, key: 'service_displayed', label: 'Service displayed', by: 'pfa' },
  { n: 2, key: 'service_clicked', label: 'Service clicked', by: 'pfa' },
  { n: 3, key: 'details_viewed', label: 'Service details viewed', by: 'pfa' },
  { n: 4, key: 'availability_checked', label: 'Availability checked', by: 'pfa' },
  { n: 5, key: 'service_selected', label: 'Service selected', by: 'pfa' },
  { n: 6, key: 'booking_initiated', label: 'Booking initiated', by: 'pfa' },
  { n: 7, key: 'customer_details_completed', label: 'Customer details completed', by: 'pfa' },
  { n: 8, key: 'appointment_selected', label: 'Appointment selected', by: 'pfa' },
  { n: 9, key: 'checkout_initiated', label: 'Checkout initiated', by: 'pfa' },
  { n: 10, key: 'payment_initiated', label: 'Payment initiated', by: 'pfa' },
  { n: 11, key: 'payment_successful', label: 'Payment successful', by: 'partner' },
  { n: 12, key: 'booking_confirmed', label: 'Booking confirmed', by: 'partner' },
  { n: 13, key: 'service_fulfilled', label: 'Service fulfilled', by: 'partner' },
  { n: 14, key: 'booking_cancelled', label: 'Booking cancelled', by: 'partner' },
  { n: 15, key: 'refund_initiated', label: 'Refund initiated', by: 'partner' },
  { n: 16, key: 'refund_completed', label: 'Refund completed', by: 'partner' }
];
/* counted apart from the funnel */
const SIDE_EVENTS = [
  { key: 'booking_abandoned', label: 'Booking abandoned', by: 'pfa' },
  { key: 'payment_failed', label: 'Payment failed', by: 'partner' },
  { key: 'integration_failed', label: 'Integration failed', by: 'pfa' },
  { key: 'booking_rescheduled', label: 'Booking rescheduled', by: 'partner' }
];
const STAGE = Object.fromEntries(STAGES.concat(SIDE_EVENTS).map((s) => [s.key, s]));
const FUNNEL_KEYS = STAGES.slice(0, 13).map((s) => s.key);

const PARTNER_STATUS = ['draft', 'active', 'suspended', 'archived'];
/* A: booked inside PFA's pages through the partner's APIs.
   B: sent to the partner with a referral reference; the partner sends
      signed events back.
   C: sent to the partner with a referral reference; the partner's booking
      report is imported from time to time. */
const MODELS = {
  native: { label: 'Model A: native API integration', limits: 'Every stage is tracked. Booking, payment and fulfilment come from the partner\u2019s API and its signed events.' },
  webhook: { label: 'Model B: tracked redirect with signed events', limits: 'PFA sees the journey up to the handover. Booking, payment and fulfilment are known only when the partner\u2019s signed event arrives.' },
  reconcile: { label: 'Model C: tracked redirect with report import', limits: 'PFA sees the journey up to the handover. Booking, payment and fulfilment are known only after the partner\u2019s report is imported; until then they show as not yet verified.' }
};
const BOOKING_STATUS = ['initiated', 'handed_over', 'pending_payment', 'confirmed', 'in_progress', 'fulfilled', 'cancelled', 'refund_initiated', 'refunded', 'failed'];
/* later states win when events arrive out of order */
const BOOKING_RANK = { initiated: 1, handed_over: 2, pending_payment: 3, failed: 3, confirmed: 5, in_progress: 6, fulfilled: 7, cancelled: 8, refund_initiated: 9, refunded: 10 };
const PAYMENT_STATUS = ['none', 'initiated', 'paid', 'failed', 'refund_initiated', 'refunded'];

const PFA_ROLES = {
  super: { label: 'PFA Super Administrator', manage: true, analytics: true, finance: true },
  manager: { label: 'PFA Partner Manager', manage: true, analytics: true, finance: false },
  analytics: { label: 'PFA Analytics Viewer', manage: false, analytics: true, finance: false },
  finance: { label: 'PFA Finance Viewer', manage: false, analytics: true, finance: true }
};
const PARTNER_ROLES = {
  admin: { label: 'Administrator', integration: true, operate: true, analytics: true },
  ops: { label: 'Operations User', integration: false, operate: true, analytics: true },
  viewer: { label: 'Analytics Viewer', integration: false, operate: false, analytics: true }
};
const AGREEMENT_TYPES = {
  none: 'Non-commercial partnership',
  fixed: 'Fixed referral fee',
  per_booking: 'Fee per completed booking',
  percent: 'Percentage of booking value',
  sponsorship: 'Sponsorship arrangement',
  contribution: 'Contribution to animal welfare work'
};
const PLACEMENTS = {
  nav: { label: 'Website menu', where: 'The entry under Our Work, on every page' },
  header: { label: 'Header button', where: 'Talk to a vet, beside Donate, on every page' },
  home: { label: 'Home page', where: 'The section on the home page' },
  units: { label: 'Find help page', where: 'The card on the units page' }
};
/* Site search has no switch of its own: it follows the service, so one that
   is off is never found. The chat does not suggest partner services. */

const ID = /^[a-z][a-z0-9-]{1,30}$/;
const REF = /^PFA-R-[A-HJ-NP-Z2-9]{10}$/;
const BOOKING = /^PFA-B-[A-HJ-NP-Z2-9]{10}$/;

function text(value, max) {
  return String(value == null ? '' : value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max || 200);
}
function dayOf(ms) {
  /* the day in India, where the site's visitors are */
  return new Date(ms + 330 * 60000).toISOString().slice(0, 10);
}

module.exports = { C, STAGES, SIDE_EVENTS, STAGE, FUNNEL_KEYS, PARTNER_STATUS, MODELS, BOOKING_STATUS, BOOKING_RANK, PAYMENT_STATUS, PFA_ROLES, PARTNER_ROLES, AGREEMENT_TYPES, PLACEMENTS, ID, REF, BOOKING, text, dayOf };
