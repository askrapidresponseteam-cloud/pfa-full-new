/* Unit portals: each PFA unit's own portal, seen from headquarters
   (owner, 29 Nov 2026: "Create an enterprise-grade admin portal with
   individual logins for each PFA unit ... Whenever a new unit is added, the
   system should automatically create its account and send secure login
   setup instructions directly to its authorised representative").

   Add a unit, from the units directory or by hand: its portal, its record
   code and its lead's account are made in the one press, and the lead is
   emailed a link to set a password (lib/routes/admin/units.js). If the
   email cannot go, the link is shown here to pass on. Each unit's row shows
   its team, its last entry and its last weekly report; its reports open
   here. A unit is switched off, never deleted. admin.html calls
   PFAUnits.pane(). */
(function () {
  'use strict';
  var A = window.PFAAdmin;
  if (!A) return;
  var $ = A.$; var esc = A.esc;
  var URL_ = '/api/admin/units';
  var S = { units: [], dir: null, open: '', note: '' };

  var style = document.createElement('style');
  style.textContent = [
    '.un-top{display:flex;flex-wrap:wrap;gap:10px 16px;align-items:center;justify-content:space-between;margin:0 0 14px}',
    '.un-top .press{width:auto;display:inline-flex;align-items:center;min-height:40px;padding:0 20px}',
    '.un-hint{margin:0;font-size:13px;line-height:1.5;color:var(--muted);max-width:66ch}',
    '.un-note{margin:0 0 14px;padding:10px 12px;border:1px solid var(--ink);font-size:14px;line-height:1.5;overflow-wrap:anywhere}',
    '.un-note input{display:block;width:100%;box-sizing:border-box;margin-top:8px;padding:9px 10px;border:1px solid var(--line);font:inherit;font-size:13px}',
    '.un-list{display:grid;gap:10px}',
    '.un-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px 16px;align-items:center;padding:14px 16px;border:1px solid var(--line)}',
    '.un-row b{display:block;font-size:15px;line-height:1.4;overflow-wrap:anywhere}',
    '.un-row small{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;margin-top:6px;color:var(--muted);font-size:12px;line-height:1.45}',
    '.un-acts{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end}',
    '.un-acts .ghost{height:34px;padding:0 12px}',
    '.un-row .flag[data-s="active"]{border-color:var(--ink);background:var(--ink);color:var(--paper)}',
    '.un-rep{grid-column:1/-1;border-top:1px solid var(--line);padding-top:12px;font-size:13px;line-height:1.55}',
    '.un-rep h4{margin:12px 0 4px;font-size:13px}',
    '.un-rep ul{margin:0 0 8px;padding-left:18px}',
    '.un-form{display:grid;gap:16px;max-width:760px;padding:18px;border:1px solid var(--line);margin:0 0 16px}',
    '.un-two{display:grid;grid-template-columns:1fr 1fr;gap:16px}',
    '@media (max-width:640px){.un-two{grid-template-columns:1fr}.un-row{grid-template-columns:1fr}.un-acts{justify-content:flex-start}}',
    '.un-f{display:grid;gap:7px;min-width:0}',
    '.un-f>span{font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}',
    '.un-f input,.un-f select,.un-f textarea{width:100%;box-sizing:border-box;min-height:42px;padding:10px 12px;border:1px solid var(--line);background:var(--paper);font:inherit;font-size:14px;color:var(--ink);border-radius:0}',
    '.un-f textarea{min-height:70px;resize:vertical}',
    '.un-f input:focus,.un-f select:focus,.un-f textarea:focus{outline:none;border-color:var(--ink)}',
    '.un-foot{display:flex;flex-wrap:wrap;gap:10px;align-items:center}',
    '.un-foot .press{width:auto;min-height:42px;padding:0 22px}',
    '.un-msg{margin:0;font-size:13px;color:var(--danger,#a3271a);overflow-wrap:anywhere}'
  ].join('');
  document.head.appendChild(style);

  function node() { return $('[data-pane="unitportals"]'); }
  function call(body) { return A.api(URL_, body ? { method: 'POST', body: body } : undefined); }
  function day(iso) {
    var t = Date.parse(String(iso || '').length === 10 ? iso + 'T12:00:00+05:30' : iso);
    return isFinite(t) ? new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '';
  }
  function fail(e) { var n = node(); if (n) n.innerHTML = '<div class="empty"><b>Unit portals could not load</b>' + esc((e && e.message) || 'Try again.') + '</div>'; }

  function pane() {
    var n = node();
    if (!n) return;
    n.innerHTML = '<div class="loading">Reading the unit portals…</div>';
    call().then(function (d) { S.units = d.units || []; S.portalUrl = d.portalUrl; S.mailOn = d.mailOn; S.next = d.nextReport; paint(); }).catch(fail);
  }

  function paint() {
    var n = node();
    if (!n) return;
    var out = ['<div class="un-top"><p class="un-hint">Each unit signs in at ' + esc(S.portalUrl || 'the unit portal') + ' to keep its intake diary, animals, care, follow-ups and money. Adding a unit makes its lead’s login and emails them how to set a password. Weekly reports reach headquarters every Monday from 9 am' + (S.next ? ' (next: ' + esc(day(S.next.slice(0, 10))) + ')' : '') + '.</p>'
      + '<button class="press" type="button" data-un="new">Add a unit</button></div>'];
    if (!S.mailOn) out.push('<p class="un-note">Email is not set up on this server, so setup links are shown here to pass on by hand.</p>');
    if (S.note) out.push('<div class="un-note" role="status">' + S.note + '</div>');
    out.push('<div data-un-form></div>');
    if (!S.units.length) out.push('<div class="empty"><b>No unit has a portal yet</b>Press Add a unit, choose it from the directory, and its lead is emailed a login.</div>');
    else {
      out.push('<div class="un-list">');
      S.units.forEach(function (u) {
        var on = u.status === 'active';
        out.push('<div class="un-row"><div><b>' + esc(u.name) + '</b><small>'
          + '<span class="flag" data-s="' + esc(u.status) + '">' + (on ? 'On' : 'Switched off') + '</span>'
          + '<span>' + esc([u.city, u.state].filter(Boolean).join(', ')) + '</span><span>Code ' + esc(u.code) + '</span>'
          + '<span>Lead: ' + esc((u.rep && (u.rep.name + ', ' + u.rep.email)) || 'none') + (u.leadSetUp ? '' : ' (password not set yet)') + '</span>'
          + '<span>' + u.team + (u.team === 1 ? ' person' : ' people') + '</span>'
          + '<span>Last entry: ' + esc(u.lastActivity ? day(u.lastActivity) : 'none yet') + '</span>'
          + '<span>Last report: ' + esc(u.lastReport ? 'week of ' + day(u.lastReport) : 'none yet') + '</span>'
          + '</small></div><div class="un-acts">'
          + '<button class="ghost" type="button" data-un="reports" data-slug="' + esc(u.slug) + '" aria-expanded="' + (S.open === u.slug) + '">Reports</button>'
          + (on ? '<button class="ghost" type="button" data-un="resend" data-slug="' + esc(u.slug) + '">Send the lead a new link</button>' : '')
          + '<button class="ghost' + (on ? ' danger' : '') + '" type="button" data-un="' + (on ? 'off' : 'on') + '" data-slug="' + esc(u.slug) + '">' + (on ? 'Switch off' : 'Switch on') + '</button>'
          + '</div>' + (S.open === u.slug ? '<div class="un-rep" data-un-rep><p class="un-hint">Reading the reports…</p></div>' : '') + '</div>');
      });
      out.push('</div>');
    }
    n.innerHTML = out.join('');
    if (S.open) reports(S.open);
  }

  function linkNote(message, invite) {
    var h = esc(message);
    if (invite && !invite.sent && invite.link) h += '<input readonly data-un-copy value="' + esc(invite.link) + '" aria-label="Setup link">';
    return h;
  }

  function reports(slug) {
    A.api(URL_ + '?slug=' + encodeURIComponent(slug) + '&reports=1').then(function (d) {
      var box = $('[data-un-rep]', node());
      if (!box) return;
      box.innerHTML = d.rows.length ? d.rows.slice(0, 12).map(function (r) {
        return '<h4>Week of ' + esc(day(r.week.from)) + ' to ' + esc(day(r.week.to)) + (r.early ? ' (sent early by the unit)' : '') + '</h4><ul>' + r.animals.map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + '</ul>'
          + (r.money.length ? '<ul>' + r.money.map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + '</ul>' : '');
      }).join('') : '<p class="un-hint">No weekly report yet. The first goes on the Monday after the unit starts.</p>';
    }).catch(function (e) { var box = $('[data-un-rep]', node()); if (box) box.innerHTML = '<p class="un-msg">' + esc(e.message) + '</p>'; });
  }

  function f(label, input) { return '<label class="un-f"><span>' + esc(label) + '</span>' + input + '</label>'; }
  function form() {
    var box = $('[data-un-form]', node());
    if (!box) return;
    box.innerHTML = '<p class="un-hint">Reading the units directory…</p>';
    (S.dir ? Promise.resolve({ units: S.dir }) : A.api(URL_ + '?directory=1')).then(function (d) {
      S.dir = d.units || [];
      var free = S.dir.filter(function (u) { return !u.hasPortal; });
      box.innerHTML = '<form class="un-form" novalidate>'
        + f('From the units directory', '<select name="pick"><option value="">A unit not in the directory</option>' + free.map(function (u) { return '<option value="' + esc(u.slug) + '">' + esc(u.city + ', ' + u.state) + '</option>'; }).join('') + '</select>')
        + '<div class="un-two">' + f('Town or city', '<input name="city" maxlength="60">') + f('Unit name', '<input name="name" maxlength="80" placeholder="PFA Khamgaon">') + '</div>'
        + '<div class="un-two">' + f('District', '<input name="district" maxlength="60">') + f('State', '<input name="state" maxlength="40">') + '</div>'
        + f('Address', '<textarea name="address" maxlength="300"></textarea>')
        + '<div class="un-two">' + f('Unit phone', '<input name="phone" type="tel">') + f('Unit email', '<input name="email" type="email">') + '</div>'
        + '<div class="un-two">' + f('Authorised representative', '<input name="repName" maxlength="80">') + f('Their email (the login goes here)', '<input name="repEmail" type="email">') + '</div>'
        + '<div class="un-two">' + f('Their phone', '<input name="repPhone" type="tel">') + '<div></div></div>'
        + '<input type="hidden" name="slug">'
        + '<p class="un-hint">Pressing Add makes the unit’s portal and its representative’s login as the unit lead, and emails them a link to set a password (good for 7 days). They can then add their own team.</p>'
        + '<p class="un-msg" hidden></p><div class="un-foot"><button class="press" type="submit">Add the unit and email its lead</button><button class="ghost" type="button" data-un="cancel">Cancel</button></div></form>';
      var fm = $('form', box);
      fm.pick.addEventListener('change', function () {
        var u = S.dir.filter(function (x) { return x.slug === fm.pick.value; })[0] || {};
        fm.slug.value = u.slug || ''; fm.city.value = u.city || ''; fm.name.value = u.city ? 'PFA ' + u.city : ''; fm.state.value = u.state || '';
        fm.address.value = u.address || ''; fm.phone.value = u.phone || ''; fm.email.value = u.email || '';
        fm.repName.value = u.head || ''; fm.repEmail.value = u.email || ''; fm.repPhone.value = u.phone || '';
      });
      fm.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var body = { action: 'add' };
        ['slug', 'city', 'name', 'district', 'state', 'address', 'phone', 'email', 'repName', 'repEmail', 'repPhone'].forEach(function (k) { body[k] = fm[k].value.trim(); });
        var m = $('.un-msg', fm), btn = $('button[type=submit]', fm);
        btn.disabled = true; btn.textContent = 'Adding';
        call(body).then(function (o) { S.note = linkNote(o.message, o.invite); S.dir = null; pane(); })
          .catch(function (e) { m.textContent = e.message; m.hidden = false; btn.disabled = false; btn.textContent = 'Add the unit and email its lead'; });
      });
    }).catch(function (e) { box.innerHTML = '<p class="un-msg">' + esc(e.message) + '</p>'; });
  }

  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-un]');
    if (!b || !node() || !node().contains(b)) return;
    var act = b.getAttribute('data-un'), slug = b.getAttribute('data-slug');
    if (act === 'new') { S.note = ''; return form(); }
    if (act === 'cancel') { var box = $('[data-un-form]', node()); if (box) box.innerHTML = ''; return; }
    if (act === 'reports') { S.open = S.open === slug ? '' : slug; return paint(); }
    if (act === 'off' && !window.confirm('Switch off this unit’s portal? Everyone in it is signed out at once. Nothing is deleted, and it can be switched on again.')) return;
    b.disabled = true;
    call(act === 'resend' ? { action: 'resend', slug: slug } : { action: 'status', slug: slug, status: act === 'on' ? 'active' : 'suspended' })
      .then(function (o) { S.note = linkNote(o.message, o.invite); pane(); })
      .catch(function (x) { S.note = esc(x.message); b.disabled = false; paint(); });
  });
  document.addEventListener('focusin', function (e) { if (e.target.matches && e.target.matches('[data-un-copy]')) e.target.select(); });

  window.PFAUnits = { pane: pane };
})();
