/* Ask Claude: Claude inside the admin panel (owner, 23 Dec 2026: "have a
   full blown UI to converse like the grok one. feature to be avail to all
   users and the response should be limited to only what they are permitted
   to find out").

   A side list of one's own chats (new chat, find a chat, rename, delete),
   a greeting with one wide composer and a few things to ask when a chat is
   empty, and the conversation once it starts: questions on the right,
   Claude's answers in full width, what Claude looked at under a + expander,
   copy and ask again. Record numbers in an answer open the record. Claude
   reads only through /api/admin/claude (lib/admin-claude.js), which can see
   only what this person's sections allow. admin.html calls PFAClaude.pane(). */
(function () {
  'use strict';
  var A = window.PFAAdmin;
  if (!A) return;
  var esc = A.esc;

  var css = [
    '.pane[data-pane="claude"]{padding:0!important}',
    '.cl{display:grid;grid-template-columns:268px minmax(0,1fr);height:var(--cl-h,calc(100vh - 120px));min-height:520px;background:#f8f7f5;border-top:1px solid var(--line);font-family:var(--body);color:var(--ink)}',
    '.cl.is-shut{grid-template-columns:0 minmax(0,1fr)}',
    '.cl-side{display:flex;flex-direction:column;min-width:0;overflow:hidden;border-right:1px solid var(--line);background:#f8f7f5}',
    '.cl.is-shut .cl-side{border-right:0}',
    '.cl-top{display:flex;align-items:center;gap:6px;padding:14px 14px 10px}',
    '.cl-icon{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;border:0;border-radius:10px;background:transparent;color:#3a3a3a;cursor:pointer;flex:0 0 auto}',
    '.cl-icon[hidden]{display:none}.cl-icon:hover{background:#ecebe8}.cl-icon:focus-visible{outline:2px solid var(--accent);outline-offset:1px}',
    '.cl-icon svg{width:20px;height:20px;stroke:currentColor;fill:none;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}',
    '.cl-new{display:flex;align-items:center;gap:10px;margin:4px 14px 10px;padding:12px 14px;border:1px solid var(--line);border-radius:14px;background:#fff;font:inherit;font-size:14px;color:var(--ink);cursor:pointer;text-align:left}',
    '.cl-new:hover{border-color:#cfcdc9}.cl-new i{display:inline-flex;width:22px;height:22px;border-radius:50%;background:#2b6fd8;color:#fff;align-items:center;justify-content:center;font-style:normal;font-size:17px;line-height:1}',
    '.cl-find{margin:0 14px 10px;position:relative}.cl-find input{width:100%;height:38px;padding:0 12px;border:1px solid var(--line);border-radius:10px;background:#fff;font:inherit;font-size:13px;color:var(--ink)}',
    '.cl-find input:focus{outline:none;border-color:#9a9894}',
    '.cl-list{flex:1 1 auto;overflow:auto;padding:4px 8px 12px}',
    '.cl-group{margin:14px 8px 6px;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}',
    '.cl-item{position:relative;display:flex;align-items:center;border-radius:10px}',
    '.cl-item>button.cl-open{flex:1 1 auto;min-width:0;padding:9px 10px;border:0;background:transparent;font:inherit;font-size:13.5px;color:#2a2a2a;text-align:left;cursor:pointer;border-radius:10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.cl-item:hover,.cl-item.is-on{background:#ecebe8}.cl-item.is-on>button.cl-open{font-weight:600}',
    '.cl-item .cl-more{width:30px;height:30px;opacity:0}.cl-item:hover .cl-more,.cl-item.is-on .cl-more,.cl-item .cl-more:focus-visible{opacity:1}',
    '.cl-menu{position:absolute;right:6px;top:36px;z-index:5;min-width:150px;padding:6px;border:1px solid var(--line);border-radius:12px;background:#fff;box-shadow:0 10px 30px rgba(0,0,0,.12)}',
    '.cl-menu button{display:block;width:100%;padding:9px 10px;border:0;border-radius:8px;background:transparent;font:inherit;font-size:13px;text-align:left;cursor:pointer;color:var(--ink)}',
    '.cl-menu button:hover{background:#f1f0ee}.cl-menu .cl-del{color:#b3261e}',
    '.cl-none{margin:10px 12px;font-size:13px;color:var(--muted);line-height:1.5}',
    '.cl-cost{color:var(--muted);font-size:13px;padding:6px 8px;align-self:center}',
    '.cl-limit{border:0;background:none;padding:4px 0 4px 6px;font:inherit;color:var(--ink);text-decoration:underline;text-underline-offset:2px;cursor:pointer}',
    '.cl-foot{border-top:1px solid var(--line);padding:12px 14px;display:flex;align-items:center;gap:10px;font-size:13px}',
    '.cl-avatar{width:30px;height:30px;border-radius:50%;background:#5b4636;color:#fff;display:inline-flex;align-items:center;justify-content:center;font-size:13px;font-weight:600;flex:0 0 auto}',
    '.cl-who{min-width:0}.cl-who b{display:block;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.cl-who small{display:block;color:var(--muted);font-size:11.5px;line-height:1.4}',
    '.cl-main{position:relative;display:flex;flex-direction:column;min-width:0;min-height:0}',
    '.cl-bar{display:flex;align-items:center;gap:8px;padding:12px 18px;min-height:60px}',
    '.cl-bar .cl-title{flex:1 1 auto;min-width:0;font-size:14px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.cl-badge{display:inline-flex;align-items:center;gap:7px;font-size:13px;color:#4a4a4a;white-space:nowrap}.cl-badge svg{width:16px;height:16px;stroke:currentColor;fill:none;stroke-width:1.7}',
    '.cl-scroll{flex:1 1 auto;overflow:auto;min-height:0}',
    '.cl-home{min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px 20px 60px}',
    '.cl-home h2{margin:0 0 28px;font-family:var(--body);font-weight:500;font-size:clamp(24px,3vw,32px);letter-spacing:-.01em;text-align:center;color:#1d1d1d}',
    '.cl-home .cl-box{width:min(760px,100%)}',
    '.cl-tips{width:min(760px,100%);margin:22px 0 0;padding:0 8px}',
    '.cl-tips button{display:flex;align-items:center;gap:14px;width:100%;padding:11px 10px;border:0;border-radius:10px;background:transparent;font:inherit;font-size:15px;color:#4a4a4a;text-align:left;cursor:pointer}',
    '.cl-tips button:hover{background:#efeeeb;color:var(--ink)}.cl-tips svg{width:20px;height:20px;stroke:#5a5a5a;fill:none;stroke-width:1.6;flex:0 0 auto}',
    '.cl-note{margin:16px 0 0;font-size:12px;color:var(--muted);text-align:center;line-height:1.5;padding:0 10px}',
    '.cl-box{position:relative;display:flex;align-items:flex-end;gap:8px;padding:10px 10px 10px 18px;border:1px solid #dedcd8;border-radius:30px;background:#fff;box-shadow:0 6px 24px rgba(0,0,0,.06)}',
    '.cl-box:focus-within{border-color:#bdbab5}',
    '.cl-box textarea{flex:1 1 auto;min-width:0;min-height:40px;max-height:220px;padding:9px 0;border:0;resize:none;background:transparent;font:inherit;font-size:15px;line-height:1.5;color:var(--ink)}',
    '.cl-box textarea:focus{outline:none}.cl-box textarea::placeholder{color:#8a8884}',
    '.cl-model{position:relative;flex:0 0 auto}',
    '.cl-model>button{display:inline-flex;align-items:center;gap:6px;height:40px;padding:0 12px;border:0;border-radius:20px;background:transparent;font:inherit;font-size:14px;color:#2a2a2a;cursor:pointer}',
    '.cl-model>button:hover{background:#f1f0ee}.cl-model>button svg{width:14px;height:14px;stroke:currentColor;fill:none;stroke-width:2}',
    '.cl-models{position:absolute;right:0;bottom:48px;z-index:6;width:250px;padding:6px;border:1px solid var(--line);border-radius:14px;background:#fff;box-shadow:0 12px 32px rgba(0,0,0,.14)}',
    '.cl-models button{display:block;width:100%;padding:10px 12px;border:0;border-radius:10px;background:transparent;font:inherit;text-align:left;cursor:pointer;color:var(--ink)}',
    '.cl-models button:hover,.cl-models button[aria-checked="true"]{background:#f1f0ee}.cl-models b{display:block;font-size:14px;font-weight:600}.cl-models small{display:block;font-size:12px;color:var(--muted);margin-top:2px}',
    '.cl-send{flex:0 0 auto;width:40px;height:40px;border:0;border-radius:50%;background:#1d1d1d;color:#fff;display:inline-flex;align-items:center;justify-content:center;cursor:pointer}',
    '.cl-send:disabled{background:#d9d7d3;cursor:default}.cl-send svg{width:18px;height:18px;stroke:currentColor;fill:none;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}',
    '.cl-send.is-stop svg{fill:currentColor;stroke:none;width:13px;height:13px}',
    '.cl-thread{width:min(780px,100%);margin:0 auto;padding:12px 20px 30px}',
    '.cl-me{display:flex;justify-content:flex-end;margin:22px 0 6px}',
    '.cl-me div{max-width:78%;padding:11px 16px;border-radius:20px;background:#ecebe8;font-size:15px;line-height:1.55;white-space:pre-wrap;overflow-wrap:anywhere}',
    '.cl-ans{margin:14px 0 8px;font-size:15px;line-height:1.65;color:#1d1d1d;overflow-wrap:anywhere}',
    '.cl-ans p{margin:0 0 12px}.cl-ans ul,.cl-ans ol{margin:0 0 12px;padding-left:22px}.cl-ans li{margin:3px 0}',
    '.cl-ans h4,.cl-ans h5{margin:18px 0 8px;font-size:15px;font-weight:700}.cl-ans h5{font-size:14px}',
    '.cl-ans code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px;background:#efeeeb;padding:1px 5px;border-radius:5px}',
    '.cl-ans pre{margin:0 0 12px;padding:12px 14px;background:#f1f0ee;border-radius:12px;overflow:auto}.cl-ans pre code{background:none;padding:0}',
    '.cl-ans .cl-tw{overflow:auto;margin:0 0 12px;border:1px solid var(--line);border-radius:12px;background:#fff}',
    '.cl-ans table{border-collapse:collapse;width:100%;font-size:13.5px}.cl-ans th,.cl-ans td{padding:8px 12px;border-bottom:1px solid #eeece9;text-align:left;vertical-align:top}.cl-ans th{font-weight:600;background:#faf9f7}.cl-ans tr:last-child td{border-bottom:0}',
    '.cl-ans a{color:#1a57c8}.cl-ans a.cl-ref{font-weight:600;text-decoration:none;border-bottom:1px solid rgba(26,87,200,.35);cursor:pointer}',
    '.cl-ans>:last-child{margin-bottom:0}',
    '.cl-err{margin:14px 0 8px;padding:12px 14px;border:1px solid #f0c9c5;border-radius:12px;background:#fdf3f2;color:#7a1d16;font-size:14px;line-height:1.5}',
    '.cl-stopped{margin:12px 0 6px;font-size:13px;color:var(--muted)}',
    '.cl-acts{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin:4px 0 6px}',
    '.cl-acts button{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 10px;border:0;border-radius:8px;background:transparent;font:inherit;font-size:12.5px;color:#5a5a5a;cursor:pointer}',
    '.cl-acts button:hover{background:#ecebe8;color:var(--ink)}.cl-acts svg{width:15px;height:15px;stroke:currentColor;fill:none;stroke-width:1.8}',
    '.cl-steps{flex:1 0 100%;margin:2px 0 6px 10px;padding:0 0 0 14px;border-left:2px solid var(--line);font-size:12.5px;color:#5a5a5a;line-height:1.6;list-style:none}',
    '.cl-steps li.is-no{color:#9a3b33}',
    '.cl-think{display:flex;align-items:center;gap:10px;margin:16px 0;font-size:14px;color:#5a5a5a}',
    '.cl-dots{display:inline-flex;gap:4px}.cl-dots i{width:7px;height:7px;border-radius:50%;background:#9a9894;animation:clp 1.2s infinite ease-in-out}.cl-dots i:nth-child(2){animation-delay:.15s}.cl-dots i:nth-child(3){animation-delay:.3s}',
    '@keyframes clp{0%,80%,100%{opacity:.25;transform:translateY(0)}40%{opacity:1;transform:translateY(-3px)}}',
    '@media (prefers-reduced-motion:reduce){.cl-dots i{animation:none;opacity:.6}}',
    '.cl-dock{padding:10px 20px 16px;background:linear-gradient(rgba(248,247,245,0),#f8f7f5 30%)}.cl-dock .cl-box{width:min(780px,100%);margin:0 auto}',
    '.cl-dock .cl-note{margin-top:8px}',
    '.cl-off{max-width:560px;margin:0 auto;padding:16px 18px;border:1px solid var(--line);border-radius:14px;background:#fff;font-size:14px;line-height:1.55}',
    '.cl-scrim{display:none}',
    '@media (max-width:820px){.cl{grid-template-columns:minmax(0,1fr)}.cl-side{position:absolute;left:0;top:0;bottom:0;width:min(300px,86vw);z-index:20;transform:translateX(-105%);transition:transform .2s;visibility:hidden}.cl.is-open .cl-side{transform:none;visibility:visible;box-shadow:0 0 40px rgba(0,0,0,.2)}.cl.is-open .cl-scrim{display:block;position:absolute;inset:0;z-index:15;background:rgba(0,0,0,.25)}.cl{position:relative}.cl-me div{max-width:88%}.cl-thread{padding:8px 14px 24px}.cl-dock{padding:8px 10px 12px}.cl-box{padding-left:14px}.cl-home h2{margin-bottom:20px}}'
  ].join('');
  var styleNode = document.createElement('style');
  styleNode.textContent = css;
  document.head.appendChild(styleNode);

  var ICON = {
    side: '<svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M9 4.5v15"/></svg>',
    find: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/></svg>',
    dots: '<svg viewBox="0 0 24 24"><circle cx="5.5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="18.5" cy="12" r="1.2"/></svg>',
    down: '<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>',
    send: '<svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
    stop: '<svg viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>',
    copy: '<svg viewBox="0 0 24 24"><rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M5.5 15.5h-1a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/></svg>',
    again: '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 5v6h-6"/></svg>',
    lock: '<svg viewBox="0 0 24 24"><rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/></svg>',
    inbox: '<svg viewBox="0 0 24 24"><path d="M4 13.5 6.5 5h11L20 13.5V19H4z"/><path d="M4 13.5h5a3 3 0 0 0 6 0h5"/></svg>',
    chart: '<svg viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
    people: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14a6.5 6.5 0 0 1 3.5 6"/></svg>',
    rupee: '<svg viewBox="0 0 24 24"><path d="M6 4h12M6 9h12M6 4h3a5 5 0 0 1 0 10H6l9 7"/></svg>',
    paw: '<svg viewBox="0 0 24 24"><circle cx="6" cy="10" r="1.8"/><circle cx="10" cy="6" r="1.8"/><circle cx="14" cy="6" r="1.8"/><circle cx="18" cy="10" r="1.8"/><path d="M12 11c-3 0-5.5 4-5.5 6.2 0 1.6 1.4 2.3 2.8 2l2.7-.7 2.7.7c1.4.3 2.8-.4 2.8-2C17.5 15 15 11 12 11z"/></svg>'
  };

  var S = { boot: null, chat: null, busy: false, model: '', steps: [], find: '', menu: '', shut: false, stopAsked: false, error: '' };

  function node() { return document.querySelector('[data-pane="claude"]'); }
  function api(body) { return A.api('/api/admin/claude', body ? { method: 'POST', body: body } : null); }

  /* ---- the answer, as safe markup ---------------------------------------- */

  function inline(text) {
    var codes = [];
    var t = String(text).replace(/`([^`\n]+)`/g, function (m, c) { codes.push(c); return '\u0000' + (codes.length - 1) + '\u0000'; });
    t = esc(t);
    t = t.replace(/\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]{1,500})\)/g, function (m, label, href) {
      return '<a href="' + href.replace(/"/g, '%22') + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
    });
    t = t.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, '$1<i>$2</i>');
    /* record numbers open the record; never inside a link already made */
    t = t.replace(/(<a [^>]*>[\s\S]*?<\/a>)|\bPFA-[A-Z]{1,5}-\d{4}-\d{4,8}\b/g, function (m, link) { return link || '<a class="cl-ref" href="#" data-cl-ref="' + m + '">' + m + '</a>'; });
    return t.replace(/\u0000(\d+)\u0000/g, function (m, n) { return '<code>' + esc(codes[+n]) + '</code>'; });
  }
  function cells(line) { return line.trim().replace(/^\||\|$/g, '').split('|').map(function (c) { return c.trim(); }); }
  function markup(src) {
    var lines = String(src || '').replace(/\r/g, '').split('\n');
    var out = []; var i = 0;
    while (i < lines.length) {
      var l = lines[i];
      if (/^```/.test(l)) {
        var code = []; i += 1;
        while (i < lines.length && !/^```/.test(lines[i])) { code.push(lines[i]); i += 1; }
        i += 1; out.push('<pre><code>' + esc(code.join('\n')) + '</code></pre>'); continue;
      }
      if (/^\s*\|.*\|\s*$/.test(l) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
        var head = cells(l); i += 2; var rows = [];
        while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { rows.push(cells(lines[i])); i += 1; }
        out.push('<div class="cl-tw"><table><thead><tr>' + head.map(function (h) { return '<th>' + inline(h) + '</th>'; }).join('') + '</tr></thead><tbody>'
          + rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td>' + inline(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>');
        continue;
      }
      var h = /^(#{1,6})\s+(.*)$/.exec(l);
      if (h) { out.push(h[1].length <= 2 ? '<h4>' + inline(h[2]) + '</h4>' : '<h5>' + inline(h[2]) + '</h5>'); i += 1; continue; }
      if (/^\s*([-*•]|\d+[.)])\s+/.test(l)) {
        var ordered = /^\s*\d+[.)]\s+/.test(l); var items = [];
        while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) { items.push(lines[i].replace(/^\s*([-*•]|\d+[.)])\s+/, '')); i += 1; }
        out.push((ordered ? '<ol>' : '<ul>') + items.map(function (x) { return '<li>' + inline(x) + '</li>'; }).join('') + (ordered ? '</ol>' : '</ul>'));
        continue;
      }
      if (!l.trim()) { i += 1; continue; }
      var para = [];
      while (i < lines.length && lines[i].trim() && !/^```|^#{1,6}\s|^\s*([-*•]|\d+[.)])\s+/.test(lines[i]) && !/^\s*\|.*\|\s*$/.test(lines[i])) { para.push(lines[i]); i += 1; }
      out.push('<p>' + para.map(inline).join('<br>') + '</p>');
    }
    return out.join('');
  }

  /* ---- drawing ----------------------------------------------------------- */

  function fit() {
    var n = node(); if (!n) return;
    var box = n.querySelector('.cl'); if (!box) return;
    var top = box.getBoundingClientRect().top + window.scrollY;
    box.style.setProperty('--cl-h', Math.max(520, window.innerHeight - Math.max(0, top - window.scrollY) - 1) + 'px');
  }

  function firstName() {
    var me = (S.boot && S.boot.me) || {};
    var n = String(me.name || '').trim().split(/\s+/)[0];
    return n || String(me.email || '').split('@')[0] || '';
  }
  function modelOf(key) { return ((S.boot && S.boot.models) || []).filter(function (m) { return m.key === key; })[0] || { key: key, label: key }; }

  function groupOf(iso) {
    var t = Date.parse(iso || ''); if (!t) return 'Earlier';
    var day = function (ms) { var d = new Date(ms + 330 * 60000); return d.toISOString().slice(0, 10); };
    var today = day(Date.now());
    if (day(t) === today) return 'Today';
    if (day(t) === day(Date.now() - 864e5)) return 'Yesterday';
    if (Date.now() - t < 7 * 864e5) return 'This week';
    return 'Earlier';
  }

  function sideHtml() {
    var me = (S.boot && S.boot.me) || {};
    var chats = ((S.boot && S.boot.chats) || []).filter(function (c) { return !S.find || c.title.toLowerCase().indexOf(S.find.toLowerCase()) !== -1; });
    var groups = []; var last = '';
    chats.forEach(function (c) {
      var g = groupOf(c.updatedAt);
      if (g !== last) { groups.push('<div class="cl-group">' + esc(g) + '</div>'); last = g; }
      var on = S.chat && S.chat.id === c.id;
      groups.push('<div class="cl-item' + (on ? ' is-on' : '') + '"><button type="button" class="cl-open" data-cl-open="' + esc(c.id) + '" title="' + esc(c.title) + '">' + esc(c.title) + '</button>'
        + '<button type="button" class="cl-icon cl-more" data-cl-menu="' + esc(c.id) + '" aria-label="More for this chat" aria-expanded="' + (S.menu === c.id) + '">' + ICON.dots + '</button>'
        + (S.menu === c.id ? '<div class="cl-menu" role="menu"><button type="button" role="menuitem" data-cl-rename="' + esc(c.id) + '">Rename</button><button type="button" role="menuitem" class="cl-del" data-cl-delete="' + esc(c.id) + '">Delete</button></div>' : '')
        + '</div>');
    });
    var usage = S.boot && S.boot.usage ? '<small>This month: \u20b9' + esc(Number(S.boot.usage.rupees || 0).toFixed(2)) + '</small><small>Monthly limit \u20b9' + esc(String(S.boot.usage.capRupees)) + ' <button type="button" class="cl-limit" data-cl-limit>Change</button></small>' : '<small>Your chats are yours alone</small>';
    return '<aside class="cl-side" aria-label="Your chats">'
      + '<div class="cl-top"><button type="button" class="cl-icon" data-cl-side aria-label="Hide the chat list">' + ICON.side + '</button><button type="button" class="cl-icon" data-cl-findbtn aria-label="Find a chat">' + ICON.find + '</button></div>'
      + '<button type="button" class="cl-new" data-cl-new><i aria-hidden="true">+</i>New chat</button>'
      + (S.findOpen ? '<div class="cl-find"><input type="search" data-cl-find placeholder="Find a chat" aria-label="Find a chat" value="' + esc(S.find) + '"></div>' : '')
      + '<div class="cl-list">' + (groups.length ? groups.join('') : '<p class="cl-none">' + (S.find ? 'No chat has that in its name.' : 'Your chats will be listed here.') + '</p>') + '</div>'
      + '<div class="cl-foot"><span class="cl-avatar" aria-hidden="true">' + esc((firstName()[0] || 'A').toUpperCase()) + '</span><span class="cl-who"><b>' + esc(me.name || me.email || 'You') + '</b>' + usage + '</span></div>'
      + '</aside>';
  }

  function composer(where) {
    var m = modelOf(S.model);
    return '<form class="cl-box" data-cl-form="' + where + '">'
      + '<textarea rows="1" data-cl-q placeholder="' + (window.innerWidth <= 560 ? 'Ask PFA' : 'Ask about cases, members, payments, anything in the panel') + '" aria-label="Ask PFA"></textarea>'
      + '<span class="cl-model"><button type="button" data-cl-modelbtn aria-haspopup="true" aria-expanded="' + Boolean(S.modelOpen) + '">' + esc(m.label) + ICON.down + '</button>'
      + (S.modelOpen ? '<span class="cl-models" role="menu">' + ((S.boot && S.boot.models) || []).map(function (x) {
        return '<button type="button" role="menuitemradio" aria-checked="' + (x.key === S.model) + '" data-cl-model="' + esc(x.key) + '"><b>' + esc(x.label) + '</b><small>' + esc(x.blurb || '') + '</small></button>';
      }).join('') + '</span>' : '') + '</span>'
      + (S.busy
        ? '<button type="button" class="cl-send is-stop" data-cl-stop aria-label="Stop">' + ICON.stop + '</button>'
        : '<button type="submit" class="cl-send" data-cl-send aria-label="Send" disabled>' + ICON.send + '</button>')
      + '</form>';
  }

  var NOTE = 'The assistant sees only what your account can open, and cannot change anything. Every question is kept in the audit log.';

  /* only what this person's account can answer */
  function tips() {
    var me = (S.boot && S.boot.me) || {};
    var can = function (t) { return me.role === 'super' || (me.modules || []).indexOf(t.needs) !== -1; };
    var list = [
      { icon: 'inbox', needs: 'submissions', q: 'What came in today, and what is still waiting?' },
      { icon: 'paw', needs: 'submissions', q: 'How many cruelty reports came in this week, by state?' },
      { icon: 'people', needs: 'membership', q: 'How many people became members this month, and from which states?' },
      { icon: 'rupee', needs: 'payments', q: 'What were donations and payments this month?' },
      { icon: 'chart', needs: 'analytics', q: 'How many people visited the website in the last 7 days, and which pages?' }
    ].filter(can).slice(0, 4);
    if (!list.length) list = [{ icon: 'inbox', q: 'What can you help me find in the panel?' }];
    return '<div class="cl-tips">' + list.map(function (t) { return '<button type="button" data-cl-tip="' + esc(t.q) + '">' + ICON[t.icon] + '<span>' + esc(t.q) + '</span></button>'; }).join('') + '</div>';
  }

  function stepsHtml(steps, id) {
    if (!steps || !steps.length) return '';
    var open = S.openSteps === id;
    return '<button type="button" data-cl-steps="' + esc(id) + '" aria-expanded="' + open + '">' + (open ? '-' : '+') + ' Looked at ' + steps.length + (steps.length === 1 ? ' thing' : ' things') + '</button>'
      + (open ? '<ul class="cl-steps">' + steps.map(function (s) { return '<li' + (/^Not on your account/.test(s) ? ' class="is-no"' : '') + '>' + esc(s) + '</li>'; }).join('') + '</ul>' : '');
  }

  function threadHtml() {
    var turns = (S.chat && S.chat.turns) || [];
    var lastClaude = -1; turns.forEach(function (t, n) { if (t.who === 'claude') lastClaude = n; });
    var out = turns.map(function (t, n) {
      if (t.who === 'me') return '<div class="cl-me"><div>' + esc(t.text) + '</div></div>';
      var id = 's' + n;
      var acts = '';
      if (t.error) return '<div class="cl-err" role="alert">' + esc(t.error) + '</div><div class="cl-acts">' + (n === lastClaude && !S.busy ? '<button type="button" data-cl-again>' + ICON.again + 'Ask again</button>' : '') + '</div>';
      if (t.stopped) return '<p class="cl-stopped">Stopped.</p><div class="cl-acts">' + (n === lastClaude && !S.busy ? '<button type="button" data-cl-again>' + ICON.again + 'Ask again</button>' : '') + '</div>';
      acts = '<div class="cl-acts"><button type="button" data-cl-copy="' + n + '">' + ICON.copy + 'Copy</button>'
        + (n === lastClaude && !S.busy ? '<button type="button" data-cl-again>' + ICON.again + 'Ask again</button>' : '')
        + stepsHtml(t.steps, id)
        /* what this answer cost, for super administrators */
        + (S.boot && S.boot.usage && t.paise ? '<span class="cl-cost">' + (t.paise < 100 ? Math.max(1, Math.round(t.paise)) + ' paise' : '\u20b9' + (t.paise / 100).toFixed(2)) + '</span>' : '') + '</div>';
      return '<div class="cl-ans">' + markup(t.text) + '</div>' + acts;
    }).join('');
    if (S.busy) {
      var now = S.steps.length ? S.steps[S.steps.length - 1] : (S.stopAsked ? 'Stopping' : 'Thinking');
      out += '<div class="cl-think" role="status" aria-live="polite"><span class="cl-dots" aria-hidden="true"><i></i><i></i><i></i></span><span>' + esc(now) + '</span></div>';
    }
    if (S.error) out += '<div class="cl-err" role="alert">' + esc(S.error) + '</div>';
    return '<div class="cl-thread" aria-live="polite">' + out + '</div>';
  }

  function paint(keepFocus) {
    var n = node(); if (!n) return;
    var typed = ''; var hadFocus = false;
    var ta = n.querySelector('[data-cl-q]');
    if (ta) { typed = ta.value; hadFocus = document.activeElement === ta; }
    var started = S.chat && (S.chat.turns || []).length;
    var off = S.boot && !S.boot.configured;
    var main = '<main class="cl-main">'
      + '<div class="cl-bar"><button type="button" class="cl-icon" data-cl-side aria-label="Show the chat list"' + (S.shut || window.innerWidth <= 820 ? '' : ' hidden') + '>' + ICON.side + '</button>'
      + '<span class="cl-title">' + (started ? esc(S.chat.title) : '') + '</span><span class="cl-badge">' + ICON.lock + 'Only what your account can open</span></div>'
      + '<div class="cl-scroll" data-cl-scroll>'
      + (started ? threadHtml() : '<div class="cl-home"><h2>' + esc(firstName() ? 'What\u2019s on the agenda today, ' + firstName() + '?' : 'What\u2019s on the agenda today?') + '</h2>'
        + (off ? '<div class="cl-off"><b>The assistant is not switched on yet.</b><br>Its key has not been set. It is asked for in the Terminal when the site is deployed: paste it there, and the assistant is on for everyone in the panel.</div>' : composer('home') + tips() + '<p class="cl-note">' + esc(NOTE) + '</p>')
        + '</div>')
      + '</div>'
      + (started ? '<div class="cl-dock">' + composer('dock') + '<p class="cl-note">' + esc(NOTE) + '</p></div>' : '')
      + '</main>';
    n.innerHTML = '<div class="cl' + (S.shut ? ' is-shut' : '') + (S.sideOpen ? ' is-open' : '') + '">' + sideHtml() + '<div class="cl-scrim" data-cl-scrim></div>' + main + '</div>';
    fit();
    var t2 = n.querySelector('[data-cl-q]');
    if (t2) { t2.value = typed; grow(t2); sendState(t2); if (hadFocus || keepFocus) t2.focus(); }
    var sc = n.querySelector('[data-cl-scroll]');
    if (sc && started && !S.keepScroll) sc.scrollTop = sc.scrollHeight;
    S.keepScroll = false;
    var f = n.querySelector('[data-cl-find]'); if (f && S.findFocus) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); S.findFocus = false; }
  }

  function grow(ta) { ta.style.height = 'auto'; ta.style.height = Math.min(220, ta.scrollHeight) + 'px'; }
  function sendState(ta) { var b = node().querySelector('[data-cl-send]'); if (b) b.disabled = !ta.value.trim(); }

  /* ---- talking to the server --------------------------------------------- */

  function load() {
    var n = node(); if (!n) return;
    if (!S.boot) n.innerHTML = '<div class="loading" style="padding:30px 34px">Opening the assistant\u2026</div>';
    return api().then(function (d) {
      S.boot = d;
      if (!S.model) S.model = d.model;
      paint();
    }).catch(function (e) {
      n.innerHTML = '<div class="empty" style="margin:30px 34px"><b>The assistant could not be opened</b>' + esc((e && e.message) || 'Try again in a moment.') + '</div>';
    });
  }

  function refreshList() {
    return api().then(function (d) { S.boot = d; if (!S.busy) paint(); }).catch(function () {});
  }

  function openChat(id) {
    S.menu = ''; S.sideOpen = false; S.error = '';
    return A.api('/api/admin/claude?id=' + encodeURIComponent(id)).then(function (d) {
      S.chat = d.chat; S.model = S.model || d.chat.model; S.steps = d.chat.steps || [];
      paint();
      if (d.chat.pending) follow(d.chat.id);
    }).catch(function (e) { A.say((e && e.message) || 'That chat could not be opened.'); refreshList(); });
  }

  function settle(d) {
    if (d && d.chat) S.chat = d.chat;
    S.steps = [];
    S.busy = false; S.stopAsked = false;
    paint(true);
    refreshList();
  }

  function follow(id) {
    S.busy = true; paint();
    var step = function () {
      if (!S.busy || !S.chat || S.chat.id !== id) return;
      api({ action: 'continue', id: id }).then(function (d) {
        if (!S.busy) return;
        if (d.chat) { S.chat = d.chat; }
        if (d.pending) {
          S.steps = (d.steps || []).length ? d.steps : S.steps;
          paint();
          step();
        } else settle(d);
      }).catch(function (e) {
        if (e && e.data && e.data.chat) S.chat = e.data.chat; else S.error = (e && e.message) || 'The assistant could not answer just now.';
        settle(null);
      });
    };
    step();
  }

  function ask(text) {
    var q = String(text || '').trim();
    if (!q || S.busy) return;
    S.error = ''; S.modelOpen = false;
    var chatId = S.chat && S.chat.id;
    if (!S.chat) S.chat = { id: '', title: q.slice(0, 60), turns: [] };
    S.chat.turns = (S.chat.turns || []).concat([{ who: 'me', text: q }]);
    S.busy = true; S.steps = [];
    paint();
    var ta = node().querySelector('[data-cl-q]'); if (ta) { ta.value = ''; grow(ta); }
    api({ action: 'ask', id: chatId || undefined, text: q, model: S.model }).then(function (d) {
      S.chat = d.chat; S.steps = d.steps || [];
      if (d.pending && S.busy) { refreshList(); follow(d.chat.id); } else settle(d);
    }).catch(function (e) {
      if (e && e.data && e.data.chat) { S.chat = e.data.chat; }
      else {
        S.chat.turns.pop();
        if (!S.chat.turns.length) S.chat = chatId ? S.chat : null;
        S.error = (e && e.message) || 'The assistant could not answer just now.';
        var t3 = node().querySelector('[data-cl-q]'); if (t3 && !t3.value) t3.value = q;
      }
      settle(null);
    });
  }

  function stop() {
    if (!S.busy || !S.chat || !S.chat.id) { S.busy = false; paint(); return; }
    S.stopAsked = true; paint();
    var id = S.chat.id;
    S.busy = false;
    api({ action: 'stop', id: id }).then(settle).catch(function () { settle(null); });
  }

  function again() {
    var turns = (S.chat && S.chat.turns) || [];
    var lastQ = ''; for (var i = turns.length - 1; i >= 0; i -= 1) { if (turns[i].who === 'me') { lastQ = turns[i].text; break; } }
    if (lastQ) ask(lastQ);
  }

  function rename(id) {
    var c = ((S.boot && S.boot.chats) || []).filter(function (x) { return x.id === id; })[0];
    var name = window.prompt('Name this chat', c ? c.title : '');
    S.menu = '';
    if (name == null || !name.trim()) { paint(); return; }
    api({ action: 'rename', id: id, title: name.trim() }).then(function (d) {
      if (S.chat && S.chat.id === id) S.chat.title = d.title;
      refreshList();
    }).catch(function (e) { A.say((e && e.message) || 'The chat could not be renamed.'); paint(); });
  }

  /* the month's limit: a stop, not a charge. Super administrators only (the server checks) */
  function limit() {
    var u = (S.boot && S.boot.usage) || {};
    var n = window.prompt('The most the assistant may cost in a month, in rupees. It stops for everyone when this is reached.', String(u.capRupees || ''));
    if (n == null || !n.trim()) return;
    api({ action: 'limit', rupees: n.trim() }).then(function (d) { A.say('Monthly limit is now \u20b9' + d.capRupees + '.'); refreshList(); })
      .catch(function (e) { A.say((e && e.message) || 'The limit could not be changed.'); });
  }

  function remove(id) {
    S.menu = '';
    if (!window.confirm('Delete this chat? It cannot be brought back. The audit log keeps what was asked.')) { paint(); return; }
    api({ action: 'delete', id: id }).then(function () {
      if (S.chat && S.chat.id === id) { S.chat = null; S.busy = false; }
      refreshList();
    }).catch(function (e) { A.say((e && e.message) || 'The chat could not be deleted.'); paint(); });
  }

  /* ---- what the person does ------------------------------------------------ */

  document.addEventListener('click', function (ev) {
    var n = node(); if (!n || !n.contains(ev.target)) return;
    var t = ev.target.closest('button,a,[data-cl-scrim]');
    if (!t) { if (S.menu || S.modelOpen) { S.menu = ''; S.modelOpen = false; paint(); } return; }
    if (t.hasAttribute('data-cl-ref')) { ev.preventDefault(); if (A.showCase) A.showCase(t.getAttribute('data-cl-ref')); return; }
    if (t.hasAttribute('data-cl-scrim')) { S.sideOpen = false; paint(); return; }
    if (t.hasAttribute('data-cl-side')) {
      if (window.innerWidth <= 820) S.sideOpen = !S.sideOpen; else S.shut = !S.shut;
      paint(); return;
    }
    if (t.hasAttribute('data-cl-findbtn')) { S.findOpen = !S.findOpen; S.find = S.findOpen ? S.find : ''; S.findFocus = S.findOpen; if (S.shut) S.shut = false; paint(); return; }
    if (t.hasAttribute('data-cl-new')) { if (S.busy) return; S.chat = null; S.error = ''; S.sideOpen = false; S.menu = ''; paint(true); return; }
    if (t.hasAttribute('data-cl-open')) { if (S.busy && S.chat && S.chat.id === t.getAttribute('data-cl-open')) return; S.busy = false; openChat(t.getAttribute('data-cl-open')); return; }
    if (t.hasAttribute('data-cl-menu')) { var id = t.getAttribute('data-cl-menu'); S.menu = S.menu === id ? '' : id; S.keepScroll = true; paint(); return; }
    if (t.hasAttribute('data-cl-rename')) { rename(t.getAttribute('data-cl-rename')); return; }
    if (t.hasAttribute('data-cl-delete')) { remove(t.getAttribute('data-cl-delete')); return; }
    if (t.hasAttribute('data-cl-limit')) { limit(); return; }
    if (t.hasAttribute('data-cl-modelbtn')) { S.modelOpen = !S.modelOpen; S.keepScroll = true; paint(); return; }
    if (t.hasAttribute('data-cl-model')) { S.model = t.getAttribute('data-cl-model'); S.modelOpen = false; S.keepScroll = true; paint(true); return; }
    if (t.hasAttribute('data-cl-tip')) { ask(t.getAttribute('data-cl-tip')); return; }
    if (t.hasAttribute('data-cl-stop')) { stop(); return; }
    if (t.hasAttribute('data-cl-again')) { again(); return; }
    if (t.hasAttribute('data-cl-steps')) { var sid = t.getAttribute('data-cl-steps'); S.openSteps = S.openSteps === sid ? '' : sid; S.keepScroll = true; paint(); return; }
    if (t.hasAttribute('data-cl-copy')) {
      var turn = S.chat && S.chat.turns[+t.getAttribute('data-cl-copy')];
      if (turn && navigator.clipboard) navigator.clipboard.writeText(turn.text).then(function () { A.say('Copied.'); }, function () { A.say('Could not copy.'); });
      return;
    }
    if (S.menu || S.modelOpen) { S.menu = ''; S.modelOpen = false; paint(); }
  });

  document.addEventListener('submit', function (ev) {
    var f = ev.target; if (!f || !f.hasAttribute || !f.hasAttribute('data-cl-form')) return;
    ev.preventDefault();
    var ta = f.querySelector('[data-cl-q]'); if (ta) ask(ta.value);
  });

  document.addEventListener('input', function (ev) {
    var t = ev.target; if (!t || !t.hasAttribute) return;
    if (t.hasAttribute('data-cl-q')) { grow(t); sendState(t); return; }
    if (t.hasAttribute('data-cl-find')) { S.find = t.value; S.findFocus = true; paint(); }
  });

  document.addEventListener('keydown', function (ev) {
    var t = ev.target; if (!t || !t.hasAttribute) return;
    if (t.hasAttribute('data-cl-q') && ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); ask(t.value); return; }
    if (ev.key === 'Escape' && node() && node().contains(t)) {
      if (S.busy) { stop(); return; }
      if (S.menu || S.modelOpen || S.sideOpen) { S.menu = ''; S.modelOpen = false; S.sideOpen = false; paint(); }
    }
  });

  window.addEventListener('resize', function () { if (node() && node().querySelector('.cl')) fit(); });

  function pane() { if (S.boot) { paint(); refreshList(); } else load(); }

  window.PFAClaude = { pane: pane, _markup: markup, _inline: inline };
}());
