/* The panel's Announcements section (owner, 12 Dec 2026: "give admin the
   control to release new announcements like these, cms and keep track on
   how many clicked this on website. option to show and hide anytime").

   A list, newest first: each announcement's state (showing now, waiting to
   start, ended, hidden), its times in India, and its numbers: how many
   people saw it, opened its details, pressed each button and closed it.
   Show or Hide works with one press, any time. New announcement opens a
   short form: the look first (Strip, a quiet line; or Banner, a picture,
   big words and its own colours, like Pet Fed Delhi's), the name and line,
   its start and end, then the details, buttons and small print each under
   a + until wanted. A preview beside the form draws it as a computer and a
   phone will, with the site's own drawing (assets/announce.js).
   Read from and saved through /api/admin/announcements
   (lib/routes/admin/announcements.js). admin.html calls PFAAnnouncements.pane(). */
(function () {
  'use strict';
  var A = window.PFAAdmin;
  if (!A) return;
  var $ = A.$; var esc = A.esc;
  var URL_ = '/api/admin/announcements';

  var style = document.createElement('style');
  style.textContent = [
    '.an-top{display:flex;flex-wrap:wrap;gap:10px 16px;align-items:center;justify-content:space-between;margin:0 0 14px}',
    '.an-top .press,.an-foot .press{width:auto;display:inline-flex;align-items:center;min-height:40px;padding:0 20px}',
    '.an-list{display:grid;gap:10px}',
    '.an-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px 16px;align-items:start;padding:16px;border:1px solid var(--line)}',
    '.an-row b{display:block;font-size:15px;line-height:1.4;overflow-wrap:anywhere}',
    '.an-row .an-line{margin:4px 0 0;font-size:13px;line-height:1.5;color:var(--muted);overflow-wrap:anywhere}',
    '.an-row small{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;margin-top:8px;color:var(--muted);font-size:12px;line-height:1.4}',
    '.an-acts{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end}',
    '.an-acts .ghost{height:34px;padding:0 12px}',
    '.an-nums{grid-column:1/-1;display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:1px;background:var(--line);border:1px solid var(--line)}',
    '.an-num{background:var(--paper);padding:10px 12px;min-width:0}',
    '.an-num strong{display:block;font-size:20px;line-height:1.2;font-variant-numeric:tabular-nums}',
    '.an-num span{display:block;margin-top:4px;font-size:12px;line-height:1.4;color:var(--muted);overflow-wrap:anywhere}',
    '.an-num span+span{margin-top:2px}',
    '.flag[data-s="live"]{border-color:var(--ink);background:var(--ink);color:var(--paper)}',
    '.flag[data-s="waiting"],.flag[data-s="scheduled"]{border-color:var(--working);color:var(--working)}',
    '.flag[data-s="hidden"],.flag[data-s="ended"]{border-color:var(--muted);color:var(--muted);border-style:dashed}',
    '.an-form{display:grid;gap:20px;max-width:760px}',
    '.an-f{display:grid;gap:7px;min-width:0}',
    '.an-f>span{font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}',
    '.an-f input,.an-f textarea{width:100%;box-sizing:border-box;padding:11px 12px;border:1px solid var(--line);background:var(--paper);font:inherit;font-size:14px;color:var(--ink);border-radius:0}',
    '.an-f textarea{min-height:64px;resize:vertical;line-height:1.55}',
    '.an-f input:focus,.an-f textarea:focus{outline:none;border-color:var(--ink)}',
    '.an-f.is-bad input,.an-f.is-bad textarea{border-color:#a3251f}',
    '.an-two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}',
    '.an-hint{margin:0;font-size:12px;line-height:1.5;color:var(--muted)}',
    '.an-box{display:grid;gap:14px;padding:16px;border:1px solid var(--line)}',
    '.an-box[hidden]{display:none}',
    '.an-set{display:grid;gap:10px;padding:0 0 14px;border-bottom:1px solid var(--line)}',
    '.an-set:last-child{padding-bottom:0;border-bottom:0}',
    '.an-plus{display:inline-flex;align-items:center;gap:8px;width:max-content;padding:0;border:0;background:none;font:inherit;font-size:12px;letter-spacing:.12em;text-transform:uppercase;cursor:pointer;color:var(--ink)}',
    '.an-plus i{font-style:normal;font-size:16px;line-height:1;display:inline-block;transition:transform .2s}',
    '.an-plus[aria-expanded="true"] i{transform:rotate(45deg)}',
    '.an-check{display:inline-flex;align-items:flex-start;gap:10px;font-size:14px;line-height:1.45;cursor:pointer}',
    '.an-check input{width:18px;height:18px;margin:1px 0 0;flex:none}',
    '.an-foot{display:flex;flex-wrap:wrap;gap:10px;align-items:center;position:sticky;bottom:0;background:var(--paper);padding:12px 0;border-top:1px solid var(--line)}',
    '.an-err{margin:0;color:#a3251f;font-size:13px;line-height:1.5}',
    '.an-err:empty{display:none}',
    '.an-radio{display:flex;flex-wrap:wrap;gap:10px 22px;font-size:14px}',
    '.an-radio label{display:inline-flex;align-items:center;gap:9px;cursor:pointer;line-height:1.4}',
    '.an-radio input{width:18px;height:18px;margin:0;flex:none}',
    '.an-three{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}',
    '.an-f input[type=color]{height:44px;padding:4px;cursor:pointer}',
    '.an-file{display:flex;flex-wrap:wrap;gap:10px;align-items:center}',
    '.an-file input[type=file]{font:inherit;font-size:13px;max-width:100%}',
    '.an-got img{display:block;max-width:260px;max-height:120px;margin-top:8px;object-fit:contain;background:var(--line)}',
    '.an-bar{height:6px;background:var(--line);overflow:hidden}',
    '.an-bar i{display:block;height:100%;width:0;background:var(--ink);transition:width .2s}',
    '.an-prev{display:grid;gap:14px;padding:16px;border:1px solid var(--line);background:#fafaf9}',
    '.an-prev>span{font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}',
    '.an-screens{display:grid;grid-template-columns:minmax(0,1fr) 200px;gap:16px;align-items:start}',
    '.an-screen{position:relative;overflow:hidden;border:1px solid var(--line);background:#fff}',
    '.an-screen iframe{position:absolute;left:0;top:0;border:0;transform-origin:0 0;background:#fff}',
    '.an-screen small{position:absolute;right:6px;bottom:4px;font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:var(--muted);background:#fff;padding:1px 4px}',
    '@media (max-width:900px){.an-screens{grid-template-columns:minmax(0,1fr)}.an-three{grid-template-columns:1fr}}',
    '@media (max-width:600px){.an-row{grid-template-columns:minmax(0,1fr)}.an-acts{justify-content:flex-start}.an-two{grid-template-columns:1fr}}'
  ].join('');
  document.head.appendChild(style);

  var S = { list: [], showing: '', now: '', edit: null, busy: false };
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function node() { return $('[data-pane="announcements"]'); }
  function api(body) { return A.api(URL_, body ? { method: 'POST', body: body } : undefined); }
  function fail(e) { var n = node(); if (n) A.fail(n, e); }
  /* a time in India, as "13 Dec, 9 PM" (with the year when it is not this one) */
  function when(iso) {
    var t = Date.parse(String(iso || ''));
    if (!isFinite(t)) return '';
    var d = new Date(t + 5.5 * 3600e3);
    var h = d.getUTCHours(), m = d.getUTCMinutes();
    var hh = (h % 12) || 12, ap = h < 12 ? 'AM' : 'PM';
    var yr = d.getUTCFullYear() !== new Date().getFullYear() ? ' ' + d.getUTCFullYear() : '';
    return d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + yr + ', ' + hh + (m ? ':' + (m < 10 ? '0' : '') + m : '') + ' ' + ap;
  }
  function n(v) { return Number(v) || 0; }

  function pane() {
    var p = node();
    if (!p) return;
    p.innerHTML = '<div class="loading">Reading the announcements…</div>';
    load().then(function () { S.edit = null; paintList(); }).catch(fail);
  }
  function load() {
    return api().then(function (d) { S.list = d.announcements || []; S.showing = d.showing || ''; S.now = d.now || ''; });
  }

  function flagOf(a) {
    if (a.state === 'live' && a.id === S.showing) return '<span class="flag" data-s="live">Showing now</span>';
    if (a.state === 'live') return '<span class="flag" data-s="waiting">Waiting: a newer one is showing</span>';
    if (a.state === 'scheduled') return '<span class="flag" data-s="scheduled">Starts ' + esc(when(a.startsAt)) + '</span>';
    if (a.state === 'ended') return '<span class="flag" data-s="ended">Ended</span>';
    return '<span class="flag" data-s="hidden">Hidden</span>';
  }
  /* Each figure: the number, what it counts, and, under it, the people
     behind it as a share of those who saw it. */
  function numbers(a) {
    var s = a.stats || {}, seen = n(s.seenPeople || s.seen);
    var share = function (p) { return seen ? Math.round(p / seen * 100) + '% of those who saw it' : ''; };
    var cells = [[seen, seen === 1 ? 'person saw it' : 'people saw it', ''], [n(s.openPeople), 'opened the details', share(n(s.openPeople))]];
    (a.buttons || []).forEach(function (b, i) {
      var k = 'b' + (i + 1), ppl = n(s[k + 'People']);
      cells.push([n(s[k]), (n(s[k]) === 1 ? 'press' : 'presses') + ' of ' + b.label, ppl ? (ppl === 1 ? '1 person' : ppl + ' people') + ', ' + share(ppl) : '']);
    });
    /* the minus folds it to a slim bar (until 12 Dec 2026 it was a cross that closed it) */
    var small = n(s.minPeople) + n(s.closePeople);
    cells.push([small, 'made it small', small ? share(small) : '']);
    cells.push([n(s.showPeople), 'opened it again', '']);
    return '<div class="an-nums" aria-label="Numbers">' + cells.map(function (c) {
      return '<div class="an-num"><strong>' + c[0] + '</strong><span>' + esc(c[1]) + '</span>' + (c[2] ? '<span>' + esc(c[2]) + '</span>' : '') + '</div>';
    }).join('') + '</div>';
  }

  function paintList(note) {
    var p = node();
    if (!p) return;
    var out = ['<div class="an-top"><p class="an-hint" style="max-width:64ch">The strip under the header on the home page. One shows at a time: of those on, the one that started last. It goes by itself at its end time. Numbers count people, never who they are.</p>'
      + '<button class="press" type="button" data-an="new">New announcement</button></div>'];
    if (note) out.push('<p class="an-hint" role="status" style="margin:0 0 12px;color:var(--ink)">' + esc(note) + '</p>');
    if (!S.list.length) out.push('<div class="empty"><b>No announcements yet</b>Press New announcement to write the first one.</div>');
    else {
      out.push('<div class="an-list">');
      S.list.forEach(function (a) {
        var times = when(a.startsAt) + (a.endsAt ? ' to ' + when(a.endsAt) : ', until hidden');
        out.push('<div class="an-row"><div><b>' + esc(a.title) + '</b><p class="an-line">' + esc(String(a.line || '').replace(/\n/g, ', ')) + '</p><small>' + flagOf(a) + '<span>' + esc(times) + '</span></small></div>'
          + '<div class="an-acts"><button class="ghost" type="button" data-an="edit" data-id="' + esc(a.id) + '">Edit</button>'
          + (a.state === 'ended' ? '' : '<button class="ghost" type="button" data-an="' + (a.hidden ? 'show' : 'hide') + '" data-id="' + esc(a.id) + '">' + (a.hidden ? 'Show on the site' : 'Hide') + '</button>')
          + '<button class="ghost danger" type="button" data-an="remove" data-id="' + esc(a.id) + '">Take off the list</button></div>'
          + numbers(a) + '</div>');
      });
      out.push('</div>');
    }
    p.innerHTML = out.join('');
  }

  var THEME = { bg: '#0727aa', accent: '#ffe540', button: '#063ae7' };
  function blank() {
    return { id: '', style: 'strip', title: '', tag: '', line: '', lastLine: '', details: [], buttons: [], note: '', startsInput: S.now || '', endsInput: '', hidden: false,
      picture: '', big: '', bigHi: '', under: '', openLabel: '', theme: { bg: THEME.bg, accent: THEME.accent, button: THEME.button } };
  }
  function startEdit(a) {
    var e = blank();
    if (a) Object.keys(e).forEach(function (k) { if (a[k] != null) e[k] = a[k]; });
    e.details = (e.details || []).map(function (r) { return { k: r.k, v: r.v }; });
    e.buttons = (e.buttons || []).map(function (b) { return { label: b.label, href: b.href }; });
    e.theme = Object.assign({}, THEME, e.theme || {});
    S.edit = e;
    paintForm();
  }

  function field(id, label, value, opts) {
    var o = opts || {};
    var input = o.area
      ? '<textarea id="' + id + '" maxlength="' + (o.max || 160) + '" rows="2" placeholder="' + esc(o.ph || '') + '">' + esc(value) + '</textarea>'
      : '<input type="' + (o.type || 'text') + '" id="' + id + '"' + (o.max ? ' maxlength="' + o.max + '"' : '') + ' value="' + esc(value) + '"' + (o.type === 'color' ? '' : ' placeholder="' + esc(o.ph || '') + '"') + '>';
    return '<label class="an-f" data-f="' + (o.f || id) + '"><span>' + esc(label) + '</span>' + input + (o.hint ? '<p class="an-hint">' + esc(o.hint) + '</p>' : '') + '</label>';
  }
  function plus(id, label, open) {
    return '<button class="an-plus" type="button" data-an="toggle" aria-controls="' + id + '" aria-expanded="' + !!open + '"><i aria-hidden="true">+</i>' + esc(label) + '</button>';
  }
  function paintForm(error, badField) {
    var p = node(), e = S.edit;
    if (!p || !e) return;
    var rows = e.details.concat([]); while (rows.length < 3) rows.push({ k: '', v: '' });
    var bts = e.buttons.concat([]); while (bts.length < 2) bts.push({ label: '', href: '' });
    var out = ['<div class="an-form">', '<div><button class="ghost" type="button" data-an="back">Back to the announcements</button></div>'];
    var banner = e.style === 'banner';
    out.push('<div class="an-f"><span>Look</span><div class="an-radio">'
      + '<label><input type="radio" name="anStyle" value="strip"' + (banner ? '' : ' checked') + '>Strip: one quiet line</label>'
      + '<label><input type="radio" name="anStyle" value="banner"' + (banner ? ' checked' : '') + '>Banner: picture, big words, own colours</label></div></div>');
    out.push('<div class="an-prev"><span>Preview, as visitors will see it (tap it to open the details)</span><div class="an-screens">'
      + '<div class="an-screen" id="anPrevDesk"><small>Computer</small></div><div class="an-screen" id="anPrevPhone"><small>Phone</small></div></div></div>');
    out.push('<div class="an-box" id="anBanner"' + (banner ? '' : ' hidden') + '>'
      + '<div class="an-f" data-f="picture"><span>Picture</span>'
      + (e.picture ? '<p class="an-got">The picture:<img src="' + esc(/^img\//.test(e.picture) ? 'https://peopleforanimalsindia.org/' + e.picture : e.picture) + '" alt=""></p>' : '')
      + '<div class="an-file"><input type="file" id="anPicFile" accept="image/jpeg,image/png,image/webp"></div><div class="an-bar" id="anPicBar" hidden><i></i></div>'
      + '<p class="an-hint">Wide works best (about 2.3 times as wide as it is tall). It sits in the middle on a computer and on top on a phone, shown whole.</p></div>'
      + '<div class="an-two">' + field('anBig', 'Big words', e.big, { max: 40, ph: 'Bring your', f: 'big' })
      + field('anBigHi', 'Then, in the accent colour', e.bigHi, { max: 30, ph: 'human.', f: 'bigHi' }) + '</div>'
      + field('anUnder', 'Short line under them', e.under, { max: 60, ph: 'Pets go free.', f: 'under' })
      + field('anOpen', 'Words on its button', e.openLabel, { max: 24, ph: 'Tickets & info', f: 'openLabel', hint: 'The button opens the details below.' })
      + '<div class="an-three">' + field('anBg', 'Background', e.theme.bg, { type: 'color', f: 'theme' }) + field('anAccent', 'Accent', e.theme.accent, { type: 'color', f: 'theme' })
      + field('anBtn', 'Buttons in the details', e.theme.button, { type: 'color', f: 'theme' }) + '</div></div>');
    out.push(field('anTitle', banner ? 'Name' : 'Name on the strip', e.title, { max: 40, ph: 'Pet Fed Delhi', f: 'title', hint: banner ? '' : 'Shown in capitals.' }));
    out.push(field('anTag', banner ? 'Small words above the name (optional)' : 'Small label before it (optional)', e.tag, { max: 40, ph: banner ? 'Meet People for Animals at' : 'On now', f: 'tag', hint: banner ? '' : 'A word or two, like On now or Tomorrow. Not shown on a phone.' }));
    out.push(field('anLine', banner ? 'When and where' : 'The line beside it', e.line, banner ? { area: true, max: 120, ph: '12 & 13 December 2026\nNSIC, Okhla \u00B7 11 AM to 9 PM', f: 'line', hint: 'Two short lines at most.' } : { max: 120, ph: 'Sat 12 and Sun 13 Dec at NSIC Okhla. Bring your pet, pets go free.', f: 'line', hint: 'One short sentence: what, when and where.' }));
    out.push(field('anLast', 'On its last day, instead (optional)', e.lastLine, banner ? { area: true, max: 120, ph: 'Last day! 13 December\nNSIC, Okhla \u00B7 11 AM to 9 PM', f: 'line' } : { max: 120, ph: 'Last day today, till 9 PM', f: 'line' }));
    out.push('<div class="an-two">' + field('anStart', 'Starts (India time)', e.startsInput, { type: 'datetime-local', f: 'startsAt' })
      + field('anEnd', 'Ends (India time)', e.endsInput, { type: 'datetime-local', f: 'endsAt' }) + '</div>');
    out.push('<p class="an-hint" style="margin-top:-12px">Past the end time nobody sees it, and it leaves pages already open too. Leave the end empty to keep it until you hide it.</p>');
    var hasRows = e.details.length > 0, hasBts = e.buttons.length > 0, hasNote = !!e.note;
    out.push(plus('anRows', 'Details (open when someone taps the strip)', hasRows));
    out.push('<div class="an-box" id="anRows"' + (hasRows ? '' : ' hidden') + '>' + rows.map(function (r, i) {
      return '<div class="an-set">' + field('anK' + i, 'Detail ' + (i + 1) + ': label', r.k, { max: 24, ph: ['When', 'Where', 'Tickets'][i], f: 'details' })
        + field('anV' + i, 'What it says', r.v, { area: true, max: 160, ph: ['Sat 12 and Sun 13 Dec 2026\n11 AM to 9 PM', 'NSIC Exhibition Ground, Okhla', 'From ₹599'][i], f: 'details' }) + '</div>';
    }).join('') + '<p class="an-hint">The first line shows in bold. Leave a detail empty to leave it out.</p></div>');
    out.push(plus('anBts', 'Buttons', hasBts));
    out.push('<div class="an-box" id="anBts"' + (hasBts ? '' : ' hidden') + '>' + bts.map(function (b, i) {
      return '<div class="an-set">' + field('anBL' + i, (i ? 'Second' : 'Main') + ' button: words', b.label, { max: 24, ph: i ? 'Directions' : 'Get tickets', f: 'buttons' })
        + field('anBH' + i, 'Where it goes', b.href, { max: 500, ph: i ? 'https://maps.google.com/…' : 'donate.html, https://…, or a phone number', f: 'buttons' }) + '</div>';
    }).join('') + '<p class="an-hint">A page of this site (like donate.html), a web address, a phone number or an email. Web addresses open in a new tab. Each button press is counted.</p></div>');
    out.push(plus('anNoteBox', 'Small print', hasNote));
    out.push('<div class="an-box" id="anNoteBox"' + (hasNote ? '' : ' hidden') + '>' + field('anNote', 'A line under the details', e.note, { area: true, max: 300, f: 'note' }) + '</div>');
    out.push('<label class="an-check"><input type="checkbox" id="anHidden"' + (e.hidden ? ' checked' : '') + '><span>Keep it hidden for now (Show on the site puts it up with one press)</span></label>');
    out.push('<div class="an-foot"><button class="press" type="button" data-an="save">' + (e.id ? 'Save' : 'Put it up') + '</button>'
      + '<button class="ghost" type="button" data-an="back">Cancel</button><p class="an-err" role="alert" id="anErr">' + esc(error || '') + '</p></div>');
    out.push('</div>');
    p.innerHTML = out.join('');
    preview();
    if (badField) {
      var bad = p.querySelector('[data-f="' + badField + '"]');
      if (bad) { bad.classList.add('is-bad'); var box = bad.closest('.an-box'); if (box && box.hidden) { box.hidden = false; var t = p.querySelector('[aria-controls="' + box.id + '"]'); if (t) t.setAttribute('aria-expanded', 'true'); } bad.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
    }
  }

  function read() {
    var e = S.edit;
    var v = function (id) { var el = document.getElementById(id); return el ? el.value : ''; };
    var open = function (id) { var b = document.getElementById(id); return b && !b.hidden; };
    e.title = v('anTitle'); e.line = v('anLine'); e.tag = v('anTag'); e.lastLine = v('anLast');
    var st = document.querySelector('input[name=anStyle]:checked'); if (st) e.style = st.value;
    e.big = v('anBig'); e.bigHi = v('anBigHi'); e.under = v('anUnder'); e.openLabel = v('anOpen');
    e.theme = { bg: v('anBg') || THEME.bg, accent: v('anAccent') || THEME.accent, button: v('anBtn') || THEME.button };
    e.startsInput = v('anStart'); e.endsInput = v('anEnd');
    e.details = []; e.buttons = [];
    if (open('anRows')) for (var i = 0; i < 3; i++) { var k = v('anK' + i), t = v('anV' + i); if (k.trim() || t.trim()) e.details.push({ k: k, v: t }); }
    if (open('anBts')) for (var j = 0; j < 2; j++) { var l = v('anBL' + j), h = v('anBH' + j); if (l.trim() || h.trim()) e.buttons.push({ label: l, href: h }); }
    e.note = open('anNoteBox') ? v('anNote') : '';
    var hid = document.getElementById('anHidden'); e.hidden = !!(hid && hid.checked);
    return e;
  }

  function save() {
    if (S.busy) return;
    if (S.uploading) { read(); paintForm('Wait for the picture to finish uploading.'); return; }
    var e = read();
    S.busy = true;
    api({ action: 'save', id: e.id, style: e.style, title: e.title, line: e.line, lastLine: e.lastLine, tag: e.tag, details: e.details, buttons: e.buttons, note: e.note, startsAt: e.startsInput, endsAt: e.endsInput, hidden: e.hidden,
      picture: e.picture, big: e.big, bigHi: e.bigHi, under: e.under, openLabel: e.openLabel, theme: e.theme })
      .then(function (r) {
        S.busy = false;
        return load().then(function () {
          S.edit = null;
          paintList(r.hidden ? 'Saved, and hidden. Show on the site puts it up.'
            : r.state === 'scheduled' ? 'Saved. It goes up by itself at its start time.'
              : r.state === 'ended' ? 'Saved, but its end time has passed, so nobody sees it. Edit the end time to bring it back.'
                : 'Saved. Visitors see it within two minutes.');
        });
      })
      .catch(function (x) {
        S.busy = false;
        paintForm(x && x.message, x && x.data && x.data.field);
      });
  }

  /* The preview: the site's own drawing (assets/announce.js) in two small
     frames, a computer 1440 wide and a phone 390 wide, each scaled to fit. */
  function shape(e) {
    var line = String(e.line || '');
    return { id: 'preview', style: e.style, title: e.title || 'Name', line: e.style === 'banner' ? line : line.replace(/\n/g, ' '), lastLine: '', tag: e.tag,
      details: e.details.filter(function (r) { return r.k || r.v; }), buttons: e.buttons.filter(function (b) { return b.label; }).map(function (b) { return { label: b.label, href: '#', external: false }; }),
      note: e.note, picture: e.picture, big: e.big || 'Big words', bigHi: e.bigHi, under: e.under, openLabel: e.openLabel || 'Details', theme: e.theme };
  }
  function frame(host, width, a, small) {
    var kit = window.PFAAnnounceKit;
    if (!host || !kit) return;
    var f = host.querySelector('iframe');
    if (!f) { f = document.createElement('iframe'); f.setAttribute('title', 'Preview'); f.setAttribute('tabindex', '-1'); host.insertBefore(f, host.firstChild); }
    var scale = host.clientWidth / width;
    f.style.width = width + 'px';
    f.style.transform = 'scale(' + scale + ')';
    var draw = function () {
      var d = f.contentDocument;
      if (!d || !d.body) return;
      d.body.innerHTML = '';
      d.documentElement.style.setProperty('--bar', '0px');
      d.body.style.margin = '0';
      var box = kit.build(a, d, { small: small, picBase: 'https://peopleforanimalsindia.org/' });
      d.body.appendChild(box);
      var fit = function () { var h = Math.max(60, Math.ceil(box.getBoundingClientRect().height)); f.style.height = h + 'px'; host.style.height = Math.ceil(h * scale) + 'px'; };
      fit();
      box.addEventListener('click', function () { setTimeout(fit, 50); setTimeout(fit, 600); });
    };
    if (f.contentDocument && f.contentDocument.readyState === 'complete' && f.getAttribute('data-ready')) draw();
    else { f.onload = function () { f.setAttribute('data-ready', '1'); draw(); }; f.srcdoc = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=' + width + '">'
      /* the site's Marcellus, from the panel's own fonts, so the preview is in the site's type */
      + '<style>@font-face{font-family:Marcellus;font-display:block;src:url("' + location.origin + '/fonts/marcellus-latin.woff2") format("woff2")}</style></head><body></body></html>'; }
  }
  var prevTimer = 0;
  function preview() {
    clearTimeout(prevTimer);
    prevTimer = setTimeout(function () {
      if (!S.edit || !document.getElementById('anPrevDesk')) return;
      var a = shape(read());
      frame(document.getElementById('anPrevDesk'), 1440, a, false);
      frame(document.getElementById('anPrevPhone'), 390, a, true);
    }, 120);
  }

  /* A picture is made at most 2000 pixels wide before it goes. */
  function shrink(file) {
    return new Promise(function (resolve) {
      if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return resolve(file);
      var img = new Image(), url = URL.createObjectURL(file);
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, 2000 / Math.max(w, 1));
        if (k >= 1 && file.size < 900 * 1024) { URL.revokeObjectURL(url); return resolve(file); }
        var c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { resolve(b ? new File([b], 'picture.jpg', { type: 'image/jpeg' }) : file); }, 'image/jpeg', 0.86);
      };
      img.onerror = function () { URL.revokeObjectURL(url); resolve(file); };
      img.src = url;
    });
  }
  function upload(file) {
    S.uploading = true;
    var b = document.getElementById('anPicBar');
    if (b) { b.hidden = false; b.firstChild.style.width = '0'; }
    return api({ action: 'upload', type: file.type, size: file.size, origin: location.origin }).then(function (r) {
      return new Promise(function (resolve, reject) {
        var x = new XMLHttpRequest();
        x.open('PUT', r.upload);
        x.upload.onprogress = function (ev) { if (ev.lengthComputable && b) b.firstChild.style.width = Math.round(ev.loaded / ev.total * 100) + '%'; };
        x.onload = function () { x.status >= 200 && x.status < 300 ? resolve(r.path) : reject(new Error('The upload stopped. Try again.')); };
        x.onerror = function () { reject(new Error('The upload stopped. Check the connection and try again.')); };
        x.send(file);
      });
    }).then(function (path) { return api({ action: 'uploaded', path: path }); })
      .then(function (r) { S.uploading = false; return r; }, function (e) { S.uploading = false; if (b) b.hidden = true; throw e; });
  }

  document.addEventListener('input', function (ev) {
    if (S.edit && node() && node().contains(ev.target)) preview();
  });
  document.addEventListener('change', function (ev) {
    if (!S.edit || !node() || !node().contains(ev.target)) return;
    var t = ev.target;
    if (t.name === 'anStyle') { read(); paintForm(); return; }
    if (t.id === 'anPicFile' && t.files && t.files[0]) {
      shrink(t.files[0]).then(upload).then(function (r) { read(); S.edit.picture = r.url; paintForm(); })
        .catch(function (x) { read(); paintForm(x && x.message, 'picture'); });
      return;
    }
    preview();
  });
  addEventListener('resize', function () { if (S.edit) preview(); });

  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('[data-an]');
    if (!b || !node() || !node().contains(b)) return;
    var act = b.getAttribute('data-an'), id = b.getAttribute('data-id');
    var find = function () { return S.list.filter(function (x) { return x.id === id; })[0]; };
    if (act === 'new') startEdit(null);
    else if (act === 'edit') startEdit(find());
    else if (act === 'back') { S.edit = null; paintList(); }
    else if (act === 'save') save();
    else if (act === 'toggle') {
      var box = document.getElementById(b.getAttribute('aria-controls'));
      var open = b.getAttribute('aria-expanded') !== 'true';
      if (box) box.hidden = !open;
      b.setAttribute('aria-expanded', open ? 'true' : 'false');
      preview();
    } else if (act === 'hide' || act === 'show') {
      b.disabled = true;
      api({ action: act, id: id }).then(load).then(function () {
        paintList(act === 'hide' ? 'Hidden. Visitors stop seeing it within two minutes. Show on the site brings it back.' : 'On the site. Visitors see it within two minutes.');
      }).catch(function (x) { b.disabled = false; A.say ? A.say(x && x.message) : alert(x && x.message); });
    } else if (act === 'remove') {
      var a = find();
      if (!a || !confirm('Take “' + a.title + '” off the list and the site? Its record and numbers are kept.')) return;
      b.disabled = true;
      api({ action: 'remove', id: id }).then(load).then(function () { paintList('Taken off.'); })
        .catch(function (x) { b.disabled = false; A.say ? A.say(x && x.message) : alert(x && x.message); });
    }
  });

  window.PFAAnnouncements = { pane: pane };
})();
