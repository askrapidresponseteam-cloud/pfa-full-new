/* "From PFA": news and notices PFA puts out, written in the panel's Updates
 * section (owner, 26 Nov 2026: "find a best place to display new
 * news/notifications ... it should have a cool video player as well").
 *
 * Two places; a page whose request fails looks exactly as before (the bell
 * stays a plain link to the Newsroom's updates):
 *   [data-updates="bell"]   the bell at the top of the home page: a red
 *                           count of what is new, and under it the latest
 *                           updates, with PFA Live first while a show is on
 *                           or about to start
 *   [data-updates="feed"]   the Newsroom, under its masthead: every update,
 *                           three at first and the rest under + More updates
 *
 * Films play in the site's own player (assets/theatre.js, the wall's, the
 * founder page's and CineKind's), loaded only when one is pressed. An
 * Instagram post opens in Instagram's own frame, since nothing outside it
 * can drive what plays inside. Reads /api/updates (lib/routes/updates.js).
 */
(function () {
  'use strict';
  var bell = document.querySelector('[data-updates="bell"]');
  var feed = document.querySelector('[data-updates="feed"]');
  var latest = document.querySelector('[data-updates="latest"]');
  if (!bell && !feed) return;

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var FRESH_DAYS = 14;
  /* a film's stream (media-src) and Instagram's frame (frame-src), both named in the policy */
  var MUX_STREAM = 'https://stream.mux.com/';
  var INSTAGRAM = 'https://www.instagram.com/';
  var FACEBOOK = 'https://www.facebook.com/plugins/video.php?href=';
  /* Facebook's own script, for its player's controls (script-src) */
  var FB_SDK = 'https://connect.facebook.net/en_US/sdk.js';
  var FIRST = 3;
  var SEEN_KEY = 'pfa:updates:seen';
  var PLAY = '<svg viewBox="0 0 12 14" aria-hidden="true"><path fill="currentColor" d="M0 0l12 7-12 7z"/></svg>';
  var ARROW = '<svg viewBox="0 0 12 12" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.6" d="M1 6h9M6.5 2.5L10 6 6.5 9.5"/></svg>';

  /* Upvote and share (owner, 21 Dec 2026). With no sign-in, a vote is one per
     browser: a random key kept here, of which the server keeps only a hash
     (lib/update-votes.js). Which pieces this browser has upvoted is kept
     here too, so the button shows it at once. */
  var VOTER_KEY = 'pfa:voter';
  var VOTED_KEY = 'pfa:voted';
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
  var UP = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.6 11 8.6H1z"/></svg>';
  function voteInner(on, n) { return UP + '<span>' + (on ? 'Upvoted' : 'Upvote') + '</span>' + (n > 0 ? '<b class="upd__n">' + n + '</b>' : ''); }
  /* the upvote, and Share: its short link (a piece with a picture card also keeps Share the card) */
  function social(u) {
    var on = voted().indexOf(u.id) >= 0;
    var n = Math.max(Number(u.votes) || 0, on ? 1 : 0);
    return '<button type="button" class="upd__vote" data-vote="' + esc(u.id) + '" data-n="' + n + '" aria-pressed="' + on + '" aria-label="' + (on ? 'Upvoted' : 'Upvote') + ': ' + esc(u.title) + (n ? ', ' + n + (n === 1 ? ' vote' : ' votes') : '') + '">' + voteInner(on, n) + '</button>'
      + (!u.short ? '' : '<button type="button" class="upd__link upd__shortshare" data-short="' + esc(u.short) + '" data-title="' + esc(u.title) + '">Share</button>');
  }
  function esc(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function day(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    return m ? Number(m[3]) + ' ' + MONTHS[Number(m[2]) - 1] + ' ' + m[1] : '';
  }
  function seen() { try { return JSON.parse(localStorage.getItem(SEEN_KEY) || '[]') || []; } catch (e) { return []; } }
  function markSeen(id) {
    try { var s = seen(); if (s.indexOf(id) < 0) { s.push(id); localStorage.setItem(SEEN_KEY, JSON.stringify(s.slice(-60))); } } catch (e) { /* private mode */ }
  }
  function fresh(u) {
    var t = Date.parse(u.date || '');
    return t && (Date.now() - t) < FRESH_DAYS * 864e5 && seen().indexOf(u.id) < 0;
  }

  /* ---------- what each update's film is ---------- */
  function playable(u) { var m = u.media; return !!(m && (m.kind === 'youtube' || m.kind === 'vimeo' || m.kind === 'file' || m.kind === 'mux')); }
  /* An update put on the site before every update had to carry a picture
     (27 Nov 2026: "there cannot be any place where a photo is needed and it
     isnt there") is shown with PFA's own photograph rather than an empty
     frame. */
  /* No two posts show the same picture (owner, 29 Nov 2026: "cannot have
     same image for multiple posts whatsoever"). There is no stand-in
     photograph any more: an update with no picture of its own, or one whose
     picture an earlier update already shows, is set in type instead, its
     kind and date on a plate; a picture that cannot be had leaves the
     plate. The panel refuses a picture another update already has
     (lib/site-updates.js); this keeps the page right for anything older. */
  var SWAP = 'this.remove()';
  /* A picture shown whole in its frame, never cut to fit (owner, 26 Oct and
     27 Nov 2026: nothing clipped, at any size), the same picture blurred
     filling round it; the bell's and Latest's small squares too. */
  function wholePic(p, alt) {
    return '<img class="pic-blur" src="' + esc(p) + '" alt="" aria-hidden="true" loading="lazy" decoding="async" onerror="' + SWAP + '">' +
      '<img class="pic-whole" src="' + esc(p) + '" alt="' + esc(alt || '') + '" loading="lazy" decoding="async" onerror="' + SWAP + '">';
  }
  function picKey(u) { return u.photo || (u.media && (u.media.kind === 'youtube' || u.media.kind === 'mux') ? u.media.kind + ':' + u.media.id : ''); }
  /* the picture stays with the update that had it first, the earliest dated */
  function onePicEach(list) {
    var owner = {};
    list.forEach(function (u, i) {
      var key = picKey(u);
      if (!key) return;
      var o = owner[key];
      if (o == null || String(u.date || '') < String(list[o].date || '')) owner[key] = i;
    });
    return list.map(function (u, i) {
      var key = picKey(u);
      if (!key || owner[key] === i) return u;
      var c = {}; for (var k in u) c[k] = u[k]; c.noPicture = true; return c;
    });
  }
  function plate(u) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(u.date || ''));
    return '<span class="upd__plate" aria-hidden="true"><span class="upd__plate-kind">' + esc(u.kindLabel || 'News') + '</span>' +
      (m ? '<span class="upd__plate-date">' + m[3] + ' ' + m[2] + ' ' + m[1] + '</span>' : '') + '</span>';
  }
  function poster(u) {
    var m = u.media || {};
    if (u.noPicture) return '';
    if (u.photo) return u.photo;
    /* a frame from the film itself, a quarter of the way in, not the
       channel's designed thumbnail (owner, 11 Dec 2026: "use frame from the
       actual yt video not some made up frame") */
    if (m.kind === 'youtube') return 'https://i.ytimg.com/vi/' + m.id + '/maxres1.jpg';
    if (m.kind === 'mux') return 'https://image.mux.com/' + m.id + '/thumbnail.webp?time=8&width=960';
    return '';
  }
  /* each update's own address: the Newsroom, opened straight into it */
  function watchLink(u) { return location.origin + '/newsroom.html#watch-' + u.id; }
  document.addEventListener('load', function (e) {
    var im = e.target;
    if (im && im.tagName === 'IMG' && im.naturalWidth < 400 && /i\.ytimg\.com\/vi\/[\w-]+\/maxres1\.jpg$/.test(im.src)) im.src = im.src.replace(/maxres1\.jpg$/, 'mq1.jpg');
  }, true);
  function film(u) {
    var m = u.media || {}, f = { wall: 'long', title: u.title, credit: 'People for Animals · ' + day(u.date), link: watchLink(u), hash: 'watch-' + u.id };
    if (m.kind === 'youtube') f.yt = m.id;
    else if (m.kind === 'vimeo') f.vimeo = m.id;
    else if (m.kind === 'file') f.src = m.url;
    else if (m.kind === 'mux') f.src = MUX_STREAM + m.id + '.m3u8';
    var p = poster(u); if (p) f.poster = p;
    return f;
  }
  /* played in the platform's own frame, on this page (26 Nov 2026, of
     Facebook: "they should start playing natively") */
  function framed(u) { var m = u.media; return !!(m && (m.kind === 'instagram' || m.kind === 'facebook')); }
  function watchWord(u) {
    var m = u.media || {};
    if (m.kind === 'instagram') return m.reel ? 'Watch the reel' : 'See the post';
    if (m.kind === 'facebook') return m.reel ? 'Watch the reel' : 'Watch the film';
    return playable(u) ? 'Watch the film' : 'Read more';
  }

  /* ---------- the player, fetched on the first press ---------- */
  var LIST = [], T = null, waiting = null;
  function withTheatre(cb) {
    if (T) return cb(T);
    if (waiting) { waiting.push(cb); return; }
    waiting = [cb];
    function ready() {
      var go = window.PFA_THEATRE && window.PFA_THEATRE.mount;
      T = go ? window.PFA_THEATRE.mount({
        films: LIST.filter(playable).map(film), progKey: 'pfa:updates:progress', alone: true,
        name: 'From PFA', credit: 'People for Animals · From PFA',
        foot: feed ? [] : [{ href: 'newsroom.html#from-pfa', text: 'All updates' }]
      }) : null;
      var q = waiting; waiting = null;
      q.forEach(function (f) { f(T); });
    }
    if (window.PFA_THEATRE && window.PFA_THEATRE.mount) return ready();
    if (!document.querySelector('link[href*="assets/theatre.css"]')) {
      var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = '/assets/theatre.css'; document.head.appendChild(l);
    }
    var s = document.createElement('script'); s.src = '/assets/theatre.js'; s.async = true; s.setAttribute('data-lazy', '');
    s.onload = ready; s.onerror = ready;
    document.head.appendChild(s);
  }
  function play(u, from, at) {
    markSeen(u.id);
    var m = u.media || {};
    if (framed(u)) { insta(u, from); arrived(); return; }
    if (!playable(u)) { arrived(); return; }
    var i = LIST.filter(playable).indexOf(u);
    withTheatre(function (t) {
      if (t) { t.open(i, 'long', at > 0 ? at : undefined); arrived(); return; }
      arrived();
      /* no player (the script did not load): the film where it lives */
      var link = m.kind === 'youtube' ? 'https://www.youtube.com/watch?v=' + m.id : m.kind === 'vimeo' ? 'https://vimeo.com/' + m.id : m.kind === 'file' ? m.url : '';
      if (link) window.open(link, '_blank', 'noopener');
    });
  }

  /* ---------- Instagram, in its own frame ---------- */
  var ig = null, igBack = null;
  function insta(u, from) {
    var m = u.media || {};
    var fb = m.kind === 'facebook';
    if (fb ? !/^https:\/\/(www\.facebook\.com|fb\.watch)\//.test(m.url || '') : !/^[\w-]{5,40}$/.test(m.id || '')) return;
    if (!ig) {
      ig = document.createElement('div');
      ig.className = 'upd-ig'; ig.hidden = true;
      ig.setAttribute('role', 'dialog'); ig.setAttribute('aria-modal', 'true'); ig.setAttribute('aria-label', 'Instagram post');
      ig.innerHTML = '<div class="upd-ig__bar"><span class="upd-ig__ttl"></span><button type="button" class="upd-ig__x">Close</button></div><div class="upd-ig__frame"></div>';
      document.body.appendChild(ig);
      ig.querySelector('.upd-ig__x').addEventListener('click', shutInsta);
      ig.addEventListener('click', function (e) { if (e.target === ig) shutInsta(); });
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && ig && !ig.hidden) shutInsta(); });
    }
    igBack = from || null;
    ig.querySelector('.upd-ig__ttl').textContent = u.title;
    /* a post that carries a printed article: wide, so it can be read */
    ig.classList.toggle('upd-ig--article', !!u.article);
    ig.setAttribute('aria-label', fb ? 'Facebook film' : 'Instagram post');
    /* a Facebook film that is not a reel is wide; a reel or a post is tall */
    ig.classList.toggle('upd-ig--wide', fb && !m.reel);
    ig.classList.toggle('upd-ig--fb', fb);
    var box = ig.querySelector('.upd-ig__frame'); box.textContent = '';
    ig.style.removeProperty('--fbw');
    if (fb) {
      /* as large as the screen allows, at the film's own shape */
      var room = Math.max(200, window.innerHeight - 110);
      var w = Math.round(m.reel ? Math.min(400, window.innerWidth - 24, room * 9 / 16) : Math.min(960, window.innerWidth - 24, room * 16 / 9));
      ig.style.setProperty('--fbw', w + 'px');
      ig.hidden = false;
      playFb(m, u, box, w);
    } else {
      var f = document.createElement('iframe');
      f.src = INSTAGRAM + (m.reel ? 'reel' : 'p') + '/' + m.id + '/embed';
      f.setAttribute('scrolling', 'no');
      f.title = u.title; f.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture; fullscreen'); f.setAttribute('allowfullscreen', '');
      box.appendChild(f);
    }
    ig.hidden = false;
    document.documentElement.style.overflow = 'hidden';
    ig.querySelector('.upd-ig__x').focus();
  }
  /* ---------- a Facebook film, playing with its sound on ----------
     Owner, 27 Nov 2026: "when this video is played, by default can you
     unmute.. right now one has to manually unmute". Facebook's player starts
     every film it plays by itself without sound, whatever the address asks.
     Its own script (the Embedded Video Player API) can turn the sound on once
     the player is ready; the press that opened the film is what lets a
     browser play it aloud, and the player's frame is let play sound
     (allow="autoplay"). If Facebook's script cannot be had, the film plays
     as before, and its sound is a press away. */
  var fbLoad = null, fbWant = null, fbN = 0;
  function withFb() {
    if (window.FB && window.FB.XFBML && fbLoad) return fbLoad;
    if (fbLoad) return fbLoad;
    fbLoad = new Promise(function (ok, no) {
      var done = false;
      var prev = window.fbAsyncInit;
      window.fbAsyncInit = function () {
        try {
          window.FB.init({ xfbml: false, version: 'v21.0' });
          window.FB.Event.subscribe('xfbml.ready', function (msg) {
            if (!msg || msg.type !== 'video' || !fbWant || msg.id !== fbWant.id) return;
            var p = msg.instance; fbWant.player = p;
            if (fbWant.ready) fbWant.ready(p);
          });
        } catch (e) { /* below */ }
        if (typeof prev === 'function') { try { prev(); } catch (e) { /* not ours */ } }
        done = true;
        if (window.FB && window.FB.XFBML) ok(window.FB); else { fbLoad = null; no(); }
      };
      var sc = document.createElement('script');
      sc.async = true; sc.defer = true; sc.crossOrigin = 'anonymous';
      sc.onerror = function () { if (!done) { done = true; fbLoad = null; no(); } };
      sc.src = FB_SDK;
      document.head.appendChild(sc);
      setTimeout(function () { if (!done) { done = true; fbLoad = null; no(); } }, 6000);
    });
    return fbLoad;
  }
  /* The player's frame, as Facebook makes it, is let play sound: given
     allow="autoplay" the moment it appears, before it has begun. */
  function letPlaySound(box) {
    if (!window.MutationObserver) return;
    var mo = new MutationObserver(function () {
      [].forEach.call(box.querySelectorAll('iframe'), function (f) {
        if (f.getAttribute('data-sound')) return;
        f.setAttribute('data-sound', '1');
        var allow = f.getAttribute('allow') || '';
        /* Facebook's own frame says autoplay but not fullscreen, so its
           fullscreen button did nothing (owner, 29 Nov 2026: "fullscreen
           not working"). Both are added, whatever it came with. */
        if (/autoplay/.test(allow) && /fullscreen/.test(allow) && f.hasAttribute('allowfullscreen')) return;
        var want = ['autoplay', 'encrypted-media', 'picture-in-picture', 'fullscreen', 'web-share'].filter(function (x) { return allow.indexOf(x) < 0; });
        f.setAttribute('allow', want.join('; ') + (allow ? '; ' + allow : ''));
        f.setAttribute('allowfullscreen', '');
        var src = f.getAttribute('src');
        if (src) f.setAttribute('src', src);
      });
    });
    mo.observe(box, { childList: true, subtree: true });
    setTimeout(function () { mo.disconnect(); }, 15000);
  }
  function fbFrame(m, title, w) {
    var f = document.createElement('iframe');
    f.src = FACEBOOK + encodeURIComponent(m.url) + '&show_text=false&autoplay=0&mute=0&allowfullscreen=1&width=' + w;
    f.setAttribute('scrolling', 'no');
    f.title = title; f.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture; fullscreen'); f.setAttribute('allowfullscreen', '');
    f.className = 'upd-ig__own';
    return f;
  }
  /* Facebook's "More in Video" never shows (owner, 29 Nov 2026: "more in
     video to never be shown"). Facebook's player lays other films from the
     same page over its own whenever it is not playing: before it starts,
     when it is paused, and when it ends, and it has no setting to stop that.
     So whenever it is not playing, our own cover lies over it: the update's
     picture and a play button, leaving Facebook's controls along the foot
     free to use. Playing, the cover is gone and the film is Facebook's own,
     sound on. Its player tells us which (its Embedded Video Player API:
     startedPlaying, paused, finishedPlaying). */
  function playFb(m, u, box, w, alive) {
    var still = alive || function () { return ig && !ig.hidden; };
    if (fbWant && fbWant.player) { try { fbWant.player.pause(); } catch (e) { /* gone */ } }
    var id = 'updfb' + (++fbN);
    var want = fbWant = { id: id };
    var p = poster(u);
    box.innerHTML = '<div class="upd-fbwrap"><div class="fb-video" id="' + id + '" data-href="' + esc(m.url) + '" data-width="' + w + '" data-show-text="false" data-allowfullscreen="true" data-autoplay="true"></div>' +
      '<button type="button" class="upd-fbcover" aria-label="' + esc('Play: ' + u.title) + '">' + plate(u) +
      (p ? '<img src="' + esc(p) + '" alt="" decoding="async" onerror="' + SWAP + '">' : '') +
      '<span class="upd__play"><span class="upd__chip">' + PLAY + '</span><span class="upd-fbcover__word">Play</span></span></button></div>';
    var cover = box.querySelector('.upd-fbcover');
    var word = box.querySelector('.upd-fbcover__word');
    var ended = false, started = false, waitT = 0;
    function show(say) { cover.hidden = false; word.textContent = say; }
    /* With its sound, every time (owner, 30 Nov 2026: "the video should be
       playing with audio on when opened.. it was working earlier"). Tested
       in Chrome on the live site that day: Facebook's player plays a film
       aloud only when the first press lands on its own play button. Asked by
       the page it will not start a film aloud (with or without autoplay
       allowed to its frame), and started silent it stops when its sound is
       turned on. So the film opens on Facebook's own first frame and play
       button, its sound already on, and that one press plays it aloud, as
       it did before the cover came (v1.644). Never started silent. Once it
       has played, the cover lies over "More in Video" whenever it is paused
       or ends, and a press on the cover plays it on, aloud: a film already
       heard may be started from the page. If Facebook does not start it
       then, the cover lifts so its own button is there to press. */
    function lift() { clearTimeout(waitT); cover.hidden = true; }
    function go() {
      var pl = want.player;
      if (!pl) { lift(); return; }
      started = false;
      try { pl.unmute(); if (ended && pl.seek) pl.seek(0); pl.play(); } catch (e) { lift(); return; }
      ended = false;
      clearTimeout(waitT);
      waitT = setTimeout(function () { if (!started) lift(); }, 1500);
    }
    cover.addEventListener('click', go);
    /* opened: Facebook's own first frame and play button, not the cover */
    cover.hidden = true;
    want.ready = function (pl) {
      try {
        /* its sound on before it starts, so the press on its button plays it aloud */
        pl.unmute();
        pl.subscribe('startedPlaying', function () { started = true; lift(); ended = false; });
        pl.subscribe('paused', function () { if (started) show('Play'); });
        pl.subscribe('finishedPlaying', function () { ended = true; started = false; show('Watch again'); });
      } catch (e) { lift(); }
    };
    letPlaySound(box);
    withFb().then(function (FB) {
      if (fbWant !== want || !still()) return;
      FB.XFBML.parse(box);
    }).catch(function () {
      if (fbWant !== want || !still()) return;
      /* without Facebook's script nothing says when it pauses, so the
         cover goes only when pressed, and the film starts then */
      var frame = box.querySelector('.upd-fbwrap');
      var start = function () { var fv = frame.querySelector('.fb-video'); if (fv) fv.replaceWith(fbFrame(m, u.title, w)); cover.hidden = true; };
      cover.removeEventListener('click', go);
      cover.onclick = start;
      /* opened by a press, so it starts now */
      start();
    });
  }

  function shutInsta() {
    if (!ig || ig.hidden) return;
    if (fbWant && fbWant.player) { try { fbWant.player.pause(); } catch (e) { /* gone */ } }
    fbWant = null;
    ig.hidden = true; ig.querySelector('.upd-ig__frame').textContent = '';
    document.documentElement.style.overflow = '';
    if (igBack && igBack.focus) try { igBack.focus({ preventScroll: true }); } catch (e) { igBack.focus(); }
  }

  /* ---------- the bell at the top ----------
     Owner, 26 Nov 2026, of the line that sat under Join now: "this cannot be
     below the join button. have it on top like facebook". The bell in the
     header carries a red count of what is new (PFA Live about to start or
     on, and updates not yet seen); pressing it opens the list under it.
     Opening clears the count; a row stays marked until it is opened. A film
     or a reel plays right here; anything else opens in the Newsroom. With
     no script the bell is a plain link to the Newsroom's updates. */
  var NOTICED_KEY = 'pfa:updates:noticed';
  var BELL_MAX = 6;
  var box = null, BELL = { list: [], live: null };
  function noticed() { try { return JSON.parse(localStorage.getItem(NOTICED_KEY) || '[]') || []; } catch (e) { return []; } }
  function notice(ids) {
    try { var n = noticed(); ids.forEach(function (id) { if (n.indexOf(id) < 0) n.push(id); }); localStorage.setItem(NOTICED_KEY, JSON.stringify(n.slice(-80))); } catch (e) { /* private mode */ }
  }
  function liveOn(live) { return !!(live && (live.status === 'live' || live.status === 'soon')); }
  function liveKey(live) { return 'live:' + (live.status === 'live' ? 'on:' : '') + (live.startsAt || live.title || ''); }
  function newIds() {
    var ids = [];
    if (liveOn(BELL.live)) ids.push(liveKey(BELL.live));
    BELL.list.slice(0, BELL_MAX).forEach(function (u) { if (fresh(u)) ids.push(u.id); });
    return ids;
  }
  function paintCount() {
    if (!bell) return;
    var n = noticed();
    var count = newIds().filter(function (id) { return n.indexOf(id) < 0; }).length;
    var c = bell.querySelector('.pfa-bell__count');
    if (!c) { c = document.createElement('span'); c.className = 'pfa-bell__count'; c.setAttribute('aria-hidden', 'true'); bell.appendChild(c); }
    c.textContent = count > 9 ? '9+' : String(count);
    c.hidden = !count;
    bell.setAttribute('aria-label', count ? 'Updates from PFA, ' + count + ' new' : 'Updates from PFA');
  }
  function bellRows() {
    var html = '', live = BELL.live;
    if (liveOn(live)) {
      var on = live.status === 'live', when = '';
      if (!on && live.startsAt) {
        var t = new Date(live.startsAt);
        if (!isNaN(t)) when = t.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
      }
      html += '<li><a class="pfa-bell__row is-new" href="live.html">' +
        '<span class="pfa-bell__tag"' + (on ? ' data-live' : '') + '>' + (on ? '<span class="pfa-new__dot" aria-hidden="true"></span>Live now' : 'Live soon') + '</span>' +
        '<span class="pfa-bell__text"><span class="pfa-bell__title">' + esc(live.title) + '</span>' +
        '<span class="pfa-bell__meta">' + (on ? 'Watch, comment and ask a question' : (when ? esc(when) + ' · ' : '') + 'Send a question now') + '</span></span>' +
        '<span class="pfa-bell__go' + (on ? ' pfa-bell__go--play' : '') + '" aria-hidden="true">' + (on ? PLAY : ARROW) + '</span></a></li>';
    }
    BELL.list.slice(0, BELL_MAX).forEach(function (u, i) {
      var go = playable(u) || framed(u), p = poster(u);
      html += '<li><a class="pfa-bell__row' + (fresh(u) ? ' is-new' : '') + '" href="newsroom.html#u-' + esc(u.id) + '" data-i="' + i + '">' +
        /* the picture, over the kind's word: a picture that fails leaves the word */
        (p ? '<span class="pfa-bell__pic"><span>' + esc(u.kindLabel || 'News') + '</span>' + wholePic(p, '') + '</span>'
          : '<span class="pfa-bell__tag">' + esc(u.kindLabel || 'News') + '</span>') +
        '<span class="pfa-bell__text"><span class="pfa-bell__title">' + esc(u.title) + '</span>' +
        '<span class="pfa-bell__meta">' + (u.date ? esc(day(u.date)) + ' · ' : '') + esc(watchWord(u)) + '</span></span>' +
        '<span class="pfa-bell__go' + (go ? ' pfa-bell__go--play' : '') + '" aria-hidden="true">' + (go ? PLAY : ARROW) + '</span></a></li>';
    });
    return html;
  }
  function placeBox() {
    if (!box) return;
    var r = bell.getBoundingClientRect();
    var top = Math.max(8, Math.round(r.bottom + 8));
    var tabs = document.querySelector('.pfa-tabs');
    var below = tabs && tabs.getBoundingClientRect().height && getComputedStyle(tabs).display !== 'none' ? tabs.getBoundingClientRect().height : 0;
    box.style.top = top + 'px';
    box.style.maxHeight = Math.max(220, window.innerHeight - top - below - 12) + 'px';
  }
  function openBell() {
    if (!box) {
      box = document.createElement('div');
      box.className = 'pfa-bell'; box.id = 'pfaBell'; box.hidden = true;
      box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Updates from PFA');
      document.body.appendChild(box);
      box.addEventListener('click', function (e) {
        if (e.target.closest('[data-bell-x]')) { shutBell(true); return; }
        var row = e.target.closest('[data-i]');
        if (!row || e.metaKey || e.ctrlKey || e.shiftKey) return;
        var u = BELL.list[+row.getAttribute('data-i')];
        markSeen(u.id);
        if (playable(u) || framed(u)) { e.preventDefault(); shutBell(false); play(u, bell); }
      });
      document.addEventListener('click', function (e) {
        if (box && !box.hidden && !box.contains(e.target) && !bell.contains(e.target)) shutBell(false);
      });
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && box && !box.hidden) shutBell(true); });
      window.addEventListener('resize', placeBox);
    }
    var rows = bellRows();
    box.innerHTML = '<div class="pfa-bell__head"><p class="pfa-bell__name">Updates</p><button type="button" class="pfa-bell__x" data-bell-x>Close</button></div>' +
      (rows ? '<ol class="pfa-bell__list">' + rows + '</ol>' : '<p class="pfa-bell__none">Nothing new just now.</p>') +
      '<a class="pfa-bell__all" href="newsroom.html#from-pfa">See all in the Newsroom</a>';
    box.hidden = false;
    placeBox();
    bell.setAttribute('aria-expanded', 'true');
    notice(newIds());
    paintCount();
    var first = box.querySelector('.pfa-bell__row') || box.querySelector('.pfa-bell__x');
    if (first) first.focus({ preventScroll: true });
  }
  function shutBell(back) {
    if (!box || box.hidden) return;
    box.hidden = true;
    bell.setAttribute('aria-expanded', 'false');
    if (back) bell.focus();
  }
  function paintBell(list, live) {
    if (!bell) return;
    BELL.list = list; BELL.live = live;
    paintCount();
  }
  if (bell) {
    bell.setAttribute('aria-haspopup', 'dialog');
    bell.setAttribute('aria-expanded', 'false');
    bell.setAttribute('aria-controls', 'pfaBell');
    bell.addEventListener('click', function (e) {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      if (box && !box.hidden) shutBell(false); else openBell();
    });
  }

  /* ---------- the Newsroom feed ---------- */
  function paras(text) {
    return String(text || '').split(/\n{2,}/).map(function (p) { return p.trim(); }).filter(Boolean)
      .map(function (p) { return '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>'; });
  }
  function card(u, i, pos) {
    var m = u.media || {}, p = poster(u), media = '';
    var kindWord = m.kind === 'instagram' ? (m.reel ? 'Instagram reel' : 'Instagram post') : m.kind === 'facebook' ? (m.reel ? 'Facebook reel' : 'Facebook film') : m.kind === 'vimeo' ? 'Vimeo film' : 'Film';
    if (m.kind === 'facebook' && /^https:\/\/(www\.facebook\.com|fb\.watch)\//.test(m.url || '')) {
      /* Facebook's own player, in the card, at the film's real shape (owner,
         26 Nov 2026: "facebook video dimension should match the actual"): a
         reel stands nine by sixteen, a wide film sixteen by nine. It shows
         the film's own first frame and plays right there when pressed. */
      /* (29 Nov 2026) the update's picture and a play button, and the film
         plays right here in its card when pressed, never showing
         Facebook's "More in Video" (playFb) */
      media = '<div class="upd__media upd__media--still upd__media--fb' + (m.reel ? ' upd__media--tall' : '') + '" data-fbplay="' + i + '">' +
        '<button type="button" class="upd-fbcover" aria-label="' + esc(watchWord(u) + ': ' + u.title) + '">' + plate(u) +
        (p ? '<img src="' + esc(p) + '" alt="" loading="lazy" decoding="async" onerror="' + SWAP + '">' : '') +
        '<span class="upd__play"><span class="upd__chip">' + PLAY + '</span>' + esc(watchWord(u)) + '</span></button></div>';
    } else if (playable(u) || framed(u)) {
      var still = plate(u) + (p ? '<img src="' + esc(p) + '" alt="" loading="lazy" decoding="async" onerror="' + SWAP + '">'
        : m.kind === 'file' && !u.noPicture ? '<video src="' + esc(m.url) + '#t=1" muted playsinline preload="metadata" aria-hidden="true"></video>' : '');
      /* a reel stands tall wherever it is from, Instagram as Facebook, so
         two reels side by side are the same shape with their words beside
         them (owner, 2 Dec 2026, of an Instagram reel shown wide with its
         words under it next to a Facebook reel shown tall with its words
         beside it: "why is 1 up and 1 down..NCTs order is the standard") */
      media = '<button type="button" class="upd__media' + (m.reel ? ' upd__media--tall' : '') + '" data-play="' + i + '" aria-label="' + esc(watchWord(u) + ': ' + u.title) + '">' + still +
        '<span class="upd__play"><span class="upd__chip">' + PLAY + '</span>' + esc(watchWord(u)) + '</span></button>';
    } else if (u.photo && !u.noPicture) {
      media = '<figure class="upd__media upd__media--still" style="margin:0">' + plate(u) + wholePic(u.photo, u.photoAlt) + '</figure>';
    } else {
      media = '<figure class="upd__media upd__media--still" style="margin:0">' + plate(u) + '</figure>';
    }
    var ps = paras(u.body);
    var body = ps.length ? '<div class="upd__body">' + ps[0] + (ps.length > 1 ? '<div class="upd__rest" id="upd-rest-' + i + '" hidden>' + ps.slice(1).join('') + '</div>' : '') + '</div>' : '';
    var acts = '';
    if (ps.length > 1) acts += '<button type="button" class="upd__more" aria-expanded="false" aria-controls="upd-rest-' + i + '"><span class="upd__plus" aria-hidden="true">+</span>Read more</button>';
    if (u.link) {
      /* a web address, or a document such as a Board's advisory, opens in a new tab */
      var ext = /^https?:/.test(u.link) || /\.pdf$/i.test(u.link);
      acts += '<a class="upd__link" href="' + esc(u.link) + '"' + (ext ? ' target="_blank" rel="noopener"' : '') + '>' + esc(u.linkLabel || (ext ? 'Read the full story' : 'Find out more')) + '</a>';
    }
    /* a card made to be passed on (owner, 17 Dec 2026: "make a short sharable card as well") */
    if (u.card) acts += '<button type="button" class="upd__link upd__share" data-card="' + esc(u.card) + '" data-id="' + esc(u.id) + '" data-short="' + esc(u.short || '') + '" data-title="' + esc(u.title) + '"' + (/^https?:/.test(u.link) ? ' data-link="' + esc(u.link) + '" data-label="' + esc(u.linkLabel || 'Read more') + '"' : '') + '>Share the card</button>';
    acts += social(u);
    /* a photograph found on Wikimedia Commons names its photographer and licence (lib/auto-picture.js) */
    var credit = u.photoCredit && !u.noPicture && m.kind !== 'facebook' ? '<p class="upd__credit">' + esc(u.photoCredit) + '</p>' : '';
    return '<li class="upd__item" id="u-' + esc(u.id) + '"' + ((pos == null ? i : pos) >= FIRST ? ' data-later hidden' : '') + '>' + media + credit +
      '<p class="upd__meta"><span class="upd__tag" data-kind="' + esc(u.kind) + '">' + esc(u.kindLabel) + '</span><time datetime="' + esc(u.date) + '">' + esc(day(u.date)) + '</time></p>' +
      '<h3 class="upd__name">' + esc(u.title) + '</h3>' + body +
      (acts ? '<div class="upd__acts">' + acts + '</div>' : '') + '</li>';
  }
  /* Facebook draws its player at the width and height it is told, so each
     frame is told its own, once it has its place on the page; a frame still
     hidden under + More is told when it is shown */
  function sizeFb() {
    if (!feed) return;
    [].forEach.call(feed.querySelectorAll('iframe[data-fb]'), function (f) {
      var w = Math.round(f.clientWidth), h = Math.round(f.clientHeight);
      if (!w || !h || f.getAttribute('src')) return;
      f.src = f.getAttribute('data-fb') + '&width=' + w + '&height=' + h;
    });
  }
  /* One section of the feed: its heading, the first three, the rest under
     + More. `idx` are the updates' places in the whole list, so a film
     still plays from the one player that holds them all. */
  /* Notices read like a magazine front (owner, 17 Dec 2026, "isnt this
     layout getting difficult to read and consume", with a magazine page:
     "try this kinda layout"): the newest across the top, its words beside
     its picture, the rest in columns with a fine rule between. Each shows
     only a kicker, a headline in the site's display face and one sentence;
     the rest of the words, the link and the card wait under + Read more. */
  var MAG_FIRST = 4;
  /* A book kept with an update (lib/site-updates.js bookOf), read here in
     the page like a book: two pages side by side on a wide screen, the
     cover and the last page alone; one page at a time on a phone, turned
     by the chevrons, the arrow keys or a swipe. Its PDF to keep. Owner,
     17 Dec 2026: "create a book and add it to notices". */
  var BOOKS = {};
  var CHEV_L = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.5 4.5 8 12l7.5 7.5" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
  var CHEV_R = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 4.5 16 12l-7.5 7.5" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
  var bookBox = null, bookNow = null, bookAt = 0, bookFrom = null;
  function twoUp() { return window.innerWidth >= 900 && window.innerWidth > window.innerHeight; }
  function spreads(n) {
    if (!twoUp()) return Array.from({ length: n }, function (_, i) { return [i]; });
    var out = [[0]];
    for (var i = 1; i < n; i += 2) out.push(i + 1 < n ? [i, i + 1] : [i]);
    return out;
  }
  function bookPaint() {
    var b = bookNow.book, all = spreads(b.pages.length);
    if (bookAt > all.length - 1) bookAt = all.length - 1;
    var sp = all[bookAt];
    bookBox.querySelector('.pfa-book__spread').innerHTML = sp.map(function (k) {
      return '<img src="' + esc(b.pages[k]) + '" alt="Page ' + (k + 1) + ' of ' + b.pages.length + '" style="aspect-ratio:' + b.w + ' / ' + b.h + '" decoding="async">';
    }).join('');
    bookBox.querySelector('.pfa-book__spread').setAttribute('data-n', sp.length);
    bookBox.querySelector('.pfa-book__at').textContent = sp.length > 1 ? 'Pages ' + (sp[0] + 1) + ' and ' + (sp[1] + 1) + ' of ' + b.pages.length : 'Page ' + (sp[0] + 1) + ' of ' + b.pages.length;
    bookBox.querySelector('.pfa-book__prev').disabled = bookAt === 0;
    bookBox.querySelector('.pfa-book__next').disabled = bookAt === all.length - 1;
    /* the next spread is fetched before it is asked for */
    (all[bookAt + 1] || []).forEach(function (k) { var im = new Image(); im.src = b.pages[k]; });
  }
  function bookTurn(d) {
    var all = spreads(bookNow.book.pages.length), to = bookAt + d;
    if (to < 0 || to > all.length - 1) return;
    bookAt = to; bookPaint();
  }
  function bookShut() {
    if (!bookBox || bookBox.hidden) return;
    bookBox.hidden = true;
    document.documentElement.classList.remove('pfa-book-open');
    if (bookFrom && bookFrom.focus) { try { bookFrom.focus({ preventScroll: true }); } catch (e) { bookFrom.focus(); } }
  }
  function openBook(id, from) {
    var u = BOOKS[id];
    if (!u || !u.book) return;
    if (!bookBox) {
      bookBox = document.createElement('div');
      bookBox.className = 'pfa-book';
      bookBox.setAttribute('role', 'dialog');
      bookBox.setAttribute('aria-modal', 'true');
      bookBox.hidden = true;
      bookBox.innerHTML = '<div class="pfa-book__bar"><p class="pfa-book__name"></p><p class="pfa-book__at" aria-live="polite"></p>' +
        '<a class="pfa-book__pdf" download>Download the book</a><button type="button" class="pfa-close pfa-book__x">Close</button></div>' +
        '<div class="pfa-book__stage"><button type="button" class="pfa-book__prev" aria-label="Previous page">' + CHEV_L + '</button>' +
        '<div class="pfa-book__spread"></div><button type="button" class="pfa-book__next" aria-label="Next page">' + CHEV_R + '</button></div>';
      document.body.appendChild(bookBox);
      bookBox.querySelector('.pfa-book__x').addEventListener('click', bookShut);
      bookBox.querySelector('.pfa-book__prev').addEventListener('click', function () { bookTurn(-1); });
      bookBox.querySelector('.pfa-book__next').addEventListener('click', function () { bookTurn(1); });
      document.addEventListener('keydown', function (e) {
        if (!bookBox || bookBox.hidden) return;
        if (e.key === 'Escape') { e.preventDefault(); bookShut(); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); bookTurn(1); }
        else if (e.key === 'ArrowLeft') { e.preventDefault(); bookTurn(-1); }
        else if (e.key === 'Tab') {
          var f = [].filter.call(bookBox.querySelectorAll('a[href], button:not([disabled])'), function (x) { return x.offsetParent !== null; });
          if (!f.length) return;
          if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
          else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
        }
      });
      var x0 = null, y0 = null;
      bookBox.addEventListener('touchstart', function (e) { if (e.touches.length === 1) { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; } else x0 = null; }, { passive: true });
      bookBox.addEventListener('touchend', function (e) {
        if (x0 == null) return;
        var t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0; x0 = null;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) bookTurn(dx < 0 ? 1 : -1);
      }, { passive: true });
      window.addEventListener('resize', function () { if (bookBox && !bookBox.hidden) bookPaint(); });
    }
    bookNow = u; bookAt = 0; bookFrom = from || null;
    bookBox.setAttribute('aria-label', 'Book: ' + (u.book.title || u.title));
    bookBox.querySelector('.pfa-book__name').textContent = u.book.title || u.title;
    var pdf = bookBox.querySelector('.pfa-book__pdf');
    if (u.book.pdf) { pdf.href = u.book.pdf.charAt(0) === '/' ? u.book.pdf : '/' + u.book.pdf; pdf.hidden = false; } else pdf.hidden = true;
    bookPaint();
    bookBox.hidden = false;
    document.documentElement.classList.add('pfa-book-open');
    bookBox.querySelector('.pfa-book__x').focus();
  }
  /* Flashcards kept with an update (lib/site-updates.js cardsOf): one card
     at a time, the question first, the answer on a tap; turned by the
     chevrons, the dots, the arrow keys or a swipe. In the site's own light
     theme and type. Owner, 17 Dec 2026, with In Transit's cards: "update.
     and ensure the styling is in line with the theme". A report goes to
     the site's own Report cruelty form. */
  var cardBox = null, cardNow = null, cardAt = 0, cardBack = false, cardFrom = null, cardSwiped = false;
  function cardPaint(soft) {
    var deck = cardNow.cards, c = deck[cardAt];
    var face = cardBox.querySelector('.pfa-cards__card');
    cardBox.querySelector('.pfa-cards__topic').textContent = c.t;
    cardBox.querySelector('.pfa-cards__q').textContent = c.q;
    var a = cardBox.querySelector('.pfa-cards__a');
    a.textContent = c.a; a.hidden = !cardBack;
    var src = cardBox.querySelector('.pfa-cards__src');
    src.textContent = cardBack ? c.s : ''; src.hidden = !cardBack || !c.s;
    face.classList.toggle('is-back', cardBack);
    var flip = cardBox.querySelector('.pfa-cards__flip');
    flip.textContent = cardBack ? 'Show the question' : 'Show the answer';
    flip.setAttribute('aria-expanded', cardBack ? 'true' : 'false');
    cardBox.querySelector('.pfa-cards__at').textContent = 'Card ' + (cardAt + 1) + ' of ' + deck.length;
    cardBox.querySelector('.pfa-cards__prev').disabled = cardAt === 0;
    var last = cardAt === deck.length - 1;
    cardBox.querySelector('.pfa-cards__next').disabled = last;
    cardBox.querySelector('.pfa-cards__again').hidden = !last;
    cardBox.querySelector('.pfa-cards__end').hidden = !last;
    cardBox.querySelector('.pfa-cards__dots').innerHTML = deck.map(function (_, j) {
      return '<button type="button" data-card-go="' + j + '" aria-label="Card ' + (j + 1) + '"' + (j === cardAt ? ' aria-current="true"' : '') + '><i></i></button>';
    }).join('');
    if (!soft && face.animate) { try { face.animate([{ opacity: 0.55, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 190, easing: 'ease-out' }); } catch (e) { /* none */ } }
  }
  function cardGo(i) {
    var n = cardNow.cards.length;
    if (i < 0 || i > n - 1) return;
    cardAt = i; cardBack = false; cardPaint();
  }
  function cardFlip() { cardBack = !cardBack; cardPaint(true); }
  function cardShut() {
    if (!cardBox || cardBox.hidden) return;
    cardBox.hidden = true;
    document.documentElement.classList.remove('pfa-book-open');
    if (cardFrom && cardFrom.focus) { try { cardFrom.focus({ preventScroll: true }); } catch (e) { cardFrom.focus(); } }
  }
  function openCards(id, from) {
    var u = BOOKS[id];
    if (!u || !u.cards || !u.cards.length) return;
    if (!cardBox) {
      cardBox = document.createElement('div');
      cardBox.className = 'pfa-cards';
      cardBox.setAttribute('role', 'dialog');
      cardBox.setAttribute('aria-modal', 'true');
      cardBox.hidden = true;
      cardBox.innerHTML = '<div class="pfa-cards__bar"><p class="pfa-cards__name"></p><p class="pfa-cards__at" aria-live="polite"></p><button type="button" class="pfa-close pfa-cards__x">Close</button></div>' +
        '<div class="pfa-cards__stage"><div class="pfa-cards__card"><p class="pfa-cards__topic"></p><h2 class="pfa-cards__q"></h2>' +
        '<p class="pfa-cards__a" aria-live="polite" hidden></p><div class="pfa-cards__foot"><p class="pfa-cards__src" hidden></p>' +
        '<button type="button" class="pfa-cards__flip" aria-expanded="false">Show the answer</button></div></div>' +
        '<div class="pfa-cards__nav"><button type="button" class="pfa-cards__prev" aria-label="Previous card">' + CHEV_L + '</button>' +
        '<div class="pfa-cards__dots"></div><button type="button" class="pfa-cards__next" aria-label="Next card">' + CHEV_R + '</button></div>' +
        '<p class="pfa-cards__end"><button type="button" class="pfa-cards__again" hidden>Start again</button></p>' +
        '<p class="pfa-cards__note"><span class="pfa-cards__about"></span> Saw something on the road? <a href="/report.html">Report cruelty</a></p></div>';
      document.body.appendChild(cardBox);
      cardBox.querySelector('.pfa-cards__x').addEventListener('click', cardShut);
      cardBox.querySelector('.pfa-cards__prev').addEventListener('click', function () { cardGo(cardAt - 1); });
      cardBox.querySelector('.pfa-cards__next').addEventListener('click', function () { cardGo(cardAt + 1); });
      cardBox.querySelector('.pfa-cards__again').addEventListener('click', function () { cardGo(0); cardBox.querySelector('.pfa-cards__flip').focus(); });
      cardBox.querySelector('.pfa-cards__flip').addEventListener('click', function (e) { e.stopPropagation(); cardFlip(); });
      cardBox.querySelector('.pfa-cards__card').addEventListener('click', function () { if (cardSwiped) { cardSwiped = false; return; } cardFlip(); });
      cardBox.querySelector('.pfa-cards__dots').addEventListener('click', function (e) { var d = e.target.closest('[data-card-go]'); if (d) cardGo(+d.getAttribute('data-card-go')); });
      /* keys work wherever the focus is while the cards are open (a tap on
         the card itself leaves no focus inside) */
      document.addEventListener('keydown', function (e) {
        if (!cardBox || cardBox.hidden) return;
        if (e.key === 'Escape') { e.preventDefault(); cardShut(); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); cardGo(cardAt + 1); }
        else if (e.key === 'ArrowLeft') { e.preventDefault(); cardGo(cardAt - 1); }
        else if (e.key === 'Tab') {
          var f = [].filter.call(cardBox.querySelectorAll('a[href], button:not([disabled])'), function (x) { return x.offsetParent !== null; });
          if (!f.length) return;
          if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
          else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
        }
      });
      var x0 = null, y0 = null;
      var face = cardBox.querySelector('.pfa-cards__card');
      face.addEventListener('touchstart', function (e) { if (e.touches.length === 1) { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; } else x0 = null; }, { passive: true });
      face.addEventListener('touchend', function (e) {
        if (x0 == null) return;
        var t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0; x0 = null;
        if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.5) { cardSwiped = true; setTimeout(function () { cardSwiped = false; }, 400); cardGo(cardAt + (dx < 0 ? 1 : -1)); }
      }, { passive: true });
    }
    cardNow = u; cardAt = 0; cardBack = false; cardFrom = from || null;
    var name = (u.book && u.book.title) || u.title;
    cardBox.setAttribute('aria-label', 'Flashcards: ' + name);
    cardBox.querySelector('.pfa-cards__name').textContent = name;
    cardBox.querySelector('.pfa-cards__about').textContent = u.cardsNote || '';
    cardPaint(true);
    cardBox.hidden = false;
    document.documentElement.classList.add('pfa-book-open');
    cardBox.querySelector('.pfa-cards__flip').focus();
  }
  document.addEventListener('click', function (e) {
    var o = e.target.closest && e.target.closest('[data-book]');
    if (o) { e.preventDefault(); openBook(o.getAttribute('data-book'), o); return; }
    var k = e.target.closest && e.target.closest('[data-cards]');
    if (k) { e.preventDefault(); openCards(k.getAttribute('data-cards'), k); return; }
    /* the full piece, in the site's own Instagram frame */
    var ps = e.target.closest && e.target.closest('[data-post]');
    var pu = ps && BOOKS[ps.getAttribute('data-post')];
    if (pu && pu.post) { e.preventDefault(); markSeen(pu.id); insta({ title: pu.title, article: true, media: { kind: 'instagram', id: pu.post.id, reel: false } }, ps); }
  });
  function splitFirst(t) {
    t = String(t || '').trim();
    var re = /([.!?])(\s+)(?=[A-Z0-9"'(\u0900-\u097f])/g, m;
    while ((m = re.exec(t))) {
      var before = t.slice(0, m.index);
      if (/\b(Smt|Shri|Sh|Dr|Mr|Mrs|Ms|No|St|vs|Govt|Dept|Art|Sec|Prof|Hon|Jr|Sr|Ltd|Co)$/i.test(before) || /\b[A-Z]$/.test(before)) continue;
      return [t.slice(0, m.index + 1), t.slice(m.index + 1).trim()];
    }
    return [t, ''];
  }
  function note(u, i, k) {
    var ps = String(u.body || '').split(/\n{2,}/).map(function (x) { return x.trim(); }).filter(Boolean);
    var first = splitFirst(ps[0] || '');
    var restPs = (first[1] ? [first[1]] : []).concat(ps.slice(1));
    var rest = restPs.map(function (x) { return '<p>' + esc(x).replace(/\n/g, '<br>') + '</p>'; }).join('');
    var acts = '';
    if (u.link) {
      var ext = /^https?:/.test(u.link) || /\.pdf$/i.test(u.link);
      acts += '<a class="upd__link" href="' + esc(u.link) + '"' + (ext ? ' target="_blank" rel="noopener"' : '') + '>' + esc(u.linkLabel || (ext ? 'Read the full story' : 'Find out more')) + '</a>';
    }
    if (u.card) acts += '<button type="button" class="upd__link upd__share" data-card="' + esc(u.card) + '" data-id="' + esc(u.id) + '" data-short="' + esc(u.short || '') + '" data-title="' + esc(u.title) + '"' + (/^https?:/.test(u.link) ? ' data-link="' + esc(u.link) + '" data-label="' + esc(u.linkLabel || 'Read more') + '"' : '') + '>Share the card</button>';
    acts = acts ? '<div class="mag__acts">' + acts + '</div>' : '';
    if (u.book || u.cards || u.post) BOOKS[u.id] = u;
    var fig = u.photo && !u.noPicture ? '<figure class="mag__pic">' + wholePic(u.photo, u.photoAlt) + '</figure>' : '';
    if (fig && u.book) fig = '<button type="button" class="mag__picbtn" data-book="' + esc(u.id) + '" aria-label="Open the book ' + esc(u.book.title || u.title) + '">' + fig + '</button>';
    else if (fig && u.post) fig = '<button type="button" class="mag__picbtn" data-post="' + esc(u.id) + '" aria-label="' + esc(u.post.label) + '">' + fig + '</button>';
    var pic = fig ? fig + (u.photoCredit ? '<p class="mag__credit">' + esc(u.photoCredit) + '</p>' : '') : '';
    var bookBtn = (u.post ? '<button type="button" class="upd__link mag__post" data-post="' + esc(u.id) + '">' + esc(u.post.label || 'Read the full article') + '</button>' : '') + (u.book ? '<button type="button" class="upd__link mag__book" data-book="' + esc(u.id) + '">Open the book</button>' : '') +
      (u.cards && u.cards.length ? '<button type="button" class="upd__link mag__cards" data-cards="' + esc(u.id) + '">Flashcards</button>' : '');
    var more = rest
      ? '<div class="mag__rest upd__rest" id="upd-rest-' + i + '" hidden>' + rest + acts + '</div>' +
        '<div class="mag__acts mag__acts--top"><button type="button" class="upd__more mag__more" aria-expanded="false" aria-controls="upd-rest-' + i + '"><span class="upd__plus" aria-hidden="true">+</span>Read more</button>' + bookBtn + social(u) + '</div>'
      : '<div class="mag__acts mag__acts--top">' + bookBtn + acts.replace(/^<div class="mag__acts">|<\/div>$/g, '') + social(u) + '</div>';
    return '<li class="upd__item mag__item' + (k === 0 ? ' mag__lead' : '') + '" id="u-' + esc(u.id) + '"' + (k >= MAG_FIRST ? ' data-later hidden' : '') + '>' +
      (pic ? '<div class="mag__media">' + pic + '</div>' : '') +
      '<div class="mag__text"><p class="mag__kicker"><span data-kind="' + esc(u.kind) + '">' + esc(u.kindLabel) + '</span><time datetime="' + esc(u.date) + '">' + esc(day(u.date)) + '</time></p>' +
      '<h3 class="mag__name">' + esc(u.title) + '</h3>' +
      (first[0] ? '<p class="mag__dek">' + esc(first[0]) + '</p>' : '') + more + '</div></li>';
  }
  function magazine(list, idx) {
    return '<ol class="mag" data-n="' + Math.min(idx.length - 1, 3) + '">' + idx.map(function (i, k) { return note(list[i], i, k); }).join('') + '</ol>';
  }
  function part(list, idx, id, title, one, many) {
    if (!idx.length) return '';
    if (id === 'notices') {
      var left = idx.length - MAG_FIRST;
      return '<section class="upd__part upd__part--mag" id="' + id + '" aria-labelledby="' + id + '-title"><div class="upd__head"><h2 class="upd__title" id="' + id + '-title">' + esc(title) + '</h2>' +
        '<p class="upd__count">' + idx.length + ' ' + (idx.length === 1 ? one : many) + '</p></div>' + magazine(list, idx) +
        (left > 0 ? '<div class="upd__all"><button type="button" class="upd__more" data-all aria-expanded="false"><span class="upd__plus" aria-hidden="true">+</span>' + left + ' more ' + (left === 1 ? one : many) + '</button></div>' : '') +
        '</section>';
    }
    var more = idx.length - FIRST;
    var band = id === 'videos' ? strip(list, idx) : '';
    return '<section class="upd__part' + (band ? ' has-strip' : '') + '" id="' + id + '" aria-labelledby="' + id + '-title"><div class="upd__head"><h2 class="upd__title" id="' + id + '-title">' + esc(title) + '</h2>' +
      '<p class="upd__count">' + idx.length + ' ' + (idx.length === 1 ? one : many) + '</p></div>' + band +
      '<ol class="upd__list" data-n="' + Math.min(idx.length, 3) + '">' + idx.map(function (i, k) { return card(list[i], i, k); }).join('') + '</ol>' +
      (more > 0 ? '<div class="upd__all"><button type="button" class="upd__more" data-all aria-expanded="false"><span class="upd__plus" aria-hidden="true">+</span>' + more + ' more ' + (more === 1 ? one : many) + '</button></div>' : '') +
      '</section>';
  }
  /* Videos as a strip on a wide screen (owner, 11 Dec 2026, with a
     recording of a site whose stories open one at a time across a row:
     "can the videos appear like this in the newsroom?"). One film lies open
     across the row, its picture whole (a reel standing tall at the right,
     a wide film filling the panel), its title, kind, date, words and a
     Watch button over the same picture blurred; the others wait beside it
     as narrow blurred slices. Pointing at a slice, moving to it with Tab or
     pressing it opens it. A picture is never cut: it is shown whole, and
     the blur fills what is left. On a phone the films are the cards. */
  function strip(list, idx) {
    if (idx.length < 2) return '';
    var panels = idx.map(function (i, k) {
      var u = list[i], m = u.media || {}, p = poster(u), ps = paras(u.body);
      var tall = !!m.reel;
      return '<li class="upd-strip__panel' + (tall ? ' is-tall' : ' is-wide') + (k === 0 ? ' is-open' : '') + '" data-k="' + k + '" data-id="' + esc(u.id) + '">' +
        '<span class="upd-strip__blur" aria-hidden="true">' + (p ? '<img src="' + esc(p) + '" alt="" loading="lazy" decoding="async" onerror="' + SWAP + '">' : '') + '</span>' +
        (p ? '<img class="upd-strip__pic" src="' + esc(p) + '" alt="" loading="lazy" decoding="async" onerror="' + SWAP + '">' : '') +
        '<button type="button" class="upd-strip__open" aria-expanded="' + (k === 0) + '" aria-label="' + esc('Show: ' + u.title) + '"></button>' +
        '<div class="upd-strip__words">' +
          '<h3 class="upd-strip__title">' + esc(u.title) + '</h3>' +
          '<div class="upd-strip__foot">' +
            '<p class="upd__meta"><span class="upd__tag" data-kind="' + esc(u.kind) + '">' + esc(u.kindLabel) + '</span><time datetime="' + esc(u.date) + '">' + esc(day(u.date)) + '</time></p>' +
            (ps.length ? '<div class="upd-strip__body">' + ps.join('') + '</div>' : '') +
            '<button type="button" class="upd-strip__watch" data-play="' + i + '"><span class="upd__chip">' + PLAY + '</span>' + esc(watchWord(u)) + '</button>' +
          '</div>' +
        '</div></li>';
    }).join('');
    return '<ol class="upd-strip" style="--n:' + idx.length + '">' + panels + '</ol>';
  }
  /* an update asked for by its address or from Latest: when the strip is
     what is shown, its panel opens and the strip comes into view */
  var stripOpen = null;
  function stripShow(id) {
    var box = feed && feed.querySelector('.upd-strip');
    if (!box || !box.offsetParent || !stripOpen) return false;
    var li = box.querySelector('[data-id="' + String(id).replace(/[^\w-]/g, '') + '"]');
    if (!li) return false;
    stripOpen(li);
    setTimeout(function () { try { box.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { box.scrollIntoView(); } }, 60);
    return true;
  }
  function stripWire(scope) {
    var box = scope && scope.querySelector('.upd-strip');
    if (!box) return;
    var panels = [].slice.call(box.children), t = 0;
    stripOpen = function (li) { open(li); };
    function open(li) {
      if (!li || li.classList.contains('is-open')) return;
      panels.forEach(function (o) {
        var on = o === li;
        o.classList.toggle('is-open', on);
        o.querySelector('.upd-strip__open').setAttribute('aria-expanded', String(on));
      });
    }
    panels.forEach(function (li) {
      li.addEventListener('mouseenter', function () { clearTimeout(t); t = setTimeout(function () { open(li); }, 140); });
      li.addEventListener('mouseleave', function () { clearTimeout(t); });
      li.querySelector('.upd-strip__open').addEventListener('click', function () { open(li); var w = li.querySelector('.upd-strip__watch'); if (w) setTimeout(function () { try { w.focus({ preventScroll: true }); } catch (e) { w.focus(); } }, 380); });
      li.addEventListener('focusin', function () { open(li); });
    });
  }
  /* Videos with reels and wide films together (owner, 11 Dec 2026, the
     NDTV film beside a reel left an empty block under it): reels pair up,
     two to a row, each standing tall beside its words; a wide film takes a
     row of its own, lying wide beside its words; a reel left over takes the
     row with its words beside it. Worked out over what is shown, again when
     + More shows the rest. */
  function shapeVideos(scope) {
    var box = scope && scope.querySelector('#videos .upd__list');
    if (!box) return;
    var items = [].slice.call(box.children).filter(function (li) { return !li.hidden; });
    var reels = items.filter(function (li) { return li.querySelector(':scope > .upd__media--tall'); });
    items.forEach(function (li) {
      var tall = reels.indexOf(li) >= 0;
      li.classList.toggle('upd__item--wide', !tall);
      li.classList.toggle('upd__item--alone', tall && reels.length % 2 === 1 && li === reels[reels.length - 1]);
    });
    box.setAttribute('data-shaped', '');
  }
  function paintFeed(list) {
    if (!feed || !list.length) return;
    var nav = document.querySelector('.nr-desks');
    if (feed.hasAttribute('data-split')) {
      /* The Newsroom in sections (owner, 29 Nov 2026: "have proper sections
         within newsroom page.. for articles. videos etc"): what can be
         watched under Videos, the rest under Notices, each named in the
         strap, Videos first */
      var vids = [], notes = [];
      list.forEach(function (u, i) { (playable(u) || framed(u) ? vids : notes).push(i); });
      feed.innerHTML = part(list, vids, 'videos', 'Videos', 'video', 'videos') + part(list, notes, 'notices', 'Notices', 'notice', 'notices');
      shapeVideos(feed);
      stripWire(feed);
      feed.removeAttribute('aria-label');
      if (nav) {
        /* named in the strap in the page's own order: after Top stories, which comes first */
        var after = nav.querySelector('a[href="#front"]');
        [['notices', 'Notices', notes], ['videos', 'Videos', vids]].forEach(function (x) {
          if (!x[2].length || nav.querySelector('a[href="#' + x[0] + '"]')) return;
          var a = document.createElement('a'); a.href = '#' + x[0]; a.textContent = x[1];
          nav.insertBefore(a, after ? after.nextSibling : nav.firstChild);
        });
      }
    } else {
      var more = list.length - FIRST;
      feed.innerHTML = '<div class="upd__head"><h2 class="upd__title" id="from-pfa-title">From PFA</h2>' +
        '<p class="upd__count">' + list.length + (list.length === 1 ? ' update' : ' updates') + '</p></div>' +
        '<ol class="upd__list" data-n="' + Math.min(list.length, 3) + '">' + list.map(function (u, i) { return card(u, i); }).join('') + '</ol>' +
        (more > 0 ? '<div class="upd__all"><button type="button" class="upd__more" data-all aria-expanded="false"><span class="upd__plus" aria-hidden="true">+</span>' + more + ' more ' + (more === 1 ? 'update' : 'updates') + '</button></div>' : '');
      feed.setAttribute('aria-labelledby', 'from-pfa-title');
      if (nav && !nav.querySelector('a[href="#from-pfa"]')) {
        var a = document.createElement('a'); a.href = '#from-pfa'; a.textContent = 'From PFA';
        nav.insertBefore(a, nav.firstChild);
      }
    }
    feed.hidden = false;
    sizeFb();
    /* arrived at a section the script has only now drawn */
    var at = /^#(videos|notices|from-pfa)$/.exec(location.hash || '');
    var to = at && document.getElementById(at[1]);
    if (to) setTimeout(function () { try { to.scrollIntoView({ block: 'start' }); } catch (e) { to.scrollIntoView(); } }, 60);
    /* the card is fetched as the hand reaches for the button, so the share
       sheet opens at once on the tap (a phone allows it only straight away) */
    function cardBlob(btn) {
      if (!btn._card) btn._card = fetch(btn.getAttribute('data-card')).then(function (r) { if (!r.ok) throw new Error('card'); return r.blob(); });
      return btn._card;
    }
    ['pointerdown', 'focusin', 'mouseover'].forEach(function (ev) {
      feed.addEventListener(ev, function (e) {
        var sh = e.target.closest && e.target.closest('.upd__share');
        if (sh) cardBlob(sh).then(function (b) { sh._blob = b; }, function () { sh._card = null; });
      }, { passive: true });
    });
    function shareSaid(btn, words) {
      btn.textContent = words;
      clearTimeout(btn._said);
      btn._said = setTimeout(function () { btn.textContent = 'Share the card'; }, 2600);
    }
    function shareCard(btn) {
      var id = btn.getAttribute('data-id'), title = btn.getAttribute('data-title');
      var short = btn.getAttribute('data-short');
      var url = short ? location.origin + '/n/' + short : location.origin + '/newsroom.html#u-' + id;
      /* the Board's circular travels with the card, its link alive in the message */
      var more = btn.getAttribute('data-link') ? '\n' + btn.getAttribute('data-label') + ': ' + btn.getAttribute('data-link') : '';
      var name = btn.getAttribute('data-card').split('/').pop();
      function go(b) {
        var file = null;
        try { file = new File([b], name, { type: b.type || 'image/jpeg' }); } catch (e) { file = null; }
        if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
          return navigator.share({ files: [file], title: title, text: title + more + '\n' + url }).catch(function (e) {
            if (e && e.name === 'NotAllowedError') shareSaid(btn, 'Tap again to share');
          });
        }
        /* a computer: the card is saved and the link copied, to paste beside it */
        var a = document.createElement('a');
        a.href = URL.createObjectURL(b); a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
        var copied = navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(url) : Promise.reject();
        copied.then(function () { shareSaid(btn, 'Card saved, link copied'); }, function () { shareSaid(btn, 'Card saved'); });
      }
      if (btn._blob) { go(btn._blob); return; }
      cardBlob(btn).then(function (b) { btn._blob = b; go(b); }, function () { btn._card = null; window.open(btn.getAttribute('data-card'), '_blank', 'noopener'); });
    }
    function said(btn, words, back) {
      btn.textContent = words;
      clearTimeout(btn._said);
      btn._said = setTimeout(function () { btn.textContent = back; }, 2600);
    }
    /* Share: the phone's share sheet with the piece's short link; a computer copies it */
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
    /* Upvote: shown at once, put right if the server says otherwise */
    function upvote(btn) {
      var id = btn.getAttribute('data-vote');
      var on = btn.getAttribute('aria-pressed') !== 'true';
      var n = Number(btn.getAttribute('data-n')) || 0;
      var key = voter();
      function show(state, count) {
        btn.setAttribute('aria-pressed', String(state)); btn.setAttribute('data-n', String(count));
        btn.innerHTML = voteInner(state, count);
        var t = btn.getAttribute('aria-label').replace(/^(Upvoted|Upvote): /, '').replace(/, \d+ votes?$/, '');
        btn.setAttribute('aria-label', (state ? 'Upvoted' : 'Upvote') + ': ' + t + (count ? ', ' + count + (count === 1 ? ' vote' : ' votes') : ''));
      }
      if (!key || btn._busy) return;
      btn._busy = true;
      show(on, Math.max(0, n + (on ? 1 : -1)));
      fetch('/api/updates/vote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: id, key: key, on: on }) })
        .then(function (r) { return r.json().catch(function () { return {}; }); })
        .then(function (j) {
          btn._busy = false;
          if (j && typeof j.votes === 'number') { setVoted(id, !!j.voted); show(!!j.voted, j.voted ? Math.max(1, j.votes) : j.votes); return; }
          show(!on, n);
        }, function () { btn._busy = false; show(!on, n); });
    }
    feed.addEventListener('click', function (e) {
      var vb = e.target.closest('.upd__vote');
      if (vb) { upvote(vb); return; }
      var sl = e.target.closest('.upd__shortshare');
      if (sl) { shareLink(sl); return; }
      var sh = e.target.closest('.upd__share');
      if (sh) { shareCard(sh); return; }
      var fbBox = e.target.closest('[data-fbplay]');
      if (fbBox && !fbBox.querySelector('.upd-fbwrap')) {
        var fu = list[+fbBox.getAttribute('data-fbplay')];
        markSeen(fu.id);
        playFb(fu.media, fu, fbBox, Math.round(fbBox.clientWidth) || 360, function () { return document.body.contains(fbBox); });
        return;
      }
      var b = e.target.closest('[data-play]');
      if (b) { play(list[+b.getAttribute('data-play')], b); return; }
      var all = e.target.closest('[data-all]');
      if (all) {
        var scope = all.closest('.upd__part') || feed;
        scope.querySelectorAll('[data-later]').forEach(function (li) { li.hidden = false; });
        shapeVideos(feed);
        sizeFb();
        all.parentNode.hidden = true;
        var next = scope.querySelectorAll('.upd__item')[FIRST];
        var focus = next && next.querySelector('button, a');
        if (focus) focus.focus();
        return;
      }
      var m = e.target.closest('.upd__more[aria-controls]');
      if (m) {
        var rest = document.getElementById(m.getAttribute('aria-controls'));
        var open = m.getAttribute('aria-expanded') !== 'true';
        if (rest) rest.hidden = !open;
        m.setAttribute('aria-expanded', open ? 'true' : 'false');
        m.innerHTML = '<span class="upd__plus" aria-hidden="true">' + '+' + '</span>' + (open ? 'Show less' : 'Read more');
      }
    });
    list.forEach(function (u) { markSeen(u.id); });
    /* arrived from the bell: that update, shown and marked */
    var h = /^#u-([\w-]+)$/.exec(location.hash || '');
    if (h && stripShow(h[1])) h = null;
    if (h) {
      var li = document.getElementById('u-' + h[1]);
      if (li) {
        li.hidden = false; li.classList.add('is-target'); sizeFb();
        var r = li.querySelector('.upd__rest'); if (r) { r.hidden = false; var mb = li.querySelector('.upd__more[aria-controls]'); if (mb) { mb.setAttribute('aria-expanded', 'true'); mb.innerHTML = '<span class="upd__plus" aria-hidden="true">+</span>Show less'; } }
        setTimeout(function () { try { li.scrollIntoView({ block: 'start' }); } catch (e) { li.scrollIntoView(); } }, 60);
      }
    }
  }

  var api = '/api/updates';
  fetch(api, { credentials: 'omit' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
    if (!d) { arrived(); return; }
    /* the Newsroom's own stories read their upvotes from here (assets/newsroom.js) */
    window.PFA_UPDATES_DATA = d;
    try { document.dispatchEvent(new CustomEvent('pfa:updates', { detail: d })); } catch (e) { /* an old browser */ }
    LIST = onePicEach(Array.isArray(d.updates) ? d.updates.filter(function (u) { return u && u.id && u.title; }) : []);
    paintBell(LIST, d.live || null);
    paintFeed(LIST);
    paintLatest(LIST);
    arrive();
  }).catch(function () { /* the page stays as it was */ arrived(); });

  /* A film's own link plays it (owner, 11 Dec 2026: "the url should
     actually play the video"): newsroom.html#watch-<id>, with ?t=95 for a
     moment in it, opens straight into the film, on any page with the bell.
     A link copied before films had their own addresses, #theatre-long?f=2
     on a page with no film wall of its own, plays the second film from PFA. */
  function arrive() {
    var h = location.hash || '';
    var w = /^#watch-([\w-]+)(?:\?t=(\d+))?$/.exec(h);
    if (w) {
      var u = LIST.filter(function (x) { return x.id === w[1]; })[0];
      if (u) play(u, null, Number(w[2]) || 0); else arrived();
      return;
    }
    var o = /^#theatre-long\?f=(\d+)(?:&t=(\d+))?$/.exec(h);
    if (o && !document.querySelector('script[src*="assets/theatre.js"]:not([data-lazy])')) {
      /* counted oldest first, so a link copied when there was one film keeps
         naming that film however many are added after it */
      var films = LIST.filter(playable).slice().sort(function (a, b) { return String(a.date).localeCompare(String(b.date)) || String(a.id).localeCompare(String(b.id)); });
      var f = films[Number(o[1]) - 1];
      if (!f) { arrived(); return; }
      /* played where it was opened, at once, with no second page to load
         (the home page stays hidden behind the film); the address becomes
         the film's own first, so the player, when it mounts, does not also
         read the old one */
      try { history.replaceState(null, '', location.pathname + location.search + '#watch-' + f.id); } catch (e) {}
      play(f, null, Number(o[2]) || 0);
      return;
    }
    arrived();
  }
  /* the page behind a film's link stays hidden until the film is on the
     screen (html.pfa-arriving, set in the page's head) */
  function arrived() { document.documentElement.classList.remove('pfa-arriving'); }
  window.addEventListener('hashchange', function () { if (/^#watch-/.test(location.hash || '') && LIST.length) arrive(); });

  /* The Newsroom's narrow box beside Top stories (29 Nov 2026, owner: "can
     it be arranged neatly like this", of Google News): the latest from PFA
     as short rows, each opening its update below, a film played there */
  function paintLatest(list) {
    if (!latest || !list.length) return;
    var rows = list.slice(0, 5).map(function (u) {
      var go = playable(u) || framed(u), p = poster(u);
      return '<li><a href="#u-' + esc(u.id) + '" data-latest="' + esc(u.id) + '"><span><span class="upd__tag" data-kind="' + esc(u.kind) + '">' + esc(u.kindLabel || 'News') + '</span>' +
        '<span class="nr-latest__title">' + esc(u.title) + '</span><span class="nr-latest__when">' + esc(day(u.date)) + (go ? ' · ' + esc(watchWord(u)) : '') + '</span></span>' +
        '<span class="nr-latest__pic" aria-hidden="true">' + esc(u.kindLabel || 'News') + (p ? wholePic(p, '') : '') +
        (go ? '<span class="nr-latest__play">' + PLAY + '</span>' : '') + '</span></a></li>';
    }).join('');
    latest.innerHTML = '<h2 class="nr-box__title" id="latest-title">Latest from PFA</h2><ol class="nr-latest">' + rows + '</ol>';
    latest.hidden = false;
    latest.addEventListener('click', function (e) {
      var a = e.target.closest('[data-latest]');
      if (!a) return;
      var li = document.getElementById('u-' + a.getAttribute('data-latest'));
      if (!li) return;
      e.preventDefault();
      if (stripShow(a.getAttribute('data-latest'))) return;
      /* an update kept under + More is shown first */
      if (li.hidden) { li.hidden = false; sizeFb(); }
      try { li.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (x) { li.scrollIntoView(); }
      li.classList.add('is-target');
      var f = li.querySelector('button, a'); if (f) try { f.focus({ preventScroll: true }); } catch (x) { f.focus(); }
    });
  }

  window.PFA_UPDATES = { play: function (id) { var u = LIST.filter(function (x) { return x.id === id; })[0]; if (u) play(u); } };
})();
