/* People for Animals - the donors, to thank from the panel.
   ------------------------------------------------------------------------
   Owner, 1 Dec 2026, of Certificates with Donor appreciation chosen: "can
   you improve the UI so that this page also lists the donors, and
   automatically fills the required details so that send can be made
   simpler, either 1 by 1 or by batch. preview letter also should be there";
   then, of the Letter studio's certificate of appreciation: "this as well";
   and: "there has to be audit trail of to who it has been sent".

   One list, in two places, each thanking in its own way:
     Certificates, Donor appreciation    the designed certificate, drawn here
     Letter studio, Certificate of       the letter on PFA's letterhead, made
       appreciation                       by the server, as it stands in the form,
                                          dated the day the donation came in

   It opens on the donors: everyone with a paid donation on record, once
   each, those not yet thanked first (lib/certificate-donors.js). Each row
   already has what is needed: the name, the email, the address for a
   letter, the gift and its day.

     One by one   Preview on a row shows it and its email as they will go,
                  then Issue and send.
     Together     tick the donors (or all shown), then Preview and send:
                  each can be looked through first, then all are issued and
                  sent one after another, with what happened to each said at
                  the end.
     By hand      Fill in the form puts a donor into the form below, to
                  change a word and issue as before.
     The trail    Who it has been sent to: every email, when, to which
                  address, which number, by whom, and whether it went. As a
                  CSV too. Each is in the audit log as well.

   Nothing is new on the server's side of sending: each is issued and
   emailed by the same calls the page's own buttons make. A donor with no
   email has theirs issued and kept, to download.
   ------------------------------------------------------------------------ */
(function () {
  'use strict';
  var A = window.PFAAdmin;
  if (!A || window.PFADonors) return;
  var esc = A.esc, say = A.say, api = A.api;
  var P = function () { return window.PFACertPane; };
  var C = function () { return window.PFACertificate; };
  var LS = function () { return window.PFALetters; };
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var day = function (iso) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? Number(m[3]) + ' ' + MONTHS[Number(m[2]) - 1] + ' ' + m[1] : ''; };
  var PAGE = 10;

  var style = document.createElement('style');
  style.textContent = [
    '.cd{display:grid;grid-template-columns:minmax(0,1fr);gap:12px}',
    '.cd[hidden]{display:none}',
    '.cd-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 14px}',
    '.cd-head h3{margin:0;font-size:18px;font-weight:400}',
    '.cd-head p{margin:0;font-size:13px;color:var(--muted)}',
    '.cd-tools{display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px}',
    '.cd-tools input[type="search"]{flex:1 1 240px;min-width:0;height:40px;padding:0 12px;border:1px solid var(--line);background:var(--paper);font:inherit;font-size:13px;color:var(--ink)}',
    '.cd-tools select{height:40px;padding:0 10px;border:1px solid var(--line);background:var(--paper);font:inherit;font-size:13px;color:var(--ink);max-width:100%}',
    '.cd-tools input[type="search"]:focus-visible,.cd-tools select:focus-visible{outline:none;border-color:var(--ink)}',
    '.cd-tick{display:inline-flex;align-items:center;gap:10px;min-height:40px;font-size:13px;cursor:pointer}',
    '.cd-tick input,.cd td input[type="checkbox"],.cd th input[type="checkbox"]{flex:none;width:18px;height:18px;margin:0;accent-color:var(--ink);cursor:pointer}',
    '.cd td input[type="checkbox"]:disabled{cursor:default;opacity:.35}',
    '.cd table{width:100%;border-collapse:collapse;font-size:13px}',
    '.cd th,.cd td{padding:10px 12px;text-align:left;vertical-align:top;border-bottom:1px solid var(--line)}',
    '.cd th{font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:var(--muted);font-weight:400;white-space:nowrap}',
    '.cd tbody tr:last-child td{border-bottom:0}',
    '.cd td{overflow-wrap:anywhere}',
    '.cd .cd-c{width:42px}',
    '.cd td b{font-weight:600}',
    '.cd td .note{display:block;margin-top:2px;font-size:12px;color:var(--muted)}',
    '.cd td .cd-bad{display:block;margin-top:2px;font-size:12px;color:#a3251f}',
    '.cd-acts{display:flex;flex-wrap:nowrap;gap:8px;justify-content:flex-end}',
    '.cd-acts .ghost{white-space:nowrap;height:34px;padding:0 12px}',
    '.cd th:nth-child(3),.cd td:nth-child(3){white-space:nowrap}',
    '.cd th:nth-child(5),.cd td:nth-child(5){width:1%}',
    '.cd-bar{display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px}',
    '.cd-bar .press{display:inline-flex;width:auto;align-items:center;min-height:42px;padding:0 22px}',
    '.cd-bar .press:disabled{opacity:.45;cursor:default}',
    '.cd-bar .say{margin:0}',
    '.cd-more{display:flex;justify-content:center}',
    '.cd-empty{margin:0;padding:18px 14px;border:1px solid var(--line);font-size:13px;color:var(--muted)}',
    '.cd-empty b{display:block;color:var(--ink);font-weight:600;margin-bottom:2px}',
    '.cdm .rgm-cards{align-items:start}',
    '.cd-auto{margin:0}.cd-autobox{display:grid;gap:10px;margin:10px 0 4px;padding:14px;border:1px solid var(--line)}',
    '.cd-autosay,.cd-autonote{margin:0;font-size:13px;line-height:1.5}.cd-autonote{color:var(--muted)}',
    '.cd-autoset{align-items:flex-end}',
    '.cd-f{display:grid;gap:4px;font-size:12px;color:var(--muted)}',
    '.cd-f input{height:40px;padding:0 10px;border:1px solid var(--line);background:var(--paper);font:inherit;font-size:13px;color:var(--ink);max-width:100%}',
    '.cd-f input:focus-visible{outline:none;border-color:var(--ink)}',
    '.cd-autoset .press{display:inline-flex;width:auto;align-items:center;min-height:40px;padding:0 22px}.cd-autoset .press:disabled{opacity:.45;cursor:default}',
    '.cd-autobox .say{margin:0}.cd-autobox .say:empty{display:none}',
    '.cd-autobad{margin:0}.cd-autobad ul{margin:8px 0 0;padding:0 0 0 18px;font-size:13px;line-height:1.5}.cd-autobad li{overflow-wrap:anywhere}',
    '.cd-trail{margin:0}.cd-trail .wrap{margin:10px 0}.cd-trail td{vertical-align:top}',
    '.cdm-pages{padding:10px;background:#e9edf0;max-height:560px;overflow:auto}.cdm-pages canvas{display:block;width:100%;height:auto;background:#fff;margin:0 0 10px}.cdm-pages canvas:last-child{margin-bottom:0}',
    '.cdm-nav{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin:10px 0 0}',
    '.cdm-nav span{font-size:13px;color:var(--muted)}',
    '.cdm-none{margin:0;padding:14px 12px;font-size:13px;line-height:1.5;color:var(--muted)}',
    '.cdm-done{flex:1;overflow-y:auto;padding:18px 22px;background:#f6f5f3}',
    '.cdm-done table{width:100%;border-collapse:collapse;font-size:13px;background:var(--paper);border:1px solid var(--line)}',
    '.cdm-done td{padding:10px 12px;border-bottom:1px solid var(--line);vertical-align:top;overflow-wrap:anywhere}',
    '.cdm-done tr:last-child td{border-bottom:0}',
    '.cdm-done td[data-tone="bad"]{color:#a3251f}',
    '.cdm-done td[data-tone="good"]{color:#1f6b3a}',
    /* on a phone each donor is a card: the tick beside, the rest one under another */
    '@media (max-width:760px){.cd thead{display:none}.cd table,.cd tbody{display:block}'
      + '.cd tbody tr{display:grid;grid-template-columns:34px minmax(0,1fr);row-gap:6px;padding:14px 12px;border-bottom:1px solid var(--line)}.cd tbody tr:last-child{border-bottom:0}'
      + '.cd td{display:block;padding:0;border:0;grid-column:2}.cd td.cd-c{grid-column:1;grid-row:1 / span 4;width:auto}.cd td:nth-child(3){white-space:normal}.cd td:nth-child(5){width:auto}'
      + '.cd-acts{flex-wrap:wrap;justify-content:flex-start;margin-top:4px}.cd-tools input[type="search"]{flex-basis:100%}}'
  ].join('');
  document.head.appendChild(style);

  function base64(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result).split(',')[1] || ''); };
      r.onerror = function () { reject(new Error('The certificate could not be made in this browser.')); };
      r.readAsDataURL(blob);
    });
  }

  /* One list for one place. `host` says how that place thanks: what a row
     will carry, how it is shown first, and how one donor is issued and sent. */
  function make(host) {
  var IN = '[data-cd-slot="' + host.id + '"]';
  var cd = { slot: null, donors: null, trail: [], trailOpen: false, loading: false, failed: '', q: '', show: 'due', amount: true, chosen: {}, shown: PAGE, auto: null, autoOpen: false, autoDraft: null, autoSaid: null, autoBusy: false };

  function lineOf(d) { return host.line(d, cd.amount); }
  function can(d) { return d.status === 'due' && !host.blocked(d); }

  function listed() {
    var words = cd.q.toLowerCase().split(/\s+/).filter(Boolean);
    return (cd.donors || []).filter(function (d) {
      if (cd.show !== 'all' && d.status !== cd.show) return false;
      if (!words.length) return true;
      var hay = [d.name, d.email, d.mobile, d.place, d.gifts.map(function (g) { return g.reference + ' ' + g.money; }).join(' '), d.certificates.map(function (c) { return c.number; }).join(' ')].join(' ').toLowerCase();
      return words.every(function (w) { return hay.indexOf(w) !== -1; });
    });
  }
  function chosen() { return (cd.donors || []).filter(function (d) { return cd.chosen[d.key] && can(d); }); }

  function load() {
    if (cd.loading) return;
    cd.loading = true; cd.failed = '';
    paint();
    api(host.url).then(function (r) {
      cd.loading = false;
      cd.donors = r.donors || [];
      cd.trail = r.trail || [];
      cd.auto = r.auto || null;
      if (!cd.autoBusy) cd.autoDraft = null;
      var still = {};
      cd.donors.forEach(function (d) { if (cd.chosen[d.key] && can(d)) still[d.key] = true; });
      cd.chosen = still;
      if (cd.show === 'due' && !cd.donors.some(function (d) { return d.status === 'due'; }) && cd.donors.length) cd.show = 'all';
      paint();
    }).catch(function (e) {
      cd.loading = false;
      cd.failed = (e && e.message) || 'The donors could not be read just now.';
      paint();
    });
  }

  function giftCell(d) {
    var g = d.latest;
    var more = d.gifts.length - 1;
    return '<b>' + esc(g.money) + '</b><span class="note">' + esc(day(g.day)) + (g.cause ? ' · ' + esc(g.cause) : '') + '</span>'
      + (more > 0 ? '<span class="note">and ' + more + (more === 1 ? ' earlier gift' : ' earlier gifts') + '</span>' : '');
  }
  function certCell(d) {
    if (d.status === 'thanked') {
      var c = d.certificates[0];
      return c ? '<b>' + esc(c.number) + '</b><span class="note">' + (c.sentTo ? 'Emailed to ' + esc(c.sentTo) + ', ' + esc(day(c.sentAt)) : 'Issued ' + esc(day(c.issuedOn)) + ', not emailed yet') + '</span>' : 'Thanked';
    }
    return esc(lineOf(d)) + (d.certificates.length ? '<span class="note">Thanked before: ' + esc(d.certificates[0].number) + '</span>' : '');
  }
  function row(d) {
    var ok = can(d);
    var c = d.certificates[0];
    return '<tr data-cd-key="' + esc(d.key) + '">'
      + '<td class="cd-c">' + (d.status === 'due' ? '<input type="checkbox" data-cd="pick"' + (cd.chosen[d.key] && ok ? ' checked' : '') + (ok ? '' : ' disabled') + ' aria-label="Choose ' + esc(d.name || 'this donor') + '">' : '') + '</td>'
      + '<td><b>' + esc(d.name || '(no name)') + '</b>'
      + (d.email ? '<span class="note">' + esc(d.email) + '</span>' : '<span class="note">No email on record' + (d.mobile ? ' · ' + esc(d.mobile) : '') + '</span>')
      + (host.blocked(d) && d.status === 'due' ? '<span class="cd-bad">' + esc(String(host.blocked(d)).replace(/[.\s]+$/, '')) + '. Use Fill in the form to write it.</span>' : '') + '</td>'
      + '<td>' + giftCell(d) + '</td>'
      + '<td>' + certCell(d) + '</td>'
      + '<td><div class="cd-acts">'
      + (d.status === 'due'
        ? (ok ? '<button class="ghost" type="button" data-cd="preview">Preview</button>' : '') + '<button class="ghost" type="button" data-cd="fill">Fill in the form</button>'
        : (c && !c.sentTo ? '<button class="ghost" type="button" ' + host.mailAttr + '="' + esc(c.number) + '">Email it</button>' : ''))
      + '</div></td></tr>';
  }

  function paint() {
    var slot = cd.slot;
    if (!slot || !slot.isConnected) return;
    if (cd.loading && !cd.donors) { slot.innerHTML = '<div class="cd-head"><h3>Donors</h3></div><p class="cd-empty">Reading the donations…</p>'; return; }
    if (cd.failed && !cd.donors) { slot.innerHTML = '<div class="cd-head"><h3>Donors</h3></div><p class="cd-empty"><b>The donors could not be read</b>' + esc(cd.failed) + ' <button class="linky" type="button" data-cd="again" style="display:inline;margin:0;padding:0">Try again</button></p>'; return; }
    var all = cd.donors || [];
    if (!all.length) { slot.innerHTML = '<div class="cd-head"><h3>Donors</h3></div><p class="cd-empty"><b>No donations on record yet</b>A donor is listed here as soon as their donation is paid. ' + esc(host.Thing === 'Letter' ? 'A letter' : 'A certificate') + ' can still be written by hand below.</p>'; return; }
    var due = all.filter(function (d) { return d.status === 'due'; }).length;
    var rows = listed();
    var shown = rows.slice(0, cd.shown);
    var pickable = shown.filter(can);
    var n = chosen().length;
    var keepFocus = document.activeElement && document.activeElement.getAttribute ? document.activeElement.getAttribute('data-cd') : '';
    var caret = keepFocus === 'q' ? document.activeElement.selectionStart : 0;
    slot.innerHTML = '<div class="cd-head"><h3>Donors</h3><p>' + due + ' to thank · ' + (all.length - due) + ' thanked</p></div>'
      + '<div class="cd-tools">'
      + '<input type="search" data-cd="q" placeholder="Find a donor: name, email, phone or amount" aria-label="Find a donor" value="' + esc(cd.q) + '">'
      + '<select data-cd="show" aria-label="Show">'
      + [['due', 'To thank (' + due + ')'], ['thanked', 'Thanked (' + (all.length - due) + ')'], ['all', 'Everyone (' + all.length + ')']].map(function (o) { return '<option value="' + o[0] + '"' + (cd.show === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('')
      + '</select>'
      + (host.amountTick ? '<label class="cd-tick"><input type="checkbox" data-cd="amount"' + (cd.amount ? ' checked' : '') + '><span>' + esc(host.amountTick) + '</span></label>' : '')
      + (pickable.length > 1 ? '<label class="cd-tick"><input type="checkbox" data-cd="all"' + (pickable.every(function (d) { return cd.chosen[d.key]; }) ? ' checked' : '') + '><span>Choose all ' + pickable.length + ' shown</span></label>' : '')
      + '</div>'
      + (rows.length
        ? '<div class="wrap"><table><thead><tr><th class="cd-c" aria-label="Choose"></th><th>Donor</th><th>Gift</th><th>' + esc(cd.show === 'thanked' ? host.Thing : host.column) + '</th><th aria-label="Actions"></th></tr></thead><tbody>'
          + shown.map(row).join('') + '</tbody></table></div>'
          + (rows.length > shown.length ? '<div class="cd-more"><button class="ghost" type="button" data-cd="more">Show ' + Math.min(PAGE, rows.length - shown.length) + ' more of ' + rows.length + '</button></div>' : '')
        : '<p class="cd-empty"><b>' + (cd.q ? 'No donor matches' : cd.show === 'due' ? 'Everyone has been thanked' : 'Nobody here yet') + '</b>' + (cd.q ? 'Try part of a name, an email or a phone number.' : cd.show === 'due' ? 'A donor comes back here when they give again.' : 'Choose To thank to see who is waiting.') + '</p>')
      + '<div class="cd-bar"><button class="press" type="button" data-cd="batch"' + (n ? '' : ' disabled') + '>' + (n ? 'Preview and send to ' + n + ' chosen' : 'Tick donors to send together') + '</button><p class="say" data-cd-say role="status" aria-live="polite">' + (cd.said ? esc(cd.said.text) : '') + '</p></div>'
      + autoFold()
      + trail();
    if (cd.said) { var s = slot.querySelector('[data-cd-say]'); if (s && cd.said.tone) s.setAttribute('data-tone', cd.said.tone); }
    if (keepFocus === 'q') { var box = slot.querySelector('[data-cd="q"]'); if (box) { box.focus(); try { box.setSelectionRange(caret, caret); } catch (_) { /* a search box that will not take it */ } } }
  }

  /* ---- sent by themselves: every week, every month, or once on a date -------
     (owner, 1 Dec 2026: "have option to send this automatically through admin
     site. like weekly for all donors or monthly or chose specific date and
     time"). Only where the server can make the thing itself (host.auto). */
  var WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  function autoNow() {
    if (!cd.autoDraft) {
      var a = cd.auto || {};
      cd.autoDraft = { mode: a.mode || 'off', weekday: a.weekday == null ? 1 : a.weekday, day: a.day || 1, date: a.date || '', time: a.time || '10:00' };
    }
    return cd.autoDraft;
  }
  function autoFold() {
    if (!host.auto || !cd.auto) return '';
    var a = cd.auto; var f = autoNow();
    var opt = function (value, label, now) { return '<option value="' + value + '"' + (String(value) === String(now) ? ' selected' : '') + '>' + label + '</option>'; };
    var last = a.last;
    var failed = (last && last.failed) || [];
    var state = a.mode === 'off' ? 'Nothing is sent by itself.'
      : a.words + ', India time.' + (a.going ? ' A run is going on now.' : a.next ? ' Next: ' + when(a.next) + '.' : '') + (a.subject ? ' The letter: ' + a.subject + '.' : '') + (a.setBy ? ' Set by ' + a.setBy + '.' : '');
    var ran = last ? 'Last run, ' + when(last.at) + ': ' + (last.sent + last.queued) + ' sent'
      + (last.queued ? ' (' + last.queued + ' still in the queue)' : '')
      + (last.noEmail ? ', ' + last.noEmail + ' with no email left to thank by hand' : '')
      + (failed.length ? ', ' + failed.length + ' not sent' : '') + '.' : '';
    return '<details class="fold cd-auto" data-cd-auto' + (cd.autoOpen ? ' open' : '') + '><summary>Send automatically (' + esc(a.mode === 'off' ? 'Off' : a.words) + ')</summary>'
      + '<div class="cd-autobox">'
      + '<p class="cd-autosay">' + esc(state) + (ran ? '<br>' + esc(ran) : '') + '</p>'
      + (failed.length ? '<details class="fold cd-autobad"><summary>Not sent in the last run (' + failed.length + ')</summary><ul>' + failed.map(function (x) { return '<li><b>' + esc(x.name) + '</b> ' + esc(x.why) + '</li>'; }).join('') + '</ul></details>' : '')
      + '<div class="cd-tools cd-autoset">'
      + '<label class="cd-f"><span>When</span><select data-cd="auto-mode">' + opt('off', 'Off', f.mode) + opt('weekly', 'Every week', f.mode) + opt('monthly', 'Every month', f.mode) + opt('once', 'Once, on a date', f.mode) + '</select></label>'
      + (f.mode === 'weekly' ? '<label class="cd-f"><span>Day</span><select data-cd="auto-weekday">' + WEEK.map(function (w, i) { return opt(i, w, f.weekday); }).join('') + '</select></label>' : '')
      + (f.mode === 'monthly' ? '<label class="cd-f"><span>Day of the month</span><select data-cd="auto-day">' + Array.apply(null, Array(28)).map(function (_, i) { return opt(i + 1, i + 1, f.day); }).join('') + '</select></label>' : '')
      + (f.mode === 'once' ? '<label class="cd-f"><span>Date</span><input type="date" data-cd="auto-date" value="' + esc(f.date) + '"></label>' : '')
      + (f.mode !== 'off' ? '<label class="cd-f"><span>Time, India</span><input type="time" data-cd="auto-time" value="' + esc(f.time) + '"></label>' : '')
      + '<button class="press" type="button" data-cd="auto-save"' + (cd.autoBusy ? ' disabled' : '') + '>' + (cd.autoBusy ? 'Saving…' : 'Save') + '</button>'
      + '</div>'
      + (f.mode !== 'off' ? '<p class="cd-autonote">' + esc(host.auto.note) + '</p>' : '')
      + '<p class="say" data-cd-autosay role="status" aria-live="polite"' + (cd.autoSaid ? ' data-tone="' + cd.autoSaid.tone + '"' : '') + '>' + (cd.autoSaid ? esc(cd.autoSaid.text) : '') + '</p>'
      + '</div></details>';
  }
  function autoSave() {
    if (cd.autoBusy) return;
    var f = autoNow();
    var body = { action: 'auto', mode: f.mode, weekday: Number(f.weekday), day: Number(f.day), date: f.date, time: f.time };
    if (f.mode !== 'off') {
      if (f.mode === 'once' && !f.date) { cd.autoSaid = { text: 'Choose the date.', tone: 'bad' }; paint(); return; }
      if (!f.time) { cd.autoSaid = { text: 'Choose the time of day.', tone: 'bad' }; paint(); return; }
      body.letter = host.auto.letter();
      if (!body.letter) { cd.autoSaid = { text: 'The letter could not be read from the form. Open the form below and try again.', tone: 'bad' }; paint(); return; }
    }
    cd.autoBusy = true; cd.autoSaid = null; paint();
    api(host.auto.url, { method: 'POST', body: body }).then(function (r) {
      cd.autoBusy = false; cd.auto = r.auto; cd.autoDraft = null;
      cd.autoSaid = { text: r.auto.mode === 'off' ? 'Saved. Nothing is sent by itself now.' : 'Saved. ' + r.auto.words + (r.auto.next ? '. The first goes ' + when(r.auto.next) + '.' : '.'), tone: 'good' };
      paint();
    }).catch(function (err) {
      cd.autoBusy = false;
      cd.autoSaid = { text: (err && err.message) || 'It could not be saved just now.', tone: 'bad' };
      paint();
    });
  }

  /* who it has been sent to: every email, the latest first */
  function when(iso) { var t = new Date(iso || ''); return isNaN(t.getTime()) ? '' : t.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }); }
  function trail() {
    var rows = cd.trail || [];
    if (!rows.length) return '';
    return '<details class="fold cd-trail" data-cd-trail' + (cd.trailOpen ? ' open' : '') + '><summary>Who it has been sent to (' + rows.length + ')</summary>'
      + '<div class="wrap"><table><thead><tr><th>When</th><th>To</th><th>' + esc(host.Thing) + '</th><th>Sent by</th><th>Result</th></tr></thead><tbody>'
      + rows.map(function (r) {
        return '<tr><td>' + esc(when(r.at)) + '</td><td><b>' + esc(r.name) + '</b><span class="note">' + esc(r.to) + '</span></td><td>' + esc(r.number) + (r.withdrawn ? '<span class="note">Withdrawn since</span>' : '') + '</td><td>' + esc(r.by || 'The panel') + '</td><td>' + (r.state === 'sent' ? 'Sent' : 'Queued, to be tried again') + '</td></tr>';
      }).join('') + '</tbody></table></div>'
      + '<div class="cd-bar"><button class="ghost" type="button" data-cd="csv">Download as CSV</button></div></details>';
  }
  function csv() {
    var cell = function (v) { var x = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(x)) x = "'" + x; return /[",\r\n]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x; };
    var lines = [['When (India)', 'Name', 'Sent to', host.Thing + ' number', 'Sent by', 'Result', 'Withdrawn since'].map(cell).join(',')].concat((cd.trail || []).map(function (r) {
      return [when(r.at), r.name, r.to, r.number, r.by || 'The panel', r.state === 'sent' ? 'Sent' : 'Queued', r.withdrawn ? 'Yes' : ''].map(cell).join(',');
    }));
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' }));
    a.download = 'pfa-donor-' + host.things + '-sent-' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
  }
  document.addEventListener('toggle', function (e) { if (e.target && e.target.matches && e.target.matches(IN + ' [data-cd-trail]')) cd.trailOpen = e.target.open; if (e.target && e.target.matches && e.target.matches(IN + ' [data-cd-auto]')) cd.autoOpen = e.target.open; }, true);

  function find(node) {
    var tr = node.closest ? node.closest('tr[data-cd-key]') : null;
    var key = tr ? tr.getAttribute('data-cd-key') : '';
    return (cd.donors || []).filter(function (d) { return d.key === key; })[0] || null;
  }

  document.addEventListener('input', function (e) {
    var t = e.target;
    if (!t || !t.getAttribute || !t.closest || !t.closest(IN)) return;
    if (t.getAttribute('data-cd') === 'q') { cd.q = t.value; cd.shown = PAGE; cd.said = null; paint(); }
  });
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (!t || !t.getAttribute || !t.closest || !t.closest(IN)) return;
    var what = t.getAttribute('data-cd');
    if (what === 'show') { cd.show = t.value; cd.shown = PAGE; paint(); }
    if (what && what.indexOf('auto-') === 0) {
      var f = autoNow(); var key = what.slice(5);
      f[key] = t.value; cd.autoSaid = null;
      if (key === 'mode') paint();
    }
    if (what === 'amount') { cd.amount = t.checked; paint(); }
    if (what === 'pick') { var d = find(t); if (d && can(d)) { if (t.checked) cd.chosen[d.key] = true; else delete cd.chosen[d.key]; cd.said = null; paint(); } }
    if (what === 'all') {
      listed().slice(0, cd.shown).filter(can).forEach(function (d) { if (t.checked) cd.chosen[d.key] = true; else delete cd.chosen[d.key]; });
      cd.said = null;
      paint();
    }
  });
  document.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest(IN + ' button[data-cd]') : null;
    if (!b) return;
    var what = b.getAttribute('data-cd');
    if (what === 'again') { load(); return; }
    if (what === 'more') { cd.shown += PAGE; paint(); return; }
    if (what === 'csv') { csv(); return; }
    if (what === 'auto-save') { autoSave(); return; }
    if (what === 'batch') { var list = chosen(); if (list.length) openDialog(list); return; }
    var d = find(b);
    if (!d) return;
    if (what === 'preview') { openDialog([d]); return; }
    if (what === 'fill') host.fill(d, cd.amount);
  });

  /* ---- look first, then issue and send -------------------------------------- */

  var dlg = document.createElement('dialog');
  dlg.className = 'rgm ctm cdm';
  dlg.id = 'cdSend-' + host.id;
  dlg.setAttribute('aria-label', 'Check the ' + host.things + ' before they go');
  document.body.appendChild(dlg);
  var run = { list: [], at: 0, busy: false, stop: false, done: null, drafts: {}, asked: 0 };

  function close() { if (dlg.close) dlg.close(); else dlg.removeAttribute('open'); }
  dlg.addEventListener('cancel', function (e) { if (run.busy) e.preventDefault(); });
  dlg.addEventListener('close', function () {
    if (!run.done) return;
    var issued = run.done.filter(function (r) { return r.certificate; }).map(function (r) { return r.certificate; });
    run.done = null;
    if (issued.length) host.added(issued);
    cd.chosen = {};
    load();
  });

  function sendLabel() {
    var n = run.list.length;
    var mails = run.list.filter(function (d) { return d.email; }).length;
    if (n === 1) return mails ? 'Issue and send' : 'Issue the ' + host.thing;
    return mails === n ? 'Issue and send all ' + n : mails ? 'Issue all ' + n + ' and send ' + mails : 'Issue all ' + n;
  }

  function openDialog(list) {
    run = { list: list.slice(), at: 0, busy: false, stop: false, done: null, drafts: {}, asked: 0 };
    var n = list.length;
    var none = list.filter(function (d) { return !d.email; }).length;
    dlg.innerHTML = '<div class="rgm-head"><h3>Check before ' + (n === 1 ? 'it goes' : 'they go') + '</h3>'
      + '<p class="rgm-sub">' + (n === 1 ? 'The ' + host.thing + ' and the email, exactly as they will go.' : n + ' ' + host.things + '. Look through as many as you like, then send them all.')
      + (none ? ' ' + (none === n ? (n === 1 ? 'There is no email on record, so the ' + host.thing + ' is issued and kept to download.' : 'None has an email on record, so the ' + host.things + ' are issued and kept to download.') : none + (none === 1 ? ' has' : ' have') + ' no email on record: issued and kept to download, not sent.') : '') + '</p>'
      + (n > 1 ? '<div class="cdm-nav"><button class="ghost" type="button" data-cdm="prev">Previous</button><span data-cdm-at></span><button class="ghost" type="button" data-cdm="next">Next</button></div>' : '')
      + '</div>'
      + '<div class="rgm-cards" data-cdm-cards>'
      + '<article class="rgm-card"><p class="rgm-to"><b data-cdm-name></b><span data-cdm-line></span></p><div data-cdm-left>' + host.leftHtml + '</div></article>'
      + '<article class="rgm-card"><p class="rgm-to"><b>To</b><span data-cdm-to></span></p><p class="rgm-subj" data-cdm-subj></p><iframe class="rgm-frame" sandbox="" title="The email" data-cdm-frame></iframe><p class="cdm-none" data-cdm-none hidden></p><p class="rgm-why" data-cdm-why hidden></p></article>'
      + '</div>'
      + '<div class="rgm-foot"><p class="rg-say" data-cdm-say role="status" aria-live="polite">' + esc(host.note) + '</p>'
      + '<button class="ghost" type="button" data-cdm="cancel">Cancel</button><button class="press" type="button" data-cdm="send">' + esc(sendLabel()) + '</button></div>';
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
    show();
  }

  /* one donor of those chosen: their certificate and their email */
  function show() {
    var d = run.list[run.at];
    if (!d) return;
    var q = function (s) { return dlg.querySelector(s); };
    if (q('[data-cdm-at]')) q('[data-cdm-at]').textContent = (run.at + 1) + ' of ' + run.list.length;
    if (q('[data-cdm="prev"]')) q('[data-cdm="prev"]').disabled = run.at === 0;
    if (q('[data-cdm="next"]')) q('[data-cdm="next"]').disabled = run.at === run.list.length - 1;
    q('[data-cdm-name]').textContent = d.name;
    q('[data-cdm-line]').textContent = host.caption(d, cd.amount);
    host.left(q('[data-cdm-left]'), d, cd.amount, function () { return run.list[run.at] === d; });
    var frame = q('[data-cdm-frame]'); var none = q('[data-cdm-none]'); var why = q('[data-cdm-why]'); var subj = q('[data-cdm-subj]');
    why.hidden = true;
    if (!d.email) {
      q('[data-cdm-to]').textContent = 'No email on record';
      subj.textContent = '';
      frame.hidden = true; none.hidden = false;
      none.textContent = 'Nothing is emailed. The ' + host.thing + ' is issued and kept under ' + host.where + ', where it can be downloaded as a PDF or emailed once you have their address.';
      return;
    }
    q('[data-cdm-to]').textContent = d.email;
    none.hidden = true;
    var id = d.key + '|' + host.draftKey(d, cd.amount);
    var put = function (r) {
      var fresh = document.createElement('iframe');
      fresh.className = 'rgm-frame';
      fresh.setAttribute('sandbox', '');
      fresh.setAttribute('title', 'The email');
      fresh.setAttribute('data-cdm-frame', '');
      fresh.setAttribute('srcdoc', r.html);
      var was = q('[data-cdm-frame]');
      was.parentNode.replaceChild(fresh, was);
      subj.textContent = r.subject;
    };
    if (run.drafts[id]) { put(run.drafts[id]); return; }
    frame.hidden = true; subj.textContent = 'Reading the email…';
    var mine = ++run.asked;
    host.draft(d, cd.amount).then(function (r) {
      run.drafts[id] = r;
      if (mine === run.asked && run.list[run.at] === d) put(r);
    }).catch(function (err) {
      if (mine !== run.asked || run.list[run.at] !== d) return;
      subj.textContent = '';
      why.hidden = false; why.textContent = (err && err.message) || 'The email could not be shown.';
    });
  }

  function sendAll() {
    var said = dlg.querySelector('[data-cdm-say]');
    var send = dlg.querySelector('[data-cdm="send"]');
    var cancel = dlg.querySelector('[data-cdm="cancel"]');
    var total = run.list.length;
    var results = [];
    run.busy = true; run.stop = false;
    send.disabled = true;
    Array.prototype.forEach.call(dlg.querySelectorAll('[data-cdm="prev"],[data-cdm="next"]'), function (b) { b.disabled = true; });
    cancel.textContent = total > 1 ? 'Stop after this one' : 'Cancel';
    cancel.disabled = total === 1;
    cancel.setAttribute('data-cdm', 'stop');
    var step = function (i) {
      if (i >= total || run.stop) return Promise.resolve();
      var d = run.list[i];
      run.at = i;
      say(said, (total > 1 ? (i + 1) + ' of ' + total + ': ' : '') + (d.email ? 'issuing and sending to ' : 'issuing for ') + d.name + '…', '');
      return host.sendOne(d, cd.amount).then(function (r) { results.push(r); return step(i + 1); });
    };
    step(0).then(function () {
      run.busy = false;
      run.done = results;
      var good = results.filter(function (r) { return r.tone === 'good'; }).length;
      var left = total - results.length;
      var cards = dlg.querySelector('[data-cdm-cards]');
      var holder = document.createElement('div');
      holder.className = 'cdm-done';
      holder.innerHTML = '<table><tbody>' + results.map(function (r) { return '<tr><td><b>' + esc(r.donor.name) + '</b></td><td data-tone="' + r.tone + '">' + esc(r.text) + '</td></tr>'; }).join('')
        + run.list.slice(results.length).map(function (d) { return '<tr><td><b>' + esc(d.name) + '</b></td><td>Not started. Still under To thank.</td></tr>'; }).join('') + '</tbody></table>';
      cards.parentNode.replaceChild(holder, cards);
      var nav = dlg.querySelector('.cdm-nav'); if (nav) nav.hidden = true;
      dlg.querySelector('.rgm-head h3').textContent = good === total ? 'Done' : 'Done, with some to look at';
      dlg.querySelector('.rgm-sub').textContent = good + ' of ' + total + (total === 1 ? ' went through.' : ' went through.') + (left ? ' ' + left + ' not started.' : '');
      say(said, '', '');
      send.hidden = true;
      cancel.disabled = false;
      cancel.textContent = 'Close';
      cancel.setAttribute('data-cdm', 'cancel');
      cancel.className = 'press';
      cd.said = { text: good + ' of ' + total + ' ' + (total === 1 ? host.thing : host.things) + ' went through.', tone: good === total ? 'good' : 'bad' };
    });
  }

  dlg.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('[data-cdm]') : null;
    if (!b || b.disabled) return;
    var what = b.getAttribute('data-cdm');
    if (what === 'cancel') { close(); return; }
    if (what === 'stop') { run.stop = true; b.disabled = true; b.textContent = 'Stopping after this one'; return; }
    if (what === 'prev' && run.at > 0) { run.at -= 1; show(); return; }
    if (what === 'next' && run.at < run.list.length - 1) { run.at += 1; show(); return; }
    if (what === 'send' && !run.busy) sendAll();
  });

  function mount(slot) {
    cd.slot = slot || null;
    if (!slot) return;
    if (!cd.donors && !cd.loading) load(); else paint();
  }
  /* something was issued elsewhere on the page: read the donors again when next shown */
  function stale() { cd.donors = null; cd.said = null; if (cd.slot && cd.slot.isConnected) load(); }
  /* the form changed what a row will carry */
  function repaint() { if (cd.donors) paint(); }

  return { mount: mount, stale: stale, reload: load, repaint: repaint };
  }

  /* ---- Certificates, Donor appreciation: the designed certificate ---------- */
  var certData = function (d, withAmount) {
    var pane = P();
    return { kind: 'donor', colour: pane ? pane.colour() : 'gold', name: d.name, line: withAmount ? d.line : d.linePlain, date: d.date, issuedOn: pane ? pane.issuedOn() : '', email: d.email, gifts: d.thanks };
  };
  var certificates = make({
    id: 'cert', url: '/api/admin/certificates?donors=1', thing: 'certificate', things: 'certificates', Thing: 'Certificate',
    column: 'On the certificate', amountTick: 'Say the amount on the certificate', where: 'Issued certificates', mailAttr: 'data-ct-mail',
    note: 'The certificate number and its link are filled in when it is issued.',
    line: function (d, withAmount) { return withAmount ? d.line : d.linePlain; },
    blocked: function (d) { return d.nameProblem || ''; },
    caption: function (d, withAmount) { var x = certData(d, withAmount); return x.line + (x.date ? ' · ' + day(x.date) : ''); },
    leftHtml: '<canvas class="ctm-cert" width="1120" height="792" aria-label="The certificate as it will go"></canvas>',
    left: function (box, d, withAmount, still) {
      var cc = C(); var canvas = box.querySelector('canvas'); var x = certData(d, withAmount);
      if (!cc || !canvas) return;
      var drawn = { kind: 'donor', colour: x.colour, name: x.name, line: x.line, date: x.date, issuedOn: x.issuedOn, number: '' };
      cc.draw(canvas, drawn, 2);
      cc.load().then(function () { if (still()) cc.draw(canvas, drawn, 2); }, function () {});
    },
    draftKey: function (d, withAmount) { var x = certData(d, withAmount); return x.line + '|' + x.colour + '|' + x.issuedOn; },
    draft: function (d, withAmount) { return api('/api/admin/certificates', { method: 'POST', body: Object.assign({ action: 'draft' }, certData(d, withAmount)) }); },
    fill: function (d, withAmount) { if (P()) P().fill({ name: d.name, email: d.email, line: withAmount ? d.line : d.linePlain, date: d.date, gifts: d.thanks }); },
    added: function (rows) { if (P()) P().added(rows); },
    /* One donor: issued, then (with an email) drawn and sent with the server's
       own preview token. Resolves to what happened; never rejects. */
    sendOne: function (d, withAmount) {
      var out = { donor: d, certificate: null, tone: 'bad', text: '' };
      return api('/api/admin/certificates', { method: 'POST', body: Object.assign({ action: 'issue' }, certData(d, withAmount)) }).then(function (r) {
        var cert = r.certificate;
        out.certificate = cert;
        if (!d.email) { out.tone = 'good'; out.text = 'Issued ' + cert.number + '. No email on record: download it from Issued certificates.'; return out; }
        var cc = C();
        if (!cc) { out.text = 'Issued ' + cert.number + ', not emailed: the certificate could not be drawn here. Use Email in Issued certificates.'; return out; }
        return api('/api/admin/certificates', { method: 'POST', body: { action: 'preview', number: cert.number, email: d.email } }).then(function (p) {
          return cc.pdf({ kind: cert.kind, colour: cert.colour, line: cert.line, date: cert.date, name: cert.name, issuedOn: cert.issuedOn, number: cert.number }).then(base64).then(function (pdf) {
            return api('/api/admin/certificates', { method: 'POST', body: { action: 'email', number: cert.number, email: p.to, token: p.token, pdf: pdf } });
          });
        }).then(function (m) {
          out.tone = 'good';
          out.text = (m.state === 'sent' ? 'Sent to ' : 'Queued for ') + m.to + ' · ' + cert.number + (m.reason ? '. ' + m.reason : '');
          out.certificate = Object.assign({}, cert, { email: m.to, sent: { to: m.to, at: new Date().toISOString(), state: m.state } });
          return out;
        }).catch(function (err) {
          out.text = 'Issued ' + cert.number + ', not emailed: ' + ((err && err.message) || 'it could not be sent') + ' Use Email in Issued certificates.';
          return out;
        });
      }).catch(function (err) {
        out.text = 'Not issued: ' + ((err && err.message) || 'it could not be issued.');
        return out;
      });
    }
  });

  /* ---- Letter studio, Certificate of appreciation: the letter as written ----
     The letter is the one in the form as it stands (its words, its date, the
     signature, the seal and where they sit), made out to each donor: their
     name where it says [Name] (or names whoever is in the form now), the sum
     of their gifts where it says [Amount], their address above it. */
  var letterFor = function (d) {
    var studio = LS();
    var v = studio.values();
    var now = studio.shown();
    var blank = function (text) {
      var t = String(text || '');
      if (now.name) t = t.split(now.name).join('[Name]');
      if (now.amount) t = t.split(now.amount).join('[Amount]');
      return t;
    };
    var named = false; var priced = false;
    ['subject', 'salutation', 'body', 'closing'].forEach(function (k) {
      var t = blank(v[k]);
      if (t.indexOf('[Name]') !== -1) named = true;
      if (t.indexOf('[Amount]') !== -1) priced = true;
      v[k] = t.split('[Name]').join(d.name).split('[Amount]').join(d.amount || '[Amount]');
    });
    v.recipient = named ? (d.addressBlock || '') : (d.recipient || d.name);
    if (!v.recipient) v.recipient = named ? '' : d.name;
    /* dated the day their donation came in, in India (owner, 1 Dec 2026: "how
       come date is 21nov for all.. the date has to be date when the donation
       came in"): the latest of the gifts it thanks, never the form's date */
    if (d.date) v.date = d.date;
    v.email = d.email || '';
    v.person = { id: '', name: d.name, email: d.email || '', mobile: d.mobile || '' };
    v.name = d.name;
    v.amount = priced ? d.amount : '';
    v.donation = d.thanks[0] || '';
    v.gifts = d.thanks;
    return v;
  };
  var letterSays = function () {
    var studio = LS();
    if (!studio) return false;
    var v = studio.values(); var now = studio.shown();
    var text = [v.subject, v.body, v.closing].join(' ');
    return text.indexOf('[Amount]') !== -1 || Boolean(now.amount && text.indexOf(now.amount) !== -1);
  };
  var pdfs = {};
  var letters = make({
    id: 'letter', url: '/api/admin/letters?donors=1', thing: 'letter', things: 'letters', Thing: 'Letter',
    column: 'In the letter', amountTick: '', where: 'Letters issued', mailAttr: 'data-ls-mail',
    note: 'The letter is the one in the form below, made out to each donor and dated the day their donation came in. Its reference is given when it is issued.',
    line: function (d) { return (letterSays() ? 'Thanked for ' + d.amount : 'The letter does not say an amount') + (d.date ? ', dated ' + day(d.date) : ''); },
    blocked: function () { return ''; },
    caption: function (d) { return (letterSays() ? d.amount + ' · ' : '') + (d.date ? 'Dated ' + day(d.date) + ' · ' : '') + (d.addressBlock ? d.addressBlock.split('\n').join(', ') : 'No address on record'); },
    leftHtml: '<div class="cdm-pages" aria-label="The letter as it will go"><p class="cdm-none">Making the letter…</p></div>',
    left: function (box, d, withAmount, still) {
      var holder = box.querySelector('.cdm-pages');
      var letter = letterFor(d);
      var id = d.key + '|' + JSON.stringify(letter);
      var put = function (b64) { if (still() && LS()) LS().drawInto(holder, b64).catch(function () { holder.innerHTML = '<p class="rgm-why">The letter could not be drawn here.</p>'; }); };
      if (pdfs[id]) { put(pdfs[id]); return; }
      holder.innerHTML = '<p class="cdm-none">Making the letter…</p>';
      api('/api/admin/letters', { method: 'POST', body: { action: 'preview', letter: letter } }).then(function (r) { pdfs = {}; pdfs[id] = r.pdf; put(r.pdf); })
        .catch(function (err) { if (still()) holder.innerHTML = '<p class="rgm-why">' + esc((err && err.message) || 'The letter could not be made.') + '</p>'; });
    },
    draftKey: function (d) { var l = letterFor(d); return l.subject + '|' + l.date; },
    draft: function (d) { return api('/api/admin/letters', { method: 'POST', body: { action: 'mail-draft', letter: letterFor(d) } }); },
    /* the letter as the form has it now, with [Name] and [Amount] where each
       donor's go: what is kept and sent when a time comes */
    auto: {
      url: '/api/admin/letters',
      note: 'Sends the letter in the form below, as it stands when you save, to every donor under To thank who has an email. Each letter is dated the day the donation came in and appears under Letters issued and in Who it has been sent to. Save again after changing the letter.',
      letter: function () {
        var studio = LS();
        if (!studio) return null;
        var v = studio.values(); var now = studio.shown();
        ['subject', 'salutation', 'body', 'closing'].forEach(function (k) {
          var t = String(v[k] || '');
          if (now.name) t = t.split(now.name).join('[Name]');
          if (now.amount) t = t.split(now.amount).join('[Amount]');
          v[k] = t;
        });
        return { subject: v.subject, salutation: v.salutation, body: v.body, closing: v.closing, signed: v.signed, sealed: v.sealed, signName: v.signName, layout: v.layout };
      }
    },
    fill: function (d) { if (LS()) LS().choose(d); },
    added: function (rows) { if (LS()) LS().added(rows); },
    sendOne: function (d) {
      var out = { donor: d, certificate: null, tone: 'bad', text: '' };
      return api('/api/admin/letters', { method: 'POST', body: { action: 'issue', letter: letterFor(d) } }).then(function (r) {
        var row = r.letter;
        out.certificate = row;
        if (!d.email) { out.tone = 'good'; out.text = 'Issued ' + row.number + '. No email on record: download it from Letters issued.'; return out; }
        return api('/api/admin/letters', { method: 'POST', body: { action: 'email', number: row.number, email: d.email } }).then(function (m) {
          out.tone = 'good';
          out.text = (m.state === 'sent' ? 'Sent to ' : 'Queued for ') + m.to + ' · ' + row.number + (m.reason ? '. ' + m.reason : '');
          out.certificate = m.letter || row;
          return out;
        }).catch(function (err) {
          out.text = 'Issued ' + row.number + ', not emailed: ' + ((err && err.message) || 'it could not be sent') + ' Use Email in Letters issued.';
          return out;
        });
      }).catch(function (err) {
        out.text = 'Not issued: ' + ((err && err.message) || 'it could not be issued.');
        return out;
      });
    }
  });

  window.PFADonors = { certificates: certificates, letters: letters };
  /* the name the certificates pane knows it by */
  window.PFACertDonors = certificates;
}());
