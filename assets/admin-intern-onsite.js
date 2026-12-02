/* On-site interns, in the panel (admin.html; the server side is
   lib/routes/admin/intern-onsite.js).

   Owner, 2 Dec 2026: "let there be a on-site internship section as well to
   manage onsite".

   A register PFA keeps: who is interning in person, where and under whom,
   their dates, the days they came, and when they are done. A super
   administrator issues the completion letter. On-site interns have no
   login; the online internship is the one with a portal.

   Kept out of admin.html for its size ceiling; admin.html calls
   PFAOnsite.pane() when the section is opened. */
(function () {
  'use strict';
  var A = window.PFAAdmin;
  if (!A || window.PFAOnsite) return;
  var esc = A.esc;
  var URL_ = '/api/admin/intern-onsite';
  var st = { data: null, open: '', form: null, f: { status: 'active', place: '', q: '' }, said: null, ask: '' };

  var style = document.createElement('style');
  style.textContent = [
    '.os{display:grid;gap:16px;min-width:0;max-width:1100px}.os *{box-sizing:border-box}',
    '.os p{margin:0;font-size:14px;line-height:1.55;overflow-wrap:anywhere}',
    '.os h4{margin:0;font-size:15px}',
    '.os__say{min-height:1.5em}.os__say[data-tone="bad"]{color:#a3251f;font-weight:600}.os__say[data-tone="good"]{color:#1f6b3a}',
    '.os__f,.os__acts{display:flex;flex-wrap:wrap;gap:10px 12px;align-items:flex-end}',
    '.os__acts{align-items:center;gap:8px 10px}',
    '.os label{display:grid;grid-template-columns:minmax(0,1fr);gap:5px;min-width:0;font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted)}',
    '.os input,.os select,.os textarea{min-height:40px;padding:8px 10px;border:1px solid var(--line);background:var(--paper);font:inherit;font-size:14px;color:var(--ink);max-width:100%;width:100%;border-radius:0;letter-spacing:0;text-transform:none}',
    '.os textarea{min-height:76px;line-height:1.5;resize:vertical}',
    '.os input:focus,.os select:focus,.os textarea:focus{outline:none;border-color:var(--ink)}',
    '.os__f label{flex:0 1 190px}',
    '.os__grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:10px 12px}',
    '.os .ghost{min-height:40px;height:auto;padding:8px 14px}',
    '.os .press{display:inline-flex;width:auto;align-items:center;min-height:40px;padding:0 20px}',
    '.os .press:disabled,.os .ghost:disabled{opacity:.45;cursor:default}',
    '.os__rows{display:grid;border:1px solid var(--line)}',
    '.os__row{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1.2fr) auto;gap:4px 14px;align-items:center;padding:11px 14px;border:0;border-bottom:1px solid var(--line);background:none;font:inherit;color:inherit;text-align:left;width:100%;cursor:pointer}',
    '.os__row:last-child{border-bottom:0}.os__row:hover{background:#faf9f7}.os__row[data-open]{background:#f6f5f2}',
    '.os__row b{font-size:14px;overflow-wrap:anywhere}.os__row span{font-size:13px;color:var(--muted);overflow-wrap:anywhere}',
    '.os__row em{font-style:normal;font-weight:700;white-space:nowrap;justify-self:end}',
    '.os__chip{display:inline-block;padding:3px 8px;border:1px solid var(--ink);font-size:10px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;line-height:1.3;white-space:nowrap;color:var(--ink)}',
    '.os__chip[data-s="active"]{background:var(--ink);color:#fff}',
    '.os__chip[data-s="completed"]{background:#1f6b3a;border-color:#1f6b3a;color:#fff}',
    '.os__chip[data-s="withdrawn"]{border-color:var(--line);color:var(--muted)}',
    '.os__pane{border:1px solid var(--ink);padding:16px;display:grid;gap:12px;min-width:0}',
    '.os__sec{border-top:1px solid var(--line);padding-top:12px;display:grid;gap:10px}',
    '.os__days{margin:0;padding:0;list-style:none;display:grid;gap:6px;max-height:260px;overflow:auto}',
    '.os__days li{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline;font-size:14px;line-height:1.5;overflow-wrap:anywhere}',
    '.os .linkish{color:inherit;text-decoration:underline;text-underline-offset:3px;background:none;border:0;padding:0;font:inherit;font-size:13px;cursor:pointer}',
    '@media (max-width:640px){.os__row{grid-template-columns:minmax(0,1fr) auto}.os__row span.x{grid-column:1 / -1}.os__f label{flex:1 1 44%}}'
  ].join('\n');
  document.head.appendChild(style);

  function node() { return document.querySelector('[data-pane="onsite"]'); }
  function hours(m) { m = Math.max(0, Math.round(Number(m) || 0)); return Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') + ' min'; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function opt(v, label, now) { return '<option value="' + esc(v) + '"' + (String(v) === String(now) ? ' selected' : '') + '>' + esc(label) + '</option>'; }
  function val(sel) { var e = node().querySelector(sel); return e ? e.value.trim() : ''; }
  function say(text, tone) { st.said = text ? { text: text, tone: tone || '' } : null; var p = node() && node().querySelector('[data-os-say]'); if (p) { p.textContent = text || ''; p.setAttribute('data-tone', tone || ''); } }
  function fail(e) { say((e && e.message) || 'That could not be done just now.', 'bad'); }
  function post(body) { return A.api(URL_, { method: 'POST', body: body }); }
  function today() { var d = new Date(Date.now() + 330 * 60000); return d.toISOString().slice(0, 10); }

  function form(r) {
    r = r || {};
    var f = function (k, label, type, extra) { return '<label>' + label + '<input type="' + (type || 'text') + '" data-os-i="' + k + '" value="' + esc(r[k] || '') + '"' + (extra || '') + '></label>'; };
    return '<div class="os__pane" data-os-form><h4>' + (r.id ? 'Correct the details of ' + esc(r.name) : 'Add an on-site intern') + '</h4><div class="os__grid">'
      + f('name', 'Full name', 'text', ' maxlength="120" autocomplete="off"') + f('place', 'Where: shelter, hospital or office', 'text', ' maxlength="120" list="osPlaces"') + f('startDate', 'First day', 'date') + f('endDate', 'Last day, if known', 'date')
      + f('supervisor', 'Works under', 'text', ' maxlength="120"') + f('institution', 'College or institution', 'text', ' maxlength="160"') + f('email', 'Email', 'email', ' maxlength="160" autocomplete="off"') + f('mobile', 'Mobile, 10 digits', 'tel', ' maxlength="10" inputmode="numeric" autocomplete="off"')
      + '</div><label>What they will work on<input type="text" maxlength="300" data-os-i="work" value="' + esc(r.work || '') + '"></label><label>Notes, for PFA only<textarea maxlength="1200" data-os-i="notes">' + esc(r.notes || '') + '</textarea></label>'
      + '<datalist id="osPlaces">' + ((st.data && st.data.places) || []).map(function (p) { return '<option value="' + esc(p) + '">'; }).join('') + '</datalist>'
      + '<div class="os__acts"><button type="button" class="press" data-os="save">' + (r.id ? 'Save' : 'Add to the register') + '</button><button type="button" class="ghost" data-os="form-close">Close</button></div></div>';
  }
  function pane(r) {
    var sup = st.data.role === 'super';
    var out = '<div class="os__pane"><div class="os__acts"><h4>' + esc(r.name) + '</h4><span class="os__chip" data-s="' + r.status + '">' + esc(r.statusWord) + '</span><span class="note">' + esc(r.id) + '</span></div>'
      + '<p>' + esc(r.place) + (r.supervisor ? ', under ' + esc(r.supervisor) : '') + '. ' + esc(r.startDate) + (r.endDate ? ' to ' + esc(r.endDate) : ' onward') + '.' + (r.institution ? ' ' + esc(r.institution) + '.' : '') + '</p>'
      + (r.work ? '<p><b>Work:</b> ' + esc(r.work) + '</p>' : '') + (r.email || r.mobile ? '<p class="note">' + esc([r.email, r.mobile].filter(Boolean).join(', ')) + '</p>' : '') + (r.notes ? '<p class="note">' + esc(r.notes) + '</p>' : '')
      + '<div class="os__acts"><button type="button" class="ghost" data-os="edit">Correct the details</button>'
      + (r.status !== 'active' ? '<button type="button" class="ghost" data-os="status" data-to="active">Back to interning now</button>' : '<button type="button" class="ghost" data-os="status" data-to="completed">Mark completed</button><button type="button" class="ghost" data-os="status" data-to="withdrawn">Left early</button>') + '</div>';
    if (st.form && st.form.id === r.id) out += form(st.form);
    out += '<div class="os__sec"><p><b>Attendance:</b> ' + plural(r.days, 'day', 'days') + ', ' + esc(r.hours) + '.</p><div class="os__f"><label>Day<input type="date" data-os-d="date" max="' + today() + '" value="' + today() + '"></label><label>Hours<select data-os-d="h">' + [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(function (h) { return opt(h, h, 6); }).join('') + '</select></label><label>Minutes<select data-os-d="m">' + [0, 15, 30, 45].map(function (m) { return opt(m, m, 0); }).join('') + '</select></label><label style="flex:1 1 200px">Note<input type="text" maxlength="200" data-os-d="note"></label><button type="button" class="press" data-os="mark">Mark the day</button></div>'
      + (r.attendance.length ? '<ul class="os__days">' + r.attendance.map(function (d) { return '<li><b>' + esc(d.date) + '</b><span>' + esc(hours(d.minutes)) + (d.note ? ', ' + esc(d.note) : '') + '</span><button type="button" class="linkish" data-os="unmark" data-date="' + esc(d.date) + '">Take off</button></li>'; }).join('') + '</ul>' : '<p class="note">No day is marked yet. Marking the same day again corrects it.</p>') + '</div>';
    out += '<div class="os__sec"><p><b>Completion letter:</b> ' + (r.completionLetter ? esc(r.completionLetter) + ', issued. It is in Certificates and letters.' : sup ? 'on letterhead, signed and numbered, emailed to the intern if an email is on record. Issuing it marks them completed.' : 'a super administrator issues it.') + '</p>'
      + (sup && !r.completionLetter ? '<div class="os__f"><label>Internship began<input type="date" data-os-l="startDate" value="' + esc(r.startDate) + '"></label><label>Internship ended<input type="date" data-os-l="endDate" value="' + esc(r.endDate || r.lastDay) + '"></label><button type="button" class="press" data-os="letter">Issue the completion letter</button></div>' : '') + '</div>';
    return out + '</div>';
  }
  function draw() {
    var n = node(); if (!n) return;
    var d = st.data;
    var head = '<p class="os__say" data-os-say role="status" aria-live="polite"' + (st.said ? ' data-tone="' + esc(st.said.tone) + '"' : '') + '>' + (st.said ? esc(st.said.text) : '') + '</p>';
    if (!d) { n.innerHTML = '<div class="os">' + head + '<p class="note">Reading the register...</p></div>'; return; }
    var f = st.f;
    var shown = d.rows.filter(function (r) { return (!f.status || r.status === f.status) && (!f.place || r.place === f.place) && (!f.q || (r.name + ' ' + r.id + ' ' + r.email + ' ' + r.mobile + ' ' + r.supervisor + ' ' + r.institution).toLowerCase().indexOf(f.q.toLowerCase()) !== -1); });
    var out = '<div class="os">' + head
      + '<p>People interning in person at a PFA shelter, hospital or office. PFA keeps this register; on-site interns do not sign in anywhere. <b>' + d.totals.active + ' interning now</b>, ' + d.totals.completed + ' completed, ' + d.totals.withdrawn + ' left early; ' + esc(hours(d.totals.minutes)) + ' of attendance marked.</p>'
      + '<div class="os__f"><label>Status<select data-os-f="status">' + opt('active', 'Interning now', f.status) + opt('completed', 'Completed', f.status) + opt('withdrawn', 'Left early', f.status) + opt('', 'Everyone', f.status) + '</select></label><label>Place<select data-os-f="place">' + opt('', 'Every place', f.place) + d.places.map(function (p) { return opt(p, p, f.place); }).join('') + '</select></label><label>Search<input type="search" data-os-f="q" value="' + esc(f.q) + '" placeholder="Name, number or college"></label>'
      + '<button type="button" class="press" data-os="new">Add an on-site intern</button><button type="button" class="ghost" data-os="csv">CSV</button></div>';
    if (st.form && !st.form.id) out += form(st.form);
    out += shown.length ? '<div class="os__rows">' + shown.map(function (r) {
      return '<button type="button" class="os__row" data-os="open" data-id="' + esc(r.id) + '"' + (st.open === r.id ? ' data-open' : '') + '><b>' + esc(r.name) + '</b><span class="x">' + esc(r.place + ' · ' + r.startDate + (r.endDate ? ' to ' + r.endDate : ' onward')) + ' <span class="os__chip" data-s="' + r.status + '">' + esc(r.statusWord) + '</span></span><em>' + plural(r.days, 'day', 'days') + '</em></button>' + (st.open === r.id ? pane(r) : '');
    }).join('') + '</div>' : '<p class="note">' + (d.rows.length ? 'Nobody matches.' : 'Nobody is on the register yet. Add the first on-site intern.') + '</p>';
    n.innerHTML = out + '</div>';
  }
  function load(keep) {
    if (!keep) st.said = null;
    draw();
    return A.api(URL_).then(function (d) { st.data = d; draw(); }).catch(fail);
  }
  function done(text) { return function () { st.said = { text: text, tone: 'good' }; st.ask = ''; return load(true); }; }

  function click(e) {
    var b = e.target.closest('[data-os]');
    if (!b || b.disabled) return;
    var what = b.getAttribute('data-os');
    var n = node();
    if (what === 'open') { st.open = st.open === b.getAttribute('data-id') ? '' : b.getAttribute('data-id'); st.form = null; st.ask = ''; draw(); return; }
    if (what === 'new') { st.form = { startDate: today() }; st.open = ''; draw(); return; }
    if (what === 'edit') { st.form = st.data.rows.filter(function (r) { return r.id === st.open; })[0]; draw(); return; }
    if (what === 'form-close') { st.form = null; draw(); return; }
    if (what === 'save') {
      var body = { action: 'save', id: st.form.id || '' };
      [].forEach.call(n.querySelectorAll('[data-os-form] [data-os-i]'), function (el) { body[el.getAttribute('data-os-i')] = el.value.trim(); });
      st.form = Object.assign({}, st.form, body);
      post(body).then(function (r) { st.form = null; st.open = r.intern.id; if (st.f.status && st.f.status !== r.intern.status) st.f.status = ''; return done(r.created ? r.intern.name + ' is on the register as ' + r.intern.id + '.' : 'Saved.')(); }).catch(fail);
      return;
    }
    if (what === 'mark') {
      post({ action: 'mark', id: st.open, date: val('[data-os-d="date"]'), minutes: Number(val('[data-os-d="h"]')) * 60 + Number(val('[data-os-d="m"]')), note: val('[data-os-d="note"]') }).then(done('Marked.')).catch(fail);
      return;
    }
    if (what === 'unmark') { post({ action: 'mark', id: st.open, date: b.getAttribute('data-date'), remove: true }).then(done('Taken off.')).catch(fail); return; }
    if (what === 'status') {
      var to = b.getAttribute('data-to');
      if (st.f.status) st.f.status = '';
      post({ action: 'status', id: st.open, to: to }).then(done(to === 'active' ? 'Back to interning now.' : to === 'completed' ? 'Marked completed.' : 'Marked as left early.')).catch(fail);
      return;
    }
    if (what === 'letter') {
      var s = val('[data-os-l="startDate"]'); var en = val('[data-os-l="endDate"]');
      if (st.ask !== st.open + s + en) { st.ask = st.open + s + en; say('Press again to issue the completion letter for ' + s + ' to ' + (en || '(no last day yet)') + '. It is emailed at once if an email is on record.'); return; }
      say('Issuing...'); if (st.f.status) st.f.status = '';
      post({ action: 'letter', id: st.open, startDate: s, endDate: en }).then(function (r) {
        return done(r.already ? 'This intern already has letter ' + r.number + '. Nothing new was issued.' : 'Letter ' + r.number + ' issued' + (r.emailed ? ' and emailed to ' + r.email + '.' : '. It was not emailed: ' + (r.why || 'no email') + '. Download it from Certificates and letters.'))();
      }).catch(fail);
      return;
    }
    if (what === 'csv') {
      A.token().then(function (t) { return fetch(URL_ + '?format=csv', { headers: { Authorization: 'Bearer ' + t } }); }).then(function (r) { if (!r.ok) throw new Error('The file could not be made.'); return r.blob(); }).then(function (blob) {
        var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'pfa-on-site-interns.csv'; document.body.appendChild(a); a.click(); a.remove(); say('Downloaded.', 'good');
      }).catch(fail);
    }
  }
  function change(e) {
    var k = e.target.getAttribute('data-os-f');
    if (!k) return;
    st.f[k] = e.target.value; st.open = '';
    draw();
    if (k === 'q') { var q = node().querySelector('[data-os-f="q"]'); q.focus(); }
  }

  var bound = null;
  window.PFAOnsite = {
    pane: function () {
      var n = node(); if (!n) return;
      if (bound !== n) { bound = n; n.addEventListener('click', click); n.addEventListener('change', change); }
      load();
    }
  };
})();
