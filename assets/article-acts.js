/* People for Animals - Upvote and Share on every column (articles.html).
   ------------------------------------------------------------------------
   Owner, 25 Dec 2026: "add upvote and share link for each article". The same
   votes as the Newsroom's (lib/update-votes.js): one per phone or browser,
   no sign-in, taken back by pressing again. Share sends the article's own
   short link, /n/<code>, which shows its title and picture on WhatsApp and
   opens that article here.
   ------------------------------------------------------------------------ */
(function () {
  'use strict';
  var root = document.querySelector('main.ap'); if (!root) return;
  var COUNTS = {};
  function all(sel) { return [].slice.call(root.querySelectorAll(sel)); }
  function voter() {
    try {
      var k = localStorage.getItem('pfa:voter');
      if (!/^[A-Za-z0-9_-]{22,64}$/.test(k || '')) {
        var a = new Uint8Array(18); window.crypto.getRandomValues(a);
        k = btoa(String.fromCharCode.apply(null, a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        localStorage.setItem('pfa:voter', k);
      }
      return k;
    } catch (e) { return ''; }
  }
  function voted() { try { return JSON.parse(localStorage.getItem('pfa:voted') || '[]') || []; } catch (e) { return []; } }
  function keep(id, on) {
    try { var v = voted().filter(function (x) { return x !== id; }); if (on) v.push(id); localStorage.setItem('pfa:voted', JSON.stringify(v.slice(-300))); } catch (e) { /* private mode */ }
  }
  /* a column can be on the page twice (up top and in the collection): both say the same */
  function paint(id, on, n) {
    all('[data-vote="' + id + '"]').forEach(function (b) {
      var title = b.getAttribute('data-title') || (b.getAttribute('aria-label') || '').replace(/^Upvote: /, '');
      b.setAttribute('data-title', title); b.setAttribute('data-n', String(n)); b.setAttribute('aria-pressed', String(on));
      b.querySelector('span').textContent = on ? 'Upvoted' : 'Upvote';
      var c = b.querySelector('b');
      if (n > 0 && !c) { c = document.createElement('b'); b.appendChild(c); }
      if (c) { if (n > 0) c.textContent = String(n); else c.remove(); }
      b.setAttribute('aria-label', (on ? 'Upvoted' : 'Upvote') + ': ' + title + (n ? ', ' + n + (n === 1 ? ' vote' : ' votes') : ''));
    });
  }
  function paintAll() {
    var mine = voted(), seen = {};
    all('[data-vote]').forEach(function (b) {
      var id = b.getAttribute('data-vote'); if (!id || seen[id]) return; seen[id] = 1;
      var on = mine.indexOf(id) >= 0;
      paint(id, on, Math.max(Number(COUNTS[id]) || 0, on ? 1 : 0));
    });
  }
  function upvote(b) {
    var id = b.getAttribute('data-vote'), on = b.getAttribute('aria-pressed') !== 'true', n = Number(b.getAttribute('data-n')) || 0, key = voter();
    if (!key || b._busy) return;
    b._busy = true;
    paint(id, on, Math.max(0, n + (on ? 1 : -1)));
    function back() { b._busy = false; paint(id, !on, n); }
    fetch('/api/updates/vote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: id, key: key, on: on }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j || !j.ok || typeof j.votes !== 'number') return back();
        b._busy = false; COUNTS[id] = j.votes; keep(id, !!j.voted);
        paint(id, !!j.voted, j.voted ? Math.max(1, j.votes) : j.votes);
      }).catch(back);
  }
  function share(b) {
    var url = location.origin + '/n/' + b.getAttribute('data-short'), title = b.getAttribute('data-title');
    if (navigator.share && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '')) { navigator.share({ title: title, text: title, url: url }).catch(function () { /* closed the sheet */ }); return; }
    var copied = navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(url) : Promise.reject();
    copied.then(function () {
      b.textContent = 'Link copied'; clearTimeout(b._said);
      b._said = setTimeout(function () { b.textContent = 'Share'; }, 2600);
    }, function () { window.prompt('Copy this link', url); });
  }
  root.addEventListener('click', function (e) {
    var v = e.target.closest('[data-vote]'), s = e.target.closest('[data-share]');
    if (v) upvote(v); else if (s) share(s);
  });
  /* the counts come with the updates the bell reads (lib/routes/updates.js) */
  function take(d) { if (d && d.storyVotes) { COUNTS = d.storyVotes; paintAll(); } }
  /* another article has been opened (assets/articles.js) */
  document.addEventListener('pfa:article', paintAll);
  paintAll();
  take(window.PFA_UPDATES_DATA);
  document.addEventListener('pfa:updates', function (e) { take(e.detail); });
}());
