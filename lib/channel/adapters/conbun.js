'use strict';

/* Conbun, the first partner (online vet consultation).

   Conbun has not yet given PFA its API or its event format (19 Dec 2026),
   so nothing here assumes one: it is the generic adapter, which follows
   PFA's proposed contract (partner-kit/openapi.yaml), with the one place
   marked where Conbun's own field names are to be mapped once its technical
   team shares them. Until then Conbun works as Model C (a tracked handover
   and an imported report) or Model B (signed events in PFA's proposed
   shape), and in sandbox the mock adapter answers for it. */

const generic = require('./generic');

module.exports = Object.assign({}, generic, {
  id: 'conbun',
  readEvent(body) {
    /* MAP HERE when Conbun's event fields are known: return the same object
       generic.readEvent returns, read from Conbun's own names. */
    return generic.readEvent(body);
  }
});
