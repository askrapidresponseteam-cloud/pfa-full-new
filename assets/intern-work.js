/* The intern's timesheet and examination, in the intern portal (intern.html;
   the server side is lib/intern-timesheets.js and lib/intern-exam.js).

   Owner, 2 Dec 2026: "Create an integrated Intern Timesheet and Assessment
   module within the existing PFA internship portal. It should work smoothly
   on mobile and desktop and use the existing intern accounts".

   TIMESHEET. A week at a time, Monday to Sunday. "Week" lists the seven
   days, each with its status and hours; "Day" is one day's tasks. A day is
   saved as a draft as often as the intern likes and sent when it is ready,
   one day at a time or the whole week. Every limit here (four megabytes a
   file, ten files a day, the kinds of file) is checked again by the server.

   EXAMINATION. One question on screen. The clock shown is the server's:
   each answer from the server says how many seconds are left, and the page
   only counts down between answers. Every choice is saved the moment it is
   made and every written answer a moment after typing stops. The page
   never holds an answer key.

   intern.html calls PFAInternWork.init() with its own helpers and
   PFAInternWork.card() when the dashboard is drawn. */
(function (root) {
  'use strict';
  var H = null;
  var sheetBox = null;
  var examBox = null;
  var MB = 1048576;

  function esc(v) { return H.esc(v); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function hours(m) { m = Math.max(0, Math.round(Number(m) || 0)); return Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') + ' min'; }
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function dayWords(d) { return Number(d.slice(8, 10)) + ' ' + MON[Number(d.slice(5, 7)) - 1]; }
  function addDays(d, n) { return new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10); }

  var style = document.createElement('style');
  style.textContent = [
    '.iw{display:grid;gap:22px;max-width:920px;min-width:0}',
    '.iw *{box-sizing:border-box}',
    '.iw__top{display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center;justify-content:space-between}',
    '.iw__top h2{margin:0;font-family:var(--display);font-weight:400;font-size:clamp(28px,5vw,40px);line-height:1.05}',
    '.iw__nav{display:flex;flex-wrap:wrap;gap:10px;align-items:center}',
    '.iw__nav b{font-size:15px;min-width:0}',
    '.iw__sum{margin:0;font-size:14px;line-height:1.6;color:rgba(17,17,17,.8)}',
    '.iw .btn{min-height:46px;padding:0 20px}',
    '.iw .btn--s{min-height:40px;padding:0 14px;font-size:12px}',
    '.iw__tabs{display:grid;grid-template-columns:1fr 1fr;border:1px solid var(--ink);max-width:340px}',
    '.iw__tabs button{min-height:44px;border:0;background:#fff;color:var(--ink);font:inherit;font-size:12px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;cursor:pointer}',
    '.iw__tabs button[aria-pressed="true"]{background:var(--ink);color:#fff}',
    '.iw__days{display:grid;gap:0;border:1px solid var(--line)}',
    '.iw__day{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 14px;align-items:center;width:100%;padding:14px 16px;border:0;border-bottom:1px solid var(--line);background:#fff;font:inherit;color:inherit;text-align:left;cursor:pointer;min-height:64px}',
    '.iw__day:last-child{border-bottom:0}',
    '.iw__day:hover{background:#faf9f7}',
    '.iw__day[disabled]{cursor:default;color:var(--muted);background:#fff}',
    '.iw__day b{font-size:15px}',
    '.iw__day span{font-size:13px;color:var(--muted);overflow-wrap:anywhere}',
    '.iw__day em{font-style:normal;font-weight:700;font-size:15px;justify-self:end;white-space:nowrap}',
    '.iw__chip{display:inline-block;padding:4px 9px;border:1px solid var(--ink);font-size:10px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;line-height:1.2;white-space:nowrap}',
    '.iw__chip[data-s="submitted"]{background:var(--ink);color:#fff}',
    '.iw__chip[data-s="approved"]{background:#1f6b3a;border-color:#1f6b3a;color:#fff}',
    '.iw__chip[data-s="changes"]{background:#a3251f;border-color:#a3251f;color:#fff}',
    '.iw__chip[data-s="none"]{border-color:var(--line);color:var(--muted)}',
    '.iw__pick{display:flex;gap:8px;overflow-x:auto;padding:2px 0 8px;-webkit-overflow-scrolling:touch}',
    '.iw__pick button{flex:none;min-width:62px;min-height:54px;padding:6px 8px;border:1px solid var(--line);background:#fff;font:inherit;font-size:12px;line-height:1.3;color:var(--ink);cursor:pointer;text-align:center}',
    '.iw__pick button b{display:block;font-size:15px}',
    '.iw__pick button[aria-pressed="true"]{border-color:var(--ink);background:var(--ink);color:#fff}',
    '.iw__pick button[disabled]{color:#b5b2ad;cursor:default}',
    '.iw__head{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center}',
    '.iw__head h3{margin:0;font-size:20px;font-weight:700}',
    '.iw__note{margin:0;padding:12px 14px;border-left:3px solid #a3251f;background:#fbf3f2;font-size:14px;line-height:1.55;overflow-wrap:anywhere}',
    '.iw__note[data-s="approved"]{border-color:#1f6b3a;background:#f1f7f3}',
    '.iw__task{display:grid;gap:12px;padding:16px;border:1px solid var(--line);min-width:0}',
    '.iw__task-h{display:flex;gap:12px;align-items:center;justify-content:space-between}',
    '.iw__task-h b{font-size:12px;letter-spacing:.12em;text-transform:uppercase}',
    '.iw__f{display:grid;gap:6px;min-width:0}',
    '.iw__f>span{font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase}',
    '.iw__f>span i{font-style:normal;font-weight:400;letter-spacing:0;text-transform:none;color:var(--muted)}',
    '.iw__f input,.iw__f textarea,.iw__f select{width:100%;min-height:46px;padding:11px 12px;border:1px solid var(--ink);border-radius:0;background:#fff;font:inherit;font-size:16px;color:var(--ink);min-width:0}',
    '.iw__f textarea{min-height:88px;resize:vertical;line-height:1.5}',
    '.iw__f input:focus-visible,.iw__f textarea:focus-visible,.iw__f select:focus-visible{outline:none;box-shadow:inset 0 0 0 1px var(--ink)}',
    '.iw__f[data-bad] input,.iw__f[data-bad] textarea,.iw__f[data-bad] select{border-color:#a3251f;box-shadow:inset 0 0 0 1px #a3251f}',
    '.iw__time{display:grid;grid-template-columns:1fr 1fr;gap:10px;max-width:320px}',
    '.iw__two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}',
    '.iw__total{margin:0;font-size:15px}',
    '.iw__total b{font-size:18px}',
    '.iw__list{display:grid;gap:8px;margin:0;padding:0;list-style:none}',
    '.iw__list li{display:flex;gap:10px;align-items:center;justify-content:space-between;padding:10px 12px;border:1px solid var(--line);font-size:14px;min-width:0}',
    '.iw__list li span{min-width:0;overflow-wrap:anywhere}',
    '.iw__list a{color:inherit;text-decoration:underline;text-underline-offset:3px}',
    '.iw__acts{display:flex;flex-wrap:wrap;gap:10px;align-items:center}',
    '.iw__say{margin:0;font-size:15px;line-height:1.55;min-height:1.55em}',
    '.iw__say[data-state="bad"]{color:#a3251f;font-weight:600}',
    '.iw__say[data-state="good"]{color:#1f6b3a}',
    '.iw__ro{display:grid;gap:14px}',
    '.iw__ro .iw__task p{margin:0;font-size:15px;line-height:1.55;overflow-wrap:anywhere}',
    '.iw__ro .iw__task p b{font-weight:700}',
    /* the examination */
    '.ix__bar{position:sticky;top:calc(var(--bar,64px) + 4px);z-index:5;display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;justify-content:space-between;padding:12px 14px;border:1px solid var(--ink);background:#fff}',
    '.ix__bar b{font-size:14px}',
    '.ix__clock{font-family:var(--display);font-size:26px;line-height:1;font-variant-numeric:tabular-nums}',
    '.ix__clock[data-low]{color:#a3251f}',
    '.ix__dots{display:flex;flex-wrap:wrap;gap:5px;margin:0;padding:0;list-style:none}',
    '.ix__dots li{width:22px;height:6px;background:var(--line)}',
    '.ix__dots li[data-a]{background:#8a8782}',
    '.ix__dots li[data-now]{background:var(--ink)}',
    '.ix__cat{margin:0;font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}',
    '.ix__q{margin:0;font-size:clamp(17px,2.4vw,20px);line-height:1.55;overflow-wrap:anywhere;white-space:pre-line}',
    '.ix__opts{display:grid;gap:10px;margin:0;padding:0;border:0}',
    '.ix__opt{display:grid;grid-template-columns:auto minmax(0,1fr);gap:14px;align-items:start;padding:14px 16px;border:1px solid var(--line);cursor:pointer;font-size:16px;line-height:1.5;min-height:56px}',
    '.ix__opt input{width:22px;height:22px;margin:1px 0 0;accent-color:#111;flex:none}',
    '.ix__opt:has(input:checked){border-color:var(--ink);box-shadow:inset 0 0 0 1px var(--ink)}',
    '.ix__opt span{overflow-wrap:anywhere}',
    '.ix__count{margin:0;font-size:13px;color:var(--muted)}',
    '.ix__rules{margin:0;padding-left:20px;display:grid;gap:8px;font-size:15px;line-height:1.55}',
    '.ix__hist{display:grid;gap:10px}',
    '.ix__att{border:1px solid var(--line);padding:14px 16px;display:grid;gap:8px}',
    '.ix__att p{margin:0;font-size:14px;line-height:1.55;overflow-wrap:anywhere}',
    '.ix__rev{display:grid;gap:14px;margin-top:6px}',
    '.ix__rev div{border-top:1px solid var(--line);padding-top:12px;display:grid;gap:6px}',
    '.ix__rev p{white-space:pre-line}',
    '@media (max-width:560px){.iw__two{grid-template-columns:minmax(0,1fr)}.iw .btn{width:100%}.iw__nav .btn,.iw__task-h .btn{width:auto}.iw__tabs{max-width:none}.ix__opt{padding:13px 12px;gap:12px}}'
  ].join('\n');
  document.head.appendChild(style);

  /* ====================== the timesheet ================================== */

  var ts = { data: null, tab: 'week', date: '', draft: null, dirty: false, busy: false, said: null };

  function tsApi(body, week) {
    return H.api('/api/intern/timesheet' + (body ? '' : '?week=' + encodeURIComponent(week || '')), body ? { method: 'POST', body: body } : undefined);
  }
  function chip(d) { return '<span class="iw__chip" data-s="' + esc(d.status) + '">' + esc(d.statusWord) + '</span>'; }
  function dayOf(date) { return ts.data.days.filter(function (d) { return d.date === date; })[0]; }
  function newTask() { return { id: '', project: '', description: '', minutes: 0, outcome: '', pending: '' }; }
  function draftOf(d) {
    return {
      date: d.date,
      tasks: d.tasks.length ? d.tasks.map(function (t) { return { id: t.id, project: t.project, description: t.description, minutes: t.minutes, outcome: t.outcome, pending: t.pending }; }) : [newTask()],
      links: d.links.slice(), files: d.files.slice()
    };
  }
  function draftMinutes() { return ts.draft.tasks.reduce(function (s, t) { return s + (Number(t.minutes) || 0); }, 0); }
  function tsSay(text, state) {
    ts.said = text ? { text: text, state: state || '' } : null;
    var s = sheetBox.querySelector('[data-iw-say]');
    if (s) { s.textContent = text || ''; s.setAttribute('data-state', state || ''); if (text && state === 'bad') s.scrollIntoView({ block: 'nearest' }); }
  }
  function take(r, keepTab) {
    ts.data = r;
    if (!ts.date || !dayOf(ts.date)) {
      var open = r.days.filter(function (d) { return d.open; });
      var today = open.filter(function (d) { return d.date === r.today; })[0];
      ts.date = (today || open[open.length - 1] || r.days[0]).date;
    }
    ts.draft = draftOf(dayOf(ts.date)); ts.dirty = false;
    if (!keepTab) ts.tab = ts.tab || 'week';
  }

  function openSheet(week) {
    H.view('#ipSheet');
    sheetBox.innerHTML = '<div class="skel" aria-hidden="true"></div>';
    tsApi(null, week || (ts.data && ts.data.week) || '').then(function (r) { take(r, true); drawSheet(); window.scrollTo(0, 0); })
      .catch(function (e) { sheetBox.innerHTML = '<div class="iw"><p class="iw__say" data-state="bad">' + esc(e.message) + '</p><div class="iw__acts"><button class="btn btn--light" type="button" data-iw="home">Back to my dashboard</button></div></div>'; });
  }

  function weekView() {
    var r = ts.data;
    var ready = r.days.filter(function (d) { return (d.status === 'draft' || d.status === 'changes') && d.tasks.length; }).length;
    return '<div class="iw__days">' + r.days.map(function (d) {
      var line = d.status === 'none' ? (d.open ? 'Nothing entered' : d.why) : plural(d.tasks.length, 'task', 'tasks') + (d.late ? ', sent after the deadline' : '') + (d.files.length ? ', ' + plural(d.files.length, 'file', 'files') : '');
      return '<button type="button" class="iw__day" data-iw="open-day" data-date="' + esc(d.date) + '"' + (!d.open && d.status === 'none' ? ' disabled' : '') + '>'
        + '<b>' + esc(d.dow + ', ' + dayWords(d.date)) + '</b><em>' + (d.minutes ? esc(hours(d.minutes)) : '') + '</em>'
        + '<span>' + esc(line) + '</span>' + chip(d) + '</button>';
    }).join('') + '</div>'
      + '<p class="iw__total">This week: <b>' + esc(hours(r.totals.minutes)) + '</b> over ' + plural(r.totals.days, 'day', 'days') + '. Submitted ' + esc(hours(r.totals.submitted)) + ', approved ' + esc(hours(r.totals.approved)) + ', still a draft ' + esc(hours(r.totals.draft)) + '.</p>'
      + '<div class="iw__acts"><button class="btn" type="button" data-iw="submit-week"' + (ready && !ts.busy ? '' : ' disabled') + '>Submit the week' + (ready ? ' (' + plural(ready, 'day', 'days') + ')' : '') + '</button></div>'
      + '<p class="iw__sum">Submitting the week sends every day that has a task and is still a draft. A day already submitted is left as it is and never sent twice.</p>';
  }

  function hoursSelect(i, minutes) {
    var h = Math.floor(minutes / 60); var m = minutes % 60;
    var hs = ''; var k;
    for (k = 0; k <= 16; k += 1) hs += '<option value="' + k + '"' + (k === h ? ' selected' : '') + '>' + k + ' h</option>';
    var ms = '';
    for (k = 0; k < 60; k += 5) ms += '<option value="' + k + '"' + (k === m - (m % 5) ? ' selected' : '') + '>' + String(k).padStart(2, '0') + ' min</option>';
    return '<div class="iw__time"><select data-iw-h="' + i + '" aria-label="Hours spent">' + hs + '</select><select data-iw-m="' + i + '" aria-label="Minutes spent">' + ms + '</select></div>';
  }
  function fileRow(f, locked) {
    return '<li><span><a href="/api/intern/sheetfile?id=' + encodeURIComponent(f.id) + '" target="_blank" rel="noopener">' + esc(f.name) + '</a> (' + (f.size >= MB ? (f.size / MB).toFixed(1) + ' MB' : Math.max(1, Math.round(f.size / 1024)) + ' KB') + ')</span>'
      + (locked ? '' : '<button class="linkish" type="button" data-iw="file-remove" data-id="' + esc(f.id) + '">Remove</button>') + '</li>';
  }

  function dayView() {
    var r = ts.data; var d = dayOf(ts.date); var f = ts.draft; var lim = r.limits;
    var out = '<div class="iw__pick" role="group" aria-label="Day of the week">' + r.days.map(function (x) {
      return '<button type="button" data-iw="open-day" data-date="' + esc(x.date) + '" aria-pressed="' + (x.date === ts.date) + '"' + (!x.open && x.status === 'none' ? ' disabled' : '') + '>' + esc(x.dow.slice(0, 3)) + '<b>' + Number(x.date.slice(8, 10)) + '</b></button>';
    }).join('') + '</div>';
    out += '<div class="iw__head"><h3>' + esc(d.dow + ', ' + dayWords(d.date)) + '</h3>' + chip(d) + '</div>';
    var last = (d.comments || []).slice(-1)[0];
    if (d.status === 'changes' && last) out += '<p class="iw__note"><b>PFA asked for changes:</b> ' + esc(last.text) + '</p>';
    else if (d.status === 'approved') out += '<p class="iw__note" data-s="approved"><b>Approved</b>' + (d.review && d.review.comment ? ': ' + esc(d.review.comment) : '.') + '</p>';
    else if (last) out += '<p class="iw__note" data-s="approved"><b>From PFA:</b> ' + esc(last.text) + '</p>';

    if (!d.open && d.status === 'none') return out + '<p class="iw__say" data-state="bad">' + esc(d.why) + '</p>';

    if (d.locked) {
      out += '<p class="iw__sum">This day is ' + esc(d.statusWord.toLowerCase()) + ' and locked' + (d.submittedAt ? ' (sent ' + esc(H.when(d.submittedAt)) + ')' : '') + '. If something is wrong, ask PFA to reopen it.</p><div class="iw__ro">'
        + d.tasks.map(function (t) {
          return '<div class="iw__task"><p><b>' + esc(t.project) + '</b> · ' + esc(hours(t.minutes)) + '</p><p>' + esc(t.description) + '</p>' + (t.outcome ? '<p><b>Outcome:</b> ' + esc(t.outcome) + '</p>' : '') + (t.pending ? '<p><b>Pending or blocked:</b> ' + esc(t.pending) + '</p>' : '') + '</div>';
        }).join('') + '</div>'
        + (d.links.length ? '<ul class="iw__list">' + d.links.map(function (u) { return '<li><span><a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(u) + '</a></span></li>'; }).join('') + '</ul>' : '')
        + (d.files.length ? '<ul class="iw__list">' + d.files.map(function (x) { return fileRow(x, true); }).join('') + '</ul>' : '')
        + '<p class="iw__total">Total for the day: <b>' + esc(hours(d.minutes)) + '</b></p>';
      return out;
    }

    out += '<datalist id="iwProjects">' + (r.projects || []).map(function (p) { return '<option value="' + esc(p) + '">'; }).join('') + '</datalist>';
    out += f.tasks.map(function (t, i) {
      return '<div class="iw__task" data-iw-task="' + i + '"><div class="iw__task-h"><b>Task ' + (i + 1) + '</b>' + (f.tasks.length > 1 ? '<button class="linkish" type="button" data-iw="task-remove" data-i="' + i + '">Remove this task</button>' : '') + '</div>'
        + '<label class="iw__f"><span>Task or project</span><input type="text" maxlength="80" list="iwProjects" data-iw-f="project" data-i="' + i + '" value="' + esc(t.project) + '" placeholder="For example: District map" autocomplete="off"></label>'
        + '<label class="iw__f"><span>Work done</span><textarea maxlength="1500" data-iw-f="description" data-i="' + i + '" placeholder="What you did, in a sentence or more">' + esc(t.description) + '</textarea></label>'
        + '<div class="iw__f"><span>Time spent</span>' + hoursSelect(i, Number(t.minutes) || 0) + '</div>'
        + '<div class="iw__two"><label class="iw__f"><span>Outcome <i>(optional)</i></span><textarea maxlength="800" data-iw-f="outcome" data-i="' + i + '" placeholder="What came of it">' + esc(t.outcome) + '</textarea></label>'
        + '<label class="iw__f"><span>Pending or blocked <i>(optional)</i></span><textarea maxlength="800" data-iw-f="pending" data-i="' + i + '" placeholder="What is left, or what is in the way">' + esc(t.pending) + '</textarea></label></div></div>';
    }).join('');
    out += '<div class="iw__acts">' + (f.tasks.length < lim.tasksPerDay ? '<button class="btn btn--light btn--s" type="button" data-iw="task-add"><span aria-hidden="true">+&nbsp;</span>Add a task</button>' : '') + '</div>';
    out += '<p class="iw__total">Total for the day: <b data-iw-total>' + esc(hours(draftMinutes())) + '</b></p>';

    out += '<div class="iw__f"><span>Links <i>(optional, up to ' + lim.linksPerDay + ')</i></span>'
      + f.links.map(function (u, i) { return '<input type="url" inputmode="url" maxlength="400" data-iw-link="' + i + '" value="' + esc(u) + '" placeholder="https://">'; }).join('')
      + (f.links.length < lim.linksPerDay ? '<div class="iw__acts"><button class="btn btn--light btn--s" type="button" data-iw="link-add"><span aria-hidden="true">+&nbsp;</span>Add a link</button></div>' : '') + '</div>';

    out += '<div class="iw__f"><span>Files <i>(optional: up to ' + lim.filesPerDay + ', ' + (lim.fileBytes / MB) + ' MB each)</i></span>'
      + (f.files.length ? '<ul class="iw__list">' + f.files.map(function (x) { return fileRow(x, false); }).join('') + '</ul>' : '')
      + (f.files.length < lim.filesPerDay ? '<div class="iw__acts"><button class="btn btn--light btn--s" type="button" data-iw="file-pick"><span aria-hidden="true">+&nbsp;</span>Add files</button><input type="file" multiple hidden data-iw-file accept="' + lim.exts.map(function (e) { return '.' + e; }).join(',') + '"></div>' : '')
      + '<p class="iw__sum">Photographs and screenshots (JPG, PNG, WebP), PDF, Word, Excel, PowerPoint (DOCX, XLSX, PPTX), text or CSV.</p></div>';

    out += '<p class="iw__say" data-iw-say role="status" aria-live="polite"' + (ts.said ? ' data-state="' + esc(ts.said.state) + '"' : '') + '>' + (ts.said ? esc(ts.said.text) : '') + '</p>';
    out += '<div class="iw__acts"><button class="btn btn--light" type="button" data-iw="save"' + (ts.busy ? ' disabled' : '') + '>Save draft</button>'
      + '<button class="btn" type="button" data-iw="submit-day"' + (ts.busy ? ' disabled' : '') + '>Submit this day</button></div>'
      + '<p class="iw__sum">A draft is yours to edit and is sent to nobody. Once submitted, the day is locked.</p>';
    return out;
  }

  function drawSheet() {
    var r = ts.data;
    var out = '<div class="iw"><div class="iw__top"><h2>Timesheet</h2><button class="linkish" type="button" data-iw="home">Back to my dashboard</button></div>'
      + '<div class="iw__nav"><button class="btn btn--light btn--s" type="button" data-iw="week" data-week="' + esc(r.prev) + '"' + (r.prev ? '' : ' disabled') + '>Earlier</button>'
      + '<b>' + esc(dayWords(r.week) + ' to ' + dayWords(addDays(r.week, 6))) + '</b>'
      + '<button class="btn btn--light btn--s" type="button" data-iw="week" data-week="' + esc(r.next) + '"' + (r.next ? '' : ' disabled') + '>Later</button></div>'
      + '<p class="iw__sum">Due each week by <b>' + esc(r.dueWords) + '</b>, India time' + (r.overdue ? '; this week\'s time has passed, and a day sent now is marked late' : '') + '. In all so far: ' + esc(hours(r.all.minutes)) + ' over ' + plural(r.all.days, 'day', 'days') + '.</p>'
      + '<div class="iw__tabs" role="group" aria-label="View"><button type="button" data-iw="tab" data-tab="week" aria-pressed="' + (ts.tab === 'week') + '">Week</button><button type="button" data-iw="tab" data-tab="day" aria-pressed="' + (ts.tab === 'day') + '">Day</button></div>'
      + (ts.tab === 'week' ? '<p class="iw__say" data-iw-say role="status" aria-live="polite"' + (ts.said ? ' data-state="' + esc(ts.said.state) + '"' : '') + '>' + (ts.said ? esc(ts.said.text) : '') + '</p>' + weekView() : dayView())
      + '</div>';
    sheetBox.innerHTML = out;
  }

  /* what is typed is read into the draft, so a redraw loses nothing */
  function readDraft() {
    var f = ts.draft;
    [].forEach.call(sheetBox.querySelectorAll('[data-iw-f]'), function (el) { var t = f.tasks[Number(el.getAttribute('data-i'))]; if (t) t[el.getAttribute('data-iw-f')] = el.value; });
    [].forEach.call(sheetBox.querySelectorAll('[data-iw-h]'), function (el) {
      var i = Number(el.getAttribute('data-iw-h')); var m = sheetBox.querySelector('[data-iw-m="' + i + '"]');
      if (f.tasks[i]) f.tasks[i].minutes = Number(el.value) * 60 + Number(m ? m.value : 0);
    });
    [].forEach.call(sheetBox.querySelectorAll('[data-iw-link]'), function (el) { f.links[Number(el.getAttribute('data-iw-link'))] = el.value.trim(); });
  }
  function mark(i, field) {
    [].forEach.call(sheetBox.querySelectorAll('[data-bad]'), function (el) { el.removeAttribute('data-bad'); });
    var el = field === 'minutes' ? sheetBox.querySelector('[data-iw-h="' + i + '"]') : sheetBox.querySelector('[data-iw-f="' + field + '"][data-i="' + i + '"]');
    if (el) { el.closest('.iw__f').setAttribute('data-bad', ''); el.focus(); }
  }
  /* the same rules the server applies, said beside the field first */
  function checkDraft(toSubmit) {
    var f = ts.draft; var i; var t;
    var real = f.tasks.filter(function (x) { return x.project.trim() || x.description.trim() || x.minutes || x.outcome.trim() || x.pending.trim(); });
    if (toSubmit && !real.length) { mark(0, 'project'); return 'Add at least one task before submitting.'; }
    for (i = 0; i < f.tasks.length; i += 1) {
      t = f.tasks[i];
      if (!(t.project.trim() || t.description.trim() || t.minutes || t.outcome.trim() || t.pending.trim())) continue;
      if (!t.project.trim()) { mark(i, 'project'); return 'Task ' + (i + 1) + ': name the task or project.'; }
      if (t.description.trim().length < 10) { mark(i, 'description'); return 'Task ' + (i + 1) + ': describe the work done, in a sentence or more.'; }
      if (!(t.minutes >= 5)) { mark(i, 'minutes'); return 'Task ' + (i + 1) + ': choose the time spent.'; }
    }
    if (draftMinutes() > 1440) return 'These tasks add up to ' + hours(draftMinutes()) + '. A day has 24 hours; check the time on each task.';
    for (i = 0; i < f.links.length; i += 1) if (f.links[i] && !/^https:\/\/\S+\.\S+/.test(f.links[i])) return 'Link ' + (i + 1) + ' is not a full address. It should start with https://';
    return '';
  }
  function bodyOf(action) {
    var f = ts.draft;
    return { action: action, date: f.date, tasks: f.tasks, links: f.links.filter(Boolean), files: f.files.map(function (x) { return x.id; }) };
  }
  function send(action) {
    readDraft();
    var no = checkDraft(action === 'submit-day');
    if (no) { tsSay(no, 'bad'); return; }
    ts.busy = true; tsSay(action === 'save' ? 'Saving...' : 'Submitting...');
    drawSheet();
    tsApi(bodyOf(action)).then(function (r) {
      ts.busy = false; take(r, true); ts.said = { text: r.said, state: 'good' }; drawSheet();
    }).catch(function (e) { ts.busy = false; ts.said = { text: e.message, state: 'bad' }; drawSheet(); });
  }
  function readAsBase64(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result).split(',')[1] || ''); };
      fr.onerror = function () { reject(new Error('That file could not be read.')); };
      fr.readAsDataURL(file);
    });
  }
  function addFiles(list) {
    readDraft();
    var lim = ts.data.limits; var files = [].slice.call(list || []);
    if (!files.length) return;
    if (ts.draft.files.length + files.length > lim.filesPerDay) { tsSay('A day takes up to ' + lim.filesPerDay + ' files; this would make ' + (ts.draft.files.length + files.length) + '. Remove some, or add the rest as links.', 'bad'); return; }
    for (var i = 0; i < files.length; i += 1) {
      var ext = (/\.([a-z0-9]+)$/i.exec(files[i].name) || [0, ''])[1].toLowerCase();
      if (lim.exts.indexOf(ext) === -1) { tsSay('"' + files[i].name + '" is not a kind of file the timesheet takes. Send a photograph, a PDF, a Word, Excel or PowerPoint file, or text or CSV; anything else as a link.', 'bad'); return; }
      if (files[i].size > lim.fileBytes) { tsSay('"' + files[i].name + '" is ' + (files[i].size / MB).toFixed(1) + ' MB. A file can be up to ' + (lim.fileBytes / MB) + ' MB; add a larger one as a link.', 'bad'); return; }
      if (!files[i].size) { tsSay('"' + files[i].name + '" is empty.', 'bad'); return; }
    }
    ts.busy = true; drawSheet();
    var done = 0;
    var next = function () {
      if (done >= files.length) { ts.busy = false; ts.said = { text: plural(files.length, 'file', 'files') + ' added. Save the draft or submit to keep ' + (files.length === 1 ? 'it' : 'them') + ' with the day.', state: 'good' }; ts.dirty = true; drawSheet(); return; }
      var file = files[done];
      tsSay('Sending ' + (done + 1) + ' of ' + files.length + ': ' + file.name);
      readAsBase64(file).then(function (data) {
        return H.api('/api/intern/sheetfile', { method: 'POST', body: { date: ts.draft.date, name: file.name, type: file.type || guessType(file.name), data: data } });
      }).then(function (r) { ts.draft.files.push(r.file); done += 1; next(); })
        .catch(function (e) { ts.busy = false; ts.said = { text: '"' + file.name + '": ' + e.message, state: 'bad' }; drawSheet(); });
    };
    next();
  }
  function guessType(name) {
    var ext = (/\.([a-z0-9]+)$/i.exec(name) || [0, ''])[1].toLowerCase();
    return { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', txt: 'text/plain', csv: 'text/csv',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }[ext] || '';
  }
  function leaveDay(go) {
    readDraft();
    if (!ts.dirty) { go(); return; }
    var d = dayOf(ts.date);
    if (d && !d.locked) {
      var no = checkDraft(false);
      if (no) { tsSay(no + ' Fix it, or your changes to this day will be lost.', 'bad'); ts.dirty = false; return; }
      ts.busy = true;
      tsApi(bodyOf('save')).then(function (r) { ts.busy = false; ts.data = r; ts.dirty = false; go(); }).catch(function (e) { ts.busy = false; tsSay(e.message, 'bad'); });
    } else go();
  }

  function sheetClick(e) {
    var b = e.target.closest('[data-iw]');
    if (!b || b.disabled) return;
    var what = b.getAttribute('data-iw');
    if (what === 'home') { leaveDay(function () { H.view('#ipDash'); H.reload(); }); return; }
    if (what === 'week') { leaveDay(function () { ts.date = ''; ts.said = null; openSheet(b.getAttribute('data-week')); }); return; }
    if (what === 'tab') { leaveDay(function () { ts.tab = b.getAttribute('data-tab'); ts.said = null; ts.draft = draftOf(dayOf(ts.date)); drawSheet(); }); return; }
    if (what === 'open-day') { leaveDay(function () { ts.date = b.getAttribute('data-date'); ts.tab = 'day'; ts.said = null; ts.draft = draftOf(dayOf(ts.date)); drawSheet(); window.scrollTo(0, sheetBox.getBoundingClientRect().top + window.scrollY - 90); }); return; }
    if (what === 'task-add') { readDraft(); ts.draft.tasks.push(newTask()); ts.dirty = true; drawSheet(); var all = sheetBox.querySelectorAll('[data-iw-f="project"]'); if (all.length) all[all.length - 1].focus(); return; }
    if (what === 'task-remove') { readDraft(); ts.draft.tasks.splice(Number(b.getAttribute('data-i')), 1); ts.dirty = true; drawSheet(); return; }
    if (what === 'link-add') { readDraft(); ts.draft.links.push(''); drawSheet(); var ls = sheetBox.querySelectorAll('[data-iw-link]'); if (ls.length) ls[ls.length - 1].focus(); return; }
    if (what === 'file-pick') { sheetBox.querySelector('[data-iw-file]').click(); return; }
    if (what === 'file-remove') { readDraft(); ts.draft.files = ts.draft.files.filter(function (x) { return x.id !== b.getAttribute('data-id'); }); ts.dirty = true; ts.said = { text: 'Removed. Save the draft to keep the change.', state: '' }; drawSheet(); return; }
    if (what === 'save' || what === 'submit-day') { send(what); return; }
    if (what === 'submit-week') {
      ts.busy = true; drawSheet(); tsSay('Submitting...');
      tsApi({ action: 'submit-week', week: ts.data.week }).then(function (r) { ts.busy = false; take(r, true); ts.said = { text: r.said, state: 'good' }; drawSheet(); })
        .catch(function (err) { ts.busy = false; ts.said = { text: err.message, state: 'bad' }; drawSheet(); });
    }
  }

  /* ====================== the examination ================================ */

  var ex = { exam: null, attempt: null, endsAt: 0, tick: 0, sync: 0, saveT: 0, busy: false, confirm: '', said: null, offline: false };

  function exApi(body) { return H.api('/api/intern/exam', body ? { method: 'POST', body: body } : undefined); }
  function clock(s) { s = Math.max(0, Math.floor(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
  function stopClock() { if (ex.tick) clearInterval(ex.tick); if (ex.sync) clearInterval(ex.sync); ex.tick = 0; ex.sync = 0; }
  function guard(on) { root.onbeforeunload = on ? function () { return 'Your examination clock keeps running.'; } : null; }
  function exSay(text, state) {
    ex.said = text ? { text: text, state: state || '' } : null;
    var s = examBox.querySelector('[data-ix-say]');
    if (s) { s.textContent = text || ''; s.setAttribute('data-state', state || ''); }
  }
  function takeExam(r) {
    if (r.exam) ex.exam = r.exam;
    if (r.state === 'done' || (r.attempt === null && r.state !== 'open')) { ex.attempt = null; stopClock(); guard(false); return; }
    if (r.attempt) { ex.attempt = r.attempt; ex.endsAt = Date.now() + r.attempt.remaining * 1000; }
  }
  function openExam() {
    H.view('#ipExam');
    examBox.innerHTML = '<div class="skel" aria-hidden="true"></div>';
    exApi().then(function (r) { ex.exam = r.exam; ex.attempt = r.attempt; if (r.attempt) ex.endsAt = Date.now() + r.attempt.remaining * 1000; ex.confirm = ''; ex.said = null; drawExam(); window.scrollTo(0, 0); })
      .catch(function (e) { examBox.innerHTML = '<div class="iw"><p class="iw__say" data-state="bad">' + esc(e.message) + '</p><div class="iw__acts"><button class="btn btn--light" type="button" data-ix="home">Back to my dashboard</button></div></div>'; });
  }
  function resultWords(a) {
    if (a.state !== 'done') return 'In progress';
    if (a.percent == null) return 'Submitted. Your result will be shown when PFA releases it.';
    var s = a.got + ' of ' + a.outOf + ' (' + a.percent + '%)';
    if (a.result === 'pending') return s + ' so far. ' + a.pending + ' marks are for a written answer a person at PFA is still reading.';
    return s + (a.pending ? ', with ' + a.pending + ' marks still being read' : '') + '. ' + (a.result === 'pass' ? 'Passed' : 'Not passed') + ' (pass mark ' + a.passPercent + '%).';
  }
  function introView() {
    var x = ex.exam;
    var out = '<div class="iw"><div class="iw__top"><h2>Examination</h2><button class="linkish" type="button" data-ix="home">Back to my dashboard</button></div>';
    var rules = ['<li><b>' + x.total + ' questions:</b> ' + x.plan.law + ' on the law, ' + x.plan.situational + ' on what to do in a situation' + (x.written ? ' (' + (x.written === 1 ? 'one' : x.written) + ' answered in your own words)' : '') + ', and ' + x.plan.site + ' on the PFA website.</li>',
      '<li><b>' + x.minutes + ' minutes</b>' + (x.extra ? ', which includes the extra time PFA has given you' : '') + '. The clock starts when you press Start and does not stop: closing the page or losing your connection does not pause it.</li>',
      '<li>One question at a time. ' + (x.backtrack ? 'You can go back to an earlier question.' : 'Once you move on you cannot go back, so answer before pressing Next.') + '</li>',
      '<li>Every answer is saved as you give it. If your connection drops, open this page again and carry on from where you were.</li>',
      '<li>When time runs out, what you have answered is submitted for you.</li>',
      '<li>The pass mark is ' + x.passPercent + '%. You have ' + plural(x.attempts, 'attempt', 'attempts') + ' in all; ' + x.left + ' left.</li>',
      '<li>' + (x.results === 'attempt' ? 'The answers and explanations are shown when you finish.' : x.results === 'window' ? 'The answers and explanations are shown to everyone after the examination closes' + (x.closesOn ? ', on ' + esc(x.closesOn) : '') + '.' : 'PFA will go through your answers with you.') + '</li>',
      '<li>Answer in your own words and from what you know. A person at PFA reads the written answer and may ask you about it afterwards.</li>'];
    out += '<ol class="ix__rules">' + rules.join('') + '</ol>';
    out += '<p class="iw__say" data-ix-say role="status" aria-live="polite"' + (ex.said ? ' data-state="' + esc(ex.said.state) + '"' : '') + '>' + (ex.said ? esc(ex.said.text) : '') + '</p>';
    if (x.canStart) {
      out += '<div class="iw__acts">' + (ex.confirm === 'start'
        ? '<button class="btn" type="button" data-ix="start"' + (ex.busy ? ' disabled' : '') + '>Yes, start the clock now</button><button class="btn btn--light" type="button" data-ix="cancel">Not yet</button>'
        : '<button class="btn" type="button" data-ix="ask-start">Start the examination</button>') + '</div>'
        + (ex.confirm === 'start' ? '<p class="iw__sum">You need ' + x.minutes + ' minutes without interruption and a steady connection. Once started, the time cannot be paused.</p>' : '');
    } else if (x.why) out += '<p class="iw__sum"><b>' + esc(x.why) + '</b></p>';
    if (x.history.length) {
      out += '<div class="ix__hist">' + x.history.map(function (a) {
        var rev = a.review ? '<details class="fold"><summary>Your answers and the explanations</summary><div class="ix__rev">' + a.review.map(function (q, i) {
          return '<div><p class="ix__cat">Question ' + (i + 1) + ' · ' + esc(q.category) + (q.marks == null ? '' : ' · ' + q.marks + ' of ' + q.outOf) + '</p><p>' + esc(q.text) + '</p>'
            + '<p><b>Your answer:</b> ' + (q.yours ? esc(q.yours) : 'None') + '</p>' + (q.type === 'mcq' ? '<p><b>The right answer:</b> ' + esc(q.right) + '</p>' : '')
            + (q.note ? '<p><b>From PFA:</b> ' + esc(q.note) + '</p>' : '') + '<p><b>Why:</b> ' + esc(q.why) + '</p>'
            + (q.ref ? '<p class="iw__sum">' + esc(q.ref) + (q.source ? ', ' + esc(q.source) : '') + '</p>' : '') + '</div>';
        }).join('') + '</div></details>' : '';
        var cats = (a.byCategory || []).map(function (c) { return esc(c.category) + ' ' + c.got + ' of ' + c.outOf + (c.pending ? ' (' + c.pending + ' being read)' : ''); }).join(' · ');
        return '<div class="ix__att"><p><b>Attempt ' + a.n + '</b>, ' + esc(H.when(a.startedAt)) + (a.state === 'done' ? ', took ' + clock(a.seconds) + (a.auto ? ' (time ran out)' : '') : '') + '</p><p>' + esc(resultWords(a)) + '</p>' + (cats ? '<p class="iw__sum">' + cats + '</p>' : '') + rev + '</div>';
      }).join('') + '</div>';
    }
    return out + '</div>';
  }
  function questionView() {
    var a = ex.attempt; var q = a.q; var last = a.index === a.total - 1;
    var left = (ex.endsAt - Date.now()) / 1000;
    var out = '<div class="iw"><div class="ix__bar"><b>Question ' + (a.index + 1) + ' of ' + a.total + '</b><span class="ix__clock" data-ix-clock' + (left < 120 ? ' data-low' : '') + ' aria-label="Time left">' + clock(left) + '</span>'
      + '<ol class="ix__dots" aria-hidden="true">' + a.answered.map(function (v, i) { return '<li' + (i === a.index ? ' data-now' : v ? ' data-a' : '') + '></li>'; }).join('') + '</ol></div>';
    out += '<p class="ix__cat">' + esc(q.category) + '</p><p class="ix__q" id="ixQ">' + esc(q.text) + '</p>';
    if (q.type === 'mcq') {
      out += '<fieldset class="ix__opts" aria-labelledby="ixQ">' + q.choices.map(function (c, i) {
        return '<label class="ix__opt"><input type="radio" name="ixc" value="' + i + '"' + (q.picked === i ? ' checked' : '') + '><span>' + esc(c) + '</span></label>';
      }).join('') + '</fieldset>';
    } else {
      out += '<label class="iw__f"><span>Your answer <i>(in your own words, ' + q.min + ' to ' + q.max + ' characters)</i></span><textarea data-ix-text maxlength="' + q.max + '" rows="8" autocomplete="off" autocapitalize="sentences" spellcheck="true">' + esc(q.answer) + '</textarea></label><p class="ix__count" data-ix-count></p>';
    }
    out += '<p class="iw__say" data-ix-say role="status" aria-live="polite"' + (ex.said ? ' data-state="' + esc(ex.said.state) + '"' : '') + '>' + (ex.said ? esc(ex.said.text) : '') + '</p>';
    var unanswered = a.answered.filter(function (v, i) { return !v && i !== a.index; }).length;
    out += '<div class="iw__acts">' + (a.backtrack && a.index > 0 ? '<button class="btn btn--light" type="button" data-ix="prev"' + (ex.busy ? ' disabled' : '') + '>Back</button>' : '');
    if (!last) out += '<button class="btn" type="button" data-ix="next"' + (ex.busy ? ' disabled' : '') + '>Next question</button>';
    else if (ex.confirm === 'submit') out += '<button class="btn" type="button" data-ix="submit"' + (ex.busy ? ' disabled' : '') + '>Yes, submit my answers</button><button class="btn btn--light" type="button" data-ix="cancel">Not yet</button>';
    else out += '<button class="btn" type="button" data-ix="ask-submit">Finish and submit</button>';
    out += '</div>';
    if (ex.confirm === 'submit') out += '<p class="iw__sum">' + (unanswered ? '<b>' + plural(unanswered, 'question has', 'questions have') + ' no answer.</b> ' : '') + 'Once submitted, nothing can be changed.</p>';
    else if (!a.backtrack && !last) out += '<p class="iw__sum">Your answer is saved as you give it. You cannot come back to this question after Next.</p>';
    return out + '</div>';
  }
  function countText() {
    var t = examBox.querySelector('[data-ix-text]'); var c = examBox.querySelector('[data-ix-count]');
    if (!t || !c) return;
    var n = t.value.trim().length; var q = ex.attempt.q;
    c.textContent = n + ' of ' + q.max + ' characters' + (n && n < q.min ? '. A good answer needs at least ' + q.min + '.' : '');
  }
  function drawExam() {
    stopClock();
    if (!ex.attempt) { guard(false); examBox.innerHTML = introView(); return; }
    guard(true);
    examBox.innerHTML = questionView();
    countText();
    ex.tick = setInterval(function () {
      var left = (ex.endsAt - Date.now()) / 1000; var el = examBox.querySelector('[data-ix-clock]');
      if (el) { el.textContent = clock(left); if (left < 120) el.setAttribute('data-low', ''); }
      if (left <= 0) { stopClock(); timeUp(); }
    }, 500);
    /* the server's own time, every half minute, in case this device's clock drifts or sleeps */
    ex.sync = setInterval(function () { if (!ex.busy) exApi().then(function (r) { ex.offline = false; if (!r.attempt) { takeExam({ state: 'done', exam: r.exam }); ex.said = { text: 'Your time ran out. What you had answered was submitted.', state: '' }; drawExam(); } else { ex.endsAt = Date.now() + r.attempt.remaining * 1000; } }).catch(function () { ex.offline = true; }); }, 30000);
  }
  function timeUp() {
    exSay('Time is up. Submitting what you answered...');
    var id = ex.attempt.attemptId;
    var go = function (n) {
      exApi({ action: 'submit', attemptId: id }).then(function (r) { takeExam(r); ex.said = { text: 'Time ran out. What you had answered was submitted.', state: '' }; drawExam(); })
        .catch(function () { if (n < 5) setTimeout(function () { go(n + 1); }, 4000); else { ex.attempt = null; guard(false); ex.said = { text: 'Time ran out. Your saved answers are submitted by PFA\'s server even though this page could not reach it. Reload when you are back online.', state: 'bad' }; drawExam(); } });
    };
    go(0);
  }
  function saveNow(body, then) {
    var a = ex.attempt;
    if (!a) return;
    body.action = 'save'; body.attemptId = a.attemptId; body.index = a.index;
    exApi(body).then(function (r) {
      ex.offline = false;
      if (r.state === 'done') { takeExam(r); ex.said = { text: 'Time ran out. What you had answered was submitted.', state: '' }; drawExam(); return; }
      ex.attempt.answered = r.attempt.answered; ex.endsAt = Date.now() + r.attempt.remaining * 1000;
      if (body.choice != null) ex.attempt.q.picked = body.choice; else ex.attempt.q.answer = body.text;
      exSay('Saved.', 'good');
      if (then) then();
    }).catch(function (e) {
      ex.offline = true;
      exSay(e.status ? e.message : 'No connection. This answer is not saved yet; the earlier ones are. Check your internet: it will be sent again when you press Next.', 'bad');
      if (then && e.status) then();
    });
  }
  function pending() {
    var t = examBox.querySelector('[data-ix-text]');
    if (t && ex.attempt && t.value !== ex.attempt.q.answer) return { text: t.value };
    var c = examBox.querySelector('input[name="ixc"]:checked');
    if (c && ex.attempt && Number(c.value) !== ex.attempt.q.picked) return { choice: Number(c.value) };
    return null;
  }
  function moveTo(to) {
    var a = ex.attempt;
    var go = function () {
      ex.busy = true;
      exApi({ action: to === 'submit' ? 'submit' : 'move', attemptId: a.attemptId, to: to }).then(function (r) {
        ex.busy = false; ex.confirm = ''; takeExam(r);
        ex.said = r.state === 'done' ? { text: 'Submitted. Thank you.', state: 'good' } : null;
        drawExam(); window.scrollTo(0, examBox.getBoundingClientRect().top + window.scrollY - 90);
      }).catch(function (e) { ex.busy = false; exSay(e.status ? e.message : 'No connection. Your answers so far are saved. Check your internet and press again; the clock is still running.', 'bad'); [].forEach.call(examBox.querySelectorAll('[data-ix]'), function (b) { b.disabled = false; }); });
    };
    if (ex.saveT) { clearTimeout(ex.saveT); ex.saveT = 0; }
    var p = pending();
    [].forEach.call(examBox.querySelectorAll('.iw__acts [data-ix]'), function (b) { b.disabled = true; });
    if (p) saveNow(p, go); else go();
    if (p) setTimeout(function () { if (ex.offline) [].forEach.call(examBox.querySelectorAll('.iw__acts [data-ix]'), function (b) { b.disabled = false; }); }, 6000);
  }
  function examClick(e) {
    var b = e.target.closest('[data-ix]');
    if (!b || b.disabled) return;
    var what = b.getAttribute('data-ix');
    if (what === 'home') { if (ex.attempt) return; H.view('#ipDash'); H.reload(); return; }
    if (what === 'ask-start') { ex.confirm = 'start'; drawExam(); return; }
    if (what === 'cancel') { ex.confirm = ''; drawExam(); return; }
    if (what === 'start') {
      ex.busy = true; drawExam();
      exApi({ action: 'start' }).then(function (r) { ex.busy = false; ex.confirm = ''; ex.said = null; takeExam(r); drawExam(); window.scrollTo(0, 0); })
        .catch(function (err) { ex.busy = false; ex.confirm = ''; ex.said = { text: err.message, state: 'bad' }; drawExam(); });
      return;
    }
    if (what === 'ask-submit') { var p = pending(); if (p) saveNow(p); ex.confirm = 'submit'; if (p) { if (p.choice != null) ex.attempt.q.picked = p.choice; else ex.attempt.q.answer = p.text; } drawExam(); return; }
    if (what === 'next' || what === 'prev' || what === 'submit') moveTo(what);
  }

  /* ====================== the dashboard's card =========================== */

  function card() {
    var box = document.getElementById('dbWork');
    if (!box || !H) return;
    box.hidden = false;
    box.innerHTML = '<p class="tile__h">Timesheet and examination</p><p class="tile__p" id="dbWorkLine">Record what you worked on each day, and take the examination when PFA opens it.</p>'
      + '<div class="rrt__acts"><button class="btn" type="button" data-work="sheet">Open my timesheet</button><button class="btn btn--light" type="button" data-work="exam">Examination</button></div>';
    tsApi(null, '').then(function (r) {
      var line = document.getElementById('dbWorkLine');
      if (line) line.textContent = 'This week: ' + hours(r.totals.minutes) + ' entered, ' + hours(r.totals.submitted + r.totals.approved) + ' submitted. Due by ' + r.dueWords + '.' + (r.days.some(function (d) { return d.status === 'changes'; }) ? ' PFA has asked for changes on a day.' : '');
    }).catch(function () {});
  }

  function init(helpers) {
    H = helpers;
    sheetBox = document.getElementById('ipSheet');
    examBox = document.getElementById('ipExam');
    if (!sheetBox || !examBox) return;
    sheetBox.addEventListener('click', sheetClick);
    sheetBox.addEventListener('input', function (e) {
      if (!e.target.closest('.iw__task, [data-iw-link]')) return;
      ts.dirty = true;
      var f = e.target.closest('.iw__f'); if (f) f.removeAttribute('data-bad');
    });
    sheetBox.addEventListener('change', function (e) {
      if (e.target.hasAttribute('data-iw-file')) { var list = e.target.files; addFiles(list); e.target.value = ''; return; }
      if (e.target.hasAttribute('data-iw-h') || e.target.hasAttribute('data-iw-m')) { readDraft(); ts.dirty = true; var t = sheetBox.querySelector('[data-iw-total]'); if (t) t.textContent = hours(draftMinutes()); }
    });
    examBox.addEventListener('click', examClick);
    examBox.addEventListener('change', function (e) { if (e.target.name === 'ixc' && ex.attempt) saveNow({ choice: Number(e.target.value) }); });
    examBox.addEventListener('input', function (e) {
      if (!e.target.hasAttribute('data-ix-text') || !ex.attempt) return;
      countText();
      if (ex.saveT) clearTimeout(ex.saveT);
      ex.saveT = setTimeout(function () { ex.saveT = 0; saveNow({ text: e.target.value }); }, 1200);
    });
    /* leaving the tab during an attempt is counted for PFA to look at; it changes no mark */
    document.addEventListener('visibilitychange', function () {
      if (document.hidden && ex.attempt) exApi({ action: 'signal', attemptId: ex.attempt.attemptId }).catch(function () {});
    });
    var dash = document.getElementById('dbWork');
    if (dash) dash.addEventListener('click', function (e) {
      var b = e.target.closest('[data-work]');
      if (!b) return;
      if (b.getAttribute('data-work') === 'sheet') { ts.said = null; ts.tab = 'week'; ts.date = ''; openSheet(''); } else openExam();
    });
  }

  root.PFAInternWork = { init: init, card: card, openSheet: openSheet, openExam: openExam };
})(window);
