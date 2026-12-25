'use strict';
/* Upvotes on the Newsroom's pieces, with no sign-in (owner, 21 Dec 2026:
   "give option to upvote and share ... how to ensure no random upvote? like
   same person should not be able to upvote multiple times, but we dont have
   a login, so is upvote possible at all?").

   Without a sign-in nothing can make a second vote impossible: someone can
   clear their browser or pick up another phone. What this does is make it
   one vote per phone or browser, and make gaming it slow and pointless:
     the device      the page keeps a random key in the browser; the server
                     keeps only a one-way hash of it, one vote per key per
                     piece. Pressed again, the vote is taken back.
     the network     at most NET_CAP votes on a piece from one connection a
                     day (a college or office shares one), counted by a
                     one-way hash of the address (an IPv6 address by its
                     first four groups, which one home keeps), never the
                     address itself.
     the speed       a few presses a minute per connection (the route).
   A piece is an update from PFA, or one of the Newsroom's own stories (id
   s-<slug>, lib/newsroom-stories.js).
   Collections, server-only (firestore.rules):
     updateVoters/{piece}__{device hash}       one vote (on: false once taken back)
     updateVoteCounts/{piece}                  { n }
     updateVoteNets/{piece}__{net hash}__{day} { n } */

const crypto = require('crypto');

const KEY_RE = /^[A-Za-z0-9_-]{22,64}$/;
const ID_RE = /^[\w-]{4,64}$/;
const NET_CAP = 5;
const C = { voters: 'updateVoters', counts: 'updateVoteCounts', nets: 'updateVoteNets' };

const hash = (kind, v) => crypto.createHash('sha256').update(`pfa-${kind}:${v}`).digest('hex').slice(0, 40);
function netOf(ip) {
  const a = String(ip || '').trim().toLowerCase();
  if (a.includes(':') && !/^::ffff:\d/.test(a)) return a.split(':').slice(0, 4).join(':');
  return a.replace(/^::ffff:/, '');
}
const dayOf = (ms) => new Date(ms + 330 * 60000).toISOString().slice(0, 10);

async function vote(db, input, deps) {
  const now = (deps && deps.now) || Date.now();
  const id = String((input && input.id) || '');
  const key = String((input && input.key) || '');
  const on = input && input.on !== false;
  if (!ID_RE.test(id) || !KEY_RE.test(key)) return { ok: false, code: 'BAD_REQUEST', message: 'That vote could not be read.' };
  /* a Newsroom story (s-<slug>, data/newsroom.json) or an update from PFA */
  if (id.startsWith('s-')) {
    if (!require('./newsroom-stories').byId(id)) return { ok: false, code: 'NOT_FOUND', message: 'That piece is not on the site.' };
  } else if (id.startsWith('a-')) {
    /* a column on the Articles page (lib/article-list.js) */
    if (!require('./article-list').byId(id)) return { ok: false, code: 'NOT_FOUND', message: 'That piece is not on the site.' };
  } else {
    const piece = await db.collection('siteUpdates').doc(id).get();
    const p = piece.exists ? piece.data() || {} : null;
    if (!p || p.status !== 'published' || p.hidden) return { ok: false, code: 'NOT_FOUND', message: 'That piece is not on the site.' };
  }
  const voterRef = db.collection(C.voters).doc(`${id}__${hash('vote', key)}`);
  const countRef = db.collection(C.counts).doc(id);
  const netRef = db.collection(C.nets).doc(`${id}__${hash('net', netOf(input.ip))}__${dayOf(now)}`);
  return db.runTransaction(async (tx) => {
    const [voter, count, net] = await Promise.all([tx.get(voterRef), tx.get(countRef), tx.get(netRef)]);
    const n = count.exists ? Number((count.data() || {}).n) || 0 : 0;
    /* a vote taken back is kept, marked off: the site never deletes a stored record */
    const has = voter.exists && (voter.data() || {}).on !== false;
    if (on && has) return { ok: true, votes: n, voted: true };
    if (!on && !has) return { ok: true, votes: n, voted: false };
    if (on) {
      const used = net.exists ? Number((net.data() || {}).n) || 0 : 0;
      if (used >= NET_CAP) return { ok: false, code: 'NETWORK_CAP', votes: n, voted: false, message: 'Enough votes for this piece have come from this connection today.' };
      tx.set(voterRef, { id, on: true, at: new Date(now).toISOString() });
      tx.set(countRef, { n: n + 1 });
      tx.set(netRef, { n: used + 1, day: dayOf(now) });
      return { ok: true, votes: n + 1, voted: true };
    }
    tx.set(voterRef, { id, on: false, at: new Date(now).toISOString() });
    tx.set(countRef, { n: Math.max(0, n - 1) });
    return { ok: true, votes: Math.max(0, n - 1), voted: false };
  });
}

/* every piece's count, for the Newsroom */
async function counts(db) {
  const out = {};
  const snap = await db.collection(C.counts).get();
  snap.forEach((d) => { const n = Number((d.data() || {}).n) || 0; if (n > 0) out[d.id] = n; });
  return out;
}

module.exports = { vote, counts, netOf, NET_CAP, KEY_RE, C };
