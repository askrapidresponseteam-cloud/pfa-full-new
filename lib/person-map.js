'use strict';

/* The Person map (owner, 22 Dec 2026, with a sample "PFA-Person-Map.html":
   "pls add this feature to admin panel. stick to existing admin panel pfa
   theme. but it needs to have the perfect logic to track").

   One person, every time they came to PFA, in order: each form, report,
   application, donation and order, with its status, how many messages went
   back and forth on it, and how the records came to be one person.

   Who is one person
     The People directory's rule (lib/people-directory.js, owner 19 Dec
     2026): records that share a mobile (either number given) or an email
     are one person, whatever the names, along the chain. Here every kind of
     record counts, not only the directory's registers: a cruelty report, a
     question, an event request are the same person's too. A name alone
     never joins two records.

   What is tracked, and how it is known
     - every record the person filed, its form, date, status (the case's own
       flow, lib/case-flow.js) and whether it is still open;
     - every message on it (the record's own messages), counted, with the
       last time anything happened;
     - each identifier (mobile, email): the record and day it was first
       given, and how many records carry it;
     - how each record joined: the identifier it shares with an earlier
       record, named, so a join can always be explained;
     - a shared contact: one number or email given under names that do not
       agree ("Asha Rao" and "Ravi Kumar") is still one person (the owner's
       rule) and is said plainly, so a family phone is noticed.

   Left out: the site's testing (lib/test-data.js), spam and what was removed. The old
   website's members are kept apart (owner, 26 Oct 2026) and are not read.
   Nothing about money is shown to an account without the Payments section. */

const TEST = require('./test-data');
const D = require('./people-directory');
const FLOW = require('./case-flow');
const S = require('./submissions');
const FWD = require('./submission-forward');

const MAX_RECORDS = 300;

/* what each form is, for the legend: the reason they came */
const GROUPS = [
  { key: 'cruelty', label: 'Cruelty reports', kinds: ['PFA-CR', 'PFA-C', 'PFA-W'] },
  { key: 'help', label: 'Questions and requests', kinds: ['PFA-Q', 'PFA-F', 'PFA-PRV', 'PFA-MEET', 'PFA-A'] },
  { key: 'money', label: 'Donations and orders', kinds: ['PFA-DON', 'PFA-SHP'] },
  { key: 'joining', label: 'Memberships and cards', kinds: ['PFA-MEM', 'PFA-CG'] },
  { key: 'helping', label: 'Volunteering and work', kinds: ['PFA-V', 'PFA-J', 'PFA-VI', 'PFA-VP', 'PFA-U', 'PFA-SG'] },
  { key: 'events', label: 'Events and campaigns', kinds: ['PFA-EV', 'PFA-CMP', 'PFA-CAM', 'PFA-POD', 'PFA-CSR', 'PFA-LEG'] },
  { key: 'stories', label: 'Stories and guides', kinds: ['PFA-S', 'PFA-CK', 'PFA-CAC', 'PFA-MED'] },
  { key: 'vet', label: 'Online vet consults', kinds: ['PFA-B'] }
];
const GROUP_OF = {};
GROUPS.forEach((g) => g.kinds.forEach((k) => { GROUP_OF[k] = g.key; }));
const MONEY_KINDS = new Set(['PFA-DON', 'PFA-SHP']);

const clean = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n || 200);
const kindOfRef = (ref) => (/^(PFA-[A-Z]+)-/.exec(String(ref || '')) || [])[1] || '';

function millis(v) {
  if (!v) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') { const t = Date.parse(v); return Number.isFinite(t) ? t : 0; }
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v.seconds === 'number') return v.seconds * 1000;
  if (typeof v._seconds === 'number') return v._seconds * 1000;
  return 0;
}

/* One filed record, as an engagement with who filed it; null for the
   site's testing and spam, and for a record that names nobody. */
function entryOf(id, d) {
  if (!d || TEST.isTest(d) || D.LEFT_OUT.has(String(d.status || ''))) return null;
  const f = d.fields || {};
  const kind = String(d.kind || kindOfRef(id));
  const name = D.nameKey(f.name) ? clean(f.name, 100) : '';
  const mobile = D.mobileOf(f.mobile || f.phone || f.tel || f.contact);
  const altMobile = D.mobileOf(f.altMobile);
  const emailRaw = clean(f.email, 254).toLowerCase();
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw) ? emailRaw : '';
  if (!name && !mobile && !email) return null;
  return { id, kind, name, mobile, altMobile, email, at: Number(d.receivedAtMs) || millis(d.createdAt), d };
}

/* The records as people: the directory's join (any shared mobile or email,
   along the chain), oldest first, each record remembering what joined it. */
function group(entries) {
  const list = entries.filter(Boolean).sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const up = list.map((_, i) => i);
  const top = (i) => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
  const join = (a, b) => { const x = top(a); const y = top(b); if (x !== y) up[Math.max(x, y)] = Math.min(x, y); };
  const firstWith = new Map();
  const via = list.map(() => []);
  list.forEach((e, i) => {
    const keys = [e.mobile && 'm' + e.mobile, e.altMobile && 'm' + e.altMobile, e.email && 'e' + e.email].filter(Boolean);
    for (const k of [...new Set(keys)]) {
      if (firstWith.has(k)) {
        const j = firstWith.get(k);
        via[i].push({ key: k, with: list[j].id });
        join(j, i);
      } else firstWith.set(k, i);
    }
  });
  const groups = new Map();
  list.forEach((e, i) => { const g = top(i); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(Object.assign({}, e, { via: via[i] })); });
  return [...groups.values()];
}

const say = (key) => (key[0] === 'm' ? { type: 'mobile', value: key.slice(1) } : { type: 'email', value: key.slice(1) });

/* what the record was about, in a line: its own words, or its form */
function titleOf(e) {
  const f = e.d.fields || {};
  if (e.kind === 'PFA-DON') return 'Donation';
  if (e.kind === 'PFA-SHP') return 'Shop order';
  if (e.kind === 'PFA-B') return 'Online vet consult';
  const said = FWD.messageOf(f);
  const words = said && said.value ? clean(said.value, 140) : '';
  const label = e.d.kindLabel || S.KIND_LABELS[e.kind] || 'Form';
  return words ? (words.length > 120 ? `${words.slice(0, 117).replace(/\s+\S*$/, '')}...` : words) : label;
}

function channelOf(e) {
  const d = e.d;
  const f = d.fields || {};
  if (d.via === 'email' || d.source === 'email' || f.via === 'email') return 'Email';
  if (d.via === 'assistant' || f.via === 'assistant' || d.source === 'assistant' || /chat/i.test(String(d.page || ''))) return 'Chat on the site';
  if (e.kind === 'PFA-B') return 'Online vet';
  if (MONEY_KINDS.has(e.kind)) return 'Payment';
  return 'Form on the site';
}

/* The person a record belongs to, built in full: identity, every
   engagement, and how it was all joined. `messages(ref)` reads a record's
   messages (count and last time); `money` says whether amounts may show. */
async function personOf(db, ref, opts) {
  const o = opts || {};
  /* the same records the People directory reads: every form, and the vet
     consults booked through the site */
  const entries = (await D.records(db)).map(([id, d]) => entryOf(id, d));
  const groups = group(entries);
  const mine = groups.find((g) => g.some((e) => e.id === ref));
  if (!mine) return null;
  const records = mine.slice(-MAX_RECORDS);

  /* identity: the latest name (a shorter form of a fuller one keeps the
     fuller), every name, every identifier with where it was first given */
  let name = '';
  const names = [];
  const ids = new Map();
  for (const e of records) {
    if (e.name) {
      const shorter = name && D.nameKey(e.name).length < D.nameKey(name).length && D.namesAgree(name, e.name);
      if (!shorter) name = e.name;
      const n = names.find((x) => D.nameKey(x.name) === D.nameKey(e.name));
      if (n) { n.records += 1; n.last = e.at; } else names.push({ name: e.name, first: e.at, last: e.at, records: 1, ref: e.id });
    }
    for (const k of [e.mobile && 'm' + e.mobile, e.altMobile && 'm' + e.altMobile, e.email && 'e' + e.email].filter(Boolean)) {
      const x = ids.get(k);
      if (x) { if (!x.refs.includes(e.id)) { x.refs.push(e.id); x.records += 1; } x.last = e.at; if (e.name && !x.names.some((n) => D.nameKey(n) === D.nameKey(e.name))) x.names.push(e.name); } else ids.set(k, Object.assign(say(k), { first: e.at, last: e.at, ref: e.id, refs: [e.id], records: 1, names: e.name ? [e.name] : [] }));
    }
  }
  const identifiers = [...ids.values()].map((x) => ({ type: x.type, value: x.value, first: x.first, last: x.last, firstRef: x.ref, records: x.records, names: x.names }));
  /* the same number or email under names that do not agree: still one
     person (the owner's rule), said so it is seen */
  const shared = identifiers.filter((x) => x.names.length > 1 && x.names.some((a) => x.names.some((b) => !D.namesAgree(a, b))))
    .map((x) => ({ type: x.type, value: x.value, names: x.names }));
  const joins = records.filter((e) => e.via.length).map((e) => ({ ref: e.id, at: e.at, via: e.via.map((v) => Object.assign(say(v.key), { with: v.with })) }));

  /* every engagement, oldest first, with what happened on it */
  const engagements = [];
  for (const e of records) {
    const d = e.d;
    const status = String(d.status || 'new');
    let thread = { count: 0, last: 0 };
    try { thread = (o.messages ? await o.messages(e.id) : { count: 0, last: 0 }) || thread; } catch (_) { /* the count is a nicety */ }
    const pay = d.payment || {};
    engagements.push({
      ref: e.id,
      kind: e.kind,
      form: d.kindLabel || S.KIND_LABELS[e.kind] || (e.kind === 'PFA-B' ? 'Online vet consult' : 'Form'),
      group: GROUP_OF[e.kind] || 'help',
      title: titleOf(e),
      at: e.at,
      status,
      statusLabel: ((l) => (l === status ? l.charAt(0).toUpperCase() + l.slice(1).replace(/[-_]/g, ' ') : l))(FLOW.labelOf(e.kind, status) || status),
      open: !FLOW.isClosed(e.kind, status) && !['rejected', 'withdrawn', 'revoked', 'removed', 'paid', 'success', 'shipped', 'delivered', 'approved'].includes(status),
      channel: channelOf(e),
      /* the record itself, and every message on it since */
      interactions: 1 + (Number(thread.count) || 0),
      lastActivity: Math.max(e.at, Number(thread.last) || 0),
      amount: o.money && MONEY_KINDS.has(e.kind) && (pay.amount || d.amount) ? `${String(pay.currency || d.currency || 'INR').toUpperCase() === 'USD' ? 'USD' : '₹'} ${pay.amount || d.amount}` : ''
    });
  }
  const latest = records[records.length - 1];
  const f = (latest.d.fields || {});
  const place = [clean(f.city, 80), clean(f.district, 60), clean(f.state, 60)].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(', ');
  return {
    key: records[0].id,
    name: name || 'No name given',
    /* every name given, without one that is only a shorter form of another */
    names: names.filter((n) => !names.some((m) => m !== n && D.namesAgree(m.name, n.name) && D.nameKey(m.name).length > D.nameKey(n.name).length))
      .map((n) => ({ name: n.name, records: n.records, first: n.first, last: n.last })),
    mobile: (records.slice().reverse().find((e) => e.mobile) || {}).mobile || '',
    email: (records.slice().reverse().find((e) => e.email) || {}).email || '',
    place,
    identifiers,
    shared,
    joins,
    engagements,
    groups: GROUPS.map((g) => ({ key: g.key, label: g.label, count: engagements.filter((x) => x.group === g.key).length })).filter((g) => g.count),
    totals: {
      engagements: engagements.length,
      interactions: engagements.reduce((n, x) => n + x.interactions, 0),
      open: engagements.filter((x) => x.open).length,
      first: records[0].at,
      last: Math.max(...engagements.map((x) => x.lastActivity)),
      channels: [...new Set(engagements.map((x) => x.channel))]
    },
    trimmed: mine.length > records.length ? mine.length - records.length : 0
  };
}

/* The messages on one record: how many, and when the last was. */
async function messagesOf(db, ref) {
  if (/^PFA-B-/.test(String(ref))) return { count: 0, last: 0 };
  const snap = await db.collection('submissions').doc(ref).collection('messages').get();
  let last = 0;
  (snap.docs || []).forEach((doc) => { const m = doc.data() || {}; last = Math.max(last, millis(m.recordedAt) || millis(m.at)); });
  return { count: (snap.docs || []).length, last };
}

module.exports = { GROUPS, GROUP_OF, MAX_RECORDS, entryOf, group, personOf, messagesOf, titleOf, channelOf };
