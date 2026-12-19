#!/usr/bin/env node
/* A mock partner API, for trying the channel partner integration without
   the partner (19 Dec 2026). It is a stand-in for a partner such as Conbun:
   nothing here is Conbun's real API, and nothing it makes is a real booking.

   It does two things.

   1. Serves the proposed partner API (partner-kit/openapi.yaml, Part 2) in
      memory, for integration Model A:
        node tools/mock-partner-api.js serve [port]
      Then, in the panel: Channel Partners, the partner, Integration: base
      address http://localhost:<port> is refused (https only), so put it
      behind an https tunnel, or use it from the automated tests, which call
      it directly.

   2. Sends PFA a signed event, as a partner's system would (Models A and B):
        PFA_SIGNING_SECRET=... node tools/mock-partner-api.js send \
          https://<site>/api/v1/partners/<partnerId>/webhooks booking.confirmed PFA-R-XXXXXXXXXX [amount]
      The secret comes from the portal or the panel. Use a partner that is in
      sandbox: its events are kept apart and never counted as real. */
'use strict';

const http = require('http');
const crypto = require('crypto');

function sign(secret, ts, raw) { return crypto.createHmac('sha256', String(secret)).update(`${ts}.${raw}`).digest('hex'); }

function createServer() {
  const bookings = new Map();
  const json = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://mock');
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] !== 'pfa') return json(res, 404, { error: 'not_found' });
    if (req.method === 'GET' && parts[1] === 'catalogue') return json(res, 200, [{ serviceId: 'online-vet', name: 'Online vet consultation (mock)', price: 199, currency: 'INR' }]);
    if (req.method === 'GET' && parts[1] === 'availability') return json(res, 200, { available: true, detail: 'Mock vets are online' });
    if (req.method === 'POST' && parts[1] === 'bookings' && parts.length === 2) {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      return req.on('end', () => {
        let b = {};
        try { b = JSON.parse(raw || '{}'); } catch (_) { return json(res, 400, { error: 'bad_json' }); }
        if (!b.pfaReferralId) return json(res, 422, { error: 'pfaReferralId is required' });
        const id = `MOCK-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
        bookings.set(id, { externalRef: id, pfaReferralId: b.pfaReferralId, status: 'pending_payment', payment: 'initiated', fulfilment: 'waiting', createdAt: Date.now() });
        return json(res, 200, { externalRef: id, status: 'pending_payment', payment: { url: `https://mock-partner.example/pay/${id}`, amount: 199, mode: 'partner' } });
      });
    }
    const booking = bookings.get(parts[2]);
    if (parts[1] === 'bookings' && !booking) return json(res, 404, { error: 'no_such_booking' });
    /* the mock moves a booking along by its age, so a test can watch it */
    if (booking) {
      const age = (Date.now() - booking.createdAt) / 1000;
      if (age > 2) { booking.payment = 'paid'; booking.status = 'confirmed'; }
      if (age > 4) { booking.fulfilment = 'in_progress'; booking.status = 'in_progress'; }
      if (age > 8) { booking.fulfilment = 'fulfilled'; booking.status = 'fulfilled'; }
    }
    if (req.method === 'GET' && parts.length === 3) return json(res, 200, { status: booking.status, externalRef: booking.externalRef });
    if (req.method === 'GET' && parts[3] === 'payment') return json(res, 200, { status: booking.payment, amount: 199 });
    if (req.method === 'GET' && parts[3] === 'fulfilment') return json(res, 200, { status: booking.fulfilment, note: 'Mock consultation', vet: 'Mock veterinarian' });
    if (req.method === 'GET' && parts[3] === 'refund') return json(res, 200, { status: 'none' });
    return json(res, 404, { error: 'not_found' });
  });
}

async function send(target, type, referralId, amount) {
  const secret = process.env.PFA_SIGNING_SECRET || '';
  if (!secret) throw new Error('Set PFA_SIGNING_SECRET to the signing secret from the portal.');
  const event = { eventId: `mock-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`, type, referralId, externalBookingId: `MOCK-${referralId.slice(-6)}`, occurredAt: new Date().toISOString() };
  if (amount) Object.assign(event, { amount: Number(amount), currency: 'INR' });
  const raw = JSON.stringify(event);
  const ts = String(Math.floor(Date.now() / 1000));
  const response = await fetch(target, { method: 'POST', headers: { 'content-type': 'application/json', 'x-pfa-timestamp': ts, 'x-pfa-signature': `v1=${sign(secret, ts, raw)}` }, body: raw });
  console.log(response.status, await response.text());
}

if (require.main === module) {
  const [cmd, a, b, c, d] = process.argv.slice(2);
  if (cmd === 'serve') {
    const port = Number(a) || 8787;
    createServer().listen(port, () => console.log(`Mock partner API on http://localhost:${port}/pfa (not a real partner; nothing here is a real booking)`));
  } else if (cmd === 'send' && a && b && c) {
    send(a, b, c, d).catch((e) => { console.error(e.message); process.exit(1); });
  } else {
    console.log('Usage:\n  node tools/mock-partner-api.js serve [port]\n  PFA_SIGNING_SECRET=... node tools/mock-partner-api.js send <webhook address> <event type> <PFA-R-reference> [amount]');
  }
}

module.exports = { createServer, sign };
