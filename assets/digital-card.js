/* People for Animals - the digital card, drawn (owner, 15 Nov 2026: "Add an
   option to issue digital caregiver and membership cards with front and back
   views and a flip feature premium style").

   PFADigitalCard.render(box, data, opts) puts one card in `box`: its front
   and its back, turned over by a tap, a click, Enter or Space, or the Flip
   button under it. data is what /api/digital-card answers (lib/digital-
   cards.js): kind ('caregiver' | 'member'), id, name, number, district,
   state, tier, issuedOn, validUntil, lifetime, standing, url. opts.root is
   where the site's files are ('' on the site, '/' from a deeper page);
   opts.photo the photograph's address. The back carries a QR code of the
   card's own address (assets/qr.js), so a phone held up to it opens the
   card and its standing. Styles: assets/digital-card.css. */
(function (root) {
  'use strict';
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function longDate(iso) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? Number(m[3]) + ' ' + MONTHS[Number(m[2]) - 1] + ' ' + m[1] : ''; }
  var CHECK = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="8" fill="currentColor"/><path d="M4.6 8.3l2.2 2.2 4.6-4.8" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var CROSS = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="8" fill="currentColor"/><path d="M5.3 5.3l5.4 5.4M10.7 5.3l-5.4 5.4" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/></svg>';
  /* where there is no photograph yet: a portrait in the card's own colours,
     never an empty frame (owner, 17 Nov 2026: "There should be a photo
     placeholder that doesn't look empty when no photo is uploaded. If a
     photo is uploaded, display it; otherwise, keep the default design as
     is. same applies to caregiver card as well as membership") */
  var SITTER = '<svg class="dc__sitter" viewBox="0 0 60 80" aria-hidden="true" focusable="false"><circle cx="30" cy="29" r="12.5"/><path d="M5 80c0-15.5 11.2-25.5 25-25.5S55 64.5 55 80z"/></svg>';
  var TURN = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 8a5.5 5.5 0 0 1 9.6-3.6M13.5 8a5.5 5.5 0 0 1-9.6 3.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M12.6 1.8v2.9H9.7M3.4 14.2v-2.9h2.9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  /* the QR code of the card's address, as an SVG of whole modules */
  function qr(text) {
    var Q = root.PFAQR;
    if (!Q || !text) return '';
    var code;
    try { code = Q.matrix(text); } catch (e) { return ''; }
    var n = code.size;
    var q = 2;
    var path = '';
    for (var r = 0; r < n; r += 1) for (var c = 0; c < n; c += 1) if (code.modules[r][c]) path += 'M' + (c + q) + ' ' + (r + q) + 'h1v1h-1z';
    return '<svg viewBox="0 0 ' + (n + 2 * q) + ' ' + (n + 2 * q) + '" shape-rendering="crispEdges" role="img" aria-label="QR code of this card’s address"><rect width="100%" height="100%" fill="#fff"/><path d="' + path + '" fill="#000"/></svg>';
  }

  /* The membership card online, on the owner's own template (15 Nov 2026:
     "PFA-Premium-Membership.html for membership. let this be the exact
     template"): matte black, the PFA logo for dark grounds, the name, the
     place, and the number and the year along the foot, with no photograph
     ("i dont need this kinda display"); on the
     back "A voice for the voiceless.", what the card is and is not for,
     the chairperson's signature and the QR code that opens the card. */
  function premium(d, o, base, st) {
    var logo = '<img class="dcm__logo" src="' + esc(base) + 'img/logo-dark.png" alt="People for Animals" width="924" height="316">';
    var tier = String(d.tier || '').replace(/\s*membership$/i, '');
    var since = /^(\d{4})/.exec(String(d.issuedOn || ''));
    var place = [d.district, d.state].filter(Boolean).join(', ');
    var number = d.number || d.id;
    /* the member's approved photograph, on the right (owner, 16 Nov 2026:
       "We can still have photo appended on membership card (right side) -
       find the place and position- state of the art class"): framed below
       the tier, clear of the foot, in its own colours */
    var photo = '<figure class="dcm__photo' + (o.photo ? '' : ' dcm__photo--none') + '">' + (o.photo ? '<img src="' + esc(o.photo) + '" alt="' + esc(d.name) + '">' : SITTER) + '</figure>';
    return ''
      + '<section class="dc__face dc__front' + (photo ? ' dcm--photo' : '') + '" aria-label="Front">'
      + '<div class="dcm__brand">' + logo + '<span class="dcm__tier">' + esc((tier ? tier + ' ' : '') + 'Membership') + '</span></div>'
      + photo
      + '<div class="dcm__details"><div class="dcm__label">Member</div><div class="dcm__name">' + esc(d.name) + '</div>' + (place ? '<div class="dcm__role">' + esc(place) + '</div>' : '') + '</div>'
      + '<div class="dcm__footer"><span>' + esc(number) + '</span>' + (since ? '<span>Member since&nbsp;&nbsp;' + since[1] + '</span>' : '') + '</div>'
      + (st.s === 'valid' || st.s === 'sample' ? '' : '<div class="dc__void"><span>' + esc(st.word.toUpperCase()) + '</span></div>')
      + '</section>'
      + '<section class="dc__face dc__back" aria-label="Back">'
      + '<div class="dcm__brand">' + logo + '</div>'
      /* owner, 15 Nov 2026: "a voice for the voiceless can be in 1 row",
         each sentence on its own line ("'it is for' can be in the same row
         as display on screen"), and the signature lower, just above the
         line, with the name and under it "Chairperson, People for Animals" */
      + '<div class="dcm__content"><div class="dcm__message"><h2>A voice for the voiceless.</h2>'
      + '<p>This digital card identifies the named member of People for Animals.</p>'
      + '<p>It is for display on screen only and is not to be printed.</p>'
      + '<p>Non-transferable. Any misuse will lead to its withdrawal.</p></div>'
      + '<div class="dcm__qr">' + qr(d.url) + '<div class="dcm__scan">Scan to verify</div></div></div>'
      + '<div class="dcm__base"><div class="dcm__sign"><img src="' + esc(base) + 'api/signature?for=card&amp;builtin=svg" alt="Signature of Smt. Maneka Sanjay Gandhi" width="1512" height="438"><b>Smt. Maneka Sanjay Gandhi</b><span>Chairperson, People for Animals</span></div>'
      + '<div class="dcm__footer"><span>peopleforanimalsindia.org</span><span>' + esc(number) + '</span></div></div>';
  }

  function state(d) {
    var s = d.standing || 'valid';
    return { s: s, word: s === 'valid' ? 'Verified' : s === 'sample' ? 'Sample' : s === 'expired' ? 'Expired' : 'Revoked' };
  }

  function render(box, data, opts) {
    var d = data || {};
    var o = opts || {};
    var base = o.root == null ? '' : o.root;
    var member = d.kind === 'member';
    var st = state(d);
    var title = member ? 'Membership Card' : 'Colony Caregiver Card';
    var place = [d.district, d.state].filter(Boolean).join(', ');
    var until = d.lifetime ? 'Lifetime' : (longDate(d.validUntil) || '');
    /* Clean, not cluttered (owner, 15 Nov 2026: "it cant be cluttered. have
       a clean and premium design"): the name, where, the number and how
       long it holds. The membership's tier stands under the title; the
       logo already says People for Animals, so nothing else repeats it. */
    var kicker = member ? String(d.tier || '').replace(/\s*membership$/i, '') : '';
    var cells = [
      [member ? 'Member number' : 'Card number', d.number || d.id],
      ['Valid until', until]
    ].filter(function (c) { return c[1]; });
    var logo = '<span class="dc__logo"><img src="' + esc(base) + 'media/member-card-logo.png" alt="People for Animals" width="386" height="259"></span>';
    var photo = o.photo ? '<img src="' + esc(o.photo) + '" alt="' + esc(d.name) + '">' : '<span class="dc__nophoto">' + SITTER + '</span>';

    box.className = 'dc';
    box.setAttribute('data-kind', member ? 'member' : 'caregiver');
    box.setAttribute('data-side', 'front');
    /* the signature's place on this kind of card online, as the panel set
       it, in tenths of a millimetre of a bank card's width */
    var sig = d.sig || {};
    box.style.setProperty('--sx', String(Number(sig.x) || 0));
    box.style.setProperty('--sy', String(Number(sig.y) || 0));
    box.style.setProperty('--ss', String((Number(sig.s) || 100) / 100));
    /* the colony caregiver card: light, with the PFA logo in its own colours */
    var faces = member ? premium(d, o, base, st) : ''
      + '<section class="dc__face dc__front" aria-label="Front">'
      + '<div class="dc__top">' + logo + '<div class="dc__title"><b>' + esc(title) + '</b>' + (kicker ? '<span>' + esc(kicker) + '</span>' : '') + '</div></div>'
      + '<div class="dc__body"><span class="dc__name">' + esc(d.name) + '</span>' + (place ? '<span class="dc__place">' + esc(place) + '</span>' : '')
      + '<div class="dc__grid">' + cells.map(function (c, i) { return '<div><span class="dc__lab">' + esc(c[0]) + '</span><span class="dc__val' + (i === 0 ? ' dc__val--id' : '') + '">' + esc(c[1]) + '</span></div>'; }).join('') + '</div></div>'
      + '<div class="dc__photo">' + photo + '</div>'
      + '<div class="dc__foot"><div class="dc__sign"><img src="' + esc(base) + 'api/signature?for=card&amp;builtin=svg" alt="Signature of Smt. Maneka Sanjay Gandhi" width="1512" height="438"><b>Smt. Maneka Sanjay Gandhi</b><span>Chairperson, People for Animals</span></div>'
      + '<span class="dc__ok" data-state="' + esc(st.s) + '">' + (st.s === 'valid' ? CHECK : st.s === 'sample' ? '' : CROSS) + esc(st.word) + '</span></div>'
      + (st.s === 'valid' || st.s === 'sample' ? '' : '<div class="dc__void"><span>' + esc(st.word.toUpperCase()) + '</span></div>')
      + '</section>'
      + '<section class="dc__face dc__back" aria-label="Back">'
      + '<div class="dc__rest"><div class="dc__qr">' + qr(d.url) + '</div>'
      /* owner, 15 Nov 2026: "dont print the url instead if one scans the
         qr- it should open the right url and show the card ... mention it
         is digital card. not to be printed and have 1 line of no misues" */
      + '<div class="dc__check"><b>Scan to verify</b><p>Scan the QR code to view this card on the People for Animals website and confirm that it is valid.</p></div></div>'
      + '<div class="dc__return"><p>This is a digital card, for display on screen only. It is not to be printed.</p><p>This card is non-transferable. Any misuse will lead to its withdrawal.</p></div>';
    box.innerHTML = ''
      + '<div class="dc__stage" role="button" tabindex="0" aria-pressed="false" aria-label="' + esc(title) + ' of ' + esc(d.name) + '. Showing the front. Press to turn it over.">'
      + '<div class="dc__turn">'
      + faces
      + '</section>'
      + '</div></div>'
      + '<p class="dc__noprint">This is a digital card, for display on screen only. It is not to be printed.</p>'
      + (o.controls === false ? '' : '<div class="dc__acts"><button type="button" data-dc-flip>' + TURN + '<span>See the back</span></button></div><p class="dc__hint">Tap the card to turn it over.</p>');

    var stage = box.querySelector('.dc__stage');
    var front = box.querySelector('.dc__front');
    var back = box.querySelector('.dc__back');
    var label = box.querySelector('[data-dc-flip] span');
    function show(side) {
      box.setAttribute('data-side', side);
      var isBack = side === 'back';
      stage.setAttribute('aria-pressed', String(isBack));
      stage.setAttribute('aria-label', title + ' of ' + (d.name || '') + '. Showing the ' + (isBack ? 'back' : 'front') + '. Press to turn it over.');
      front.setAttribute('aria-hidden', String(isBack));
      back.setAttribute('aria-hidden', String(!isBack));
      if (label) label.textContent = isBack ? 'See the front' : 'See the back';
    }
    function flip() { show(box.getAttribute('data-side') === 'back' ? 'front' : 'back'); }
    stage.addEventListener('click', flip);
    stage.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } });
    var btn = box.querySelector('[data-dc-flip]');
    if (btn) btn.addEventListener('click', flip);
    show('front');

    /* A long name or place never runs into the logo or the signature: the
       name and the place step down in size until the front has room, at
       any width, once the card's own fonts are in. */
    function fit() {
      var top = front.querySelector(member ? '.dcm__brand' : '.dc__top');
      var name = front.querySelector(member ? '.dcm__name' : '.dc__name');
      var grid = front.querySelector(member ? '.dcm__details' : '.dc__grid');
      var foot = front.querySelector(member ? '.dcm__footer' : '.dc__foot');
      if (!top || !name || !grid || !foot) return;
      /* how far the name and its details run into the logo or the foot */
      function over() {
        var gap = front.getBoundingClientRect().width * 0.012;
        return Math.max(top.getBoundingClientRect().bottom + gap - name.getBoundingClientRect().top,
          grid.getBoundingClientRect().bottom - (foot.getBoundingClientRect().top - gap));
      }
      /* how far the details run into the signature as it is drawn */
      function signOver() {
        var gap = front.getBoundingClientRect().width * 0.012;
        return grid.getBoundingClientRect().bottom - (signTop(front, foot) - gap);
      }
      var f = 1;
      var best = 1;
      var least = Infinity;
      front.style.setProperty('--fit', '1');
      /* The words are fitted to the card alone, never to the signature
         (owner, 30 Nov 2026: "when sign is moved, the text also moves now..
         which should not be the case"): the signature takes the room of its
         own size whatever the panel set, so `over` does not change with it.
         It is the signature that gives way: set large, it steps back to the
         card's own size first where it would run into the details. */
      front.style.setProperty('--sfit', '1');
      shrinkSign(front, signOver, ownSize(front));
      /* a smaller name only where it makes room: on a very narrow screen
         the lines that keep their size can sit close to the foot, and the
         name is never shrunk for nothing (16 Nov 2026: a 320 px phone had
         the name drawn a quarter of its size) */
      for (var i = 0; i < 12; i++) {
        var o = over();
        if (o < least - 0.5) { least = o; best = f; }
        if (o <= 0 || f <= 0.6) break;
        f = Math.round(f * 90) / 100;
        front.style.setProperty('--fit', String(f));
      }
      front.style.setProperty('--fit', String(best));
      /* a signature set large still clear of the details, on a small screen */
      shrinkSign(front, signOver);
    }
    /* The top of the signature as drawn at its size, where the card first
       puts it (a move up or down in the panel is the panel's own choice and
       is not counted): its foot stays on the line over the name, so its top
       is its height above that. Without a signature, the top of `fallback`. */
    function signTop(face, fallback) {
      var img = face.querySelector('.dc__sign img, .dcm__sign img');
      var under = img && img.nextElementSibling;
      if (!img || !under) return fallback.getBoundingClientRect().top;
      return under.getBoundingClientRect().top - img.getBoundingClientRect().height;
    }
    /* the signature steps down on this screen only, never below half, until
       nothing runs into it; the size the panel set stands where there is room */
    function shrinkSign(face, crowd, floor) {
      var k = Number(face.style.getPropertyValue('--sfit')) || 1;
      var least = Math.max(0.5, floor || 0);
      for (var j = 0; j < 12 && crowd() > 0 && k > least; j++) {
        k = Math.max(least, Math.round(k * 92) / 100);
        face.style.setProperty('--sfit', String(k));
      }
    }
    /* first only back to the card's own size, then further if still needed */
    var setSize = (Number((d.sig || {}).s) || 100) / 100;
    function ownSize(face) { var ss = Number(face.style.getPropertyValue('--ss')) || Number(getComputedStyle(face).getPropertyValue('--ss')) || setSize; return ss > 1 ? 1 / ss : 1; }
    /* the membership card's back: the message steps down until it stands
       clear of the foot, at any width */
    function fitBack() {
      if (!member) return;
      var content = back.querySelector('.dcm__content');
      var foot = back.querySelector('.dcm__base');
      if (!content || !foot) return;
      /* the message stands above the signature; the QR code beside it only
         has to clear the foot line, as the signature sits at the left */
      var msg = content.querySelector('.dcm__message') || content;
      var side = msg === content ? null : content.lastElementChild;
      var line = foot.querySelector('.dcm__footer') || foot;
      var f = 1;
      function crowd() {
        var gap = back.getBoundingClientRect().width * 0.012;
        return Math.max(msg.getBoundingClientRect().bottom - (foot.getBoundingClientRect().top - gap),
          side && side !== msg ? side.getBoundingClientRect().bottom - (line.getBoundingClientRect().top - gap) : -1);
      }
      /* the same, against the signature as it is drawn */
      function signCrowd() {
        var gap = back.getBoundingClientRect().width * 0.012;
        return msg.getBoundingClientRect().bottom - (signTop(back, foot) - gap);
      }
      back.style.setProperty('--bfit', '1');
      /* the message is fitted to the card alone; the signature gives way */
      back.style.setProperty('--sfit', '1');
      shrinkSign(back, signCrowd, ownSize(back));
      for (var i = 0; i < 4; i += 1) {
        if (crowd() <= 0) break;
        f = Math.round(f * 95) / 100;
        back.style.setProperty('--bfit', String(f));
      }
      shrinkSign(back, signCrowd);
    }
    /* the frame takes the photograph's own shape once it has loaded (the
       room for it is in assets/digital-card.css): width over height */
    Array.prototype.forEach.call(box.querySelectorAll('.dc__photo > img, .dcm__photo > img'), function (img) {
      var shape = function () {
        /* of the photograph itself: white bands it was sent in are not part of it (photoBox) */
        if (img.naturalWidth > 0 && img.naturalHeight > 0) img.parentNode.style.setProperty('--par', String(Math.round(photoBox(img).par * 10000) / 10000));
      };
      img.addEventListener('load', shape);
      shape();
    });
    function fitAll() { fit(); fitBack(); }
    /* the panel moves the signature on a card already drawn, then fits again */
    box._pfaFit = fitAll;
    fitAll();
    if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) document.fonts.ready.then(fitAll);
    if (typeof ResizeObserver === 'function') {
      var lastW = 0;
      new ResizeObserver(function () { var w = stage.clientWidth; if (w && w !== lastW) { lastW = w; fitAll(); } }).observe(stage);
    }
    return { flip: flip, show: show };
  }

  /* photo-box:start (the same in assets/digital-card.js, member-card.js and caregiver-card.js)
     The photograph without the white bands it was sent in. The page a member
     sends a photograph from saves it upright on a white ground, so a square
     or wide photograph arrives with a white band above and below it (or to
     either side). Those bands are not the photograph: the card shows what
     is between them. Only plain white, edge to edge, the same depth on both
     opposite sides (as that page centres it), is ever set aside; a single
     row of the picture goes with it so no white line is left. Anything else
     is the photograph, whole. Answers the part to show, as shares of the
     picture, and its shape (width over height). */
  function photoBox(image) {
    var iw = (image && (image.naturalWidth || image.width)) || 0;
    var ih = (image && (image.naturalHeight || image.height)) || 0;
    var whole = { x: 0, y: 0, w: 1, h: 1, par: iw > 0 && ih > 0 ? iw / ih : 0.75 };
    if (!(iw > 0 && ih > 0)) return whole;
    try {
      var k = Math.min(1, 240 / Math.max(iw, ih));
      var w = Math.max(1, Math.round(iw * k));
      var h = Math.max(1, Math.round(ih * k));
      var c = document.createElement('canvas');
      c.width = w; c.height = h;
      var g = c.getContext && c.getContext('2d', { willReadFrequently: true });
      if (!g || !g.getImageData) return whole;
      g.drawImage(image, 0, 0, w, h);
      var px = g.getImageData(0, 0, w, h).data;
      var white = function (x, y) { var i = (y * w + x) * 4; return px[i + 3] < 8 || (px[i] > 244 && px[i + 1] > 244 && px[i + 2] > 244); };
      var row = function (y) { for (var x = 0; x < w; x += 1) if (!white(x, y)) return false; return true; };
      var col = function (x) { for (var y = 0; y < h; y += 1) if (!white(x, y)) return false; return true; };
      var top = 0; while (top < h && row(top)) top += 1;
      if (top >= h) return whole;
      var bottom = 0; while (bottom < h - top && row(h - 1 - bottom)) bottom += 1;
      var left = 0; while (left < w && col(left)) left += 1;
      var right = 0; while (right < w - left && col(w - 1 - right)) right += 1;
      /* a band on both sides, each at least a fiftieth of the picture, the two alike */
      var pair = function (a, b, n) { var least = Math.max(2, n / 50); return Math.min(a, b) >= least && Math.abs(a - b) <= least ? (Math.max(a, b) + 1) / n : 0; };
      var fy = pair(top, bottom, h);
      var fx = pair(left, right, w);
      if (fy > 0.45 || fx > 0.45) return whole;
      return { x: fx, y: fy, w: 1 - 2 * fx, h: 1 - 2 * fy, par: (iw * (1 - 2 * fx)) / (ih * (1 - 2 * fy)) };
    } catch (_) {
      return whole;
    }
  }
  /* photo-box:end */

  root.PFADigitalCard = { render: render, longDate: longDate, qr: qr, photoBox: photoBox };
}(typeof window !== 'undefined' ? window : this));
