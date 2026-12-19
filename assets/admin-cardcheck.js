/* People for Animals - Check the cards.
   ------------------------------------------------------------------------
   Owner, 17 Nov 2026: "there should be an easy way to preview and correct
   both caregiver and membership cards. easy way to do it in 1 go and also
   to do 1 by 1.. work on the UX. keep it super simple. people of age 70
   should be able to do it easily", and of the colony caregiver card, "where
   is the new style colony caregiver card. still see the old style!".

   One screen over the register, for either kind of card, drawn in the new
   style: the card exactly as its holder sees it online.

     One by one   the card large, and under it three boxes in large type:
                  Name on the card, District, State. The card changes as
                  you type. Save and go to the next card, or Next card when
                  nothing changed; Previous to go back. A membership with no
                  card yet has Issue this card instead, with the name typed.
     Revoke       a card issued and online can be revoked here (owner, 17
                  Nov 2026: "there should be option to revoke as well",
                  "for both membership and colony caregiver"): its page then
                  says it is no longer valid. Issue it again brings it back.
     All at once  every card at once, each with its name and a Change
                  button that opens it one by one; for memberships, Issue
                  every card not yet issued.

   Corrections go to lib/routes/admin/digital-cards.js (action correct): the
   card the register keeps, so the printed card and the card online read
   the same, and a card already online is brought up to date at once.

   PFACardCheck.open({ kind: 'member' | 'caregiver', items, start, changed })
   items: [{ ref, issued, online, name, number, district, state, tier }]
   ------------------------------------------------------------------------ */
(function () {
  'use strict';
  var A = window.PFAAdmin;
  if (!A || window.PFACardCheck) return;
  var esc = A.esc;

  var style = document.createElement('style');
  style.textContent = [
    /* the card in a case's drawer: the whole row, at a card's width, never
       narrow enough to stand upright (owner, 23 Nov 2026: "it should be the
       one that you see under caregivers tab ... not vertical like this..it
       is the credit card style layout") */
    '.preview.ccx-wide{grid-template-columns:minmax(520px,620px);overflow-x:auto}',
    '.preview.ccx-wide .cardbtn{cursor:pointer}',
    '.ccx{position:fixed;inset:0;z-index:90;background:var(--paper,#fff);display:flex;flex-direction:column;overflow:hidden}',
    '.ccx[hidden]{display:none}',
    '.ccx__bar{display:flex;flex-wrap:wrap;align-items:center;gap:12px 20px;padding:16px clamp(16px,3vw,40px);border-bottom:1px solid var(--line)}',
    '.ccx__bar h2{margin:0;font-family:var(--display,Marcellus,serif);font-weight:400;font-size:26px;flex:1 1 240px}',
    '.ccx__views{display:flex;gap:0;border:1px solid var(--ink)}',
    '.ccx__views button{min-height:52px;padding:0 22px;border:0;background:transparent;font:inherit;font-size:16px;font-weight:600;cursor:pointer;color:var(--ink)}',
    '.ccx__views button[aria-pressed="true"]{background:var(--ink);color:#fff}',
    '.ccx__shut{min-height:52px;padding:0 24px;font-size:16px}',
    '.ccx__shut[hidden],.ccx__sample[hidden]{display:none}',
    '.ccx__sample{display:grid;gap:10px;padding:16px clamp(16px,3vw,40px);border-bottom:1px solid var(--line);font-size:15px;line-height:1.5}',
    '.ccx__sample p{margin:0;max-width:80ch}.ccx__samplelink a{text-decoration:underline;overflow-wrap:anywhere}',
    '.ccx__sample .ccx__pic{display:flex;flex-wrap:wrap;gap:10px}.ccx__sample .ccx__say:empty{display:none}',
    '.ccx__samplegrid{display:grid;grid-template-columns:minmax(0,440px) minmax(0,1fr);gap:20px 32px;align-items:start;margin:6px 0 0}',
    '.ccx__samplecard{min-width:0}.ccx__samplecol{min-width:0}.ccx__samplecol .ccx__dl{margin:14px 0 0}',
    '.ccx__sampleform{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 16px;min-width:0;max-width:640px}',
    '.ccx__sampleform label{display:grid;gap:6px;font-size:14px;font-weight:600;min-width:0}.ccx__sampleform label:first-child,.ccx__sampleform .ccx__pic{grid-column:1 / -1}',
    '.ccx__sampleform input{height:48px;padding:0 12px;border:1px solid var(--ink);border-radius:0;font:inherit;font-size:16px;font-weight:400;color:var(--ink);background:#fff;min-width:0;width:100%;box-sizing:border-box}',
    '.ccx__sampleform .press{min-height:52px;padding:0 24px;font-size:16px;width:auto}.ccx__sampleform .press:disabled{opacity:.45}',
    '.ccx__sample .ccx__say[data-tone="bad"]{color:#a3251f}.ccx__sample .ccx__say[data-tone="good"]{color:#1f6b3a}',
    '@media (max-width:860px){.ccx__samplegrid{grid-template-columns:minmax(0,1fr)}}@media (max-width:480px){.ccx__sampleform{grid-template-columns:minmax(0,1fr)}}',
    '.ccx__scroll{flex:1 1 auto;min-height:0;overflow:auto;overscroll-behavior:contain}.ccx__body{padding:clamp(16px,3vw,40px)}',
    '.ccx__count{margin:0 0 16px;font-size:18px;color:var(--muted)}.ccx__count b{color:var(--ink)}',
    '.ccx__one{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);gap:28px 44px;align-items:start;max-width:1200px}',
    '.ccx__card .dc{max-width:560px}',
    '.ccx__tip{margin:10px 0 0;font-size:15px;color:var(--muted)}',
    '.ccx__fix{display:grid;gap:18px}',
    '.ccx__now{margin:0;padding:12px 16px;border:1px solid var(--line);font-size:17px;line-height:1.5}',
    '.ccx__fix label{display:grid;gap:8px;font-size:17px;font-weight:600;color:var(--ink)}',
    '.ccx__fix input{height:56px;padding:0 16px;border:1px solid var(--ink);border-radius:0;font:inherit;font-size:20px;font-weight:400;color:var(--ink);background:#fff;min-width:0}',
    '.ccx__fix input:focus-visible{outline:3px solid var(--ink);outline-offset:2px}',
    '.ccx__fix input[readonly]{border-color:var(--line);background:var(--paper,#fafafa);color:var(--muted)}',
    '.ccx__say{margin:0;min-height:24px;font-size:17px;line-height:1.5;overflow-wrap:anywhere}.ccx__say[data-tone="bad"]{color:#b42318}.ccx__say[data-tone="good"]{color:#1f6b3a}',
    '.ccx__go{display:flex;flex-wrap:wrap;gap:12px}',
    '.ccx__life{padding-top:16px;border-top:1px solid var(--line)}.ccx__life:empty{display:none}',
    '.ccx__life button{min-height:56px;padding:0 24px;font-size:16px;width:auto;margin:0}',
    '.ccx__revoke{color:#b42318;border-color:#b42318}',
    '.ccx__go button{min-height:60px;padding:0 26px;font-size:17px;width:auto;margin:0}',
    '.ccx__go .press{flex:1 1 260px}',
    '.ccx__all-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px 20px;margin:0 0 20px}',
    '.ccx__all-head p{margin:0;font-size:17px;line-height:1.5;max-width:60ch}',
    '.ccx__all-head button{min-height:56px;padding:0 24px;font-size:16px;width:auto;margin:0}',
    '.ccx__grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:28px 24px;margin:0;padding:0;list-style:none}',
    '.ccx__grid li{display:grid;gap:10px;align-content:start}',
    '.ccx__grid .dc{max-width:none}',
    '.ccx__grid .dc__noprint{display:none}',
    '.ccx__who{display:flex;align-items:center;justify-content:space-between;gap:12px}',
    '.ccx__who b{font-size:17px;overflow-wrap:anywhere}.ccx__who small{display:block;font-size:14px;color:var(--muted);font-weight:400}',
    '.ccx__who button{min-height:48px;padding:0 20px;font-size:16px;width:auto;margin:0;flex:none}',
    '.ccx__wait{display:grid;place-items:center;aspect-ratio:85.6/54;border:1px dashed var(--line);color:var(--muted);font-size:15px}',
    '@media (max-width:860px){.ccx__one{grid-template-columns:minmax(0,1fr)}.ccx__bar h2{font-size:21px;flex:1 1 0;min-width:0}.ccx__shut{order:2}.ccx__views{order:3;flex:1 1 100%}.ccx__views button{flex:1 1 50%}}',
    '@media (max-width:560px){.ccx__bar h2{flex:1 1 100%}.ccx__bar .ccx__shut{flex:1 1 auto}}',
    /* Members and Caregivers read alike (17 Nov 2026: "why is the members
       section so diff from colony caregiver"): the same four parts, each
       opening with the register's own control, the register's buttons, and
       on a phone each line of a list stands as a card, nothing off screen */
    '.mq-bar{display:flex;flex-wrap:wrap;width:max-content;max-width:100%;margin:0 0 14px}',
    ':is([data-pane="apply"],[data-pane="cards"],[data-pane="membership"],[data-pane="verify"],[data-pane="caregivers"],.rg) :is(.ghost,.press){display:inline-flex;align-items:center;justify-content:center;width:auto;height:auto;min-height:38px;padding:0 14px;font-size:13px;letter-spacing:0;text-transform:none}',
    '.main[data-sub] .pane[data-pane="caregivers"]::before{content:"Every card"!important;display:block;font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:var(--muted);margin:0 0 16px}',
    '[data-pane="verify"] .tools input{flex:0 1 440px}',
    '.ccx :is(.ghost,.press){text-transform:none;letter-spacing:0}',
    '.ccx__pic{display:flex;flex-wrap:wrap;gap:12px;margin:16px 0 0}.ccx__pic .ghost{min-height:52px;padding:0 22px;font-size:16px}.ccx .checks:empty{display:none}',
    '.ccx__all-acts{display:flex;flex-wrap:wrap;gap:12px}',
    /* the nudge buttons on one line under the slider, not wrapped into the 200px column */
    '.ccx__sig .ct-sig__nudge{grid-column:1 / -1}',
    /* side by side, the sample card stays in view while the signature setting below the form is scrolled */
    '@media (min-width:861px){.ccx__samplegrid>.ccx__samplecol:first-child{position:sticky;top:16px}}',
    '.ccx__sig{margin:18px 0 0;max-width:560px}.ccx__sig .ct-sig__note{font-size:14px;line-height:1.55}',
    /* large and plain, as the rest of this screen: the name above its slider */
    '.ccx__sig summary{font-size:16px;min-height:44px}.ccx__sig .ct-sig__row{grid-template-columns:minmax(0,1fr) 200px;gap:6px 16px;margin:0 0 12px}.ccx__sig .ct-sig__row label{grid-column:1 / -1;font-size:15px;font-weight:600;letter-spacing:0;text-transform:none;color:var(--ink)}',
    '.ccx__sig .ct-sig__num{display:flex;align-items:center;gap:8px;font-size:14px;white-space:nowrap}.ccx__sig .ct-sig__num input{width:76px;height:44px;font-size:16px}.ccx__sig .ct-sig__acts .press,.ccx__sig .ct-sig__acts .ghost{min-height:48px;padding:0 20px;font-size:15px}',
    '.mq-bar b{display:inline-flex;align-items:center;min-height:38px;padding:0 12px;background:var(--ink);color:var(--paper);font-size:12px;font-weight:400}',
    '@media (max-width:760px){.mq-bar{width:100%}.mq-bar button{flex:1 1 auto}}',
    '@media (max-width:760px){[data-pane="membership"] :is(table,tbody,tr,td){display:block}[data-pane="membership"] thead{display:none}[data-pane="membership"] tr{position:relative;padding:12px 12px 12px 48px;border-bottom:1px solid var(--line)}[data-pane="membership"] td{padding:3px 0;border:0}[data-pane="membership"] td.mq-pick{position:absolute;left:12px;top:12px}[data-pane="membership"] .mq-do{text-align:left;white-space:normal;padding-top:10px}[data-pane="membership"] .mq-slots,[data-pane="membership"] .mq-courier{justify-content:flex-start}[data-pane="membership"] .wrap{overflow:visible}}'
  ].join('');
  document.head.appendChild(style);

  /* the new-style card's own files, loaded once */
  var loading = null;
  function needCard() {
    if (window.PFADigitalCard) return Promise.resolve(window.PFADigitalCard);
    if (loading) return loading;
    /* this build's copy, never one the browser kept from before (17 Nov
       2026: the photograph frame and the QR code missing on screen) */
    var me = document.querySelector('script[src*="admin-cardcheck.js"]');
    var v = me && /\?v=([^&]+)/.exec(me.getAttribute('src') || '');
    var tag = v ? '?v=' + v[1] : '?v=' + Date.now();
    loading = new Promise(function (ok, no) {
      if (!document.querySelector('link[href^="assets/digital-card.css"]')) {
        var css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'assets/digital-card.css' + tag; document.head.appendChild(css);
      }
      var js = document.createElement('script');
      js.src = 'assets/digital-card.js' + tag;
      js.onload = function () { if (window.PFADigitalCard) ok(window.PFADigitalCard); else no(new Error('card')); };
      js.onerror = function () { loading = null; no(new Error('card')); };
      document.head.appendChild(js);
    });
    return loading;
  }

  var K = { member: { title: 'Membership cards', api: 'member' }, caregiver: { title: 'Colony caregiver cards', api: 'caregiver' } };
  var S = { kind: 'member', items: [], at: 0, view: 'one', changed: null, cache: {}, busy: false };
  var root = null;

  /* ---- a sample card to share, for a super administrator only --------------
     (owner, 1 Dec 2026: "super admin should have a link to share - sample
     card- with whoever. only super admin"). The server gives the links to a
     super administrator and refuses everyone else, so for them the button
     never shows. */
  var SAMPLE = { links: null, cards: null, open: false, said: '', tone: '', form: null, busy: false };
  var SFIELDS = { member: [['name', 'Name'], ['number', 'Card number'], ['tier', 'Membership'], ['district', 'District'], ['state', 'State']], caregiver: [['name', 'Name'], ['number', 'Card number'], ['district', 'District'], ['state', 'State'], ['validUntil', 'Valid until']] };
  function sampleKind() { return S.kind === 'caregiver' ? 'caregiver' : 'member'; }
  function sampleTake(r) { SAMPLE.links = r.links || null; SAMPLE.cards = r.cards || null; SAMPLE.form = null; }
  function sampleLoad() {
    A.api('/api/admin/digital-cards?sample=1').then(function (r) {
      sampleTake(r);
      var b = root && root.querySelector('[data-ccx="sample"]');
      if (b && SAMPLE.links) b.hidden = false;
    }).catch(function () { /* not a super administrator: nothing is shown */ });
  }
  /* what is being written for this kind of sample, saved or not */
  function sampleForm() {
    var kind = sampleKind();
    if (!SAMPLE.form || SAMPLE.form.kind !== kind) {
      var c = (SAMPLE.cards && SAMPLE.cards[kind]) || {};
      SAMPLE.form = { kind: kind, name: c.name || '', number: c.number || '', tier: c.tier || '', district: c.district || '', state: c.state || '', validUntil: c.validUntil || '', photo: c.photoUrl || '', newPhoto: '', removePhoto: false };
    }
    return SAMPLE.form;
  }
  function sampleCard() {
    var f = sampleForm(); var kind = f.kind;
    var until = f.validUntil;
    if (kind === 'caregiver' && !until) { var t = new Date(Date.now() + 330 * 60000); until = (t.getUTCFullYear() + 3) + t.toISOString().slice(4, 10); }
    return { kind: kind, name: f.name || ' ', number: f.number, district: f.district, state: f.state, tier: kind === 'member' ? f.tier : '', validUntil: kind === 'member' ? '' : until, lifetime: kind === 'member', issuedOn: new Date().toISOString().slice(0, 10), standing: 'sample', valid: false, url: SAMPLE.links[kind] };
  }
  function sampleDraw() {
    var box = root.querySelector('[data-ccx-samplecard]');
    var f = sampleForm();
    if (box) draw(box, sampleCard(), f.removePhoto ? '' : (f.newPhoto || f.photo)).catch(function () { /* the card's script did not load: the form still saves */ });
  }
  function sampleSay(text, tone) { SAMPLE.said = text; SAMPLE.tone = tone || ''; var p = root.querySelector('[data-ccx-samplesay]'); if (p) { p.textContent = text; p.setAttribute('data-tone', SAMPLE.tone); } }
  function samplePaint() {
    var box = root.querySelector('[data-ccx-sample]');
    if (!SAMPLE.open || !SAMPLE.links) { box.hidden = true; box.innerHTML = ''; return; }
    var kind = sampleKind();
    var f = sampleForm();
    var url = SAMPLE.links[kind];
    var has = !f.removePhoto && (f.newPhoto || f.photo);
    box.hidden = false;
    box.innerHTML = '<p><b>Sample ' + (kind === 'caregiver' ? 'colony caregiver card' : 'membership card') + ', to share with anyone.</b> The real design on its own page, marked Sample and never Verified. Only a super administrator sees this.</p>'
      + '<p class="ccx__samplelink"><a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(url.replace(/^https?:\/\//, '')) + '</a></p>'
      + '<p class="ccx__pic"><button type="button" class="ghost" data-ccx="sample-copy">Copy link</button><button type="button" class="ghost" data-ccx="sample-new">Make a new link</button></p>'
      + '<div class="ccx__samplegrid"><div class="ccx__samplecol"><div class="ccx__samplecard" data-ccx-samplecard></div>'
      /* owner, 19 Dec 2026: "need option to download sample card in 8k png
         and pdf as well. + option to change size and pos of signature" */
      + '<p class="ccx__pic ccx__dl"><button type="button" class="ghost" data-ccx="sample-8k-front">Front, 8K PNG</button><button type="button" class="ghost" data-ccx="sample-8k-back">Back, 8K PNG</button><button type="button" class="ghost" data-ccx="sample-pdf">PDF, both sides</button></p>'
      + '</div>'
      + '<div class="ccx__samplecol"><div class="ccx__sampleform">'
      + SFIELDS[kind].map(function (x) { return '<label><span>' + x[1] + (x[0] === 'validUntil' ? ' (empty: three years from today)' : '') + '</span><input ' + (x[0] === 'validUntil' ? 'type="date"' : 'type="text" maxlength="' + (x[0] === 'name' ? 80 : 60) + '"') + ' data-ccx-samplefield="' + x[0] + '" value="' + esc(f[x[0]]) + '"></label>'; }).join('')
      + '<p class="ccx__pic"><button type="button" class="ghost" data-ccx="sample-photo">' + (has ? 'Change the photograph' : 'Add a photograph') + '</button>'
      + (has ? '<button type="button" class="ghost" data-ccx="sample-nophoto">Remove the photograph</button>' : '')
      + '<input type="file" accept="image/png,image/jpeg,image/webp" data-ccx-samplefile hidden></p>'
      + '<p class="ccx__pic"><button type="button" class="press" data-ccx="sample-save"' + (SAMPLE.busy ? ' disabled' : '') + '>Save the sample</button><button type="button" class="ghost" data-ccx="sample-reset">Put back to Your Name</button></p>'
      + '</div>'
      /* the signature on the card's back: the same setting as every card of
         this kind, beside the sample so the change is seen as it is made */
      + (window.PFADigitalCards && window.PFADigitalCards.sigFold ? '<div class="ccx__sig">' + window.PFADigitalCards.sigFold(kind === 'member' ? 'member' : 'caregiver', 'ccxs') + '</div>' : '')
      + '</div></div>'
      + '<p class="ccx__say" data-ccx-samplesay role="status" aria-live="polite" data-tone="' + esc(SAMPLE.tone) + '">' + esc(SAMPLE.said) + '</p>';
    var fold = box.querySelector('.ccx__sig details');
    /* opening the signature setting turns the sample over to its back,
       where the signature is */
    if (fold) fold.addEventListener('toggle', function () {
      var card = box.querySelector('[data-ccx-samplecard]');
      if (fold.open && card) card.setAttribute('data-side', 'back');
    });
    sampleDraw();
  }
  function samplePhoto(file) {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 12e6) { sampleSay('Choose a JPG, PNG or WebP picture.', 'bad'); return; }
    jpegOf(file).then(function (url) { var f = sampleForm(); f.newPhoto = url; f.removePhoto = false; SAMPLE.said = 'The photograph shows on the sample when you save.'; SAMPLE.tone = ''; samplePaint(); },
      function (e) { sampleSay((e && e.message) || 'That file could not be opened as a picture.', 'bad'); });
  }
  function sampleDo(what, button) {
    if (what === 'sample-8k-front' || what === 'sample-8k-back' || what === 'sample-pdf') { sampleDownload(what, button); return; }
    if (what === 'sample') { SAMPLE.open = !SAMPLE.open; SAMPLE.said = ''; SAMPLE.tone = ''; samplePaint(); return; }
    var kind = sampleKind();
    var url = SAMPLE.links[kind];
    var f = sampleForm();
    if (what === 'sample-copy') {
      var done = function () { sampleSay('Link copied.', 'good'); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, function () { window.prompt('Copy this link', url); });
      else window.prompt('Copy this link', url);
      return;
    }
    if (what === 'sample-photo') { root.querySelector('[data-ccx-samplefile]').click(); return; }
    if (what === 'sample-nophoto') { f.newPhoto = ''; f.removePhoto = true; SAMPLE.said = 'The photograph comes off the sample when you save.'; SAMPLE.tone = ''; samplePaint(); return; }
    if (SAMPLE.busy) return;
    var sent = function (body, good) {
      SAMPLE.busy = true; sampleSay('Saving…');
      A.api('/api/admin/digital-cards', { method: 'POST', body: body }).then(function (r) {
        SAMPLE.busy = false; sampleTake(r); SAMPLE.said = good; SAMPLE.tone = 'good'; samplePaint();
      }).catch(function (e) { SAMPLE.busy = false; SAMPLE.said = (e && e.message) || 'It could not be saved just now.'; SAMPLE.tone = 'bad'; samplePaint(); });
    };
    if (what === 'sample-save') {
      if (!f.name.trim()) { sampleSay('Write the name to show on the sample.', 'bad'); return; }
      sent({ action: 'sample-save', kind: kind, name: f.name, number: f.number, tier: f.tier, district: f.district, state: f.state, validUntil: f.validUntil, photo: f.newPhoto || '', removePhoto: f.removePhoto }, 'Saved. The link shows it now.');
      return;
    }
    if (what === 'sample-reset') { sent({ action: 'sample-reset', kind: kind }, 'Put back to Your Name, with no photograph.'); return; }
    if (SAMPLE.said.indexOf('Press Make a new link again') !== 0) { sampleSay('Press Make a new link again to be sure: the link shared so far will stop opening.'); return; }
    sent({ action: 'sample-renew' }, 'New link made. The old one no longer opens.');
  }

  function shell() {
    if (root) return root;
    root = document.createElement('div');
    root.className = 'ccx';
    root.hidden = true;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-labelledby', 'ccxTitle');
    root.innerHTML = '<div class="ccx__bar"><h2 id="ccxTitle">Check the cards</h2>'
      + '<div class="ccx__views" role="group" aria-label="How to look at them"><button type="button" data-ccx-view="one" aria-pressed="true">One by one</button><button type="button" data-ccx-view="all" aria-pressed="false">All at once</button></div>'
      + '<button type="button" class="ghost ccx__shut" data-ccx="sample" hidden>Sample card link</button>'
      + '<button type="button" class="ghost ccx__shut" data-ccx="close">Close</button></div>'
      /* the sample and the cards scroll together under the bar (owner, 19 Dec
         2026: "it is not scrolling"): the sample sat outside the scrolling
         part, so what did not fit the screen could not be reached */
      + '<div class="ccx__scroll" data-ccx-scroll><div class="ccx__sample" data-ccx-sample hidden></div>'
      + '<div class="ccx__body" data-ccx-body></div></div>';
    document.body.appendChild(root);
    sampleLoad();
    root.addEventListener('click', onClick);
    root.addEventListener('submit', function (e) { e.preventDefault(); saveAndNext(); });
    root.addEventListener('input', function (e) { if (e.target && e.target.closest('.ccx__fix')) livePreview(); var sf = e.target && e.target.getAttribute && e.target.getAttribute('data-ccx-samplefield'); if (sf) { sampleForm()[sf] = e.target.value; sampleDraw(); } });
    root.addEventListener('change', function (e) { if (e.target && e.target.hasAttribute('data-ccx-samplefile')) { var sp = e.target.files && e.target.files[0]; e.target.value = ''; samplePhoto(sp); return; } if (e.target && e.target.hasAttribute('data-ccx-file')) { var f = e.target.files && e.target.files[0]; e.target.value = ''; pickedPhoto(f); } });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && root && !root.hidden) close(); });
    return root;
  }

  /* what is on the card now: from the server for a card that exists (it
     carries the name as printed and the photograph), from the register for
     a membership not issued yet */
  function dataOf(item) {
    var key = S.kind + ':' + item.ref;
    if (S.cache[key]) return Promise.resolve(S.cache[key]);
    if (!item.issued) {
      var d = { card: { kind: S.kind, name: item.name, number: item.number, district: item.district, state: item.state, tier: item.tier, validUntil: '', lifetime: false, standing: 'valid', valid: true, url: '' }, photo: '' };
      /* a caregiver's card carries the photograph sent with the application */
      var face = S.kind !== 'caregiver' ? Promise.resolve('') : A.api('/api/admin/attachment?reference=' + encodeURIComponent(item.ref) + '&n=1').then(function (a) {
        var b64 = a && (a.data || a.bytes);
        return b64 ? 'data:' + (a.contentType || 'image/jpeg') + ';base64,' + b64 : '';
      }).catch(function () { return ''; });
      /* the QR code of the address the card will have (17 Nov 2026: "why no QR!") */
      var where = A.api('/api/admin/digital-cards?kind=' + K[S.kind].api + '&address=1&ref=' + encodeURIComponent(S.kind === 'caregiver' ? item.number : item.ref)).then(function (r) { return r.url || ''; }).catch(function () { return ''; });
      return Promise.all([face, where]).then(function (x) { d.photo = x[0]; d.card.url = x[1]; S.cache[key] = d; return d; });
    }
    return A.api('/api/admin/digital-cards?kind=' + K[S.kind].api + '&ref=' + encodeURIComponent(item.ref) + '&preview=1').then(function (r) {
      var c = Object.assign({}, r.card || {}, { kind: S.kind, standing: 'valid', valid: true });
      var out = { card: c, photo: r.photo || '', online: r.online || null };
      S.cache[key] = out;
      return out;
    });
  }
  function draw(box, card, photo) {
    return needCard().then(function (D) {
      /* the signature where it is being set now, saved or not */
      var G = window.PFADigitalCards;
      if (G && G.sig) card = Object.assign({}, card, { sig: G.sig(card.kind === 'member' ? 'member' : 'caregiver') });
      D.render(box, card, { root: '', photo: photo || '', controls: false });
    });
  }

  /* ---- the card as a picture ------------------------------------------------
     Owner, 1 Dec 2026: "the card front and back should be downloadable. same
     applies for catc cards as well. no white borders etc".

     What is saved is the card on this screen, as its holder sees it: the
     same markup and the same stylesheet, with its fonts, its logo, the
     signature and the photograph carried inside the picture, drawn flat (one
     side, not turning, no shadow under it) at 600 dots to the inch across a
     card 85.6 mm wide: 2022 pixels. A PNG, see-through outside the card's
     rounded corners, so there is no white edge round it wherever it is
     placed. Made in this browser; nothing is sent anywhere. */
  var PX = { w: 856, dpi: 600, mm: 85.6 };
  var sheet = null;
  function asDataUrl(url) {
    return fetch(url, { credentials: 'same-origin' }).then(function (r) {
      if (!r.ok) throw new Error('A part of the card could not be read.');
      return r.blob();
    }).then(function (blob) {
      return new Promise(function (ok, no) {
        var fr = new FileReader();
        fr.onload = function () { ok(String(fr.result)); };
        fr.onerror = function () { no(new Error('A part of the card could not be read.')); };
        fr.readAsDataURL(blob);
      });
    });
  }
  /* the card's stylesheet, its fonts inside it */
  function cardSheet() {
    if (sheet) return sheet;
    var href = new URL('assets/digital-card.css', document.baseURI).href;
    sheet = fetch(href).then(function (r) { if (!r.ok) throw new Error('The design of the card could not be read.'); return r.text(); }).then(function (css) {
      var urls = [];
      css.replace(/url\((["']?)([^"')]+)\1\)/g, function (m, q, u) { if (!/^data:/.test(u) && urls.indexOf(u) === -1) urls.push(u); return m; });
      return Promise.all(urls.map(function (u) { return asDataUrl(new URL(u, href).href).catch(function () { return ''; }); })).then(function (datas) {
        urls.forEach(function (u, i) { if (datas[i]) css = css.split(u).join(datas[i]); });
        return css;
      });
    });
    sheet.catch(function () { sheet = null; });
    return sheet;
  }
  /* the card at the width it is drawn on screen, so the picture is the
     preview made larger, not the card laid out again: the design keeps a
     smallest size for its small type and the signature (max(11px, ...)),
     so laid out at another width the words and the signature moved apart.
     Owner, 19 Dec 2026, with the PDF: "on preview it looks fine. but in
     pdf.. it has shifted a lil to the right..fix" */
  function flat(w) { return FLAT.replace('{W}', String(w)); }
  var FLAT = '.dc{max-width:none!important;width:{W}px!important;margin:0!important}'
    + '.dc__stage{perspective:none!important;cursor:default}'
    + '.dc__turn,.dc__back{transform:none!important;transition:none!important}'
    + '.dc__face{backface-visibility:visible!important;-webkit-backface-visibility:visible!important;box-shadow:none!important}'
    + '.dc__face::after{display:none!important}'
    + '.dc__face{transition:none!important}'
    + '.dc[data-side="front"] .dc__back,.dc[data-side="back"] .dc__front{display:none!important}'
    + '.dc__acts,.dc__hint,.dc__noprint{display:none!important}';
  /* one side of a drawn card, as a canvas `across` pixels wide */
  function canvasOf(box, side, across) {
    var copy = box.cloneNode(true);
    copy.setAttribute('data-side', side);
    copy.removeAttribute('data-ccx-card');
    var imgs = Array.prototype.slice.call(copy.querySelectorAll('img'));
    var inside = Promise.all(imgs.map(function (img) {
      var src = img.getAttribute('src') || '';
      if (!src || /^data:/.test(src)) return null;
      return asDataUrl(new URL(src, document.baseURI).href).then(function (d) { img.setAttribute('src', d); });
    }));
    return Promise.all([cardSheet(), inside]).then(function (x) {
      var stage = box.querySelector('.dc__stage');
      var r = stage ? stage.getBoundingClientRect() : { width: 0, height: 0 };
      var W = r.width >= 200 ? Math.round(r.width) : PX.w;
      var h = Math.round(W * ((r.width > 0 && r.height > 0) ? r.height / r.width : 54 / 85.6));
      var holder = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
      holder.setAttribute('style', 'width:' + W + 'px;height:' + h + 'px;margin:0;padding:0');
      var st = document.createElementNS('http://www.w3.org/1999/xhtml', 'style');
      st.appendChild(document.createTextNode(x[0] + flat(W)));
      holder.appendChild(st);
      holder.appendChild(copy);
      var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + h + '" viewBox="0 0 ' + W + ' ' + h + '"><foreignObject x="0" y="0" width="' + W + '" height="' + h + '">'
        + new window.XMLSerializer().serializeToString(holder) + '</foreignObject></svg>';
      var k = (across || (PX.mm / 25.4) * PX.dpi) / W;
      var paint = function () {
        return new Promise(function (ok, no) {
          var im = new Image();
          im.onload = function () {
            var c = document.createElement('canvas');
            c.width = Math.round(W * k); c.height = Math.round(h * k);
            var ctx = c.getContext('2d');
            ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(im, 0, 0, c.width, c.height);
            ok(c);
          };
          im.onerror = function () { no(new Error('The card could not be made into a picture in this browser.')); };
          im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
        });
      };
      /* drawn twice: the first pass lets the browser take in the fonts and pictures */
      return paint().then(function () { return new Promise(function (ok) { setTimeout(ok, 250); }); }).then(paint);
    });
  }
  function pngOf(c) {
    return new Promise(function (ok, no) {
      try { c.toBlob(function (blob) { if (blob) ok(blob); else no(new Error('The picture could not be saved.')); }, 'image/png'); } catch (e) { no(new Error('The picture could not be saved in this browser.')); }
    });
  }

  /* ---- the card as a PDF ----------------------------------------------------
     Owner, 19 Dec 2026: "need option to download sample card in 8k png and
     pdf as well". Two pages the size of the card itself (85.6 mm across),
     the front then the back, each drawn at 1200 dots to the inch, see-through
     outside the rounded corners as the PNG is (no white edge). Written here,
     by hand, as PDF 1.4: nothing is sent anywhere and no library is loaded. */
  var PDF_DPI = 1200;
  function deflate(bytes) {
    if (typeof window.CompressionStream !== 'function') return Promise.resolve(null);
    var cs = new window.CompressionStream('deflate');
    var out = new Response(new Blob([bytes]).stream().pipeThrough(cs)).arrayBuffer();
    return out.then(function (b) { return new Uint8Array(b); });
  }
  function jpegBytes(c) {
    return new Promise(function (ok, no) {
      var w = document.createElement('canvas'); w.width = c.width; w.height = c.height;
      var x = w.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w.width, w.height); x.drawImage(c, 0, 0);
      w.toBlob(function (b) { if (!b) return no(new Error('The PDF could not be made in this browser.')); b.arrayBuffer().then(function (a) { ok(new Uint8Array(a)); }, no); }, 'image/jpeg', 0.95);
    });
  }
  /* a side as the PDF's picture: colour and its see-through mask, each
     deflated; or, in a browser that cannot deflate, a JPEG on white */
  function pdfImage(c) {
    var w = c.width, h = c.height;
    var px = c.getContext('2d').getImageData(0, 0, w, h).data;
    var rgb = new Uint8Array(w * h * 3), alpha = new Uint8Array(w * h);
    for (var i = 0, j = 0, k = 0; i < px.length; i += 4) { rgb[j++] = px[i]; rgb[j++] = px[i + 1]; rgb[j++] = px[i + 2]; alpha[k++] = px[i + 3]; }
    return Promise.all([deflate(rgb), deflate(alpha)]).then(function (z) {
      if (z[0] && z[1]) return { w: w, h: h, rgb: z[0], alpha: z[1] };
      return jpegBytes(c).then(function (jpg) { return { w: w, h: h, jpeg: jpg }; });
    });
  }
  function pdfOf(sides, wPt, hPt) {
    var enc = new TextEncoder();
    var parts = [], at = 0, offsets = [];
    var put = function (x) { var b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); at += b.length; };
    var obj = function (n, dict, stream) {
      offsets[n] = at;
      put(n + ' 0 obj\n' + dict + '\n');
      if (stream) { put('stream\n'); put(stream); put('\nendstream\n'); }
      put('endobj\n');
    };
    var n = sides.length;
    /* 1 catalog, 2 pages, then per side: page, contents, image, mask */
    var pageNo = function (i) { return 3 + i * 4; };
    put('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n');
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, '<< /Type /Pages /Count ' + n + ' /Kids [' + sides.map(function (_, i) { return pageNo(i) + ' 0 R'; }).join(' ') + '] >>');
    var W = wPt.toFixed(3), H = hPt.toFixed(3);
    sides.forEach(function (im, i) {
      var p = pageNo(i);
      var draw = enc.encode('q ' + W + ' 0 0 ' + H + ' 0 0 cm /Im' + i + ' Do Q');
      obj(p, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + W + ' ' + H + '] /Resources << /XObject << /Im' + i + ' ' + (p + 2) + ' 0 R >> >> /Contents ' + (p + 1) + ' 0 R >>');
      obj(p + 1, '<< /Length ' + draw.length + ' >>', draw);
      if (im.jpeg) {
        obj(p + 2, '<< /Type /XObject /Subtype /Image /Width ' + im.w + ' /Height ' + im.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + im.jpeg.length + ' >>', im.jpeg);
        obj(p + 3, '<< >>');
      } else {
        obj(p + 2, '<< /Type /XObject /Subtype /Image /Width ' + im.w + ' /Height ' + im.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /SMask ' + (p + 3) + ' 0 R /Length ' + im.rgb.length + ' >>', im.rgb);
        obj(p + 3, '<< /Type /XObject /Subtype /Image /Width ' + im.w + ' /Height ' + im.h + ' /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ' + im.alpha.length + ' >>', im.alpha);
      }
    });
    var count = 3 + n * 4;
    var xref = at;
    var lines = ['xref', '0 ' + count, '0000000000 65535 f '];
    for (var k = 1; k < count; k += 1) lines.push(String(offsets[k]).padStart(10, '0') + ' 00000 n ');
    put(lines.join('\n') + '\ntrailer\n<< /Size ' + count + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
    return new Blob(parts, { type: 'application/pdf' });
  }
  /* the card in `box` as a PDF: the front, then the back */
  function cardPdf(box) {
    var across = Math.round((PX.mm / 25.4) * PDF_DPI);
    var sides = [];
    return canvasOf(box, 'front', across).then(pdfImage).then(function (f) { sides.push(f); return canvasOf(box, 'back', across); }).then(pdfImage).then(function (b) {
      sides.push(b);
      var wPt = PX.mm / 25.4 * 72;
      return pdfOf(sides, wPt, wPt * sides[0].h / sides[0].w);
    });
  }
  function save(blob, name) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  }
  /* 8K: 7680 pixels across, the width of an 8K screen */
  var EIGHT_K = 7680;
  function sampleDownload(what, button) {
    var box = root.querySelector('[data-ccx-samplecard]');
    if (!box || !box.querySelector('.dc__stage')) { sampleSay('The card is still being drawn. Try again in a moment.', 'bad'); return; }
    var kind = sampleKind();
    var stem = 'PFA-' + (kind === 'member' ? 'membership' : 'caregiver') + '-card-sample';
    var words = button.textContent;
    button.disabled = true; button.textContent = what === 'sample-pdf' ? 'Making the PDF\u2026' : 'Making the picture\u2026';
    var made = what === 'sample-pdf'
      ? cardPdf(box).then(function (blob) { save(blob, stem + '.pdf'); return 'Saved: the card as a PDF, front and back, the size of the card, at 1200 dots to the inch.'; })
      : canvasOf(box, what === 'sample-8k-back' ? 'back' : 'front', EIGHT_K).then(pngOf).then(function (blob) {
        var side = what === 'sample-8k-back' ? 'back' : 'front';
        save(blob, stem + '-' + side + '-8K.png');
        return 'Saved: the ' + side + ' of the card, as an 8K picture (PNG, 7680 pixels across).';
      });
    made.then(function (said) { sampleSay(said, 'good'); }, function (e) { sampleSay((e && e.message) || 'It could not be made just now.', 'bad'); })
      .then(function () { button.disabled = false; button.textContent = words; });
  }
  /* one side of a drawn card, as a PNG blob, 600 dots to the inch */
  function picture(box, side) { return canvasOf(box, side).then(pngOf); }
  function download(side, button) {
    var box = root.querySelector('[data-ccx-card]');
    var item = S.items[S.at];
    if (!box || !item || !box.querySelector('.dc__stage')) { say('The card is still being drawn. Try again in a moment.', 'bad'); return; }
    var words = button.textContent;
    button.disabled = true; button.textContent = 'Making the picture…';
    picture(box, side).then(function (blob) {
      var stem = String(item.number || item.ref || 'card').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'card';
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'PFA-' + (S.kind === 'member' ? 'membership' : 'caregiver') + '-card-' + stem + '-' + side + '.png';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
      say('Saved: the ' + side + ' of the card, as a picture (PNG, 2022 pixels across).', 'good');
    }).catch(function (e) { say((e && e.message) || 'The picture could not be made just now.', 'bad'); })
      .then(function () { button.disabled = false; button.textContent = words; });
  }

  /* ---- one by one ---- */
  function one() {
    var body = root.querySelector('[data-ccx-body]');
    var item = S.items[S.at];
    if (!item) { body.innerHTML = '<p class="ccx__count">There are no cards to check here yet.</p>'; return; }
    var notYet = !item.issued;
    body.innerHTML = '<p class="ccx__count">Card <b>' + (S.at + 1) + '</b> of ' + S.items.length + '</p>'
      + '<div class="ccx__one"><div class="ccx__card"><div class="dc" data-ccx-card><div class="ccx__wait">Drawing the card…</div></div><p class="ccx__tip">This is the card as its holder sees it. Tap it to see the back.</p>'
      /* the card itself, each side as a picture (owner, 1 Dec 2026: "the card
         front and back should be downloadable") */
      + '<p class="ccx__pic ccx__dl"><button type="button" class="ghost" data-ccx="dl-front">Download the front</button><button type="button" class="ghost" data-ccx="dl-back">Download the back</button></p>'
      /* the signature's size and place, for every card of this kind (17 Nov 2026) */
      + (window.PFADigitalCards && window.PFADigitalCards.sigFold ? '<div class="ccx__sig">' + window.PFADigitalCards.sigFold(K[S.kind].api, 'ccx') + '</div>' : '') + '</div>'
      + '<form class="ccx__fix" novalidate>'
      + '<p class="ccx__now" data-ccx-now>' + nowLine(item) + '</p>'
      + '<label>Name on the card<input name="name" autocomplete="off" maxlength="60" value="' + esc(item.name || '') + '"></label>'
      + '<label>District<input name="district" autocomplete="off" maxlength="60" value="' + esc(item.district || '') + '"' + (notYet ? ' readonly' : '') + '></label>'
      + '<label>State<input name="state" autocomplete="off" maxlength="40" value="' + esc(item.state || '') + '"' + (notYet ? ' readonly' : '') + '></label>'
      /* a photograph for either card, from this computer (as the card studio
         had: owner, 17 Nov 2026, "why no option to add photo for both") */
      + '<p class="ccx__pic"><button type="button" class="ghost" data-ccx="photo">' + (item.photo ? 'Change the photograph' : 'Add a photograph') + '</button>'
      + (askable(item) ? '<button type="button" class="ghost" data-ccx="ask">Ask for a photograph</button>' : '')
      + '<input type="file" accept="image/png,image/jpeg,image/webp" data-ccx-file hidden aria-label="A photograph for this card, from this computer"></p>'
      /* a caregiver's checks, as To do shows them: red stops the card */
      + '<ul class="checks" data-ccx-checks>' + checksHtml(item) + '</ul>'
      + '<p class="ccx__say" data-ccx-say role="status" aria-live="polite"></p>'
      + '<div class="ccx__go" data-ccx-go>' + goHtml(item) + '</div><div class="ccx__life" data-ccx-life></div></form></div>';
    var box = body.querySelector('[data-ccx-card]');
    /* the signature's fold stays open from card to card */
    var sf = body.querySelector('.ccx__sig details');
    if (sf) { sf.open = Boolean(S.sigOpen); sf.addEventListener('toggle', function () { S.sigOpen = sf.open; }); }
    dataOf(item).then(function (d) {
      if (S.items[S.at] !== item || S.view !== 'one') return;
      /* the boxes start from what the card carries */
      var f = body.querySelector('.ccx__fix');
      if (d.card && d.card.name && f) {
        item.name = d.card.name; item.district = d.card.district || item.district; item.state = d.card.state || item.state;
        f.name.value = item.name; f.district.value = item.district || ''; f.state.value = item.state || '';
      }
      body._data = d;
      var pb = body.querySelector('[data-ccx="photo"]');
      if (pb && d.photo) pb.textContent = 'Change the photograph';
      if (d.online) { item.online = d.online.standing !== 'withdrawn'; item.revoked = d.online.standing === 'withdrawn'; item.revokedOn = d.online.withdrawnOn || ''; }
      life(item);
      livePreview();
    }).catch(function (e) { box.innerHTML = '<div class="ccx__wait">' + esc((e && e.message) || 'The card could not be drawn just now.') + '</div>'; });
    var first = body.querySelector('input[name="name"]');
    if (first) first.focus({ preventScroll: true });
  }
  /* red stops a caregiver's card; a photograph added here answers the red
     for a missing one */
  function checksOf(item) {
    return (item.checks || []).map(function (c) { return c.key === 'photo' && item.photo ? { level: 'ok', text: 'Photograph added here' } : c; });
  }
  function blockedOf(item) { return !item.issued && S.kind === 'caregiver' && checksOf(item).some(function (c) { return c.level === 'stop'; }); }
  function checksHtml(item) {
    return item.issued ? '' : checksOf(item).map(function (c) { return '<li data-l="' + esc(c.level) + '">' + esc(c.text) + '</li>'; }).join('');
  }
  function goHtml(item) {
    return (blockedOf(item) ? '<button type="button" class="press" data-ccx="case">Open the application</button>'
      : !item.issued ? '<button type="button" class="press" data-ccx="issue">Issue this card</button>' : '<button type="submit" class="press" data-ccx="save">Next card</button>')
      + (S.at > 0 ? '<button type="button" class="ghost" data-ccx="prev">Previous</button>' : '')
      + (!item.issued && S.at < S.items.length - 1 ? '<button type="button" class="ghost" data-ccx="next">Skip to the next</button>' : '');
  }
  /* the photograph chosen: on the card at once; online at once for a card
     that is online; for one not issued, it goes on when it is issued */
  function jpegOf(file) {
    return new Promise(function (ok, no) {
      var url = URL.createObjectURL(file);
      var im = new Image();
      im.onload = function () {
        var k = Math.min(1, 600 / im.width, 800 / im.height);
        var c = document.createElement('canvas');
        c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
        var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        ok(c.toDataURL('image/jpeg', 0.88));
      };
      im.onerror = function () { URL.revokeObjectURL(url); no(new Error('That file could not be opened as a picture.')); };
      im.src = url;
    });
  }
  function pickedPhoto(file) {
    var item = S.items[S.at];
    var body = root.querySelector('[data-ccx-body]');
    var d = body && body._data;
    if (!file || !item || !d) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 12e6) { say('Choose a JPG, PNG or WebP picture.', 'bad'); return; }
    jpegOf(file).then(function (url) {
      item.photo = url; d.photo = url;
      root.querySelector('[data-ccx="photo"]').textContent = 'Change the photograph';
      root.querySelector('[data-ccx-checks]').innerHTML = checksHtml(item);
      root.querySelector('[data-ccx-go]').innerHTML = goHtml(item);
      var line = root.querySelector('[data-ccx-now]');
      if (line) line.textContent = nowLine(item);
      livePreview();
      if (!item.issued) { say('The photograph goes on the card when you issue it.', 'good'); return; }
      if (!item.online) { say('The photograph goes on the card when it is put online again.', 'good'); return; }
      S.busy = true;
      say('Saving the photograph…');
      A.api('/api/admin/digital-cards', { method: 'POST', body: { action: 'issue', kind: K[S.kind].api, ref: item.ref, photo: url, email: false } }).then(function () {
        S.busy = false;
        if (S.changed) S.changed(item);
        say('Photograph saved. The card online shows it now, and the printed card carries it.', 'good');
      }, function (e) { S.busy = false; say((e && e.message) || 'The photograph could not be saved just now.', 'bad'); });
    }, function (e) { say(e.message, 'bad'); });
  }
  /* Ask for a photograph (owner, 17 Nov 2026: "option to ask for photo
     should be there. for each and for all at once"): the holder is emailed
     a private link to send it. A member before the card is issued; a colony
     caregiver at any time (a card already online takes the photograph at
     once). */
  function askable(item) { return S.kind === 'caregiver' || !item.issued; }
  function askRef(item) { return S.kind === 'caregiver' ? item.row : item.ref; }
  function noPhoto(item) {
    if (item.photo) return false;
    var c = S.cache[S.kind + ':' + item.ref];
    if (c) return !c.photo;
    return S.kind === 'member' ? !item.issued : (item.checks || []).some(function (x) { return x.key === 'photo' && x.level === 'stop'; });
  }
  function askFor(list, b) {
    if (!list.length || S.busy) return;
    var one = list.length === 1;
    if (!window.confirm(one ? 'Email ' + (list[0].name || 'this holder') + ' a private link to send their photograph?\n\nThe link works for 14 days, once. A new link replaces any sent before.'
      : 'Email ' + list.length + ' people a private link each to send their photograph?\n\nEach link works for 14 days, once. A new link replaces any sent before.')) return;
    S.busy = true; if (b) b.disabled = true;
    say('Sending ' + (one ? 'the link' : list.length + ' links') + '…');
    A.api('/api/admin/digital-cards', { method: 'POST', body: { action: 'ask-photo', kind: K[S.kind].api, refs: list.map(askRef) } }).then(function (r) {
      S.busy = false; if (b) b.disabled = false;
      var rs = r.results || [];
      var ok = rs.filter(function (x) { return x.ok; });
      var bad = rs.filter(function (x) { return !x.ok; });
      var queued = ok.filter(function (x) { return !x.emailed; }).length;
      say((ok.length ? (one ? 'Link sent to ' + (ok[0].to || 'them') + '.' : ok.length + ' links sent.') + (queued ? ' ' + (ok[0].mailNote || 'Email is not set up on the server; the letters are queued.') : '') : '')
        + (bad.length ? ' Not sent: ' + bad.map(function (x) { var it = list.filter(function (y) { return askRef(y) === x.reference; })[0]; return ((it && it.name) || x.reference) + ' (' + (x.message || 'refused') + ')'; }).join(', ') + '.' : ''), bad.length ? 'bad' : 'good');
    }, function (e) { S.busy = false; if (b) b.disabled = false; say((e && e.message) || 'The links could not be sent just now.', 'bad'); });
  }

  /* after issuing: the photograph added here, put on the card online */
  function photoAfter(item, d) {
    if (!item.photo) return Promise.resolve(d);
    return A.api('/api/admin/digital-cards', { method: 'POST', body: { action: 'issue', kind: K[S.kind].api, ref: item.ref, photo: item.photo, email: !d.digital } }).then(function (r) {
      if (r.digital) d.digital = r.digital;
      if (r.emailed) d.emailed = true;
      return d;
    }, function () { return d; });
  }
  function nowLine(item) {
    if (blockedOf(item)) return 'Not issued yet. Fix what is in red first' + (checksOf(item).some(function (c) { return c.level === 'stop' && /photograph/i.test(c.text); }) ? ', or add a photograph here.' : '.');
    if (!item.issued) return 'Not issued yet. Check the name' + (S.kind === 'caregiver' ? ' and the photograph' : '') + ', then press Issue this card.';
    if (item.revoked) return 'Revoked' + (item.revokedOn ? ' on ' + longDay(item.revokedOn) : '') + '. Its page says it is no longer valid.';
    return item.online ? 'Issued and online. A correction shows on it at once.' : 'Issued, not online.';
  }
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function longDay(iso) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? Number(m[3]) + ' ' + MONTHS[Number(m[2]) - 1] + ' ' + m[1] : ''; }
  /* Revoke, or Issue it again, under the boxes */
  function life(item) {
    var slot = root.querySelector('[data-ccx-life]');
    var line = root.querySelector('[data-ccx-now]');
    if (line) line.textContent = nowLine(item);
    if (!slot) return;
    if (!item.issued) { slot.innerHTML = ''; return; }
    slot.innerHTML = item.online
      ? '<button type="button" class="ghost ccx__revoke" data-ccx="revoke">Revoke this card</button>'
      : '<button type="button" class="ghost" data-ccx="restore">' + (item.revoked ? 'Issue it again' : 'Put it online') + '</button>';
  }
  function revoke() {
    var item = S.items[S.at];
    var body = root.querySelector('[data-ccx-body]');
    var d = body && body._data;
    if (!item || !d || !d.online || !d.online.id || S.busy) return;
    if (!window.confirm('Revoke the card of ' + (item.name || 'this holder') + '?\n\nIts page will say it is no longer valid' + (S.kind === 'caregiver' ? ', and its photograph is no longer shown' : '') + '. You can issue it again later.')) return;
    S.busy = true;
    say('Revoking…');
    A.api('/api/admin/digital-cards', { method: 'POST', body: { action: 'withdraw', kind: K[S.kind].api, id: d.online.id } }).then(function (r) {
      d.online = r.digital || Object.assign({}, d.online, { standing: 'withdrawn' });
      item.online = false; item.revoked = true; item.revokedOn = (r.digital && r.digital.withdrawnOn) || '';
      if (S.changed) S.changed(item);
      S.busy = false;
      life(item);
      livePreview();
      say('Revoked. Its page now says it is no longer valid.', 'good');
    }, function (e) { S.busy = false; say((e && e.message) || 'That could not be revoked just now.', 'bad'); });
  }
  function restore() {
    var item = S.items[S.at];
    var body = root.querySelector('[data-ccx-body]');
    var d = body && body._data;
    if (!item || S.busy) return;
    S.busy = true;
    say('Putting it online…');
    A.api('/api/admin/digital-cards', { method: 'POST', body: { action: 'issue', kind: K[S.kind].api, ref: item.ref, photo: item.photo || undefined, email: false } }).then(function (r) {
      if (d) d.online = r.digital;
      item.online = true; item.revoked = false;
      if (S.changed) S.changed(item);
      S.busy = false;
      life(item);
      livePreview();
      say('It is online again and valid.', 'good');
    }, function (e) { S.busy = false; say((e && e.message) || 'That could not be done just now.', 'bad'); });
  }
  function typed() {
    var f = root.querySelector('.ccx__fix');
    return f ? { name: f.name.value.replace(/\s+/g, ' ').trim(), district: f.district.value.replace(/\s+/g, ' ').trim(), state: f.state.value.replace(/\s+/g, ' ').trim() } : null;
  }
  function dirty() {
    var t = typed(); var item = S.items[S.at];
    return Boolean(t && item && (t.name !== (item.name || '') || t.district !== (item.district || '') || t.state !== (item.state || '')));
  }
  function livePreview() {
    var body = root.querySelector('[data-ccx-body]');
    var d = body && body._data;
    var box = body && body.querySelector('[data-ccx-card]');
    var t = typed();
    if (!d || !box || !t) return;
    var it = S.items[S.at] || {};
    draw(box, Object.assign({}, d.card, { name: t.name || ' ', district: t.district, state: t.state, standing: it.revoked ? 'withdrawn' : 'valid', valid: !it.revoked }), it.revoked ? '' : d.photo);
    var go = root.querySelector('[data-ccx="save"]');
    if (go) go.textContent = dirty() ? 'Save and go to the next card' : (S.at < S.items.length - 1 ? 'Next card' : 'Done');
  }
  function say(text, tone) {
    var s = root.querySelector('[data-ccx-say]');
    if (!s) return;
    s.textContent = text || '';
    if (tone) s.setAttribute('data-tone', tone); else s.removeAttribute('data-tone');
  }
  function move(by) {
    S.at = Math.max(0, Math.min(S.items.length - 1, S.at + by));
    one();
  }
  function saveAndNext() {
    if (S.busy) return;
    var item = S.items[S.at];
    if (!item) return;
    if (!dirty()) { if (S.at < S.items.length - 1) move(1); else close(); return; }
    var t = typed();
    if (!t.name) { say('Type the name to print on the card.', 'bad'); return; }
    S.busy = true;
    say('Saving…');
    A.api('/api/admin/digital-cards', { method: 'POST', body: { action: 'correct', kind: K[S.kind].api, ref: item.ref, name: t.name, district: t.district, state: t.state } }).then(function (r) {
      item.name = t.name; item.district = t.district; item.state = t.state;
      delete S.cache[S.kind + ':' + item.ref];
      if (S.changed) S.changed(item);
      S.busy = false;
      if (r.note) { say('Saved. ' + r.note, 'good'); return; }
      if (S.at < S.items.length - 1) { move(1); say('Saved. Here is the next card.', 'good'); } else { one(); say('Saved. That was the last card.', 'good'); }
    }, function (e) { S.busy = false; say((e && e.message) || 'That could not be saved just now.', 'bad'); });
  }
  function issueNow() {
    if (S.busy) return;
    var item = S.items[S.at];
    var t = typed();
    if (!item || !t) return;
    if (!t.name) { say('Type the name to print on the card.', 'bad'); return; }
    S.busy = true;
    say('Issuing the card…');
    issueCall(item, t.name).then(function (d) { return photoAfter(item, d); }).then(function (d) {
      item.issued = true; item.online = Boolean(d.digital); item.name = t.name;
      if (d.card && d.card.cardId) item.number = d.card.cardId;
      delete S.cache[S.kind + ':' + item.ref];
      if (S.changed) S.changed(item, d);
      S.busy = false;
      var line = 'Issued' + (d.digital ? ' and online' : '') + (d.emailed ? '; the ' + (S.kind === 'member' ? 'member' : 'caregiver') + ' was emailed.' : '.');
      if (S.at < S.items.length - 1) { move(1); say(line + ' Here is the next card.', 'good'); } else { one(); say(line, 'good'); }
    }, function (e) { S.busy = false; say((e && e.message) || 'The card could not be issued just now.', 'bad'); });
  }

  /* Issue a card: a membership by its own route, a caregiver's by deciding
     the application (lib/routes/admin/case.js approve, as To do does); the
     caregiver's card is then known by its card number */
  function issueCall(item, name) {
    if (S.kind === 'member') return A.api('/api/admin/membership', { method: 'POST', body: { action: 'issue', reference: item.ref, printName: name } });
    return A.api('/api/admin/case', { method: 'POST', body: { reference: item.ref, action: 'approve', printName: name } }).then(function (d) {
      d.card = { cardId: d.cardId };
      delete S.cache[S.kind + ':' + item.ref];
      item.ref = d.cardId;
      return d;
    });
  }
  function waitingOf() { return S.items.filter(function (x) { return !x.issued && !blockedOf(x); }); }

  /* ---- all at once ---- */
  function all() {
    var body = root.querySelector('[data-ccx-body]');
    var waiting = waitingOf();
    var asks = S.items.filter(function (x) { return askable(x) && noPhoto(x); });
    body.innerHTML = '<div class="ccx__all-head"><p>Every card, as its holder sees it. Press <b>Change</b> under any card to correct it.</p>'
      + '<span class="ccx__all-acts">' + (asks.length ? '<button type="button" class="ghost" data-ccx="ask-all">Ask ' + asks.length + ' without a photograph for one</button>' : '')
      + (waiting.length ? '<button type="button" class="press" data-ccx="issue-all">Issue the ' + waiting.length + (waiting.length === 1 ? ' card' : ' cards') + ' not issued yet</button>' : '') + '</span></div>'
      + '<p class="ccx__say" data-ccx-say role="status" aria-live="polite"></p>'
      + '<ul class="ccx__grid">' + S.items.map(function (x, i) {
        return '<li><div class="dc" data-ccx-tile="' + i + '"><div class="ccx__wait">Drawing…</div></div>'
          + '<div class="ccx__who"><span><b>' + esc(x.name || '') + '</b><small>' + esc(!x.issued ? (blockedOf(x) ? 'Not issued yet: fix it first' : 'Not issued yet') : x.revoked ? 'Revoked' : x.online ? 'Online' : 'Issued') + '</small></span>'
          + '<button type="button" class="ghost" data-ccx-change="' + i + '">Change</button></div></li>';
      }).join('') + '</ul>';
    /* drawn one after another, so a long list does not ask for every
       photograph at once */
    var i = 0;
    (function next() {
      if (S.view !== 'all') return;
      if (i >= S.items.length) { askCount(body); return; }
      var n = i; i += 1;
      var tile = body.querySelector('[data-ccx-tile="' + n + '"]');
      dataOf(S.items[n]).then(function (d) {
        var gone = S.items[n].revoked || (d.online && d.online.standing === 'withdrawn');
        return tile ? draw(tile, Object.assign({}, d.card, { standing: gone ? 'withdrawn' : 'valid', valid: !gone }), gone ? '' : d.photo) : null;
      }).catch(function () { if (tile) tile.innerHTML = '<div class="ccx__wait">Not drawn</div>'; }).then(next);
    }());
  }
  /* once every card is drawn, who has no photograph is known for certain */
  function askCount(body) {
    var n = S.items.filter(function (x) { return askable(x) && noPhoto(x); }).length;
    var acts = body.querySelector('.ccx__all-acts');
    var b = body.querySelector('[data-ccx="ask-all"]');
    if (!n) { if (b) b.remove(); return; }
    if (!b && acts) { b = document.createElement('button'); b.type = 'button'; b.className = 'ghost'; b.setAttribute('data-ccx', 'ask-all'); acts.insertBefore(b, acts.firstChild); }
    if (b) b.textContent = 'Ask ' + n + ' without a photograph for one';
  }
  function issueAll(b) {
    var list = waitingOf();
    if (!list.length || S.busy) return;
    var noun = S.kind === 'member' ? 'membership card' : 'colony caregiver card';
    if (!window.confirm('Issue ' + list.length + ' ' + noun + (list.length === 1 ? '' : 's') + ' now, with the names as they are shown?\n\nEach is put online at its own address, and everyone with an email address is emailed.')) return;
    S.busy = true; b.disabled = true;
    var done = 0; var failed = [];
    (function next(k) {
      if (k >= list.length) {
        S.busy = false;
        all();
        say(done + (done === 1 ? ' card' : ' cards') + ' issued.' + (failed.length ? ' Not issued: ' + failed.join(', ') + '.' : ''), failed.length ? 'bad' : 'good');
        return;
      }
      var item = list[k];
      say('Issuing ' + (k + 1) + ' of ' + list.length + ': ' + (item.name || item.ref) + '…');
      issueCall(item, item.name).then(function (d) { return photoAfter(item, d); }).then(function (d) {
        item.issued = true; item.online = Boolean(d.digital);
        if (d.card && d.card.cardId) item.number = d.card.cardId;
        delete S.cache[S.kind + ':' + item.ref];
        if (S.changed) S.changed(item, d);
        done += 1;
      }, function (e) { failed.push((item.name || item.ref) + ' (' + ((e && e.message) || 'failed') + ')'); }).then(function () { next(k + 1); });
    }(0));
  }

  function paint() {
    root.querySelector('#ccxTitle').textContent = 'Check the cards: ' + K[S.kind].title.toLowerCase();
    Array.prototype.forEach.call(root.querySelectorAll('[data-ccx-view]'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-ccx-view') === S.view)); });
    if (S.view === 'all') all(); else one();
  }
  function onClick(e) {
    var b = e.target.closest && e.target.closest('[data-ccx],[data-ccx-view],[data-ccx-change]');
    if (!b) return;
    if (b.hasAttribute('data-ccx-view')) { S.view = b.getAttribute('data-ccx-view'); paint(); return; }
    if (b.hasAttribute('data-ccx-change')) { S.at = Number(b.getAttribute('data-ccx-change')) || 0; S.view = 'one'; paint(); return; }
    var what = b.getAttribute('data-ccx');
    if (what === 'close') return close();
    if (what && what.indexOf('sample') === 0) return sampleDo(what, b);
    if (what === 'prev') return move(-1);
    if (what === 'next') return move(1);
    if (what === 'issue') return issueNow();
    if (what === 'issue-all') return issueAll(b);
    if (what === 'photo') { root.querySelector('[data-ccx-file]').click(); return; }
    if (what === 'dl-front' || what === 'dl-back') { download(what === 'dl-front' ? 'front' : 'back', b); return; }
    if (what === 'ask') return askFor([S.items[S.at]], b);
    if (what === 'ask-all') return askFor(S.items.filter(function (x) { return askable(x) && noPhoto(x); }), b);
    if (what === 'case') { var ref = (S.items[S.at] || {}).ref; close(); if (ref && A.showCase) A.showCase(ref); return; }
    if (what === 'revoke') return revoke();
    if (what === 'restore') return restore();
  }

  var opener = null;
  function open(o) {
    shell();
    S.kind = o.kind === 'caregiver' ? 'caregiver' : 'member';
    if (root) samplePaint();
    S.items = (o.items || []).slice();
    S.at = Math.max(0, Math.min(S.items.length - 1, Number(o.start) || 0));
    S.view = o.view === 'all' ? 'all' : 'one';
    S.changed = o.changed || null;
    opener = document.activeElement;
    root.hidden = false;
    document.documentElement.style.overflow = 'hidden';
    paint();
  }
  function close() {
    if (!root) return;
    root.hidden = true;
    document.documentElement.style.overflow = '';
    if (S.closed) S.closed();
    if (opener && opener.focus) { try { opener.focus(); } catch (_) {} }
  }

  /* The new-style card in place of a drawing of the old one (the To decide
     queue and a case's own preview): put beside the canvas, the canvas
     hidden. data: { kind, name, number, district, state, validUntil, photo } */
  function inPlaceOf(canvas, data) {
    if (!canvas || !canvas.parentNode) return Promise.resolve();
    /* drawn again (once the photograph arrives) in the same box: the card
       renders its own class over ccx-new, so the box is known by a mark of
       its own, or a second card stood under the first (23 Nov 2026) */
    var next = canvas.nextElementSibling;
    var box = next && (next.hasAttribute('data-ccx-new') || next.classList.contains('ccx-new')) ? next : null;
    if (!box) {
      box = document.createElement('div');
      box.className = 'dc ccx-new';
      box.setAttribute('data-ccx-new', '');
      canvas.parentNode.insertBefore(box, canvas.nextSibling);
    }
    canvas.hidden = true;
    canvas.style.display = 'none';
    /* in a case's drawer the old front-and-back pair gives way to the one
       card, which turns over by itself: its row whole, no empty Back */
    var grid = canvas.closest && canvas.closest('.preview');
    if (grid) {
      grid.classList.add('ccx-wide');
      var mine = canvas.closest('figure');
      Array.prototype.forEach.call(grid.children, function (el) { if (el.tagName === 'FIGURE' && el !== mine) el.hidden = true; });
      var cap = mine && mine.querySelector('figcaption');
      if (cap) cap.hidden = true;
    }
    var card = Object.assign({ standing: 'valid', valid: true, url: '' }, data, { photo: undefined });
    return draw(box, card, data.photo || '');
  }

  /* Photos and cards (admin.html mqRow): Revoke card and Issue it again on
     a membership's line, kept here so admin.html stays under its ceiling */
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-pane="membership"] [data-mq-life]');
    if (!b) return;
    var what = b.getAttribute('data-mq-life');
    var name = b.getAttribute('data-name') || b.getAttribute('data-ref');
    var line = document.querySelector('[data-pane="membership"] [data-mq-say]');
    var tell = function (text, tone) { if (line) A.say(line, text, tone); };
    if (what === 'revoke') {
      if (!b.getAttribute('data-id')) return;
      if (!window.confirm('Revoke the membership card of ' + name + '?\n\nIts page will say it is no longer valid. You can issue it again later.')) return;
    }
    b.disabled = true;
    var body = what === 'revoke' ? { action: 'withdraw', kind: 'member', id: b.getAttribute('data-id') } : { action: 'issue', kind: 'member', ref: b.getAttribute('data-ref'), email: false };
    A.api('/api/admin/digital-cards', { method: 'POST', body: body }).then(function () {
      var done = what === 'revoke' ? name + '\u2019s card is revoked. Its page now says it is no longer valid.' : name + '\u2019s card is online and valid again.';
      if (A.refresh) A.refresh();
      setTimeout(function () { tell(done, 'good'); }, 600);
    }, function (err) { b.disabled = false; tell((err && err.message) || 'That could not be done just now.', 'bad'); });
  });

  window.PFACardCheck = { open: open, close: close, inPlaceOf: inPlaceOf, picture: picture, onClose: function (f) { S.closed = f; } };
})();
