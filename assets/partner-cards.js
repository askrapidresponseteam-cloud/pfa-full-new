/* A channel partner's service, where it is shown on other pages (the home
   page's section, the card on Find help): owner, 19 Dec 2026.

   Each place is in the page already, empty and hidden:
     <div class="pcard" data-partner-card="online-vet" data-partner-placement="home" hidden></div>
   and is filled and shown only when /api/v1/partners/services says that
   service is open and switched on for that placement in the panel. So a
   partner that is off, a placement that is off, or an answer that never
   comes all leave it empty: nothing is offered that nobody can vouch for,
   and neither site search nor the chat finds words about a service that is
   not there. The name, line and price are the answer's own, so they are the
   ones the partner confirmed.

   A card that comes into view is counted once a page view (stage 01), and
   its link carries ?from=<placement>, so the service's page counts the
   press (stage 02). */
(function () {
  'use strict';
  var cards = document.querySelectorAll('[data-partner-card]');
  if (!cards.length || !window.fetch) return;
  function visitorId() {
    try {
      var id = window.localStorage.getItem('pfa:pv');
      if (id) return id;
      var a = new Uint8Array(15);
      window.crypto.getRandomValues(a);
      id = Array.prototype.map.call(a, function (b) { return 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'.charAt(b % 62); }).join('');
      window.localStorage.setItem('pfa:pv', id);
      return id;
    } catch (e) { return ''; }
  }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fill(card, s) {
    var where = card.getAttribute('data-partner-placement');
    var id = 'pcard-' + s.page + '-' + where;
    card.setAttribute('role', 'region');
    card.setAttribute('aria-labelledby', id);
    card.innerHTML = '<div class="pcard__in"><div><p class="pcard__kicker">' + esc(s.category || 'Veterinary care') + '</p><h2 class="pcard__name" id="' + id + '">' + esc(s.name) + '</h2>'
      + (s.summary ? '<p class="pcard__sum">' + esc(s.summary) + '</p>' : '') + '</div><div>'
      + (s.price ? '<p class="pcard__fee"><strong>\u20B9' + Math.round(s.price.amount) + '</strong>' + (s.priceNote ? '<span>' + esc(s.priceNote) + '</span>' : '') + '</p>' : '')
      + '<a class="pcard__go" href="' + esc(s.page) + '.html?from=' + esc(where) + '">Find out more</a>'
      + '<p class="pcard__note">PFA charges nothing. Paid directly to ' + esc(s.partner.name) + '.</p></div></div>';
  }
  function seen(card, s) {
    var send = function () {
      fetch('/api/v1/track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true, body: JSON.stringify({ partnerId: s.partnerId, serviceId: s.serviceId, kind: 'view', placement: card.getAttribute('data-partner-placement'), visitorId: visitorId() }) }).catch(function () {});
    };
    if (!window.IntersectionObserver) return send();
    var io = new IntersectionObserver(function (entries) {
      if (entries.some(function (e) { return e.isIntersecting; })) { io.disconnect(); send(); }
    }, { threshold: 0.4 });
    io.observe(card);
  }
  fetch('/api/v1/partners/services', { headers: { Accept: 'application/json' } })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) {
      if (!j || !j.ok) return;
      /* the plain list on Find help (data/vet-care.json): while a service is
         open here its row opens PFA's own page, not the partner's site; and
         where its card is shown the row steps aside, so it is said once */
      [].forEach.call(document.querySelectorAll('[data-vet-row]'), function (row) {
        var name = row.getAttribute('data-vet-row');
        var s = j.services.filter(function (x) { return x.page === name; })[0];
        if (!s) return;
        var a = row.querySelector('[data-vet-service]');
        if (a) { a.href = name + '.html?from=units'; a.removeAttribute('target'); a.textContent = 'Talk to a vet'; }
        if (document.querySelector('[data-partner-card="' + name + '"]') && s.placement && s.placement.units !== false) row.hidden = true;
      });
      [].forEach.call(cards, function (card) {
        var page = card.getAttribute('data-partner-card');
        var where = card.getAttribute('data-partner-placement');
        var s = j.services.filter(function (x) { return x.page === page && x.placement && x.placement[where] !== false; })[0];
        if (!s) return;
        fill(card, s);
        card.hidden = false;
        seen(card, s);
        if (window.PFA_CHROME && window.PFA_CHROME.measure) window.PFA_CHROME.measure();
      });
    })
    .catch(function () { /* stays hidden */ });
})();
