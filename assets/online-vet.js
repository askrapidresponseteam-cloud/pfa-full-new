/* Online vet consultation (online-vet.html): the journey of a channel
   partner's service, on PFA's own page (owner, 19 Dec 2026).

   Nothing about the service is written here: its name, price, wording and
   whether it is open come from /api/v1/partners/services, so what a visitor
   sees is what the panel's Channel Partners section holds, and a service
   switched off there is gone from here at once. If that cannot be read the
   page says the service is not available; it never guesses.

   One step after another: the service, the animal and the visitor's own
   details, then the partner's part (payment and the consultation), then
   the end. Each step PFA's page sees is told to PFA's own record of the
   journey (/api/v1/referrals/events); payment, the booking and the
   consultation are only ever what the partner has confirmed.

   Which way the partner's part goes depends on the partnership:
     booked here      the partner's checkout, then its video room, inside this page
     handed over      the visitor goes to the partner's own page with PFA's reference
     sandbox          PFA's own trial, opened with a preview link from the panel:
                      a mock partner answers, and everything is marked a trial

   A booking can be opened again on the same device (its number and key are
   kept in the browser), also after the service is switched off. */
(function () {
  'use strict';
  var root = document.getElementById('ovApp');
  if (!root) return;

  var PAGE = 'online-vet';
  var API = '/api/v1/';
  var qs = new URLSearchParams(location.search);
  var preview = /^[A-Za-z0-9_-]{32}$/.test(qs.get('preview') || '') ? qs.get('preview') : '';
  var from = /^[a-z][a-z0-9-]{0,30}$/.test(qs.get('from') || '') ? qs.get('from') : 'page';
  var ANIMALS = ['Dog', 'Cat', 'Bird', 'Other'];
  var S = { view: 'loading', service: null, referralId: '', avail: null, booking: null, key: '', partner: null, next: null,
    form: { animal: 'Dog', issue: '', name: '', phone: '', email: '', consent: false }, problems: {}, error: '', busy: false, scenario: 'normal', started: false, waitFrom: 0, dropped: false };
  var timer = null;

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function rupees(n) { return '\u20B9' + String(Math.round(Number(n) || 0)); }
  function store(kind) { try { return kind === 'session' ? window.sessionStorage : window.localStorage; } catch (e) { return null; } }
  function keep(kind, key, value) { var s = store(kind); try { if (s) { if (value == null) s.removeItem(key); else s.setItem(key, value); } } catch (e) { /* a browser that keeps nothing still works */ } }
  function kept(kind, key) { var s = store(kind); try { return s ? s.getItem(key) || '' : ''; } catch (e) { return ''; } }
  function randomId() {
    var a = new Uint8Array(15);
    (window.crypto || window.msCrypto).getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'.charAt(b % 62); }).join('');
  }
  /* the visitor, as PFA's record knows them: a random id this browser made */
  function visitor() {
    var id = kept('local', 'pfa:pv');
    var returning = Boolean(id);
    if (!id) { id = randomId(); keep('local', 'pfa:pv', id); }
    var sid = kept('session', 'pfa:ps');
    if (!sid) { sid = randomId(); keep('session', 'pfa:ps', sid); }
    return { visitorId: id, sessionId: sid, returning: returning };
  }
  function api(method, path, body) {
    return fetch(API + path, { method: method, headers: body ? { 'Content-Type': 'application/json', Accept: 'application/json' } : { Accept: 'application/json' }, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().then(function (j) { j._status = r.status; return j; }, function () { return { ok: false, _status: r.status }; }); });
  }
  function tell(event) { if (S.referralId) api('POST', 'referrals/events', { referralId: S.referralId, event: event }).catch(function () {}); }
  function price() { return S.service && S.service.price ? rupees(S.service.price.amount) : ''; }
  function partnerName() { return S.service ? S.service.partner.name : (S.partner ? S.partner.name : 'the partner'); }
  function contact() { return '<p class="ov-help">Need help with this page? <a class="ov-link" href="ask.html">Contact PFA</a>.</p>'; }
  function saved() { try { return JSON.parse(kept('local', 'pfa:ov:booking') || 'null'); } catch (e) { return null; } }

  /* ---- the pieces every view is made of */
  function crumb() { return '<nav class="ov-crumb" aria-label="You are here"><a href="index.html">Home</a><span aria-hidden="true">/</span><a href="units.html">Our Work</a><span aria-hidden="true">/</span><b>Online vet consultation</b></nav>'; }
  function steps(n) {
    var names = ['Animal and your details', 'Payment', 'Consultation', 'Prescription'];
    return '<ol class="ov-steps" aria-label="Where you are in the booking">' + names.map(function (x, i) {
      return '<li data-s="' + (i === n ? 'now' : i < n ? 'done' : 'next') + '"' + (i === n ? ' aria-current="step"' : '') + '><i>' + ('0' + (i + 1)) + '</i><span>' + x + '</span></li>';
    }).join('') + '</ol>';
  }
  function rows(list) { return '<ul class="ov-rows">' + list.map(function (r) { return '<li' + (r[2] ? ' data-total' : '') + '><span>' + esc(r[0]) + '</span><b>' + esc(r[1]) + '</b></li>'; }).join('') + '</ul>'; }
  function button(label, act, light) { return '<button type="button" class="ov-btn' + (light ? ' ov-btn--light' : '') + '" data-act="' + act + '"' + (S.busy ? ' disabled' : '') + '>' + esc(label) + '</button>'; }
  function summary() {
    var s = S.service;
    return '<aside class="ov-sum"><p class="ov-kicker">Your consultation</p><h3>' + esc(s.name) + '</h3>' + rows([
      ['Animal', S.form.animal], [partnerName() + ' fee', price()], ['PFA charges', rupees(0)], ['Total, paid to ' + partnerName(), price(), true]
    ]) + '<p class="ov-small"><b>PFA does not charge for this.</b> The whole fee is paid directly to ' + esc(partnerName()) + '; PFA does not collect it.</p>'
      + (s.shares ? '<p class="ov-small">' + esc(s.shares) + '</p>' : '') + '</aside>';
  }
  function disclosure() {
    return 'Facilitated by People for Animals India. Services are provided by ' + esc(partnerName()) + '. PFA does not charge for this facilitation. Applicable payments are made directly to ' + esc(partnerName()) + '.';
  }
  function testPanel() {
    if (!preview || !S.service || !S.service.preview) return '';
    var names = { normal: 'A consultation that goes through', offline: 'No vet online', paymentfail: 'Payment fails once', reassign: 'First vet does not join', refund: 'No vet joins, refunded', drop: 'The call drops once' };
    return '<div class="ov-test"><p><b>Trial controls.</b> A mock partner answers. No payment, vet or record is real, and nothing here is counted.</p><div class="ov-test__row"><label class="ov-small" for="ovScenario">What should happen</label><select id="ovScenario">'
      + Object.keys(names).map(function (k) { return '<option value="' + k + '"' + (S.scenario === k ? ' selected' : '') + '>' + names[k] + '</option>'; }).join('')
      + '</select>' + button('Start again', 'restart', true) + button('Fill example details', 'example', true) + '</div></div>';
  }

  /* ---- the views */
  var VIEWS = {
    loading: function () { return '<div class="ov-mid"><div class="ov-spin" aria-hidden="true"></div><p class="ov-small" role="status">One moment.</p></div>'; },
    off: function () {
      return crumb() + '<div class="ov-mid"><p class="ov-kicker">Online vet consultation</p><h1>Not available right now</h1><p class="ov-lede">Online consultations cannot be booked here at the moment. If an animal needs care now, a PFA unit or a veterinary clinic near you can help.</p><div class="ov-acts"><a class="ov-btn" href="units.html">Find help near you</a><a class="ov-btn ov-btn--light" href="pet-health.html">Read the care guides</a></div>' + contact() + '</div>';
    },
    home: function () {
      var s = S.service;
      var open = !S.avail || S.avail.available !== false;
      var line = S.avail && S.avail.detail ? S.avail.detail : (open ? 'Consultations can be booked now' : 'No veterinarians are available right now');
      return crumb() + '<section class="ov-hero"><div class="ov-hero__words"><p class="ov-kicker">People for Animals: veterinary care</p><h1>' + esc(s.name) + '</h1><p class="ov-lede">' + esc(s.summary) + '</p>'
        + '<p class="ov-status" role="status"><span class="ov-dot"' + (open ? '' : ' data-off') + '></span>' + esc(line) + '</p>'
        + (s.price ? '<div class="ov-fee"><strong>' + price() + '</strong><span><b>' + esc(s.priceNote || 'Paid directly to ' + partnerName()) + '</b>PFA does not charge for this service.</span></div>' : '')
        + '<div class="ov-acts">' + (open ? button('Consult a vet now', 'begin') : button('Check again', 'recheck') + '<a class="ov-btn ov-btn--light" href="units.html">Find help near you</a>') + '</div>'
        + '<p class="ov-small" style="margin-top:14px">' + disclosure() + '</p></div>'
        + '<figure class="ov-hero__pic"><img src="img/online-vet.webp" width="1536" height="1024" alt="A caregiver holding a rescued dog"></figure></section>'
        + '<section class="ov-how"><div><p class="ov-kicker">How it works</p><h2>Three steps.</h2></div><ol><li><b>Tell us about the animal</b><span>The animal, and what is worrying you.</span></li><li><b>Pay ' + esc(partnerName()) + '</b><span>' + (s.price ? price() + ', paid directly to ' + esc(partnerName()) + '.' : 'Paid directly to ' + esc(partnerName()) + '.') + ' PFA takes nothing.</span></li><li><b>Meet a veterinarian</b><span>A video consultation, and the prescription when the vet gives one.</span></li></ol></section>'
        + '<p class="ov-note"><b>An emergency?</b> An online consultation is not a substitute for emergency care. If an animal is badly hurt or in distress now, go to a veterinary clinic. <a class="ov-link" href="units.html">Find a PFA unit</a>.</p>'
        + (s.partner.terms ? '<button type="button" class="ov-plus" data-act="terms" aria-expanded="false" aria-controls="ovTerms">Terms of this service</button><div class="ov-more" id="ovTerms" hidden>' + esc(s.partner.terms) + '</div>' : '')
        + contact() + testPanel();
    },
    details: function () {
      var f = S.form;
      var p = S.problems;
      var err = function (k) { return '<span class="ov-err" id="ovErr-' + k + '">' + esc(p[k] || '') + '</span>'; };
      return crumb() + steps(0) + '<div class="ov-two"><section><div class="ov-head"><p class="ov-kicker">Booking</p><h1>Tell us about the animal</h1><p class="ov-lede">A few details help the veterinarian understand why you are calling.</p></div>'
        + '<form id="ovForm" novalidate><div class="ov-part"><p id="ovAnimalLabel">Which animal needs care?</p><div class="ov-choices" role="radiogroup" aria-labelledby="ovAnimalLabel">'
        + ANIMALS.map(function (a) { return '<label class="ov-choice"><input type="radio" name="animal" value="' + a + '"' + (f.animal === a ? ' checked' : '') + '>' + a + '</label>'; }).join('') + '</div>'
        + '<div class="ov-field"' + (p.issue ? ' data-bad' : '') + '><label for="ovIssue">What is the issue?</label><textarea id="ovIssue" name="issue" maxlength="1500" aria-describedby="ovErr-issue" placeholder="The symptoms, when they started, and anything else the vet should know.">' + esc(f.issue) + '</textarea><small>Only the animal\u2019s condition. This is shared with ' + esc(partnerName()) + ', so leave your own details out of it.</small>' + err('issue') + '</div></div>'
        + '<div class="ov-part"><p>Your contact details</p><div class="ov-grid"><div class="ov-field"' + (p.name ? ' data-bad' : '') + '><label for="ovName">Full name</label><input id="ovName" name="name" autocomplete="name" maxlength="80" aria-describedby="ovErr-name" value="' + esc(f.name) + '">' + err('name') + '</div>'
        + '<div class="ov-field"' + (p.phone ? ' data-bad' : '') + '><label for="ovPhone">Mobile number</label><div class="ov-phone"><span>+91</span><input id="ovPhone" name="phone" autocomplete="tel-national" inputmode="numeric" maxlength="10" aria-describedby="ovErr-phone" value="' + esc(f.phone) + '"></div>' + err('phone') + '</div>'
        + '<div class="ov-field ov-field--wide"' + (p.email ? ' data-bad' : '') + '><label for="ovEmail">Email address <em>(optional)</em></label><input id="ovEmail" name="email" type="email" autocomplete="email" maxlength="120" aria-describedby="ovErr-email" value="' + esc(f.email) + '">' + err('email') + '</div></div>'
        + '<p class="ov-small" style="margin-top:14px">Your name, number and email stay with PFA. They are not given to ' + esc(partnerName()) + '.</p></div>'
        + '<label class="ov-check"><input type="checkbox" id="ovConsent" name="consent"' + (f.consent ? ' checked' : '') + '><span>I agree that PFA shares the animal type, the issue and the booking reference with ' + esc(partnerName()) + ' for this consultation. <a class="ov-link" href="privacy.html" target="_blank" rel="noopener">Privacy policy</a></span></label>' + err('consent')
        + '<p class="ov-err" role="alert">' + esc(S.error) + '</p><div class="ov-acts"><button type="submit" class="ov-btn"' + (S.busy ? ' disabled' : '') + '>' + (S.busy ? 'One moment' : 'Continue to payment') + '</button><button type="button" class="ov-text" data-act="home">Back</button></div></form>' + contact() + '</section>' + summary() + '</div>';
    },
    /* the partner's own page takes it from here */
    handover: function () {
      var b = S.booking;
      return crumb() + steps(1) + '<div class="ov-mid"><p class="ov-kicker">Payment and consultation</p><h1>Continue with ' + esc(partnerName()) + '</h1><p class="ov-lede">Your details are saved with PFA. Payment and the video consultation take place with ' + esc(partnerName()) + ', on its own page, which opens next. PFA charges nothing.</p>'
        + rows([['PFA reference', b.referralId], ['Animal', b.animal], ['Fee, paid to ' + partnerName(), price() || 'Shown by ' + partnerName()], ['PFA charges', rupees(0)]])
        + '<div class="ov-acts"><a class="ov-btn" href="' + esc(S.next && S.next.handover ? S.next.handover.url : '#') + '" target="_blank" rel="noopener" data-act="left">Continue to ' + esc(partnerName()) + '</a></div>'
        + '<p class="ov-note">' + esc(partnerName()) + ' looks after the appointment, the payment, any refund and its own support. This page will show your booking once ' + esc(partnerName()) + ' confirms it to PFA.</p>' + contact() + '</div>';
    },
    status: function () {
      var b = S.booking;
      var words = { initiated: 'Started', handed_over: 'Passed to ' + partnerName() + ', not yet confirmed', pending_payment: 'Waiting for payment', confirmed: 'Confirmed', in_progress: 'In progress', fulfilled: 'Completed', cancelled: 'Cancelled', refund_initiated: 'Refund started', refunded: 'Refunded', failed: 'Could not be booked' };
      var pay = { none: 'Not yet confirmed by ' + partnerName(), initiated: 'Started', paid: 'Paid to ' + partnerName(), failed: 'Did not go through', refund_initiated: 'Refund started', refunded: 'Refunded' };
      return crumb() + '<div class="ov-mid"><p class="ov-kicker">Your booking</p><h1>Where it stands</h1><p class="ov-lede">What ' + esc(partnerName()) + ' has confirmed to PFA so far.</p>'
        + rows([['PFA reference', b.referralId], ['Booking', words[b.status] || b.status], ['Payment', pay[b.payment.status] || b.payment.status], ['PFA charges', rupees(0)]])
        + (S.partner && S.partner.support ? '<p class="ov-note"><b>Help with the consultation, payment or a refund</b><br>' + esc(S.partner.support) + (S.partner.website ? ' <a class="ov-link" href="' + esc(S.partner.website) + '" target="_blank" rel="noopener">' + esc(partnerName()) + '</a>' : '') + '</p>' : '')
        + '<div class="ov-acts">' + button('Look again', 'refresh') + (S.service ? button('Book another consultation', 'restart', true) : '<a class="ov-btn ov-btn--light" href="units.html">Find help near you</a>') + '</div>' + contact() + '</div>';
    },
    /* booked here: the partner's checkout (or, in a trial, its stand-in) */
    pay: function () {
      var b = S.booking;
      var trial = b.sandbox;
      return crumb() + steps(1) + '<div class="ov-two"><section><div class="ov-head"><p class="ov-kicker">Payment</p><h1>Confirm your consultation</h1><p class="ov-lede">PFA does not charge for this service. The whole fee of ' + price() + ' is paid directly to ' + esc(partnerName()) + '.</p></div>'
        + '<div class="ov-part"><p>Your booking</p>' + rows([['PFA reference', b.referralId], ['Animal', b.animal], ['Name', b.name], ['Issue', b.issue]]) + '</div>'
        + '<p class="ov-err" role="alert">' + esc(S.error) + '</p><div class="ov-acts">'
        + (trial ? button('Pay ' + price() + ' (trial, no money moves)', 'pay') : '<a class="ov-btn" href="' + esc(S.next && S.next.payment && S.next.payment.url ? S.next.payment.url : '#') + '" data-act="left">Pay ' + price() + ' to ' + esc(partnerName()) + '</a>')
        + '</div>' + (trial ? '<p class="ov-small" style="margin-top:13px">A trial payment: no bank details are asked for and nothing is charged.</p>' : '<p class="ov-small" style="margin-top:13px">You pay on ' + esc(partnerName()) + '\u2019s secure page. PFA never sees your card or UPI details.</p>') + contact() + '</section>' + summary() + '</div>';
    },
    paying: function () { return crumb() + steps(1) + '<div class="ov-mid"><div class="ov-spin" aria-hidden="true"></div><p class="ov-kicker">Payment</p><h1>Checking the payment</h1><p class="ov-lede" role="status">Waiting for ' + esc(partnerName()) + ' to confirm. Keep this page open.</p></div>'; },
    payfail: function () {
      return crumb() + steps(1) + '<div class="ov-mid"><p class="ov-kicker">Payment</p><h1>The payment did not go through</h1><p class="ov-lede">' + esc(partnerName()) + ' could not confirm the payment, so the consultation is not booked. You can try again.</p>'
        + rows([['PFA reference', S.booking.referralId], ['Amount', price()], ['Status', 'Not confirmed']]) + '<div class="ov-acts">' + button('Try the payment again', 'topay') + '</div>' + contact() + '</div>';
    },
    paid: function () {
      var b = S.booking;
      return crumb() + steps(2) + '<div class="ov-mid"><p class="ov-kicker">Booking confirmed</p><h1>Payment received</h1><p class="ov-lede">' + esc(partnerName()) + ' has confirmed your payment. Next, you are connected to a veterinarian who is free.</p>'
        + rows([['PFA reference', b.referralId], ['Paid to ' + partnerName(), rupees(b.payment.amount || (S.service && S.service.price ? S.service.price.amount : 0))], ['PFA charges', rupees(0)], ['Animal', b.animal]])
        + '<div class="ov-acts">' + button('Connect to a vet', 'connect') + '</div><p class="ov-small" style="margin-top:14px">Keep the animal near you, and your camera and microphone ready.</p>' + contact() + '</div>';
    },
    connecting: function () {
      var note = (S.booking.fulfilment && S.booking.fulfilment.note) || 'Contacting a veterinarian who is free';
      return crumb() + steps(2) + '<div class="ov-mid"><div class="ov-spin" aria-hidden="true"></div><p class="ov-kicker">Your consultation</p><h1>Connecting you</h1><p class="ov-lede" role="status" id="ovWaitNote">' + esc(note) + '. Stay on this page.</p><p class="ov-small" style="margin-top:24px">Time waiting</p><p class="ov-clock" id="ovClock">00:00</p>'
        + '<p class="ov-note">Have the animal where the camera can see it. The call opens here as soon as the veterinarian joins. If nobody can join, ' + esc(partnerName()) + ' refunds the whole fee.</p>' + contact() + '</div>';
    },
    room: function () {
      var b = S.booking;
      var room = (b.fulfilment && b.fulfilment.room) || {};
      var inside = room.url
        ? '<iframe src="' + esc(room.url) + '" title="Video consultation with ' + esc(partnerName()) + '" allow="camera; microphone; fullscreen; display-capture; autoplay" referrerpolicy="no-referrer"></iframe>'
        : '<div class="ov-room__top"><span>Veterinarian: ' + esc(partnerName()) + '</span><span>Trial room</span></div><div class="ov-room__mid"><i aria-hidden="true">V</i><b>' + esc((b.fulfilment && b.fulfilment.vet) || 'Assigned veterinarian') + '</b><p>A stand-in for the video call. No camera or microphone is used.</p></div>'
          + '<div class="ov-room__bar"><button type="button" data-act="mute" aria-pressed="false">Mute</button><button type="button" data-act="camera" aria-pressed="false">Camera off</button><button type="button" data-act="end" data-end>End call</button></div>';
      return crumb() + steps(2) + '<div class="ov-call"><div class="ov-call__top"><div><p class="ov-kicker">Your consultation</p><h1>Video consultation</h1></div><p class="ov-status" role="status"><span class="ov-dot"></span>Connected <span id="ovClock" style="font-variant-numeric:tabular-nums">00:00</span></p></div>'
        + '<div class="ov-call__grid"><section class="ov-room" aria-label="Video consultation">' + inside + '</section><aside class="ov-side"><h3>Your booking</h3>' + rows([['Reference', b.referralId], ['Animal', b.animal], ['With', partnerName()]])
        + (room.url ? '<div class="ov-acts">' + button('I have finished', 'refresh', true) + '</div>' : '') + '<p class="ov-small" style="margin-top:14px">The call is between you and ' + esc(partnerName()) + '\u2019s veterinarian. PFA does not record or keep it.</p></aside></div>' + contact() + '</div>';
    },
    rejoin: function () {
      return crumb() + steps(2) + '<div class="ov-mid"><p class="ov-kicker">The call dropped</p><h1>Join again</h1><p class="ov-lede">The video call was cut off. You can go back to the same veterinarian on this booking, without paying again.</p>' + rows([['PFA reference', S.booking.referralId], ['To pay', rupees(0)]]) + '<div class="ov-acts">' + button('Rejoin the consultation', 'rejoin') + '</div>' + contact() + '</div>';
    },
    refund: function () {
      var b = S.booking;
      return crumb() + steps(2) + '<div class="ov-mid"><p class="ov-kicker">Consultation not held</p><h1>No vet could join</h1><p class="ov-lede">We are sorry that no veterinarian could be connected. ' + esc(partnerName()) + ' refunds the whole fee to the way you paid.</p>'
        + rows([['PFA reference', b.referralId], ['Refund', rupees(b.payment.amount || 0)], ['Refund status', b.payment.status === 'refunded' ? 'Refunded' : 'Started by ' + partnerName()]])
        + '<div class="ov-acts"><a class="ov-btn" href="units.html">Find help near you</a>' + button('Start again', 'restart', true) + '</div><p class="ov-small" style="margin-top:14px">How long a refund takes depends on your bank. ' + esc(partnerName()) + ' answers questions about it.</p>' + contact() + '</div>';
    },
    complete: function () {
      var b = S.booking;
      var doc = (b.fulfilment && b.fulfilment.documentUrl) || '';
      var get = doc.indexOf('sandbox:') === 0 ? button('Download the sample prescription', 'sample') : doc ? '<a class="ov-btn" href="' + esc(doc) + '" target="_blank" rel="noopener">Download the prescription</a>' : '';
      return crumb() + steps(3) + '<div class="ov-mid"><p class="ov-kicker">Consultation complete</p><h1>Your consultation is complete</h1><p class="ov-lede">' + (get ? 'Download the prescription from your veterinarian before you leave this page.' : 'If the veterinarian wrote a prescription, ' + esc(partnerName()) + ' sends it to you.') + '</p>'
        + (get ? '<div class="ov-acts">' + get + '</div>' : '') + rows([['PFA reference', b.referralId], ['Animal', b.animal], ['Paid to ' + partnerName(), rupees(b.payment.amount || 0)], ['PFA charges', rupees(0)]])
        + '<p class="ov-note"><b>The prescription is yours.</b> PFA keeps no copy of it, or of the video consultation.</p><div class="ov-acts">' + button('Book another consultation', 'restart', true) + '<a class="ov-text" href="index.html">Back to the home page</a></div>' + contact() + '</div>';
    }
  };

  function draw() {
    var flag = preview && S.service && S.service.preview ? '<p class="ov-flag" role="note">Trial view for PFA staff. Visitors cannot see this page until the partner is live. Nothing here is real or counted.</p>' : '';
    root.innerHTML = flag + (VIEWS[S.view] || VIEWS.loading)();
    if (window.PFA_CHROME && window.PFA_CHROME.measure) window.PFA_CHROME.measure();
  }
  function go(view, quiet) {
    clearInterval(timer); timer = null;
    S.view = view; S.error = '';
    /* a service that is off, and a trial, are not for search engines */
    var robots = document.getElementById('ovRobots');
    if (view === 'off' || preview) { if (!robots) { robots = document.createElement('meta'); robots.id = 'ovRobots'; robots.name = 'robots'; robots.content = 'noindex'; document.head.appendChild(robots); } } else if (robots) robots.parentNode.removeChild(robots);
    draw();
    if (!quiet) { try { window.scrollTo(0, 0); } catch (e) { /* no window to scroll */ } var h = root.querySelector('h1'); if (h) { h.setAttribute('tabindex', '-1'); try { h.focus({ preventScroll: true }); } catch (e2) { /* old browsers */ } } }
    if (view === 'connecting') wait();
    if (view === 'room') clock(true);
  }
  function clock(inRoom) {
    var start = Date.now();
    timer = setInterval(function () {
      var sec = Math.floor((Date.now() - start) / 1000);
      var el = document.getElementById('ovClock');
      if (el) el.textContent = ('0' + Math.floor(sec / 60)).slice(-2) + ':' + ('0' + (sec % 60)).slice(-2);
      if (inRoom && S.booking && S.booking.sandbox && S.scenario === 'drop' && !S.dropped && sec >= 7) { S.dropped = true; go('rejoin'); }
    }, 500);
  }

  /* ---- talking to PFA's record */
  function keepBooking() { if (S.booking && S.key && !S.booking.sandbox) keep('local', 'pfa:ov:booking', JSON.stringify({ id: S.booking.bookingId, key: S.key })); }
  function look() {
    return api('GET', 'bookings/' + encodeURIComponent(S.booking.bookingId) + '?key=' + encodeURIComponent(S.key)).then(function (j) {
      if (j.ok) { S.booking = j.booking; S.partner = j.partner || S.partner; }
      return j;
    });
  }
  function settle() {
    var b = S.booking;
    var f = (b.fulfilment && b.fulfilment.status) || '';
    if (b.status === 'fulfilled') return go('complete');
    if (b.status === 'refund_initiated' || b.status === 'refunded') return go('refund');
    if (b.status === 'in_progress' && (b.fulfilment.room || b.sandbox)) return go('room');
    if (b.model !== 'native' && !b.sandbox) return go('status');
    if (b.payment.status === 'failed') return go('payfail');
    if (b.payment.status === 'paid' && (f === 'connecting' || f === 'waiting')) return go(f === 'connecting' ? 'connecting' : 'paid');
    if (b.payment.status === 'paid') return go('paid');
    if (b.status === 'failed') { S.error = 'The booking could not be passed to ' + partnerName() + '. You have not been charged.'; return go('status'); }
    return go(b.sandbox || (S.next && S.next.payment) ? 'pay' : 'status');
  }
  function wait() {
    S.waitFrom = Date.now();
    var asking = false;
    timer = setInterval(function () {
      var sec = Math.floor((Date.now() - S.waitFrom) / 1000);
      var el = document.getElementById('ovClock');
      if (el) el.textContent = ('0' + Math.floor(sec / 60)).slice(-2) + ':' + ('0' + (sec % 60)).slice(-2);
      if (asking || sec % 2) return;
      asking = true;
      look().then(function () {
        asking = false;
        var b = S.booking;
        var note = document.getElementById('ovWaitNote');
        if (note && b.fulfilment && b.fulfilment.note) note.textContent = b.fulfilment.note + '. Stay on this page.';
        if (b.status === 'in_progress' || b.status === 'fulfilled' || b.status === 'refund_initiated' || b.status === 'refunded') settle();
      }, function () { asking = false; });
    }, 500);
  }
  function sandbox(step) {
    S.busy = true; draw();
    return api('POST', 'bookings/' + encodeURIComponent(S.booking.bookingId) + '/sandbox', { key: S.key, step: step }).then(function (j) {
      S.busy = false;
      if (j.ok) S.booking = j.booking; else S.error = j.message || 'That did not work. Try again.';
      return j;
    }, function () { S.busy = false; S.error = 'The connection dropped. Try again.'; return {}; });
  }
  function begin() {
    var v = visitor();
    return api('POST', 'referrals', { partnerId: S.service.partnerId, serviceId: S.service.serviceId, visitorId: v.visitorId, sessionId: v.sessionId, returning: v.returning, placement: from, sourcePage: document.referrer ? document.referrer.replace(/^https?:\/\/[^/]+\//, '').split(/[?#]/)[0].slice(0, 80) : '', width: window.innerWidth, preview: preview || undefined,
      campaign: qs.get('utm_campaign') || '', utm: { source: qs.get('utm_source') || '', medium: qs.get('utm_medium') || '', campaign: qs.get('utm_campaign') || '', term: qs.get('utm_term') || '', content: qs.get('utm_content') || '' } })
      .then(function (j) {
        if (!j.ok || !j.referralId) return false;
        S.referralId = j.referralId;
        return api('GET', 'availability?referralId=' + encodeURIComponent(S.referralId) + (preview ? '&scenario=' + encodeURIComponent(S.scenario) : '')).then(function (a) { S.avail = a.ok ? a : null; return true; }, function () { return true; });
      });
  }
  function submit() {
    var f = S.form;
    var p = {};
    if (f.issue.trim().length < 10) p.issue = 'Describe the issue in a sentence or two.';
    if (f.name.trim().length < 2) p.name = 'Enter your full name.';
    if (!/^[6-9]\d{9}$/.test(f.phone)) p.phone = 'Enter a 10-digit Indian mobile number.';
    if (f.email && !/^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(f.email.trim())) p.email = 'Check the email address.';
    if (!f.consent) p.consent = 'Your agreement is needed to share the animal\u2019s details with ' + partnerName() + '.';
    S.problems = p;
    if (Object.keys(p).length) { S.error = 'Some details need another look.'; draw(); var bad = root.querySelector('[data-bad] input,[data-bad] textarea') || document.getElementById('ovConsent'); if (bad) bad.focus(); return; }
    S.busy = true; S.error = ''; draw();
    api('POST', 'bookings', { referralId: S.referralId, animal: f.animal, issue: f.issue.trim(), name: f.name.trim(), phone: f.phone, email: f.email.trim(), consent: true, scenario: preview ? S.scenario : undefined, returnUrl: location.origin + location.pathname })
      .then(function (j) {
        S.busy = false;
        if (j.ok) {
          S.booking = j.booking; S.key = j.key; S.next = j.next || null; keepBooking();
          if (S.next && S.next.payment && S.next.payment.url) keep('session', 'pfa:ov:return', JSON.stringify({ id: S.booking.bookingId, key: S.key }));
          return go(S.next && S.next.handover ? 'handover' : 'pay');
        }
        if (j.problems) { S.problems = j.problems; S.error = j.message || 'Some details need another look.'; return draw(); }
        if (j.code === 'SERVICE_OFF') return go('off');
        S.error = j.message || 'That could not be saved. Try again.';
        draw();
      }, function () { S.busy = false; S.error = 'The connection dropped. Your details are still here: try again.'; draw(); });
  }
  function samplePdf() {
    var lines = ['SAMPLE CONSULTATION DOCUMENT', 'A TRIAL ONLY. NOT A VALID PRESCRIPTION.', 'PFA reference: ' + S.booking.referralId, 'Animal: ' + S.booking.animal, 'No diagnosis, medicine or dose has been given.', 'In the live service the treating veterinarian writes the prescription.'];
    var clean = function (s) { return s.replace(/([\\()])/g, '\\$1').replace(/[^\x20-\x7e]/g, ''); };
    var stream = 'BT /F1 13 Tf 50 780 Td 20 TL ' + lines.map(function (x, i) { return (i ? 'T* ' : '') + '(' + clean(x) + ') Tj'; }).join(' ') + ' ET';
    var objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream'];
    var out = '%PDF-1.4\n';
    var offsets = [];
    objs.forEach(function (o, i) { offsets.push(out.length); out += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'; });
    var x = out.length;
    out += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n' + offsets.map(function (o) { return ('0000000000' + o).slice(-10) + ' 00000 n \n'; }).join('') + 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + x + '\n%%EOF';
    var a = document.createElement('a');
    var url = URL.createObjectURL(new Blob([out], { type: 'application/pdf' }));
    a.href = url; a.download = S.booking.referralId + '-sample-prescription.pdf';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
  }
  function restart() {
    clearInterval(timer);
    keep('local', 'pfa:ov:booking', null);
    S.booking = null; S.key = ''; S.next = null; S.referralId = ''; S.problems = {}; S.started = false; S.dropped = false;
    if (!S.service) return go('off');
    go('loading');
    begin().then(function (ok) { go(ok ? 'home' : 'off'); }, function () { go('off'); });
  }

  /* ---- what the visitor does */
  var ACTS = {
    begin: function () { tell('service_selected'); go('details'); },
    home: function () { go('home'); },
    recheck: function () { S.busy = true; draw(); api('GET', 'availability?referralId=' + encodeURIComponent(S.referralId) + (preview ? '&scenario=' + encodeURIComponent(S.scenario) : '')).then(function (a) { S.busy = false; S.avail = a.ok ? a : S.avail; draw(); }, function () { S.busy = false; draw(); }); },
    terms: function (el) { var box = document.getElementById('ovTerms'); var open = el.getAttribute('aria-expanded') !== 'true'; el.setAttribute('aria-expanded', String(open)); if (box) box.hidden = !open; },
    left: function () { tell('payment_initiated'); setTimeout(function () { if (S.view === 'handover') go('status'); }, 600); },
    refresh: function () { S.busy = true; draw(); look().then(function () { S.busy = false; settle(); }, function () { S.busy = false; draw(); }); },
    topay: function () { go('pay'); },
    pay: function () { go('paying'); sandbox('pay').then(function () { setTimeout(function () { if (S.booking.payment.status === 'paid') go('paid'); else go('payfail'); }, 900); }); },
    connect: function () { (S.booking.sandbox ? sandbox('connect') : look()).then(function () { go('connecting'); }); },
    end: function () { sandbox('end').then(function () { settle(); }); },
    rejoin: function () { go('room'); },
    mute: function (el) { var on = el.getAttribute('aria-pressed') !== 'true'; el.setAttribute('aria-pressed', String(on)); el.textContent = on ? 'Unmute' : 'Mute'; },
    camera: function (el) { var on = el.getAttribute('aria-pressed') !== 'true'; el.setAttribute('aria-pressed', String(on)); el.textContent = on ? 'Camera on' : 'Camera off'; },
    sample: samplePdf,
    restart: restart,
    example: function () { S.form = { animal: 'Dog', issue: 'My dog has been unusually tired and is eating less than usual.', name: 'Aarav Sharma', phone: '9876543210', email: '', consent: true }; if (S.view === 'home') { tell('service_selected'); go('details'); } else draw(); }
  };
  root.addEventListener('click', function (event) {
    var el = event.target.closest ? event.target.closest('[data-act]') : null;
    if (!el || !root.contains(el)) return;
    var act = ACTS[el.getAttribute('data-act')];
    if (!act) return;
    if (el.tagName !== 'A') event.preventDefault();
    act(el);
  });
  root.addEventListener('input', function (event) {
    var t = event.target;
    if (!t || !t.name || !(t.name in S.form)) return;
    if (!S.started) { S.started = true; tell('booking_initiated'); }
    if (t.name === 'phone') { var digits = t.value.replace(/\D/g, '').slice(0, 10); if (digits !== t.value) t.value = digits; S.form.phone = digits; } else S.form[t.name] = t.type === 'checkbox' ? t.checked : t.value;
    if (t.name === 'animal') { var sum = root.querySelector('.ov-sum'); if (sum) sum.outerHTML = summary(); }
  });
  root.addEventListener('change', function (event) {
    var t = event.target;
    if (t && t.id === 'ovScenario') S.scenario = t.value;
    if (t && t.name === 'consent') S.form.consent = t.checked;
    if (t && t.name === 'animal') { S.form.animal = t.value; var sum = root.querySelector('.ov-sum'); if (sum) sum.outerHTML = summary(); }
  });
  root.addEventListener('submit', function (event) { if (event.target && event.target.id === 'ovForm') { event.preventDefault(); submit(); } });

  /* ---- the start: is the service open, and is there a booking to come back to */
  function resume(b) {
    S.booking = { bookingId: b.id }; S.key = b.key;
    return look().then(function (j) { if (!j.ok) { keep('local', 'pfa:ov:booking', null); S.booking = null; S.key = ''; return false; } return true; }, function () { S.booking = null; return false; });
  }
  function boot() {
    api('GET', 'partners/services?page=' + PAGE + (preview ? '&preview=' + encodeURIComponent(preview) : '')).then(function (j) {
      S.service = j.ok && j.services && j.services.length ? j.services[0] : null;
      var back = null;
      try { back = JSON.parse(kept('session', 'pfa:ov:return') || 'null'); } catch (e) { back = null; }
      var again = back || (preview ? null : saved());
      keep('session', 'pfa:ov:return', null);
      /* a booking made earlier opens whether or not the service is still on */
      var first = again ? resume(again) : Promise.resolve(false);
      return first.then(function (has) {
        if (has && !(S.booking.status === 'fulfilled' && !back)) return settle();
        S.booking = null; S.key = '';
        if (!S.service) return go('off', true);
        var v = visitor();
        if (from !== 'page') api('POST', 'track', { partnerId: S.service.partnerId, serviceId: S.service.serviceId, kind: 'click', placement: from, visitorId: v.visitorId, preview: preview || undefined }).catch(function () {});
        return begin().then(function (ok) { go(ok ? 'home' : 'off', true); });
      });
    }).catch(function () { go('off', true); });
  }
  draw();
  boot();
})();
