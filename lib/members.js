'use strict';

/* How many members there are: the one rule, read by every screen that says a
   number of members (owner, 25 Dec 2026, of 67 in Members and 62 on the
   Member map: "we cant have diff numbers. membership count cannot be
   different").

   A member is a paid membership (PFA-MEM) on the register. Each membership
   counts once, because each has its own member number and its own card: a
   family that joined on one phone number is as many members as it has
   memberships. Not counted: the site's testing, spam, and what was removed,
   rejected or withdrawn. */

const TEST = require('./test-data');

const KIND = 'PFA-MEM';
const LEFT_OUT = new Set(['rejected', 'removed', 'spam', 'withdrawn']);

const isMember = (d) => Boolean(d) && !TEST.isTest(d) && !LEFT_OUT.has(String(d.status || ''));

/* every member on the register, as [reference, record] */
async function list(db) {
  const snap = await db.collection('submissions').where('kind', '==', KIND).get();
  return (snap.docs || []).map((doc) => [doc.id, doc.data() || {}]).filter(([, d]) => isMember(d));
}

module.exports = { KIND, LEFT_OUT, isMember, list };
