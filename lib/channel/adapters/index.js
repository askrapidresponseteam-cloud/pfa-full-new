'use strict';

/* The standard adapter: every partner is reached through the same eight
   calls, so nothing particular to one partner is written into the platform.

     supports              which verified stages this partner can report
     catalogue(ctx)        -> [{ serviceId, name, price, ... }]
     locations(ctx)        -> [{ locationId, name, state }]
     availability(ctx)     -> { available, detail?, slots? }
     createBooking(ctx)    -> { externalRef?, status, payment?: { url }, handover?: { url }, room?: { url } }
     bookingStatus(ctx)    -> { status, externalRef }
     paymentStatus(ctx)    -> { status, amount?, currency? }
     fulfilmentStatus(ctx) -> { status, documentUrl?, room? }
     refundStatus(ctx)     -> { status, amount? }
     readEvent(body)       -> the partner's event in PFA's words (webhooks)

   ctx carries { db, partner, service, integration, booking, apiKey, fetch }.
   A call the partner cannot answer throws NOT_SUPPORTED, which the platform
   reads as "not reported by this partner", never as zero.

   A partner in sandbox is always answered by the mock adapter, whatever its
   own adapter is, so the whole journey can be tried before the partner has
   given PFA anything. To add a partner: add its file here, or use the
   generic one, which reads its endpoints from the panel. */

const mock = require('./mock');
const generic = require('./generic');
const conbun = require('./conbun');

const OWN = { conbun };

function notSupported(what) {
  return Object.assign(new Error(`${what} is not reported by this partner`), { code: 'NOT_SUPPORTED' });
}

function forPartner(partner, integration) {
  if (integration && integration.sandbox === true) return mock;
  return OWN[partner && partner.partnerId] || generic;
}

module.exports = { forPartner, notSupported, mock, generic, conbun };
