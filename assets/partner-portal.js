/* The partner portal (partner-portal/): a channel partner's own view
   (owner, 19 Dec 2026).

   Signed in with the email and password a partner's person set from PFA's
   emailed link. Every request goes to /api/partner/portal with that
   person's token and nothing else: there is no partner id in any request,
   so there is none to change. The server answers only for the partner the
   account belongs to (lib/channel/access.js).

   Sections, one at a time:
     Overview      the headline numbers and the journey stage by stage
     Referrals     each referral PFA sent, by PFA's reference and the partner's booking number
     Integration   the webhook address, the signing secret, a signature tester, event deliveries, failures
     Reports       the CSV download, and the booking report upload (Model C)

   What is never here: a visitor's name, phone or email, another partner,
   or anything else of PFA's. Verified records are read only. */
(function () {
  'use strict';
  var V = window.PFAChannelView;
  var KEY = window.PFA_FIREBASE_API_KEY || '';
  var API = '/api/partner/portal';
  var SESSION = 'pfa.partner.session';
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var esc = V.esc;
  V.style();

  var S = { session: null, me: null, view: 'overview', overview: null, refs: null, ref: null, integ: null, shown: '', test: null, busy: false,
    f: { service: '', from: '', to: '', by: 'service', sandbox: false, q: '' } };

  function save(v) { try { if (v == null) localStorage.removeItem(SESSION); else localStorage.setItem(SESSION, JSON.stringify(v)); } catch (_) { /* private mode */ } }
  function load() { try { return JSON.parse(localStorage.getItem(SESSION) || 'null'); } catch (_) { return null; } }
  function msg(form, text, ok) { var m = $('.pp-msg', form); if (!m) return; m.textContent = text || ''; m.hidden = !text; m.classList.toggle('ok', Boolean(ok)); }
  function tell(text, tone) { var n = $('#ppSay'); n.textContent = text || ''; if (tone) n.setAttribute('data-tone', tone); else n.removeAttribute('data-tone'); }
  function door(which) {
    $('#ppIn').hidden = true; $('#ppDoor').hidden = false; $('#ppSignOut').hidden = true;
    ['SignIn', 'Forgot', 'Setup'].forEach(function (k) { $('#pp' + k).hidden = k.toLowerCase() !== which; });
  }

  /* ---- a white-labelled partner's own dashboard (21 Dec 2026): opened at
     /partner/<partner id>, the page wears the partner's logo, name, colour
     and the dashboard's own name (lib/channel/brand.js); signed in, it is
     the same portal, for that partner's people only. */
  var OWN = (/^\/partner\/([a-z][a-z0-9-]{1,30})\/?$/.exec(location.pathname) || [])[1] || '';
  var PLAIN = { title: document.title, name: 'People for Animals', sub: 'Partner portal', signin: $('#ppSignInTitle').textContent, lede: $('#ppSignInLede').textContent };
  function dress(b) {
    S.brand = b || null;
    var root = document.documentElement.style;
    var logo = $('#ppLogo'); var link = $('#ppBrand');
    if (!b) {
      ['--accent', '--on-accent', '--accent-text'].forEach(function (k) { root.removeProperty(k); });
      logo.hidden = true; logo.removeAttribute('src');
      $('#ppBrandName').textContent = PLAIN.name; $('#ppSignInTitle').textContent = PLAIN.signin; $('#ppSignInLede').textContent = PLAIN.lede;
      link.setAttribute('href', '/'); link.setAttribute('aria-label', 'People for Animals home');
      $('#ppFoot').hidden = true; document.title = PLAIN.title;
      return;
    }
    root.setProperty('--accent', b.colour); root.setProperty('--on-accent', b.onColour); root.setProperty('--accent-text', b.textColour);
    if (b.logo) { logo.src = b.logo; logo.alt = b.name; logo.hidden = false; } else { logo.hidden = true; }
    $('#ppBrandName').textContent = b.name;
    $('#ppSignInTitle').textContent = 'Sign in to the ' + b.title;
    $('#ppSignInLede').textContent = 'For the ' + b.name + ' team. Your administrator gives you access.';
    link.setAttribute('href', '/partner/' + b.slug + '/'); link.setAttribute('aria-label', b.title);
    $('#ppFoot').hidden = !b.pfaMark;
    document.title = b.title;
    var theme = document.querySelector('meta[name="theme-color"]'); if (theme) theme.setAttribute('content', b.colour);
    if (b.logo) {
      var icon = document.querySelector('link[rel="icon"]') || document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'icon' }));
      icon.href = b.logo;
    }
    if (!S.me) $('#ppPartner').textContent = b.title;
  }
  function brandLine() { return S.brand ? S.brand.title : PLAIN.sub; }

  /* ---- signing in */
  function authError(code) {
    code = String(code || '');
    if (/INVALID_LOGIN|EMAIL_NOT_FOUND|INVALID_PASSWORD|INVALID_EMAIL/.test(code)) return 'That email and password do not match. If you have not set a password yet, use the link below.';
    if (/TOO_MANY/.test(code)) return 'Too many tries. Wait a few minutes, or set a new password with the link below.';
    if (/USER_DISABLED/.test(code)) return 'This account is switched off. Ask your administrator or People for Animals.';
    return 'Signing in did not work just now. Check your connection and try again.';
  }
  function keepSession(s) { S.session = s; save(s && s.keep ? s : null); }
  function signIn(email, password, keep) {
    return fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + encodeURIComponent(KEY), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email, password: password, returnSecureToken: true })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.idToken) throw new Error(authError(j.error && j.error.message));
      keepSession({ idToken: j.idToken, refresh: j.refreshToken, exp: Date.now() + (Number(j.expiresIn) || 3600) * 1000, email: email, keep: keep });
    });
  }
  function token() {
    var s = S.session;
    if (!s) return Promise.reject(new Error('signed-out'));
    if (s.exp > Date.now() + 90000) return Promise.resolve(s.idToken);
    return fetch('https://securetoken.googleapis.com/v1/token?key=' + encodeURIComponent(KEY), {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(s.refresh)
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.id_token) throw new Error('signed-out');
      keepSession(Object.assign({}, s, { idToken: j.id_token, refresh: j.refresh_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 }));
      return j.id_token;
    });
  }
  function signOut(why) {
    keepSession(null); S.me = null; S.overview = S.refs = S.ref = S.integ = null; S.shown = '';
    $('#ppPartner').textContent = brandLine();
    door('signin');
    if (why) msg($('#ppSignInForm'), why);
  }
  function call(query, body) {
    return token().then(function (id) {
      return fetch(API + (query ? '?' + query : ''), { method: body ? 'POST' : 'GET', headers: Object.assign({ Authorization: 'Bearer ' + id, Accept: 'application/json' }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.status === 401) { signOut('Sign in again.'); throw new Error('signed-out'); }
        if (r.status === 403 && /NOT_A_PARTNER|PARTNER_OFF|USER_OFF/.test(j.code || '')) { signOut(j.message); throw new Error('signed-out'); }
        if (!r.ok) throw new Error(j.message || 'That did not go through.');
        return j;
      });
    }, function (e) { if (e && e.message === 'signed-out') signOut('Sign in again.'); throw e; });
  }
  function fail(e) { S.busy = false; if (e && e.message === 'signed-out') return; tell((e && e.message) || 'That did not go through.', 'bad'); draw(); }

  /* ---- drawing */
  function field(label, html, hint) { return '<label class="pp-field"><span>' + esc(label) + '</span>' + html + (hint ? '<small>' + hint + '</small>' : '') + '</label>'; }
  function button(label, act, ink, attrs) { return '<button type="button" class="pp-b' + (ink ? ' pp-b--ink' : '') + '" data-act="' + act + '"' + (attrs || '') + (S.busy ? ' disabled' : '') + '>' + esc(label) + '</button>'; }
  function query() {
    var f = S.f; var q = [];
    ['service', 'from', 'to', 'by', 'q'].forEach(function (k) { if (f[k]) q.push(k + '=' + encodeURIComponent(f[k])); });
    if (f.sandbox) q.push('sandbox=1');
    return q.join('&');
  }
  function filters(withBy) {
    var f = S.f; var me = S.me;
    var svc = '<option value="">All services</option>' + me.services.map(function (s) { return '<option value="' + esc(s.serviceId) + '"' + (f.service === s.serviceId ? ' selected' : '') + '>' + esc(s.name) + '</option>'; }).join('');
    var dims = { service: 'Service', location: 'State', campaign: 'Campaign', source: 'Source page', placement: 'Website placement', device: 'Device', status: 'Booking status', visitor: 'New or returning' };
    return '<div class="pp-filters">' + field('Service', '<select data-f="service">' + svc + '</select>') + field('From', '<input type="date" data-f="from" value="' + esc(f.from) + '">') + field('To', '<input type="date" data-f="to" value="' + esc(f.to) + '">')
      + (withBy ? field('Break down by', '<select data-f="by">' + Object.keys(dims).map(function (k) { return '<option value="' + k + '"' + (f.by === k ? ' selected' : '') + '>' + dims[k] + '</option>'; }).join('') + '</select>') : field('Find a reference', '<input type="text" data-f="q" value="' + esc(f.q) + '" placeholder="PFA-R-... or your booking number">'))
      + '<label class="pp-check"><input type="checkbox" data-f="sandbox"' + (f.sandbox ? ' checked' : '') + '><span>Show trial (sandbox) data instead</span></label></div>'
      + '<div class="pp-acts">' + button('Show', withBy ? 'load-overview' : 'load-refs', true) + '</div>';
  }
  function overview() {
    var me = S.me; var s = S.overview;
    var state = '<div class="pp-rows">' + me.services.map(function (x) {
      return '<div class="pp-row"><div><b>' + esc(x.name) + '</b><small>' + (x.open ? 'Open on People for Animals\u2019 website now.' : 'Not on the website: ' + esc(x.why.join('; ')) + '.') + '</small></div><span class="ci-tag" data-t="' + (x.open ? 'ok' : '') + '">' + (x.open ? 'Open' : 'Closed') + '</span></div>';
    }).join('') + '</div>';
    return '<h1 class="pp-h">Overview</h1>' + (me.partner.sandbox ? '<p class="pp-note" data-tone="warn">Test mode is on: events you send are kept apart as tests and are not counted. People for Animals switches it off when you are ready.</p>' : '')
      + '<p class="pp-muted">' + esc(me.partner.modelLabel) + '. ' + esc(me.partner.modelLimits) + '</p>' + state + filters(true)
      + (s ? V.flag(s) + '<p class="pp-muted">' + esc(V.day(s.period.from)) + ' to ' + esc(V.day(s.period.to)) + ', against the ' + s.period.days + ' days before.</p>' + V.tiles(s, { finance: true }) + V.funnel(s) + '<h3 class="ci-h">Breakdown</h3>' + V.breakdown(s, { finance: true }) + V.days(s) : '<p class="pp-muted">Loading.</p>');
  }
  function refBox() {
    var r = S.ref; if (!r) return '';
    var x = r.referral; var b = r.booking;
    var kv = [['PFA reference', x.referralId], ['Service', x.serviceId], ['Referred', V.when(x.at)], ['From', [x.source, x.placement, x.campaign].filter(Boolean).join(', ') || '-'], ['Stage reached', x.stageLabel],
      ['Booking', b ? (V.BOOKING[b.status] || b.status) : 'None'], ['Payment', b ? (V.PAYMENT[b.paymentStatus] || b.paymentStatus) : '-'], ['Appointment', (b && b.fulfilment) || '-'], ['Your booking number', x.externalRef || '-'], ['Animal', (b && b.animal) || '-'], ['Confirmed by you', x.verified ? 'Yes' : 'No'], ['Last heard from you', b && b.lastSyncAt ? V.when(b.lastSyncAt) : '-']];
    if (x.value !== undefined) kv.push(['Booking value', V.rupees(x.value)]);
    return '<div class="pp-box"><div class="pp-acts">' + button('Close', 'ref-close') + '</div>' + (x.sandbox ? '<p class="ci-flag">A trial (sandbox) referral. Not real customer activity.</p>' : '')
      + '<dl class="pp-kv">' + kv.map(function (p) { return '<dt>' + esc(p[0]) + '</dt><dd>' + esc(p[1]) + '</dd>'; }).join('') + '</dl><p class="pp-sub">What happened, in order</p>' + V.timeline(r.timeline)
      + '<p class="pp-muted">The visitor\u2019s name and contact details are not shown here. Records you have confirmed cannot be changed from the portal.</p></div>';
  }
  function referrals() {
    return '<h1 class="pp-h">Referrals</h1><p class="pp-muted">Every visitor People for Animals\u2019 website sent you, under PFA\u2019s own reference. Open a row for its history.</p>' + filters(false)
      + (S.refs ? (S.f.sandbox ? V.flag({ sandbox: true }) : '') + refBox() + V.referrals(S.refs, { finance: true }) : '<p class="pp-muted">Loading.</p>');
  }
  function integration() {
    var g = S.integ; var me = S.me;
    if (!g) return '<h1 class="pp-h">Integration</h1><p class="pp-muted">Loading.</p>';
    var admin = me.user.can.integration;
    var h = (g.health && g.health.state) || 'unknown';
    var sample = '{"eventId":"evt_0001","type":"booking.confirmed","referralId":"PFA-R-XXXXXXXXXX","externalBookingId":"YOUR-BOOKING-1","amount":199,"occurredAt":"' + new Date().toISOString() + '"}';
    var t = S.test;
    return '<h1 class="pp-h">Integration</h1>' + (g.sandbox ? '<p class="pp-note" data-tone="warn">Test mode. Events you send now are kept apart and never counted as real activity. People for Animals switches it off when you are ready.</p>' : '')
      + '<dl class="pp-kv"><dt>Connection</dt><dd>' + ({ ok: 'Healthy', degraded: 'Unsteady', failing: 'Failing', unknown: 'Not yet tried' }[h]) + (g.health.lastError ? ' (last error: ' + esc(g.health.lastError) + ')' : '') + '</dd>'
      + '<dt>Last event received</dt><dd>' + esc(g.webhook && g.webhook.lastAt ? V.when(g.webhook.lastAt) : (g.events[0] ? V.when(g.events[0].receivedAt) : 'None yet')) + '</dd>'
      + '<dt>Events not processed</dt><dd>' + g.failed + '</dd><dt>Signing secret</dt><dd>' + (g.signing.set ? 'Set' + (g.signing.last4 ? ', ends ' + esc(g.signing.last4) + ', made ' + esc(V.when(g.signing.createdAt)) : '') : 'Not made yet') + '</dd></dl>'
      + '<p class="pp-sub">Send your events here</p><code class="pp-code">POST ' + esc(g.webhookUrl) + '</code>'
      + '<p class="pp-muted">Sign every event: header X-PFA-Timestamp is the time in seconds, and X-PFA-Signature is v1= followed by the HMAC-SHA256 (a keyed hash), in hex, of "timestamp.raw body" under the signing secret. Events older than ' + Math.round(g.tolerance / 60) + ' minutes are refused, and an eventId is processed once however often it is sent.</p>'
      + '<div class="pp-acts"><a class="pp-b" href="' + esc(g.docs.guide) + '" target="_blank" rel="noopener">Onboarding guide</a><a class="pp-b" href="' + esc(g.docs.openapi) + '" target="_blank" rel="noopener">OpenAPI specification</a><a class="pp-b" href="' + esc(g.docs.postman) + '" target="_blank" rel="noopener">Postman collection</a></div>'
      + (S.shown ? '<p class="pp-note" data-tone="warn">Your new signing secret, shown this once. Copy it now:<code class="pp-code">' + esc(S.shown) + '</code>The secret before it keeps working for 24 hours.</p>' : '')
      + (admin ? '<div class="pp-acts">' + button(g.signing.set ? 'Make a new signing secret' : 'Make the signing secret', 'secret') + (g.failed ? button('Try the kept events again', 'retry') : '') + (me.services[0] ? button('Try the journey (trial)', 'preview', false, ' data-service="' + esc(me.services[0].serviceId) + '"') : '') + '</div>'
        + '<details class="pp-sec"' + (t ? ' open' : '') + '><summary>Check a signature</summary><div class="pp-body"><p class="pp-muted">Paste an event exactly as you would send it. PFA checks the signature and reads it, and records nothing.</p>'
        + field('X-PFA-Timestamp', '<input type="text" id="ppTs" inputmode="numeric" placeholder="' + Math.floor(Date.now() / 1000) + '">') + field('X-PFA-Signature', '<input type="text" id="ppSig" placeholder="v1=...">') + field('Raw body', '<textarea id="ppBody" spellcheck="false">' + esc(sample) + '</textarea>')
        + '<div class="pp-acts">' + button('Check it', 'test', true) + '</div>' + (t ? '<p class="pp-note"' + (t.ok ? '' : ' data-tone="warn"') + '>' + esc(t.ok ? 'Accepted. ' : 'Not accepted. ') + esc(t.message || '') + (t.read ? ' Read as: ' + esc(t.read.type) + ' for ' + esc(t.read.referralId || 'no referral') + (t.referralFound ? ' (a referral of yours)' : ' (not a referral PFA issued to you)') + '.' : '') + '</p>' : '') + '</div></details>'
        : '<p class="pp-muted">Your administrator manages the signing secret.</p>')
      + '<p class="pp-sub">Event types PFA understands</p><code class="pp-code">' + esc(g.eventTypes.join('  ')) + '</code>'
      + '<p class="pp-sub">Events received</p>' + (g.events.length ? '<div class="ci-wrap"><table class="ci-t"><thead><tr><th>Received</th><th>Event</th><th>Referral</th><th>State</th></tr></thead><tbody>' + g.events.map(function (e) {
        return '<tr><td>' + esc(V.when(e.receivedAt)) + '</td><td>' + esc(e.type) + '<small>' + esc(e.eventId) + '</small></td><td>' + esc(e.referralId || '-') + '</td><td><span class="ci-tag" data-t="' + (e.state === 'processed' ? 'ok' : e.state === 'failed' ? 'bad' : '') + '">' + esc(e.state) + '</span>' + (e.why ? '<small>' + esc(e.why) + '</small>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '<p class="pp-muted">None yet.</p>')
      + '<p class="pp-sub">Failures</p>' + (g.errors.length ? '<div class="pp-rows">' + g.errors.map(function (e) { return '<div class="pp-row"><div><b>' + esc(e.operation) + ': ' + esc(e.message) + '</b><small>' + esc(V.when(e.at)) + (e.referralId ? ' &middot; ' + esc(e.referralId) : '') + '</small></div></div>'; }).join('') + '</div>' : '<p class="pp-muted">None.</p>');
  }
  function reports() {
    var g = S.integ; var me = S.me;
    return '<h1 class="pp-h">Reports</h1><p class="pp-muted">Your referrals for the dates and service chosen, as a spreadsheet file (CSV).</p>' + filters(false).replace(/<label class="pp-field"><span>Find a reference[\s\S]*?<\/label>/, '')
      + '<div class="pp-acts">' + button('Download CSV', 'export', true) + '</div>'
      + (me.user.can.operate ? '<details class="pp-sec"><summary>Upload a booking report</summary><div class="pp-body"><p class="pp-muted">For a partnership without live events (Model C). A CSV file with this first line; one row per booking, with PFA\u2019s referral reference. Only referrals PFA issued to you are counted, and a row that says less than PFA already knows changes nothing.</p><code class="pp-code">' + esc((g && g.reportTemplate) || 'referral_id,booking_id,booking_status,payment_status,amount,updated_at') + '</code>'
        + field('Report file', '<input type="file" id="ppCsv" accept=".csv,text/csv">') + '<div class="pp-acts">' + button('Upload the report', 'import', true) + '</div>'
        + (g && g.runs.length ? '<div class="ci-wrap"><table class="ci-t"><thead><tr><th>Uploaded</th><th class="n">Rows</th><th class="n">Matched</th><th class="n">Updated</th><th class="n">Not counted</th></tr></thead><tbody>' + g.runs.map(function (r) { return '<tr><td>' + esc(V.when(r.at)) + '<small>' + esc(r.by || '') + '</small></td><td class="n">' + V.num(r.rows) + '</td><td class="n">' + V.num(r.matched) + '</td><td class="n">' + V.num(r.updated) + '</td><td class="n">' + V.num((r.rejected || []).length) + '</td></tr>'; }).join('') + '</tbody></table></div>' : '') + '</div></details>' : '');
  }
  function draw() {
    if (!S.me) return;
    var tabs = [['overview', 'Overview'], ['referrals', 'Referrals'], ['integration', 'Integration'], ['reports', 'Reports']];
    $('#ppNav').innerHTML = tabs.map(function (t) { return '<button type="button" data-view="' + t[0] + '" aria-pressed="' + (S.view === t[0]) + '">' + t[1] + '</button>'; }).join('');
    $('#ppMain').innerHTML = S.view === 'referrals' ? referrals() : S.view === 'integration' ? integration() : S.view === 'reports' ? reports() : overview();
  }

  /* ---- loading and doing */
  function loadOverview() { S.overview = null; draw(); return call('view=overview&' + query()).then(function (d) { S.overview = d; draw(); }, fail); }
  function loadRefs() { S.refs = null; S.ref = null; draw(); return call('view=referrals&' + query()).then(function (d) { S.refs = d; draw(); }, fail); }
  function loadInteg() { return call('view=integration').then(function (d) { S.integ = d; draw(); }, fail); }
  function show(view) { S.view = view; tell(''); draw(); if (view === 'overview') loadOverview(); if (view === 'referrals') loadRefs(); if (view === 'integration' || view === 'reports') loadInteg(); }
  function start() {
    return call('view=me').then(function (me) {
      /* one partner's people never sign in at another partner's address */
      if (OWN && !(me.brand && me.brand.slug === OWN)) {
        signOut('This account is for another partner. Sign in at ' + (me.address || 'your own dashboard') + '.');
        return;
      }
      /* signed in at the shared portal, a white-labelled partner's people
         are moved to their own address, in their own dress */
      if (!OWN && me.brand) {
        dress(me.brand);
        try { history.replaceState(null, '', '/partner/' + me.brand.slug + '/'); } catch (_) { /* old browsers */ }
        OWN = me.brand.slug;
      }
      S.me = me;
      $('#ppDoor').hidden = true; $('#ppIn').hidden = false; $('#ppSignOut').hidden = false;
      $('#ppPartner').textContent = (S.brand ? '' : me.partner.name + ' \u00b7 ') + me.user.email + ' (' + me.user.roleLabel + ')';
      show('overview');
    }, function (e) { if (!e || e.message !== 'signed-out') signOut('The portal could not be opened just now. Try again.'); });
  }
  var DO = {
    'load-overview': loadOverview, 'load-refs': loadRefs,
    'ref-close': function () { S.ref = null; draw(); },
    secret: function () { S.busy = true; draw(); call('', { action: 'secret' }).then(function (d) { S.busy = false; S.shown = d.shownOnce; tell('A new signing secret was made. It is shown once, below.'); return loadInteg(); }, fail); },
    retry: function () { S.busy = true; draw(); call('', { action: 'retry' }).then(function (d) { S.busy = false; tell(d.retried + ' kept event' + (d.retried === 1 ? '' : 's') + ' went through.'); return loadInteg(); }, fail); },
    preview: function (el) { call('', { action: 'preview', serviceId: el.getAttribute('data-service') }).then(function (d) { tell('Sandbox journey (good today and tomorrow): ' + d.url); }, fail); },
    test: function () {
      var body = { action: 'test', timestamp: $('#ppTs').value.trim(), signature: $('#ppSig').value.trim(), body: $('#ppBody').value };
      S.busy = true;
      call('', body).then(function (d) { S.busy = false; S.test = d; draw(); $('#ppTs').value = body.timestamp; $('#ppSig').value = body.signature; $('#ppBody').value = body.body; }, fail);
    },
    export: function () {
      tell('Preparing the file.');
      token().then(function (id) { return fetch(API + '?view=export&' + query(), { headers: { Authorization: 'Bearer ' + id } }); })
        .then(function (r) { if (!r.ok) throw new Error('The file could not be made.'); return r.blob(); })
        .then(function (blob) { var a = document.createElement('a'); var u = URL.createObjectURL(blob); a.href = u; a.download = 'pfa-referrals.csv'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 4000); tell('Downloaded.'); })
        .catch(fail);
    },
    import: function () {
      var f = $('#ppCsv') && $('#ppCsv').files && $('#ppCsv').files[0];
      if (!f) return tell('Choose the report file first.', 'bad');
      var r = new FileReader();
      r.onload = function () {
        S.busy = true; draw();
        call('', { action: 'import', csv: String(r.result || '') }).then(function (d) {
          S.busy = false; var run = d.run || {};
          tell('Uploaded: ' + run.rows + ' rows, ' + run.matched + ' matched, ' + run.updated + ' updated, ' + (run.rejected || []).length + ' not counted' + ((run.rejected || []).length ? ' (' + run.rejected.slice(0, 3).map(function (x) { return 'row ' + x.row + ': ' + x.why; }).join('; ') + ')' : '') + '.');
          return loadInteg();
        }, fail);
      };
      r.readAsText(f);
    }
  };
  function openRef(ref) { return call('view=referral&ref=' + encodeURIComponent(ref)).then(function (d) { S.ref = d; draw(); var b = $('.pp-box'); if (b && b.scrollIntoView) b.scrollIntoView({ block: 'nearest' }); }, fail); }

  document.addEventListener('click', function (e) {
    var t = e.target; if (!t.closest) return;
    var d = t.closest('[data-door]'); if (d) return door(d.getAttribute('data-door'));
    var v = t.closest('#ppNav [data-view]'); if (v) return show(v.getAttribute('data-view'));
    var b = t.closest('#ppMain button[data-act]'); if (b && DO[b.getAttribute('data-act')]) return DO[b.getAttribute('data-act')](b);
    var row = t.closest('#ppMain tr[data-open]'); if (row) openRef(row.getAttribute('data-open'));
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.matches && e.target.matches('#ppMain tr[data-open]')) openRef(e.target.getAttribute('data-open')); });
  document.addEventListener('change', function (e) { var t = e.target; if (t && t.hasAttribute && t.hasAttribute('data-f')) S.f[t.getAttribute('data-f')] = t.type === 'checkbox' ? t.checked : t.value; });
  $('#ppSignOut').addEventListener('click', function () { signOut(''); });

  $('#ppSignInForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target; var btn = $('button[type=submit]', f);
    if (!f.email.value.trim() || !f.password.value) return msg(f, 'Enter your email and password.');
    msg(f, ''); btn.disabled = true;
    signIn(f.email.value.trim(), f.password.value, f.keep.checked).then(function () { f.password.value = ''; btn.disabled = false; return start(); }, function (err) { btn.disabled = false; msg(f, err.message); });
  });
  $('#ppForgotForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target; var btn = $('button[type=submit]', f);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.value.trim())) return msg(f, 'Enter your email address.');
    btn.disabled = true;
    fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'forgot', email: f.email.value.trim() }) })
      .then(function (r) { return r.json(); }).then(function (j) { btn.disabled = false; msg(f, j.message || 'If that address has an account, a link is on its way.', true); }, function () { btn.disabled = false; msg(f, 'That did not go through. Try again.'); });
  });
  var setupToken = '';
  $('#ppSetupForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target; var btn = $('button[type=submit]', f);
    if (f.password.value.length < 10) return msg(f, 'Use at least 10 characters.');
    if (f.password.value !== f.again.value) return msg(f, 'The two do not match.');
    btn.disabled = true;
    fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'setup', token: setupToken, password: f.password.value }) })
      .then(function (r) { return r.json(); }).then(function (j) {
        btn.disabled = false;
        if (!j.ok) return msg(f, j.message || 'That link can no longer be used. Ask for a new one.');
        var email = j.email; var password = f.password.value;
        f.password.value = ''; f.again.value = '';
        try { history.replaceState(null, '', location.pathname); } catch (_) { /* old browsers */ }
        return signIn(email, password, false).then(start, function () { door('signin'); msg($('#ppSignInForm'), 'Password set. Sign in with it.', true); });
      }, function () { btn.disabled = false; msg(f, 'That did not go through. Try again.'); });
  });

  /* ---- the start: a setup link, a kept session, or the sign-in form;
     at a partner's own address, in its dress first */
  function boot() {
  var m = /[#&]setup=([A-Za-z0-9_-]{20,})/.exec(location.hash || '');
  if (m) {
    setupToken = m[1];
    fetch(API + '?view=setup&token=' + encodeURIComponent(setupToken)).then(function (r) { return r.json(); }).then(function (j) {
      if (j.ok) { door('setup'); $('#ppSetupFor').textContent = 'For ' + j.email + '.'; } else { door('forgot'); msg($('#ppForgotForm'), 'That link has been used or has run out. Ask for a new one here.'); }
    }, function () { door('signin'); });
  } else {
    var kept = load();
    if (kept && kept.refresh) { S.session = kept; start(); } else door('signin');
  }
  }
  function nobody() {
    /* an address with no dashboard behind it: said, and the shared portal offered */
    door('signin');
    var card = $('#ppSignIn');
    card.innerHTML = '<div class="pp-gone"><h1>No dashboard here</h1><p class="pp-lede">There is no partner dashboard at this address. Check the link you were sent, or sign in at the partner portal.</p><a class="pp-btn" href="/partner-portal/" style="display:inline-flex;align-items:center;justify-content:center;text-decoration:none;justify-self:start">Go to the partner portal</a></div>';
  }
  if (OWN) {
    fetch(API + '?view=brand&p=' + encodeURIComponent(OWN), { headers: { Accept: 'application/json' } })
      .then(function (r) { return r.json().then(function (j) { return { status: r.status, j: j }; }); })
      .then(function (x) {
        if (x.status === 404) return nobody();
        if (x.j && x.j.brand) dress(x.j.brand);
        boot();
      }, boot);
  } else boot();
})();
