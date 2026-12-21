/* The panel's Channel Partners section (owner, 19 Dec 2026).

   One place for every partner whose service PFA's website offers: who they
   are, what they offer, whether each is on, where it shows on the website,
   how PFA and the partner talk to each other, the partner's own people,
   and every number that came of it.

   Four views, one at a time:
     Partners     each partner with its master switch and each service with its own
     (a partner)  its details in sections that open when asked for
     Numbers      the dashboard: headline, the 16 stages, a breakdown, day by day
     Referrals    every referral, findable by PFA's reference or the partner's booking number
     Changes      who switched or changed what, when, and why

   Everything is read from and saved through /api/admin/channel-partners
   (lib/routes/admin/channel-partners.js), which decides what this account
   may do: a Partner Manager changes things, an Analytics Viewer reads, a
   Finance Viewer also sees money. The drawings of the numbers are shared
   with the partner's own portal (assets/channel-insight.js). admin.html
   calls PFAChannels.pane(). */
(function () {
  'use strict';
  var A = window.PFAAdmin;
  var V = window.PFAChannelView;
  if (!A || !V) return;
  var $ = A.$; var esc = A.esc;
  var URL_ = '/api/admin/channel-partners';
  V.style();

  var style = document.createElement('style');
  style.textContent = [
    '.cp{display:grid;gap:22px;min-width:0}',
    '.cp [hidden]{display:none!important}',
    '.cp-nav{display:flex;flex-wrap:wrap;gap:8px;border-bottom:1px solid var(--line);padding-bottom:14px}',
    '.cp-nav button,.cp-b{display:inline-flex;align-items:center;justify-content:center;min-height:40px;padding:0 16px;border:1px solid var(--ink);border-radius:0;background:var(--paper);color:var(--ink);font:inherit;font-size:12px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;line-height:1.3;cursor:pointer;text-decoration:none}',
    '.cp-nav button{border-color:var(--line)}',
    '.cp-nav button[aria-pressed="true"],.cp-b--ink{background:var(--ink);border-color:var(--ink);color:var(--paper)}',
    '.cp-b[disabled]{opacity:.45;cursor:default}',
    '.cp-b--bad{border-color:#b42318;color:#b42318}',
    '.cp-acts{display:flex;flex-wrap:wrap;gap:10px;align-items:center}',
    '.cp-say{margin:0;font-size:13px;line-height:1.5;min-height:1.5em;overflow-wrap:anywhere}',
    '.cp-say[data-tone="bad"]{color:#b42318}',
    '.cp-attn{margin:0 0 22px;padding:16px 18px;border:1px solid #b42318}',
    '.cp-attn h3{margin:0 0 4px;font-size:15px;line-height:1.4;color:#b42318}',
    '.cp-attn>p{margin:0 0 12px;font-size:13px;line-height:1.5;color:var(--muted)}',
    '.cp-attn__row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px 18px;align-items:start;padding:12px 0;border-top:1px solid var(--line)}',
    '.cp-attn__row b{display:block;font-size:14px;line-height:1.4;overflow-wrap:anywhere}',
    '.cp-attn__row small{display:block;margin-top:3px;font-size:12px;line-height:1.5;color:var(--muted);overflow-wrap:anywhere}',
    '.cp-attn__row q{display:block;margin-top:6px;font-size:13px;line-height:1.5;quotes:none;overflow-wrap:anywhere}',
    '.cp-attn__row input{box-sizing:border-box;width:100%;min-height:40px;margin-top:8px;padding:0 10px;border:1px solid var(--line);background:var(--paper);font:inherit;font-size:13px}',
    '@media (max-width:640px){.cp-attn__row{grid-template-columns:minmax(0,1fr)}}',
    '.cp-role{margin:0;font-size:13px;line-height:1.5;color:var(--muted)}',
    '.cp-card{display:grid;gap:16px;padding:20px;border:1px solid var(--line);min-width:0}',
    '.cp-head{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:14px 18px;align-items:center}',
    '.cp-logo{display:grid;place-items:center;width:64px;height:64px;border:1px solid var(--line);background:#fff;font-size:22px;font-weight:700;overflow:hidden}',
    '.cp-logo img{display:block;max-width:100%;max-height:100%;object-fit:contain}',
    '.cp-head h3{margin:0;font-size:18px;line-height:1.3;overflow-wrap:anywhere}',
    '.cp-head p{margin:4px 0 0;font-size:13px;line-height:1.5;color:var(--muted);overflow-wrap:anywhere}',
    '.cp-pill{display:inline-block;padding:3px 9px;border:1px solid var(--line);font-size:10px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;line-height:1.5;white-space:nowrap}',
    '.cp-pill[data-s="active"],.cp-pill[data-s="open"],.cp-pill[data-s="ok"]{background:var(--ink);border-color:var(--ink);color:var(--paper)}',
    '.cp-pill[data-s="suspended"],.cp-pill[data-s="failing"]{border-color:#b42318;color:#b42318}',
    '.cp-pill[data-s="degraded"],.cp-pill[data-s="sandbox"]{border-color:#a76c36;color:#8a5522}',
    '.cp-rows{display:grid;gap:0;border-top:1px solid var(--line)}',
    '.cp-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px 18px;align-items:center;padding:14px 0;border-bottom:1px solid var(--line)}',
    '.cp-row b{display:block;font-size:14px;line-height:1.4;overflow-wrap:anywhere}',
    '.cp-row small{display:block;margin-top:3px;font-size:12px;line-height:1.5;color:var(--muted);overflow-wrap:anywhere}',
    '.cp-switch{display:inline-flex;align-items:center;gap:12px;cursor:pointer;font-size:13px;line-height:1.4;white-space:nowrap}',
    '.cp-switch input{position:absolute;opacity:0;width:1px;height:1px}',
    '.cp-switch i{flex:none;position:relative;width:46px;height:26px;border-radius:13px;background:#c9c9c9;transition:background .2s}',
    '.cp-switch i::after{content:"";position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.25);transition:transform .2s}',
    '.cp-switch input:checked+i{background:var(--ink)}',
    '.cp-switch input:checked+i::after{transform:translateX(20px)}',
    '.cp-switch input:focus-visible+i{outline:2px solid var(--ink);outline-offset:2px}',
    '.cp-switch input:disabled+i{opacity:.45}',
    '.cp-sec{border:1px solid var(--line)}',
    '.cp-sec>summary{display:flex;align-items:center;justify-content:space-between;gap:14px;min-height:52px;padding:0 18px;cursor:pointer;font-size:12px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;list-style:none}',
    '.cp-sec>summary::-webkit-details-marker{display:none}',
    '.cp-sec>summary::after{content:"";flex:none;box-sizing:border-box;width:23px;height:23px;border:1px solid var(--line,#ddd);background:linear-gradient(currentColor,currentColor) center/11px 1px no-repeat,linear-gradient(currentColor,currentColor) center/1px 11px no-repeat}',
    '.cp-sec[open]>summary::after{background:linear-gradient(45deg,transparent calc(50% - .6px),currentColor calc(50% - .6px),currentColor calc(50% + .6px),transparent calc(50% + .6px)) center/11px 11px no-repeat,linear-gradient(-45deg,transparent calc(50% - .6px),currentColor calc(50% - .6px),currentColor calc(50% + .6px),transparent calc(50% + .6px)) center/11px 11px no-repeat}',
    '.cp-sec[open]>summary{border-bottom:1px solid var(--line)}',
    '.cp-body{display:grid;gap:18px;padding:18px;min-width:0}',
    '.cp-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr));gap:14px 18px}',
    '.cp-f{display:grid;gap:7px;min-width:0;align-content:start}',
    '.cp-f>span{font-size:11px;letter-spacing:.12em;text-transform:uppercase;line-height:1.5;color:var(--muted)}',
    '.cp-f input:not([type=checkbox]):not([type=file]),.cp-f select,.cp-f textarea{width:100%;box-sizing:border-box;min-height:42px;padding:10px 12px;border:1px solid var(--line);border-radius:0;background:var(--paper);color:var(--ink);font:inherit;font-size:14px;line-height:1.4}',
    '.cp-f textarea{min-height:96px;resize:vertical;line-height:1.55}',
    '.cp-f input:focus,.cp-f select:focus,.cp-f textarea:focus{outline:none;border-color:var(--ink)}',
    '.cp-f small{font-size:12px;line-height:1.5;color:var(--muted)}',
    '.cp-f--wide{grid-column:1/-1}',
    '.cp-check{display:flex;align-items:flex-start;gap:12px;font-size:14px;line-height:1.5;cursor:pointer}',
    '.cp-check input{flex:none;width:18px;height:18px;margin:2px 0 0;accent-color:#111}',
    '.cp-f input[type=color]{width:64px;height:44px;padding:4px;border:1px solid var(--line);background:#fff;cursor:pointer}',
    '.cp-note{margin:0;padding:12px 14px;border:1px solid var(--line);font-size:13px;line-height:1.55;overflow-wrap:anywhere}',
    '.cp-note[data-tone="warn"]{border-color:#a76c36}',
    '.cp-code{display:block;padding:10px 12px;border:1px solid var(--line);background:#f6f5f3;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;line-height:1.5;overflow-wrap:anywhere;word-break:break-all;user-select:all}',
    '.cp-sub{margin:0;font-size:12px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;line-height:1.5}',
    '.cp-filters{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,160px),1fr));gap:12px 14px;align-items:end}',
    '.cp-kv{display:grid;grid-template-columns:minmax(0,170px) minmax(0,1fr);gap:8px 16px;margin:0;font-size:13px;line-height:1.5}',
    '.cp-kv dt{color:var(--muted)}',
    '.cp-kv dd{margin:0;overflow-wrap:anywhere}',
    '@media (max-width:640px){.cp-head{grid-template-columns:auto minmax(0,1fr)}.cp-head>.cp-acts{grid-column:1/-1}.cp-row{grid-template-columns:minmax(0,1fr)}.cp-kv{grid-template-columns:minmax(0,1fr);gap:2px}.cp-kv dd{margin-bottom:8px}.cp-switch{white-space:normal}}',
    '@media (prefers-reduced-motion:reduce){.cp-switch i,.cp-switch i::after{transition:none}}'
  ].join('');
  document.head.appendChild(style);

  var S = { view: 'partners', data: null, one: null, oneId: '', open: {}, numbers: null, refs: null, ref: null, log: null, busy: false, said: '', tone: '', shown: '',
    f: { partner: '', service: '', from: '', to: '', by: 'service', sandbox: false, q: '' } };

  function node() { return $('[data-pane="channels"]'); }
  function get(query) { return A.api(URL_ + (query ? '?' + query : '')); }
  function post(body) { return A.api(URL_, { method: 'POST', body: body }); }
  function can() { return Boolean(S.data && S.data.role && S.data.role.manage); }
  function finance() { return Boolean(S.data && S.data.role && S.data.role.finance); }
  function tell(text, tone) { S.said = text || ''; S.tone = tone || ''; var n = node() && node().querySelector('.cp-say'); if (n) { n.textContent = S.said; if (S.tone) n.setAttribute('data-tone', S.tone); else n.removeAttribute('data-tone'); } }
  function fail(error) { S.busy = false; if (A.fail && error && error.denied && !S.data) return A.fail(node(), error); tell((error && error.message) || 'That did not go through. Nothing was changed.', 'bad'); draw(); }
  function field(label, html, hint, wide) { return '<label class="cp-f' + (wide ? ' cp-f--wide' : '') + '"><span>' + esc(label) + '</span>' + html + (hint ? '<small>' + hint + '</small>' : '') + '</label>'; }
  function input(name, value, extra) { return '<input type="text" data-k="' + name + '" value="' + esc(value == null ? '' : value) + '"' + (extra || '') + (can() ? '' : ' disabled') + '>'; }
  function area(name, value, max) { return '<textarea data-k="' + name + '" maxlength="' + (max || 600) + '"' + (can() ? '' : ' disabled') + '>' + esc(value || '') + '</textarea>'; }
  function button(label, act, cls, attrs) { return '<button type="button" class="cp-b' + (cls ? ' ' + cls : '') + '" data-act="' + act + '"' + (attrs || '') + (S.busy ? ' disabled' : '') + '>' + esc(label) + '</button>'; }
  function toggle(label, act, on, attrs, locked) { return '<label class="cp-switch"><input type="checkbox" data-act="' + act + '"' + (attrs || '') + (on ? ' checked' : '') + (locked || !can() || S.busy ? ' disabled' : '') + '><i aria-hidden="true"></i><span>' + esc(label) + '</span></label>'; }
  function sec(key, title, body) { return '<details class="cp-sec" data-sec="' + key + '"' + (S.open[key] ? ' open' : '') + '><summary>' + esc(title) + '</summary><div class="cp-body">' + body + '</div></details>'; }
  function values(scope) {
    var out = {};
    [].forEach.call(scope.querySelectorAll('[data-k]'), function (el) { out[el.getAttribute('data-k')] = el.type === 'checkbox' ? el.checked : el.value; });
    return out;
  }
  function entry(id) { return ((S.data && S.data.partners) || []).filter(function (x) { return x.partner.partnerId === id; })[0] || null; }
  function statusWord(s) { return { draft: 'Draft', active: 'Active', suspended: 'Suspended', archived: 'Archived' }[s] || s; }
  function health(h) { var s = (h && h.state) || 'unknown'; return '<span class="cp-pill" data-s="' + esc(s) + '">' + ({ ok: 'Connection healthy', degraded: 'Connection unsteady', failing: 'Connection failing', unknown: 'Connection not yet tried' }[s] || s) + '</span>'; }

  /* ---- Partners: every partner, its switch, its services */
  function partnerCard(x) {
    var p = x.partner;
    var live = p.status === 'active';
    return '<article class="cp-card"><div class="cp-head"><div class="cp-logo">' + (p.logo ? '<img src="' + esc(p.logo) + '" alt="">' : esc((p.name || '?').charAt(0))) + '</div>'
      + '<div><h3>' + esc(p.name) + '</h3><p>ID ' + esc(p.partnerId) + ' &middot; ' + esc(x.modelLabel) + '</p></div>'
      + '<div class="cp-acts"><span class="cp-pill" data-s="' + esc(p.status) + '">' + statusWord(p.status) + '</span>' + health(x.integration.health) + '</div></div>'
      + (p.status === 'archived' ? '' : '<div class="cp-row"><div><b>The whole partner</b><small>' + (live ? 'On. Switch off to take every one of its services off the website at once. History and bookings already made are kept.' : 'Off. Nothing of this partner is offered on the website.') + '</small></div>' + toggle(live ? 'On' : 'Off', 'master', live, ' data-id="' + esc(p.partnerId) + '"') + '</div>')
      + '<div class="cp-rows">' + (x.services.length ? x.services.map(function (s) {
        return '<div class="cp-row"><div><b>' + esc(s.service.name) + '</b><small>' + (s.open ? 'On the website now' + (s.service.page ? ': ' + esc(s.service.page) + '.html, with its menu entry and cards' : '') + '.' : 'Not on the website: ' + esc(s.why.join('; ')) + '.') + '</small></div>'
          + '<div class="cp-acts"><span class="cp-pill" data-s="' + (s.open ? 'open' : '') + '">' + (s.open ? 'Open' : 'Closed') + '</span>' + toggle(s.service.active ? 'On' : 'Off', 'service-switch', s.service.active, ' data-id="' + esc(p.partnerId) + '" data-service="' + esc(s.service.serviceId) + '"') + '</div></div>';
      }).join('') : '<p class="cp-role">No services yet. Open the partner to add one.</p>') + '</div>'
      + '<div class="cp-acts">' + button('Open', 'open', 'cp-b--ink', ' data-id="' + esc(p.partnerId) + '"') + button('Numbers', 'numbers-of', '', ' data-id="' + esc(p.partnerId) + '"')
      + (x.services[0] && x.services[0].service.page ? button('Preview the journey', 'preview', '', ' data-id="' + esc(p.partnerId) + '" data-service="' + esc(x.services[0].service.serviceId) + '"') : '') + '</div></article>';
  }
  /* Needs attention (20 Dec 2026): bookings a person must look at. Shown
     only when there is one, above everything else. */
  function attentionView() {
    var rows = (S.data && S.data.attention) || [];
    if (!rows.length) return '';
    var PAY = { none: 'not started', initiated: 'started, not confirmed', paid: 'paid', failed: 'failed', refund_initiated: 'refund started', refunded: 'refunded' };
    var when = function (iso) { try { return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); } catch (e) { return iso; } };
    return '<section class="cp-attn" aria-label="Needs attention"><h3>Needs attention: ' + rows.length + '</h3><p>Bookings where a person is waiting on PFA or the partner. Ask the partner again first; mark as resolved once it is sorted, saying what was done.</p>'
      + rows.map(function (r) {
        var who = [r.name, r.phone, r.email].filter(Boolean).join(' \u00b7 ');
        return '<div class="cp-attn__row" data-form="attn-' + esc(r.bookingId) + '"><div><b>' + esc(r.label || r.kind) + '</b><small>' + esc(r.referralId) + ' \u00b7 ' + esc(r.animal || '') + ' \u00b7 payment ' + esc(PAY[r.payment] || r.payment) + ' \u00b7 since ' + esc(when(r.since)) + '</small>'
          + (who ? '<small>' + esc(who) + '</small>' : '') + (r.note ? '<q>' + esc(r.note) + '</q>' : '')
          + (can() ? '<input type="text" data-k="note" maxlength="300" placeholder="What was done, in a line (kept in the log)" aria-label="What was done for ' + esc(r.referralId) + '">' : '') + '</div>'
          + (can() ? '<div class="cp-acts">' + button('Ask the partner again', 'attn-recheck', '', ' data-id="' + esc(r.partnerId) + '" data-booking="' + esc(r.bookingId) + '"') + button('Mark as resolved', 'attn-resolve', 'cp-b--ink', ' data-id="' + esc(r.partnerId) + '" data-booking="' + esc(r.bookingId) + '"') + '</div>' : '') + '</div>';
      }).join('') + '</section>';
  }

  function partnersView() {
    var d = S.data;
    return attentionView() + '<p class="cp-role">You are signed in as ' + esc(d.role.label) + '. ' + (d.role.manage ? 'A switch takes effect on the website within about ten seconds, with nothing to redeploy.' : 'You can look, not change.') + '</p>'
      + d.partners.map(partnerCard).join('')
      + (can() ? sec('new', 'Add a partner', '<div class="cp-grid" data-form="create">' + field('Partner ID', input('partnerId', '', ' maxlength="31" placeholder="for example petcare"'), 'Small letters, numbers, hyphens. It can never be changed.') + field('Name', input('name', '', ' maxlength="80"')) + '</div><div class="cp-acts">' + button('Add as a draft', 'create', 'cp-b--ink') + '</div><p class="cp-role">A new partner starts as a draft, switched off, so nothing is shown to visitors until you switch it on.</p>') : '');
  }

  /* ---- one partner */
  function serviceForm(id, x) {
    var s = x ? x.service : { serviceId: '', name: '', category: '', summary: '', price: null, priceNote: '', page: '', states: [], from: '', to: '', confirmed: false, handover: '', shares: '' };
    var pl = x ? x.placement : null;
    var key = 'svc-' + (s.serviceId || 'new');
    return sec(key, x ? s.name : 'Add a service', '<div class="cp-grid" data-form="service">'
      + field('Service ID', x ? '<input type="text" data-k="serviceId" value="' + esc(s.serviceId) + '" readonly>' : input('serviceId', '', ' maxlength="31" placeholder="for example online-vet"'), x ? 'Fixed.' : 'Small letters, numbers, hyphens.')
      + field('Name', input('name', s.name, ' maxlength="80"')) + field('Category', input('category', s.category, ' maxlength="40"'))
      + field('Price in rupees', input('priceAmount', s.price ? s.price.amount : '', ' inputmode="decimal"'), 'What the visitor pays the partner. PFA charges nothing.') + field('Line beside the price', input('priceNote', s.priceNote, ' maxlength="120"'))
      + field('Website page', input('page', s.page, ' maxlength="40"'), 'The page that carries the journey, for example online-vet.')
      + field('Available from', '<input type="date" data-k="from" value="' + esc(s.from || '') + '"' + (can() ? '' : ' disabled') + '>') + field('Available until', '<input type="date" data-k="to" value="' + esc(s.to || '') + '"' + (can() ? '' : ' disabled') + '>')
      + field('States', input('states', (s.states || []).join(', ')), 'Leave empty for everywhere in India.')
      + field('Partner\u2019s page to hand over to', input('handover', s.handover, ' maxlength="300" placeholder="https://"'), 'Models B and C: where the visitor continues. PFA\u2019s reference is added to it.')
      + field('What the visitor is told', area('summary', s.summary, 400), '', true)
      + field('What is shared with the partner', area('shares', s.shares, 300), 'Shown to the visitor before they agree.', true)
      + '</div>'
      + (can() ? '<div class="cp-acts">' + button(x ? 'Save the service' : 'Add the service', 'service', 'cp-b--ink', ' data-id="' + esc(id) + '"') + (x && s.page ? button('Preview the journey', 'preview', '', ' data-id="' + esc(id) + '" data-service="' + esc(s.serviceId) + '"') : '') + '</div>' : '')
      + (x ? '<p class="cp-sub">Where it shows on the website</p><div class="cp-rows">' + Object.keys(S.data.placements).map(function (k) {
        return '<div class="cp-row"><div><b>' + esc(S.data.placements[k].label) + '</b><small>' + esc(S.data.placements[k].where) + '</small></div>' + toggle(pl[k] ? 'Shown' : 'Hidden', 'placement', pl[k], ' data-id="' + esc(id) + '" data-service="' + esc(s.serviceId) + '" data-place="' + k + '"') + '</div>';
      }).join('') + '</div><p class="cp-role">Site search follows the service: while it is off, search does not find it. The chat does not suggest partner services.</p>' : ''));
  }
  function oneView() {
    var o = S.one; var x = entry(S.oneId);
    if (!o || !x) return '<p class="cp-role">Loading.</p>';
    var p = o.partner; var id = p.partnerId; var m = can();
    var models = Object.keys(S.data.models).map(function (k) { return '<option value="' + k + '"' + (p.model === k ? ' selected' : '') + '>' + esc(S.data.models[k].label) + '</option>'; }).join('');
    var c = p.contact || {};
    var details = '<div class="cp-grid" data-form="details">' + field('Name', input('name', p.name, ' maxlength="80"')) + field('Website', input('website', p.website, ' placeholder="https://"'))
      + field('Categories', input('categories', (p.categories || []).join(', ')), 'Separated by commas.')
      + field('Integration model', '<select data-k="model"' + (m ? '' : ' disabled') + '>' + models + '</select>', esc(x.modelLimits))
      + field('Contact name', input('contactName', c.name)) + field('Contact email', input('contactEmail', c.email)) + field('Contact phone', input('contactPhone', c.phone))
      + field('Logo', (p.logo ? '<span class="cp-logo"><img src="' + esc(p.logo) + '" alt=""></span>' : '') + (m ? '<input type="file" accept="image/png,image/svg+xml,image/webp,image/jpeg" data-logo>' : ''), 'PNG, SVG, WebP or JPG, under 250 KB.')
      + field('About the partner', area('description', p.description, 600), '', true)
      + field('Support line shown to visitors', area('support', p.support, 300), 'Who answers questions about the consultation, payment and refunds.', true)
      + field('Terms and conditions', area('terms', p.terms, 6000), 'Shown on the service\u2019s page under a + line.', true) + '</div>'
      + (m ? '<div class="cp-acts">' + button('Save details', 'update', 'cp-b--ink', ' data-id="' + esc(id) + '"') + '</div>' : '');

    /* its own white-labelled dashboard (21 Dec 2026, lib/channel/brand.js) */
    var b = p.brand || {}; var look = o.brand;
    var brand = '<p class="cp-role">' + (look ? 'On. ' + esc(p.name) + '\u2019s team signs in at its own address, in its own logo, name and colour:' : 'Off. ' + esc(p.name) + '\u2019s team uses the shared partner portal. Turn this on to give it its own dashboard, at its own address, in its own logo, name and colour.') + '</p>'
      + (look ? '<p class="cp-acts"><code class="cp-code">' + esc(o.portalUrl) + '</code><a class="cp-b" href="' + esc(o.portalUrl) + '" target="_blank" rel="noopener">Open the dashboard</a></p>' : '')
      + '<div class="cp-grid" data-form="brand">'
      + '<label class="cp-check cp-f--wide"><input type="checkbox" data-k="on"' + (b.on ? ' checked' : '') + (m ? '' : ' disabled') + '><span>Give ' + esc(p.name) + ' its own dashboard</span></label>'
      + field('Name of the dashboard', input('title', b.title, ' maxlength="60" placeholder="' + esc(p.name + ' dashboard') + '"'), 'On the sign-in page, in the browser tab and in the invitation emails.')
      + field('Colour', '<input type="color" data-k="colour" value="' + esc(b.colour || '#111111') + '"' + (m ? '' : ' disabled') + '>', 'On buttons and the chosen section. Writing on it is set black or white, whichever reads better.')
      + '<label class="cp-check cp-f--wide"><input type="checkbox" data-k="pfaMark"' + (b.pfaMark !== false ? ' checked' : '') + (m ? '' : ' disabled') + '><span>Say \u201cReferrals from People for Animals\u201d at the foot of the dashboard</span></label>'
      + '</div><p class="cp-role">The logo is the one under Details. The dashboard shows only this partner\u2019s referrals, as the shared portal does.</p>'
      + (m ? '<div class="cp-acts">' + button('Save the dashboard', 'brand', 'cp-b--ink', ' data-id="' + esc(id) + '"') + '</div>' : '');

    var status = '<p class="cp-note">Now: <b>' + statusWord(p.status) + '</b>' + (p.statusAt ? ', since ' + esc(V.when(p.statusAt)) : '') + (p.statusReason ? '. Reason given: ' + esc(p.statusReason) : '') + '</p>'
      + (m ? '<div data-form="status">' + field('Reason (optional, kept in the log)', input('reason', '', ' maxlength="300"')) + '</div><div class="cp-acts">'
        + (p.status !== 'active' && p.status !== 'archived' ? button('Activate', 'status', 'cp-b--ink', ' data-id="' + esc(id) + '" data-status="active"') : '')
        + (p.status !== 'suspended' ? button(p.status === 'archived' ? 'Bring back, suspended' : 'Suspend', 'status', '', ' data-id="' + esc(id) + '" data-status="suspended"') : '')
        + (p.status !== 'archived' ? button('Archive', 'status', 'cp-b--bad', ' data-id="' + esc(id) + '" data-status="archived"') : '') + '</div>'
        + '<p class="cp-role">Suspending or archiving takes the partner off the website at once. Referrals, bookings and numbers are kept, and people who already booked can still open their booking.</p>' : '');

    var ig = x.integration; var ep = ig.endpoints || {};
    var names = { catalogue: 'Service catalogue', locations: 'Locations', availability: 'Availability', createBooking: 'Create a booking', bookingStatus: 'Booking status', paymentStatus: 'Payment status', fulfilmentStatus: 'Fulfilment status', refundStatus: 'Cancellation and refund status' };
    var integration = '<div class="cp-row"><div><b>Partner test mode</b><small>' + (ig.sandbox ? 'On: events the partner sends are kept apart as its tests and are not counted. Visitors are not affected.' : 'Off: events the partner sends are counted.') + '</small></div>' + toggle(ig.sandbox ? 'On' : 'Off', 'sandbox', ig.sandbox, ' data-id="' + esc(id) + '"') + '</div>'
      + '<div class="cp-acts">' + health(ig.health) + (ig.health && ig.health.lastOkAt ? '<span class="cp-role">Last good answer ' + esc(V.when(ig.health.lastOkAt)) + '</span>' : '') + (ig.health && ig.health.lastError ? '<span class="cp-role">Last error: ' + esc(ig.health.lastError) + '</span>' : '') + '</div>'
      + '<p class="cp-sub">Where the partner sends signed events (webhook)</p><code class="cp-code">' + esc(o.webhookUrl) + '</code>'
      + '<p class="cp-role">Signing secret: ' + (o.secrets.webhook.set ? 'set, ends ' + esc(o.secrets.webhook.last4) + ', made ' + esc(V.when(o.secrets.webhook.createdAt)) : 'not made yet') + '. Partner\u2019s API key: ' + (o.secrets.api.set ? 'stored, ends ' + esc(o.secrets.api.last4) : 'not stored') + '.</p>'
      + (S.shown ? '<p class="cp-note" data-tone="warn">New signing secret, shown this once. Give it to the partner by a safe route:<code class="cp-code">' + esc(S.shown) + '</code>The one before it keeps working for 24 hours.</p>' : '')
      + (m ? '<div class="cp-acts">' + button(o.secrets.webhook.set ? 'Make a new signing secret' : 'Make the signing secret', 'secret-webhook', '', ' data-id="' + esc(id) + '"') + '</div>'
        + '<div class="cp-grid" data-form="apikey">' + field('Partner\u2019s API key (Model A)', '<input type="password" data-k="value" autocomplete="off" maxlength="400">', 'Kept sealed on the server. It is never shown again, here or anywhere.') + '</div><div class="cp-acts">' + button('Store the API key', 'secret-api', '', ' data-id="' + esc(id) + '"') + '</div>' : '')
      + '<p class="cp-sub">The partner\u2019s API (Model A)</p><p class="cp-role">Fill in only what the partner has confirmed it offers. Nothing is assumed: a stage with no way to hear of it is shown as not reported.</p>'
      + '<div class="cp-grid" data-form="integration">' + field('Base address', input('baseUrl', ig.baseUrl, ' placeholder="https://api.partner.example"'))
      + Object.keys(names).map(function (k) { return field(names[k], input('ep-' + k, ep[k] || '', ' placeholder="/path"')); }).join('')
      + '<label class="cp-check cp-f--wide"><input type="checkbox" data-k="checkHealth"' + (ig.checkHealth ? ' checked' : '') + (m ? '' : ' disabled') + '><span>Take the service off the website by itself while the connection is failing, and bring it back when it answers.</span></label></div>'
      + (m ? '<div class="cp-acts">' + button('Save integration settings', 'integration', 'cp-b--ink', ' data-id="' + esc(id) + '"') + '</div>' : '')
      + '<p class="cp-sub">Events received</p>' + (o.events.length ? '<div class="ci-wrap"><table class="ci-t"><thead><tr><th>Received</th><th>Event</th><th>Referral</th><th>State</th></tr></thead><tbody>' + o.events.map(function (e) {
        return '<tr><td>' + esc(V.when(e.receivedAt)) + '</td><td>' + esc(e.type) + '<small>' + esc(e.eventId) + '</small></td><td>' + esc(e.referralId || '-') + '</td><td><span class="ci-tag" data-t="' + (e.state === 'processed' ? 'ok' : e.state === 'failed' ? 'bad' : '') + '">' + esc(e.state) + '</span>' + (e.why ? '<small>' + esc(e.why) + '</small>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '<p class="cp-role">None yet.</p>')
      + (m && o.events.some(function (e) { return e.state === 'failed'; }) ? '<div class="cp-acts">' + button('Try the kept events again', 'retry-events', '', ' data-id="' + esc(id) + '"') + '</div>' : '')
      + '<p class="cp-sub">Failures to look at</p>' + (o.errors.length ? '<div class="cp-rows">' + o.errors.map(function (e) {
        return '<div class="cp-row"><div><b>' + esc(e.operation) + ': ' + esc(e.message) + '</b><small>' + esc(V.when(e.at)) + (e.referralId ? ' &middot; ' + esc(e.referralId) : '') + '</small></div>' + (m ? button('Mark as dealt with', 'resolve', '', ' data-id="' + esc(id) + '" data-error="' + esc(e.id) + '"') : '') + '</div>';
      }).join('') + '</div>' : '<p class="cp-role">None.</p>')
      + '<p class="cp-sub">Booking report import (Model C)</p><p class="cp-role">The partner\u2019s report as CSV, with this first line. Only rows whose referral PFA itself issued to this partner are counted.</p><code class="cp-code">' + esc(o.reportTemplate) + '</code>'
      + (m ? '<div data-form="import">' + field('Report file', '<input type="file" accept=".csv,text/csv" data-csv>') + '</div><div class="cp-acts">' + button('Import the report', 'import', '', ' data-id="' + esc(id) + '"') + '</div>' : '')
      + (o.runs.length ? '<div class="ci-wrap"><table class="ci-t"><thead><tr><th>Imported</th><th>By</th><th class="n">Rows</th><th class="n">Matched</th><th class="n">Updated</th><th class="n">Not counted</th></tr></thead><tbody>' + o.runs.map(function (r) {
        return '<tr><td>' + esc(V.when(r.at)) + '<small>' + esc(r.runId) + '</small></td><td>' + esc(r.by || '') + '</td><td class="n">' + V.num(r.rows) + '</td><td class="n">' + V.num(r.matched) + '</td><td class="n">' + V.num(r.updated) + '</td><td class="n">' + V.num((r.rejected || []).length) + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '');

    var roleOpts = function (cur) { return Object.keys(S.data.partnerRoles).map(function (k) { return '<option value="' + k + '"' + (cur === k ? ' selected' : '') + '>' + esc(S.data.partnerRoles[k].label) + '</option>'; }).join(''); };
    var users = '<p class="cp-role">These people sign in at the partner\u2019s own portal and see only this partner\u2019s numbers. They never see a visitor\u2019s name, phone or email.</p><code class="cp-code">' + esc(o.portalUrl) + '</code>'
      + (o.users.length ? '<div class="cp-rows">' + o.users.map(function (u) {
        return '<div class="cp-row"><div><b>' + esc(u.name || u.email) + '</b><small>' + esc(u.email) + ' &middot; ' + esc(S.data.partnerRoles[u.role].label) + ' &middot; ' + (u.active ? (u.setUp ? 'Has signed in' : 'Has not set a password yet') : 'Switched off') + '</small></div>'
          + (m ? '<div class="cp-acts"><select data-act="user-role" data-id="' + esc(id) + '" data-uid="' + esc(u.uid) + '" aria-label="Role of ' + esc(u.email) + '" style="min-height:40px;padding:0 10px;border:1px solid var(--line);background:var(--paper);font:inherit;font-size:13px">' + roleOpts(u.role) + '</select>' + button('Email a new link', 'user-link', '', ' data-id="' + esc(id) + '" data-uid="' + esc(u.uid) + '"') + toggle(u.active ? 'On' : 'Off', 'user-active', u.active, ' data-id="' + esc(id) + '" data-uid="' + esc(u.uid) + '" data-role="' + esc(u.role) + '"') + '</div>' : '') + '</div>';
      }).join('') + '</div>' : '<p class="cp-role">Nobody yet.</p>')
      + (m ? '<div class="cp-grid" data-form="user">' + field('Name', input('name', '', ' maxlength="80"')) + field('Work email', input('email', '', ' maxlength="120"')) + field('Role', '<select data-k="role">' + roleOpts('viewer') + '</select>') + '</div><div class="cp-acts">' + button('Add and email a setup link', 'user-add', 'cp-b--ink', ' data-id="' + esc(id) + '"') + '</div>' : '');

    var locations = (o.locations.length ? '<div class="cp-rows">' + o.locations.map(function (l) { return '<div class="cp-row"><div><b>' + esc(l.name || l.locationId) + '</b><small>' + esc([l.online ? 'Online' : '', l.district, l.state].filter(Boolean).join(', ')) + (l.active ? '' : ' &middot; off') + '</small></div></div>'; }).join('') + '</div>' : '<p class="cp-role">None. A service offered online everywhere needs none.</p>')
      + (m ? '<div class="cp-grid" data-form="location">' + field('Location ID', input('locationId', '', ' maxlength="31"')) + field('Name', input('name', '')) + field('State', input('state', '')) + field('District', input('district', '')) + '<label class="cp-check"><input type="checkbox" data-k="online"><span>Online, not a place</span></label></div><div class="cp-acts">' + button('Save the location', 'location', '', ' data-id="' + esc(id) + '"') + '</div>' : '');

    var a = o.agreement || {};
    var money = a.hidden ? '<p class="cp-role">The commercial arrangement is for a Finance Viewer or a super administrator.</p>'
      : '<p class="cp-note">PFA charges visitors nothing and takes nothing out of what they pay the partner. An arrangement written here is only a record between PFA and the partner. It is off until a super administrator approves it.</p>'
        + '<div class="cp-grid" data-form="agreement">' + field('Arrangement', '<select data-k="type">' + Object.keys(S.data.agreements).map(function (k) { return '<option value="' + k + '"' + (a.type === k ? ' selected' : '') + '>' + esc(S.data.agreements[k]) + '</option>'; }).join('') + '</select>')
        + field('Amount or percentage', '<input type="text" data-k="amount" inputmode="decimal" value="' + esc(a.amount == null ? '' : a.amount) + '">') + field('Notes', '<textarea data-k="notes" maxlength="1000">' + esc(a.notes || '') + '</textarea>', '', true)
        + (S.data.role.key === 'super' ? '<label class="cp-check cp-f--wide"><input type="checkbox" data-k="enabled"' + (a.enabled ? ' checked' : '') + '><span>Approved by PFA and in force' + (a.approvedBy ? ' (approved by ' + esc(a.approvedBy) + ', ' + esc(V.when(a.approvedAt)) + ')' : '') + '</span></label>' : '<p class="cp-role cp-f--wide">' + (a.enabled ? 'Approved by ' + esc(a.approvedBy) + '.' : 'Not approved. Only a super administrator can approve it.') + '</p>') + '</div>'
        + '<div class="cp-acts">' + button('Save the arrangement', 'agreement', 'cp-b--ink', ' data-id="' + esc(id) + '"') + '</div>';

    return '<div class="cp-acts">' + button('All partners', 'back') + '</div>'
      + '<div class="cp-head"><div class="cp-logo">' + (p.logo ? '<img src="' + esc(p.logo) + '" alt="">' : esc((p.name || '?').charAt(0))) + '</div><div><h3>' + esc(p.name) + '</h3><p>ID ' + esc(id) + ' (never changes) &middot; ' + esc(x.modelLabel) + '</p></div><div class="cp-acts"><span class="cp-pill" data-s="' + esc(p.status) + '">' + statusWord(p.status) + '</span></div></div>'
      + sec('status', 'Status: activate, suspend, archive', status)
      + sec('details', 'Details, contact and terms', details)
      + sec('brand', 'Own dashboard (white label)', brand)
      + x.services.map(function (s) { return serviceForm(id, s); }).join('') + (m ? serviceForm(id, null) : '')
      + sec('integration', 'Integration and health', integration)
      + sec('users', 'The partner\u2019s own users', users)
      + sec('locations', 'Locations', locations)
      + sec('money', 'Commercial arrangement', money);
  }

  /* ---- Numbers and Referrals */
  function filters(withBy) {
    var f = S.f; var d = S.data;
    var partners = '<option value="">All partners</option>' + d.partners.map(function (x) { return '<option value="' + esc(x.partner.partnerId) + '"' + (f.partner === x.partner.partnerId ? ' selected' : '') + '>' + esc(x.partner.name) + '</option>'; }).join('');
    var svc = '<option value="">All services</option>';
    d.partners.forEach(function (x) { if (!f.partner || f.partner === x.partner.partnerId) x.services.forEach(function (s) { svc += '<option value="' + esc(s.service.serviceId) + '"' + (f.service === s.service.serviceId ? ' selected' : '') + '>' + esc(s.service.name) + '</option>'; }); });
    var dims = (S.numbers && S.numbers.dimensions) || { service: 'Service' };
    return '<div class="cp-filters" data-form="filters">' + field('Partner', '<select data-f="partner">' + partners + '</select>') + field('Service', '<select data-f="service">' + svc + '</select>')
      + field('From', '<input type="date" data-f="from" value="' + esc(f.from) + '">') + field('To', '<input type="date" data-f="to" value="' + esc(f.to) + '">')
      + (withBy ? field('Break down by', '<select data-f="by">' + Object.keys(dims).map(function (k) { return '<option value="' + k + '"' + (f.by === k ? ' selected' : '') + '>' + esc(dims[k]) + '</option>'; }).join('') + '</select>') : field('Find a reference', '<input type="text" data-f="q" value="' + esc(f.q) + '" placeholder="PFA-R-... or the partner\u2019s booking number">'))
      + '<label class="cp-check"><input type="checkbox" data-f="sandbox"' + (f.sandbox ? ' checked' : '') + '><span>Show trial (sandbox) data instead</span></label></div>'
      + '<div class="cp-acts">' + button('Show', withBy ? 'load-numbers' : 'load-refs', 'cp-b--ink') + button('Download CSV', 'export') + '</div>';
  }
  function query() {
    var f = S.f; var q = [];
    ['partner', 'service', 'from', 'to', 'by', 'q'].forEach(function (k) { if (f[k]) q.push(k + '=' + encodeURIComponent(f[k])); });
    if (f.sandbox) q.push('sandbox=1');
    return q.join('&');
  }
  function numbersView() {
    var s = S.numbers;
    return filters(true) + (s ? V.flag(s) + '<p class="cp-role">' + esc(V.day(s.period.from)) + ' to ' + esc(V.day(s.period.to)) + ', against the ' + s.period.days + ' days before.' + (s.capped ? ' This period is very large; narrow the dates for exact numbers.' : '') + '</p>'
      + V.tiles(s, { partners: true, finance: finance() }) + V.funnel(s) + '<h3 class="ci-h">Breakdown</h3>' + V.breakdown(s, { finance: finance() }) + V.days(s) : '<p class="cp-role">Loading.</p>');
  }
  function refView() {
    var r = S.ref; if (!r) return '';
    var x = r.referral; var b = r.booking;
    var kv = [['PFA reference', x.referralId], ['Partner and service', x.partnerId + ' / ' + x.serviceId], ['Referred', V.when(x.at)], ['From', [x.source, x.placement, x.campaign].filter(Boolean).join(', ') || '-'], ['Device and state', [x.device, x.region].filter(Boolean).join(', ') || '-'], ['Visitor', (r.attribution.returning ? 'Returning' : 'New') + ' (' + (r.attribution.visitorId || 'no id') + ')'],
      ['Stage reached', x.stageLabel], ['Booking', b ? (V.BOOKING[b.status] || b.status) : 'None'], ['Payment', b ? (V.PAYMENT[b.paymentStatus] || b.paymentStatus) : '-'], ['Partner\u2019s booking number', x.externalRef || '-'], ['Confirmed by the partner', x.verified ? 'Yes' : 'No']];
    if (x.value !== undefined) kv.push(['Booking value', V.rupees(x.value)]);
    if (b && b.contact) kv.push(['Visitor (PFA only)', [b.contact.name, b.contact.phone, b.contact.email].filter(Boolean).join(', ')], ['Issue', b.issue || '-']);
    if (b && b.contactClearedAt) kv.push(['Visitor\u2019s details', 'Removed ' + V.when(b.contactClearedAt)]);
    return '<div class="cp-card"><div class="cp-acts">' + button('Close', 'ref-close') + '</div>' + (x.sandbox ? '<p class="ci-flag">A trial (sandbox) referral. Not real customer activity.</p>' : '')
      + '<dl class="cp-kv">' + kv.map(function (p) { return '<dt>' + esc(p[0]) + '</dt><dd>' + esc(p[1]) + '</dd>'; }).join('') + '</dl><p class="cp-sub">What happened, in order</p>' + V.timeline(r.timeline)
      + (can() && b && b.contact ? '<div data-form="erase">' + field('Remove the visitor\u2019s name, phone, email and issue from this booking. Say why (kept in the log)', input('reason', '', ' maxlength="300"')) + '</div><div class="cp-acts">' + button('Remove the personal details', 'erase', 'cp-b--bad', ' data-id="' + esc(x.partnerId) + '" data-booking="' + esc(b.bookingId) + '"') + '</div>' : '') + '</div>';
  }
  function refsView() { return filters(false) + (S.refs ? (S.f.sandbox ? V.flag({ sandbox: true }) : '') + refView() + V.referrals(S.refs, { partnerCol: true, finance: finance() }) : '<p class="cp-role">Loading.</p>'); }
  function logView() {
    if (!S.log) return '<p class="cp-role">Loading.</p>';
    if (!S.log.length) return '<p class="cp-role">Nothing has been changed yet.</p>';
    return '<div class="ci-wrap"><table class="ci-t"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Detail</th></tr></thead><tbody>' + S.log.map(function (e) {
      return '<tr><td>' + esc(V.when(e.at || e.when || e.createdAt)) + '</td><td>' + esc(e.email || e.who || e.actor || '') + '</td><td>' + esc(e.action || '') + '<small>' + esc(e.subject || '') + '</small></td><td>' + esc(e.detail || '') + '</td></tr>';
    }).join('') + '</tbody></table></div>';
  }

  function draw() {
    var n = node(); if (!n) return;
    if (!S.data) { n.innerHTML = '<div class="cp"><p class="cp-say" role="status" data-tone="' + esc(S.tone) + '">' + esc(S.said || 'Loading.') + '</p></div>'; return; }
    var tabs = [['partners', 'Partners'], ['numbers', 'Numbers'], ['refs', 'Referrals'], ['log', 'Changes']];
    var at = S.view === 'one' ? 'partners' : S.view;
    n.innerHTML = '<div class="cp"><div class="cp-nav" role="group" aria-label="Channel Partners views">' + tabs.map(function (t) { return '<button type="button" data-view="' + t[0] + '" aria-pressed="' + (at === t[0]) + '">' + t[1] + '</button>'; }).join('') + '</div>'
      + '<p class="cp-say" role="status"' + (S.tone ? ' data-tone="' + esc(S.tone) + '"' : '') + '>' + esc(S.said) + '</p>'
      + (S.view === 'one' ? oneView() : S.view === 'numbers' ? numbersView() : S.view === 'refs' ? refsView() : S.view === 'log' ? logView() : partnersView()) + '</div>';
  }

  /* ---- doing things */
  function loadOne(id, keep) { S.oneId = id; if (!keep) S.one = null; S.view = 'one'; draw(); return get('view=partner&id=' + encodeURIComponent(id)).then(function (d) { S.one = d; draw(); }, fail); }
  function reload() { return get('').then(function (d) { S.data = d; draw(); }, fail); }
  function act(body, words, after) {
    S.busy = true; tell('Saving.'); draw();
    return post(body).then(function (d) {
      S.busy = false;
      if (d && d.partners) S.data = d; else if (d && d.partner) S.one = d;
      tell(typeof words === 'function' ? words(d) : (words || 'Saved.'));
      var next = d && d.partners && S.view === 'one' ? get('view=partner&id=' + encodeURIComponent(S.oneId)).then(function (o) { S.one = o; }) : (d && d.partner ? get('').then(function (l) { S.data = l; }) : Promise.resolve());
      return next.then(function () { if (after) after(d); draw(); });
    }, fail);
  }
  function loadNumbers() { S.numbers = null; draw(); return get('view=analytics&' + query()).then(function (d) { S.numbers = d; draw(); }, fail); }
  function loadRefs() { S.refs = null; S.ref = null; draw(); return get('view=referrals&' + query()).then(function (d) { S.refs = d; draw(); }, fail); }
  function readFile(inputEl, asText) {
    return new Promise(function (resolve, reject) {
      var f = inputEl && inputEl.files && inputEl.files[0];
      if (!f) return resolve('');
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result || '')); };
      r.onerror = function () { reject(new Error('The file could not be read.')); };
      if (asText) r.readAsText(f); else r.readAsDataURL(f);
    });
  }
  function download() {
    tell('Preparing the file.');
    A.token().then(function (id) { return fetch(URL_ + '?view=export&' + query(), { headers: { Authorization: 'Bearer ' + id } }); })
      .then(function (r) { if (!r.ok) throw new Error('The file could not be made.'); return r.blob(); })
      .then(function (blob) {
        var a = document.createElement('a'); var u = URL.createObjectURL(blob);
        a.href = u; a.download = 'pfa-partner-referrals.csv'; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(u); }, 4000); tell('Downloaded.');
      }).catch(fail);
  }
  function form(name, from) { var scope = (from && from.closest('.cp-body, .cp')) || node(); var f = scope.querySelector('[data-form="' + name + '"]'); return f ? values(f) : {}; }

  var DO = {
    open: function (el) { S.shown = ''; loadOne(el.getAttribute('data-id')); },
    back: function () { S.view = 'partners'; S.shown = ''; tell(''); draw(); reload(); },
    'numbers-of': function (el) { S.f.partner = el.getAttribute('data-id'); S.f.service = ''; S.view = 'numbers'; loadNumbers(); },
    create: function (el) { var v = form('create', el); act({ action: 'create', partner: { partnerId: v.partnerId, name: v.name } }, 'Added as a draft, switched off.', function (d) { if (d && d.created) loadOne(d.created); }); },
    update: function (el) {
      var v = form('details', el); var id = el.getAttribute('data-id');
      var file = node().querySelector('[data-logo]');
      if (file && file.files && file.files[0] && file.files[0].size > 250000) return tell('The logo is over 250 KB. Use a smaller file.', 'bad');
      readFile(file).then(function (logo) {
        var partner = { name: v.name, website: v.website, categories: v.categories, model: v.model, description: v.description, support: v.support, terms: v.terms, contact: { name: v.contactName, email: v.contactEmail, phone: v.contactPhone } };
        if (logo) partner.logo = logo;
        act({ action: 'update', partnerId: id, partner: partner }, 'Details saved.');
      }, fail);
    },
    brand: function (el) {
      var v = form('brand', el);
      act({ action: 'update', partnerId: el.getAttribute('data-id'), partner: { brand: { on: v.on === true, title: v.title, colour: v.colour, pfaMark: v.pfaMark === true } } }, v.on ? 'Saved. The partner\u2019s own dashboard is at the address shown.' : 'Saved. The partner\u2019s team uses the shared partner portal.', function () { S.open.brand = true; });
    },
    status: function (el) {
      var to = el.getAttribute('data-status');
      var words = { active: 'Activated. Its services that are on, confirmed and out of sandbox are now on the website.', suspended: 'Suspended. It is off the website; history and existing bookings are kept.', archived: 'Archived. It is off the website; everything is kept.' };
      act({ action: 'status', partnerId: el.getAttribute('data-id'), status: to, reason: form('status', el).reason || '' }, words[to]);
    },
    service: function (el) { var v = form('service', el); act({ action: 'service', partnerId: el.getAttribute('data-id'), service: v }, 'Service saved.', function () { S.open['svc-' + v.serviceId] = true; S.open['svc-new'] = false; }); },
    preview: function (el) {
      /* opened at once, in a new tab: the whole journey against the mock partner, nothing real or counted */
      var tab = window.open('', '_blank');
      post({ action: 'preview', partnerId: el.getAttribute('data-id'), serviceId: el.getAttribute('data-service') }).then(function (d) {
        if (tab) { tab.opener = null; tab.location.href = d.url; } else tell('Preview: ' + d.url);
      }, function (e) { if (tab) tab.close(); fail(e); });
    },
    integration: function (el) {
      var v = form('integration', el); var endpoints = {};
      Object.keys(v).forEach(function (k) { if (k.indexOf('ep-') === 0) endpoints[k.slice(3)] = v[k]; });
      act({ action: 'integration', partnerId: el.getAttribute('data-id'), integration: { baseUrl: v.baseUrl, endpoints: endpoints, checkHealth: v.checkHealth === true } }, 'Integration settings saved.');
    },
    'secret-webhook': function (el) { act({ action: 'secret', partnerId: el.getAttribute('data-id'), kind: 'webhook' }, 'A new signing secret was made. It is shown once, below.', function (d) { S.shown = (d && d.shownOnce) || ''; }); },
    'secret-api': function (el) { act({ action: 'secret', partnerId: el.getAttribute('data-id'), kind: 'api', value: form('apikey', el).value || '' }, 'The partner\u2019s API key is stored, sealed.'); },
    'retry-events': function (el) { act({ action: 'retry-events', partnerId: el.getAttribute('data-id') }, function (d) { return (d.retried || 0) + ' kept event' + (d.retried === 1 ? '' : 's') + ' went through.'; }); },
    resolve: function (el) { act({ action: 'resolve', partnerId: el.getAttribute('data-id'), errorId: el.getAttribute('data-error') }, 'Marked as dealt with.'); },
    import: function (el) {
      readFile(node().querySelector('[data-csv]'), true).then(function (csv) {
        if (!csv) return tell('Choose the report file first.', 'bad');
        act({ action: 'import', partnerId: el.getAttribute('data-id'), csv: csv }, function (d) { var r = d.run || {}; return 'Imported: ' + r.rows + ' rows, ' + r.matched + ' matched, ' + r.updated + ' updated, ' + ((r.rejected || []).length) + ' not counted' + ((r.rejected || []).length ? ' (' + r.rejected.slice(0, 3).map(function (x) { return 'row ' + x.row + ': ' + x.why; }).join('; ') + ')' : '') + '.'; });
      }, fail);
    },
    'user-add': function (el) { var v = form('user', el); act({ action: 'user-add', partnerId: el.getAttribute('data-id'), user: v }, function (d) { return d.mailed ? 'Added. A setup link is on its way to ' + v.email + '.' : 'Added, but the email could not be sent. Give them this link yourself: ' + (d.link || ''); }); },
    'user-link': function (el) { act({ action: 'user-link', partnerId: el.getAttribute('data-id'), uid: el.getAttribute('data-uid') }, function (d) { return d.mailed ? 'A new link has been emailed.' : 'The email could not be sent. Give them this link yourself: ' + (d.link || ''); }); },
    location: function (el) { act({ action: 'location', partnerId: el.getAttribute('data-id'), location: form('location', el) }, 'Location saved.'); },
    agreement: function (el) { var v = form('agreement', el); act({ action: 'agreement', partnerId: el.getAttribute('data-id'), agreement: v }, 'Arrangement saved.'); },
    'load-numbers': loadNumbers,
    'load-refs': loadRefs,
    export: download,
    'ref-close': function () { S.ref = null; draw(); },
    'attn-recheck': function (el) {
      S.busy = true; tell('Asking the partner.'); draw();
      post({ action: 'attention-recheck', partnerId: el.getAttribute('data-id'), bookingId: el.getAttribute('data-booking') }).then(function (d) {
        S.busy = false; if (S.data) S.data.attention = d.attention || [];
        tell(d.cleared ? 'The partner has answered: payment ' + d.payment + '. Nothing more is needed.' : 'The partner says: booking ' + d.status + ', payment ' + d.payment + '. It still needs a person.'); draw();
      }, fail);
    },
    'attn-resolve': function (el) {
      var id = el.getAttribute('data-booking');
      var v = form('attn-' + id, el);
      if (!String(v.note || '').trim()) return tell('Say what was done, in a line. It is kept in the log.', 'bad');
      S.busy = true; draw();
      post({ action: 'attention-resolve', partnerId: el.getAttribute('data-id'), bookingId: id, note: v.note }).then(function (d) { S.busy = false; if (S.data) S.data.attention = d.attention || []; tell('Marked as resolved.'); draw(); }, fail);
    },
    erase: function (el) {
      var reason = form('erase', el).reason || '';
      if (!reason.trim()) return tell('Say why the details are being removed.', 'bad');
      S.busy = true; draw();
      post({ action: 'erase', partnerId: el.getAttribute('data-id'), bookingId: el.getAttribute('data-booking'), reason: reason }).then(function () { S.busy = false; tell('The personal details were removed.'); openRef(S.ref.referral.referralId); }, fail);
    }
  };
  var SWITCH = {
    master: function (el) { act({ action: 'status', partnerId: el.getAttribute('data-id'), status: el.checked ? 'active' : 'suspended', reason: '' }, el.checked ? 'The partner is on.' : 'The partner is off. Every one of its services is off the website.'); },
    'service-switch': function (el) { act({ action: 'service-switch', partnerId: el.getAttribute('data-id'), serviceId: el.getAttribute('data-service'), active: el.checked }, el.checked ? 'The service is on.' : 'The service is off the website.'); },
    placement: function (el) { var p = {}; p[el.getAttribute('data-place')] = el.checked; act({ action: 'placement', partnerId: el.getAttribute('data-id'), serviceId: el.getAttribute('data-service'), placement: p }, 'Placement saved.'); },
    sandbox: function (el) { act({ action: 'integration', partnerId: el.getAttribute('data-id'), integration: { sandbox: el.checked } }, el.checked ? 'Partner test mode is on: the partner\u2019s events are kept apart as tests.' : 'Partner test mode is off: the partner\u2019s events are counted.'); },
    'user-active': function (el) { act({ action: 'user-set', partnerId: el.getAttribute('data-id'), uid: el.getAttribute('data-uid'), role: el.getAttribute('data-role'), active: el.checked }, el.checked ? 'Switched on.' : 'Switched off. They can no longer sign in.'); },
    'user-role': function (el) { act({ action: 'user-set', partnerId: el.getAttribute('data-id'), uid: el.getAttribute('data-uid'), role: el.value }, 'Role changed.'); }
  };
  function openRef(ref) { return get('view=referral&ref=' + encodeURIComponent(ref)).then(function (d) { S.ref = d; draw(); var c = node().querySelector('.cp-card'); if (c && c.scrollIntoView) c.scrollIntoView({ block: 'nearest' }); }, fail); }

  document.addEventListener('click', function (e) {
    var n = node(); if (!n || !e.target.closest || !n.contains(e.target)) return;
    var v = e.target.closest('[data-view]');
    if (v) { S.view = v.getAttribute('data-view'); tell(''); draw(); if (S.view === 'partners') reload(); if (S.view === 'numbers') loadNumbers(); if (S.view === 'refs') loadRefs(); if (S.view === 'log') { S.log = null; get('view=log').then(function (d) { S.log = d.rows || []; draw(); }, fail); } return; }
    var b = e.target.closest('button[data-act]');
    if (b && DO[b.getAttribute('data-act')]) { e.preventDefault(); return DO[b.getAttribute('data-act')](b); }
    var row = e.target.closest('tr[data-open]');
    if (row) openRef(row.getAttribute('data-open'));
  });
  document.addEventListener('keydown', function (e) {
    var n = node(); if (!n || e.key !== 'Enter' || !e.target.matches || !e.target.matches('tr[data-open]') || !n.contains(e.target)) return;
    openRef(e.target.getAttribute('data-open'));
  });
  document.addEventListener('change', function (e) {
    var n = node(); var t = e.target; if (!n || !t || !n.contains(t)) return;
    if (t.hasAttribute('data-f')) { var k = t.getAttribute('data-f'); S.f[k] = t.type === 'checkbox' ? t.checked : t.value; if (k === 'partner') { S.f.service = ''; draw(); } return; }
    var a = t.getAttribute('data-act');
    if (a && SWITCH[a]) SWITCH[a](t);
  });
  document.addEventListener('toggle', function (e) {
    var t = e.target; if (t && t.getAttribute && t.hasAttribute('data-sec')) S.open[t.getAttribute('data-sec')] = t.open;
  }, true);

  function pane() {
    S.view = S.view === 'one' && S.oneId ? 'one' : (S.view || 'partners');
    draw();
    return reload();
  }
  window.PFAChannels = { pane: pane };
})();
