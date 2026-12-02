/* Intern timesheets and the examination, in the panel's Internship section
   (admin.html; the server side is lib/routes/admin/intern-work.js).

   Owner, 2 Dec 2026: "Provide an admin dashboard for timesheets, missing
   submissions, hours, assessments, results, question-bank management, and
   email delivery."

   One block with seven tabs, each fetched when it is opened:
     Overview     what is waiting, a line each
     Timesheets   filters, each day to open, approve, send back or reopen;
                  CSV and PDF; the deadline, reminders and the report
     Missing      who owed a week and sent nothing
     Hours        each intern's first and last day and hours; a super
                  administrator issues the completion certificate and letter
     Examination  settings, attempts, marking written answers, follow-up
     Questions    the bank: review, publish, retire, edit, versions
     Email        each report to the forms inbox and its delivery

   Kept out of admin.html for its size ceiling. It uses the panel's helpers
   on window.PFAAdmin; admin.html calls PFAInternWork.mount(node). */
(function () {
  'use strict';
  var A = window.PFAAdmin;
  if (!A || window.PFAInternWorkAdmin) return;
  var esc = A.esc;
  var URL_ = '/api/admin/intern-work';
  var box = null;
  var st = { tab: 'home', home: null, sheets: null, f: { intern: '', from: '', to: '', project: '', status: '' }, open: '', exam: null, attempt: null, qs: null, qf: { category: '', status: 'review', q: '' }, ticked: {}, editing: null, mail: null, said: null, busy: false, done: {} };
  var TABS = [['home', 'Overview'], ['sheets', 'Timesheets'], ['missing', 'Missing'], ['hours', 'Hours and completion'], ['exam', 'Examination'], ['questions', 'Question bank'], ['mail', 'Email']];
  var DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var CATS = { law: 'Law', situational: 'Situation', site: 'PFA website' };

  var style = document.createElement('style');
  style.textContent = [
    '.aw{display:grid;gap:16px;min-width:0}.aw *{box-sizing:border-box}',
    '.aw__tabs{display:flex;gap:6px;overflow-x:auto;padding-bottom:4px;-webkit-overflow-scrolling:touch}',
    '.aw__tabs button{flex:none;min-height:40px;padding:0 14px;border:1px solid var(--line);background:var(--paper);font:inherit;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--ink);cursor:pointer;white-space:nowrap}',
    '.aw__tabs button[aria-pressed="true"]{background:var(--ink);border-color:var(--ink);color:#fff}',
    '.aw p{margin:0;font-size:14px;line-height:1.55;overflow-wrap:anywhere}',
    '.aw h4{margin:0;font-size:15px}',
    '.aw__say{min-height:1.5em}.aw__say[data-tone="bad"]{color:#a3251f;font-weight:600}.aw__say[data-tone="good"]{color:#1f6b3a}',
    '.aw__cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:12px}',
    '.aw__card{border:1px solid var(--line);padding:14px 16px;display:grid;gap:6px;align-content:start}',
    '.aw__card b{font-size:22px;line-height:1.1}',
    '.aw__card span{font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted)}',
    '.aw__f{display:flex;flex-wrap:wrap;gap:10px 12px;align-items:flex-end}',
    '.aw__f label{display:grid;gap:5px;min-width:0;font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted)}',
    '.aw__f label.wide{flex:1 1 100%}',
    '.aw input,.aw select,.aw textarea{min-height:40px;padding:8px 10px;border:1px solid var(--line);background:var(--paper);font:inherit;font-size:14px;color:var(--ink);max-width:100%;border-radius:0;letter-spacing:0;text-transform:none}',
    '.aw textarea{width:100%;min-height:76px;line-height:1.5;resize:vertical}',
    '.aw input:focus,.aw select:focus,.aw textarea:focus{outline:none;border-color:var(--ink)}',
    '.aw input[type="checkbox"],.aw input[type="radio"]{min-height:0;width:18px;height:18px;padding:0;margin:0;flex:none;accent-color:#111}',
    '.aw__check{display:flex!important;flex-direction:row;gap:10px;align-items:flex-start;font-size:14px!important;letter-spacing:0!important;text-transform:none!important;color:var(--ink)!important;line-height:1.45}',
    '.aw__acts{display:flex;flex-wrap:wrap;gap:8px 10px;align-items:center}',
    '.aw .ghost{min-height:40px;height:auto;padding:8px 14px}',
    '.aw .press{display:inline-flex;width:auto;align-items:center;min-height:40px;padding:0 20px}',
    '.aw .press:disabled,.aw .ghost:disabled{opacity:.45;cursor:default}',
    '.aw__rows{display:grid;border:1px solid var(--line)}',
    '.aw__row{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr) auto;gap:4px 14px;align-items:center;padding:11px 14px;border-bottom:1px solid var(--line);background:none;border-left:0;border-right:0;border-top:0;font:inherit;color:inherit;text-align:left;width:100%}',
    '.aw__row:last-child{border-bottom:0}',
    'button.aw__row{cursor:pointer}button.aw__row:hover{background:#faf9f7}',
    '.aw__row b{font-size:14px;overflow-wrap:anywhere}.aw__row span{font-size:13px;color:var(--muted);overflow-wrap:anywhere}',
    '.aw__row em{font-style:normal;font-weight:700;white-space:nowrap;justify-self:end}',
    '.aw__row[data-open]{background:#f6f5f2}',
    '.aw__chip{display:inline-block;padding:3px 8px;border:1px solid var(--ink);font-size:10px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;line-height:1.3;white-space:nowrap}',
    '.aw__chip[data-s="submitted"],.aw__chip[data-s="review"],.aw__chip[data-s="pending"],.aw__chip[data-s="queued"],.aw__chip[data-s="retrying"]{background:var(--ink);color:#fff}',
    '.aw__chip[data-s="approved"],.aw__chip[data-s="published"],.aw__chip[data-s="pass"],.aw__chip[data-s="sent"]{background:#1f6b3a;border-color:#1f6b3a;color:#fff}',
    '.aw__chip[data-s="changes"],.aw__chip[data-s="fail"],.aw__chip[data-s="failed"],.aw__chip[data-s="no-inbox"]{background:#a3251f;border-color:#a3251f;color:#fff}',
    '.aw__chip[data-s="draft"],.aw__chip[data-s="retired"],.aw__chip[data-s="open"]{border-color:var(--line);color:var(--muted)}',
    '.aw__pane{border:1px solid var(--ink);padding:16px;display:grid;gap:12px;min-width:0}',
    '.aw__task{border-top:1px solid var(--line);padding-top:10px;display:grid;gap:4px}',
    '.aw__pane ul{margin:0;padding-left:18px;font-size:14px;line-height:1.55}.aw__pane li{overflow-wrap:anywhere}',
    '.aw__pane a,.aw .linkish{color:inherit;text-decoration:underline;text-underline-offset:3px;background:none;border:0;padding:0;font:inherit;font-size:14px;cursor:pointer}',
    '.aw__q{white-space:pre-line}',
    '.aw__grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr));gap:10px 12px}',
    '.aw__grid label{display:grid;gap:5px;font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);min-width:0}',
    '.aw__grid input,.aw__grid select{width:100%}',
    '.aw__lab{display:grid;grid-template-columns:minmax(0,1fr);gap:5px;font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);min-width:0}',
    '.aw__choice{display:grid;grid-template-columns:auto minmax(0,1fr);gap:10px;align-items:center}',
    '.aw__choice input[type="text"]{width:100%}',
    '.aw__rub{display:grid;grid-template-columns:minmax(0,1fr) 74px;gap:8px}',
    '.aw__prev{width:100%;height:min(70vh,560px);border:1px solid var(--line)}',
    '.aw__prev img{max-width:100%;height:auto;display:block}',
    '@media (max-width:640px){.aw__row{grid-template-columns:minmax(0,1fr) auto}.aw__row span.x{grid-column:1 / -1}.aw__f label{flex:1 1 44%}.aw__f input,.aw__f select{width:100%}}'
  ].join('\n');
  document.head.appendChild(style);

  function hours(m) { m = Math.max(0, Math.round(Number(m) || 0)); return Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') + ' min'; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function when(iso) { if (!iso) return ''; try { return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }); } catch (_) { return iso; } }
  function clock(s) { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
  function chip(s, word) { return '<span class="aw__chip" data-s="' + esc(s) + '">' + esc(word || s) + '</span>'; }
  function say(text, tone) { st.said = text ? { text: text, tone: tone || '' } : null; var p = box && box.querySelector('[data-aw-say]'); if (p) { p.textContent = text || ''; p.setAttribute('data-tone', tone || ''); } }
  function qs(o) { return Object.keys(o).filter(function (k) { return o[k] !== '' && o[k] != null; }).map(function (k) { return k + '=' + encodeURIComponent(o[k]); }).join('&'); }
  function get(q) { return A.api(URL_ + '?' + q); }
  function post(body) { return A.api(URL_, { method: 'POST', body: body }); }
  function opt(v, label, now) { return '<option value="' + esc(v) + '"' + (String(v) === String(now) ? ' selected' : '') + '>' + esc(label) + '</option>'; }
  function val(sel) { var e = box.querySelector(sel); return e ? (e.type === 'checkbox' ? e.checked : e.value) : ''; }
  function fail(e) { st.busy = false; say((e && e.message) || 'That could not be done just now.', 'bad'); }
  /* a file or a download, fetched with the administrator's sign-in */
  function blob(q) {
    return A.token().then(function (t) { return fetch(URL_ + '?' + q, { headers: { Authorization: 'Bearer ' + t } }); }).then(function (r) {
      if (!r.ok) throw new Error('That could not be opened.');
      var name = (/filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '') || [0, 'download'])[1];
      return r.blob().then(function (b) { return { blob: b, name: name, inline: /^inline/.test(r.headers.get('Content-Disposition') || ''), type: r.headers.get('Content-Type') || '' }; });
    });
  }
  function saveAs(x) { var a = document.createElement('a'); a.href = URL.createObjectURL(x.blob); a.download = x.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000); }

  /* ---- drawing ----------------------------------------------------------- */

  function shell(inner) {
    return '<div class="aw"><div class="aw__tabs" role="group" aria-label="Timesheets and examination">' + TABS.map(function (t) { return '<button type="button" data-aw="tab" data-tab="' + t[0] + '" aria-pressed="' + (st.tab === t[0]) + '">' + t[1] + '</button>'; }).join('') + '</div>'
      + '<p class="aw__say" data-aw-say role="status" aria-live="polite"' + (st.said ? ' data-tone="' + esc(st.said.tone) + '"' : '') + '>' + (st.said ? esc(st.said.text) : '') + '</p>' + inner + '</div>';
  }
  function loading() { return '<p class="note">Reading...</p>'; }

  function home() {
    var h = st.home;
    if (!h) return loading();
    var card = function (n, label, line, tab) { return '<div class="aw__card"><span>' + label + '</span><b>' + esc(n) + '</b><p>' + line + '</p><div class="aw__acts"><button type="button" class="ghost" data-aw="tab" data-tab="' + tab + '">Open</button></div></div>'; };
    var last = h.mail.last;
    return '<div class="aw__cards">'
      + card(h.sheets.waiting, 'Timesheets to review', plural(h.sheets.waiting, 'day is', 'days are') + ' submitted and waiting.', 'sheets')
      + card(h.sheets.missing, 'Weeks missed', 'An intern owed the week and sent nothing, in the last four weeks.', 'missing')
      + card(h.sheets.hours, 'Hours submitted', 'By ' + plural(h.sheets.interns, 'intern', 'interns') + ', submitted or approved.', 'hours')
      + card(h.exam.toGrade, 'Written answers to mark', plural(h.exam.attempts, 'attempt', 'attempts') + ' so far. The examination is ' + (h.exam.open ? 'open' : 'closed') + '.', 'exam')
      + card(h.exam.inReview, 'Questions to review', h.exam.published + ' published of ' + h.exam.bank + '. ' + (h.exam.ready ? 'Enough to open the examination.' : 'Not yet enough to open the examination.'), 'questions')
      + card(h.mail.failed, 'Reports not delivered', (h.mail.inbox === 'set' ? 'To the forms inbox, ' + (h.mail.mode === 'weekly' ? 'once a week' : h.mail.mode === 'each' ? 'at each submission' : 'off') + '.' : 'No forms inbox is set on the server.') + (last ? ' Last: ' + esc(last.label) + ', ' + esc(last.state) + '.' : ''), 'mail')
      + '</div>';
  }

  /* -- timesheets -- */
  function sheetFilters(d) {
    var f = st.f;
    return '<div class="aw__f">'
      + '<label>Intern<select data-aw-f="intern">' + opt('', 'Everyone', f.intern) + d.people.map(function (p) { return opt(p.internId, p.name + ' (' + p.internId + ')', f.intern); }).join('') + '</select></label>'
      + '<label>From<input type="date" data-aw-f="from" value="' + esc(f.from || d.from) + '"></label>'
      + '<label>To<input type="date" data-aw-f="to" value="' + esc(f.to || d.to) + '"></label>'
      + '<label>Status<select data-aw-f="status">' + opt('', 'Any', f.status) + opt('submitted', 'Submitted', f.status) + opt('changes', 'Changes requested', f.status) + opt('approved', 'Approved', f.status) + opt('draft', 'Draft', f.status) + '</select></label>'
      + '<label>Task or project<input type="search" data-aw-f="project" list="awProjects" value="' + esc(f.project) + '" placeholder="Any"></label>'
      + '<datalist id="awProjects">' + d.projects.map(function (p) { return '<option value="' + esc(p) + '">'; }).join('') + '</datalist>'
      + '<button type="button" class="ghost" data-aw="sheets-go">Show</button>'
      + '<button type="button" class="ghost" data-aw="sheets-dl" data-format="csv">CSV</button><button type="button" class="ghost" data-aw="sheets-dl" data-format="pdf">PDF</button></div>';
  }
  function sheetPane(e) {
    var locked = e.status === 'submitted' || e.status === 'approved';
    var out = '<div class="aw__pane"><div class="aw__acts"><h4>' + esc(e.name + ', ' + e.date) + '</h4>' + chip(e.status, e.statusWord) + '<b>' + esc(hours(e.minutes)) + '</b></div>'
      + '<p class="note">' + (e.firstSubmittedAt ? 'First submitted ' + esc(when(e.firstSubmittedAt)) + (e.history.submissions.length > 1 ? ', last ' + esc(when(e.submittedAt)) + ' (' + e.history.submissions.length + ' times)' : '') + (e.late ? ', after the deadline' : '') + '. ' : 'Not submitted. ') + plural(e.revisions, 'save', 'saves') + (e.updatedAt ? ', last ' + esc(when(e.updatedAt)) : '') + '.</p>';
    out += e.tasks.map(function (t) { return '<div class="aw__task"><p><b>' + esc(t.project) + '</b> · ' + esc(hours(t.minutes)) + '</p><p>' + esc(t.description) + '</p>' + (t.outcome ? '<p><b>Outcome:</b> ' + esc(t.outcome) + '</p>' : '') + (t.pending ? '<p><b>Pending or blocked:</b> ' + esc(t.pending) + '</p>' : '') + '</div>'; }).join('');
    if (e.links.length) out += '<div class="aw__task"><p><b>Links</b></p><ul>' + e.links.map(function (u) { return '<li><a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(u) + '</a></li>'; }).join('') + '</ul></div>';
    if (e.files.length) out += '<div class="aw__task"><p><b>Files</b></p><ul>' + e.files.map(function (f) { return '<li>' + esc(f.name) + ' (' + Math.max(1, Math.round(f.size / 1024)) + ' KB) <button type="button" class="linkish" data-aw="file" data-id="' + esc(f.id) + '" data-how="preview">Preview</button> <button type="button" class="linkish" data-aw="file" data-id="' + esc(f.id) + '" data-how="download">Download</button></li>'; }).join('') + '</ul><div data-aw-prev></div></div>';
    if (e.comments.length || e.reviews.length) out += '<div class="aw__task"><p><b>History</b></p><ul>' + e.reviews.map(function (r) { return '<li>' + esc(when(r.at) + ': ' + r.decision + ' by ' + r.by) + '</li>'; }).concat(e.comments.map(function (c) { return '<li>' + esc(when(c.at) + ', ' + c.by + ': ' + c.text) + '</li>'; })).join('') + '</ul></div>';
    out += '<label class="aw__lab">Comment to the intern<textarea data-aw-comment maxlength="1200" placeholder="Needed when asking for changes"></textarea></label><div class="aw__acts">'
      + (e.status === 'submitted' ? '<button type="button" class="press" data-aw="review" data-decision="approve">Approve</button><button type="button" class="ghost" data-aw="review" data-decision="changes">Ask for changes</button>' : '')
      + (locked ? '<button type="button" class="ghost" data-aw="review" data-decision="reopen">Reopen for the intern</button>' : '')
      + '<button type="button" class="ghost" data-aw="review" data-decision="comment">Add a comment only</button></div></div>';
    return out;
  }
  function settingsForm(s) {
    var t = s.timesheet; var r = s.report;
    var days = function (now) { return DOW.map(function (d, i) { return opt(i, d, now); }).join(''); };
    return '<details class="fold"><summary>Deadline, reminders and the report to the forms inbox</summary><div class="aw__pane" style="margin-top:10px">'
      + '<div class="aw__grid"><label>Each week is due on<select data-aw-s="deadlineDow">' + days(t.deadlineDow) + '</select></label><label>At (India time)<input type="time" data-aw-s="deadlineTime" value="' + esc(t.deadlineTime) + '"></label></div>'
      + '<label class="aw__check"><input type="checkbox" data-aw-s="reminderOn"' + (t.reminderOn ? ' checked' : '') + '><span>Remind an intern who has submitted nothing for the week</span></label>'
      + '<div class="aw__grid"><label>Reminder day<select data-aw-s="reminderDow">' + days(t.reminderDow) + '</select></label><label>At<input type="time" data-aw-s="reminderTime" value="' + esc(t.reminderTime) + '"></label></div>'
      + '<label class="aw__check"><input type="checkbox" data-aw-s="missingOn"' + (t.missingOn ? ' checked' : '') + '><span>Tell an intern once, after the deadline, that the week was missed</span></label>'
      + '<div class="aw__grid"><label>Email submitted timesheets to the forms inbox<select data-aw-s="mode">' + opt('weekly', 'Once a week, in one email', r.mode) + opt('each', 'At each submission', r.mode) + opt('off', 'Not by email', r.mode) + '</select></label><label>Weekly report day<select data-aw-s="dow">' + days(r.dow) + '</select></label><label>At<input type="time" data-aw-s="time" value="' + esc(r.time) + '"></label></div>'
      + '<p class="note">A draft or an edit never sends an email. Each submission is reported once. ' + (s.setBy ? 'Last set by ' + esc(s.setBy) + ', ' + esc(when(s.setAt)) + '.' : '') + '</p>'
      + '<div class="aw__acts"><button type="button" class="press" data-aw="settings-save">Save</button></div></div></details>';
  }
  function sheets() {
    var d = st.sheets;
    if (!d) return loading();
    var rows = d.rows.length ? '<div class="aw__rows">' + d.rows.map(function (e) {
      var key = e.internId + '|' + e.date;
      return '<button type="button" class="aw__row" data-aw="sheet-open" data-key="' + esc(key) + '"' + (st.open === key ? ' data-open' : '') + '><b>' + esc(e.date + ' · ' + e.name) + '</b><span class="x">' + esc(plural(e.tasks.length, 'task', 'tasks') + (e.files.length ? ', ' + plural(e.files.length, 'file', 'files') : '') + (e.late ? ', late' : '')) + ' ' + chip(e.status, e.statusWord) + '</span><em>' + esc(hours(e.minutes)) + '</em></button>'
        + (st.open === key ? sheetPane(e) : '');
    }).join('') + '</div>' : '<p class="note">No timesheet matches.</p>';
    return sheetFilters(d) + '<p>' + plural(d.rows.length, 'day', 'days') + ', ' + esc(hours(d.totals.minutes)) + ' in all: ' + esc(hours(d.totals.submitted)) + ' submitted, ' + esc(hours(d.totals.approved)) + ' approved, ' + esc(hours(d.totals.draft)) + ' in drafts. ' + plural(d.waiting, 'day', 'days') + ' waiting for review.</p>' + rows + settingsForm(d.settings);
  }
  function missing() {
    var d = st.sheets;
    if (!d) return loading();
    return '<p>An intern is listed for a week when its deadline has passed and not one day of it was submitted. ' + d.from + ' to ' + d.to + '.</p>'
      + (d.missing.length ? '<div class="aw__rows">' + d.missing.map(function (m) { return '<div class="aw__row"><b>' + esc(m.name + ' (' + m.internId + ')') + '</b><span class="x">Week of ' + esc(m.week) + (m.drafts ? ', ' + plural(m.drafts, 'day', 'days') + ' saved but not submitted' : ', nothing entered') + '</span><em>' + esc(m.email) + '</em></div>'; }).join('') + '</div>' : '<p class="note">Nobody has missed a week in this period.</p>');
  }
  function hoursTab() {
    var d = st.sheets;
    if (!d) return loading();
    var sup = d.role === 'super';
    return '<p>From each intern\'s submitted timesheets: the day they began, their last day, and their hours.' + (sup ? ' Issue the completion certificate and letter from here; the dates can be corrected first.' : ' A super administrator issues the completion certificate and letter.') + ' Issuing either one closes that intern\'s sign-in.</p>'
      + '<details class="fold"' + (st.done.newLogin ? ' open' : '') + '><summary>Create an intern login</summary><div class="aw__pane" style="margin-top:10px"><p class="note">For someone who did not apply on the website. Someone who applies there gets a login by themselves. They sign in with these three details, and are emailed how.</p>'
      + '<div class="aw__grid"><label>Full name<input type="text" maxlength="120" data-aw-n="name" autocomplete="off"></label><label>Email<input type="email" maxlength="160" data-aw-n="email" autocomplete="off"></label><label>Mobile, 10 digits<input type="tel" maxlength="10" inputmode="numeric" data-aw-n="mobile" autocomplete="off"></label><label>Date of birth<input type="date" data-aw-n="dob"></label></div>'
      + '<div class="aw__acts"><button type="button" class="press" data-aw="login-create">Create the login</button></div></div></details>'
      + '<div class="aw__rows">'
      + d.people.map(function (p) {
        var open = st.open === 'p|' + p.internId;
        var line = p.days ? esc(p.firstDay + ' to ' + p.lastDay + ', ' + plural(p.days, 'day', 'days')) : 'No timesheet submitted';
        var out = '<button type="button" class="aw__row" data-aw="person-open" data-id="' + esc(p.internId) + '"' + (open ? ' data-open' : '') + '><b>' + esc(p.name + ' (' + p.internId + ')') + '</b><span class="x">' + line + (p.certificateNumber ? ' · certificate ' + esc(p.certificateNumber) : '') + (p.completionLetter ? ' · letter ' + esc(p.completionLetter) : '') + ' ' + chip(p.status === 'completed' ? 'retired' : p.status === 'active' ? 'approved' : 'draft', p.status === 'completed' ? 'Done, sign-in closed' : p.status === 'active' ? 'Can sign in' : p.status === 'revoked' ? 'Withdrawn' : 'Not signed in yet') + '</span><em>' + esc(hours(p.approved + p.submitted)) + '</em></button>';
        if (open) {
          out += '<div class="aw__pane"><p>Approved ' + esc(hours(p.approved)) + ', submitted and waiting ' + esc(hours(p.submitted)) + ', in drafts ' + esc(hours(p.draft)) + '. ' + esc(p.email) + '</p>';
          if (sup) out += '<div class="aw__grid"><label>Internship began<input type="date" data-aw-c="startDate" value="' + esc(p.firstDay) + '"></label><label>Internship ended<input type="date" data-aw-c="endDate" value="' + esc(p.lastDay) + '"></label></div><div class="aw__acts">'
            + '<button type="button" class="press" data-aw="completion" data-what="certificate" data-id="' + esc(p.internId) + '"' + (p.certificateNumber ? ' disabled' : '') + '>' + (p.certificateNumber ? 'Certificate issued' : 'Issue the completion certificate') + '</button>'
            + '<button type="button" class="ghost" data-aw="completion" data-what="letter" data-id="' + esc(p.internId) + '"' + (p.completionLetter ? ' disabled' : '') + '>' + (p.completionLetter ? 'Letter issued' : 'Issue the completion letter') + '</button></div><p class="note">Each is emailed to the intern, can be checked online with its number, and is in the audit log.</p>'
            + '<div class="aw__acts">' + (p.status === 'completed' ? '<button type="button" class="ghost" data-aw="access" data-to="open" data-id="' + esc(p.internId) + '">Reopen sign-in</button>' : p.status === 'active' || p.status === 'invited' ? '<button type="button" class="ghost" data-aw="access" data-to="close" data-id="' + esc(p.internId) + '">End the internship and close sign-in</button>' : '') + '</div>';
          out += '</div>';
        }
        return out;
      }).join('') + '</div>';
  }

  /* -- the examination -- */
  function examForm(c, r) {
    var extra = Object.keys(c.extra || {}).map(function (k) { return k + ' ' + c.extra[k]; }).join('\n');
    return '<details class="fold"' + (st.done.examForm ? ' open' : '') + '><summary>Settings</summary><div class="aw__pane" style="margin-top:10px">'
      + '<label class="aw__check"><input type="checkbox" data-aw-x="open"' + (c.open ? ' checked' : '') + (r.ready || c.open ? '' : ' disabled') + '><span>The examination is open to interns' + (r.ready ? '' : ' (not yet possible: publish more questions first)') + '</span></label>'
      + '<div class="aw__grid"><label>Opens on<input type="date" data-aw-x="opensOn" value="' + esc(c.opensOn) + '"></label><label>Closes on<input type="date" data-aw-x="closesOn" value="' + esc(c.closesOn) + '"></label><label>Time limit, minutes<input type="number" min="5" max="180" data-aw-x="minutes" value="' + c.minutes + '"></label><label>Pass mark, percent<input type="number" min="1" max="100" data-aw-x="passPercent" value="' + c.passPercent + '"></label>'
      + '<label>Attempts for each intern<input type="number" min="1" max="10" data-aw-x="attempts" value="' + c.attempts + '"></label><label>Days before another attempt<input type="number" min="0" max="60" data-aw-x="retakeDays" value="' + c.retakeDays + '"></label><label>Written answers in a paper<select data-aw-x="written">' + opt(0, 'None', c.written) + opt(1, 'One', c.written) + opt(2, 'Two', c.written) + '</select></label>'
      + '<label>Answers and explanations are shown<select data-aw-x="results">' + opt('window', 'After the examination closes', c.results) + opt('attempt', 'As soon as an attempt is finished', c.results) + opt('never', 'Not on the portal', c.results) + '</select></label>'
      + '<label>Flag for review if finished in under, seconds<input type="number" min="0" max="3600" data-aw-x="fastSeconds" value="' + c.fastSeconds + '"></label><label>Rest a question after this many showings (0: no limit)<input type="number" min="0" data-aw-x="maxExposure" value="' + c.maxExposure + '"></label><label>Suggest a follow-up on every Nth attempt (0: never)<input type="number" min="0" max="50" data-aw-x="followUpEvery" value="' + c.followUpEvery + '"></label></div>'
      + '<label class="aw__check"><input type="checkbox" data-aw-x="backtrack"' + (c.backtrack ? ' checked' : '') + '><span>An intern may go back to an earlier question and change the answer</span></label>'
      + '<label class="aw__check"><input type="checkbox" data-aw-x="showScore"' + (c.showScore ? ' checked' : '') + '><span>Show the intern their score when they finish (answers stay hidden until released)</span></label>'
      + '<label class="aw__lab">Extra time, for an accommodation: one intern a line, the Intern ID then the percent more<textarea data-aw-x="extra" placeholder="PFA-IN-XXXXXX 25">' + esc(extra) + '</textarea></label>'
      + '<div class="aw__acts"><button type="button" class="press" data-aw="exam-save">Save</button></div></div></details>';
  }
  function attemptPane(a) {
    var out = '<div class="aw__pane"><div class="aw__acts"><h4>' + esc(a.name + ', attempt ' + a.n) + '</h4>' + (a.result ? chip(a.result, a.result === 'pending' ? 'To be marked' : a.result) : chip('open', 'In progress')) + '<b>' + a.got + ' of ' + a.outOf + ' (' + a.percent + '%)</b></div>'
      + '<p class="note">Started ' + esc(when(a.startedAt)) + (a.submittedAt ? ', finished ' + esc(when(a.submittedAt)) + ' in ' + clock(a.seconds) + ' of ' + a.minutes + ' minutes' + (a.auto ? ' (time ran out)' : '') : '') + (a.extra ? ', with ' + a.extra + '% extra time' : '') + '. ' + a.byCategory.map(function (c) { return c.category + ' ' + c.got + '/' + c.outOf; }).join(', ') + '.</p>';
    var flags = [];
    if (a.flags.fast) flags.push('finished unusually fast');
    if (a.away) flags.push('left the tab ' + plural(a.away, 'time', 'times'));
    if (a.flags.followUp) flags.push('a follow-up question in person is suggested');
    if (flags.length) out += '<p><b>To look at, not a finding:</b> ' + esc(flags.join('; ')) + '. None of these changes a mark or shows that anything was wrong.</p>';
    out += (a.items || []).map(function (it) {
      var q = '<div class="aw__task"><p class="note">Question ' + (it.index + 1) + ' · ' + esc(it.category + ', ' + it.topic) + ' · ' + clock(it.seconds) + ' · ' + esc(it.qid) + ' v' + it.version + '</p><p class="aw__q">' + esc(it.text) + '</p>';
      if (it.type === 'mcq') return q + '<p><b>Answer:</b> ' + (it.yours ? esc(it.yours) : 'None') + ' ' + chip(it.correct ? 'pass' : 'fail', it.correct ? 'Right' : 'Wrong') + '</p>' + (it.correct ? '' : '<p><b>Right answer:</b> ' + esc(it.right) + '</p>') + '</div>';
      q += '<p><b>Written answer:</b></p><p class="aw__q">' + (it.yours ? esc(it.yours) : 'None given') + '</p>';
      if (!it.yours) return q + '</div>';
      q += '<details class="fold"><summary>Rubric and model answer</summary><ul>' + it.rubric.map(function (r) { return '<li>' + esc(r.point) + ' (' + r.marks + ')</li>'; }).join('') + '</ul><p class="aw__q">' + esc(it.model) + '</p><p class="note">' + esc(it.why) + '</p></details>';
      q += (it.grade ? '<p><b>Marked ' + it.grade.marks + ' of 10</b> by ' + esc(it.grade.by) + ', ' + esc(when(it.grade.at)) + (it.grade.note ? ': ' + esc(it.grade.note) : '') + (it.grades.length ? ' (changed ' + plural(it.grades.length, 'time', 'times') + ')' : '') + '</p>' : '')
        + '<div class="aw__f"><label>Marks of 10<input type="number" min="0" max="10" style="width:90px" data-aw-g="marks" data-i="' + it.index + '" value="' + (it.grade ? it.grade.marks : '') + '"></label><label class="wide">Note for the record and the intern<input type="text" maxlength="600" style="width:100%" data-aw-g="note" data-i="' + it.index + '" value="' + esc(it.grade ? it.grade.note : '') + '"></label><button type="button" class="press" data-aw="grade" data-i="' + it.index + '">' + (it.grade ? 'Change the mark' : 'Save the mark') + '</button></div>';
      return q + '</div>';
    }).join('');
    if (a.state === 'done') out += '<div class="aw__task"><p><b>Follow-up in person</b>' + (a.followUp ? ': ' + esc(a.followUp.outcome + ', ' + a.followUp.by + ', ' + when(a.followUp.at) + ': ' + a.followUp.note) : '') + '</p><div class="aw__f"><label>How it went<select data-aw-fu="outcome">' + opt('understood', 'Understands it', '') + opt('partly', 'Understands partly', '') + opt('not-shown', 'Could not explain it', '') + '</select></label><label class="wide">What was asked, and the answer<input type="text" maxlength="800" style="width:100%" data-aw-fu="note"></label><button type="button" class="ghost" data-aw="follow-up">Record it</button></div></div>';
    return out + '</div>';
  }
  function exam() {
    var x = st.exam;
    if (!x) return loading();
    var c = x.config; var r = x.readiness;
    var out = '<p>' + (c.open ? 'The examination is <b>open</b>' + (c.closesOn ? ' until ' + esc(c.closesOn) : '') + '.' : 'The examination is <b>closed</b>.') + ' ' + c.minutes + ' minutes, pass mark ' + c.passPercent + '%, ' + plural(c.attempts, 'attempt', 'attempts') + '. ' + plural(x.toGrade, 'written answer', 'written answers') + ' to mark.</p>'
      + '<div class="aw__rows">' + r.slots.map(function (s) { return '<div class="aw__row"><b>' + esc(s.label) + '</b><span class="x">' + s.have + ' published; a paper takes ' + s.each + ', so ' + s.need + ' are needed</span><em>' + chip(s.ok ? 'pass' : 'fail', s.ok ? 'Enough' : 'Not enough') + '</em></div>'; }).join('') + '</div>'
      + examForm(c, r);
    out += '<h4>Attempts</h4>' + (x.attempts.length ? '<div class="aw__rows">' + x.attempts.map(function (a) {
      var open = st.attempt && st.attempt.attemptId === a.attemptId;
      return '<button type="button" class="aw__row" data-aw="attempt-open" data-id="' + esc(a.attemptId) + '"' + (open ? ' data-open' : '') + '><b>' + esc(a.name + ' · attempt ' + a.n) + '</b><span class="x">' + esc(when(a.startedAt)) + (a.state === 'done' ? ', ' + clock(a.seconds) : '') + (a.toGrade ? ', ' + plural(a.toGrade, 'answer', 'answers') + ' to mark' : '') + (a.flags.fast ? ', fast' : '') + (a.away ? ', left the tab ' + a.away : '') + ' ' + (a.state === 'done' ? chip(a.result, a.result === 'pending' ? 'To be marked' : a.result) : chip('open', 'In progress')) + '</span><em>' + (a.state === 'done' ? a.percent + '%' : '') + '</em></button>'
        + (open ? attemptPane(st.attempt) : '');
    }).join('') + '</div>' : '<p class="note">No intern has started the examination.</p>');
    if (x.weak.length) out += '<h4>Where interns are weakest</h4><div class="aw__rows">' + x.weak.map(function (w) { return '<div class="aw__row"><b>' + esc(w.topic) + '</b><span class="x">' + w.right + ' right of ' + w.seen + '</span><em>' + w.rate + '%</em></div>'; }).join('') + '</div>';
    return out;
  }

  /* -- the question bank -- */
  function qForm(q) {
    var mcq = q.type !== 'written';
    var choices = (q.choices && q.choices.length ? q.choices : ['', '', '', '']).concat(['']).slice(0, 5);
    var rubric = (q.rubric && q.rubric.length ? q.rubric : [{ point: '', marks: '' }, { point: '', marks: '' }]).concat([{ point: '', marks: '' }]).slice(0, 6);
    return '<div class="aw__pane" data-aw-qform><div class="aw__acts"><h4>' + (q.qid ? esc(q.qid) + ', version ' + q.version : 'A new question') + '</h4>' + (q.status ? chip(q.status) : '') + (q.origin && q.origin !== 'admin' ? '<span class="note">' + (q.origin === 'ai-draft' ? 'Drafted by a machine' : 'From the seed bank') + ': read it against its source before publishing</span>' : '') + '</div>'
      + '<div class="aw__grid"><label>Category<select data-aw-q="category">' + opt('law', 'Law', q.category) + opt('situational', 'Situation', q.category) + opt('site', 'PFA website', q.category) + '</select></label><label>Kind<select data-aw-q="type">' + opt('mcq', 'Multiple choice', q.type) + opt('written', 'Short written answer', q.type) + '</select></label><label>Topic<input type="text" maxlength="60" data-aw-q="topic" value="' + esc(q.topic || '') + '"></label><label>Family (variants of one scenario share it)<input type="text" maxlength="60" data-aw-q="family" value="' + esc(q.family || '') + '"></label></div>'
      + '<label class="aw__lab">Question<textarea data-aw-q="text" maxlength="1600" style="min-height:110px">' + esc(q.text || '') + '</textarea></label>'
      + (mcq ? '<p class="note">Choices: tick the right one. Their order is shuffled for each attempt.</p>' + choices.map(function (c, i) { return '<div class="aw__choice"><input type="radio" name="awAns" value="' + i + '"' + (q.answer === i ? ' checked' : '') + ' aria-label="Choice ' + (i + 1) + ' is right"><input type="text" maxlength="400" data-aw-choice="' + i + '" value="' + esc(c) + '" placeholder="Choice ' + (i + 1) + (i === 4 ? ' (optional)' : '') + '"></div>'; }).join('')
        : '<p class="note">Rubric: what a marker gives marks for. The marks must add up to 10.</p>' + rubric.map(function (r, i) { return '<div class="aw__rub"><input type="text" maxlength="300" data-aw-rp="' + i + '" value="' + esc(r.point) + '" placeholder="Point ' + (i + 1) + '"><input type="number" min="0" max="10" data-aw-rm="' + i + '" value="' + esc(r.marks) + '" aria-label="Marks"></div>'; }).join('') + '<label class="aw__lab">Model answer, for the marker<textarea data-aw-q="model" maxlength="1600" style="min-height:110px">' + esc(q.model || '') + '</textarea></label>')
      + '<label class="aw__lab">' + (mcq ? 'Why the right answer is right' : 'What a good answer does') + '<textarea data-aw-q="why" maxlength="1600">' + esc(q.why || '') + '</textarea></label>'
      + '<div class="aw__grid"><label>Official source' + (q.category === 'law' || !q.category ? ' (needed for law)' : '') + '<input type="text" maxlength="200" data-aw-q="source" value="' + esc(q.source || '') + '"></label><label>Section or rule<input type="text" maxlength="160" data-aw-q="ref" value="' + esc(q.ref || '') + '"></label><label>Link to the official text<input type="url" maxlength="300" data-aw-q="url" value="' + esc(q.url || '') + '" placeholder="https://"></label><label>Last checked against it on<input type="date" data-aw-q="verifiedOn" value="' + esc(q.verifiedOn || '') + '"></label></div>'
      + '<label class="aw__lab">What changed, for the record<input type="text" maxlength="200" data-aw-q="note" style="width:100%"></label>'
      + '<p class="note">Saving puts the question in review. It can be drawn only after it is published.</p>'
      + '<div class="aw__acts"><button type="button" class="press" data-aw="q-save">Save</button><button type="button" class="ghost" data-aw="q-close">Close</button></div>'
      + (q.history && q.history.length ? '<details class="fold"><summary>Versions and changes (' + q.history.length + ')</summary><ul>' + q.history.slice().reverse().map(function (h) { return '<li>v' + h.version + ', ' + esc(when(h.at)) + ', ' + esc(h.by || '') + ': ' + esc(h.note || '') + (h.text ? '<br><span class="note">' + esc(h.text) + '</span>' : '') + '</li>'; }).join('') + '</ul></details>' : '')
      + '</div>';
  }
  function questions() {
    var list = st.qs;
    if (!list) return loading();
    var f = st.qf;
    var count = function (s) { return list.filter(function (q) { return q.status === s; }).length; };
    var shown = list.filter(function (q) { return (!f.category || q.category === f.category) && (!f.status || q.status === f.status) && (!f.q || (q.text + ' ' + q.topic + ' ' + q.qid + ' ' + q.ref).toLowerCase().indexOf(f.q.toLowerCase()) !== -1); });
    var ticked = shown.filter(function (q) { return st.ticked[q.qid]; });
    var out = '<p>' + list.length + ' in the bank: ' + count('published') + ' published, ' + count('review') + ' in review, ' + count('draft') + ' drafts, ' + count('retired') + ' retired. Only a published question can appear in a paper.</p>';
    if (list.length < 200) out += '<div class="aw__acts"><button type="button" class="ghost" data-aw="seed">Add the seed bank (213 questions, all in review)</button></div>';
    out += '<div class="aw__f"><label>Category<select data-aw-qf="category">' + opt('', 'All', f.category) + opt('law', 'Law', f.category) + opt('situational', 'Situations', f.category) + opt('site', 'PFA website', f.category) + '</select></label><label>Status<select data-aw-qf="status">' + opt('', 'Any', f.status) + opt('review', 'In review', f.status) + opt('published', 'Published', f.status) + opt('draft', 'Draft', f.status) + opt('retired', 'Retired', f.status) + '</select></label><label>Search<input type="search" data-aw-qf="q" value="' + esc(f.q) + '"></label><button type="button" class="ghost" data-aw="q-new">A new question</button></div>';
    if (st.editing && !st.editing.qid) out += qForm(st.editing);
    out += '<div class="aw__pane"><label class="aw__check"><input type="checkbox" data-aw="q-all"' + (shown.length && ticked.length === shown.length ? ' checked' : '') + '><span>Tick all ' + shown.length + ' shown (' + ticked.length + ' ticked)</span></label>'
      + '<label class="aw__check"><input type="checkbox" data-aw-verified><span>I have read each ticked legal question against the official text today, and it is right as the law stands now</span></label>'
      + '<div class="aw__acts"><button type="button" class="press" data-aw="q-status" data-to="published"' + (ticked.length ? '' : ' disabled') + '>Publish the ticked</button><button type="button" class="ghost" data-aw="q-status" data-to="review"' + (ticked.length ? '' : ' disabled') + '>Back to review</button><button type="button" class="ghost" data-aw="q-status" data-to="retired"' + (ticked.length ? '' : ' disabled') + '>Retire</button></div></div>';
    out += shown.length ? '<div class="aw__rows">' + shown.slice(0, 120).map(function (q) {
      var open = st.editing && st.editing.qid === q.qid;
      return '<div class="aw__row"' + (open ? ' data-open' : '') + '><label class="aw__check"><input type="checkbox" data-aw-tick="' + esc(q.qid) + '"' + (st.ticked[q.qid] ? ' checked' : '') + '><span><b>' + esc(q.text.length > 150 ? q.text.slice(0, 150) + '...' : q.text) + '</b></span></label><span class="x">' + esc(CATS[q.category] + ', ' + q.topic + (q.type === 'written' ? ', written' : '') + (q.ref ? ' · ' + q.ref : '') + (q.category === 'law' ? (q.verifiedOn ? ' · checked ' + q.verifiedOn : ' · not yet checked by a person') : '') + ' · shown ' + q.exposures) + ' ' + chip(q.status) + '</span><em><button type="button" class="linkish" data-aw="q-open" data-id="' + esc(q.qid) + '">' + (open ? 'Close' : 'Open') + '</button></em></div>' + (open ? qForm(st.editing) : '');
    }).join('') + '</div>' + (shown.length > 120 ? '<p class="note">Showing the first 120 of ' + shown.length + '. Narrow it with the filters.</p>' : '') : '<p class="note">No question matches.</p>';
    return out;
  }

  /* -- email -- */
  function mail() {
    var m = st.mail;
    if (!m) return loading();
    return '<p>' + (m.inbox === 'set' ? 'Reports go to the forms inbox set on the server.' : '<b>No forms inbox is set on the server (PFA_SUBMISSIONS_INBOX), so no report can be sent.</b>') + ' A failed email is tried again by itself, with a growing wait, up to six times; one report is never sent twice.</p>'
      + (m.reports.length ? '<div class="aw__rows">' + m.reports.map(function (r) { return '<div class="aw__row"><b>' + esc(r.label) + '</b><span class="x">' + esc((r.period ? r.period + ', ' : '') + plural(r.interns, 'intern', 'interns') + ', ' + plural(r.days, 'day', 'days') + ', made ' + when(r.createdAt) + (r.attempts > 1 ? ', ' + r.attempts + ' tries' : '') + (r.error ? ': ' + r.error : '')) + ' ' + chip(r.state) + '</span><em><button type="button" class="linkish" data-aw="mail-again" data-key="' + esc(r.key) + '">Send again</button></em></div>'; }).join('') + '</div>' : '<p class="note">No report has been sent yet.</p>')
      + (m.reminders.length ? '<h4>Reminders to interns</h4><div class="aw__rows">' + m.reminders.map(function (r) { return '<div class="aw__row"><b>Week of ' + esc(r.week) + '</b><span class="x">' + (r.kind === 'due' ? 'Due soon' : 'Missed') + ', ' + esc(when(r.at)) + '</span><em>' + plural(r.interns, 'intern', 'interns') + '</em></div>'; }).join('') + '</div>' : '');
  }

  function draw() {
    if (!box) return;
    var inner = st.tab === 'home' ? home() : st.tab === 'sheets' ? sheets() : st.tab === 'missing' ? missing() : st.tab === 'hours' ? hoursTab() : st.tab === 'exam' ? exam() : st.tab === 'questions' ? questions() : mail();
    box.innerHTML = shell(inner);
  }

  /* ---- reading ----------------------------------------------------------- */

  function load(tab, keep) {
    st.tab = tab; if (!keep) st.said = null;
    draw();
    var p;
    if (tab === 'home') p = get('view=home').then(function (r) { st.home = r; });
    else if (tab === 'sheets' || tab === 'missing' || tab === 'hours') p = get('view=sheets&' + qs(tab === 'sheets' ? st.f : {})).then(function (r) { st.sheets = r; });
    else if (tab === 'exam') p = get('view=exam').then(function (r) { st.exam = r; });
    else if (tab === 'questions') p = get('view=questions').then(function (r) { st.qs = r.questions; });
    else p = get('view=mail').then(function (r) { st.mail = r; });
    return p.then(draw).catch(fail);
  }
  function readFilters() { [].forEach.call(box.querySelectorAll('[data-aw-f]'), function (el) { st.f[el.getAttribute('data-aw-f')] = el.value.trim(); }); }
  function readQ() {
    var q = Object.assign({}, st.editing);
    [].forEach.call(box.querySelectorAll('[data-aw-qform] [data-aw-q]'), function (el) { q[el.getAttribute('data-aw-q')] = el.value; });
    var choices = [].map.call(box.querySelectorAll('[data-aw-choice]'), function (el) { return el.value.trim(); });
    var right = box.querySelector('input[name="awAns"]:checked');
    if (choices.length) { var rightText = right ? choices[Number(right.value)] : ''; q.choices = choices.filter(Boolean); q.answer = rightText ? q.choices.indexOf(rightText) : -1; }
    var points = box.querySelectorAll('[data-aw-rp]');
    if (points.length) q.rubric = [].map.call(points, function (el, i) { return { point: el.value.trim(), marks: Number(box.querySelector('[data-aw-rm="' + i + '"]').value) }; }).filter(function (r) { return r.point; });
    return q;
  }

  /* ---- doing ------------------------------------------------------------- */

  function click(e) {
    var b = e.target.closest('[data-aw]');
    if (!b || b.disabled || b.tagName === 'INPUT') return;
    var what = b.getAttribute('data-aw');
    if (what === 'tab') { st.open = ''; st.attempt = null; st.editing = null; load(b.getAttribute('data-tab')); return; }
    if (what === 'sheets-go') { readFilters(); st.open = ''; load('sheets'); return; }
    if (what === 'sheets-dl') { readFilters(); say('Making the ' + b.getAttribute('data-format').toUpperCase() + '...'); blob('view=sheets&format=' + b.getAttribute('data-format') + '&' + qs(st.f)).then(function (x) { saveAs(x); say('Downloaded ' + x.name + '.', 'good'); }).catch(fail); return; }
    if (what === 'sheet-open') { st.open = st.open === b.getAttribute('data-key') ? '' : b.getAttribute('data-key'); draw(); return; }
    if (what === 'person-open') { var k = 'p|' + b.getAttribute('data-id'); st.open = st.open === k ? '' : k; draw(); return; }
    if (what === 'file') {
      var how = b.getAttribute('data-how');
      blob('file=' + encodeURIComponent(b.getAttribute('data-id'))).then(function (x) {
        if (how === 'download' || !x.inline) { saveAs(x); if (how !== 'download') say('That kind of file cannot be shown here, so it was downloaded.', ''); return; }
        var slot = box.querySelector('[data-aw-prev]'); var url = URL.createObjectURL(x.blob);
        slot.innerHTML = /^image\//.test(x.type) ? '<div class="aw__prev" style="height:auto"><img alt="" src="' + url + '"></div>' : '<iframe class="aw__prev" title="Preview" sandbox src="' + url + '"></iframe>';
      }).catch(fail);
      return;
    }
    if (what === 'review') {
      var parts = st.open.split('|');
      post({ action: 'sheet-review', internId: parts[0], date: parts[1], decision: b.getAttribute('data-decision'), comment: val('[data-aw-comment]') }).then(function (r) {
        st.said = { text: { approve: 'Approved.', changes: 'Sent back for changes.', reopen: 'Reopened for the intern.', comment: 'Comment added.' }[b.getAttribute('data-decision')] + (r.told ? ' The intern has been emailed.' : ''), tone: 'good' };
        return load('sheets', true);
      }).catch(fail);
      return;
    }
    if (what === 'settings-save') {
      var s = function (k) { return val('[data-aw-s="' + k + '"]'); };
      post({ action: 'settings', timesheet: { deadlineDow: Number(s('deadlineDow')), deadlineTime: s('deadlineTime'), reminderOn: s('reminderOn'), reminderDow: Number(s('reminderDow')), reminderTime: s('reminderTime'), missingOn: s('missingOn') }, report: { mode: s('mode'), dow: Number(s('dow')), time: s('time') } })
        .then(function () { st.said = { text: 'Saved.', tone: 'good' }; return load('sheets', true); }).catch(fail);
      return;
    }
    if (what === 'completion') {
      var kind = b.getAttribute('data-what');
      if (st.done.ask !== kind + b.getAttribute('data-id')) { st.done.ask = kind + b.getAttribute('data-id'); say('Press again to issue the ' + kind + ' for ' + val('[data-aw-c="startDate"]') + ' to ' + val('[data-aw-c="endDate"]') + '. It is emailed to the intern at once.'); return; }
      st.done.ask = ''; say('Issuing...');
      post({ action: 'completion', what: kind, internId: b.getAttribute('data-id'), startDate: val('[data-aw-c="startDate"]'), endDate: val('[data-aw-c="endDate"]') }).then(function (r) {
        st.said = { text: r.already ? 'This intern already has ' + (kind === 'certificate' ? 'certificate ' : 'letter ') + r.number + '. Nothing new was issued.' : (kind === 'certificate' ? 'Certificate ' : 'Letter ') + r.number + ' issued' + (r.emailed ? ' and emailed to ' + r.email + '.' : '. It was not emailed' + (r.why ? ': ' + r.why : '') + '.') + (r.closed ? ' Their sign-in is now closed.' : ''), tone: 'good' };
        return load('hours', true);
      }).catch(fail);
      return;
    }
    if (what === 'access') {
      var way = b.getAttribute('data-to');
      post({ action: 'access', internId: b.getAttribute('data-id'), to: way }).then(function () { st.said = { text: way === 'open' ? 'Sign-in reopened.' : 'The internship is ended. This intern can no longer sign in; their record and work are kept.', tone: 'good' }; return load('hours', true); }).catch(fail);
      return;
    }
    if (what === 'login-create') {
      var n = function (k) { return String(val('[data-aw-n="' + k + '"]')).trim(); };
      st.done.newLogin = true; say('Creating the login...');
      A.api('/api/admin/internship', { method: 'POST', body: { action: 'issue', name: n('name'), email: n('email'), mobile: n('mobile'), dob: n('dob') } }).then(function (r) {
        st.done.newLogin = false;
        st.said = { text: 'Login created: ' + r.internId + '. ' + (r.mailed === 'not-sent' ? 'The email could not be sent; tell them to sign in with their email, mobile number and date of birth.' : 'They have been emailed how to sign in.'), tone: 'good' };
        return load('hours', true);
      }).catch(fail);
      return;
    }
    if (what === 'exam-save') {
      var x = function (k) { return val('[data-aw-x="' + k + '"]'); };
      var extra = {};
      String(x('extra')).split('\n').forEach(function (l) { var m = /^\s*(\S+)\s+(\d+)/.exec(l); if (m) extra[m[1].toUpperCase()] = Number(m[2]); });
      st.done.examForm = true;
      post({ action: 'exam-config', open: x('open'), opensOn: x('opensOn'), closesOn: x('closesOn'), minutes: x('minutes'), passPercent: x('passPercent'), attempts: x('attempts'), retakeDays: x('retakeDays'), written: x('written'), results: x('results'), fastSeconds: x('fastSeconds'), maxExposure: x('maxExposure'), followUpEvery: x('followUpEvery'), backtrack: x('backtrack'), showScore: x('showScore'), extra: extra })
        .then(function () { st.said = { text: 'Saved.', tone: 'good' }; return load('exam', true); }).catch(fail);
      return;
    }
    if (what === 'attempt-open') {
      var id = b.getAttribute('data-id');
      if (st.attempt && st.attempt.attemptId === id) { st.attempt = null; draw(); return; }
      get('attempt=' + encodeURIComponent(id)).then(function (r) { st.attempt = r.attempt; draw(); }).catch(fail);
      return;
    }
    if (what === 'grade') {
      var i = b.getAttribute('data-i');
      post({ action: 'grade', attemptId: st.attempt.attemptId, index: Number(i), marks: val('[data-aw-g="marks"][data-i="' + i + '"]'), note: val('[data-aw-g="note"][data-i="' + i + '"]') }).then(function (r) { st.attempt = r.attempt; st.said = { text: 'Marked. The result is now ' + r.attempt.percent + '%.', tone: 'good' }; return get('view=exam'); }).then(function (r) { st.exam = r; draw(); }).catch(fail);
      return;
    }
    if (what === 'follow-up') {
      post({ action: 'follow-up', attemptId: st.attempt.attemptId, outcome: val('[data-aw-fu="outcome"]'), note: val('[data-aw-fu="note"]') }).then(function () { return get('attempt=' + encodeURIComponent(st.attempt.attemptId)); }).then(function (r) { st.attempt = r.attempt; st.said = { text: 'Recorded.', tone: 'good' }; draw(); }).catch(fail);
      return;
    }
    if (what === 'seed') { say('Adding the seed bank...'); post({ action: 'bank-seed' }).then(function (r) { st.said = { text: r.added + ' questions added, all in review. Read each against its source, then publish.', tone: 'good' }; return load('questions', true); }).catch(fail); return; }
    if (what === 'q-new') { st.editing = { category: 'situational', type: 'mcq' }; draw(); return; }
    if (what === 'q-close') { st.editing = null; draw(); return; }
    if (what === 'q-open') { var qid = b.getAttribute('data-id'); st.editing = st.editing && st.editing.qid === qid ? null : st.qs.filter(function (q) { return q.qid === qid; })[0]; draw(); return; }
    if (what === 'q-save') {
      var q = readQ(); q.action = 'question-save';
      post(q).then(function (r) { st.editing = null; st.said = { text: r.question.qid + ' saved as version ' + r.question.version + ', in review.', tone: 'good' }; return load('questions', true); }).catch(function (err) { st.editing = q; fail(err); });
      return;
    }
    if (what === 'q-status') {
      var to = b.getAttribute('data-to');
      var ids = Object.keys(st.ticked).filter(function (k2) { return st.ticked[k2]; });
      post({ action: 'question-status', qids: ids, to: to, verified: val('[data-aw-verified]') === true }).then(function (r) {
        st.ticked = {};
        st.said = { text: r.done.length + ' set to ' + to + '.' + (r.refused.length ? ' ' + r.refused.length + ' refused: ' + r.refused[0].qid + ': ' + r.refused[0].why : ''), tone: r.refused.length ? 'bad' : 'good' };
        return load('questions', true);
      }).catch(fail);
      return;
    }
    if (what === 'mail-again') { post({ action: 'report-again', key: b.getAttribute('data-key') }).then(function () { st.said = { text: 'Sent again.', tone: 'good' }; return load('mail', true); }).catch(fail); }
  }
  function change(e) {
    var t = e.target;
    if (t.hasAttribute('data-aw-tick')) { st.ticked[t.getAttribute('data-aw-tick')] = t.checked; var keep = val('[data-aw-verified]'); draw(); if (keep) box.querySelector('[data-aw-verified]').checked = true; return; }
    if (t.getAttribute('data-aw') === 'q-all') {
      var f = st.qf;
      st.qs.filter(function (q) { return (!f.category || q.category === f.category) && (!f.status || q.status === f.status) && (!f.q || (q.text + ' ' + q.topic + ' ' + q.qid + ' ' + q.ref).toLowerCase().indexOf(f.q.toLowerCase()) !== -1); }).forEach(function (q) { st.ticked[q.qid] = t.checked; });
      draw(); return;
    }
    if (t.hasAttribute('data-aw-qf')) { st.qf[t.getAttribute('data-aw-qf')] = t.value; st.ticked = {}; draw(); return; }
    if (t.getAttribute('data-aw-q') === 'type' || t.getAttribute('data-aw-q') === 'category') { st.editing = readQ(); draw(); }
  }

  function mount(node) {
    if (!node) return;
    if (box !== node) { box = node; box.addEventListener('click', click); box.addEventListener('change', change); }
    load(st.tab || 'home');
  }

  /* the fold in the Internship section: it stays open, and where it was,
     when the section is drawn again */
  var isOpen = false;
  function slot() { return '<details class="fold" data-iw' + (isOpen ? ' open' : '') + '><summary>Timesheets and examination</summary><div data-iw-box style="margin-top:12px"></div></details>'; }
  function after(node) {
    var d = node && node.querySelector('[data-iw]');
    if (!d) return;
    d.addEventListener('toggle', function () { isOpen = d.open; if (d.open) mount(d.querySelector('[data-iw-box]')); });
    if (isOpen) mount(d.querySelector('[data-iw-box]'));
  }

  window.PFAInternWorkAdmin = { mount: mount, slot: slot, after: after };
})();
