/* The unit portal (unit-portal/index.html), owner 29 Nov 2026: each PFA
   unit signs in to its own intake diary, animals, care and follow-ups,
   money and weekly report. Every call goes to /api/unit/* with the person's
   Firebase ID token; the server decides what their role may see and do
   (lib/unit-auth.js), the page only leaves out what would be refused.

   Signing in is Firebase Auth's own email and password sign-in (REST, so
   the page loads no SDK). A setup link from the welcome email opens this
   page at #setup=<token>: the person sets a password and is signed in.

   Photographs are read for when and where they were taken before they are
   shrunk for sending (assets/unit-exif.js), and what they say fills the
   diary entry: the time, the place (with its address looked up from the
   position), and any caption a GPS camera app wrote. */
(function () {
  'use strict';

  var KEY = window.PFA_FIREBASE_API_KEY || '';
  var SESSION = 'pfaUnitSession';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  var S = { session: null, me: null, unit: null, choices: null, screen: 'today', open: null, photoCache: {} };

  /* ---- small helpers ---------------------------------------------------- */
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function save(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* private mode */ } }
  function load(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (_) { return null; } }
  function cap(s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); }
  /* paise to rupees, no thousands separators (owner's rule) */
  function rs(p) { var r = Math.round(Number(p) || 0) / 100; return '₹' + (r % 1 ? r.toFixed(2) : String(r)); }
  var IST = { timeZone: 'Asia/Kolkata' };
  function when(iso) {
    var t = Date.parse(iso); if (!isFinite(t)) return '';
    return new Date(t).toLocaleString('en-IN', Object.assign({ day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }, IST)).replace(/\b(am|pm)\b/i, function (m) { return m.toLowerCase(); });
  }
  function day(iso) {
    var t = Date.parse(String(iso || '').length === 10 ? iso + 'T12:00:00+05:30' : iso); if (!isFinite(t)) return '';
    return new Date(t).toLocaleDateString('en-IN', Object.assign({ day: 'numeric', month: 'short', year: 'numeric' }, IST));
  }
  function todayIso() { return new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10); }
  function nowLocal() { return new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 16); }
  function isoToLocal(iso) { var t = Date.parse(iso); return isFinite(t) ? new Date(t + 5.5 * 3600e3).toISOString().slice(0, 16) : ''; }
  function localToIso(v) { var t = Date.parse(String(v || '') + ':00+05:30'); return isFinite(t) ? new Date(t).toISOString() : ''; }
  function addDays(iso, n) { return new Date(Date.parse(iso + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10); }
  function can(need) { var r = S.me && S.me.role; return need === 'read' ? Boolean(r) : need === 'write' ? r === 'lead' || r === 'staff' : r === 'lead'; }
  function label(map, k) { return (map && map[k]) || cap(k); }
  /* an entry's headline: Dog (4): road accident. Only the first letter of the reason is lowered, so ABC stays ABC */
  function headline(i) { var r = label(S.choices.reasons, i.reason); return cap(i.speciesOther || i.species) + (i.count > 1 ? ' (' + i.count + ')' : '') + (i.name ? ' "' + i.name + '"' : '') + ': ' + r.charAt(0).toLowerCase() + r.slice(1); }
  function lc1(t) { t = String(t || ''); return t.charAt(0).toLowerCase() + t.slice(1); }
  function idSpan(id) { return '<span class="id">' + esc(id) + '</span>'; }
  function animalName(a) { return a.name ? a.name + ' (' + a.species + ')' : cap(a.species) + ' ' + a.id; }

  var toastTimer = 0;
  function toast(text) {
    var t = $('#upToast'); t.textContent = text; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.hidden = true; }, 4200);
  }
  function msg(form, text, ok) {
    var m = $('.up-msg', form); if (!m) return;
    m.textContent = text || ''; m.hidden = !text; m.classList.toggle('ok', Boolean(ok));
    if (text) m.scrollIntoView({ block: 'nearest' });
  }
  function busy(btn, on, text) {
    if (!btn) return;
    if (on) { btn.dataset.was = btn.textContent; btn.textContent = text || 'Saving'; btn.disabled = true; }
    else { btn.textContent = btn.dataset.was || btn.textContent; btn.disabled = false; }
  }

  /* ---- signing in --------------------------------------------------------- */
  function authError(code) {
    code = String(code || '');
    if (/INVALID_LOGIN|EMAIL_NOT_FOUND|INVALID_PASSWORD|INVALID_EMAIL/.test(code)) return 'That email and password do not match. If you have not set a password yet, use the link below.';
    if (/TOO_MANY/.test(code)) return 'Too many tries. Wait a few minutes, or set a new password with the link below.';
    if (/USER_DISABLED/.test(code)) return 'This account is switched off. Ask your unit lead or PFA headquarters.';
    return 'Signing in did not work just now. Check your connection and try again.';
  }
  function keepSession(s) { S.session = s; if (s && s.keep) save(SESSION, s); else save(SESSION, null); }
  function signIn(email, password, keep) {
    return fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + encodeURIComponent(KEY), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email, password: password, returnSecureToken: true })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.idToken) throw new Error(authError(j.error && j.error.message));
      keepSession({ idToken: j.idToken, refresh: j.refreshToken, exp: Date.now() + (Number(j.expiresIn) || 3600) * 1000, email: email, keep: keep });
    });
  }
  function freshToken(force) {
    var s = S.session;
    if (!s) return Promise.reject(new Error('signed-out'));
    if (!force && s.exp > Date.now() + 90000) return Promise.resolve(s.idToken);
    return fetch('https://securetoken.googleapis.com/v1/token?key=' + encodeURIComponent(KEY), {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(s.refresh)
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.id_token) throw new Error('signed-out');
      keepSession(Object.assign({}, s, { idToken: j.id_token, refresh: j.refresh_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 }));
      return j.id_token;
    });
  }
  function signOut(why) {
    keepSession(null); S.me = null; S.unit = null;
    $('#upApp').hidden = true; $('#upSignOut').hidden = true; $('#upUnitName').textContent = 'Unit portal';
    shut(); door('signin');
    if (why) msg($('#upSignInForm'), why);
  }

  /* every call to the portal's API, signed */
  function api(view, body, opt) {
    var o = opt || {};
    return freshToken(o.retried).then(function (token) {
      var url = o.path || (body ? '/api/unit/portal' : '/api/unit/portal?' + view);
      return fetch(url, {
        method: body ? 'POST' : 'GET', cache: 'no-store',
        headers: Object.assign({ Authorization: 'Bearer ' + token }, body ? { 'Content-Type': 'application/json' } : {}),
        body: body ? JSON.stringify(body) : undefined
      });
    }, function () { signOut(); throw new Error('Signed out.'); }).then(function (r) {
      if (r.status === 401 && !o.retried) return api(view, body, Object.assign({}, o, { retried: true }));
      if (o.raw) { if (!r.ok) throw new Error('That could not be fetched.'); return r; }
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.status === 401) { signOut('Your sign-in has ended. Sign in again.'); throw new Error('Signed out.'); }
        if (!r.ok || j.ok === false) throw new Error(j.message || 'That did not go through. Try again.');
        return j;
      });
    }, function (e) {
      if (e && /Signed out/.test(e.message)) throw e;
      throw new Error(navigator.onLine === false ? 'No connection. Nothing is lost: try again when you have signal.' : (e && e.message) || 'That did not go through.');
    });
  }

  /* ---- the door ---------------------------------------------------------- */
  function door(which) {
    $('#upDoor').hidden = false; $('#upApp').hidden = true;
    ['signin', 'forgot', 'setup'].forEach(function (k) { $('#up' + { signin: 'SignIn', forgot: 'Forgot', setup: 'Setup' }[k]).hidden = k !== which; });
    var f = $('#up' + { signin: 'SignIn', forgot: 'Forgot', setup: 'Setup' }[which] + ' input');
    if (f && window.innerWidth > 700) f.focus();
  }
  function wireDoor() {
    $('#upForgotOpen').addEventListener('click', function () {
      var e = $('#upSignInForm').email.value; door('forgot'); if (e) $('#upForgotForm').email.value = e;
    });
    $$('[data-door]').forEach(function (b) { b.addEventListener('click', function () { door(b.dataset.door); }); });
    $('#upSignInForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var f = ev.target, btn = $('button[type=submit]', f);
      var email = f.email.value.trim().toLowerCase(), pw = f.password.value;
      if (!email || !pw) return msg(f, 'Give your email and password.');
      msg(f, ''); busy(btn, true, 'Signing in');
      signIn(email, pw, f.keep.checked).then(start).catch(function (e) { msg(f, e.message); }).then(function () { busy(btn, false); });
    });
    $('#upForgotForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var f = ev.target, btn = $('button[type=submit]', f), email = f.email.value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return msg(f, 'Give the whole email address.');
      busy(btn, true, 'Sending');
      fetch('/api/unit/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'forgot', email: email }) })
        .then(function (r) { return r.json(); }).then(function (j) { msg(f, j.message || 'Check your inbox.', j.ok); })
        .catch(function () { msg(f, 'That could not be sent just now. Try again.'); }).then(function () { busy(btn, false); });
    });
    $('#upSetupForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var f = ev.target, btn = $('button[type=submit]', f);
      var pw = f.password.value, again = f.again.value;
      if (pw.length < 10) return msg(f, 'Use at least 10 characters.');
      if (pw !== again) return msg(f, 'The two passwords are not the same.');
      busy(btn, true, 'Setting');
      fetch('/api/unit/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'setup', token: S.setupToken, password: pw }) })
        .then(function (r) { return r.json().then(function (j) { if (!r.ok || !j.ok) throw new Error(j.message || 'That did not work.'); return j; }); })
        .then(function (j) { history.replaceState(null, '', location.pathname); return signIn(j.email, pw, true); })
        .then(function () { toast('Password set. Welcome.'); return start(); })
        .catch(function (e) { msg(f, e.message); }).then(function () { busy(btn, false); });
    });
    $('#upSignOut').addEventListener('click', function () { signOut(); });
  }
  function openSetup(token) {
    S.setupToken = token;
    door('setup');
    $('#upSetupFor').textContent = 'Checking the link.';
    fetch('/api/unit/setup?token=' + encodeURIComponent(token), { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.ok) {
        door('signin');
        msg($('#upSignInForm'), (j.message || 'This link has expired or has been used.') + ' Ask for a new one with the link below.');
        history.replaceState(null, '', location.pathname);
        return;
      }
      $('#upSetupFor').textContent = 'For ' + j.email + (j.unitName ? ', ' + j.unitName : '') + '. Choose a password to sign in with from now on.';
      var u = document.createElement('input'); u.type = 'email'; u.name = 'username'; u.autocomplete = 'username'; u.value = j.email; u.hidden = true;
      $('#upSetupForm').prepend(u);
    }).catch(function () { $('#upSetupFor').textContent = 'The link could not be checked just now. Reload the page to try again.'; });
  }

  /* ---- signed in ------------------------------------------------------------ */
  function start() {
    return api('view=me').then(function (j) {
      S.me = j.me; S.unit = j.unit; S.choices = j.choices;
      $('#upDoor').hidden = true; $('#upApp').hidden = false; $('#upSignOut').hidden = false;
      $('#upUnitName').textContent = j.unit.name + ' · ' + j.me.roleLabel;
      $$('.up-nav [data-need]').forEach(function (b) { b.hidden = !can(b.dataset.need); });
      go(S.screen || 'today');
    }).catch(function (e) {
      if (/Signed out/.test(e.message)) return;
      signOut(e.message);
    });
  }
  function go(screen) {
    S.screen = screen;
    $$('.up-nav button').forEach(function (b) { if (b.dataset.go === screen) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    var main = $('#upMain');
    main.innerHTML = '<p class="up-load">Loading</p>';
    (SCREENS[screen] || SCREENS.today)(main);
    window.scrollTo(0, 0);
  }
  function fail(main, e) { main.innerHTML = '<div class="up-empty">' + esc(e.message) + '<div><button class="up-btn alt small" type="button" data-retry>Try again</button></div></div>'; $('[data-retry]', main).onclick = function () { go(S.screen); }; }

  /* ---- the sheet: forms and records over the screen ------------------------- */
  var lastFocus = null;
  function sheet(title, html, after) {
    lastFocus = document.activeElement;
    $('#upSheetTitle').textContent = title;
    var body = $('#upSheetBody'); body.innerHTML = html; body.scrollTop = 0;
    $('#upSheet').hidden = false; document.body.style.overflow = 'hidden';
    if (after) after(body);
    $('#upSheetShut').focus();
    return body;
  }
  function shut() { $('#upSheet').hidden = true; document.body.style.overflow = ''; if (lastFocus && lastFocus.focus) try { lastFocus.focus(); } catch (_) { /* gone */ } }
  function wireSheet() {
    $('#upSheetShut').addEventListener('click', shut);
    $('#upSheet').addEventListener('click', function (e) { if (e.target === e.currentTarget) shut(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('#upSheet').hidden) shut(); });
  }

  /* + expanders: more only when asked for */
  function more(text, inner, note) {
    return '<button class="up-more" type="button" aria-expanded="false">' + esc(text) + (note ? '<small>' + esc(note) + '</small>' : '') + '</button><div class="up-more-body" hidden>' + inner + '</div>';
  }
  function wireMore(root) {
    $$('.up-more', root).forEach(function (b) {
      b.addEventListener('click', function () { var open = b.getAttribute('aria-expanded') !== 'true'; b.setAttribute('aria-expanded', String(open)); b.nextElementSibling.hidden = !open; });
    });
  }
  function field(lbl, input) { return '<label class="up-field"><span>' + esc(lbl) + '</span>' + input + '</label>'; }
  function select(name, map, value, blank) {
    var opts = (blank ? '<option value="">' + esc(blank) + '</option>' : '');
    var keys = Array.isArray(map) ? map : Object.keys(map);
    keys.forEach(function (k) { opts += '<option value="' + esc(k) + '"' + (k === value ? ' selected' : '') + '>' + esc(Array.isArray(map) ? cap(k) : map[k]) + '</option>'; });
    return '<select name="' + name + '">' + opts + '</select>';
  }
  function chips(name, list, value) {
    return '<div class="up-chips" data-chips="' + name + '">' + list.map(function (k) {
      var key = Array.isArray(k) ? k[0] : k, text = Array.isArray(k) ? k[1] : k;
      return '<button type="button" data-v="' + esc(key) + '" aria-pressed="' + (key === value) + '">' + esc(text) + '</button>';
    }).join('') + '</div><input type="hidden" name="' + name + '" value="' + esc(value || '') + '">';
  }
  function wireChips(root, onPick) {
    $$('[data-chips]', root).forEach(function (box) {
      box.addEventListener('click', function (e) {
        var b = e.target.closest('button'); if (!b) return;
        $$('button', box).forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
        box.nextElementSibling.value = b.dataset.v;
        if (onPick) onPick(box.dataset.chips, b.dataset.v);
      });
    });
  }
  function formData(form) {
    var o = {};
    $$('input,select,textarea', form).forEach(function (el) {
      if (!el.name || el.type === 'file') return;
      o[el.name] = el.type === 'checkbox' ? el.checked : el.value;
    });
    return o;
  }

  /* a photograph from the unit's private store, read with the person's token */
  function photoUrl(id) {
    if (S.photoCache[id]) return Promise.resolve(S.photoCache[id]);
    return api('', null, { path: '/api/unit/photo?id=' + encodeURIComponent(id), raw: true })
      .then(function (r) { return r.blob(); }).then(function (b) { var u = URL.createObjectURL(b); S.photoCache[id] = u; return u; });
  }
  function paintPhotos(root) {
    $$('img[data-photo]', root).forEach(function (img) {
      photoUrl(img.dataset.photo).then(function (u) { img.src = u; }).catch(function () { img.alt = 'Photo could not load'; });
    });
  }

  /* ---- screens --------------------------------------------------------------- */
  var SCREENS = {};

  SCREENS.today = function (main) {
    api('view=dashboard').then(function (d) {
      var c = d.counts;
      var h = '<div class="up-head"><h1>Today</h1><p>' + esc(day(d.today)) + '. ' + esc(S.unit.name) + '.</p></div>';
      if (can('write')) h += '<div class="up-row" style="margin:0 0 16px"><button class="up-btn" type="button" data-act="intake">Add to the diary</button><button class="up-btn alt" type="button" data-act="care">Record care</button></div>';
      h += '<div class="up-stats">'
        + stat(c.inCare, 'animals in care') + stat(c.intakesWeek, 'rescued or caught in the last 7 days')
        + stat(c.overdue, 'follow-ups overdue', c.overdue > 0) + stat(c.dueToday, 'follow-ups due today') + '</div>';
      if (c.quiet) h += '<div class="up-block"><b>' + c.quiet + (c.quiet === 1 ? ' animal' : ' animals') + ' in care with nothing written for 10 days.</b> <span style="color:var(--muted)">Worth a look and a note.</span> <button class="up-link" type="button" data-go2="animals">See them</button></div>';
      h += '<h2 style="margin:22px 0 10px">Follow-ups this week</h2>' + (d.followUps.length ? '<ul class="up-list">' + d.followUps.map(fuRow).join('') + '</ul>' : '<p class="up-empty">Nothing due this week.</p>');
      h += '<h2 style="margin:22px 0 10px">Latest in the diary</h2>' + (d.recent.length ? '<ul class="up-list">' + d.recent.map(function (i) {
        return '<li><button class="up-item" type="button" data-intake="' + esc(i.id) + '"><div class="up-item-main"><div class="up-item-title">' + esc(headline(i)) + '</div><div class="up-item-sub">' + esc(when(i.at)) + (i.place ? ', ' + esc(i.place) : '') + '</div></div><div class="up-item-side">' + idSpan(i.id) + '</div></button></li>';
      }).join('') + '</ul>' : '<div class="up-empty">The diary is empty. Every rescue or capture goes in it, with a photo if there is one.</div>');
      if (d.money) {
        h += '<h2 style="margin:22px 0 10px">Money this month</h2><div class="up-money"><div><span>Received</span><b class="in">' + rs(d.money.received) + '</b></div><div><span>Spent</span><b class="out">' + rs(d.money.spent) + '</b></div><div><span>Balance</span><b>' + rs(d.money.balance) + '</b></div></div>';
      }
      main.innerHTML = h;
      wireToday(main);
    }).catch(function (e) { fail(main, e); });
  };
  function stat(n, text, warn) { return '<div class="up-stat' + (warn ? ' warn' : '') + '"><b>' + esc(n) + '</b><span>' + esc(text) + '</span></div>'; }
  function fuRow(f) {
    var tag = f.overdue ? '<span class="tag warn">Overdue</span>' : f.today ? '<span class="tag due">Today</span>' : '<span class="tag">' + esc(day(f.due)) + '</span>';
    return '<li><button class="up-item" type="button" data-fu="' + esc(f.id) + '" data-animal="' + esc(f.animalId) + '"><div class="up-item-main"><div class="up-item-title">' + esc(f.what) + '</div><div class="up-item-sub">' + esc(f.animal) + ', ' + idSpan(f.animalId) + (f.overdue ? '. Was due ' + esc(day(f.due)) : '') + '</div></div><div class="up-item-side">' + tag + '</div></button></li>';
  }
  function wireToday(main) {
    main.onclick = function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.dataset.act === 'intake') return intakeForm();
      if (b.dataset.act === 'care') return careForm({});
      if (b.dataset.go2) return go(b.dataset.go2);
      if (b.dataset.intake) return intakeView(b.dataset.intake);
      if (b.dataset.fu) return followUpSheet(b.dataset.fu, b.dataset.animal, b.querySelector('.up-item-title').textContent);
    };
  }

  /* the diary */
  SCREENS.diary = function (main) {
    var range = S.diaryRange || 'month';
    var q = S.diaryQ || '';
    var from = range === 'week' ? addDays(todayIso(), -6) : range === 'month' ? todayIso().slice(0, 8) + '01' : '';
    api('view=intake&q=' + encodeURIComponent(q) + (from ? '&from=' + from : '')).then(function (d) {
      var h = '<div class="up-head"><h1>Intake diary</h1>' + (can('write') ? '<button class="up-fab" type="button" data-act="intake">Add to the diary</button>' : '') + '<p>Every animal rescued or caught: when, where, and why.</p></div>';
      h += '<div class="up-tools"><label class="up-field"><span>Search</span><input type="search" name="q" value="' + esc(q) + '" placeholder="Animal, place, rescuer, number"></label>'
        + '<div class="up-field"><span>Showing</span><div class="up-seg" role="group">' + [['week', 'Last 7 days'], ['month', 'This month'], ['all', 'All']].map(function (r) { return '<button type="button" data-range="' + r[0] + '" aria-pressed="' + (r[0] === range) + '">' + r[1] + '</button>'; }).join('') + '</div></div></div>';
      h += d.rows.length ? '<p class="up-hint" style="margin:0 0 8px">' + d.total + (d.total === 1 ? ' entry' : ' entries') + (d.total > d.rows.length ? ', the latest ' + d.rows.length + ' shown' : '') + '</p><ul class="up-list">' + d.rows.map(intakeRow).join('') + '</ul>'
        : '<div class="up-empty">' + (q ? 'Nothing in the diary matches that.' : 'Nothing in the diary for this time.') + '</div>';
      main.innerHTML = h;
      paintPhotos(main);
      main.onclick = function (e) {
        var b = e.target.closest('button'); if (!b) return;
        if (b.dataset.act === 'intake') return intakeForm();
        if (b.dataset.range) { S.diaryRange = b.dataset.range; return go('diary'); }
        if (b.dataset.intake) return intakeView(b.dataset.intake);
      };
      var t = 0;
      $('input[name=q]', main).addEventListener('input', function (e) { clearTimeout(t); t = setTimeout(function () { S.diaryQ = e.target.value.trim(); go('diary'); }, 500); });
    }).catch(function (e) { fail(main, e); });
  };
  function intakeRow(i) {
    var p = i.place || {};
    return '<li><button class="up-item" type="button" data-intake="' + esc(i.id) + '">' + (i.photos && i.photos[0] ? '<img class="up-thumb" alt="" data-photo="' + esc(i.photos[0]) + '">' : '')
      + '<div class="up-item-main"><div class="up-item-title">' + esc(headline(i)) + '</div>'
      + '<div class="up-item-sub">' + esc(when(i.at)) + (p.landmark || p.text || p.city ? ', ' + esc(p.landmark || p.text || p.city) : '') + '</div></div><div class="up-item-side">' + idSpan(i.id) + '</div></button></li>';
  }

  /* one diary entry */
  function intakeView(id) {
    sheet('Diary entry', '<p class="up-load">Loading</p>');
    api('view=intake&q=' + encodeURIComponent(id)).then(function (d) {
      var i = d.rows.filter(function (r) { return r.id === id; })[0];
      if (!i) throw new Error('That entry is not in the diary.');
      var p = i.place || {}, by = i.by || {};
      var where = [p.text, p.landmark, [p.city, p.district, p.state].filter(Boolean).join(', '), p.pincode].filter(Boolean).join('; ');
      var h = (i.photos && i.photos.length ? '<div class="up-gallery">' + i.photos.map(function (ph) { return '<img alt="Photo ' + esc(ph) + '" data-photo="' + esc(ph) + '">'; }).join('') + '</div>' : '')
        + '<h3 style="margin:0 0 12px">' + esc((i.count > 1 ? i.count + ' ' : '') + cap(i.speciesOther || i.species)) + (i.name ? ' "' + esc(i.name) + '"' : '') + '</h3><dl class="up-dl">'
        + dd('Number', i.id) + dd('When', when(i.at) + (i.atSource === 'photo' ? ' (from the photo)' : i.atSource === 'filename' ? ' (from the photo’s file name)' : ''))
        + dd('Why', label(S.choices.reasons, i.reason)) + dd('Where', where) + (p.lat != null ? dd('Position', p.lat + ', ' + p.lng + (p.source === 'photo' ? ' (from the photo)' : p.source === 'device' ? ' (from the phone)' : '')) : '')
        + dd('Sex and age', cap(i.sex) + ', ' + i.age) + dd('Colour and marks', [i.colour, i.marks].filter(Boolean).join('; ')) + dd('Condition', i.condition)
        + dd('Rescued by', by.rescuer) + dd('Reported by', [by.caller, by.callerPhone, label(S.choices.via, by.via)].filter(Boolean).join(', ')) + dd('Notes', i.notes)
        + dd('Written by', (i.createdBy && (i.createdBy.name || i.createdBy.email)) + ', ' + when(i.createdAt)) + '</dl>'
        + '<div class="up-actions">' + (i.animalId ? '<button class="up-btn" type="button" data-animal="' + esc(i.animalId) + '">Open the animal</button>' : '')
        + (p.lat != null ? '<a class="up-btn alt" href="https://www.google.com/maps?q=' + p.lat + ',' + p.lng + '" target="_blank" rel="noopener">See on a map</a>' : '')
        + (can('write') ? '<button class="up-btn alt" type="button" data-edit>Edit</button>' : '') + '</div>';
      var body = sheet('Diary entry', h);
      paintPhotos(body);
      body.onclick = function (e) {
        var b = e.target.closest('button'); if (!b) return;
        if (b.dataset.animal) return animalView(b.dataset.animal);
        if ('edit' in b.dataset) return intakeForm(i);
      };
    }).catch(function (e) { sheet('Diary entry', '<div class="up-msg">' + esc(e.message) + '</div>'); });
  }
  function dd(k, v) { return v ? '<dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd>' : ''; }

  /* ---- the intake form ---------------------------------------------------------- */
  var SPECIES_FIRST = ['dog', 'cat', 'cow', 'calf', 'bull', 'buffalo', 'donkey', 'bird', 'monkey', 'goat'];
  function intakeForm(edit) {
    var C = S.choices;
    var draftKey = 'upDraft:' + S.unit.slug;
    var draft = edit ? null : load(draftKey);
    var v = edit ? Object.assign({}, edit, edit.by || {}, { place: edit.place || {}, photoList: (edit.photos || []).map(function (id) { return { id: id }; }) }) : (draft || {});
    v.place = v.place || {};
    var others = C.species.filter(function (s) { return SPECIES_FIRST.indexOf(s) < 0; });
    var species = v.species || '';
    var h = '<form novalidate>'
      + (draft && draft.savedAt ? '<p class="up-msg ok">Your unsaved entry from ' + esc(when(draft.savedAt)) + ' is back. <button class="up-link" type="button" data-fresh>Start afresh</button></p>' : '')
      + '<div class="up-step"><h3>Photos first: when and where they were taken is read from them</h3>'
      + '<label class="up-pick"><i class="ic ic-camera" aria-hidden="true"></i><span>Take or choose photos</span><input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" multiple data-files></label>'
      + '<div class="up-photos" data-photos></div><div data-found></div></div>'
      + '<div class="up-step"><h3>The animal</h3>' + chips('species', SPECIES_FIRST, SPECIES_FIRST.indexOf(species) >= 0 ? species : '')
      + field('Or another kind', select('speciesMore', others, others.indexOf(species) >= 0 ? species : '', 'Another kind'))
      + '<div data-other' + (/other/.test(species) ? '' : ' hidden') + '>' + field('Which animal', '<input name="speciesOther" value="' + esc(v.speciesOther || '') + '" maxlength="60">') + '</div>'
      + '<div class="up-two">' + field('Why', select('reason', C.reasons, v.reason || 'injured')) + field('How many', '<input name="count" type="number" min="1" max="50" inputmode="numeric" value="' + esc(v.count || 1) + '">') + '</div></div>'
      + '<div class="up-step"><h3>When</h3>' + field('Rescued or caught at', '<input name="at" type="datetime-local" value="' + esc(v.at ? isoToLocal(v.at) : nowLocal()) + '" max="' + nowLocal() + '">')
      + '<input type="hidden" name="atSource" value="' + esc(v.atSource || 'typed') + '"></div>'
      + '<div class="up-step"><h3>Where</h3>'
      + '<button class="up-btn alt small" type="button" data-here style="margin:0 0 12px"><i class="ic ic-pin" aria-hidden="true"></i>Use where I am now</button>'
      + field('Address or area', '<textarea name="placeText" rows="2" maxlength="300" placeholder="Street, area, town">' + esc(v.place.text || '') + '</textarea>')
      + '<div class="up-two">' + field('Landmark', '<input name="landmark" maxlength="120" value="' + esc(v.place.landmark || '') + '">') + field('PIN code', '<input name="pincode" inputmode="numeric" maxlength="6" value="' + esc(v.place.pincode || '') + '">') + '</div>'
      + '<input type="hidden" name="lat" value="' + esc(v.place.lat == null ? '' : v.place.lat) + '"><input type="hidden" name="lng" value="' + esc(v.place.lng == null ? '' : v.place.lng) + '">'
      + '<input type="hidden" name="city" value="' + esc(v.place.city || '') + '"><input type="hidden" name="district" value="' + esc(v.place.district || '') + '"><input type="hidden" name="state" value="' + esc(v.place.state || '') + '"><input type="hidden" name="placeSource" value="' + esc(v.place.source || 'typed') + '">'
      + '<p class="up-hint" data-pos>' + (v.place.lat != null ? 'Position ' + esc(v.place.lat) + ', ' + esc(v.place.lng) : '') + '</p></div>'
      + more('The animal’s details and condition', '<div class="up-two">' + field('Sex', select('sex', C.sex, v.sex || 'unknown')) + field('Age', select('age', C.age, v.age || 'unknown')) + '</div>'
        + field('Name, if it has one', '<input name="name" maxlength="60" value="' + esc(v.name || '') + '">')
        + '<div class="up-two">' + field('Colour', '<input name="colour" maxlength="80" value="' + esc(v.colour || '') + '">') + field('Marks', '<input name="marks" maxlength="160" value="' + esc(v.marks || '') + '" placeholder="Ear notch, collar, scar">') + '</div>'
        + field('Condition', '<textarea name="condition" rows="3" maxlength="600" placeholder="Injuries, how it was found">' + esc(v.condition || '') + '</textarea>'), 'optional')
      + more('Who rescued it, who reported it', field('Rescued by', '<input name="rescuer" maxlength="80" value="' + esc(v.rescuer || (edit ? '' : S.me.name || '')) + '">')
        + '<div class="up-two">' + field('Reported by', '<input name="caller" maxlength="80" value="' + esc(v.caller || '') + '">') + field('Their phone', '<input name="callerPhone" type="tel" inputmode="tel" value="' + esc(v.callerPhone || '') + '">') + '</div>'
        + field('How it came to us', select('via', C.via, v.via || 'phone')) + field('Notes', '<textarea name="notes" rows="3" maxlength="1500">' + esc(v.notes || '') + '</textarea>'), 'optional')
      + (edit ? '' : '<label class="up-check" style="margin-top:14px"><input type="checkbox" name="admit"' + (v.admit === false ? '' : ' checked') + '><span>Take it into care (adds it to the animals register, where its treatment is kept)</span></label>')
      + '<p class="up-msg" role="alert" hidden></p><div class="up-actions"><button class="up-btn" type="submit">' + (edit ? 'Save changes' : 'Save to the diary') + '</button></div></form>';
    var body = sheet(edit ? 'Edit ' + edit.id : 'Add to the diary', h);
    var f = $('form', body);
    var photos = (v.photoList || []).slice();
    var typedWhen = Boolean(edit) || Boolean(draft && draft.atTouched);
    wireMore(body);
    wireChips(body, function (k, val) { if (k === 'species') { f.speciesMore.value = ''; $('[data-other]', f).hidden = !/other/.test(val); keepDraft(); } });
    f.speciesMore.addEventListener('change', function () {
      if (f.speciesMore.value) { $$('[data-chips=species] button', f).forEach(function (b) { b.setAttribute('aria-pressed', 'false'); }); f.species.value = f.speciesMore.value; }
      $('[data-other]', f).hidden = !/other/.test(f.species.value);
    });
    if (others.indexOf(species) >= 0) f.species.value = species;
    f.at.addEventListener('change', function () { typedWhen = true; f.atSource.value = 'typed'; });
    $$('[name=placeText],[name=pincode]', f).forEach(function (el) { el.addEventListener('input', function () { if (f.placeSource.value !== 'typed' && el.name === 'placeText') return; }); });
    f.pincode.addEventListener('change', function () {
      if (!/^\d{6}$/.test(f.pincode.value)) return;
      fetch('/api/location-lookup?pin=' + f.pincode.value).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
        if (j && j.state) { f.city.value = j.city || ''; f.district.value = j.district || ''; f.state.value = j.state; $('[data-pos]', f).textContent = [j.city, j.district, j.state].filter(Boolean).join(', '); }
      }).catch(function () { /* the PIN stays as typed */ });
    });

    function paintList() {
      $('[data-photos]', f).innerHTML = photos.map(function (p, n) {
        var note = p.state === 'sending' ? 'Sending' : p.state === 'failed' ? 'Not sent: ' + p.error : p.meta ? (p.meta.takenAt ? 'Taken ' + when(p.meta.takenAt) : 'No date in it') + (p.meta.lat != null ? ', with location' : '') : p.id;
        return '<div class="up-ph"><img alt="" ' + (p.thumb ? 'src="' + esc(p.thumb) + '"' : 'data-photo="' + esc(p.id) + '"') + '><p class="' + (p.meta && (p.meta.takenAt || p.meta.lat != null) ? 'ok' : '') + '">' + esc(note) + '</p><button class="up-x" type="button" aria-label="Remove this photo" data-rm="' + n + '"></button></div>';
      }).join('');
      paintPhotos(f);
    }
    paintList();
    $('[data-photos]', f).addEventListener('click', function (e) { var b = e.target.closest('[data-rm]'); if (b) { photos.splice(Number(b.dataset.rm), 1); paintList(); keepDraft(); } });

    /* what a photograph told us goes into the form, unless the person wrote their own */
    function useMeta(m) {
      var said = [];
      if (m.takenAt && !typedWhen) {
        f.at.value = isoToLocal(m.takenAt); f.atSource.value = m.source === 'exif' || m.source === 'xmp' ? 'photo' : m.source === 'filename' ? 'filename' : 'file';
        said.push((m.source === 'filename' ? 'day from the file name, ' : 'taken ') + when(m.takenAt) + (m.timeKnown ? '' : ' (time not known, check it)'));
      }
      if (m.lat != null && !f.lat.value) {
        setPlace(m.lat, m.lng, 'photo');
        said.push('position ' + m.lat.toFixed(5) + ', ' + m.lng.toFixed(5));
      }
      if (m.description && !f.placeText.value && m.lat != null) f.placeText.value = m.description.slice(0, 300);
      else if (m.description && !f.notes.value) f.notes.value = 'Photo caption: ' + m.description;
      if (m.make || m.model) said.push('camera ' + [m.make, m.model].filter(Boolean).join(' '));
      if (said.length) $('[data-found]', f).innerHTML = '<p class="up-found">From the photo: ' + esc(said.join('; ')) + '.</p>';
    }
    function setPlace(lat, lng, source) {
      f.lat.value = lat; f.lng.value = lng; f.placeSource.value = source;
      $('[data-pos]', f).textContent = 'Position ' + lat.toFixed(5) + ', ' + lng.toFixed(5) + '. Looking up the address.';
      fetch('/api/location-lookup?lat=' + lat + '&lng=' + lng).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
        if (!j) { $('[data-pos]', f).textContent = 'Position ' + lat.toFixed(5) + ', ' + lng.toFixed(5) + '. Add the address if you know it.'; return; }
        if (!f.placeText.value) f.placeText.value = [j.street, j.city].filter(Boolean).join(', ');
        if (!f.pincode.value && j.pincode) f.pincode.value = j.pincode;
        f.city.value = j.city || ''; f.district.value = j.district || ''; f.state.value = j.state || '';
        $('[data-pos]', f).textContent = 'Position ' + lat.toFixed(5) + ', ' + lng.toFixed(5) + ': ' + [j.city, j.district, j.state, j.pincode].filter(Boolean).join(', ');
        keepDraft();
      }).catch(function () { $('[data-pos]', f).textContent = 'Position ' + lat.toFixed(5) + ', ' + lng.toFixed(5); });
    }
    $('[data-here]', f).addEventListener('click', function (e) {
      var b = e.currentTarget;
      if (!navigator.geolocation) return msg(f, 'This browser cannot give a position. Type the address.');
      busy(b, true, 'Finding you');
      navigator.geolocation.getCurrentPosition(function (p) {
        busy(b, false);
        setPlace(Math.round(p.coords.latitude * 1e6) / 1e6, Math.round(p.coords.longitude * 1e6) / 1e6, 'device');
      }, function () { busy(b, false); msg(f, 'The position could not be read. Allow location for this site, or type the address.'); }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
    });

    $('[data-files]', f).addEventListener('change', function (e) {
      var files = Array.prototype.slice.call(e.target.files || []).slice(0, 12 - photos.length);
      e.target.value = '';
      files.reduce(function (chain, file) { return chain.then(function () { return addOne(file); }); }, Promise.resolve());
    });
    function addOne(file) {
      var p = { state: 'sending', thumb: '' };
      photos.push(p); paintList();
      return window.PFAExif.read(file).then(function (meta) {
        p.meta = meta;
        return shrink(file).then(function (img) {
          p.thumb = img.thumb; paintList();
          useMeta(meta);
          return api('', { action: 'photo-add', type: 'image/jpeg', data: img.data, meta: Object.assign({}, meta, { width: img.width, height: img.height }) });
        });
      }).then(function (j) { p.id = j.id; p.state = 'sent'; paintList(); keepDraft(); })
        .catch(function (err) { p.state = 'failed'; p.error = err.message || 'try again'; paintList(); });
    }

    if (draft && draft.savedAt) {
      $('[data-fresh]', f).addEventListener('click', function () { save(draftKey, null); intakeForm(); });
    }
    function keepDraft() {
      if (edit) return;
      var o = formData(f);
      o.photoList = photos.filter(function (p) { return p.id; }).map(function (p) { return { id: p.id, thumb: p.thumb, meta: p.meta }; });
      o.place = { text: o.placeText, landmark: o.landmark, pincode: o.pincode, lat: o.lat === '' ? null : Number(o.lat), lng: o.lng === '' ? null : Number(o.lng), city: o.city, district: o.district, state: o.state, source: o.placeSource };
      o.at = localToIso(o.at); o.atTouched = typedWhen; o.savedAt = new Date().toISOString();
      try { save(draftKey, o); } catch (_) { /* full: the form still works */ }
    }
    f.addEventListener('input', function () { clearTimeout(f._t); f._t = setTimeout(keepDraft, 600); });

    f.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var btn = $('button[type=submit]', f), o = formData(f);
      if (photos.some(function (p) { return p.state === 'sending'; })) return msg(f, 'A photo is still being sent. Wait a moment.');
      if (!o.species) return msg(f, 'Choose the kind of animal.');
      var payload = {
        action: edit ? 'intake-edit' : 'intake-add', id: edit ? edit.id : undefined,
        at: localToIso(o.at), atSource: o.atSource, species: o.species, speciesOther: o.speciesOther, count: o.count, reason: o.reason,
        name: o.name, sex: o.sex, age: o.age, colour: o.colour, marks: o.marks, condition: o.condition,
        place: { text: o.placeText, landmark: o.landmark, pincode: o.pincode, lat: o.lat === '' ? null : Number(o.lat), lng: o.lng === '' ? null : Number(o.lng), city: o.city, district: o.district, state: o.state, source: o.placeSource },
        rescuer: o.rescuer, caller: o.caller, callerPhone: o.callerPhone, via: o.via, notes: o.notes,
        photos: photos.filter(function (p) { return p.id; }).map(function (p) { return p.id; }), admit: edit ? false : o.admit
      };
      msg(f, ''); busy(btn, true);
      api('', payload).then(function (j) {
        save(draftKey, edit ? load(draftKey) : null);
        shut();
        toast(edit ? 'Saved.' : 'Saved as ' + j.id + (j.animalId ? ', in care as ' + j.animalId : '') + '.');
        go(S.screen === 'today' || S.screen === 'diary' ? S.screen : 'diary');
      }).catch(function (e) { msg(f, e.message); keepDraft(); }).then(function () { busy(btn, false); });
    });
  }

  /* shrink a photograph for sending: at most 1600 pixels a side, JPEG */
  function shrink(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        try {
          var w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, 1600 / Math.max(w, h));
          var c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          var data = c.toDataURL('image/jpeg', 0.82);
          var t = document.createElement('canvas'), tk = Math.min(1, 240 / Math.max(w, h)); t.width = Math.round(w * tk); t.height = Math.round(h * tk);
          t.getContext('2d').drawImage(img, 0, 0, t.width, t.height);
          URL.revokeObjectURL(url);
          resolve({ data: data, thumb: t.toDataURL('image/jpeg', 0.7), width: c.width, height: c.height });
        } catch (e) { URL.revokeObjectURL(url); reject(new Error('this photo could not be read')); }
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('this phone’s photo format cannot be opened here. Choose it as JPG, or take it with the camera button')); };
      img.src = url;
    });
  }

  /* ---- animals ------------------------------------------------------------- */
  SCREENS.animals = function (main) {
    var st = S.animalStatus || 'open', q = S.animalQ || '';
    api('view=animals&status=' + encodeURIComponent(st) + '&q=' + encodeURIComponent(q)).then(function (d) {
      var statuses = Object.assign({ open: 'In care or fostered', all: 'All' }, S.choices.status);
      var h = '<div class="up-head"><h1>Animals</h1>' + (can('write') ? '<button class="up-fab" type="button" data-act="add">Add an animal</button>' : '') + '<p>The register: every animal the unit has cared for, its treatment and what became of it.</p></div>'
        + '<div class="up-tools"><label class="up-field"><span>Search</span><input type="search" name="q" value="' + esc(q) + '" placeholder="Name, number, colour, tag"></label>' + field('Showing', select('status', statuses, st)) + '</div>';
      h += d.rows.length ? '<p class="up-hint" style="margin:0 0 8px">' + d.total + (d.total === 1 ? ' animal' : ' animals') + '</p><ul class="up-list">' + d.rows.map(function (a) {
        return '<li><button class="up-item" type="button" data-animal="' + esc(a.id) + '">' + (a.photos && a.photos[0] ? '<img class="up-thumb" alt="" data-photo="' + esc(a.photos[0]) + '">' : '')
          + '<div class="up-item-main"><div class="up-item-title">' + esc(animalName(a)) + '</div><div class="up-item-sub">' + esc([cap(a.sex), a.age, a.colour].filter(function (x) { return x && x !== 'unknown' && x !== 'Unknown'; }).join(', ')) + (a.since ? (a.colour || a.sex !== 'unknown' ? '. ' : '') + 'Since ' + esc(day(a.since)) : '') + (a.sterilised ? '. Sterilised' : '') + '</div></div>'
          + '<div class="up-item-side">' + statusTag(a.status) + '<div style="margin-top:4px">' + idSpan(a.id) + '</div></div></button></li>';
      }).join('') + '</ul>' : '<div class="up-empty">No animals here. An animal comes into the register when a diary entry takes it into care, or with Add an animal.</div>';
      main.innerHTML = h;
      paintPhotos(main);
      main.onclick = function (e) { var b = e.target.closest('button'); if (!b) return; if (b.dataset.act === 'add') return animalForm(); if (b.dataset.animal) return animalView(b.dataset.animal); };
      $('select[name=status]', main).addEventListener('change', function (e) { S.animalStatus = e.target.value; go('animals'); });
      var t = 0;
      $('input[name=q]', main).addEventListener('input', function (e) { clearTimeout(t); t = setTimeout(function () { S.animalQ = e.target.value.trim(); go('animals'); }, 500); });
    }).catch(function (e) { fail(main, e); });
  };
  function statusTag(s) { var open = s === 'in-care' || s === 'foster'; var bad = s === 'died' || s === 'euthanised'; return '<span class="tag' + (open ? ' due' : bad ? '' : ' ok') + '">' + esc(label(S.choices.status, s)) + '</span>'; }

  function animalView(id) {
    sheet('Animal ' + id, '<p class="up-load">Loading</p>');
    api('view=animal&id=' + encodeURIComponent(id)).then(function (d) {
      var a = d.animal, o = a.outcome || {};
      var h = (a.photos && a.photos.length ? '<div class="up-gallery">' + a.photos.map(function (ph) { return '<img alt="" data-photo="' + esc(ph) + '">'; }).join('') + '</div>' : '')
        + '<div class="up-row" style="justify-content:space-between;margin:0 0 12px"><h3>' + esc(animalName(a)) + '</h3>' + statusTag(a.status) + '</div><dl class="up-dl">'
        + dd('Number', a.id) + dd('Since', day(a.since)) + dd('Sex and age', cap(a.sex) + ', ' + a.age) + dd('Colour and marks', [a.colour, a.marks].filter(Boolean).join('; '))
        + dd('Breed', a.breed) + dd('Tag or collar', a.tag) + dd('Sterilised', a.sterilised ? 'Yes, ' + day(a.sterilisedOn) : '')
        + dd('What became of it', a.status !== 'in-care' ? label(S.choices.status, a.status) + ', ' + day(o.on) + (o.person ? ': ' + o.person.name + ', ' + o.person.phone : '') + (o.to ? ': ' + o.to : '') + (o.place ? ': ' + o.place : '') + (o.cause ? ': ' + o.cause : '') + (o.note ? '. ' + o.note : '') : '')
        + dd('Notes', a.notes) + (d.spent ? dd('Spent on it', rs(d.spent)) : '') + dd('Diary entries', d.intake.map(function (i) { return i.id; }).join(', ')) + '</dl>'
        + (can('write') ? '<div class="up-actions"><button class="up-btn" type="button" data-care>Record care</button><button class="up-btn alt" type="button" data-status>What happened to it</button><button class="up-btn alt" type="button" data-edit>Edit details</button></div>' : '')
        + '<h3 style="margin:22px 0 10px">Care</h3>' + (d.care.length ? '<ul class="up-list">' + d.care.map(function (c) {
          return '<li><div class="up-item"><div class="up-item-main"><div class="up-item-title">' + esc(label(S.choices.care, c.kind)) + (c.vaccine ? ': ' + esc(c.vaccine) : '') + '</div><div class="up-item-sub">'
            + esc([c.given, c.diagnosis].filter(Boolean).join('. ')) + (c.vet ? ' (' + esc(c.vet) + ')' : '') + (c.nextDue ? '<br>Next: ' + esc(c.nextWhat || 'follow-up') + ', ' + esc(day(c.nextDue)) + (c.followDone ? ' (done)' : '') : '') + '</div></div><div class="up-item-side">' + esc(day(c.date)) + (c.cost ? '<div>' + rs(c.cost) + '</div>' : '') + '</div></div></li>';
        }).join('') + '</ul>' : '<p class="up-empty">No care written yet.</p>');
      var body = sheet(a.id, h);
      paintPhotos(body);
      body.onclick = function (e) {
        var b = e.target.closest('button'); if (!b) return;
        if ('care' in b.dataset) return careForm({ animalId: a.id, animal: a });
        if ('status' in b.dataset) return statusForm(a);
        if ('edit' in b.dataset) return animalForm(a);
      };
    }).catch(function (e) { sheet('Animal', '<div class="up-msg">' + esc(e.message) + '</div>'); });
  }

  function animalForm(a) {
    var C = S.choices, v = a || {};
    var h = '<form novalidate>' + field('Kind of animal', select('species', C.species, v.species || 'dog'))
      + field('Name', '<input name="name" maxlength="60" value="' + esc(v.name || '') + '">')
      + '<div class="up-two">' + field('Sex', select('sex', C.sex, v.sex || 'unknown')) + field('Age', select('age', C.age, v.age || 'unknown')) + '</div>'
      + '<div class="up-two">' + field('Colour', '<input name="colour" maxlength="80" value="' + esc(v.colour || '') + '">') + field('Marks', '<input name="marks" maxlength="160" value="' + esc(v.marks || '') + '">') + '</div>'
      + more('Breed, tag, notes', field('Breed', '<input name="breed" maxlength="60" value="' + esc(v.breed || '') + '">') + field('Tag or collar', '<input name="tag" maxlength="80" value="' + esc(v.tag || '') + '">')
        + field('Notes', '<textarea name="notes" rows="3" maxlength="1500">' + esc(v.notes || '') + '</textarea>'), 'optional')
      + (a ? '' : field('In our care since', '<input type="date" name="since" value="' + todayIso() + '" max="' + todayIso() + '">'))
      + '<p class="up-msg" role="alert" hidden></p><div class="up-actions"><button class="up-btn" type="submit">' + (a ? 'Save changes' : 'Add to the register') + '</button></div></form>';
    var body = sheet(a ? 'Edit ' + a.id : 'Add an animal', h);
    wireMore(body);
    var f = $('form', body);
    f.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var o = formData(f), btn = $('button[type=submit]', f);
      if (o.since) o.since = o.since + 'T12:00:00+05:30';
      o.action = a ? 'animal-edit' : 'animal-add'; if (a) { o.id = a.id; o.photos = a.photos; }
      busy(btn, true);
      api('', o).then(function (j) { toast(a ? 'Saved.' : 'Added as ' + j.id + '.'); animalView(a ? a.id : j.id); if (S.screen === 'animals') go('animals'); })
        .catch(function (e) { msg(f, e.message); }).then(function () { busy(btn, false); });
    });
  }

  function statusForm(a) {
    var C = S.choices;
    var h = '<form novalidate>' + field('What happened', select('status', C.status, a.status)) + field('On', '<input type="date" name="on" value="' + todayIso() + '" max="' + todayIso() + '">')
      + '<div data-for="person" hidden>' + field('Their name', '<input name="personName" maxlength="80">') + field('Their phone', '<input name="personPhone" type="tel" inputmode="tel">') + field('Their address', '<textarea name="personAddress" rows="2" maxlength="300"></textarea>')
      + '<p class="up-hint" data-fuhint>A check-in a week from now goes into the follow-ups.</p></div>'
      + '<div data-for="released" hidden>' + field('Released where', '<input name="place" maxlength="200">') + '</div>'
      + '<div data-for="transferred" hidden>' + field('Transferred to', '<input name="to" maxlength="120" placeholder="Shelter, hospital or unit">') + '</div>'
      + '<div data-for="died" hidden>' + field('Cause', '<input name="cause" maxlength="200">') + '</div>'
      + field('Note', '<textarea name="note" rows="2" maxlength="600"></textarea>')
      + '<p class="up-msg" role="alert" hidden></p><div class="up-actions"><button class="up-btn" type="submit">Save</button></div></form>';
    var body = sheet(animalName(a), h), f = $('form', body);
    function show() {
      var s = f.status.value;
      $('[data-for=person]', f).hidden = !/adopted|foster|returned/.test(s);
      $('[data-fuhint]', f).hidden = !/adopted|foster/.test(s);
      $('[data-for=released]', f).hidden = s !== 'released';
      $('[data-for=transferred]', f).hidden = s !== 'transferred';
      $('[data-for=died]', f).hidden = !/died|euthanised/.test(s);
    }
    f.status.addEventListener('change', show); show();
    f.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var o = formData(f), btn = $('button[type=submit]', f);
      o.action = 'animal-status'; o.id = a.id;
      busy(btn, true);
      api('', o).then(function () { toast('Saved.'); animalView(a.id); if (S.screen === 'animals') go('animals'); })
        .catch(function (e) { msg(f, e.message); }).then(function () { busy(btn, false); });
    });
  }

  /* ---- care and follow-ups ------------------------------------------------------- */
  SCREENS.care = function (main) {
    api('view=followups').then(function (d) {
      var over = d.rows.filter(function (r) { return r.overdue; }), today = d.rows.filter(function (r) { return r.today; }), later = d.rows.filter(function (r) { return !r.overdue && !r.today; });
      var h = '<div class="up-head"><h1>Care and follow-ups</h1>' + (can('write') ? '<button class="up-fab" type="button" data-act="care">Record care</button>' : '') + '<p>Treatments, vaccinations and check-ups, and what is due next. Tap one to record it done or move it.</p></div>';
      function group(title, rows, empty) { return '<h2 style="margin:20px 0 10px">' + esc(title) + '</h2>' + (rows.length ? '<ul class="up-list">' + rows.map(fuRow).join('') + '</ul>' : '<p class="up-empty">' + esc(empty) + '</p>'); }
      h += group('Overdue', over, 'Nothing overdue.') + group('Today', today, 'Nothing due today.') + group('Coming up', later.slice(0, 60), 'Nothing booked ahead. Give a next due date when you record care, and it appears here.');
      main.innerHTML = h;
      main.onclick = function (e) {
        var b = e.target.closest('button'); if (!b) return;
        if (b.dataset.act === 'care') return careForm({});
        if (b.dataset.fu) return followUpSheet(b.dataset.fu, b.dataset.animal, b.querySelector('.up-item-title').textContent);
      };
    }).catch(function (e) { fail(main, e); });
  };

  function followUpSheet(id, animalId, what) {
    var h = '<p style="margin:0 0 6px">' + esc(what) + '</p><p class="up-hint" style="margin:0 0 18px">' + esc(animalId) + '</p>'
      + (can('write') ? '<div class="up-actions" style="margin-bottom:18px"><button class="up-btn" type="button" data-record>Record what was done</button></div>'
        + more('Mark done without a record', '<form data-done novalidate>' + field('Note', '<input name="note" maxlength="300" placeholder="For example, checked by phone, doing well">') + '<p class="up-msg" hidden></p><button class="up-btn alt" type="submit">Mark done</button></form>')
        + more('Move to another day', '<form data-move novalidate>' + field('New date', '<input type="date" name="moveTo" min="' + todayIso() + '" value="' + addDays(todayIso(), 1) + '">') + '<p class="up-msg" hidden></p><button class="up-btn alt" type="submit">Move</button></form>') : '')
      + '<div class="up-actions" style="margin-top:14px"><button class="up-btn alt" type="button" data-open>Open ' + esc(animalId) + '</button></div>';
    var body = sheet('Follow-up', h);
    wireMore(body);
    body.onclick = function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if ('record' in b.dataset) return careForm({ animalId: animalId, answers: id, nextWhat: what });
      if ('open' in b.dataset) return animalView(animalId);
    };
    $$('form', body).forEach(function (f) {
      f.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var btn = $('button[type=submit]', f), done = 'done' in f.dataset;
        busy(btn, true);
        api('', done ? { action: 'followup-done', id: id, note: f.note.value } : { action: 'followup-move', id: id, moveTo: f.moveTo.value })
          .then(function () { shut(); toast(done ? 'Marked done.' : 'Moved.'); go(S.screen); }).catch(function (e) { msg(f, e.message); }).then(function () { busy(btn, false); });
      });
    });
  }

  function careForm(o) {
    var C = S.choices;
    var body = sheet('Record care', '<p class="up-load">Loading</p>');
    (o.animalId ? Promise.resolve(null) : api('view=animals&status=open')).then(function (list) {
      if (list && !list.rows.length) { sheet('Record care', '<div class="up-empty">There are no animals in care. Care is written against an animal in the register.</div>'); return; }
      var pick = list ? field('Animal', '<select name="animalId">' + list.rows.map(function (a) { return '<option value="' + esc(a.id) + '">' + esc(animalName(a)) + ', ' + esc(a.id) + '</option>'; }).join('') + '</select>') : '<p style="margin:0 0 14px">' + esc(o.animal ? animalName(o.animal) + ', ' : '') + esc(o.animalId) + '</p><input type="hidden" name="animalId" value="' + esc(o.animalId) + '">';
      var kinds = Object.keys(C.care).map(function (k) { return [k, C.care[k]]; });
      var h = '<form novalidate>' + pick + '<div class="up-step"><h3>What was done</h3>' + chips('kind', kinds, 'treatment') + '</div>'
        + field('Date', '<input type="date" name="date" value="' + todayIso() + '" max="' + todayIso() + '">')
        + '<div data-vax hidden><div class="up-two">' + field('Vaccine', '<input name="vaccine" maxlength="80" placeholder="Anti-rabies">') + field('Batch number', '<input name="batch" maxlength="40">') + '</div></div>'
        + field('Given or done', '<textarea name="given" rows="2" maxlength="600" placeholder="Medicine and dose, dressing, procedure"></textarea>')
        + more('Vet, diagnosis and cost', field('Vet', '<input name="vet" maxlength="80">') + field('Diagnosis', '<textarea name="diagnosis" rows="2" maxlength="600"></textarea>') + field('Cost in rupees', '<input name="cost" inputmode="decimal" placeholder="450">'), 'optional')
        + '<div class="up-step" style="margin-top:14px"><h3>What is due next</h3><div class="up-two">' + field('Next due', '<input type="date" name="nextDue" min="' + todayIso() + '">') + field('What', '<input name="nextWhat" maxlength="160" placeholder="Dressing change, booster">') + '</div>'
        + '<div class="up-chips" data-quick>' + [[3, 'In 3 days'], [7, 'In a week'], [21, 'In 3 weeks'], [365, 'In a year']].map(function (q) { return '<button type="button" data-days="' + q[0] + '">' + q[1] + '</button>'; }).join('') + '</div></div>'
        + (o.answers ? '<input type="hidden" name="answers" value="' + esc(o.answers) + '"><p class="up-hint">Saving this also marks the follow-up done.</p>' : '')
        + '<p class="up-msg" role="alert" hidden></p><div class="up-actions"><button class="up-btn" type="submit">Save</button></div></form>';
      body = sheet('Record care', h);
      var f = $('form', body);
      wireMore(body);
      wireChips(body, function (k, val) {
        $('[data-vax]', f).hidden = val !== 'vaccination';
        if (val === 'vaccination' && !f.nextDue.value) { f.nextDue.value = addDays(todayIso(), 365); f.nextWhat.value = 'Booster'; }
      });
      $('[data-quick]', f).addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) f.nextDue.value = addDays(f.date.value || todayIso(), Number(b.dataset.days)); });
      f.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var d = formData(f), btn = $('button[type=submit]', f);
        d.action = 'care-add';
        busy(btn, true);
        api('', d).then(function (j) { toast('Saved as ' + j.id + '.'); if (o.animalId) animalView(d.animalId); else shut(); go(S.screen); })
          .catch(function (e) { msg(f, e.message); }).then(function () { busy(btn, false); });
      });
    }).catch(function (e) { sheet('Record care', '<div class="up-msg">' + esc(e.message) + '</div>'); });
  }

  /* ---- money ----------------------------------------------------------------- */
  SCREENS.money = function (main) {
    if (!can('write')) return go('today');
    var range = S.moneyRange || 'month', t = todayIso();
    var from = range === 'month' ? t.slice(0, 8) + '01' : range === 'last' ? new Date(Date.UTC(+t.slice(0, 4), +t.slice(5, 7) - 2, 1)).toISOString().slice(0, 10) : range === 'year' ? t.slice(0, 4) + '-01-01' : '2000-01-01';
    var to = range === 'last' ? addDays(t.slice(0, 8) + '01', -1) : t;
    api('view=money&from=' + from + '&to=' + to).then(function (d) {
      var T = d.totals;
      var h = '<div class="up-head"><h1>Money</h1><button class="up-fab" type="button" data-act="add">Add an entry</button><p>Donations and funds received, money disbursed and expenses. An entry is never deleted: a mistake is voided, with the reason kept.</p></div>'
        + '<div class="up-tools"><div class="up-field"><span>Showing</span><div class="up-seg" role="group">' + [['month', 'This month'], ['last', 'Last month'], ['year', 'This year'], ['all', 'All']].map(function (r) { return '<button type="button" data-range="' + r[0] + '" aria-pressed="' + (r[0] === range) + '">' + r[1] + '</button>'; }).join('') + '</div></div></div>'
        + '<div class="up-money"><div><span>Received</span><b class="in">' + rs(T.received) + '</b></div><div><span>Spent</span><b class="out">' + rs(T.spent) + '</b></div><div><span>Balance</span><b>' + rs(T.balance) + '</b></div></div>';
      var cats = Object.keys(T.byCategory || {});
      if (cats.length) h += more('Where the money went', '<dl class="up-dl">' + cats.sort(function (a, b) { return T.byCategory[b] - T.byCategory[a]; }).map(function (c) { return dd(label(S.choices.categories, c), rs(T.byCategory[c])); }).join('') + '</dl>', cats.length + (cats.length === 1 ? ' heading' : ' headings'));
      h += more('This year and since the start', '<dl class="up-dl">' + dd('Received this year', rs(d.year.received)) + dd('Spent this year', rs(d.year.spent)) + dd('Balance since the start', rs(d.allTime.balance)) + '</dl>');
      h += '<h2 style="margin:20px 0 10px">Entries</h2>' + (d.rows.length ? '<ul class="up-list">' + d.rows.map(function (e) {
        var inn = e.kind === 'donation' || e.kind === 'funds-in';
        return '<li><button class="up-item" type="button" data-tx="' + esc(e.id) + '"><div class="up-item-main"><div class="up-item-title' + (e.voided ? ' void' : '') + '">' + esc(e.party) + '</div><div class="up-item-sub">' + esc(label(S.choices.money, e.kind)) + (e.category ? ', ' + esc(lc1(label(S.choices.categories, e.category))) : '') + ', ' + esc(day(e.date)) + (e.receiptNo ? '. Receipt ' + esc(e.receiptNo) : '') + (e.voided ? '. Voided' : '') + '</div></div><div class="up-item-side up-num ' + (e.voided ? 'void' : inn ? 'in' : 'out') + '">' + (inn ? '' : '- ') + rs(e.amount) + '</div></button></li>';
      }).join('') + '</ul>' : '<div class="up-empty">No entries for this time.</div>');
      main.innerHTML = h;
      wireMore(main);
      var rows = d.rows;
      main.onclick = function (e) {
        var b = e.target.closest('button'); if (!b) return;
        if (b.dataset.act === 'add') return moneyForm();
        if (b.dataset.range) { S.moneyRange = b.dataset.range; return go('money'); }
        if (b.dataset.tx) return moneyView(rows.filter(function (r) { return r.id === b.dataset.tx; })[0]);
      };
    }).catch(function (e) { fail(main, e); });
  };

  function moneyForm() {
    var C = S.choices;
    var kinds = Object.keys(C.money).map(function (k) { return [k, C.money[k]]; });
    var h = '<form novalidate><div class="up-step"><h3>What kind</h3>' + chips('kind', kinds, 'donation') + '</div>'
      + '<div class="up-two">' + field('Amount in rupees', '<input name="amount" inputmode="decimal" placeholder="2500" autocomplete="off">') + field('Date', '<input type="date" name="date" value="' + todayIso() + '" max="' + todayIso() + '">') + '</div>'
      + field('From', '<input name="party" maxlength="120" data-party>') + '<div data-cat hidden>' + field('Heading', select('category', C.categories, 'food')) + '</div>'
      + '<div class="up-two">' + field('Paid by', select('mode', C.modes, 'upi')) + field('Reference', '<input name="reference" maxlength="80" placeholder="UPI or cheque number">') + '</div>'
      + more('Phone, PAN, purpose, animal', '<div class="up-two">' + field('Their phone', '<input name="partyPhone" type="tel" inputmode="tel">') + field('PAN (Permanent Account Number)', '<input name="partyPan" maxlength="10" autocapitalize="characters" placeholder="For a tax receipt">') + '</div>'
        + field('Purpose', '<textarea name="purpose" rows="2" maxlength="400"></textarea>') + field('For one animal (its number)', '<input name="animalId" maxlength="20" placeholder="AN-' + esc(S.unit.code) + '-00012">'), 'optional')
      + '<p class="up-msg" role="alert" hidden></p><div class="up-actions"><button class="up-btn" type="submit">Save</button></div></form>';
    var body = sheet('Add an entry', h), f = $('form', body);
    wireMore(body);
    function show(kind) { var out = kind === 'expense' || kind === 'disbursed'; $('[data-cat]', f).hidden = !out; $('[data-party]', f).previousElementSibling.textContent = out ? 'Paid to' : 'From'; }
    wireChips(body, function (k, v) { show(v); });
    f.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var d = formData(f), btn = $('button[type=submit]', f);
      if (/,/.test(d.amount)) return msg(f, 'Write the amount without commas, like 2500.');
      d.action = 'money-add';
      busy(btn, true);
      api('', d).then(function (j) { shut(); toast('Saved as ' + j.id + (j.receiptNo ? '. Receipt ' + j.receiptNo : '') + '.'); go('money'); })
        .catch(function (e) { msg(f, e.message); }).then(function () { busy(btn, false); });
    });
  }

  function moneyView(e) {
    if (!e) return;
    var inn = e.kind === 'donation' || e.kind === 'funds-in';
    var h = '<dl class="up-dl">' + dd('Number', e.id) + dd('Kind', label(S.choices.money, e.kind)) + dd('Amount', rs(e.amount)) + dd('Date', day(e.date)) + dd(inn ? 'From' : 'Paid to', e.party)
      + dd('Phone', e.partyPhone) + dd('PAN', e.partyPan) + dd('Paid by', label(S.choices.modes, e.mode)) + dd('Reference', e.reference) + dd('Heading', e.category ? label(S.choices.categories, e.category) : '')
      + dd('Purpose', e.purpose) + dd('Animal', e.animalId) + dd('Receipt number', e.receiptNo) + dd('Written by', e.createdBy && (e.createdBy.name || e.createdBy.email))
      + (e.voided ? dd('Voided', e.voided.reason + ' (' + (e.voided.by && (e.voided.by.name || e.voided.by.email) || '') + ', ' + day(String(e.voided.at || '').slice(0, 10)) + ')') : '') + '</dl>';
    if (!e.voided && can('lead')) h += more('Void this entry', '<form novalidate>' + field('Why', '<input name="reason" maxlength="200" placeholder="For example, entered twice">') + '<p class="up-msg" hidden></p><button class="up-btn alt" type="submit">Void it</button><p class="up-hint" style="margin-top:10px">It stays in the books, struck through, and no longer counts.</p></form>');
    var body = sheet(e.id, h);
    wireMore(body);
    var f = $('form', body);
    if (f) f.addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (!f.reason.value.trim()) return msg(f, 'Say why.');
      var btn = $('button[type=submit]', f); busy(btn, true);
      api('', { action: 'money-void', id: e.id, reason: f.reason.value }).then(function () { shut(); toast('Voided.'); go('money'); }).catch(function (x) { msg(f, x.message); }).then(function () { busy(btn, false); });
    });
  }

  /* ---- more: the weekly report, team, the unit, the log, downloads ----------- */
  SCREENS.more = function (main) {
    var items = [['reports', 'Weekly report', 'What goes to PFA headquarters every Monday']];
    if (can('lead')) items.push(['team', 'Team', 'Who can sign in, and what they can do']);
    items.push(['unit', 'Unit details', S.unit.name + ', record code ' + S.unit.code]);
    items.push(['log', 'Activity', 'Everything done in the portal, and by whom']);
    items.push(['export', 'Download the registers', 'As spreadsheets (CSV, comma-separated values)']);
    main.innerHTML = '<div class="up-head"><h1>More</h1><p>Signed in as ' + esc(S.me.name || S.me.email) + ' (' + esc(S.me.email) + '), ' + esc(lc1(S.me.roleLabel)) + '.</p></div><ul class="up-list">'
      + items.map(function (i) { return '<li><button class="up-item" type="button" data-sub="' + i[0] + '"><div class="up-item-main"><div class="up-item-title">' + esc(i[1]) + '</div><div class="up-item-sub">' + esc(i[2]) + '</div></div></button></li>'; }).join('') + '</ul>';
    main.onclick = function (e) { var b = e.target.closest('[data-sub]'); if (b) SUB[b.dataset.sub](); };
  };
  var SUB = {};

  SUB.reports = function () {
    sheet('Weekly report', '<p class="up-load">Loading</p>');
    api('view=reports').then(function (d) {
      var p = d.preview;
      var h = '<p class="up-hint" style="margin:0 0 14px">Sent by itself every Monday from 9 am, for the week before, to PFA headquarters and to your unit’s lead. Next: ' + esc(day(d.next.slice(0, 10))) + '.</p>'
        + '<div class="up-block"><h3>The last 7 days so far</h3>' + lines(p.animals) + lines(p.money) + '</div>'
        + (can('lead') ? '<div class="up-actions" style="margin-bottom:18px"><button class="up-btn alt" type="button" data-send>Send it now</button></div>' : '')
        + '<h3 style="margin:18px 0 10px">Sent</h3>' + (d.rows.length ? d.rows.map(function (r) {
          return more(day(r.week.from) + ' to ' + day(r.week.to) + (r.early ? ' (sent early)' : ''), lines(r.animals) + lines(r.money), r.sent && r.sent.hq && r.sent.hq.length ? 'sent' : 'kept');
        }).join('') : '<p class="up-empty">None yet.</p>');
      var body = sheet('Weekly report', h);
      wireMore(body);
      var s = $('[data-send]', body);
      if (s) s.addEventListener('click', function () {
        busy(s, true, 'Sending');
        api('', { action: 'report-send' }).then(function (j) { toast(j.message); SUB.reports(); }).catch(function (e) { toast(e.message); busy(s, false); });
      });
    }).catch(function (e) { sheet('Weekly report', '<div class="up-msg">' + esc(e.message) + '</div>'); });
  };
  function lines(list) { return list && list.length ? '<ul style="margin:0 0 10px;padding-left:20px">' + list.map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + '</ul>' : ''; }

  SUB.team = function () {
    sheet('Team', '<p class="up-load">Loading</p>');
    api('view=team').then(function (d) {
      var R = S.choices.roles;
      var h = '<ul class="up-list" style="margin-bottom:18px">' + d.team.map(function (m) {
        return '<li><div class="up-item"><div class="up-item-main"><div class="up-item-title' + (m.active === false ? ' void' : '') + '">' + esc(m.name || m.email) + '</div><div class="up-item-sub">' + esc(m.email) + (m.phone ? ', ' + esc(m.phone) : '') + '</div>'
          + (m.uid !== S.me.uid ? '<div class="up-row" style="margin-top:8px">' + (m.active === false ? '<button class="up-btn alt small" type="button" data-on="' + esc(m.uid) + '">Switch on</button>' : '<button class="up-btn alt small" type="button" data-resend="' + esc(m.uid) + '">Send a new setup link</button><button class="up-btn alt small" type="button" data-off="' + esc(m.uid) + '">Switch off</button>') + '</div>' : '')
          + '</div><div class="up-item-side"><span class="tag' + (m.active === false ? '' : ' ok') + '">' + esc(m.active === false ? 'Switched off' : m.roleLabel) + '</span></div></div></li>';
      }).join('') + '</ul>'
        + more('Add someone', '<form novalidate>' + field('Name', '<input name="name" maxlength="80" autocomplete="off">') + field('Email', '<input name="email" type="email" inputmode="email" autocomplete="off">')
          + field('Phone', '<input name="phone" type="tel" inputmode="tel" autocomplete="off">') + field('What they can do', '<select name="role"><option value="staff">' + esc(R.staff) + ': add and edit records and money</option><option value="viewer">' + esc(R.viewer) + ': see the animals, not the money</option><option value="lead">' + esc(R.lead) + ': everything, and the team</option></select>')
          + '<p class="up-msg" role="alert" hidden></p><button class="up-btn" type="submit">Add and email them a link</button></form>')
        + '<p class="up-hint" style="margin-top:14px">Switching someone off signs them out everywhere at once. Nothing they wrote is removed.</p><div data-link></div>';
      var body = sheet('Team', h);
      wireMore(body);
      var f = $('form', body);
      function showLink(j) { if (j.invite && !j.invite.sent && j.invite.link) $('[data-link]', body).innerHTML = '<div class="up-block"><p style="margin:0 0 8px">' + esc(j.message) + '</p><label class="up-field"><span>Setup link, good for 7 days</span><input readonly data-copy value="' + esc(j.invite.link) + '"></label></div>'; var c = $('[data-copy]', body); if (c) { c.addEventListener('focus', function () { c.select(); }); c.focus(); } }
      f.addEventListener('submit', function (ev) {
        ev.preventDefault(); var btn = $('button[type=submit]', f), o = formData(f); o.action = 'team-add';
        busy(btn, true, 'Adding');
        api('', o).then(function (j) { toast(j.message); if (j.invite && !j.invite.sent) { SUB.team(); setTimeout(function () { showLink(j); }, 400); } else SUB.team(); })
          .catch(function (e) { msg(f, e.message); }).then(function () { busy(btn, false); });
      });
      body.onclick = function (e) {
        var b = e.target.closest('button'); if (!b) return;
        var uid = b.dataset.on || b.dataset.off || b.dataset.resend; if (!uid) return;
        var action = b.dataset.on ? 'team-on' : b.dataset.off ? 'team-off' : 'team-resend';
        busy(b, true, 'Working');
        api('', { action: action, uid: uid }).then(function (j) { toast(j.message || 'Done.'); if (action === 'team-resend') { busy(b, false); showLink(j); } else SUB.team(); })
          .catch(function (x) { toast(x.message); busy(b, false); });
      };
    }).catch(function (e) { sheet('Team', '<div class="up-msg">' + esc(e.message) + '</div>'); });
  };

  SUB.unit = function () {
    var u = S.unit;
    var h = '<dl class="up-dl">' + dd('Unit', u.name) + dd('Place', [u.city, u.district, u.state].filter(Boolean).join(', ')) + dd('Record code', u.code + ' (in every number: IN for the diary, AN for animals, CR for care, TX for money)') + '</dl>';
    if (can('lead')) h += '<form novalidate>' + field('Address', '<textarea name="address" rows="3" maxlength="300">' + esc(u.address) + '</textarea>') + '<div class="up-two">' + field('Phone', '<input name="phone" type="tel" value="' + esc(u.phone) + '">') + field('Email', '<input name="email" type="email" value="' + esc(u.email) + '">') + '</div>'
      + '<p class="up-hint">The unit’s copy of the weekly report goes to this email and to the unit lead.</p><p class="up-msg" role="alert" hidden></p><button class="up-btn" type="submit">Save</button></form>';
    else h += '<dl class="up-dl">' + dd('Address', u.address) + dd('Phone', u.phone) + dd('Email', u.email) + '</dl>';
    var body = sheet('Unit details', h), f = $('form', body);
    if (f) f.addEventListener('submit', function (ev) {
      ev.preventDefault(); var btn = $('button[type=submit]', f), o = formData(f); o.action = 'unit-edit';
      busy(btn, true);
      api('', o).then(function () { Object.assign(S.unit, { address: o.address, phone: o.phone, email: o.email }); msg(f, 'Saved.', true); }).catch(function (e) { msg(f, e.message); }).then(function () { busy(btn, false); });
    });
  };

  SUB.log = function () {
    sheet('Activity', '<p class="up-load">Loading</p>');
    api('view=log').then(function (d) {
      sheet('Activity', d.rows.length ? '<ul class="up-list">' + d.rows.map(function (l) {
        return '<li><div class="up-item"><div class="up-item-main"><div class="up-item-title">' + esc(cap(String(l.action || '').replace(/-/g, ' '))) + (l.subject ? ': ' + esc(l.subject) : '') + '</div><div class="up-item-sub">' + esc(l.detail || '') + (l.detail ? '. ' : '') + esc((l.by && (l.by.name || l.by.email)) || l.email || '') + '</div></div><div class="up-item-side">' + esc(when(l.at)) + '</div></div></li>';
      }).join('') + '</ul>' : '<p class="up-empty">Nothing yet.</p>');
    }).catch(function (e) { sheet('Activity', '<div class="up-msg">' + esc(e.message) + '</div>'); });
  };

  SUB.export = function () {
    var what = [['intake', 'Intake diary'], ['animals', 'Animals register'], ['care', 'Care and follow-ups']];
    if (can('write')) what.push(['money', 'Money']);
    var body = sheet('Download the registers', '<p class="up-hint" style="margin:0 0 14px">Each opens in Excel or Google Sheets. Downloads are noted in the activity log.</p><div class="up-actions" style="flex-direction:column">'
      + what.map(function (w) { return '<button class="up-btn alt wide" type="button" data-what="' + w[0] + '">' + w[1] + '</button>'; }).join('') + '</div>');
    body.onclick = function (e) {
      var b = e.target.closest('[data-what]'); if (!b) return;
      busy(b, true, 'Preparing');
      api('', null, { path: '/api/unit/portal?view=export&what=' + b.dataset.what, raw: true }).then(function (r) { return r.blob(); }).then(function (blob) {
        var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = S.unit.slug + '-' + b.dataset.what + '-' + todayIso() + '.csv';
        document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
      }).catch(function (x) { toast(x.message); }).then(function () { busy(b, false); });
    };
  };

  /* ---- start ------------------------------------------------------------------ */
  function boot() {
    wireDoor(); wireSheet();
    $$('.up-nav button').forEach(function (b) { b.addEventListener('click', function () { go(b.dataset.go); }); });
    var m = /#setup=([A-Za-z0-9_-]{20,})/.exec(location.hash);
    if (m) return openSetup(m[1]);
    var s = load(SESSION);
    if (s && s.refresh) { S.session = s; $('#upDoor').hidden = true; start(); }
    else door('signin');
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  window.PFAUnitPortal = { _S: S, rs: rs, when: when };
})();
