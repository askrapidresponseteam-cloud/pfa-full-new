/* The Person map (owner, 22 Dec 2026, with a sample "PFA-Person-Map.html":
   "pls add this feature to admin panel. stick to existing admin panel pfa
   theme. but it needs to have the perfect logic to track").

   One person, every time they came to PFA, along one line in time: each
   form, report, application, donation and order, its status, and how many
   messages went back and forth on it. Under it, how PFA knows them (every
   mobile and email, where each was first given) and how the records were
   joined. lib/person-map.js decides who is one person (the directory's
   rule: a shared mobile or email, whatever the names).

   In the panel's own look: white paper, black ink, hairlines, Marcellus for
   the person's name and the headings, Helvetica for the rest, the panel's
   blue for what is still open. Opened from a name in the People directory,
   or from "Person map" on any case. A milestone opens its case. */
(function () {
  'use strict';
  var A = window.PFAAdmin;
  if (!A) return;
  var esc = A.esc;
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  var style = document.createElement('style');
  style.textContent = [
    '.pm{display:grid;gap:16px;min-width:0}',
    '.pm-top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px}',
    '.pm-top .ghost{width:auto;margin:0}',
    '.pm-hero{display:grid;grid-template-columns:minmax(260px,1.1fr) minmax(0,2fr);border:1px solid var(--line);background:var(--paper)}',
    '.pm-who{padding:20px 22px;min-width:0}',
    '.pm-who h2{margin:0;font:400 30px/1.1 var(--display);letter-spacing:-.3px;overflow-wrap:anywhere}',
    '.pm-meta{margin:6px 0 0;font-size:12px;line-height:1.5;color:var(--muted);overflow-wrap:anywhere}',
    '.pm-contact{display:flex;flex-wrap:wrap;gap:6px 18px;margin:12px 0 0;font-size:13px;line-height:1.5}',
    '.pm-contact a{color:inherit}',
    '.pm-pick{-webkit-user-select:all;user-select:all;word-break:break-all}',
    '.pm-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr))}',
    '.pm-stat{padding:18px 16px;border-left:1px solid var(--line);min-width:0}',
    '.pm-stat small{display:block;font-size:12px;color:var(--muted)}',
    '.pm-stat strong{display:block;margin-top:4px;font:400 28px/1.15 var(--display);font-variant-numeric:tabular-nums}',
    '.pm-stat span{display:block;margin-top:3px;font-size:11px;line-height:1.4;color:var(--muted)}',
    '.pm-paper{border:1px solid var(--line);background:var(--paper);min-width:0}',
    '.pm-head{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:12px;padding:16px 20px 12px;border-bottom:1px solid var(--line)}',
    '.pm-head h3{margin:0;font:400 22px/1.2 var(--display)}',
    '.pm-head p{margin:4px 0 0;font-size:12px;color:var(--muted)}',
    '.pm-tools{display:flex;flex-wrap:wrap;gap:8px;align-items:center}',
    '.pm-tools button{min-height:34px;padding:0 12px;border:1px solid var(--line);background:var(--paper);font:inherit;font-size:12px;color:var(--ink);cursor:pointer}',
    '.pm-tools button:hover{border-color:var(--ink)}',
    '.pm-zoom{display:inline-flex}.pm-zoom button+button{border-left:0}',
    '.pm-legend{display:flex;flex-wrap:wrap;gap:6px;padding:12px 20px;border-bottom:1px solid var(--line)}',
    '.pm-legend button{display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:0 12px;border:1px solid var(--line);background:var(--paper);font:inherit;font-size:12px;color:var(--ink);cursor:pointer}',
    '.pm-legend button b{font-weight:700}',
    '.pm-legend button[aria-pressed="true"]{background:var(--ink);border-color:var(--ink);color:var(--paper)}',
    '.pm-scroll{overflow-x:auto;overflow-y:hidden;background:#fafafa;scrollbar-width:thin}',
    '.pm-scene{position:relative;min-width:100%;padding:0 28px}',
    '.pm-axis{position:absolute;left:20px;right:20px;height:1px;background:var(--ink)}',
    '.pm-axis::before,.pm-axis::after{content:"";position:absolute;top:-3px;width:7px;height:7px;border-radius:50%;background:var(--ink)}',
    '.pm-axis::before{left:-3px}.pm-axis::after{right:-3px}',
    '.pm-mile{position:absolute;top:0;bottom:0}',
    '.pm-stem{position:absolute;left:50%;width:1px;background:var(--line-dark)}',
    '.pm-dot{position:absolute;left:50%;transform:translate(-50%,-50%);width:26px;height:26px;border-radius:50%;border:2px solid var(--ink);background:var(--paper);display:grid;place-items:center;font-size:11px;font-weight:700;font-variant-numeric:tabular-nums;color:var(--ink);cursor:pointer;padding:0;z-index:2}',
    '.pm-dot.open{background:var(--working);border-color:var(--working);color:#fff}',
    '.pm-card{position:absolute;left:50%;transform:translateX(-50%);width:200px;border:1px solid var(--line);background:var(--paper);text-align:left;padding:0;font:inherit;color:var(--ink);cursor:pointer;display:block}',
    '.pm-card:hover,.pm-card:focus-visible{border-color:var(--ink);outline:none}',
    '.pm-date{display:flex;align-items:baseline;gap:8px;padding:9px 12px 8px;border-bottom:1px solid var(--line)}',
    '.pm-date b{font:400 24px/1 var(--display);font-variant-numeric:tabular-nums}',
    '.pm-date small{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}',
    '.pm-body{display:grid;gap:5px;padding:9px 12px 10px}',
    '.pm-group{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}',
    '.pm-title{font-size:13px;line-height:1.35;font-weight:600;overflow-wrap:anywhere}',
    '.pm-line{font-size:11px;line-height:1.45;color:var(--muted);overflow-wrap:anywhere}',
    '.pm-state{display:flex;align-items:center;justify-content:space-between;gap:6px;margin-top:3px;padding-top:7px;border-top:1px solid var(--line);font-size:11px;font-weight:700}',
    '.pm-state i{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--done);margin-right:6px;vertical-align:1px}',
    '.pm-state.open i{background:var(--working)}',
    '.pm-foot{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;padding:10px 20px;border-top:1px solid var(--line);font-size:12px;color:var(--muted)}',
    '.pm-panels{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr) minmax(0,1fr);gap:14px}',
    '.pm-panel{border:1px solid var(--line);background:var(--paper);padding:16px 18px;min-width:0}',
    '.pm-panel h3{margin:0 0 10px;font:400 18px/1.2 var(--display)}',
    '.pm-id{padding:9px 0;border-top:1px solid var(--line);font-size:13px;line-height:1.45}',
    '.pm-id:first-of-type{border-top:0}',
    '.pm-id b{display:block;font-weight:600;word-break:break-all}',
    '.pm-id span{display:block;font-size:11px;color:var(--muted)}',
    '.pm-note{margin:10px 0 0;padding:10px 12px;border:1px solid var(--ink);font-size:12px;line-height:1.5}',
    '.pm-panel details{margin-top:10px;border-top:1px solid var(--line)}',
    '.pm-panel summary{display:flex;align-items:center;gap:10px;padding:10px 0 4px;font-size:12px;font-weight:700;cursor:pointer;list-style:none}',
    '.pm-panel summary::-webkit-details-marker{display:none}',
    '.pm-panel summary::before{content:"+";display:inline-grid;place-items:center;width:20px;height:20px;border:1px solid var(--ink);font-weight:400;flex:none}',
    '.pm-panel details[open] summary::before{content:"-"}',
    '.pm-join{padding:7px 0;border-top:1px solid var(--line);font-size:12px;line-height:1.5;overflow-wrap:anywhere}',
    '.pm-bar{margin-top:10px}',
    '.pm-bar div{display:flex;justify-content:space-between;gap:8px;font-size:12px;margin-bottom:5px}',
    '.pm-track{display:block;height:4px;background:var(--line)}',
    '.pm-track i{display:block;height:100%;background:var(--ink)}',
    '.pm-row{display:flex;justify-content:space-between;gap:8px;padding:8px 0;border-top:1px solid var(--line);font-size:12px}',
    '.pm-row:first-of-type{border-top:0}',
    '.pm-open{border:0;background:none;padding:0;font:inherit;color:inherit;text-decoration:underline;cursor:pointer}',
    '#casePm{width:auto;margin:6px 0 0;min-height:30px;padding:0 10px;font-size:12px}',
    '@media (max-width:1050px){.pm-hero{grid-template-columns:1fr}.pm-stats{border-top:1px solid var(--line)}.pm-stat:first-child{border-left:0}.pm-panels{grid-template-columns:1fr 1fr}}',
    '@media (max-width:680px){.pm-who{padding:16px}.pm-who h2{font-size:24px}.pm-stats{grid-template-columns:1fr 1fr}.pm-stat:nth-child(3){border-left:0}.pm-stat:nth-child(-n+2){border-bottom:1px solid var(--line)}.pm-stat strong{font-size:22px}.pm-head,.pm-legend,.pm-foot{padding-left:12px;padding-right:12px}.pm-panels{grid-template-columns:1fr}'
      /* on a phone the journey runs down the screen, one card under another, nothing to scroll sideways */
      + '.pm-legend{flex-wrap:nowrap;overflow-x:auto}.pm-legend button{flex:none}'
      + '.pm-scroll{overflow:visible}.pm-scene{width:auto!important;height:auto!important;padding:16px 12px 16px 0}'
      + '.pm-axis{top:0!important;bottom:0;left:24px;right:auto;width:1px;height:auto}.pm-axis::before{left:-3px;top:-3px}.pm-axis::after{left:-3px;right:auto;top:auto;bottom:-3px}'
      + '.pm-mile{position:relative;left:auto!important;width:auto!important;padding:0 0 14px 48px}.pm-stem{display:none}'
      + '.pm-dot{top:16px!important;left:24px}'
      + '.pm-card{position:relative;top:auto!important;left:auto;transform:none;width:100%}'
      + '[data-pm-more]{display:none}}'
  ].join('');
  document.head.appendChild(style);

  var S = { ref: '', data: null, group: '', newest: false, zoom: 1, back: null, node: null };

  function day(ms, year) {
    if (!ms) return '';
    var d = new Date(Number(ms) + 330 * 60000);
    return d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + (year === false ? '' : ' ' + d.getUTCFullYear());
  }
  function phone(m) { return m ? m.slice(0, 5) + ' ' + m.slice(5) : ''; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function groupLabel(key) {
    var g = ((S.data && S.data.person.groups) || []).filter(function (x) { return x.key === key; })[0];
    return g ? g.label : '';
  }

  function draw(node, ref, back) {
    S.node = node; S.ref = ref; S.back = back || null; S.group = ''; S.newest = false; S.zoom = 1;
    node.innerHTML = '<div class="loading">Reading everything on record for ' + esc(ref) + '…</div>';
    A.api('/api/admin/directory?person=' + encodeURIComponent(ref)).then(function (d) { S.data = d; paint(); }).catch(function (e) {
      node.innerHTML = '<div class="pm-top"><button class="ghost" type="button" data-pm="back">All people</button></div>'
        + '<div class="empty"><b>Nothing to show</b>' + esc(e && e.denied ? 'Your account does not carry the People directory. A super admin can add it under People.' : (e && e.message) || 'That could not be read.') + '</div>';
    });
  }

  function paint() {
    var n = S.node;
    var p = S.data.person;
    var t = p.totals;
    var out = [];
    out.push('<div class="pm">');
    out.push('<div class="pm-top"><button class="ghost" type="button" data-pm="back">All people</button>'
      + '<span class="note">Person map: every time this person came to PFA, from any of their records.</span></div>');
    /* who */
    out.push('<section class="pm-hero"><div class="pm-who"><h2>' + esc(p.name) + '</h2>'
      + '<p class="pm-meta">First on record as ' + esc(p.key) + (p.place ? ' · ' + esc(p.place) : '') + '</p>'
      + '<div class="pm-contact">'
      + (p.mobile ? '<a href="tel:+91' + esc(p.mobile) + '" class="pm-pick">' + esc(phone(p.mobile)) + '</a>' : '<span>No mobile given</span>')
      + (p.email ? '<span class="pm-pick">' + esc(p.email) + '</span>' : '<span>No email given</span>') + '</div>'
      + (p.names.length > 1 ? '<p class="pm-meta">Also given as ' + esc(p.names.filter(function (x) { return x.name !== p.name; }).map(function (x) { return x.name; }).join(', ')) + '</p>' : '')
      + '</div><div class="pm-stats">'
      + stat('Engagements', t.engagements, 'Forms, reports, applications, payments')
      + stat('Interactions', t.interactions, 'Each record and every message on it')
      + stat('Open now', t.open, t.open ? 'Still with PFA' : 'Nothing waiting')
      + stat('First came', day(t.first, false), (t.first ? new Date(t.first + 330 * 60000).getUTCFullYear() + ' · ' : '') + plural(t.channels.length, 'way', 'ways') + ' in')
      + '</div></section>');
    /* the journey */
    var all = p.engagements.slice();
    var list = all.filter(function (x) { return !S.group || x.group === S.group; });
    if (S.newest) list.reverse();
    out.push('<section class="pm-paper"><div class="pm-head"><div><h3>Engagement journey</h3><p>'
      + esc(day(t.first)) + (t.last && day(t.last) !== day(t.first) ? ' to ' + esc(day(t.last)) : '')
      + ' · ' + plural(t.engagements, 'engagement', 'engagements') + ' · ' + plural(t.interactions, 'interaction', 'interactions') + '</p></div>'
      + '<div class="pm-tools"><button type="button" data-pm="order">' + (S.newest ? 'Newest first' : 'Oldest first') + '</button>'
      + '<span class="pm-zoom" role="group" aria-label="Spacing"><button type="button" data-pm="zoom" data-by="-0.25" aria-label="Closer together">-</button><button type="button" data-pm="zoom" data-by="0">Fit</button><button type="button" data-pm="zoom" data-by="0.25" aria-label="Further apart">+</button></span></div></div>');
    out.push('<div class="pm-legend" role="group" aria-label="Show"><button type="button" data-pm-group="" aria-pressed="' + String(!S.group) + '">Everything <b>' + all.length + '</b></button>'
      + p.groups.map(function (g) { return '<button type="button" data-pm-group="' + esc(g.key) + '" aria-pressed="' + String(S.group === g.key) + '">' + esc(g.label) + ' <b>' + g.count + '</b></button>'; }).join('') + '</div>');
    if (list.length) {
      var gap = Math.round(216 * S.zoom);
      var width = Math.max(list.length * gap + 56, 320);
      out.push('<div class="pm-scroll" tabindex="0" aria-label="Every engagement in order, scroll sideways"><div class="pm-scene" style="width:' + width + 'px"><div class="pm-axis"></div>');
      list.forEach(function (x, i) {
        var nth = all.indexOf(x) + 1;
        var up = i % 2 === 0;
        var left = 28 + i * gap + gap / 2;
        var d = new Date(x.at + 330 * 60000);
        out.push('<div class="pm-mile" data-up="' + (up ? 1 : 0) + '" style="left:' + (left - 1) + 'px;width:2px">'
          + '<span class="pm-stem"></span>'
          + '<button type="button" class="pm-dot' + (x.open ? ' open' : '') + '" data-pm-case="' + esc(x.ref) + '" aria-label="Engagement ' + nth + ': ' + esc(x.form) + ', ' + esc(day(x.at)) + '">' + nth + '</button>'
          + '<button type="button" class="pm-card" data-pm-case="' + esc(x.ref) + '">'
          + '<span class="pm-date"><b>' + d.getUTCDate() + '</b><small>' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear() + '</small></span>'
          + '<span class="pm-body"><span class="pm-group">' + esc(groupLabel(x.group)) + '</span>'
          + '<span class="pm-title">' + esc(x.title) + '</span>'
          + '<span class="pm-line">' + esc(x.form) + ' · ' + esc(x.ref) + '</span>'
          + '<span class="pm-line">' + esc(x.channel) + ' · ' + plural(x.interactions, 'interaction', 'interactions') + (x.amount ? ' · ' + esc(x.amount) : '') + '</span>'
          + '<span class="pm-state' + (x.open ? ' open' : '') + '"><span><i></i>' + esc(x.statusLabel) + '</span><span>' + esc(day(x.lastActivity, false)) + '</span></span></span>'
          + '</button></div>');
      });
      out.push('</div></div>');
    } else {
      out.push('<div class="empty" style="margin:16px 20px"><b>Nothing here</b>Choose Everything to see every engagement.</div>');
    }
    out.push('<div class="pm-foot"><span>' + (S.data.canOpen ? 'Press a milestone to open its case.' : 'Cases open for those with the Submissions section.') + '<span data-pm-more hidden> Scroll sideways for the rest.</span></span><span><b>' + list.length + ' of ' + all.length + '</b> shown' + (p.trimmed ? ', and ' + p.trimmed + ' older ones not drawn' : '') + '</span></div></section>');
    /* how PFA knows them */
    out.push('<div class="pm-panels"><section class="pm-panel"><h3>How PFA knows them</h3>'
      + p.identifiers.map(function (x) {
        return '<div class="pm-id"><b class="pm-pick">' + esc(x.type === 'mobile' ? phone(x.value) : x.value) + '</b>'
          + '<span>' + (x.type === 'mobile' ? 'Mobile' : 'Email') + ', first given ' + esc(day(x.first)) + ' on ' + esc(x.firstRef) + ' · on ' + plural(x.records, 'record', 'records') + '</span></div>';
      }).join('')
      + p.shared.map(function (s) {
        return '<p class="pm-note"><b>One ' + (s.type === 'mobile' ? 'number' : 'email') + ', more than one name.</b> ' + esc(s.type === 'mobile' ? phone(s.value) : s.value) + ' was given by ' + esc(s.names.join(', ')) + '. They are kept as one person, as every record with the same mobile or email is. A shared family phone shows up like this.</p>';
      }).join('')
      + (p.joins.length ? '<details><summary>How the records were joined (' + p.joins.length + ')</summary>'
        + p.joins.map(function (j) {
          return '<div class="pm-join"><b>' + esc(j.ref) + '</b>, ' + esc(day(j.at)) + ': joined by ' + j.via.map(function (v) {
            return (v.type === 'mobile' ? 'mobile ' + esc(phone(v.value)) : 'email ' + esc(v.value)) + ', first on ' + esc(v.with);
          }).join(' and ') + '</div>';
        }).join('') + '</details>' : '<p class="pm-meta">One record, so nothing was joined.</p>')
      + '</section>');
    out.push('<section class="pm-panel"><h3>Why they came</h3>' + p.groups.slice().sort(function (a, b) { return b.count - a.count; }).map(function (g) {
      return '<div class="pm-bar"><div><span>' + esc(g.label) + '</span><b>' + g.count + '</b></div><span class="pm-track"><i style="width:' + Math.round(g.count / Math.max(1, t.engagements) * 100) + '%"></i></span></div>';
    }).join('') + '</section>');
    var ways = {};
    all.forEach(function (x) { ways[x.channel] = (ways[x.channel] || 0) + 1; });
    out.push('<section class="pm-panel"><h3>How they came</h3>' + Object.keys(ways).sort(function (a, b) { return ways[b] - ways[a]; }).map(function (w) {
      return '<div class="pm-row"><span>' + esc(w) + '</span><b>' + ways[w] + '</b></div>';
    }).join('') + '</section></div>');
    out.push('</div>');
    n.innerHTML = out.join('');
    layout();
    A.say(A.$('#paneNote'), p.name);
  }

  function stat(label, value, note) {
    return '<div class="pm-stat"><small>' + esc(label) + '</small><strong>' + esc(value) + '</strong><span>' + esc(note) + '</span></div>';
  }

  /* Cards above and below the line, the scene as tall as its tallest card
     needs: nothing is clipped, however long a title runs. */
  function layout() {
    var scene = S.node.querySelector('.pm-scene');
    if (!scene) return;
    var miles = [].slice.call(scene.querySelectorAll('.pm-mile'));
    var STEM = 30;
    var tallUp = 0; var tallDown = 0;
    miles.forEach(function (m) {
      var h = m.querySelector('.pm-card').offsetHeight || 170;
      if (m.getAttribute('data-up') === '1') tallUp = Math.max(tallUp, h); else tallDown = Math.max(tallDown, h);
    });
    var axis = 24 + tallUp + STEM;
    scene.style.height = (axis + STEM + tallDown + 24) + 'px';
    scene.querySelector('.pm-axis').style.top = axis + 'px';
    var more = S.node.querySelector('[data-pm-more]');
    var box = scene.parentNode;
    if (more) more.hidden = !(box.scrollWidth > box.clientWidth + 4);
    miles.forEach(function (m) {
      var up = m.getAttribute('data-up') === '1';
      var stem = m.querySelector('.pm-stem');
      var card = m.querySelector('.pm-card');
      var dot = m.querySelector('.pm-dot');
      dot.style.top = axis + 'px';
      stem.style.top = (up ? axis - STEM : axis) + 'px';
      stem.style.height = STEM + 'px';
      card.style.top = (up ? axis - STEM - (card.offsetHeight || 170) : axis + STEM) + 'px';
    });
  }

  function onClick(e) {
    if (!S.node || !S.node.contains(e.target)) return;
    var b = e.target.closest('[data-pm],[data-pm-group],[data-pm-case]');
    if (!b) return;
    if (b.hasAttribute('data-pm-case')) {
      if (S.data && S.data.canOpen) A.showCase(b.getAttribute('data-pm-case'));
      return;
    }
    if (b.hasAttribute('data-pm-group')) { S.group = b.getAttribute('data-pm-group'); paint(); return; }
    var what = b.getAttribute('data-pm');
    if (what === 'back') { if (S.back) S.back(); return; }
    if (what === 'order') { S.newest = !S.newest; paint(); return; }
    if (what === 'zoom') {
      var by = Number(b.getAttribute('data-by'));
      S.zoom = by === 0 ? 1 : Math.max(0.75, Math.min(2, S.zoom + by));
      paint();
    }
  }
  document.addEventListener('click', onClick);

  /* "Person map" on every case: everything from the person who sent it */
  var title = document.getElementById('caseTitle');
  if (title && window.MutationObserver) {
    new MutationObserver(function () {
      var ref = (title.textContent || '').trim();
      var old = document.getElementById('casePm');
      if (!/^PFA-[A-Z]{1,5}-/.test(ref)) { if (old) old.remove(); return; }
      if (!old) {
        old = document.createElement('button');
        old.type = 'button'; old.id = 'casePm'; old.className = 'ghost';
        old.textContent = 'Person map';
        old.addEventListener('click', function () {
          var r = old.getAttribute('data-ref');
          var shut = document.getElementById('caseShut');
          if (shut) shut.click();
          if (window.PFADirectory && window.PFADirectory.person) window.PFADirectory.person(r);
        });
        title.parentNode.appendChild(old);
      }
      old.setAttribute('data-ref', ref);
      old.setAttribute('aria-label', 'Person map of whoever sent ' + ref);
    }).observe(title, { childList: true, characterData: true, subtree: true });
  }

  window.PFAPersonMap = { draw: draw };
})();
