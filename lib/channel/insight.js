'use strict';

/* The numbers: what the panel's dashboard and the partner's portal show.

   Worked out from PFA's own records each time it is asked: the referrals
   of the period, their bookings, and the day's counts of views and clicks.
   At PFA's size (about a hundred visitors a day) that is a few hundred
   small records; when it grows past what one read should carry, the same
   records can be sent to BigQuery, and nothing above this file changes.

   Three rules, kept everywhere:
     - a stage counts only what was actually seen. A stage the partner's
       integration cannot report is `reported: false` and shows as "not
       reported", never as a 0 that looks like nobody booked;
     - bookings, payments and consultations count only on the partner's
       verified word (a redirect is not a booking);
     - a sandbox's records are never in a real number: they are read only
       when the sandbox itself is asked for.

   Money (the value of attributed bookings) is given only to those who may
   see it: a finance viewer or super administrator at PFA, and the partner
   itself for its own bookings. */

const M = require('./model');
const CAT = require('./catalogue');
const ADAPTERS = require('./adapters');
const { C } = M;

const MAX_ROWS = 5000;
const DIMENSIONS = {
  partner: { label: 'Partner', of: (r) => r.partnerId },
  service: { label: 'Service', of: (r) => `${r.partnerId} / ${r.serviceId}` },
  location: { label: 'State', of: (r) => r.region || 'Not known' },
  campaign: { label: 'Campaign', of: (r) => (r.campaign && r.campaign !== 'none' ? r.campaign : 'No campaign') },
  source: { label: 'Source page', of: (r) => r.sourcePage || 'Not known' },
  placement: { label: 'Website placement', of: (r) => r.placement || 'page' },
  device: { label: 'Device', of: (r) => r.device || 'Not known' },
  status: { label: 'Booking status', of: (r, b) => (b ? b.status : 'No booking') },
  visitor: { label: 'New or returning', of: (r) => (r.returning ? 'Returning' : 'New') }
};

const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
function period(input, now) {
  const today = M.dayOf(now || Date.now());
  let to = isDay(input && input.to) ? input.to : today;
  let from = isDay(input && input.from) ? input.from : M.dayOf((now || Date.now()) - 29 * 86400000);
  if (from > to) { const t = from; from = to; to = t; }
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
  const prevTo = new Date(Date.parse(from) - 86400000).toISOString().slice(0, 10);
  const prevFrom = new Date(Date.parse(from) - days * 86400000).toISOString().slice(0, 10);
  return { from, to, days, prevFrom, prevTo };
}

async function load(db, from, to, sandbox) {
  const [rSnap, dSnap] = await Promise.all([
    db.collection(C.referrals).where('day', '>=', from).where('day', '<=', to).limit(MAX_ROWS).get(),
    db.collection(C.daily).where('day', '>=', from).where('day', '<=', to).limit(MAX_ROWS).get()
  ]);
  const referrals = rSnap.docs.map((d) => d.data()).filter((r) => (r.sandbox === true) === (sandbox === true));
  const daily = dSnap.docs.map((d) => d.data()).filter((r) => (r.sandbox === true) === (sandbox === true));
  const ids = referrals.map((r) => r.bookingId).filter(Boolean);
  const bookings = {};
  for (let i = 0; i < ids.length; i += 200) {
    const refs = ids.slice(i, i + 200).map((id) => db.collection(C.bookings).doc(id));
    const snaps = refs.length ? await Promise.all(refs.map((r) => r.get())) : [];
    for (const s of snaps) if (s.exists) bookings[s.id] = s.data();
  }
  return { referrals, daily, bookings, capped: rSnap.docs.length >= MAX_ROWS };
}

function matches(r, b, f) {
  if (f.partnerId && r.partnerId !== f.partnerId) return false;
  if (f.serviceId && r.serviceId !== f.serviceId) return false;
  for (const k of ['location', 'campaign', 'source', 'placement', 'device', 'status', 'visitor']) {
    if (f[k] && DIMENSIONS[k].of(r, b) !== f[k]) return false;
  }
  return true;
}

function headline(set, daily, finance) {
  const has = (r, k) => Boolean(r.stages && r.stages[k]);
  const n = (k) => set.filter((x) => has(x.r, k)).length;
  const sum = (k) => daily.reduce((t, d) => t + (Number(d[k]) || 0), 0);
  const confirmed = n('booking_confirmed');
  const paid = n('payment_successful');
  const fulfilled = n('service_fulfilled');
  const cancelled = n('booking_cancelled');
  const initiated = n('booking_initiated');
  const byVisitor = {};
  for (const x of set) if (has(x.r, 'booking_confirmed') && x.r.visitorId) byVisitor[x.r.visitorId] = (byVisitor[x.r.visitorId] || 0) + 1;
  const out = {
    impressions: sum('impressions'), clicks: sum('clicks'), visitors: sum('visitors'), referrals: set.length, initiated, confirmed, paid, fulfilled, cancelled,
    abandoned: set.filter((x) => (x.r.side || {}).booking_abandoned).length, paymentFailures: set.reduce((t, x) => t + (Number((x.r.side || {}).payment_failed) || 0), 0),
    integrationFailures: set.reduce((t, x) => t + (Number((x.r.side || {}).integration_failed) || 0), 0),
    repeatCustomers: Object.values(byVisitor).filter((c) => c > 1).length,
    conversion: set.length ? confirmed / set.length : null, cancellation: confirmed ? cancelled / confirmed : null, animalsServed: fulfilled
  };
  if (finance) out.value = set.reduce((t, x) => t + (has(x.r, 'payment_successful') || has(x.r, 'booking_confirmed') ? Number(x.r.value) || 0 : 0), 0);
  return out;
}

/* which verified stages can be reported at all, for the partners in view */
async function reportable(db, partners) {
  const keys = new Set();
  for (const p of partners) {
    const integration = await CAT.getIntegration(db, p.partnerId);
    const adapter = ADAPTERS.forPartner(p, integration);
    for (const k of adapter.supports({ partner: p, integration })) keys.add(k);
  }
  return keys;
}

async function summary(db, input, deps) {
  const now = (deps && deps.now) || Date.now();
  const f = input || {};
  const p = period(f, now);
  const sandbox = f.sandbox === true;
  const [cur, prev, allPartners, services] = await Promise.all([load(db, p.from, p.to, sandbox), load(db, p.prevFrom, p.prevTo, sandbox), CAT.listPartners(db), CAT.listServices(db)]);
  const partners = f.partnerId ? allPartners.filter((x) => x.partnerId === f.partnerId) : allPartners;
  const pick = (data) => data.referrals.map((r) => ({ r, b: data.bookings[r.bookingId] || null })).filter((x) => matches(x.r, x.b, f));
  const dailyOf = (data) => data.daily.filter((d) => (!f.partnerId || d.partnerId === f.partnerId) && (!f.serviceId || d.serviceId === f.serviceId));
  const set = pick(cur);
  const before = pick(prev);
  const can = await reportable(db, sandbox ? [] : partners);
  const model = partners.length === 1 ? (partners[0].model || 'reconcile') : '';
  const funnel = [];
  let last = null;
  for (const key of M.FUNNEL_KEYS) {
    const stage = M.STAGE[key];
    let reported = true;
    let why = '';
    if (stage.by === 'partner' && !sandbox && !can.has(key)) { reported = false; why = 'Not reported by the partner\u2019s integration'; }
    if (!sandbox && model && model !== 'native' && ['appointment_selected', 'payment_initiated'].includes(key)) { reported = false; why = 'Happens on the partner\u2019s own pages, which PFA cannot see in this integration model'; }
    if (key === 'service_displayed' || key === 'service_clicked') {
      const count = dailyOf(cur).reduce((t, d) => t + (Number(d[key === 'service_displayed' ? 'impressions' : 'clicks']) || 0), 0);
      funnel.push({ n: stage.n, key, label: stage.label, count, reported: true, verified: false, fromPrevious: null, dropOff: null, avgSeconds: null });
      continue;
    }
    const withStage = set.filter((x) => x.r.stages && x.r.stages[key]);
    const row = { n: stage.n, key, label: stage.label, count: reported ? withStage.length : null, reported, why, verified: stage.by === 'partner', fromPrevious: null, dropOff: null, avgSeconds: null };
    if (reported && last && last.count) {
      row.fromPrevious = withStage.length / last.count;
      row.dropOff = 1 - row.fromPrevious;
      const gaps = withStage.map((x) => Date.parse(x.r.stages[key]) - Date.parse(x.r.stages[last.key] || '')).filter((g) => Number.isFinite(g) && g >= 0);
      row.avgSeconds = gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length / 1000) : null;
    }
    funnel.push(row);
    if (reported) last = row;
  }
  /* 14 to 16 are not steps on the way but what happened afterwards: counted,
     with no "from the stage before" */
  for (const stage of M.STAGES.slice(M.FUNNEL_KEYS.length)) {
    const reported = sandbox || can.has(stage.key);
    funnel.push({ n: stage.n, key: stage.key, label: stage.label, count: reported ? set.filter((x) => x.r.stages && x.r.stages[stage.key]).length : null, reported, why: reported ? '' : 'Not reported by the partner\u2019s integration', verified: true, fromPrevious: null, dropOff: null, avgSeconds: null });
  }
  const by = DIMENSIONS[f.by] ? f.by : 'service';
  const groups = {};
  for (const x of set) {
    const k = DIMENSIONS[by].of(x.r, x.b);
    const g = groups[k] || (groups[k] = { key: k, referrals: 0, initiated: 0, confirmed: 0, fulfilled: 0, cancelled: 0, value: 0 });
    g.referrals += 1;
    if (x.r.stages.booking_initiated) g.initiated += 1;
    if (x.r.stages.booking_confirmed) g.confirmed += 1;
    if (x.r.stages.service_fulfilled) g.fulfilled += 1;
    if (x.r.stages.booking_cancelled) g.cancelled += 1;
    g.value += Number(x.r.value) || 0;
  }
  const breakdown = Object.values(groups).sort((a, b) => b.referrals - a.referrals).slice(0, 100).map((g) => Object.assign({ conversion: g.referrals ? g.confirmed / g.referrals : null }, g, f.finance ? {} : { value: undefined }));
  const days = {};
  for (const d of dailyOf(cur)) { const o = days[d.day] || (days[d.day] = { day: d.day, impressions: 0, clicks: 0, referrals: 0, confirmed: 0 }); o.impressions += Number(d.impressions) || 0; o.clicks += Number(d.clicks) || 0; }
  for (const x of set) { const o = days[x.r.day] || (days[x.r.day] = { day: x.r.day, impressions: 0, clicks: 0, referrals: 0, confirmed: 0 }); o.referrals += 1; if (x.r.stages.booking_confirmed) o.confirmed += 1; }
  const values = (fn) => [...new Set(cur.referrals.filter((r) => !f.partnerId || r.partnerId === f.partnerId).map((r) => fn(r, cur.bookings[r.bookingId] || null)))].sort().slice(0, 60);
  return {
    period: p, sandbox, capped: cur.capped,
    partners: { active: allPartners.filter((x) => x.status === 'active').length, total: allPartners.length },
    services: { active: services.filter((s) => s.active === true && (allPartners.find((x) => x.partnerId === s.partnerId) || {}).status === 'active').length, total: services.length },
    now: headline(set, dailyOf(cur), f.finance === true), before: headline(before, dailyOf(prev), f.finance === true),
    funnel, by, breakdown, dimensions: Object.fromEntries(Object.entries(DIMENSIONS).map(([k, v]) => [k, v.label])),
    options: { location: values(DIMENSIONS.location.of), campaign: values(DIMENSIONS.campaign.of), source: values(DIMENSIONS.source.of), placement: values(DIMENSIONS.placement.of), device: values(DIMENSIONS.device.of), status: values(DIMENSIONS.status.of) },
    days: Object.values(days).sort((a, b) => a.day.localeCompare(b.day)), model, limits: model ? M.MODELS[model].limits : ''
  };
}

function row(r, b, opts) {
  const o = opts || {};
  const stage = M.STAGE[r.stage];
  return {
    referralId: r.referralId, partnerId: r.partnerId, serviceId: r.serviceId, at: r.at, source: r.sourcePage || '', placement: r.placement || '', campaign: r.campaign && r.campaign !== 'none' ? r.campaign : '',
    device: r.device || '', region: r.region || '', stage: r.stage || '', stageLabel: stage ? stage.label : 'Started', stageN: r.stageN || 0,
    bookingId: r.bookingId || '', externalRef: r.externalRef || (b ? b.externalRef || '' : ''), bookingStatus: b ? b.status : '', paymentStatus: b ? (b.payment || {}).status || 'none' : '',
    appointment: b ? (b.fulfilment || {}).status || '' : '', verified: Boolean(b && b.verified), lastAt: r.lastAt || r.at, lastSyncAt: b ? b.lastSyncAt || '' : '',
    value: o.finance && (r.stages.payment_successful || r.stages.booking_confirmed) ? Number(r.value) || 0 : undefined,
    exceptions: (Number((r.side || {}).integration_failed) || 0) + (Number((r.side || {}).payment_failed) || 0), sandbox: r.sandbox === true
  };
}

/* The referral explorer: the period's referrals, newest first, or one
   looked for by PFA's reference, the partner's booking number or PFA's
   booking number. */
async function explore(db, input, deps) {
  const now = (deps && deps.now) || Date.now();
  const f = input || {};
  const q = String(f.q || '').trim();
  let rows;
  if (q) {
    const found = [];
    if (M.REF.test(q.toUpperCase())) { const s = await db.collection(C.referrals).doc(q.toUpperCase()).get(); if (s.exists) found.push(s.data()); }
    for (const field of ['externalRef', 'bookingId']) {
      const s = await db.collection(C.referrals).where(field, '==', field === 'bookingId' ? q.toUpperCase() : q).limit(20).get();
      for (const d of s.docs) if (!found.some((x) => x.referralId === d.data().referralId)) found.push(d.data());
    }
    const bookings = {};
    for (const r of found) if (r.bookingId) { const s = await db.collection(C.bookings).doc(r.bookingId).get(); if (s.exists) bookings[r.bookingId] = s.data(); }
    rows = found.map((r) => ({ r, b: bookings[r.bookingId] || null })).filter((x) => (x.r.sandbox === true) === (f.sandbox === true) && matches(x.r, x.b, { partnerId: f.partnerId }));
  } else {
    const p = period(f, now);
    const data = await load(db, p.from, p.to, f.sandbox === true);
    rows = data.referrals.map((r) => ({ r, b: data.bookings[r.bookingId] || null })).filter((x) => matches(x.r, x.b, f));
  }
  rows.sort((a, b) => String(b.r.at).localeCompare(String(a.r.at)));
  const limit = Math.min(500, Math.max(1, Number(f.limit) || 100));
  return { total: rows.length, rows: rows.slice(0, limit).map((x) => row(x.r, x.b, { finance: f.finance === true })) };
}

function csvCell(v) {
  let s = String(v == null ? '' : v);
  /* a cell that a spreadsheet would run as a formula is made plain text */
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
async function exportCsv(db, input, deps) {
  const out = await explore(db, Object.assign({}, input, { limit: 500, q: '' }), deps);
  const cols = [['referralId', 'PFA referral'], ['partnerId', 'Partner'], ['serviceId', 'Service'], ['at', 'Referred at'], ['source', 'Source page'], ['placement', 'Placement'], ['campaign', 'Campaign'], ['device', 'Device'], ['region', 'State'],
    ['stageLabel', 'Current stage'], ['externalRef', 'Partner booking'], ['bookingStatus', 'Booking status'], ['paymentStatus', 'Payment status'], ['verified', 'Verified by partner'], ['lastAt', 'Last updated']]
    .concat(input && input.finance ? [['value', 'Booking value (INR)']] : []);
  return [cols.map((c) => csvCell(c[1])).join(',')].concat(out.rows.map((r) => cols.map((c) => csvCell(c[0] === 'verified' ? (r.verified ? 'Yes' : 'No') : r[c[0]])).join(','))).join('\r\n') + '\r\n';
}

module.exports = { DIMENSIONS, period, summary, explore, exportCsv, row, csvCell };
