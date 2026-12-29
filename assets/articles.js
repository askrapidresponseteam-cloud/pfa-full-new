/* The Animal Papers (articles.html): a wall of photographs, one for each of
   Smt. Maneka Sanjay Gandhi's columns.
   ------------------------------------------------------------------------
   The owner's own design (28 Dec 2026: "use this for articles. but dont have
   animal papers on every tile"): the name stands once on an opening picture,
   then the wall lifts over it. Drag, scroll or use the arrow keys to look
   around; it has no edges. Press a photograph for its story, and from there
   go to the paper's own page. Subjects, papers, years and one search are
   behind the three dots.

   Every article is read from the list in the page (li.ap-story), which is
   also what search engines and a browser without this script see.
   articles.html#a-... opens that article; articles.html?q=... searches.
   ------------------------------------------------------------------------ */
(function () {
  'use strict';
  var page = document.documentElement, main = document.querySelector('main.ap');
  if (!main) return;
  function $(id) { return document.getElementById('ap-' + id); }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  var stage = main.querySelector('.ap-stage'), field = $('field'), view = $('view'), screen_ = $('screen'), menu = $('menu'), tip = $('tip'), statusBar = $('status'), bar = $('bar'), ways = $('ways'), splash = $('splash');
  var homeB = bar.querySelector('[data-ap-home]'), aboutB = bar.querySelector('.ap-about'), dotsB = bar.querySelector('.ap-dots');
  var reduced = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: true };
  var stories = [].slice.call(main.querySelectorAll('.ap-story'));
  var works = stories.map(function (li) {
    var a = li.querySelector('h3 a'), small = li.querySelector('img').getAttribute('src'), pic = li.querySelector('.ap-pic');
    return { id: li.id, topic: li.getAttribute('data-topic'), short: li.getAttribute('data-short'), title: a.textContent, url: a.getAttribute('href'),
      summary: li.querySelector('.ap-sdek').textContent, paper: li.querySelector('.ap-stamp b').textContent, date: li.querySelector('time').textContent,
      small: small, large: small.replace(/-s\.webp$/, '.webp'), photo: pic ? pic.getAttribute('href') : '', credit: pic ? pic.textContent : '' };
  });
  /* the owner's hanging: neighbours differ in animal, colour and tone */
  var HUNG = [8, 32, 11, 59, 28, 30, 89, 45, 33, 21, 43, 72, 78, 20, 39, 64, 84, 82, 70, 90, 42, 52, 48, 35, 69, 63, 17, 55, 6, 61, 15, 56, 47, 66, 49, 60, 34, 22, 2, 71, 86, 87, 76, 19, 80, 51, 40, 54, 1, 58, 73, 53, 37, 29, 81, 68, 75, 74, 7, 57, 18, 41, 46, 16, 23, 3, 67, 25, 79, 83, 9, 27, 31, 5, 85, 77, 12, 14, 50, 4, 44, 88, 26, 0, 13, 36, 65, 38, 24, 62, 10];
  var all = HUNG.filter(function (i) { return works[i]; }).map(function (i) { return works[i]; });
  works.forEach(function (w) { if (all.indexOf(w) < 0) all.push(w); });   /* an article added later hangs at the end */
  function mod(v, n) { return ((v % n) + n) % n; }

  var W = 0, H = 0, list = all, x = 0, y = 0, tx = 0, ty = 0, dx = 1, dy = 1, w = 0, h = 0, frame = 0;
  var selected = null, entered = false, drag = null, moved = false, filtered = '', overlay = '', lastTile = null;
  var tiles = new Map();

  /* ---- the wall ---- */
  function measure() {
    W = stage.clientWidth || innerWidth; H = stage.clientHeight || innerHeight;
    var cols = W < 640 ? 3 : W < 1024 ? 5 : 7;
    dx = W / cols; var gap = dx * 64 / 216; w = Math.round(dx - gap); h = Math.round(w * 199.57 / 152); dy = h + gap;
    clearTiles(); draw();
  }
  function clearTiles() { tiles.clear(); field.textContent = ''; tip.hidden = true; }
  /* seven across and eight down, so no photograph meets itself; a shorter list steps along each row */
  function whole() { return list.length % 7 === 0 && list.length >= 49; }
  function step() { return list.length < 7 ? Math.max(1, Math.floor(list.length / 2)) : list.length % 7 === 0 ? 5 : 7; }
  function at(c, r) { return whole() ? list[mod(r + 2, list.length / 7) * 7 + mod(c + 3, 7)] : list[mod(c + r * step(), list.length)]; }
  function draw() {
    var left = (W - w) / 2 + x, top = (H - h) / 2 + y, seen = {}, r, c, k, n, a, im;
    for (r = Math.floor((-top - h) / dy) + 1; r < (H - top) / dy; r += 1) {
      for (c = Math.floor((-left - w) / dx) + 1; c < (W - left) / dx; c += 1) {
        k = c + ':' + r; seen[k] = 1; n = tiles.get(k);
        if (!n) {
          a = at(c, r); n = el('button', 'ap-tile'); n.type = 'button'; n._col = c; n._row = r; n._work = a;
          n.setAttribute('aria-label', a.title); n.style.width = w + 'px'; n.style.height = h + 'px';
          im = el('img'); im.alt = ''; im.draggable = false; im.decoding = 'async'; im.src = a.small; n.appendChild(im);
          field.appendChild(n); tiles.set(k, n);
        }
        n.style.transform = 'translate3d(' + (left + c * dx) + 'px,' + (top + r * dy) + 'px,0)';
      }
    }
    tiles.forEach(function (t, key) { if (!seen[key]) { t.remove(); tiles.delete(key); } });
  }
  function tick() {
    frame = 0; var k = drag || reduced.matches ? 1 : 0.145;
    x += (tx - x) * k; y += (ty - y) * k;
    if (Math.abs(x - tx) + Math.abs(y - ty) < 0.2) { x = tx; y = ty; } else frame = requestAnimationFrame(tick);
    draw();
  }
  function glide() { tip.hidden = true; if (!frame) frame = requestAnimationFrame(tick); }
  function enter() { if (entered) return; entered = true; page.classList.add('ap-ready'); setTimeout(function () { splash.hidden = true; }, reduced.matches ? 0 : 1150); }

  field.addEventListener('wheel', function (e) {
    if (e.ctrlKey) return;   /* pinch to zoom is the reader's */
    e.preventDefault(); enter(); var k = e.deltaMode === 1 ? 18 : 1;
    tx -= (e.shiftKey ? e.deltaY : e.deltaX) * k; ty -= (e.shiftKey ? 0 : e.deltaY) * k; glide();
  }, { passive: false });
  field.addEventListener('pointerdown', function (e) {
    if (e.button !== 0 || drag) return;
    e.preventDefault(); enter(); moved = false; tx = x; ty = y;
    drag = { px: e.clientX, py: e.clientY, t: performance.now(), vx: 0, vy: 0, id: e.pointerId, node: e.target.closest('.ap-tile'), far: 0 };
    if (field.setPointerCapture) field.setPointerCapture(e.pointerId);
    field.classList.add('is-drag'); tip.hidden = true;
  });
  field.addEventListener('pointermove', function (e) {
    var n, box, mx, my, t, dt;
    if (drag) {
      if (e.pointerId !== drag.id) return;
      mx = e.clientX - drag.px; my = e.clientY - drag.py; t = performance.now(); dt = Math.max(10, t - drag.t);
      drag.far += Math.hypot(mx, my); if (drag.far > 6) moved = true;
      drag.px = e.clientX; drag.py = e.clientY; drag.t = t; drag.vx = mx / dt; drag.vy = my / dt;
      tx += mx; ty += my; glide(); return;
    }
    if (e.pointerType !== 'mouse') return;
    n = e.target.closest('.ap-tile'); if (!n) { tip.hidden = true; return; }
    box = stage.getBoundingClientRect(); tip.textContent = n._work.title; tip.hidden = false;
    tip.style.left = Math.min(W - tip.offsetWidth - 8, e.clientX - box.left + 15) + 'px';
    tip.style.top = Math.min(H - tip.offsetHeight - 8, e.clientY - box.top + 16) + 'px';
  });
  field.addEventListener('pointerleave', function () { tip.hidden = true; });
  field.addEventListener('pointerup', function (e) {
    if (!drag) return;
    var d = drag; drag = null; field.classList.remove('is-drag');
    if (!moved && d.node) {
      if (e.pointerType === 'touch' || e.pointerType === 'pen') {
        /* the click a touch sends afterwards must not land on the story that has just opened under the finger */
        var block = function (c) { if (Math.hypot(c.clientX - e.clientX, c.clientY - e.clientY) < 12) { c.preventDefault(); c.stopImmediatePropagation(); } };
        document.addEventListener('click', block, { capture: true, once: true });
        setTimeout(function () { document.removeEventListener('click', block, true); }, 380);
      }
      show(d.node._work, d.node); return;
    }
    if (performance.now() - d.t < 70 && !reduced.matches) { tx += Math.max(-600, Math.min(600, d.vx * 135)); ty += Math.max(-600, Math.min(600, d.vy * 135)); glide(); }
  });
  field.addEventListener('pointercancel', function () { drag = null; field.classList.remove('is-drag'); });
  /* Enter or Space on a photograph */
  field.addEventListener('click', function (e) { var n = e.target.closest('.ap-tile'); if (n && e.detail === 0) show(n._work, n); });
  field.addEventListener('focusin', function (e) {
    /* tabbed to a photograph half off the screen: the wall brings it in */
    var n = e.target.closest('.ap-tile'); if (!n || drag || !n.matches(':focus-visible')) return;
    field.scrollLeft = 0; field.scrollTop = 0;
    var l = (W - w) / 2 + tx + n._col * dx, t = (H - h) / 2 + ty + n._row * dy;
    if (l < 8) tx += 8 - l; else if (l + w > W - 8) tx -= l + w - W + 8;
    if (t < 56) ty += 56 - t; else if (t + h > H - 8) ty -= t + h - H + 8;
    glide();
  });

  /* ---- where the reader is ---- */
  function button(text, cls, fn) { var n = el('button', cls, text); n.type = 'button'; n.addEventListener('click', fn); return n; }
  function state() {
    var detail = !!selected && !overlay, finding = !!overlay && overlay !== 'About';
    ways.hidden = !detail; dotsB.hidden = detail; bar.classList.toggle('is-detail', detail);
    homeB.classList.toggle('is-now', !overlay && !selected); aboutB.classList.toggle('is-now', overlay === 'About');
    dotsB.classList.toggle('is-now', finding); dotsB.setAttribute('aria-expanded', String(finding));
    field.inert = !!overlay || !!selected; view.inert = !!overlay; statusBar.hidden = !filtered || !!selected || !!overlay;
  }
  function filter(items, label) {
    list = items; filtered = label; statusBar.textContent = '';
    statusBar.appendChild(el('span', '', label + ' (' + items.length + ')')); statusBar.appendChild(button('Clear', '', function () { filter(all, ''); }));
    tx = ty = x = y = 0; lastTile = null; clearTiles(); draw(); closeAll();
    if (!reduced.matches) tiles.forEach(function (n) { if (n.animate) n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 460, delay: mod(n._col * 0.755 + n._row * 0.57, 1) * 240, fill: 'backwards' }); });
  }
  function hideMenu() { screen_.hidden = true; overlay = ''; state(); }
  function address(hash) { try { history.replaceState(null, '', location.pathname + hash); } catch (_) { /* the address is a courtesy */ } }
  function closeAll() {
    enter(); selected = null; view.hidden = true; hideMenu();
    if (location.hash || location.search) address('');
    if (lastTile && lastTile.isConnected) lastTile.focus({ preventScroll: true });
  }

  /* ---- one article ---- */
  function show(a, n) {
    enter(); tip.hidden = true; selected = a; hideMenu(); if (n) lastTile = n; view.hidden = false; view.scrollTop = 0;
    var photo = $('photo'), im = el('img'), box = n && n.getBoundingClientRect(), dest, big;
    im.alt = a.title; im.src = a.small; im.addEventListener('click', closeAll); photo.textContent = ''; photo.appendChild(im);
    /* the small one is already here; the large one takes its place when it has come */
    big = new Image(); big.onload = function () { if (selected === a) im.src = a.large; }; big.src = a.large;
    $('title').textContent = a.title; $('summary').textContent = a.summary; $('meta').textContent = a.topic + ' · ' + a.paper + ' · ' + a.date;
    $('read').href = a.url; $('read').setAttribute('aria-label', 'Read article in ' + a.paper + ', opens in a new tab');
    $('credit').hidden = !a.photo; $('credit').href = a.photo || '#'; $('credit').textContent = a.credit;
    $('place').textContent = (list.indexOf(a) + 1) + ' / ' + list.length;
    var vote = view.querySelector('[data-vote]'), share = view.querySelector('[data-share]');
    vote.setAttribute('data-vote', a.id); vote.setAttribute('data-title', a.title); vote.setAttribute('data-n', '0'); vote._busy = false;
    share.setAttribute('data-share', a.id); share.setAttribute('data-short', a.short); share.setAttribute('data-title', a.title); share.setAttribute('aria-label', 'Share: ' + a.title); share.textContent = 'Share';
    document.dispatchEvent(new CustomEvent('pfa:article'));
    if (location.hash !== '#' + a.id) address('#' + a.id);
    if (!reduced.matches && photo.animate) {
      dest = photo.getBoundingClientRect();
      if (box && dest.width) photo.animate([{ transform: 'translate(' + (box.x + box.width / 2 - dest.x - dest.width / 2) + 'px,' + (box.y + box.height / 2 - dest.y - dest.height / 2) + 'px) scale(' + (box.height / dest.height) + ')' }, { transform: 'none' }], { duration: 670, easing: 'cubic-bezier(.16,1,.3,1)' });
      else photo.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 380 });
    }
    $('read').focus({ preventScroll: true });
  }
  function move(a, b) {
    var i, next, rows;
    if (!selected) { tx -= a * dx; ty -= b * dy; glide(); return; }
    i = list.indexOf(selected); rows = list.length / 7;
    if (whole()) next = list[mod(Math.floor(i / 7) + b, rows) * 7 + mod(i % 7 + a, 7)];
    else next = list[mod(i + a + b * step(), list.length)];
    show(next);
  }
  [['Left', 180, -1, 0], ['Up', -90, 0, -1], ['Down', 90, 0, 1], ['Right', 0, 1, 0], ['Close', 0, 0, 0]].forEach(function (d) {
    var n = button('', '', function () { if (d[2] || d[3]) move(d[2], d[3]); else closeAll(); });
    n.setAttribute('aria-label', d[0] === 'Close' ? 'Close' : 'Next article, ' + d[0].toLowerCase());
    n.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true" style="transform:rotate(' + d[1] + 'deg)"><path d="' + (d[2] || d[3] ? 'M4 12h16m-7-7 7 7-7 7' : 'M6 6l12 12M6 18 18 6') + '"/></svg>';
    ways.appendChild(n);
  });
  view.addEventListener('click', function (e) {
    if (e.target !== view || innerWidth <= 950) return;
    var box = $('photo').getBoundingClientRect();
    if (e.clientX < box.left) move(-1, 0); else if (e.clientX > box.right) move(1, 0); else if (e.clientY < box.top) move(0, -1); else move(0, 1);
  });
  var finger = null;
  view.addEventListener('touchstart', function (e) { finger = e.touches.length === 1 ? e.touches[0] : null; }, { passive: true });
  view.addEventListener('touchend', function (e) {
    if (!finger) return;
    var p = e.changedTouches[0], a = finger.clientX - p.clientX, b = finger.clientY - p.clientY; finger = null;
    if (Math.abs(a) > 55 && Math.abs(a) > Math.abs(b) * 1.4) move(Math.sign(a), 0);
    else if (view.scrollHeight <= view.clientHeight + 1 && Math.abs(b) > 65) move(0, Math.sign(b));
  }, { passive: true });

  /* ---- one search (owner, 10 Dec 2026: "let there be 1 enterprise grade
     search for articles as well"). Every word typed must be found in an
     article: as written, in another form (crow, crows), as a word that means
     the same here (Hindi and Hinglish too), as the start of a word still
     being typed, or with a slip of the keys. The best come first. ---- */
  /* words that mean the same thing here; each side finds the other */
  var SAME = [
    ['bee', 'pollinator', 'honey', 'hive', 'madhumakkhi', 'मधुमक्खी', 'shahad', 'शहद'],
    ['cow', 'cattle', 'bull', 'dairy', 'milk', 'gaay', 'gai', 'गाय', 'doodh', 'दूध'],
    ['bird', 'crow', 'pigeon', 'chabutara', 'pakshi', 'पक्षी', 'kauwa', 'कौआ', 'kabootar', 'कबूतर'],
    ['elephant', 'pachyderm', 'haathi', 'hathi', 'हाथी'],
    ['frog', 'amphibian', 'mendhak', 'मेंढक'], ['lizard', 'reptile', 'chhipkali', 'छिपकली'],
    ['insect', 'bug', 'beetle', 'maggot', 'keeda', 'कीड़ा'], ['hen', 'chicken', 'poultry', 'murgi', 'मुर्गी'],
    ['meat', 'eating', 'food', 'diet', 'khana', 'खाना'], ['vegan', 'vegetarian', 'plant', 'shakahari', 'शाकाहारी'],
    ['leather', 'chamda', 'चमड़ा'], ['forest', 'tree', 'jungle', 'jangal', 'जंगल', 'ecology', 'wildlife'],
    ['testing', 'experiment', 'cosmetic', 'laboratory', 'lab', 'transplant', 'organ'],
    ['trade', 'smuggling', 'exotic', 'pet', 'captivity'], ['dog', 'kutta', 'कुत्ता'], ['animal', 'janwar', 'जानवर', 'pashu', 'पशु'],
    ['eye', 'sight', 'see', 'vision'], ['kindness', 'compassion', 'altruism', 'daya', 'दया'],
    ['culture', 'festival', 'hinduism', 'mythology', 'religion', 'war', 'warrior']
  ];
  var STOP = { the: 1, a: 1, an: 1, of: 1, and: 1, or: 1, in: 1, on: 1, to: 1, for: 1, by: 1, is: 1, are: 1, about: 1, with: 1, article: 1, articles: 1, smt: 1, maneka: 1, sanjay: 1, gandhi: 1 };

  function fold(s) { return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[‘’']/g, ''); }
  // eslint-disable-next-line no-misleading-character-class
  function words(s) { return fold(s).split(/[^a-z0-9\u0900-\u097f]+/).filter(function (w) { return w && !STOP[w]; }); }
  function stem(w) {
    if (!/^[a-z]+$/.test(w) || w.length < 4) return w;
    if (/ies$/.test(w) && w.length > 4) return w.slice(0, -3) + 'y';
    if (/(ches|shes|sses|xes)$/.test(w)) return w.slice(0, -2);
    if (/ing$/.test(w) && w.length > 5) return w.slice(0, -3);
    if (/ed$/.test(w) && w.length > 4) return w.slice(0, -2);
    if (/s$/.test(w) && !/ss$/.test(w)) return w.slice(0, -1);
    return w;
  }
  var GROUP = {};
  SAME.forEach(function (g, i) { g.forEach(function (w) { GROUP[stem(fold(w))] = i; }); });
  /* the keys slipped once (or twice, in a long word): a letter wrong, missing, extra or two swapped */
  function near(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return false;
    var d = [], i, j, c;
    for (i = 0; i <= a.length; i++) { d[i] = [i]; }
    for (j = 0; j <= b.length; j++) d[0][j] = j;
    for (i = 1; i <= a.length; i++) {
      for (j = 1; j <= b.length; j++) {
        c = a[i - 1] === b[j - 1] ? 0 : 1;
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
    return d[a.length][b.length] <= max;
  }

  /* each article, read once: its words by field, weighted */
  var FIELDS = [['h3', 6], ['.ap-stamp b', 3], ['.ap-stamp time', 2], ['.ap-sdek', 2]];
  var docs = stories.map(function (li, i) {
    var terms = {};
    words(li.getAttribute('data-topic')).forEach(function (w) { terms[stem(w)] = 4; });
    FIELDS.forEach(function (f) {
      var el = li.querySelector(f[0]); if (!el) return;
      var txt = el.textContent + (f[0] === '.ap-stamp time' ? ' ' + (el.getAttribute('datetime') || '').slice(0, 4) : '');
      words(txt).forEach(function (w) { var s = stem(w); if (!terms[s] || terms[s] < f[1]) terms[s] = f[1]; });
    });
    return { i: i, work: works[i], terms: terms, keys: Object.keys(terms) };
  });
  var VOCAB = {}, DF = {};
  docs.forEach(function (doc) { doc.keys.forEach(function (k) { if (/^[a-z]{3,}$/.test(k)) { VOCAB[k] = 1; DF[k] = (DF[k] || 0) + 1; } }); });

  /* how well one typed word is found in one article (0: not at all) */
  function score(doc, w, last) {
    var s = stem(w), best = 0, k, t, wt;
    for (k = 0; k < doc.keys.length; k++) {
      t = doc.keys[k]; wt = doc.terms[t];
      if (t === s) { best = Math.max(best, wt * 10); continue; }
      if (GROUP[s] !== undefined && GROUP[s] === GROUP[t]) best = Math.max(best, wt * 6);
      else if (last && s.length >= 2 && t.indexOf(s) === 0) best = Math.max(best, wt * 5);
      else if (s.length >= 4 && /^[a-z]+$/.test(s) && near(s, t, s.length >= 7 ? 2 : 1)) best = Math.max(best, wt * 3);
    }
    return best;
  }
  /* how many letters two words share at the start: a slip is rarely in the first ones */
  function lead(a, b) { var i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; }
  /* the closest word the articles use: fewest slips first, then the longer shared start, then the word more articles use */
  function nearest(w) {
    var s = stem(w), best = '', bestD = 9, k, d, top = s.length >= 7 ? 3 : 2;
    for (k in VOCAB) {
      for (d = 1; d <= top; d++) { if (near(s, k, d)) break; }
      if (d > top) continue;
      if (d < bestD || (d === bestD && (lead(s, k) > lead(s, best) || (lead(s, k) === lead(s, best) && (DF[k] || 0) > (DF[best] || 0))))) { best = k; bestD = d; }
    }
    return best;
  }
  function esc(s) { return s.replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  /* marks every word of the text that a typed word found */
  function marked(text, found) {
    return text.split(/(\s+)/).map(function (part) {
      // eslint-disable-next-line no-misleading-character-class
      var key = stem(fold(part).replace(/[^a-z0-9\u0900-\u097f]/g, ''));
      return key && found[key] ? '<mark>' + esc(part) + '</mark>' : esc(part);
    }).join('');
  }
  function foundTerms(doc, ws) {
    var out = {};
    ws.forEach(function (w, n) {
      var s = stem(w), last = n === ws.length - 1;
      doc.keys.forEach(function (t) {
        if (t === s || (GROUP[s] !== undefined && GROUP[s] === GROUP[t]) || (last && s.length >= 2 && t.indexOf(s) === 0) ||
          (s.length >= 4 && /^[a-z]+$/.test(s) && near(s, t, s.length >= 7 ? 2 : 1))) out[t] = 1;
      });
    });
    return out;
  }
  function find(raw) {
    var ws = words(raw), hits = [];
    docs.forEach(function (doc) {
      var on = true, total = 0, n, sc;
      for (n = 0; on && n < ws.length; n += 1) { sc = score(doc, ws[n], n === ws.length - 1 && !/\s$/.test(raw)); if (!sc) on = false; total += sc; }
      if (on) hits.push({ doc: doc, n: total });
    });
    if (ws.length) hits.sort(function (a, b) { return b.n - a.n || a.doc.i - b.doc.i; });
    return { words: ws, docs: hits.map(function (q) { return q.doc; }) };
  }

  /* ---- about, filters and search ---- */
  function panel(name, query) {
    overlay = name; state(); tip.hidden = true; screen_.hidden = false; screen_.scrollTop = 0; menu.textContent = ''; menu.className = 'ap-menu';
    function back() { panel('Filters'); }
    if (name === 'About') {
      var years = works.map(function (a) { return a.date.slice(-4); }).sort();
      menu.innerHTML = '<div class="ap-bio"><h2>The Animal Papers</h2><p>' + works.length + ' articles by Smt. Maneka Sanjay Gandhi, published from ' + years[0] + ' to ' + years[years.length - 1] + '.</p><p>Drag the photographs in any direction. Press one to see its story, then choose Read article to open it in the paper that published it.</p><p class="ap-fine">Each article belongs to the paper that published it, and is read on its site.</p></div>';
      menu.firstChild.appendChild(button('Search all articles', 'ap-minor', function () { panel('Search'); }));
    } else if (name === 'Search') {
      menu.classList.add('is-index'); menu.appendChild(button('Back to filters', 'ap-back', back));
      var q = el('input', 'ap-q'), total = el('p', 'ap-total'), out = el('div');
      q.type = 'search'; q.placeholder = 'Search all ' + works.length + ' articles'; q.maxLength = 80; q.setAttribute('aria-label', 'Search articles by title, subject, paper or year'); q.value = query || '';
      total.setAttribute('aria-live', 'polite'); menu.appendChild(q); menu.appendChild(total); menu.appendChild(out);
      var results = function () {
        var got = find(q.value), n = got.docs.length; out.textContent = '';
        total.textContent = n ? n + (n === 1 ? ' article' : ' articles') : 'Nothing found. ';
        if (!n) {
          var fixed = got.words.map(function (t) { return docs.some(function (doc) { return score(doc, t, false); }) ? t : (nearest(t) || t); }).join(' ');
          if (fixed !== got.words.join(' ')) { total.appendChild(document.createTextNode('Did you mean ')); total.appendChild(button(fixed, '', function () { q.value = fixed; results(); q.focus(); })); total.appendChild(document.createTextNode('?')); }
          else total.appendChild(document.createTextNode('Try one word.'));
        }
        got.docs.forEach(function (doc) {
          var a = doc.work, b = button('', 'ap-result', function () { if (list.indexOf(a) < 0) filter(all, ''); show(a); }), im = el('img'), t = el('span');
          im.alt = ''; im.loading = 'lazy'; im.src = a.small; im.width = 58; im.height = 68;
          t.innerHTML = got.words.length ? marked(a.title, foundTerms(doc, got.words)) : esc(a.title);
          b.appendChild(im); b.appendChild(t); b.appendChild(el('small', '', a.date)); out.appendChild(b);
        });
      };
      q.addEventListener('input', results); results(); q.focus();
    } else if (name === 'Filters') {
      menu.appendChild(button('Search', 'ap-big', function () { panel('Search'); }));
      ['Subject', 'Publication', 'Year'].forEach(function (label) { menu.appendChild(button(label, 'ap-big', function () { panel(label); })); });
      if (filtered) menu.appendChild(button('Clear filters', 'ap-minor', function () { filter(all, ''); }));
    } else {
      menu.appendChild(button('Back to filters', 'ap-back', back));
      var value = function (a) { return name === 'Year' ? a.date.slice(-4) : name === 'Subject' ? a.topic : a.paper; };
      var values = works.map(value).filter(function (v, i, l) { return l.indexOf(v) === i; }).sort(); if (name === 'Year') values.reverse();
      values.forEach(function (v) {
        var items = all.filter(function (a) { return value(a) === v; }), n = button(v, 'ap-big', function () { filter(items, v); });
        n.appendChild(el('small', '', items.length)); menu.appendChild(n);
      });
    }
  }
  homeB.addEventListener('click', closeAll);
  dotsB.addEventListener('click', function () { if (overlay && overlay !== 'About') hideMenu(); else panel('Filters'); });
  aboutB.addEventListener('click', function () { if (overlay === 'About') hideMenu(); else panel('About'); });
  screen_.addEventListener('click', function (e) { if (e.target === screen_ || e.target === menu) hideMenu(); });

  /* keys: only when nothing else on the page has them (the site's own search, its menus, a box being typed in) */
  document.addEventListener('keydown', function (e) {
    var t = e.target, own = t === document.body || t === page || main.contains(t);
    if (!own || page.classList.contains('pfa-search-open') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Escape') { if (!entered) enter(); else if (overlay) hideMenu(); else if (selected) closeAll(); else if (filtered) filter(all, ''); return; }
    if (t.tagName === 'INPUT') return;
    if (e.key === '/') { e.preventDefault(); e.stopPropagation(); enter(); panel('Search'); return; }
    if (overlay) return;
    var m = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (m) { e.preventDefault(); enter(); move(m[0], m[1]); }
  }, true);
  splash.addEventListener('pointerdown', enter); splash.addEventListener('wheel', enter, { passive: true });

  function route() {
    var story = works.filter(function (a) { return '#' + a.id === location.hash; })[0], q = '';
    try { q = (new URLSearchParams(location.search).get('q') || '').slice(0, 80); } catch (_) { /* the page simply opens */ }
    if (story) show(story); else if (q) { enter(); panel('Search', q); } else if (reduced.matches) enter(); else setTimeout(enter, 2400);
  }
  state(); measure();
  addEventListener('resize', measure);
  if (window.ResizeObserver) new ResizeObserver(function () { if (stage.clientHeight !== H || stage.clientWidth !== W) measure(); }).observe(stage);
  addEventListener('hashchange', function () { if (/^#a-/.test(location.hash)) route(); else if (selected) closeAll(); });
  route();
}());
