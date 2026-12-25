/* The Member map, under Members (owner, 23 Dec 2026: "can you build a member
   map. that gives a count of members. and by state and dist if possible..
   you built it for rapid-response.in").

   How many members there are, how many joined this month, and where they
   are: India's districts shaded by how many members each holds, a dot for
   each place, the busiest districts named on the map, and a ranked list by
   district or by state beside it, a few at a time. Counts only, from
   /api/admin/member-map. The shapes (assets/india-map-shapes.js, DataMeet,
   CC BY 4.0) are loaded the first time the map is opened. admin.html calls
   PFAMemberMap.pane(). */
(function () {
  'use strict';
  var A = window.PFAAdmin;
  if (!A) return;
  var esc = A.esc;

  var style = document.createElement('style');
  style.textContent = [
    '.mm{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(300px,1fr);gap:0;border:1px solid var(--line);background:#fff}',
    '.mm-map{position:relative;padding:18px 18px 12px;border-right:1px solid var(--line);background:radial-gradient(circle at 50% 46%,#eef1fb 0,#f7f8fc 52%,#fff 78%)}',
    '.mm-map svg{display:block;width:100%;height:auto;max-height:calc(100vh - 230px);overflow:visible}',
    '.mm-d{fill:#e7eaf6;stroke:#fff;stroke-width:.55;transition:fill .15s}',
    '.mm-d.k1{fill:#c4cdf1}.mm-d.k2{fill:#5aa77b}.mm-d.is-hot{fill:#2b6fd8}',
    '.mm-d:hover{fill:#9fb0ea}.mm-d.k2:hover{fill:#3f8c61}',
    '.mm-s{fill:none;stroke:#9aa3c7;stroke-width:.9;pointer-events:none}',
    '.mm-dot{fill:#3156d3;opacity:.75;pointer-events:none}.mm-dot.k2{fill:#1f7a4c}',
    '.mm-ring{fill:none;stroke:#111;stroke-width:1.6;pointer-events:none}',
    '.mm-lab{font:600 19px/1 var(--body);fill:#1d1d1d;paint-order:stroke;stroke:#fff;stroke-width:3px;stroke-linejoin:round;pointer-events:none}',
    '.mm-lab tspan.mm-n{font-weight:400;fill:#4a4a4a;font-size:16px}',
    '.mm-lead{stroke:#8a93b8;stroke-width:.8;fill:none;pointer-events:none}',
    '.mm-tip{position:absolute;z-index:3;pointer-events:none;padding:8px 11px;background:#111;color:#fff;font-size:12.5px;line-height:1.4;max-width:240px;transform:translate(-50%,calc(-100% - 12px));white-space:normal}',
    '.mm-tip b{display:block;font-weight:600}',
    '.mm-legend{display:flex;flex-wrap:wrap;align-items:center;gap:6px 16px;margin:8px 0 0;font-size:12.5px;color:#4a4a4a}',
    '.mm-legend button{display:inline-flex;align-items:center;gap:7px;min-height:32px;padding:0 10px;border:1px solid transparent;background:transparent;font:inherit;font-size:12.5px;color:inherit;cursor:pointer}',
    '.mm-legend button[aria-pressed="true"]{border-color:#c4cdf1;background:#eef1fb;color:var(--ink)}',
    '.mm-legend i{display:inline-block;width:9px;height:9px;border-radius:50%}',
    '.mm-credit{margin:6px 0 0;font-size:11px;color:var(--muted)}',
    '.mm-side{padding:22px 24px 20px;display:flex;flex-direction:column;min-width:0}',
    '.mm-k{font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}',
    '.mm-total{display:flex;align-items:baseline;gap:12px;margin:6px 0 2px}',
    '.mm-total b{font-family:var(--display);font-weight:400;font-size:54px;line-height:1;letter-spacing:-.01em}',
    '.mm-total span{font-size:13px;color:#2f7a52}',
    '.mm-sub{margin:0 0 16px;font-size:13px;color:var(--muted);line-height:1.5}',
    '.mm-bars{display:flex;align-items:flex-end;gap:4px;height:46px;margin:0 0 6px}',
    '.mm-bars span{flex:1 1 0;min-width:4px;background:#c4cdf1;position:relative}.mm-bars span.is-now{background:#2b6fd8}',
    '.mm-bars-k{display:flex;justify-content:space-between;font-size:11px;color:var(--muted);margin:0 0 18px}',
    '.mm-tabs{display:flex;gap:22px;border-bottom:1px solid var(--line);margin:0 0 4px}',
    '.mm-tabs button{padding:10px 0;border:0;border-bottom:2px solid transparent;margin-bottom:-1px;background:none;font:inherit;font-size:13.5px;color:var(--muted);cursor:pointer}',
    '.mm-tabs button[aria-selected="true"]{color:var(--ink);border-bottom-color:#1d2b6b}',
    '.mm-meta{display:flex;justify-content:space-between;margin:12px 0 4px;font-size:12.5px;color:#4a4a4a}',
    '.mm-list{list-style:none;margin:0;padding:0}',
    '.mm-row{display:grid;grid-template-columns:40px minmax(0,1fr) auto;align-items:center;gap:14px;padding:13px 4px;border-bottom:1px solid var(--line);cursor:pointer}',
    '.mm-row:hover,.mm-row.is-on{background:#f6f7fc}',
    '.mm-rank{width:36px;height:36px;border:1px solid #cfd3e3;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:12px;font-weight:600;color:#2a2a2a}',
    '.mm-row b{display:block;font-weight:500;font-size:15px;overflow-wrap:anywhere}.mm-row small{display:block;color:var(--muted);font-size:12.5px;margin-top:2px}',
    '.mm-row em{font-style:normal;font-family:var(--display);font-size:26px;line-height:1;color:#1d2b6b}',
    '.mm-pager{display:flex;align-items:center;justify-content:space-between;margin:14px 0 0}',
    '.mm-pager button{width:40px;height:36px;border:1px solid var(--line);background:#fff;font:inherit;font-size:16px;cursor:pointer;color:var(--ink)}',
    '.mm-pager button{display:inline-flex;align-items:center;justify-content:center}.mm-pager svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}',
    '.mm-pager button:disabled{opacity:.35;cursor:default}.mm-pager span{font-size:12.5px;color:#4a4a4a}',
    '.mm-find{width:100%;height:38px;margin:10px 0 2px;padding:0 12px;border:1px solid var(--line);font:inherit;font-size:13px}',
    '.mm-find:focus{outline:none;border-color:var(--ink)}',
    '.mm-more{margin:16px 0 0;font-size:12.5px}.mm-more summary{cursor:pointer;color:#4a4a4a;list-style:none}.mm-more summary::-webkit-details-marker{display:none}',
    '.mm-more p{margin:8px 0 0;color:var(--muted);line-height:1.55}',
    '@media (max-width:980px){.mm{grid-template-columns:1fr}.mm-side{order:-1;border-bottom:1px solid var(--line)}.mm-map{border-right:0}.mm-map svg{max-height:none}}',
    '@media (max-width:600px){.mm-side{padding:18px 14px}.mm-total b{font-size:44px}.mm-map{padding:10px 6px}.mm-lab,.mm-lead{display:none}}'
  ].join('');
  document.head.appendChild(style);

  var PAGE = 6;
  var M = { data: null, view: 'district', page: 0, filter: 'all', q: '', on: '', shapes: null };

  function node() { return document.querySelector('[data-pane="memmap"]'); }

  function shapes() {
    if (window.PFAIndiaMap) return Promise.resolve(window.PFAIndiaMap);
    if (M.shapes) return M.shapes;
    M.shapes = new Promise(function (ok, no) {
      var s = document.createElement('script');
      var tag = (document.querySelector('meta[name="pfa-build"]') || {}).content || '';
      s.src = 'assets/india-map-shapes.js' + (tag ? '?v=' + encodeURIComponent(tag) : '');
      s.onload = function () { if (window.PFAIndiaMap) ok(window.PFAIndiaMap); else no(new Error('The map could not be read.')); };
      s.onerror = function () { M.shapes = null; no(new Error('The map could not be loaded.')); };
      document.head.appendChild(s);
    });
    return M.shapes;
  }

  function xy(map, at) { return [(Number(at[1]) - map.lon0) * map.cos * map.k, (map.latTop - Number(at[0])) * map.k]; }
  function kOf(n) { return n >= 100 ? 2 : n > 0 ? 1 : 0; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function monthName(m) { var p = String(m || '').split('-'); return p.length === 2 ? MONTHS[+p[1] - 1] + ' ' + p[0].slice(2) : m; }

  /* which 2011 district shape each dot falls in, by the browser's own hit test */
  function assign(map, svg) {
    var paths = svg.querySelectorAll('path.mm-d');
    var counts = new Array(map.districts.length).fill(0);
    var where = new Array(map.districts.length);
    (M.data.points || []).forEach(function (p) {
      var c = xy(map, p.at);
      var hit = -1;
      for (var i = 0; i < map.districts.length && hit < 0; i += 1) {
        var b = map.districts[i].b;
        if (c[0] < b[0] || c[0] > b[2] || c[1] < b[1] || c[1] > b[3]) continue;
        var el = paths[i];
        try { if (el.isPointInFill(new DOMPoint(c[0], c[1]))) hit = i; } catch (_) { hit = i; }
      }
      p.xy = c; p.shape = hit;
      if (hit >= 0) { counts[hit] += p.n; (where[hit] = where[hit] || {})[p.district + ', ' + p.state] = ((where[hit] || {})[p.district + ', ' + p.state] || 0) + p.n; }
    });
    return { counts: counts, where: where };
  }

  function rows() {
    var d = M.data;
    var list = M.view === 'state' ? d.states.map(function (s) { return { key: s.state, name: s.state, sub: '', n: s.n }; })
      : d.districts.map(function (x) { return { key: x.state + '|' + x.district, name: x.district, sub: x.state, n: x.n }; });
    var q = M.q.trim().toLowerCase();
    if (q) list = list.filter(function (r) { return (r.name + ' ' + r.sub).toLowerCase().indexOf(q) !== -1; });
    return list;
  }

  function sideHtml() {
    var d = M.data;
    var list = rows();
    var pages = Math.max(1, Math.ceil(list.length / PAGE));
    if (M.page >= pages) M.page = pages - 1;
    var shown = list.slice(M.page * PAGE, M.page * PAGE + PAGE);
    var max = Math.max.apply(null, d.months.map(function (m) { return m.n; }).concat([1]));
    var growth = d.thisMonth ? '+' + d.thisMonth + ' this month' : '';
    return '<div class="mm-side">'
      + '<span class="mm-k">Members</span>'
      + '<div class="mm-total"><b>' + esc(String(d.total)) + '</b>' + (growth ? '<span>' + esc(growth) + '</span>' : '') + '</div>'
      + '<p class="mm-sub">' + esc(plural(d.states.filter(function (s) { return s.state !== 'State not given'; }).length, 'state', 'states')) + ', ' + esc(plural(d.districts.filter(function (x) { return x.district !== 'District not given'; }).length, 'district', 'districts')) + (d.lastMonth ? ' \u00b7 ' + esc(String(d.lastMonth)) + ' joined last month' : '') + '</p>'
      + '<div class="mm-bars" aria-label="Members who joined each month, the last twelve months">' + d.months.map(function (m, i) {
        return '<span' + (i === d.months.length - 1 ? ' class="is-now"' : '') + ' style="height:' + Math.max(3, Math.round(m.n / max * 46)) + 'px" title="' + esc(monthName(m.month) + ': ' + m.n) + '"></span>';
      }).join('') + '</div>'
      + '<div class="mm-bars-k"><span>' + esc(monthName(d.months[0].month)) + '</span><span>Joined each month</span><span>' + esc(monthName(d.months[d.months.length - 1].month)) + '</span></div>'
      + '<div class="mm-tabs" role="tablist"><button type="button" role="tab" aria-selected="' + (M.view === 'district') + '" data-mm-view="district">By district</button><button type="button" role="tab" aria-selected="' + (M.view === 'state') + '" data-mm-view="state">By state</button></div>'
      + '<input class="mm-find" type="search" data-mm-find placeholder="' + (M.view === 'state' ? 'Find a state' : 'Find a district or state') + '" aria-label="Find" value="' + esc(M.q) + '">'
      + '<div class="mm-meta"><span>' + (M.view === 'state' ? 'Members in each state' : 'Members in each district') + '</span><span>' + esc(plural(list.length, M.view === 'state' ? 'state' : 'district', M.view === 'state' ? 'states' : 'districts')) + '</span></div>'
      + '<ol class="mm-list">' + (shown.length ? shown.map(function (r, i) {
        var rank = M.page * PAGE + i + 1;
        return '<li class="mm-row' + (M.on === r.key ? ' is-on' : '') + '" data-mm-on="' + esc(r.key) + '" tabindex="0"><span class="mm-rank">' + (rank < 10 ? '0' : '') + rank + '</span><span><b>' + esc(r.name) + '</b>' + (r.sub ? '<small>' + esc(r.sub) + '</small>' : '') + '</span><em>' + esc(String(r.n)) + '</em></li>';
      }).join('') : '<li class="mm-meta">Nothing matches.</li>') + '</ol>'
      + '<div class="mm-pager"><button type="button" data-mm-page="-1" aria-label="Previous"' + (M.page === 0 ? ' disabled' : '') + '><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg></button><span>' + (list.length ? (M.page * PAGE + 1) + '-' + Math.min(list.length, M.page * PAGE + PAGE) + ' / ' + list.length : '0') + '</span><button type="button" data-mm-page="1" aria-label="Next"' + (M.page >= pages - 1 ? ' disabled' : '') + '><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button></div>'
      + '<details class="mm-more"><summary>+ How members are counted</summary><p>Every membership on the register, the same number as in Members, by the state and district given on the form. Two people who joined on one phone number are two members. On the map each is placed by their PIN code, or in the middle of their district when no PIN is known' + (d.total - d.placed ? ' (' + esc(plural(d.total - d.placed, 'member', 'members')) + ' gave neither, so are counted here but not on the map)' : '') + '. Old website members are kept apart and are not counted. Counts only: nobody can be picked out from this map.</p></details>'
      + '</div>';
  }

  function mapHtml(map) {
    return '<div class="mm-map"><svg viewBox="0 0 ' + map.w + ' ' + map.h + '" role="img" aria-label="Map of India, districts shaded by how many members each holds" data-mm-svg>'
      + '<g>' + map.districts.map(function (x, i) { return '<path class="mm-d" data-mm-d="' + i + '" d="' + x.d + '"/>'; }).join('') + '</g>'
      + '<g>' + map.states.map(function (x) { return '<path class="mm-s" d="' + x.d + '"/>'; }).join('') + '</g>'
      + '<g data-mm-dots></g><g data-mm-labels></g><g data-mm-ring></g></svg>'
      + '<div class="mm-tip" data-mm-tip hidden></div>'
      + '<div class="mm-legend"><button type="button" data-mm-filter="all" aria-pressed="' + (M.filter === 'all') + '">All districts</button>'
      + '<button type="button" data-mm-filter="k1" aria-pressed="' + (M.filter === 'k1') + '"><i style="background:#3156d3"></i>1-99 members</button>'
      + '<button type="button" data-mm-filter="k2" aria-pressed="' + (M.filter === 'k2') + '"><i style="background:#1f7a4c"></i>100+ members</button>'
      + '<span><i style="background:#e7eaf6;border:1px solid #c9cde0"></i>&nbsp; None yet</span></div>'
      + '<p class="mm-credit">' + esc(map.credit) + '. Districts drawn as in the 2011 census.</p></div>';
  }

  function decorate(map, svg) {
    var hit = assign(map, svg);
    M.hit = hit;
    var paths = svg.querySelectorAll('path.mm-d');
    hit.counts.forEach(function (n, i) {
      var k = kOf(n);
      paths[i].setAttribute('class', 'mm-d' + (k ? ' k' + k : ''));
      paths[i].style.opacity = M.filter !== 'all' && 'k' + k !== M.filter ? '.45' : '';
    });
    var dots = svg.querySelector('[data-mm-dots]');
    dots.innerHTML = (M.data.points || []).filter(function (p) { var k = kOf(p.shape >= 0 ? hit.counts[p.shape] : p.n); return M.filter === 'all' || 'k' + k === M.filter; }).map(function (p) {
      var r = Math.min(5, 1.4 + Math.sqrt(p.n) * 0.55);
      return '<circle class="mm-dot' + (p.n >= 100 ? ' k2' : '') + '" cx="' + p.xy[0].toFixed(1) + '" cy="' + p.xy[1].toFixed(1) + '" r="' + r.toFixed(1) + '"/>';
    }).join('');
    labels(map, svg);
    ring(map, svg);
  }

  /* the busiest districts named on the map, beside it, with a line in */
  function labels(map, svg) {
    var g = svg.querySelector('[data-mm-labels]');
    var top = M.data.districts.filter(function (d) { return d.district !== 'District not given'; }).slice(0, 6);
    var used = [];
    g.innerHTML = top.map(function (d) {
      var pts = (M.data.points || []).filter(function (p) { return p.district === d.district && p.state === d.state; });
      if (!pts.length) return '';
      var sx = 0; var sy = 0; var n = 0;
      pts.forEach(function (p) { sx += p.xy[0] * p.n; sy += p.xy[1] * p.n; n += p.n; });
      var x = sx / n; var y = sy / n;
      var left = x < map.w * 0.42;
      var lx = left ? Math.max(150, x - 120) : Math.min(map.w - 150, x + 120);
      var ly = y;
      used.forEach(function (u) { if (Math.abs(u - ly) < 46) ly = u + 46; });
      used.push(ly);
      var anchor = left ? 'end' : 'start';
      var tx = left ? lx - 4 : lx + 4;
      return '<path class="mm-lead" d="M' + x.toFixed(1) + ' ' + y.toFixed(1) + 'L' + lx.toFixed(1) + ' ' + ly.toFixed(1) + '"/>'
        + '<text class="mm-lab" text-anchor="' + anchor + '" x="' + tx.toFixed(1) + '" y="' + (ly - 4).toFixed(1) + '">' + esc(d.district) + '<tspan class="mm-n" x="' + tx.toFixed(1) + '" dy="17">' + esc(plural(d.n, 'member', 'members')) + '</tspan></text>';
    }).join('');
  }

  /* the place chosen in the list, ringed on the map */
  function ring(map, svg) {
    var g = svg.querySelector('[data-mm-ring]');
    if (!M.on) { g.innerHTML = ''; return; }
    var parts = M.on.split('|');
    var pts = (M.data.points || []).filter(function (p) { return parts.length === 2 ? (p.state === parts[0] && p.district === parts[1]) : p.state === parts[0]; });
    g.innerHTML = pts.map(function (p) { return '<circle class="mm-ring" cx="' + p.xy[0].toFixed(1) + '" cy="' + p.xy[1].toFixed(1) + '" r="' + (Math.min(5, 1.4 + Math.sqrt(p.n) * 0.55) + 4).toFixed(1) + '"/>'; }).join('');
  }

  function paint() {
    var n = node(); if (!n || !M.data) return;
    shapes().then(function (map) {
      n.innerHTML = '<div class="mm">' + mapHtml(map) + sideHtml() + '</div>';
      decorate(map, n.querySelector('[data-mm-svg]'));
    }).catch(function (e) {
      n.innerHTML = '<div class="mm" style="grid-template-columns:1fr">' + sideHtml() + '</div><p class="mm-credit">' + esc((e && e.message) || 'The map could not be loaded.') + ' The counts are all here.</p>';
    });
  }

  function paintSide() {
    var n = node(); if (!n) return;
    var side = n.querySelector('.mm-side');
    if (!side) return paint();
    var focus = document.activeElement && document.activeElement.hasAttribute && document.activeElement.hasAttribute('data-mm-find');
    side.outerHTML = sideHtml();
    if (focus) { var f = n.querySelector('[data-mm-find]'); if (f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); } }
    var svg = n.querySelector('[data-mm-svg]');
    if (svg && window.PFAIndiaMap) ring(window.PFAIndiaMap, svg);
  }

  function pane() {
    var n = node(); if (!n) return;
    n.innerHTML = '<div class="loading">Counting the members\u2026</div>';
    Promise.all([A.api('/api/admin/member-map'), shapes().catch(function () { return null; })]).then(function (r) {
      M.data = r[0]; paint();
    }).catch(function (e) {
      n.innerHTML = '<div class="empty"><b>Nothing to show</b>' + esc(e && e.denied ? 'Your account does not include Members. A super admin can add it under Admins & audit.' : (e && e.message) || 'The members could not be counted.') + '</div>';
    });
  }

  document.addEventListener('click', function (ev) {
    var n = node(); if (!n || !n.contains(ev.target)) return;
    var t = ev.target.closest('[data-mm-view],[data-mm-page],[data-mm-on],[data-mm-filter]');
    if (!t) return;
    if (t.hasAttribute('data-mm-view')) { M.view = t.getAttribute('data-mm-view'); M.page = 0; M.q = ''; M.on = ''; paintSide(); return; }
    if (t.hasAttribute('data-mm-page')) { M.page += Number(t.getAttribute('data-mm-page')); if (M.page < 0) M.page = 0; paintSide(); return; }
    if (t.hasAttribute('data-mm-on')) { var k = t.getAttribute('data-mm-on'); M.on = M.on === k ? '' : k; paintSide(); return; }
    if (t.hasAttribute('data-mm-filter')) { M.filter = t.getAttribute('data-mm-filter'); paint(); }
  });
  document.addEventListener('keydown', function (ev) {
    var t = ev.target;
    if ((ev.key === 'Enter' || ev.key === ' ') && t && t.hasAttribute && t.hasAttribute('data-mm-on') && node() && node().contains(t)) { ev.preventDefault(); t.click(); }
  });
  document.addEventListener('input', function (ev) {
    var t = ev.target;
    if (t && t.hasAttribute && t.hasAttribute('data-mm-find') && node() && node().contains(t)) { M.q = t.value; M.page = 0; paintSide(); }
  });

  /* what a district or a dot holds, as the pointer moves */
  document.addEventListener('mousemove', function (ev) {
    var n = node(); if (!n || !M.hit) return;
    var tip = n.querySelector('[data-mm-tip]'); if (!tip) return;
    var d = ev.target && ev.target.closest ? ev.target.closest('[data-mm-d]') : null;
    if (!d || !n.contains(d)) { tip.hidden = true; return; }
    var i = +d.getAttribute('data-mm-d');
    var map = window.PFAIndiaMap;
    var count = M.hit.counts[i] || 0;
    var names = Object.keys(M.hit.where[i] || {}).sort(function (a, b) { return M.hit.where[i][b] - M.hit.where[i][a]; });
    var box = n.querySelector('.mm-map').getBoundingClientRect();
    /* the area is a 2011 district: what it holds, by the districts members gave */
    tip.innerHTML = count
      ? '<b>' + esc(plural(count, 'member', 'members') + ' in this area') + '</b>' + names.slice(0, 3).map(function (nm) { return esc(nm + ': ' + M.hit.where[i][nm]); }).join('<br>') + (names.length > 3 ? '<br>' + esc('and ' + (names.length - 3) + ' more') : '')
      : '<b>' + esc(map.districts[i].n + ', ' + map.districts[i].s) + '</b>No members yet';
    tip.style.left = (ev.clientX - box.left) + 'px';
    tip.style.top = (ev.clientY - box.top) + 'px';
    tip.hidden = false;
  });

  window.PFAMemberMap = { pane: pane };
}());
