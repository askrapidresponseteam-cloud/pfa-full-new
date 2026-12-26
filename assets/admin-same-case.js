/* People for Animals - one incident reported more than once (admin.html).
   ------------------------------------------------------------------------
   Owner, 25 Dec 2026, of two cruelty reports from one person: "why do these
   come as 2 sep tickets. can you build a smart logic". The site decides
   (lib/same-case.js); this shows it in the case: what the later report added
   and its photographs, or that two may be the same, and the buttons to join
   them or keep them apart.

   admin.html leaves a <div data-same="REF" data-t="{...}"> in the case;
   this fills it. Kept in its own file so admin.html stays under its weight
   ceiling.
   ------------------------------------------------------------------------ */
(function () {
  'use strict';
  var A = window.PFAAdmin;
  if (!A || !window.MutationObserver) return;
  var esc = A.esc, api = A.api;

  var style = document.createElement('style');
  style.textContent = '.sc-box{margin:0 0 26px;padding:16px;border:1px solid var(--line)}'
    + '.sc-box + .sc-box{margin-top:-10px}'
    + '.sc-box p{margin:0 0 12px;font-size:14px;line-height:1.55;overflow-wrap:anywhere}'
    + '.sc-box .kv{margin:0 0 14px}'
    + '.sc-box .shots{margin:0 0 14px}'
    + '.sc-acts{display:flex;flex-wrap:wrap;gap:10px}'
    + '.sc-acts .press{width:auto;height:38px;min-height:0;margin:0;padding:0 16px;font-size:11px}'
    + '.sc-box .sc-say{margin:12px 0 0;color:#a3251f}'
    + '.sc-box .sc-say:empty{display:none}';
  document.head.appendChild(style);

  function when(iso) {
    var d = new Date(iso || '');
    return isNaN(d.getTime()) ? '' : d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
  }
  function button(kind, act, ref, other, words) {
    return '<button class="' + kind + '" type="button" data-sc="' + act + '" data-ref="' + esc(ref) + '" data-other="' + esc(other) + '">' + esc(words) + '</button>';
  }
  function open(ref, words) { return '<button class="ghost" type="button" data-sc="open" data-ref="' + esc(ref) + '">' + esc(words) + '</button>'; }
  function box(html) { return '<div class="sc-box">' + html + '<p class="sc-say" role="status"></p></div>'; }

  function part(ref, p, cr) {
    var keys = Object.keys(p.fields || {});
    return box('<p><b>Also sent as ' + esc(p.reference) + '</b>' + (p.createdAt ? ', ' + esc(when(p.createdAt)) : '') + (cr ? '. The same person, the same incident, so it is kept with this case.</p>' : '. The same person, so it is kept with this ticket.</p>')
      + (keys.length ? '<dl class="kv">' + keys.map(function (k) {
        var v = p.fields[k];
        return '<dt>' + esc((p.labels && p.labels[k]) || k) + '</dt><dd>' + esc(Array.isArray(v) ? v.join(', ') : v) + '</dd>';
      }).join('') + '</dl>' : '<p>It says the same as this one.</p>')
      + (p.attachments ? '<div class="shots" data-sc-shots="' + esc(p.reference) + '" data-n="' + Number(p.attachments) + '"></div>' : '')
      + '<div class="sc-acts">' + open(p.reference, 'Open it') + button('ghost', 'separate', p.reference, ref, 'Make it a separate ticket') + '</div>');
  }

  /* drawn as the case's own photographs are, and opened in the same viewer */
  function shots(holder) {
    var ref = holder.getAttribute('data-sc-shots'), n = Number(holder.getAttribute('data-n')) || 0;
    var asks = [];
    for (var i = 1; i <= n; i += 1) asks.push(api('/api/admin/attachment?reference=' + encodeURIComponent(ref) + '&n=' + i).catch(function () { return null; }));
    Promise.all(asks).then(function (all) {
      if (!holder.isConnected) return;
      all.forEach(function (data, at) {
        if (!data || !data.data) return;
        var fig = document.createElement('figure');
        fig.dataset.type = data.contentType || 'image/jpeg';
        fig.dataset.src = 'data:' + fig.dataset.type + ';base64,' + data.data;
        fig.dataset.label = data.label || '';
        fig.dataset.n = at + 1;
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'shot-open'; b.title = 'Open';
        b.setAttribute('aria-label', 'Open photograph ' + (at + 1) + ' sent with ' + ref);
        var img = document.createElement('img');
        img.src = fig.dataset.src; img.alt = 'Photograph sent with ' + ref;
        b.appendChild(img); fig.appendChild(b); holder.appendChild(fig);
      });
      if (!holder.children.length) holder.outerHTML = '<p>The photographs did not come through. Try Refresh.</p>';
    });
  }

  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-sc-shots] .shot-open');
    if (!b || !window.PFAViewer) return;
    var figs = Array.prototype.slice.call(b.closest('.shots').querySelectorAll('figure'));
    window.PFAViewer.open(figs.map(function (f, i) { return { src: f.dataset.src, type: f.dataset.type, label: f.dataset.label || 'Photograph ' + (i + 1) }; }), figs.indexOf(b.parentNode));
  });

  function fill(at) {
    at.setAttribute('data-done', '1');
    var ref = at.getAttribute('data-same'), t = {};
    try { t = JSON.parse(at.getAttribute('data-t') || '{}'); } catch (_) { t = {}; }
    var top = '', cr = t.kind === 'PFA-CR';
    if (t.of) {
      top += box('<p><b>Part of ' + esc(t.of) + '</b>. The same person sent both, so it is worked there. Nothing sent here is lost.</p><div class="sc-acts">'
        + '<button class="press" type="button" data-sc="open" data-ref="' + esc(t.of) + '">Open ' + esc(t.of) + '</button>' + button('ghost', 'separate', ref, t.of, 'Make it a separate ticket') + '</div>');
    }
    (t.maybe || []).forEach(function (other) {
      top += box('<p><b>May be the same as ' + esc(other) + '</b>. ' + (cr ? 'The same person sent both, but they are not alike enough to join without you.' : 'Sent with the same email or mobile, but the names or details differ, or that one is closed.') + '</p><div class="sc-acts">'
        + button('press', 'join', ref, other, 'Make them one ticket') + open(other, 'Open ' + other) + button('ghost', 'not-same', ref, other, 'Keep them apart') + '</div>');
    });
    var parts = (t.parts || []).map(function (p) { return part(ref, p, cr); }).join('');
    at.innerHTML = parts ? '<p class="lab">' + (t.posts && t.posts.length > 1 ? 'Applied for ' + t.posts.length + ' posts: ' + esc(t.posts.join(', ')) : cr ? 'Reported again' : 'Sent again') + '</p>' + parts : '';
    if (top) at.parentNode.insertAdjacentHTML('afterbegin', '<div>' + top + '</div>');
    Array.prototype.forEach.call(at.querySelectorAll('[data-sc-shots]'), shots);
  }

  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-sc]');
    if (!b) return;
    var act = b.getAttribute('data-sc'), ref = b.getAttribute('data-ref'), other = b.getAttribute('data-other') || '';
    if (act === 'open') { A.showCase(ref); return; }
    var say = b.closest('.sc-box').querySelector('.sc-say');
    b.disabled = true; say.textContent = '';
    api('/api/admin/case', { method: 'POST', body: { reference: ref, action: act, other: other } }).then(function (data) {
      A.refresh();
      /* joined: the first report is the case. Separated: stay where they were. */
      A.showCase(data.first || ref);
    }).catch(function (error) { b.disabled = false; say.textContent = error.message; });
  });

  function scan() { Array.prototype.forEach.call(document.querySelectorAll('[data-same]:not([data-done])'), fill); }
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
  scan();
}());
