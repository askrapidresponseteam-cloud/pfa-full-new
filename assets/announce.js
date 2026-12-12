/* The home page's announcement strip (owner, 12 Dec 2026, starting with Pet
   Fed Delhi): one quiet line under the header, its details opening only when
   someone taps it. Written, timed, shown and hidden in the panel's
   Announcements section; read from /api/announcement
   (lib/routes/announcement.js, lib/site-announcements.js).

   It sits in the page under the header, not pinned, on a phone too, so the
   app-like top bar stays clean and the strip scrolls away with the page.
   The hero gives up exactly the strip's height, so the first screen still
   ends where it did.

   Past its end time it is not shown, whatever this browser kept, and if the
   page is open when the time comes it goes then.

   Its corner button is a minus, not a cross (owner, 12 Dec 2026: "it should
   be a hide, like minus symbol. even on pressing that, it should leave one
   small bar that shows what it is about"): pressed, the announcement folds
   to one slim bar with its name and when, and a plus there opens it again.
   This browser remembers it folded until it is opened again.

   Counts, numbers only and never who: seen (once per browser), details
   opened, each button pressed, made small, opened again. A browser that asks not to be
   tracked is not counted, as in the site's analytics. */
(function () {
  'use strict';
  var slot = document.getElementById('welcome');
  var URL_ = '/api/announcement';
  var CACHE = 'pfa-ann:last';
  var root = document.documentElement;
  var nav = navigator;
  var quiet = nav.doNotTrack === '1' || window.doNotTrack === '1' || nav.globalPrivacyControl === true;

  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (_) { return null; } return null; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function live(a, t) {
    if (!a || !a.id) return false;
    var s = Date.parse(a.startsAt || ''), e = Date.parse(a.endsAt || '');
    if (isFinite(s) && t < s) return false;
    if (isFinite(e) && t >= e) return false;
    return true;
  }
  /* folded to its slim bar in this browser (a cross pressed before 12 Dec
     2026, when it closed for good, now means folded) */
  function folded(a) { return store('pfa-ann:min:' + a.id) === '1' || store('pfa-ann:closed:' + a.id) === '1'; }

  function count(a, e) {
    if (quiet || !a) return;
    var k = 'pfa-ann:' + a.id + ':' + e;
    var first = store(k) !== '1';
    if (e === 'seen' && !first) return;
    store(k, '1');
    var body = JSON.stringify({ id: a.id, e: e, f: first ? 1 : 0 });
    try {
      if (nav.sendBeacon && nav.sendBeacon(URL_, new Blob([body], { type: 'text/plain' }))) return;
    } catch (_) { /* below */ }
    try { fetch(URL_, { method: 'POST', body: body, keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(function () {}); } catch (_) { /* never mind */ }
  }

  var CSS = [
    '.pfa-ann{position:relative;margin-top:var(--bar,81px);background:var(--stone,#f4f3f1);color:var(--ink,#111);border-bottom:1px solid var(--line,#e4e2df);font-family:"Helvetica Neue",Helvetica,Arial,sans-serif}',
    '.pfa-ann ~ section[data-screen-label="Hero"]{margin-top:0;--hh:max(520px,calc(100svh - var(--bar,81px) - var(--tabbar,0px) - var(--pfa-ann-h,0px)));min-height:var(--hh)}',
    /* On a phone or an upright tablet the hero's photograph stands whole on
       its floor, under the words. Under an announcement the words take the
       rest of the first screen and the photograph starts where it ends, so
       no sliver of her head shows above the tab bar (owner, 5 Dec 2026:
       "her head cannot get chopped"); scrolling brings it in whole. */
    '@media not all and (min-width:901px) and (min-aspect-ratio:23/20){.pfa-ann ~ section[data-screen-label="Hero"]{min-height:calc(100svh - var(--bar,59px) - var(--tabbar,0px) - var(--pfa-ann-h,0px) + 66.67vw)}}',
    '.pfa-ann__bar{display:flex;align-items:stretch;max-width:1440px;margin:0 auto}',
    '.pfa-ann__open{flex:1;min-width:0;display:flex;align-items:center;gap:18px;padding:12px 8px 12px var(--gutter,58px);background:none;border:0;color:inherit;font:inherit;text-align:left;cursor:pointer}',
    '.pfa-ann__open:disabled{cursor:default}',
    '.pfa-ann__tag{flex:none;display:inline-flex;align-items:center;gap:9px;padding:6px 12px;background:#fff;border:1px solid var(--line,#e4e2df);font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;line-height:1.3;white-space:nowrap}',
    '.pfa-ann__dot{width:7px;height:7px;border-radius:50%;background:currentColor;animation:pfaAnnPulse 1.8s ease-in-out infinite}',
    '@keyframes pfaAnnPulse{50%{opacity:.25}}',
    '.pfa-ann__line{min-width:0;display:flex;flex-wrap:wrap;align-items:baseline;column-gap:14px;row-gap:2px}',
    '.pfa-ann__name{font-family:Marcellus,"Marcellus Fallback",Georgia,serif;font-size:20px;letter-spacing:.04em;text-transform:uppercase;line-height:1.25;overflow-wrap:anywhere}',
    '.pfa-ann__sub{font-size:15px;line-height:1.45;color:var(--muted,#6a6a6a);overflow-wrap:anywhere}',
    '.pfa-ann__more-word{flex:none;margin-left:auto;display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;white-space:nowrap}',
    '.pfa-ann__more-word svg{transition:transform .3s}',
    '.pfa-ann__open[aria-expanded="true"] .pfa-ann__more-word svg{transform:rotate(180deg)}',
    '.pfa-ann__x{flex:none;width:56px;background:none;border:0;border-left:1px solid var(--line,#e4e2df);color:rgba(17,17,17,.55);cursor:pointer;display:grid;place-items:center;transition:color .25s}',
    '.pfa-ann__x:hover{color:#111}',
    '.pfa-ann__open:focus-visible,.pfa-ann__x:focus-visible,.pfa-ann__btn:focus-visible{outline:2px solid #111;outline-offset:-4px}',
    '.pfa-ann__more{border-top:1px solid var(--line,#e4e2df)}',
    '.pfa-ann__more[hidden]{display:none}',
    '.pfa-ann__in{max-width:1440px;margin:0 auto;box-sizing:border-box;padding:24px var(--gutter,58px) 26px;display:grid;grid-template-columns:repeat(var(--cols,3),minmax(0,1fr)) auto;gap:20px 40px;align-items:start}',
    '.pfa-ann__item{opacity:0;transform:translateY(8px);transition:opacity .45s,transform .45s}',
    '.pfa-ann.is-open .pfa-ann__item{opacity:1;transform:none}',
    '.pfa-ann.is-open .pfa-ann__item:nth-child(2){transition-delay:.08s}',
    '.pfa-ann.is-open .pfa-ann__item:nth-child(3){transition-delay:.16s}',
    '.pfa-ann.is-open .pfa-ann__item:nth-child(4){transition-delay:.24s}',
    '.pfa-ann.is-open .pfa-ann__item:nth-child(5){transition-delay:.32s}',
    '.pfa-ann__k{display:block;margin-bottom:8px;font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:var(--muted,#6a6a6a)}',
    '.pfa-ann__v{margin:0;font-size:15px;line-height:1.55;overflow-wrap:anywhere}',
    '.pfa-ann__v b{font-weight:700}',
    '.pfa-ann__acts{display:flex;flex-direction:column;gap:10px;align-self:center}',
    '.pfa-ann__btn{display:inline-block;box-sizing:border-box;padding:13px 28px;border:1px solid #111;font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;line-height:1.4;text-align:center;white-space:nowrap;text-decoration:none;transition:background .3s,color .3s}',
    '.pfa-ann__btn--fill{background:#111;color:#fff}',
    '.pfa-ann__btn--fill:hover{background:transparent;color:#111}',
    '.pfa-ann__btn--line{background:#fff;color:#111}',
    '.pfa-ann__btn--line:hover{background:#111;color:#fff}',
    '.pfa-ann__note{grid-column:1/-1;margin:0;font-size:13px;line-height:1.55;color:var(--muted,#6a6a6a);overflow-wrap:anywhere}',
    '@media (max-width:1100px){.pfa-ann__in{grid-template-columns:repeat(var(--cols,3),minmax(0,1fr))}.pfa-ann__acts{grid-column:1/-1;flex-direction:row;flex-wrap:wrap}}',
    '@media (max-width:760px){.pfa-ann__open{padding:11px 6px 11px 16px;gap:12px}.pfa-ann__line{flex-direction:column;align-items:flex-start}.pfa-ann__name{font-size:18px}.pfa-ann__sub{font-size:14px}.pfa-ann__tag{display:none}.pfa-ann__more-word span{display:none}.pfa-ann__x{width:48px}.pfa-ann__in{grid-template-columns:1fr;padding:18px 16px 22px;gap:16px}.pfa-ann__acts{flex-direction:column}.pfa-ann__btn{width:100%;white-space:normal}}',
    '@media (prefers-reduced-motion:reduce){.pfa-ann__dot{animation:none}.pfa-ann__item,.pfa-ann__more-word svg{transition:none}}',
    /* Folded: one slim bar with its name and when, and a plus to open it */
    '.pfa-ann.is-min .pfa-ann__bar,.pfa-ann.is-min .pfa-ann__more{display:none}',
    '.pfa-ann__mini{display:none}',
    '.pfa-ann.is-min .pfa-ann__mini{display:flex;align-items:center;gap:14px;width:100%;box-sizing:border-box;min-height:44px;margin:0;padding:8px 16px 8px var(--gutter,58px);background:none;border:0;color:inherit;font:inherit;text-align:left;cursor:pointer}',
    '.pfa-ann__mini-name{flex:none;font-family:Marcellus,"Marcellus Fallback",Georgia,serif;font-size:16px;letter-spacing:.05em;text-transform:uppercase;line-height:1.3}',
    '.pfa-ann__mini-when{flex:1 1 auto;min-width:0;font-size:14px;line-height:1.4;color:var(--muted,#6a6a6a);overflow-wrap:anywhere}',
    '.pfa-ann__mini-go{flex:none;margin-left:auto;display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;white-space:nowrap}',
    '.pfa-ann__mini:focus-visible{outline:2px solid #111;outline-offset:-4px}',
    '.pfa-ann--banner .pfa-ann__mini{color:#fff}',
    '.pfa-ann--banner .pfa-ann__mini-when{color:rgba(255,255,255,.85)}',
    '.pfa-ann--banner .pfa-ann__mini-go{padding:6px 10px;background:var(--ann-accent);color:#06195b;letter-spacing:.08em}',
    '.pfa-ann--banner .pfa-ann__mini:focus-visible{outline:3px solid var(--ann-accent)}',
    '@media (max-width:760px){.pfa-ann.is-min .pfa-ann__mini{padding-left:16px;gap:10px}.pfa-ann__mini-when{display:none}.pfa-ann__mini-name{flex:1 1 auto;min-width:0;overflow-wrap:anywhere}.pfa-ann__mini-go>span{display:none}.pfa-ann--banner .pfa-ann__mini-go{padding:7px}}',
    /* The banner (owner, 12 Dec 2026, the Pet Fed Delhi design: "this is the
       one"): its own colours, the picture in the middle fading into them,
       the big words on the left, the name and its button on the right. On
       a phone the picture goes on top, full width and whole. */
    /* In the site's own type (owner, 12 Dec 2026: "font is not ok. it
       doesnt align with the font of the rest of the website"): Marcellus in
       capitals for the big words and the name, as in the hero's "A kinder
       world for every animal"; Helvetica Neue for the rest, small labels
       and buttons in spaced capitals as everywhere on the site. */
    '.pfa-ann--banner{background:var(--ann-bg);color:#fff;border-bottom:0;font-family:"Helvetica Neue",Helvetica,Arial,sans-serif;--muted:#455174}',
    '.pfa-ann--banner .pfa-ann__bar{position:relative;overflow:hidden;max-width:none}',
    '.pfa-ann--banner .pfa-ann__open{display:grid;grid-template-columns:34% 40% 26%;align-items:center;position:relative;width:100%;min-height:21.32vw;padding:0;gap:0}',
    '.pfa-ann__pic{position:absolute;inset:0 23% 0 28%}',
    '.pfa-ann__pic::before{content:"";position:absolute;inset:0;background:var(--ann-pic) center/contain no-repeat}',
    '.pfa-ann__pic::after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,var(--ann-bg),transparent 17% 80%,var(--ann-bg) 95%)}',
    '.pfa-ann__copy{position:relative;grid-column:1;min-width:0;padding:20px 0 20px 4vw}',
    '.pfa-ann__big{display:block;font:400 3.9vw/1.02 Marcellus,"Marcellus Fallback","Marcellus Fallback Times",Georgia,serif;letter-spacing:.01em;text-transform:uppercase;overflow-wrap:anywhere}',
    '.pfa-ann__big em{color:var(--ann-accent);font-style:normal;font-size:1.22em}',
    '.pfa-ann__under{display:block;margin-top:1.5vw;font:700 max(12px,.9vw)/1.4 "Helvetica Neue",Helvetica,Arial,sans-serif;letter-spacing:.14em;text-transform:uppercase}',
    '.pfa-ann__event{position:relative;grid-column:3;min-width:0;padding:22px 2vw 22px 1vw;font:400 max(14px,1.08vw)/1.55 "Helvetica Neue",Helvetica,Arial,sans-serif}',
    '.pfa-ann__kick{display:block;font:700 max(11px,.78vw)/1.4 "Helvetica Neue",Helvetica,Arial,sans-serif;text-transform:uppercase;letter-spacing:.14em}',
    '.pfa-ann__title{display:block;font:400 2.45vw/1.12 Marcellus,"Marcellus Fallback","Marcellus Fallback Times",Georgia,serif;letter-spacing:.02em;text-transform:uppercase;margin:6px 0 10px;overflow-wrap:anywhere}',
    '.pfa-ann__when{display:block;white-space:pre-line;overflow-wrap:anywhere}',
    '.pfa-ann__go{display:inline-flex;align-items:center;gap:10px;width:max-content;max-width:100%;margin-top:1.3vw;padding:.78em 1.45em;background:var(--ann-accent);color:#06195b;font:700 max(12px,.84vw)/1.3 "Helvetica Neue",Helvetica,Arial,sans-serif;letter-spacing:.12em;text-transform:uppercase;transition:background .25s,transform .25s}',
    '.pfa-ann__go svg{flex:none;transition:transform .3s}',
    '.pfa-ann--banner .pfa-ann__open:hover .pfa-ann__go{background:#fff;transform:translateY(-2px)}',
    '.pfa-ann--banner .pfa-ann__open[aria-expanded="true"] .pfa-ann__go svg{transform:rotate(180deg)}',
    '.pfa-ann--banner .pfa-ann__x{position:absolute;top:0;right:0;width:44px;height:44px;border:0;color:#fff}',
    '.pfa-ann--banner .pfa-ann__x:hover{color:var(--ann-accent)}',
    '.pfa-ann--banner .pfa-ann__open:focus-visible,.pfa-ann--banner .pfa-ann__x:focus-visible{outline:3px solid var(--ann-accent);outline-offset:-4px}',
    '.pfa-ann--banner .pfa-ann__more{border-top:0;background:#f4f7ff;background:color-mix(in srgb,var(--ann-bg) 4%,#fff);color:#08164b}',
    '.pfa-ann--banner .pfa-ann__btn{border-color:var(--ann-button);color:var(--ann-button);background:#fff}',
    '.pfa-ann--banner .pfa-ann__btn--fill,.pfa-ann--banner .pfa-ann__btn:hover{background:var(--ann-button);color:#fff}',
    '.pfa-ann--banner .pfa-ann__btn--fill:hover{background:#001575;background:color-mix(in srgb,var(--ann-button) 55%,#000)}',
    '@media (max-width:860px){',
    '.pfa-ann--banner .pfa-ann__open{display:block;min-height:0}',
    '.pfa-ann__pic{display:block;position:relative;inset:auto;width:100%;height:43.5vw}',
    '.pfa-ann__pic::after{background:linear-gradient(0deg,var(--ann-bg),transparent 6%)}',
    '.pfa-ann__copy{display:block;padding:1vw 5vw 0}',
    '.pfa-ann__big{font-size:7.4vw}',
    '.pfa-ann__big br{display:none}',
    '.pfa-ann__big em{margin-left:.25em;font-size:1em}',
    '.pfa-ann__under{margin-top:2vw;font-size:max(11px,2.9vw);color:var(--ann-accent)}',
    '.pfa-ann__event{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:14px;align-items:center;margin:0 5vw;padding:14px 0 18px;font-size:clamp(13px,3.5vw,16px)}',
    '.pfa-ann__event>*{grid-column:1}',
    '.pfa-ann__event.has-kick .pfa-ann__kick{grid-column:1/-1}',
    '.pfa-ann__kick{font-size:clamp(10px,2.6vw,13px)}',
    '.pfa-ann__title{font-size:clamp(22px,6vw,36px);margin:4px 0 6px}',
    '.pfa-ann__event .pfa-ann__go{grid-column:2;grid-row:1/span 2;margin:0;padding:.9em 1em;gap:4px;font-size:clamp(11px,2.9vw,13px)}',
    '.pfa-ann__event.has-kick .pfa-ann__go{grid-row:2/span 2}',
    /* a narrow phone: the button under the date, so no word is left on a line of its own */
    '@media (max-width:400px){.pfa-ann__event{grid-template-columns:minmax(0,1fr)}.pfa-ann__event .pfa-ann__go,.pfa-ann__event.has-kick .pfa-ann__go{grid-column:1;grid-row:auto;justify-self:start;margin-top:12px}}',
    '.pfa-ann--banner .pfa-ann__x{width:36px;height:36px;top:4px;right:4px;background:rgba(4,23,101,.55);background:color-mix(in srgb,var(--ann-bg) 60%,transparent)}',
    '}',
    '@media (prefers-reduced-motion:reduce){.pfa-ann__go,.pfa-ann__go svg{transition:none}}'
  ].join('');

  var CHEV = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  var MINUS = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 12h12"/></svg>';
  var PLUS = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 12h12M12 6v12"/></svg>';

  /* the line, or on the day it ends (in India) the last-day line */
  function lineOf(a) {
    var e = Date.parse(a.endsAt || '');
    var day = function (t) { return new Date(t + 5.5 * 3600e3).toISOString().slice(0, 10); };
    return a.lastLine && isFinite(e) && day(Date.now()) === day(e - 1) ? a.lastLine : a.line;
  }
  function markup(a) {
    var rows = a.details || [], buttons = a.buttons || [];
    var more = rows.length || buttons.length || a.note;
    var line = lineOf(a);
    var h = ['<div class="pfa-ann__bar"><button class="pfa-ann__open" type="button"' + (more ? ' aria-expanded="false" aria-controls="pfaAnnMore"' : ' disabled') + '>'];
    if (a.style === 'banner') {
      h.push('<span class="pfa-ann__pic" aria-hidden="true"></span>');
      h.push('<span class="pfa-ann__copy"><span class="pfa-ann__big">' + esc(a.big) + (a.bigHi ? '<br><em>' + esc(a.bigHi) + '</em>' : '') + '</span>'
        + (a.under ? '<span class="pfa-ann__under">' + esc(a.under) + '</span>' : '') + '</span>');
      h.push('<span class="pfa-ann__event' + (a.tag ? ' has-kick' : '') + '">' + (a.tag ? '<span class="pfa-ann__kick">' + esc(a.tag) + '</span>' : '')
        + '<span class="pfa-ann__title">' + esc(a.title) + '</span><span class="pfa-ann__when">' + esc(line) + '</span>'
        + (more ? '<span class="pfa-ann__go"><span>' + esc(a.openLabel || 'Details') + '</span>' + CHEV + '</span>' : '') + '</span>');
    } else {
      if (a.tag) h.push('<span class="pfa-ann__tag"><span class="pfa-ann__dot" aria-hidden="true"></span><span>' + esc(a.tag) + '</span></span>');
      h.push('<span class="pfa-ann__line"><span class="pfa-ann__name">' + esc(a.title) + '</span><span class="pfa-ann__sub">' + esc(String(line || '').replace(/\n/g, ' ')) + '</span></span>');
      if (more) h.push('<span class="pfa-ann__more-word"><span>Details</span>' + CHEV + '</span>');
    }
    h.push('</button><button class="pfa-ann__x" type="button" aria-label="Make this announcement small" title="Make small">' + MINUS + '</button></div>');
    /* folded: its name and when, on one slim bar */
    var when = String(line || '').split('\n').join(' \u00B7 ');
    h.push('<button class="pfa-ann__mini" type="button" aria-label="Show the announcement: ' + esc(a.title) + '">'
      + '<span class="pfa-ann__mini-name">' + esc(a.title) + '</span><span class="pfa-ann__mini-when">' + esc(when) + '</span>'
      + '<span class="pfa-ann__mini-go"><span>Show</span>' + PLUS + '</span></button>');
    if (more) {
      h.push('<div class="pfa-ann__more" id="pfaAnnMore" hidden><div class="pfa-ann__in" style="--cols:' + Math.max(1, rows.length) + '">');
      rows.forEach(function (r) {
        var lines = String(r.v || '').split('\n');
        h.push('<div class="pfa-ann__item"><span class="pfa-ann__k">' + esc(r.k) + '</span><p class="pfa-ann__v"><b>' + esc(lines[0]) + '</b>'
          + lines.slice(1).map(function (l) { return '<br>' + esc(l); }).join('') + '</p></div>');
      });
      if (buttons.length) {
        h.push('<div class="pfa-ann__item pfa-ann__acts">');
        buttons.forEach(function (b, i) {
          h.push('<a class="pfa-ann__btn pfa-ann__btn--' + (i ? 'line' : 'fill') + '" data-ann-b="b' + (i + 1) + '" href="' + esc(b.href) + '"'
            + (b.external ? ' target="_blank" rel="noopener"' : '') + '>' + esc(b.label) + '</a>');
        });
        h.push('</div>');
      }
      if (a.note) h.push('<p class="pfa-ann__item pfa-ann__note">' + esc(a.note) + '</p>');
      h.push('</div></div>');
    }
    return h.join('');
  }

  var el = null, shown = null, timer = 0;
  function measure() {
    if (!el) return;
    var bar = el.querySelector(el.classList.contains('is-min') ? '.pfa-ann__mini' : '.pfa-ann__bar');
    var h = bar ? Math.round(bar.getBoundingClientRect().height) + 1 : 0;
    if (h > 1) root.style.setProperty('--pfa-ann-h', h + 'px');
  }
  function drop() {
    if (el && el.parentNode) el.parentNode.removeChild(el);
    el = null; shown = null;
    clearTimeout(timer);
    root.style.removeProperty('--pfa-ann-h');
  }
  /* One announcement drawn into a document, with its own behaviour: the
     page's strip, and the panel's preview (which counts nothing). opts:
     onOpen, onClose, onButton, small (draw the phone copy of the picture),
     picBase (where img/ pictures are read from). */
  function build(a, doc, opts) {
    var o = opts || {};
    var d = doc || document;
    if (!d.getElementById('pfaAnnCss')) {
      var st = d.createElement('style'); st.id = 'pfaAnnCss'; st.textContent = CSS; d.head.appendChild(st);
    }
    var box = d.createElement('aside');
    box.className = 'pfa-ann' + (a.style === 'banner' ? ' pfa-ann--banner' : '');
    if (a.style === 'banner') {
      var t = a.theme || {}, ok = function (c, f) { return /^#[0-9a-f]{6}$/i.test(c || '') ? c : f; };
      box.style.setProperty('--ann-bg', ok(t.bg, '#0727aa'));
      box.style.setProperty('--ann-accent', ok(t.accent, '#ffe540'));
      box.style.setProperty('--ann-button', ok(t.button, '#063ae7'));
      /* a phone takes the smaller copy of a picture kept with the site */
      var pic = String(a.picture || '');
      if (o.small && /^img\/.*-1600\.webp$/.test(pic)) pic = pic.replace(/-1600\.webp$/, '-800.webp');
      if (/^img\//.test(pic)) pic = (o.picBase || '/') + pic;
      box.style.setProperty('--ann-pic', 'url("' + pic.replace(/["\\\n]/g, encodeURIComponent) + '")');
    }
    box.id = 'pfaAnn';
    box.setAttribute('aria-label', 'Announcement: ' + a.title);
    box.setAttribute('data-cursor', 'dark');
    box.innerHTML = markup(a);
    var open = box.querySelector('.pfa-ann__open'), more = box.querySelector('#pfaAnnMore');
    if (more) open.addEventListener('click', function () {
      var on = open.getAttribute('aria-expanded') !== 'true';
      open.setAttribute('aria-expanded', String(on));
      if (on) {
        more.hidden = false;
        requestAnimationFrame(function () { requestAnimationFrame(function () { box.classList.add('is-open'); }); });
        if (o.onOpen) o.onOpen();
      } else { box.classList.remove('is-open'); more.hidden = true; }
    });
    var fold = function (on) {
      box.classList.toggle('is-min', on);
      if (on && more) { open.setAttribute('aria-expanded', 'false'); box.classList.remove('is-open'); more.hidden = true; }
    };
    if (o.folded) fold(true);
    box.querySelector('.pfa-ann__x').addEventListener('click', function () {
      fold(true);
      var m = box.querySelector('.pfa-ann__mini'); if (m) m.focus();
      if (o.onMin) o.onMin();
    });
    box.querySelector('.pfa-ann__mini').addEventListener('click', function () {
      fold(false);
      var b = box.querySelector('.pfa-ann__open'); if (b) b.focus();
      if (o.onShow) o.onShow();
    });
    Array.prototype.forEach.call(box.querySelectorAll('[data-ann-b]'), function (b) {
      b.addEventListener('click', function (ev) { if (o.onButton) o.onButton(b.getAttribute('data-ann-b'), ev); });
    });
    return box;
  }

  /* the panel's preview uses the same drawing */
  window.PFAAnnounceKit = { css: CSS, build: build, lineOf: lineOf };
  if (!slot || document.getElementById('pfaAnn')) return;

  function paint(a) {
    if (shown && a && shown.id === a.id && JSON.stringify(shown) === JSON.stringify(a)) return;
    drop();
    if (!a) return;
    el = build(a, document, {
      small: Math.min(innerWidth, 1200) * (window.devicePixelRatio || 1) <= 900,
      onOpen: function () { count(a, 'open'); },
      folded: folded(a),
      onMin: function () { store('pfa-ann:min:' + a.id, '1'); count(a, 'min'); measure(); },
      onShow: function () { store('pfa-ann:min:' + a.id, null); store('pfa-ann:closed:' + a.id, null); count(a, 'show'); measure(); },
      onButton: function (k) { count(a, k); }
    });
    slot.parentNode.insertBefore(el, slot);
    shown = a;
    measure();
    count(a, 'seen');
    var end = Date.parse(a.endsAt || '');
    if (isFinite(end) && end - Date.now() < 864e5) timer = setTimeout(function () { drop(); store(CACHE, null); }, Math.max(0, end - Date.now()));
  }
  addEventListener('resize', measure);

  /* What this browser saw last time, at once, so the page does not jump
     when the answer comes; then what the site says now. */
  var kept = null;
  try { kept = JSON.parse(store(CACHE) || 'null'); } catch (_) { kept = null; }
  if (live(kept, Date.now())) paint(kept); else if (kept) store(CACHE, null);

  fetch(URL_, { headers: { Accept: 'application/json' } })
    .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
    .then(function (d) {
      var a = d && d.announcement;
      if (a && live(a, Date.now())) { store(CACHE, JSON.stringify(a)); paint(a); }
      else { store(CACHE, null); drop(); }
    })
    .catch(function () { /* the site could not be asked: keep what is shown, if it is still in its time */ });

  window.PFAAnnounce = { paint: paint, drop: drop };
})();
