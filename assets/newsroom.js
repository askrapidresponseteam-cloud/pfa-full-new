/* The Newsroom in the owner's design (21 Dec 2026, PFA-Newsroom.html): the
 * featured story under its tabs; the archive's filters, search, sort, grid
 * or list, and + more; the story panel; and Upvote and Share on every story,
 * the same two buttons and the same rules as the updates from PFA
 * (assets/updates.js, lib/update-votes.js): one vote per phone or browser,
 * shared by its own short link, /n/<code>. Everything here only arranges
 * what newsroom.html already carries, so the page reads whole without it. */
(function () {
  'use strict';
  var root = document.getElementById('top');
  if (!root || !root.classList.contains('nr')) return;
  var DATA = {};
  try { DATA = JSON.parse((document.getElementById('nrData') || {}).textContent || '{}') || {}; } catch (e) { DATA = {}; }

  function esc(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function $all(sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); }

  /* ---------- Upvote and Share, as on the updates from PFA ---------- */
  var VOTER_KEY = 'pfa:voter';
  var VOTED_KEY = 'pfa:voted';
  var UP = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.6 11 8.6H1z"/></svg>';
  function voter() {
    try {
      var k = localStorage.getItem(VOTER_KEY);
      if (!/^[A-Za-z0-9_-]{22,64}$/.test(k || '')) {
        var a = new Uint8Array(18); (window.crypto || window.msCrypto).getRandomValues(a);
        k = btoa(String.fromCharCode.apply(null, a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        localStorage.setItem(VOTER_KEY, k);
      }
      return k;
    } catch (e) { return ''; }
  }
  function voted() { try { return JSON.parse(localStorage.getItem(VOTED_KEY) || '[]') || []; } catch (e) { return []; } }
  function setVoted(id, on) {
    try { var v = voted().filter(function (x) { return x !== id; }); if (on) v.push(id); localStorage.setItem(VOTED_KEY, JSON.stringify(v.slice(-300))); } catch (e) { /* private mode */ }
  }
  var COUNTS = {};
  /* every button for one story shows the same thing: its card, the case
     file and the story panel */
  function paintVote(btn, on, n) {
    var title = btn.getAttribute('data-title-for') || (btn.getAttribute('aria-label') || '').replace(/^(Upvoted|Upvote): /, '').replace(/, \d+ votes?$/, '');
    btn.setAttribute('data-title-for', title);
    btn.setAttribute('aria-pressed', String(on));
    btn.setAttribute('data-n', String(n));
    btn.innerHTML = UP + '<span>' + (on ? 'Upvoted' : 'Upvote') + '</span>' + (n > 0 ? '<b class="upd__n">' + n + '</b>' : '');
    btn.setAttribute('aria-label', (on ? 'Upvoted' : 'Upvote') + ': ' + title + (n ? ', ' + n + (n === 1 ? ' vote' : ' votes') : ''));
  }
  function paintAll(id, on, n) {
    $all('.upd__vote[data-vote="' + id + '"]').forEach(function (b) { if (b.closest('#from-pfa')) return; paintVote(b, on, n); });
  }
  function stateOf(id) {
    var on = voted().indexOf(id) >= 0;
    return { on: on, n: Math.max(Number(COUNTS[id]) || 0, on ? 1 : 0) };
  }
  function paintVotes() {
    var ids = {};
    $all('.upd__vote[data-vote^="s-"]').forEach(function (b) { ids[b.getAttribute('data-vote')] = 1; });
    Object.keys(ids).forEach(function (id) { var s = stateOf(id); paintAll(id, s.on, s.n); });
  }
  function upvote(btn) {
    var id = btn.getAttribute('data-vote');
    var on = btn.getAttribute('aria-pressed') !== 'true';
    var n = Number(btn.getAttribute('data-n')) || 0;
    var key = voter();
    if (!key || btn._busy) return;
    btn._busy = true;
    paintAll(id, on, Math.max(0, n + (on ? 1 : -1)));
    fetch('/api/updates/vote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: id, key: key, on: on }) })
      .then(function (r) { return r.json().catch(function () { return {}; }); })
      .then(function (j) {
        btn._busy = false;
        if (j && typeof j.votes === 'number') {
          setVoted(id, !!j.voted);
          COUNTS[id] = j.votes;
          paintAll(id, !!j.voted, j.voted ? Math.max(1, j.votes) : j.votes);
          return;
        }
        paintAll(id, !on, n);
      }, function () { btn._busy = false; paintAll(id, !on, n); });
  }
  function said(btn, words, back) {
    btn.textContent = words;
    clearTimeout(btn._said);
    btn._said = setTimeout(function () { btn.textContent = back; }, 2600);
  }
  /* the phone's share sheet with the story's short link; a computer copies it */
  function shareLink(btn) {
    var url = location.origin + '/n/' + btn.getAttribute('data-short');
    var title = btn.getAttribute('data-title');
    if (navigator.share && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '')) {
      navigator.share({ title: title, text: title, url: url }).catch(function () { /* closed the sheet */ });
      return;
    }
    var copied = navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(url) : Promise.reject();
    copied.then(function () { said(btn, 'Link copied', 'Share'); }, function () { window.prompt('Copy this link', url); });
  }
  /* the counts come with the updates the bell reads (lib/routes/updates.js) */
  function takeCounts(d) {
    if (d && d.storyVotes && typeof d.storyVotes === 'object') { COUNTS = d.storyVotes; paintVotes(); }
  }
  paintVotes();
  if (window.PFA_UPDATES_DATA) takeCounts(window.PFA_UPDATES_DATA);
  document.addEventListener('pfa:updates', function (e) { takeCounts(e.detail); });

  /* ---------- the featured story, one at a time ---------- */
  var tabs = $all('.nr-ftab');
  function feature(i) {
    $all('.nr-feature').forEach(function (f) { f.hidden = f.getAttribute('data-feature') !== String(i); });
    tabs.forEach(function (t) { t.setAttribute('aria-pressed', String(t.getAttribute('data-ftab') === String(i))); });
  }

  /* ---------- the archive ---------- */
  var cards = document.getElementById('nrCards');
  var list = cards ? $all('.nr-card', cards) : [];
  var search = document.getElementById('nrSearch');
  var sort = document.getElementById('nrSort');
  var more = document.getElementById('nrMore');
  var count = document.getElementById('nrCount');
  var empty = document.getElementById('nrEmpty');
  var SHOWN = cards ? Number(cards.getAttribute('data-shown')) || 6 : 6;
  var state = { cat: 'All', q: '', sort: 'new', all: false };
  function arrange() {
    if (!cards) return;
    var q = state.q.trim().toLowerCase();
    var order = list.slice().sort(function (a, b) {
      var x = a.getAttribute('data-date'), y = b.getAttribute('data-date');
      return state.sort === 'old' ? (x < y ? -1 : x > y ? 1 : 0) : (x < y ? 1 : x > y ? -1 : 0);
    });
    var matched = 0;
    var paged = state.cat === 'All' && !q && !state.all;
    order.forEach(function (c) {
      cards.appendChild(c);
      var hit = (state.cat === 'All' || c.getAttribute('data-cat') === state.cat) && (!q || (c.getAttribute('data-find') || '').indexOf(q) >= 0);
      if (hit) matched += 1;
      c.hidden = !hit || (paged && matched > SHOWN);
    });
    $all('.nr-filter').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-filter') === state.cat)); });
    if (count) count.textContent = matched + (matched === 1 ? ' story' : ' stories') + (state.cat !== 'All' ? ' · ' + state.cat : '') + (q ? ' matching "' + state.q.trim() + '"' : '');
    if (empty) empty.hidden = matched > 0;
    if (more) {
      var rest = paged ? matched - SHOWN : 0;
      more.parentNode.hidden = rest <= 0;
      if (rest > 0) more.innerHTML = '<svg class="nr-plus" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1v10M1 6h10"/></svg>' + rest + ' more ' + (rest === 1 ? 'story' : 'stories');
    }
  }
  function view(v) {
    if (!cards) return;
    cards.setAttribute('data-view', v);
    $all('.nr-view [data-view]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-view') === v)); });
    try { localStorage.setItem('pfa:nr-view', v); } catch (e) { /* private mode */ }
  }
  try { var kept = localStorage.getItem('pfa:nr-view'); if (kept === 'list') view('list'); } catch (e) { /* private mode */ }
  if (search) search.addEventListener('input', function () { state.q = search.value; arrange(); });
  if (sort) sort.addEventListener('change', function () { state.sort = sort.value; arrange(); });
  arrange();
  /* the stories in full open in the panel; without this script they sit under the archive */
  var fulls = document.getElementById('in-full');
  if (fulls) fulls.hidden = true;

  /* ---------- the story panel ---------- */
  var dlg = document.getElementById('nrDetail');
  var body = document.getElementById('nrDetailBody');
  var kind = document.getElementById('nrDetailKind');
  var moved = null;
  var opener = null;
  var canPanel = !!(dlg && typeof dlg.showModal === 'function');
  function socialFor(slug, d) {
    var s = stateOf(d.vote);
    return '<button type="button" class="upd__vote" data-vote="' + esc(d.vote) + '" data-n="' + s.n + '" aria-pressed="' + s.on + '" aria-label="Upvote: ' + esc(d.title) + '"></button>' +
      '<button type="button" class="upd__link upd__shortshare" data-short="' + esc(d.short) + '" data-title="' + esc(d.title) + '">Share</button>';
  }
  /* A story's Instagram reel, played here (owner, 24 Dec 2026: "the video
     should play like it does on insta ... without one having to login to
     insta"): Instagram's own player, cut to its name and picture, as Know
     more plays on rapid-response.in and the reels on the founder page. It is
     asked for only when someone presses a story or its play mark; a shared
     link lands on the photograph with the play mark over it. */
  function reelFrame(d) {
    return '<iframe src="https://www.instagram.com/reel/' + encodeURIComponent(d.reel) + '/embed/" title="Video: ' + esc(d.title) + '" allowfullscreen ' +
      'allow="autoplay; fullscreen; encrypted-media; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" scrolling="no"></iframe>';
  }
  function reelBox(d, now) {
    return now ? '<div class="nr-reel">' + reelFrame(d) + '</div>'
      : '<button type="button" class="nr-detail__photo nr-reelplay" aria-label="Play the video: ' + esc(d.title) + '"><img src="' + esc(d.img) + '" alt=""><span class="nr-play" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z"/></svg></span></button>';
  }
  function open(slug, from) {
    var d = DATA[slug];
    if (!d || !canPanel) return false;
    putBack();
    opener = from || document.activeElement;
    kind.textContent = d.cat + ' · ' + d.place;
    if (d.full) {
      var art = document.getElementById('story-' + slug);
      if (!art) return false;
      moved = { el: art, parent: art.parentNode, next: art.nextSibling };
      body.innerHTML = '';
      body.appendChild(art);
      dlg.setAttribute('aria-labelledby', 'story-' + slug + '-title');
    } else {
      var go = d.href ? '<a class="nr-btn nr-btn--pop" href="' + esc(d.href) + '"' + (d.away ? ' target="_blank" rel="noopener noreferrer external"' : '') + '>' + esc(d.label) + '</a>' : '';
      /* a film comes first, whole on the screen; its words under it */
      body.innerHTML = (d.reel ? reelBox(d, !!from) : '') + '<h2 class="nr-detail__title" id="nrDetailTitle">' + esc(d.title) + '</h2>' +
        '<p class="nr-detail__date">' + esc(d.date) + ' · ' + esc(d.source) + '</p>' +
        (d.reel ? '' : '<figure class="nr-detail__photo"><img src="' + esc(d.img) + '" alt="' + esc(d.alt) + '" onerror="var f=this.closest(\'figure\');if(f)f.remove()"></figure>') +
        '<p class="nr-detail__dek">' + esc(d.dek) + '</p>' +
        (go ? '<p class="nr-detail__go">' + go + '</p>' : '') +
        (d.print ? '<p class="nr-detail__note">' + esc(d.print) + '.</p>' : d.away && !d.reel ? '<p class="nr-detail__note">The report opens on ' + esc(d.source === d.place ? 'its own site' : 'the publisher\u2019s site') + ' in a new tab.</p>' : '') +
        '<p class="nr-story__acts">' + socialFor(slug, d) + '</p>';
      dlg.setAttribute('aria-labelledby', 'nrDetailTitle');
    }
    paintVotes();
    dlg.showModal();
    document.documentElement.classList.add('nr-locked');
    dlg.scrollTop = 0;
    try { history.replaceState(null, '', '#s-' + slug); } catch (e) { /* file: */ }
    return true;
  }
  function putBack() {
    if (moved) { moved.parent.insertBefore(moved.el, moved.next); moved = null; }
  }
  function closed() {
    putBack();
    body.innerHTML = '';
    document.documentElement.classList.remove('nr-locked');
    if (/^#(s|story)-/.test(location.hash || '')) { try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* file: */ } }
    if (opener && opener.focus) { try { opener.focus({ preventScroll: true }); } catch (e) { opener.focus(); } }
    opener = null;
  }
  if (dlg) {
    dlg.addEventListener('close', closed);
    dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });
  }

  /* ---------- one listener for the page ---------- */
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var vb = t.closest('.upd__vote[data-vote^="s-"]');
    if (vb && !vb.closest('#from-pfa')) { upvote(vb); return; }
    var sl = t.closest('.upd__shortshare');
    if (sl && !sl.closest('#from-pfa')) { shareLink(sl); return; }
    if (t.closest('[data-close]')) { if (dlg && dlg.open) dlg.close(); return; }
    var rp = t.closest('.nr-reelplay');
    if (rp) {
      var rd = DATA[(location.hash || '').replace(/^#(s|story)-/, '')];
      if (rd && rd.reel) { rp.outerHTML = reelBox(rd, true); var fr = body.querySelector('.nr-reel iframe'); if (fr) fr.focus(); }
      return;
    }
    var tab = t.closest('.nr-ftab');
    if (tab) { feature(tab.getAttribute('data-ftab')); return; }
    var f = t.closest('.nr-filter');
    if (f) { state.cat = f.getAttribute('data-filter'); arrange(); return; }
    var v = t.closest('.nr-view [data-view]');
    if (v) { view(v.getAttribute('data-view')); return; }
    if (t.closest('#nrMore')) {
      var first = list.filter(function (c) { return c.hidden; })[0];
      state.all = true; arrange();
      var link = first && first.querySelector('.nr-card__open');
      if (link) { try { link.focus({ preventScroll: true }); } catch (err) { link.focus(); } }
      return;
    }
    if (t.closest('#nrReset')) { state.cat = 'All'; state.q = ''; if (search) search.value = ''; arrange(); return; }
    var o = t.closest('a[data-open]');
    if (o && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) {
      if (open(o.getAttribute('data-open'), o)) e.preventDefault();
      return;
    }
    var full = t.closest('a[href^="#story-"]');
    if (full && !full.closest('.nr-dialog')) {
      var slug = full.getAttribute('href').slice(7);
      if (open(slug, full)) e.preventDefault();
    }
  });

  /* ---------- a story's own link: /n/<code> lands on #s-<slug> ---------- */
  function arrive() {
    var m = /^#(?:s|story)-([a-z0-9-]+)$/.exec(location.hash || '');
    if (!m || !DATA[m[1]]) return;
    var slug = m[1];
    if (slug === 'case-001-chandigarh' || (DATA[slug].href === '#case-001')) {
      var c = document.getElementById('case-001');
      if (c) setTimeout(function () { c.scrollIntoView({ block: 'start' }); }, 60);
      return;
    }
    if (open(slug, null)) return;
    var card = document.getElementById('s-' + slug);
    if (card) {
      state.all = true; arrange(); card.classList.add('is-target');
      setTimeout(function () { card.scrollIntoView({ block: 'start' }); }, 60);
    }
  }
  arrive();
  window.addEventListener('hashchange', arrive);
})();
