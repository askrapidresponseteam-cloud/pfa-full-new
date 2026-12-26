/* The last look before a form is sent.
   ------------------------------------------------------------------------
   Asked for on 16 Sep 2026: before anything is submitted, show the person
   everything they are about to send, then ask them, on its own, to check
   the two details PFA reaches them on. A mistyped email means no
   confirmation arrives, and a mistyped mobile or email means nobody at PFA
   can get back to them.

   Every public form calls PFAPreview.confirm(form, options) after its own
   checks have passed and before it sends, uploads or pays. It resolves true
   when the person confirms and false when they go back. Nothing is disabled,
   uploaded or sent while it is open, so going back leaves the form exactly
   as it was.

     Step 1  Everything being sent: every filled field under the label the
             person saw, in the order the form asked for it.
     Step 2  How PFA reaches you: the email and mobile, large, a likely typo
             in a big provider's domain offered as a one-tap fix (never
             applied without the tap), and a box to tick that says both are
             right before the send button will go.

     options  title   heading for step 1
              send    wording of the final button, usually the form's own
              labels  { id or name: label } where the page's label will not do
              extra   [[label, value]] for what is not a field (an amount,
                      the areas picked, a photograph attached)
              contact { email, mobile } inputs, when not found by type
              note    a line said first, such as "you already sent this"

   Values are always written as text, never as markup. The dialog is a native
   <dialog> opened modal where the browser has one (focus held inside, Escape
   goes back, the page behind inert) and a fixed overlay with a focus trap
   where it does not. A second call while one is open resolves false, so a
   double press can never send twice. test/form-preview.test.js holds it. */

(function () {
  'use strict';

  var STYLE_ID = 'pfa-pv-style';
  var open = false;
  var uid = 0;
  /* The contact step cannot be closed, changed or sent for this long
     (owner, 7 Dec 2026: "let this pop up show for all the applicable forms
     for 8 seconds mandatorily"), so the warning is read. */
  var HOLD_MS = 8000;
  function holdMs() {
    var v = typeof window.PFA_PREVIEW_HOLD_MS === 'number' ? window.PFA_PREVIEW_HOLD_MS : HOLD_MS;
    return v > 0 ? v : 0;
  }
  /* what the person chose in the last look that was sent: whether to keep
     their details confidential (pfa-forms.js sends it with the form) */
  var lastConfidential = null;

  /* Big providers people actually use here. A domain one slip away from one
     of these is probably that one; a real provider that sits close to one
     (mail.com beside gmail.com) is listed so it is never "corrected". */
  var COMMON = ['gmail.com', 'yahoo.com', 'yahoo.co.in', 'yahoo.in', 'ymail.com', 'rediffmail.com',
    'outlook.com', 'hotmail.com', 'icloud.com', 'protonmail.com', 'zoho.com'];
  var REAL = ['mail.com', 'email.com', 'gmx.com', 'gmx.net', 'yandex.com', 'fastmail.com', 'live.com', 'live.in',
    'outlook.in', 'hotmail.co.uk', 'yahoo.co.uk', 'me.com', 'mac.com', 'aol.com', 'msn.com', 'proton.me', 'zohomail.in'];
  var TLD = { con: 'com', cmo: 'com', ocm: 'com', vom: 'com', xom: 'com', comm: 'com', cim: 'com', coom: 'com' };

  /* Edits between two strings, a swapped pair of letters counting as one. */
  function distance(a, b) {
    var d = [];
    var i;
    var j;
    for (i = 0; i <= a.length; i += 1) d[i] = [i];
    for (j = 0; j <= b.length; j += 1) d[0][j] = j;
    for (i = 1; i <= a.length; i += 1) {
      for (j = 1; j <= b.length; j += 1) {
        var cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
        if (i > 1 && j > 1 && a.charAt(i - 1) === b.charAt(j - 2) && a.charAt(i - 2) === b.charAt(j - 1)) {
          d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
        }
      }
    }
    return d[a.length][b.length];
  }

  function suggestEmail(value) {
    var match = /^([^@\s]+)@([^@\s]+\.[^@\s]+)$/.exec(String(value || '').trim());
    if (!match) return '';
    var local = match[1];
    var domain = match[2].toLowerCase();
    if (COMMON.indexOf(domain) > -1 || REAL.indexOf(domain) > -1) return '';
    var best = '';
    var bestScore = 99;
    COMMON.forEach(function (known) {
      var score = distance(domain, known);
      if (score < bestScore) { bestScore = score; best = known; }
    });
    if (best && bestScore <= (best.length > 10 ? 2 : 1)) return local + '@' + best;
    var parts = domain.split('.');
    var tld = parts[parts.length - 1];
    if (Object.prototype.hasOwnProperty.call(TLD, tld)) {
      parts[parts.length - 1] = TLD[tld];
      return local + '@' + parts.join('.');
    }
    return '';
  }

  function formatMobile(value) {
    var digits = String(value || '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
    if (/^[6-9]\d{9}$/.test(digits)) return '+91 ' + digits.slice(0, 5) + ' ' + digits.slice(5);
    return String(value || '').trim();
  }

  function escapeId(id) {
    if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(id);
    return String(id).replace(/["\\[\]]/g, '\\$&');
  }

  /* A label's words, without the hints, errors and controls inside it. */
  function words(node) {
    if (!node) return '';
    var copy = node.cloneNode(true);
    [].forEach.call(copy.querySelectorAll('.opt, small, .error, .err, input, select, textarea, button, script, style, [aria-hidden="true"]'), function (n) {
      if (n.parentNode) n.parentNode.removeChild(n);
    });
    /* a space at every element's end, so a card's name and price do not run together */
    [].forEach.call(copy.querySelectorAll('*'), function (n) { n.appendChild(document.createTextNode(' ')); });
    return copy.textContent.replace(/\s+/g, ' ').replace(/\s+([,.;:!?)])/g, '$1').trim();
  }

  function humanise(key) {
    return String(key || 'Detail').replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^\w/, function (c) { return c.toUpperCase(); });
  }

  function given(labels, keys) {
    if (!labels) return '';
    for (var i = 0; i < keys.length; i += 1) {
      if (keys[i] && Object.prototype.hasOwnProperty.call(labels, keys[i])) return String(labels[keys[i]]);
    }
    return '';
  }

  function labelFor(field, labels) {
    var text = given(labels, [field.id, field.name]) || field.getAttribute('data-preview-label') || '';
    if (!text && field.id) text = words(document.querySelector('label[for="' + escapeId(field.id) + '"]'));
    if (!text && field.getAttribute('aria-labelledby')) {
      text = field.getAttribute('aria-labelledby').split(/\s+/).map(function (id) { return words(document.getElementById(id)); }).join(' ').trim();
    }
    if (!text) text = field.getAttribute('aria-label') || '';
    if (!text && field.closest) text = words(field.closest('label'));
    if (!text && field.closest && field.closest('fieldset')) text = words(field.closest('fieldset').querySelector('legend'));
    return text || field.getAttribute('placeholder') || humanise(field.name || field.id);
  }

  function groupLabel(field, labels) {
    var text = given(labels, [field.name]);
    if (text) return text;
    var set = field.closest ? field.closest('fieldset, [role="radiogroup"]') : null;
    if (set) text = words(set.querySelector('legend')) || set.getAttribute('aria-label') || '';
    return text || humanise(field.name);
  }

  function choiceLabel(field) {
    var own = field.getAttribute('data-preview-label');
    if (own) return own;
    var text = field.id ? words(document.querySelector('label[for="' + escapeId(field.id) + '"]')) : '';
    if (!text && field.closest) text = words(field.closest('label'));
    return text || String(field.value || '');
  }

  /* What the form holds, as the person filled it in. Files are left to the
     page, which knows what became of them (shrunk, uploaded, counted). */
  function rowsOf(form, options) {
    var opts = options || {};
    var rows = [];
    var seen = {};
    [].forEach.call((form && form.elements) || [], function (field) {
      var tag = String(field.tagName || '').toLowerCase();
      var type = String(field.type || '').toLowerCase();
      if (!/^(input|select|textarea)$/.test(tag)) return;
      if (/^(hidden|submit|button|reset|image|password|file)$/.test(type)) return;
      /* Switched off is switched off, by the field or by its section: a
         field inside a disabled fieldset reports disabled === false, yet the
         browser will not send it, so it must not be shown as if it would.
         donate.html's gift section listed "The occasion" on a plain donation
         this way (owner, 21 Oct 2026). */
      if (field.disabled || (field.matches && field.matches(':disabled')) || (field.closest && field.closest('[data-preview="skip"]'))) return;
      if (type === 'radio') {
        if (!field.name || seen[field.name]) return;
        seen[field.name] = true;
        var chosen = [].filter.call(form.elements, function (el) { return el.type === 'radio' && el.name === field.name && el.checked; })[0];
        if (chosen) rows.push({ label: groupLabel(field, opts.labels), value: choiceLabel(chosen) });
        return;
      }
      if (type === 'checkbox') {
        if (field.checked) rows.push({ label: given(opts.labels, [field.id, field.name]) || 'Agreed', value: choiceLabel(field) || 'Yes' });
        return;
      }
      var value = tag === 'select'
        ? (field.value && field.options[field.selectedIndex] ? field.options[field.selectedIndex].textContent : '')
        : field.value;
      value = String(value == null ? '' : value).trim();
      if (!value) return;
      /* a date reads as a date: 12 May 1990, not 1990-05-12 */
      var ymd = type === 'date' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
      if (ymd) value = (+ymd[3]) + ' ' + ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][+ymd[2] - 1] + ' ' + ymd[1];
      if (tag !== 'textarea') value = value.replace(/\s+/g, ' ');
      rows.push({ label: labelFor(field, opts.labels), value: value, long: tag === 'textarea' });
    });
    (opts.extra || []).forEach(function (row) {
      if (row && row[1] != null && String(row[1]).trim()) rows.push({ label: String(row[0]), value: String(row[1]).trim() });
    });
    return rows;
  }

  function contactOf(form, options) {
    var c = (options && options.contact) || {};
    return {
      email: c.email || form.querySelector('input[type="email"]') || form.querySelector('input[name="email"]'),
      mobile: c.mobile || form.querySelector('input[type="tel"]') || form.querySelector('input[name="mobile"]')
    };
  }

  /* A date of birth under 18 is asked about first (owner, 18 Nov 2026:
     "someone entered 2026 as dob 12 nov.. that is like a week ago.. for
     those whose age is below 18.. show popup asking if dob is right?").
     The date picker opens on this year, so a slip leaves a baby's age. */
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function birthOf(form, today) {
    var field = form.querySelector('input[autocomplete="bday"], input[type="date"][name="dob"]');
    var m = field && /^(\d{4})-(\d{2})-(\d{2})$/.exec(field.value || '');
    if (!m) return null;
    var y = +m[1]; var mo = +m[2]; var d = +m[3];
    var born = new Date(y, mo - 1, d);
    if (born.getFullYear() !== y || born.getMonth() !== mo - 1 || born.getDate() !== d) return null;
    var t = today || new Date();
    var now = new Date(t.getFullYear(), t.getMonth(), t.getDate());
    if (born > now) return null;
    var years = now.getFullYear() - y - ((now.getMonth() + 1 < mo || (now.getMonth() + 1 === mo && now.getDate() < d)) ? 1 : 0);
    if (years >= 18) return null;
    var days = Math.round((now - born) / 86400000);
    var months = (now.getFullYear() - y) * 12 + now.getMonth() - (mo - 1) - (now.getDate() < d ? 1 : 0);
    var age = years >= 1 ? years + (years === 1 ? ' year old' : ' years old')
      : months >= 1 ? months + (months === 1 ? ' month old' : ' months old')
        : days === 0 ? 'born today' : days + (days === 1 ? ' day old' : ' days old');
    return { field: field, shown: d + ' ' + MONTHS[mo - 1] + ' ' + y, years: years, age: age };
  }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      if (key === 'text') node.textContent = attrs[key];
      else if (key === 'className') node.className = attrs[key];
      else node.setAttribute(key, attrs[key]);
    });
    (children || []).forEach(function (child) { if (child) node.appendChild(child); });
    return node;
  }

  var CSS_TEXT = [
    '.pfa-pv{padding:0;border:0;margin:auto;width:calc(100% - 32px);max-width:680px;max-height:calc(100vh - 32px);max-height:calc(100dvh - 32px - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px));background:transparent;color:var(--ink,#111);overflow:visible}',
    '.pfa-pv::backdrop{background:rgba(10,10,10,.64)}',
    '.pfa-pv--overlay{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;width:auto;max-width:none;max-height:none;background:rgba(10,10,10,.64)}',
    '.pfa-pv--overlay .pfa-pv__panel{width:calc(100% - 32px);max-width:680px}',
    '.pfa-pv__panel{position:relative;display:flex;flex-direction:column;max-height:calc(100vh - 32px);max-height:calc(100dvh - 32px - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px));background:var(--paper,#fff);border:1px solid var(--ink,#111);font-family:var(--body,"Helvetica Neue",Helvetica,Arial,sans-serif);text-align:left}',
    '.pfa-pv__head{padding:56px 32px 18px 32px}',
    '.pfa-pv__step{margin:0 0 8px;font-size:13px;color:#595959}',
    '.pfa-pv__title{margin:0;font-family:var(--display,Marcellus,"Marcellus Fallback","Marcellus Fallback Times",Georgia,serif);font-weight:400;font-size:clamp(24px,3vw,32px);line-height:1.15;text-transform:uppercase;letter-spacing:.01em;color:var(--ink,#111)}',
    '.pfa-pv__title:focus{outline:none}',
    '.pfa-pv__sent{margin:14px 0 0;padding:12px 16px;background:#fff1ec;font-size:15px;line-height:1.5;color:#111;overflow-wrap:anywhere}',
    '.pfa-pv__lead{margin:10px 0 0;font-size:15px;line-height:1.55;color:#333;max-width:56ch}',
    '.pfa-pv__body{overflow:auto;padding:6px 32px 22px;border-top:1px solid #e3e3e3;overscroll-behavior:contain}',
    '.pfa-pv__rows{margin:0}',
    '.pfa-pv__row{display:grid;grid-template-columns:minmax(120px,34%) 1fr;gap:4px 20px;padding:12px 0;border-bottom:1px solid #eee}',
    '.pfa-pv__row dt{font-size:13px;line-height:1.45;color:#595959}',
    '.pfa-pv__row dd{margin:0;font-size:15px;line-height:1.5;color:var(--ink,#111);white-space:pre-wrap;overflow-wrap:anywhere}',
    '.pfa-pv__acts{display:flex;flex-wrap:wrap;gap:12px;justify-content:flex-end;padding:16px 32px 24px;border-top:1px solid #e3e3e3;background:var(--paper,#fff)}',
    '.pfa-pv button{font:inherit;font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;line-height:1.2;min-height:50px;padding:12px 26px;border:1px solid var(--ink,#111);border-radius:0;background:#fff;color:var(--ink,#111);cursor:pointer}',
    '.pfa-pv button.pfa-pv__go{background:var(--ink,#111);color:#fff}',
    '.pfa-pv button:focus-visible,.pfa-pv input:focus-visible{outline:3px solid #2634f5;outline-offset:2px}',
    '.pfa-pv button.pfa-pv__x{position:absolute;top:12px;right:16px}',
    '.pfa-pv__contact{display:grid;gap:14px;margin:18px 0 20px}',
    '.pfa-pv__c{padding:16px 18px;border:2px solid var(--ink,#111)}',
    '.pfa-pv__k{display:block;font-size:13px;color:#595959}',
    '.pfa-pv__v{display:block;margin-top:6px;font-size:clamp(20px,2.6vw,26px);font-weight:700;line-height:1.25;overflow-wrap:anywhere}',
    '.pfa-pv__v.is-missing{color:#a3261e;font-weight:400;font-size:17px}',
    '.pfa-pv__v.is-none{color:#595959;font-weight:400;font-size:17px}',
    '.pfa-pv__note{margin:8px 0 0;font-size:14px;line-height:1.45;color:#595959}',
    '.pfa-pv__fix{margin:12px 0 0;padding:10px 12px;background:#fff5d1;border:1px solid #e3c766;font-size:15px;line-height:1.5}',
    '.pfa-pv button.pfa-pv__use{min-height:40px;margin-left:6px;padding:8px 14px;font-size:14px}',
    '.pfa-pv__check{display:flex;gap:12px;align-items:flex-start;font-size:16px;font-weight:700;line-height:1.4;cursor:pointer}',
    '.pfa-pv__check input{width:22px;height:22px;margin:1px 0 0;flex:none;accent-color:var(--ink,#111)}',
    '.pfa-pv__need{margin:10px 0 0;color:#a3261e;font-size:15px}',
    '.pfa-pv__warn{margin:16px 0 6px;padding:16px 18px;border:2px solid #a3261e;background:#fff6f5}',
    '.pfa-pv__warn h3{margin:0 0 8px;font-size:17px;line-height:1.35;font-weight:800;color:#a3261e}',
    '.pfa-pv__warn p{margin:0 0 8px;font-size:15px;line-height:1.5;color:#222}',
    '.pfa-pv__warn p:last-child{margin-bottom:0}',
    '.pfa-pv__warn strong{font-weight:800}',
    '.pfa-pv__conf{margin:4px 0 16px;padding:14px 16px;border:1px solid #cfcfcf}',
    '.pfa-pv__conf small{display:block;margin:6px 0 0 34px;font-size:14px;font-weight:400;line-height:1.45;color:#595959}',
    '.pfa-pv__dead{margin:12px 0 0;padding:10px 12px;border:1px solid #a3261e;background:#fff6f5;color:#a3261e;font-size:15px;line-height:1.5}',
    '.pfa-pv button:disabled,.pfa-pv input:disabled{opacity:.45;cursor:not-allowed}',
    '.pfa-pv__live{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}',
    '@media (max-width:640px){.pfa-pv{width:100%;max-width:100%;height:100%;max-height:100%;margin:0}.pfa-pv__panel{height:100%;max-height:100%;border:0}.pfa-pv__head{padding:calc(56px + env(safe-area-inset-top,0px)) 20px 14px 20px}.pfa-pv button.pfa-pv__x{top:calc(8px + env(safe-area-inset-top,0px));right:max(12px,env(safe-area-inset-right,0px))}.pfa-pv__body{padding:4px 20px 18px}.pfa-pv__acts{padding:14px 20px calc(20px + env(safe-area-inset-bottom,0px))}.pfa-pv__acts button{flex:1 1 100%}.pfa-pv__row{grid-template-columns:1fr}}',
    '@media (prefers-reduced-motion:no-preference){.pfa-pv__panel{animation:pfa-pv-in .16s ease-out}}',
    '@keyframes pfa-pv-in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}'
  ].join('\n');

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS_TEXT;
    (document.head || document.documentElement).appendChild(style);
  }

  function confirm(form, options) {
    if (!form || !document.body) return Promise.resolve(true);
    if (open) return Promise.resolve(false);
    open = true;
    var opts = options || {};
    ensureStyle();
    uid += 1;
    var ids = { title: 'pfaPvTitle' + uid, lead: 'pfaPvLead' + uid, check: 'pfaPvCheck' + uid };
    var rows = rowsOf(form, opts);
    var contact = contactOf(form, opts);
    var twoSteps = Boolean(contact.email || contact.mobile);
    var birth = birthOf(form);
    var total = (birth ? 1 : 0) + 1 + (twoSteps ? 1 : 0);
    var stepOf = function (n) { return 'Step ' + n + ' of ' + total; };
    var before = document.activeElement;
    var submitButton = form.querySelector('[type="submit"], button:not([type="button"])');
    var root = document.documentElement;
    var overflow = root.style.overflow;
    var native = typeof document.createElement('dialog').showModal === 'function';
    var shell = el(native ? 'dialog' : 'div', {
      className: 'pfa-pv' + (native ? '' : ' pfa-pv--overlay'),
      'aria-labelledby': ids.title, 'aria-describedby': ids.lead, 'data-pfa-preview': ''
    });
    if (!native) { shell.setAttribute('role', 'dialog'); shell.setAttribute('aria-modal', 'true'); }
    var panel = el('div', { className: 'pfa-pv__panel' });
    shell.appendChild(panel);

    return new Promise(function (resolve) {
      var done = false;
      var locked = false;

      function firstField() {
        return form.querySelector('input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])');
      }
      function finish(result, focusTo) {
        if (done) return;
        done = true;
        document.removeEventListener('keydown', onKey, true);
        if (native && shell.open) { try { shell.close(); } catch (e) {} }
        if (shell.parentNode) shell.parentNode.removeChild(shell);
        root.style.overflow = overflow;
        open = false;
        var target = focusTo || (result ? null : (before && before !== document.body && before.focus ? before : submitButton));
        /* a field on an earlier step of a stepped form: the page opens that
           step first (assets/micro.js, get-involved.html), or focus is lost */
        if (focusTo && typeof CustomEvent === 'function') { try { focusTo.dispatchEvent(new CustomEvent('pfa:reveal', { bubbles: true })); } catch (e) {} }
        if (target && typeof target.focus === 'function') { try { target.focus(); } catch (e) {} }
        resolve(result);
      }
      function onKey(event) {
        if (event.key === 'Escape' || event.key === 'Esc') { event.preventDefault(); if (!locked) finish(false); return; }
        if (!native && event.key === 'Tab') {
          var items = [].filter.call(panel.querySelectorAll('button, input, [href], [tabindex]:not([tabindex="-1"])'), function (n) { return !n.disabled; });
          if (!items.length) return;
          var first = items[0];
          var last = items[items.length - 1];
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
          else if (!event.shiftKey && (document.activeElement === last || !panel.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
        }
      }
      function frame(stepText, title, lead) {
        panel.textContent = '';
        panel.appendChild(el('div', { className: 'pfa-pv__head' }, [
          el('p', { className: 'pfa-pv__step', text: stepText }),
          el('h2', { className: 'pfa-pv__title', id: ids.title, tabindex: '-1', text: title }),
          el('p', { className: 'pfa-pv__lead', id: ids.lead, text: lead })
        ]));
        var close = el('button', { type: 'button', className: 'pfa-pv__x pfa-close', 'aria-label': 'Close and go back to the form', text: 'Close' });
        close.addEventListener('click', function () { if (!locked) finish(false); });
        panel.appendChild(close);
        return close;
      }
      function actions(back, go) {
        panel.appendChild(el('div', { className: 'pfa-pv__acts' }, [back, go]));
        var title = panel.querySelector('.pfa-pv__title');
        if (title) title.focus();
      }

      function stepOne() {
        frame(total > 1 ? stepOf(birth ? 2 : 1) : 'Before you send', opts.title || 'Check everything before it is sent',
          'This is what PFA will receive. If anything is not right, go back and change it.');
        if (opts.note) panel.querySelector('.pfa-pv__head').appendChild(el('p', { className: 'pfa-pv__sent', role: 'status', text: opts.note }));
        var list = el('dl', { className: 'pfa-pv__rows' });
        rows.forEach(function (row) {
          list.appendChild(el('div', { className: 'pfa-pv__row' }, [el('dt', { text: row.label }), el('dd', { text: row.value })]));
        });
        panel.appendChild(el('div', { className: 'pfa-pv__body' }, [list]));
        var back = el('button', { type: 'button', className: 'pfa-pv__back', text: 'Change something' });
        var go = el('button', { type: 'button', className: 'pfa-pv__go', text: twoSteps ? 'Continue' : (opts.send || 'Send') });
        back.addEventListener('click', function () { finish(false, firstField()); });
        go.addEventListener('click', function () { if (twoSteps) stepTwo(); else finish(true); });
        actions(back, go);
      }

      function stepTwo() {
        /* An optional mobile left blank is not a mistake to flag: the person is
           asked about what they gave, and told that email is then the only way. */
        var mobileGiven = Boolean(contact.mobile && String(contact.mobile.value || '').trim());
        var both = Boolean(contact.email && mobileGiven);
        var closeX = frame(stepOf(total), both ? 'Are your email and mobile number right?' : (contact.email ? 'Is your email address right?' : 'Is your mobile number right?'),
          both ? 'Your confirmation email goes to this address, and PFA uses these details to get back to you. If one is wrong, nothing reaches you.'
            : 'Your confirmation goes here, and PFA uses it to get back to you. If it is wrong, nothing reaches you.');
        var body = el('div', { className: 'pfa-pv__body' });
        var cards = el('div', { className: 'pfa-pv__contact' });
        var live = el('p', { className: 'pfa-pv__live', 'aria-live': 'polite' });
        var check = el('input', { type: 'checkbox', id: ids.check });
        var need = el('p', { className: 'pfa-pv__need', role: 'alert' });
        need.hidden = true;

        function card(kind, field) {
          var value = String(field.value || '').trim();
          var email = kind === 'email';
          var shown = email ? value : formatMobile(value);
          var valueEl = el('span', { className: 'pfa-pv__v' + (value ? '' : (email ? ' is-missing' : ' is-none')), text: shown || (email ? 'No email given' : 'Not given') });
          var box = el('div', { className: 'pfa-pv__c', 'data-contact': kind }, [
            el('span', { className: 'pfa-pv__k', text: email ? 'Email, where your confirmation goes' : 'Mobile number' }),
            valueEl
          ]);
          if (!email && !value) box.appendChild(el('p', { className: 'pfa-pv__note', text: 'Without one, PFA can reach you only by email.' }));
          var better = email && value ? suggestEmail(value) : '';
          if (better) {
            var use = el('button', { type: 'button', className: 'pfa-pv__use', text: 'Use ' + better });
            var fix = el('p', { className: 'pfa-pv__fix' }, [document.createTextNode('Did you mean '), el('strong', { text: better }), document.createTextNode('?'), use]);
            use.addEventListener('click', function () {
              field.value = better;
              ['input', 'change'].forEach(function (type) { field.dispatchEvent(new Event(type, { bubbles: true })); });
              valueEl.textContent = better;
              if (fix.parentNode) fix.parentNode.removeChild(fix);
              check.checked = false;
              live.textContent = 'Email changed to ' + better + '.';
              check.focus();
            });
            box.appendChild(fix);
          }
          return box;
        }
        /* Said sternly (owner, 7 Dec 2026: "frame this is stern way"), and
           only where PFA has to reach the person to act: a cruelty report and
           an inquiry (owner, 10 Dec 2026: "let this appear for inquiries and
           cruelty reports. we dont need it for donations"). The page asks for
           it with { warn: true }; every other form goes straight to the check. */
        var offerConfidential = Boolean(opts.confidential);
        var warn = opts.warn === true;
        if (warn) body.appendChild(el('div', { className: 'pfa-pv__warn', role: 'note', 'data-pfa-warning': '' }, [
          el('h3', { text: 'Give your real mobile number and email, or nothing happens.' }),
          el('p', { text: 'PFA can act only if we can reach you. With a fake or wrong number or email, no one from PFA can call you to find the place or the animal, no advice or update reaches you, and your submission is closed with nothing done.' }),
          el('p', {}, [el('strong', { text: 'A fake or wrong number wastes everyone\u2019s time, and an animal in need of help may not get it in time.' })]),
          el('p', { text: 'People for Animals means people who stand up for animals. Stand behind what you send with your real details. If you are not willing to, do not submit this form.' }),
          offerConfidential ? el('p', { text: 'Worried about being named? Tick \u201cKeep my details confidential\u201d below.' }) : null
        ]));
        if (contact.email) cards.appendChild(card('email', contact.email));
        if (contact.mobile) cards.appendChild(card('mobile', contact.mobile));
        var mine = both ? 'My email and mobile number are real and my own' : (contact.email ? 'My email is real and my own' : 'My mobile number is real and my own');
        body.appendChild(cards);
        var secret = el('input', { type: 'checkbox', id: ids.check + 'c', 'data-pfa-confidential': '' });
        if (offerConfidential) {
          body.appendChild(el('label', { className: 'pfa-pv__check pfa-pv__conf' }, [secret, el('span', {}, [
            document.createTextNode('Keep my details confidential'),
            el('small', { text: 'PFA staff will see this marked next to your name and number, and keep your name, number and email confidential.' })
          ])]));
        }
        body.appendChild(el('label', { className: 'pfa-pv__check' }, [check, el('span', { text: mine })]));
        body.appendChild(need);
        body.appendChild(live);
        panel.appendChild(body);

        var change = el('button', { type: 'button', className: 'pfa-pv__back', text: both ? 'Change them' : 'Change it' });
        var sendWord = opts.send || 'Confirm and send';
        var send = el('button', { type: 'button', className: 'pfa-pv__go', text: sendWord });
        var dead = '';
        change.addEventListener('click', function () { if (!locked) finish(false, contact.email || contact.mobile); });
        check.addEventListener('change', function () { if (check.checked) need.hidden = true; });
        send.addEventListener('click', function () {
          if (locked) return;
          if (dead) {
            need.textContent = 'This email cannot receive mail. Change it to your own working email.';
            need.hidden = false;
            change.focus();
            return;
          }
          if (!check.checked) {
            need.textContent = both ? 'Tick the box once you have checked both.' : 'Tick the box once you have checked it.';
            need.hidden = false;
            check.focus();
            return;
          }
          lastConfidential = offerConfidential ? Boolean(secret.checked) : null;
          finish(true);
        });
        actions(change, send);

        /* Whether the email's domain can receive mail at all, asked while
           the warning is read (lib/routes/email-check.js). Not answering in
           time, or no network, lets the person through: only a clear no stops. */
        var emailValue = contact.email ? String(contact.email.value || '').trim() : '';
        if (emailValue && typeof window.fetch === 'function') {
          window.fetch('/api/email-check?email=' + encodeURIComponent(emailValue), { headers: { Accept: 'application/json' } })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (j) {
              if (done || !j || j.ok !== false || !j.message) return;
              dead = j.message;
              var box = panel.querySelector('[data-contact="email"]');
              if (box) box.appendChild(el('p', { className: 'pfa-pv__dead', role: 'alert', text: j.message }));
            })
            .catch(function () {});
        }

        /* the hold: nothing closes, changes or sends until it ends; it is there
           so the warning is read, so it comes only with the warning */
        var wait = warn ? holdMs() : 0;
        if (wait > 0) {
          var controls = [send, change, check, secret, closeX].filter(Boolean);
          locked = true;
          controls.forEach(function (c) { c.disabled = true; });
          var left = Math.ceil(wait / 1000);
          var tick = function () { send.textContent = 'Read this first: ' + left; };
          tick();
          var timer = setInterval(function () {
            left -= 1;
            if (done) { clearInterval(timer); return; }
            if (left > 0) { tick(); return; }
            clearInterval(timer);
            locked = false;
            controls.forEach(function (c) { c.disabled = false; });
            send.textContent = sendWord;
            live.textContent = 'You can now confirm and send.';
          }, wait / Math.ceil(wait / 1000));
        }
      }

      function stepBirth() {
        frame(stepOf(1), 'Is your date of birth right?',
          'The date you chose makes you under 18. Check it was not picked by mistake.');
        var box = el('div', { className: 'pfa-pv__c', 'data-birth': '' }, [
          el('span', { className: 'pfa-pv__k', text: 'Date of birth' }),
          el('span', { className: 'pfa-pv__v', text: birth.shown }),
          el('p', { className: 'pfa-pv__note', text: birth.years < 1 ? 'That makes you ' + birth.age + '.' : 'That makes you ' + birth.age + ' today.' })
        ]);
        panel.appendChild(el('div', { className: 'pfa-pv__body' }, [el('div', { className: 'pfa-pv__contact' }, [box])]));
        var change = el('button', { type: 'button', className: 'pfa-pv__back', text: 'Change it' });
        var right = el('button', { type: 'button', className: 'pfa-pv__go', text: 'Yes, it is right' });
        change.addEventListener('click', function () { finish(false, birth.field); });
        right.addEventListener('click', stepOne);
        actions(change, right);
      }

      shell.addEventListener('cancel', function (event) { event.preventDefault(); if (!locked) finish(false); });
      document.addEventListener('keydown', onKey, true);
      document.body.appendChild(shell);
      root.style.overflow = 'hidden';
      if (native) { try { shell.showModal(); } catch (e) { shell.setAttribute('open', ''); } }
      if (birth) stepBirth(); else stepOne();
    });
  }

  /* the confidential choice of the last look that was sent, once: true,
     false, or null where it was not offered */
  function takeConfidential() { var v = lastConfidential; lastConfidential = null; return v; }

  window.PFAPreview = { confirm: confirm, rowsOf: rowsOf, suggestEmail: suggestEmail, formatMobile: formatMobile, birthOf: birthOf, takeConfidential: takeConfidential, HOLD_MS: HOLD_MS };
})();
