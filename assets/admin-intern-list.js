/* Every intern in one list, in the panel's Internship section (owner,
   29 Nov 2026: "make this all in 1 view. instead of week by week. make it
   easy to remind all at once or 1 by 1..", then "let there be filters by
   batch etc..").

   One table of every intern of every batch, each row with its batch and its
   week. Filters above it: batch, status, how they are doing, and a search;
   they work at once, with no new fetch. A tick on each row (and one in the
   heading for everyone shown):
     - Remind everyone behind: every active intern with something open, in
       the batch chosen above, or in every open batch;
     - Remind the chosen: only the ticked ones;
     - Remind on a row: that one intern.
   Every send is shown first, word for word, in assets/admin-intern-time.js,
   which also does More time; this file only draws the list and keeps the
   ticks. admin.html calls PFAInternList.draw(data, ip) where the batch
   dropdown used to be. Kept out of admin.html for its size ceiling. */
(function () {
  'use strict';
  var A = window.PFAAdmin;
  if (!A || window.PFAInternList) return;
  var esc = A.esc;
  var data = null;     /* { batches, interns, reminders } as last fetched */
  var ipState = {};    /* admin.html's own state: who is being withdrawn */
  var f = { batch: '', status: 'live', doing: '', q: '' };
  var picked = {};     /* internId: true */
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var IP_STATE = { todo: 'To do', submitted: 'Waiting', revise: 'Revise', accepted: 'Accepted' };

  var style = document.createElement('style');
  style.textContent = [
    '.il-filters{display:flex;flex-wrap:wrap;gap:10px 14px;align-items:flex-end;margin:6px 0 12px}',
    '.il-f{display:grid;gap:5px;min-width:0}',
    '.il-f>span{font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}',
    '.il-f select,.il-f input{min-height:38px;padding:0 10px;border:1px solid var(--line);font:inherit;font-size:14px;background:var(--paper);color:var(--ink);max-width:100%}',
    '.il-f input{width:min(260px,100%)}',
    '.il-f select:focus,.il-f input:focus{outline:none;border-color:var(--ink)}',
    '.il-acts{display:flex;flex-wrap:wrap;gap:8px 10px;align-items:center;margin:0 0 12px}',
    '.il-acts .ghost{min-height:38px;padding:0 16px}',
    '.il-acts .note{margin:0}',
    '.il-sum{margin:0 0 10px;font-size:14px;line-height:1.5}',
    '.il-t th.il-tick,.il-t td.il-tick{width:34px;padding-right:4px}',
    '.il-t input[type=checkbox]{width:18px;height:18px;margin:2px 0 0;accent-color:var(--ink);cursor:pointer}',
    '.il-t tr[data-picked] td{background:#f6f6f4}',
    '.il-behind{display:inline-block;margin-top:4px;padding:1px 7px;font-size:12px;line-height:1.5;border:1px solid var(--danger,#a3271a);color:var(--danger,#a3271a)}',
    '.il-open{display:inline-block;margin-top:4px;padding:1px 7px;font-size:12px;line-height:1.5;border:1px solid var(--line)}',
    '.il-t .ip-dots{flex-wrap:nowrap}',
    '.il-t td.il-b{white-space:nowrap}',
    '.il-t .il-who{overflow-wrap:anywhere}',
    '.il-empty{padding:16px;border:1px solid var(--line);color:var(--muted);font-size:14px}'
  ].join('');
  document.head.appendChild(style);

  function batchOf(id) { return ((data && data.batches) || []).filter(function (b) { return b.batchId === id; })[0] || null; }
  function when(isoS) {
    var t = Date.parse(isoS);
    if (!isFinite(t)) return '';
    var d = new Date(t);
    var h = d.getHours(), m = d.getMinutes();
    return d.getDate() + ' ' + MON[d.getMonth()] + ', ' + ((h % 12) || 12) + ':' + (m < 10 ? '0' : '') + m + (h < 12 ? ' am' : ' pm');
  }
  function day(ymd) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ymd || '')); return m ? Number(m[3]) + ' ' + MON[Number(m[2]) - 1] + ' ' + m[1] : ''; }
  function weekOf(r, b) {
    if (!b) return '';
    var n = (b.weeks || []).length;
    var w = r.week || b.week || 0;
    return w < 1 ? 'starts ' + day(b.startDate) : w > n ? 'ended' : 'week ' + w + ' of ' + n;
  }
  function statusWord(s) { return s === 'invited' ? 'Link sent, no key yet' : s === 'active' ? 'Active' : s === 'revoked' ? 'Withdrawn' : s === 'completed' ? 'Done, sign-in closed' : s; }

  function shown() {
    var q = f.q.trim().toLowerCase();
    return ((data && data.interns) || []).filter(function (r) {
      if (f.batch && r.batchId !== f.batch) return false;
      if (f.status === 'live' && r.status === 'revoked') return false;
      if (f.status && f.status !== 'live' && r.status !== f.status) return false;
      if (f.doing === 'behind' && !(r.overdue > 0)) return false;
      if (f.doing === 'open' && !(r.open > 0)) return false;
      if (f.doing === 'clear' && (r.open > 0 || r.status !== 'active')) return false;
      if (f.doing === 'quiet' && r.status === 'active' && r.lastSignInAt) return false;
      if (q && (r.name + ' ' + r.email + ' ' + r.internId + ' ' + r.mobile).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }
  function chosen() { return Object.keys(picked).filter(function (id) { return picked[id]; }); }

  function select(id, label, value, opts) {
    return '<label class="il-f"><span>' + esc(label) + '</span><select data-il="' + id + '">' + opts.map(function (o) {
      return '<option value="' + esc(o[0]) + '"' + (o[0] === value ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
    }).join('') + '</select></label>';
  }

  /* the whole fold: filters, the actions, the table, the reminder log */
  function draw(d, ip) {
    data = d || { batches: [], interns: [], reminders: [] };
    ipState = ip || {};
    if (f.batch && !batchOf(f.batch)) f.batch = '';
    var bs = data.batches || [];
    var out = '<div data-il-root>';
    out += '<div class="il-filters" role="group" aria-label="Filter the interns">'
      + select('batch', 'Batch', f.batch, [['', 'All batches']].concat(bs.map(function (b) { return [b.batchId, b.name + (b.status === 'closed' ? ' (closed)' : '')]; })))
      + select('status', 'Status', f.status, [['live', 'All but withdrawn'], ['active', 'Active'], ['invited', 'Link sent, no key yet'], ['revoked', 'Withdrawn'], ['', 'Everyone']])
      + select('doing', 'How they are doing', f.doing, [['', 'Any'], ['behind', 'Behind: something overdue'], ['open', 'Something open'], ['clear', 'Nothing open'], ['quiet', 'Never signed in']])
      + '<label class="il-f"><span>Search</span><input type="search" data-il="q" value="' + esc(f.q) + '" placeholder="Name, email or number"></label>'
      + '</div><div data-il-body>' + body() + '</div>';
    var rem = data.reminders || [];
    if (rem.length) out += '<details class="fold"><summary>Reminder log</summary><ul class="ip-links">' + rem.map(function (x) {
      return '<li>' + esc(x.batchName ? x.batchName + ': ' : '') + (x.kind === 'hand' ? 'By hand' + (x.by ? ' (' + esc(x.by) + ')' : '') : x.kind === 'not-started' ? 'Not signed in yet (every 3 days)' : 'Week ' + esc(x.week)) + ', ' + esc(when(x.at)) + ': '
        + (Number(x.sent) || 0) + ' sent' + (x.queued ? ', ' + x.queued + ' queued' : '') + (x.failed ? ', ' + x.failed + ' did not go' : '') + '</li>';
    }).join('') + '</ul></details>';
    return out + '</div>';
  }

  /* what changes with a filter or a tick: the summary, the actions, the table */
  function body() {
    var rows = shown();
    var all = (data && data.interns) || [];
    var b = f.batch ? batchOf(f.batch) : null;
    var behind = rows.filter(function (r) { return r.overdue > 0; }).length;
    var n = chosen().length;
    var out = '<p class="il-sum">' + (b
      ? '<b>' + esc(b.name) + '</b>: ' + esc(weekOf({}, b)) + ' · ' + (b.tasks || []).filter(function (t) { return t.kind === 'core'; }).length + ' core tasks and ' + esc(b.electivesRequired) + ' electives · ends ' + esc(day(b.endsOn))
      : '<b>' + all.filter(function (r) { return r.status !== 'revoked'; }).length + ' interns</b> in ' + ((data && data.batches) || []).length + ' batches')
      + '. Showing ' + rows.length + (behind ? ', ' + behind + ' behind' : '') + '.</p>';
    out += '<div class="il-acts">'
      + '<button class="ghost" type="button" data-it-open="behind" data-batch="' + esc(f.batch || 'all') + '">Remind everyone behind' + (b ? ' in ' + esc(b.name) : '') + '</button>'
      + '<button class="ghost" type="button" data-it-open="chosen"' + (n ? '' : ' disabled') + '>Remind the chosen' + (n ? ' (' + n + ')' : '') + '</button>'
      + (n ? '<button class="linky" type="button" data-il-clear>Clear the ticks</button>' : '')
      + (b ? '<button class="ghost" type="button" data-it-open="batch" data-batch="' + esc(b.batchId) + '">More time for ' + esc(b.name) + '</button>' : '')
      + (!n ? '<span class="note">Tick interns to remind only them.</span>' : '')
      + '</div>';
    if (!rows.length) return out + '<p class="il-empty">' + (all.length ? 'No intern matches these filters.' : 'No interns yet. Approving an application adds one to the coming batch.') + '</p>';
    var allTicked = rows.every(function (r) { return picked[r.internId]; });
    var T = window.PFAInternTime;
    out += '<div class="wrap"><table class="ip-t il-t"><thead><tr><th class="il-tick"><input type="checkbox" data-il-all aria-label="Tick everyone shown"' + (allTicked ? ' checked' : '') + '></th><th>Intern</th><th>Batch</th><th class="num">Done</th><th>Tasks</th><th class="num">RRT</th><th>Status</th><th aria-label="Actions"></th></tr></thead><tbody>';
    out += rows.map(function (r) {
      var rb = batchOf(r.batchId);
      var p = r.progress || { tasks: [], percent: 0, accepted: 0, need: 0 };
      var dots = (p.tasks || []).filter(function (t) { return t.chosen; }).map(function (t) { return '<i class="ip-dot" data-s="' + esc(t.state) + '" title="' + esc(t.key + ': ' + (IP_STATE[t.state] || t.state) + (t.score != null ? ' ' + t.score : '')) + '"></i>'; }).join('');
      var on = Boolean(picked[r.internId]);
      var act = ipState.who === r.internId;
      return '<tr data-intern="' + esc(r.internId) + '" data-batch="' + esc(r.batchId) + '"' + (on ? ' data-picked' : '') + '>'
        + '<td class="il-tick"><input type="checkbox" data-il-pick aria-label="Choose ' + esc(r.name) + '"' + (on ? ' checked' : '') + '></td>'
        + '<td class="il-who"><button class="linky" type="button" data-ip="profile"><b>' + esc(r.name) + '</b></button><br><span class="note">' + esc(r.internId) + '<br>' + esc(r.email) + '</span></td>'
        + '<td class="il-b">' + esc(rb ? rb.name : 'No batch') + '<br><span class="note">' + esc(weekOf(r, rb)) + '</span></td>'
        + '<td class="num">' + (p.percent || 0) + '%<br><span class="note">' + (p.accepted || 0) + '/' + (p.need || 0) + (p.average != null ? ' · ' + p.average : '') + '</span></td>'
        + '<td><span class="ip-dots">' + dots + '</span>' + (p.waiting ? '<br><span class="note">' + p.waiting + ' waiting</span>' : '') + '</td>'
        + '<td class="num">' + r.referral.registrations + (r.target ? '/' + r.target : '') + '<br><span class="note">' + r.referral.clicks + ' clicks · ' + r.referral.firstOpens + ' opens</span></td>'
        + '<td>' + esc(statusWord(r.status)) + (r.lastSignInAt ? '<br><span class="note">in ' + esc(when(r.lastSignInAt)) + '</span>' : '')
          + (r.overdue > 0 ? '<br><span class="il-behind">' + r.overdue + ' overdue</span>' : r.open > 0 ? '<br><span class="il-open">' + r.open + ' open</span>' : '')
          + (r.lockedUntil && Date.parse(r.lockedUntil) > Date.now() ? '<br><span class="note">locked after wrong tries</span>' : '') + (T ? T.badge(r) : '') + '</td>'
        + '<td>' + (T ? T.acts(r) : '') + (r.status !== 'revoked' ? '<button class="linky" type="button" data-ip="revoke">Withdraw</button>' : '')
          + (act && ipState.doing === 'revoke' ? '<div class="ct-why"><input id="ipWhy" maxlength="200" placeholder="Why access is withdrawn"><button class="ghost" type="button" data-ip="revoke-yes">Withdraw access</button></div>' : '')
        + '</td></tr>';
    }).join('');
    return out + '</tbody></table></div>';
  }

  function repaint() {
    var host = document.querySelector('[data-il-body]');
    if (host) host.innerHTML = body();
  }

  document.addEventListener('change', function (e) {
    var t = e.target;
    if (!t.closest || !t.closest('[data-il-root]')) return;
    var k = t.getAttribute('data-il');
    if (k === 'batch' || k === 'status' || k === 'doing') { f[k] = t.value; repaint(); return; }
    if (t.hasAttribute('data-il-pick')) {
      var id = t.closest('tr').getAttribute('data-intern');
      picked[id] = t.checked;
      repaint();
      return;
    }
    if (t.hasAttribute('data-il-all')) {
      shown().forEach(function (r) { picked[r.internId] = t.checked; });
      repaint();
    }
  });
  var typing = 0;
  document.addEventListener('input', function (e) {
    var t = e.target;
    if (!t.closest || !t.closest('[data-il-root]') || t.getAttribute('data-il') !== 'q') return;
    clearTimeout(typing);
    typing = setTimeout(function () { f.q = t.value; repaint(); }, 200);
  });
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-il-clear]');
    if (!b) return;
    picked = {};
    repaint();
  });

  window.PFAInternList = {
    draw: draw,
    chosen: chosen,
    clear: function () { picked = {}; },
    /* what the reminder and More time windows need for one intern or one batch */
    viewFor: function (internId, batchId) {
      var rows = (data && data.interns) || [];
      var r = rows.filter(function (x) { return x.internId === internId; })[0];
      var b = batchOf(batchId || (r && r.batchId));
      return { batch: b || {}, interns: rows.filter(function (x) { return !b || x.batchId === b.batchId; }) };
    },
    nameOf: function (batchId) { var b = batchOf(batchId); return b ? b.name : ''; }
  };
}());
