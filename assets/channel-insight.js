/* Channel partners: how the numbers are drawn (owner, 19 Dec 2026).

   One set of drawings for the two places that show them: the panel's
   Channel Partners section (assets/admin-channels.js) and the partner's own
   portal (partner-portal/). Both get the same shapes from
   lib/channel/insight.js, so a number reads the same to PFA and to the
   partner.

   Three rules hold everywhere here:
   - a stage the partner's integration cannot report says "Not reported",
     never 0, with the reason beside it;
   - what the partner has confirmed is marked Verified, and what only PFA's
     own page saw is not;
   - a trial (sandbox) view says so on every screen it is on.

   Colours and type come from the page it is on (--ink, --line, --muted,
   --paper), so it wears the panel's look in the panel and the portal's in
   the portal. */
(function (root) {
  'use strict';

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function num(n) { return n == null || isNaN(n) ? '-' : String(Math.round(Number(n))); }
  function pct(x) { return x == null || isNaN(x) ? '-' : (Math.round(x * 1000) / 10) + '%'; }
  function rupees(n) { return n == null || isNaN(n) ? '-' : '\u20B9' + String(Math.round(Number(n))); }
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function day(iso) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? Number(m[3]) + ' ' + MONTHS[Number(m[2]) - 1] + ' ' + m[1] : ''; }
  function when(iso) {
    var d = new Date(iso);
    if (!iso || isNaN(d.getTime())) return '-';
    return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  function span(seconds) {
    if (seconds == null) return '-';
    if (seconds < 90) return seconds + ' sec';
    if (seconds < 5400) return Math.round(seconds / 60) + ' min';
    if (seconds < 172800) return (Math.round(seconds / 360) / 10) + ' hr';
    return Math.round(seconds / 86400) + ' days';
  }
  /* against the period before it, of the same length */
  function change(now, before) {
    if (now == null || before == null || isNaN(now) || isNaN(before)) return '';
    if (!before && !now) return '<small>Same as the period before</small>';
    if (!before) return '<small>None in the period before</small>';
    var d = Math.round(((now - before) / before) * 100);
    return '<small>' + (d === 0 ? 'Same as' : (d > 0 ? 'Up ' + d + '% on' : 'Down ' + Math.abs(d) + '% on')) + ' the period before</small>';
  }

  var CSS = [
    '.ci-flag{margin:0 0 16px;padding:10px 14px;background:var(--ink,#111);color:var(--paper,#fff);font-size:13px;line-height:1.5}',
    '.ci-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,168px),1fr));gap:0;border-top:1px solid var(--ink,#111);border-left:1px solid var(--line,#e4e2df);margin:0 0 26px}',
    '.ci-tile{padding:16px 16px 18px;border-right:1px solid var(--line,#e4e2df);border-bottom:1px solid var(--line,#e4e2df);min-width:0}',
    '.ci-tile span{display:block;font-size:11px;letter-spacing:.12em;text-transform:uppercase;line-height:1.45;color:var(--muted,#6a6a6a)}',
    '.ci-tile b{display:block;margin:10px 0 6px;font-size:28px;line-height:1.1;font-weight:700;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}',
    '.ci-tile small{display:block;font-size:12px;line-height:1.45;color:var(--muted,#6a6a6a)}',
    '.ci-h{margin:0 0 6px;font-size:12px;letter-spacing:.16em;text-transform:uppercase;line-height:1.5}',
    '.ci-sub{margin:0 0 14px;font-size:13px;line-height:1.55;color:var(--muted,#6a6a6a);max-width:80ch}',
    '.ci-wrap{overflow-x:auto;margin:0 0 28px;border:1px solid var(--line,#e4e2df)}',
    '.ci-t{width:100%;border-collapse:collapse;font-size:13px;line-height:1.45}',
    '.ci-t th,.ci-t td{padding:10px 12px;text-align:left;vertical-align:top;border-bottom:1px solid var(--line,#e4e2df)}',
    '.ci-t tr:last-child td{border-bottom:0}',
    '.ci-t th{font-size:11px;letter-spacing:.1em;text-transform:uppercase;font-weight:700;color:var(--muted,#6a6a6a);white-space:nowrap;background:var(--paper,#fff)}',
    '.ci-t td.n,.ci-t th.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}',
    '.ci-t td small{display:block;color:var(--muted,#6a6a6a);font-size:12px;line-height:1.45;max-width:46ch}',
    '.ci-t tr[data-open]{cursor:pointer}',
    '.ci-t tr[data-open]:hover td{background:rgba(0,0,0,.03)}',
    '.ci-tag{display:inline-block;padding:2px 7px;border:1px solid var(--line,#e4e2df);font-size:10px;letter-spacing:.1em;text-transform:uppercase;line-height:1.5;white-space:nowrap}',
    '.ci-tag[data-t="ok"]{background:var(--ink,#111);border-color:var(--ink,#111);color:var(--paper,#fff)}',
    '.ci-tag[data-t="bad"]{border-color:#b42318;color:#b42318}',
    '.ci-tag[data-t="warn"]{border-color:#a76c36;color:#8a5522}',
    '.ci-bar{position:relative;display:block;height:8px;min-width:90px;background:var(--line,#e4e2df)}',
    '.ci-bar i{position:absolute;left:0;top:0;bottom:0;background:var(--ink,#111)}',
    '.ci-none{padding:22px 14px;font-size:13px;line-height:1.55;color:var(--muted,#6a6a6a)}',
    '.ci-line{margin:0;padding:0;list-style:none;border-top:1px solid var(--line,#e4e2df)}',
    '.ci-line li{display:grid;grid-template-columns:minmax(0,150px) minmax(0,1fr) auto;gap:6px 16px;align-items:baseline;padding:11px 0;border-bottom:1px solid var(--line,#e4e2df);font-size:13px;line-height:1.5}',
    '.ci-line li span:first-child{color:var(--muted,#6a6a6a)}',
    '@media (max-width:620px){.ci-line li{grid-template-columns:minmax(0,1fr)}}'
  ].join('');
  function style(doc) {
    var d = doc || root.document;
    if (!d || d.getElementById('ci-css')) return;
    var s = d.createElement('style');
    s.id = 'ci-css';
    s.textContent = CSS;
    d.head.appendChild(s);
  }

  function flag(s) { return s && s.sandbox ? '<p class="ci-flag" role="note">Trial data. These are sandbox journeys made in previews and tests. None of this is real customer activity, and none of it is in the real numbers.</p>' : ''; }

  /* The headline. `finance` adds the value of attributed bookings. */
  function tiles(s, opts) {
    var o = opts || {};
    var n = s.now || {};
    var b = s.before || {};
    var t = function (label, value, sub) { return '<div class="ci-tile"><span>' + esc(label) + '</span><b>' + value + '</b>' + (sub || '') + '</div>'; };
    var out = [];
    if (o.partners && s.partners) out.push(t('Active partners', num(s.partners.active), '<small>of ' + num(s.partners.total) + ' in all</small>'), t('Services live', num(s.services.active), '<small>of ' + num(s.services.total) + ' in all</small>'));
    out.push(
      t('Times shown', num(n.impressions), change(n.impressions, b.impressions)),
      t('Clicks', num(n.clicks), change(n.clicks, b.clicks)),
      t('Unique visitors', num(n.visitors), change(n.visitors, b.visitors)),
      t('Referrals', num(n.referrals), change(n.referrals, b.referrals)),
      t('Bookings started', num(n.initiated), change(n.initiated, b.initiated)),
      t('Bookings confirmed', num(n.confirmed), '<small>Confirmed by the partner</small>'),
      t('Paid', num(n.paid), '<small>Confirmed by the partner</small>'),
      t('Services delivered', num(n.fulfilled), '<small>Animals helped: ' + num(n.animalsServed) + '</small>'),
      t('Referral to booking', pct(n.conversion), change(n.conversion, b.conversion)),
      t('Cancelled', num(n.cancelled), '<small>' + (n.cancellation == null ? 'No confirmed bookings yet' : pct(n.cancellation) + ' of confirmed') + '</small>'),
      t('Left unfinished', num(n.abandoned), '<small>Started, then no word for 2 hours</small>'),
      t('Payment failures', num(n.paymentFailures), '<small>Reported by the partner</small>'),
      t('Integration failures', num(n.integrationFailures), '<small>Calls or events that did not go through</small>'),
      t('Repeat customers', num(n.repeatCustomers), '<small>More than one confirmed booking</small>')
    );
    if (o.finance && n.value !== undefined) out.push(t('Value of attributed bookings', rupees(n.value), '<small>Paid to the partner, not to PFA</small>'));
    return '<div class="ci-tiles">' + out.join('') + '</div>';
  }

  function funnel(s) {
    var rows = (s.funnel || []);
    var top = rows.reduce(function (m, r) { return Math.max(m, Number(r.count) || 0); }, 0);
    return '<h3 class="ci-h">The journey, stage by stage</h3><p class="ci-sub">' + (s.limits ? esc(s.limits) + ' ' : '') + 'Stages 11 to 16 count only what the partner has confirmed. A redirect to the partner is never counted as a booking.</p>'
      + '<div class="ci-wrap"><table class="ci-t"><thead><tr><th>Stage</th><th class="n">Number</th><th>Share</th><th class="n">From the stage before</th><th class="n">Lost</th><th class="n">Average time</th><th>Source</th></tr></thead><tbody>'
      + rows.map(function (r) {
        var count = r.reported ? num(r.count) : '<span class="ci-tag" data-t="warn">Not reported</span>';
        return '<tr><td>' + ('0' + r.n).slice(-2) + '. ' + esc(r.label) + (r.reported ? '' : '<small>' + esc(r.why) + '</small>') + '</td><td class="n">' + count + '</td>'
          + '<td>' + (r.reported && top ? '<span class="ci-bar" aria-hidden="true"><i style="width:' + Math.round(((Number(r.count) || 0) / top) * 100) + '%"></i></span>' : '') + '</td>'
          + '<td class="n">' + (r.reported ? pct(r.fromPrevious) : '-') + '</td><td class="n">' + (r.reported ? pct(r.dropOff) : '-') + '</td><td class="n">' + (r.reported ? span(r.avgSeconds) : '-') + '</td>'
          + '<td>' + (r.verified ? '<span class="ci-tag" data-t="ok">Partner</span>' : '<span class="ci-tag">PFA\u2019s page</span>') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function breakdown(s, opts) {
    var o = opts || {};
    var rows = s.breakdown || [];
    var label = (s.dimensions || {})[s.by] || 'Group';
    if (!rows.length) return '<div class="ci-wrap"><p class="ci-none">No referrals in this period.</p></div>';
    return '<div class="ci-wrap"><table class="ci-t"><thead><tr><th>' + esc(label) + '</th><th class="n">Referrals</th><th class="n">Started</th><th class="n">Confirmed</th><th class="n">Delivered</th><th class="n">Cancelled</th><th class="n">Referral to booking</th>' + (o.finance ? '<th class="n">Value</th>' : '') + '</tr></thead><tbody>'
      + rows.map(function (g) {
        return '<tr><td>' + esc(g.key) + '</td><td class="n">' + num(g.referrals) + '</td><td class="n">' + num(g.initiated) + '</td><td class="n">' + num(g.confirmed) + '</td><td class="n">' + num(g.fulfilled) + '</td><td class="n">' + num(g.cancelled) + '</td><td class="n">' + pct(g.conversion) + '</td>' + (o.finance ? '<td class="n">' + rupees(g.value) + '</td>' : '') + '</tr>';
      }).join('') + '</tbody></table></div>';
  }

  function days(s) {
    var rows = s.days || [];
    if (!rows.length) return '';
    var top = rows.reduce(function (m, r) { return Math.max(m, r.referrals); }, 0);
    return '<h3 class="ci-h">Day by day</h3><div class="ci-wrap"><table class="ci-t"><thead><tr><th>Day</th><th class="n">Shown</th><th class="n">Clicks</th><th class="n">Referrals</th><th>Share</th><th class="n">Confirmed</th></tr></thead><tbody>'
      + rows.slice().reverse().map(function (r) {
        return '<tr><td>' + esc(day(r.day)) + '</td><td class="n">' + num(r.impressions) + '</td><td class="n">' + num(r.clicks) + '</td><td class="n">' + num(r.referrals) + '</td><td>' + (top ? '<span class="ci-bar" aria-hidden="true"><i style="width:' + Math.round((r.referrals / top) * 100) + '%"></i></span>' : '') + '</td><td class="n">' + num(r.confirmed) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  var BOOKING = { initiated: 'Started', handed_over: 'Passed to the partner', pending_payment: 'Waiting for payment', confirmed: 'Confirmed', in_progress: 'In progress', fulfilled: 'Delivered', cancelled: 'Cancelled', refund_initiated: 'Refund started', refunded: 'Refunded', failed: 'Failed' };
  var PAYMENT = { none: 'Not reported', initiated: 'Started', paid: 'Paid', failed: 'Failed', refund_initiated: 'Refund started', refunded: 'Refunded' };

  /* The referral table. `partnerCol` adds the partner's name (PFA's view). */
  function referrals(out, opts) {
    var o = opts || {};
    var rows = (out && out.rows) || [];
    if (!rows.length) return '<div class="ci-wrap"><p class="ci-none">No referrals match.</p></div>';
    return '<div class="ci-wrap"><table class="ci-t"><thead><tr><th>PFA reference</th>' + (o.partnerCol ? '<th>Partner and service</th>' : '<th>Service</th>') + '<th>Referred</th><th>From</th><th>Stage</th><th>Booking</th><th>Payment</th><th>Partner\u2019s booking</th><th>Confirmed</th><th>Last change</th>' + (o.finance ? '<th class="n">Value</th>' : '') + '</tr></thead><tbody>'
      + rows.map(function (r) {
        return '<tr data-open="' + esc(r.referralId) + '" tabindex="0"><td><b>' + esc(r.referralId) + '</b>' + (r.exceptions ? '<small>' + r.exceptions + ' exception' + (r.exceptions === 1 ? '' : 's') + '</small>' : '') + '</td>'
          + '<td>' + esc(o.partnerCol ? r.partnerId + ' / ' + r.serviceId : r.serviceId) + '</td><td>' + esc(when(r.at)) + '</td>'
          + '<td>' + esc(r.source || '-') + '<small>' + esc([r.placement, r.campaign, r.device, r.region].filter(Boolean).join(', ')) + '</small></td>'
          + '<td>' + ('0' + (r.stageN || 0)).slice(-2) + '. ' + esc(r.stageLabel) + '</td>'
          + '<td>' + esc(BOOKING[r.bookingStatus] || (r.bookingStatus || 'None')) + '</td><td>' + esc(r.bookingId ? (PAYMENT[r.paymentStatus] || r.paymentStatus) : '-') + '</td>'
          + '<td>' + esc(r.externalRef || '-') + '</td><td>' + (r.verified ? '<span class="ci-tag" data-t="ok">Verified</span>' : '<span class="ci-tag">Unverified</span>') + '</td>'
          + '<td>' + esc(when(r.lastAt)) + (r.lastSyncAt ? '<small>Partner last heard ' + esc(when(r.lastSyncAt)) + '</small>' : '') + '</td>' + (o.finance ? '<td class="n">' + (r.value === undefined ? '-' : rupees(r.value)) + '</td>' : '') + '</tr>';
      }).join('') + '</tbody></table></div>'
      + (out.total > rows.length ? '<p class="ci-sub">Showing the newest ' + rows.length + ' of ' + out.total + '. Narrow the dates, or download the CSV.</p>' : '');
  }

  function timeline(list) {
    if (!list || !list.length) return '<p class="ci-none">Nothing recorded yet.</p>';
    return '<ul class="ci-line">' + list.map(function (e) {
      var who = e.source === 'pfa' ? 'PFA\u2019s page' : e.source === 'webhook' ? 'Partner event' : e.source === 'api' ? 'Partner API' : e.source === 'import' ? 'Partner report' : e.source === 'sandbox' ? 'Trial' : e.source === 'system' ? 'PFA system' : e.source;
      return '<li><span>' + esc(when(e.at)) + '</span><span>' + esc(e.label) + '</span><span>' + (e.verified ? '<span class="ci-tag" data-t="ok">Verified</span> ' : '') + '<span class="ci-tag">' + esc(who) + '</span></span></li>';
    }).join('') + '</ul>';
  }

  root.PFAChannelView = { esc: esc, num: num, pct: pct, rupees: rupees, day: day, when: when, span: span, style: style, flag: flag, tiles: tiles, funnel: funnel, breakdown: breakdown, days: days, referrals: referrals, timeline: timeline, BOOKING: BOOKING, PAYMENT: PAYMENT };
}(this));
