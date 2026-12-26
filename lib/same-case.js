'use strict';
/* One incident, one ticket (owner, 25 Dec 2026, of two cruelty reports from
   one person: "why do these come as 2 sep tickets. can you build a smart
   logic").

   lib/repeat-forms.js ties applications one person sends once. A cruelty
   report is different: the same person may rightly report many animals. So
   here the question is not only who sent it but whether it is the same
   incident, judged from the words, the place, the animal, the time between
   the two and the photographs:

     same    joined at once: the later report becomes part of the first
             case, which carries its words and photographs too
     maybe   left as two tickets, each saying it may be the same as the
             other, for a person to join or keep apart
     none    two different incidents

   When in doubt it is "maybe": an animal must never be missed because two
   reports were taken for one.

   Nothing is deleted and nothing the sender wrote is changed. A joined
   report keeps its number, its photographs and its emails; its status is
   'joined', sameAs names the first, and joinedWas is where it stood, so it
   can be separated again. The first carries joined: [numbers]. */

/* Every form, since 27 Dec 2026 (owner, of two job applications from one
   person for two posts: "i told u to find a way to know that the 2 are the
   same"):
     applications   one person, one ticket: the same email or mobile and the
                    same name. A job application for another post joins too,
                    and the ticket names every post (alsoFor).
     other forms    only when they say the same thing again within a week.
   Never judged: what is paid for (a card, a membership, a donation, an
   order), a care guide, a case follow, and the internship, which has its own
   rule (lib/intern-applications.js). */
const crypto = require('crypto');
const S = require('./submissions');
const TEST = require('./test-data');
const FLOW = require('./case-flow');

const KIND = 'PFA-CR';
const JOINED = 'joined';
const HOUR = 36e5;
const WINDOW_MS = 7 * 24 * HOUR;
const GONE = new Set(['removed', 'spam']);
const isOpen = (d) => !GONE.has(d.status) && d.status !== JOINED && !FLOW.isClosed(d.kind, FLOW.currentOf(d));
/* applications: the fields that, when both name something different, mean
   two applications and not one */
const APPLY = { 'PFA-J': [], 'PFA-V': [], 'PFA-POD': [], 'PFA-SG': [], 'PFA-U': ['unitDistrict'], 'PFA-CAM': ['college'], 'PFA-CSR': ['company'] };
const RESENT = new Set(['PFA-A', 'PFA-S', 'PFA-F', 'PFA-Q', 'PFA-W', 'PFA-CAC', 'PFA-CK', 'PFA-EV', 'PFA-MEET', 'PFA-LEG', 'PFA-CMP', 'PFA-PRV']);
const KINDS = [KIND, ...Object.keys(APPLY), ...RESENT];
const handles = (kind) => KINDS.includes(kind);

/* ---- what two reports have in common (pure, tested) ---- */

const STOP = new Set(('the a an and or of to in on at is are was were be been it its this that these those there here he she they them his her their my our your you we i me with for from by as not no but so has have had do does did will can please help sir madam '
  + 'hai hain tha the thi ka ki ke ko se me mein par aur ek yeh ye woh wo kya nahi nahin bhi kar rahe raha rahi hota '
  + 'है हैं था थे थी का की के को से में पर और एक यह ये वह वो नहीं भी कर रहे रहा रही').split(/\s+/));
const words = (v) => new Set(String(v == null ? '' : v).normalize('NFKC').toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length > 1 && !STOP.has(w)));
/* how much of the shorter one is in the other, 0 to 1 */
function shared(a, b) {
  const [s, l] = a.size <= b.size ? [a, b] : [b, a];
  if (!s.size) return 0;
  let n = 0;
  s.forEach((w) => { if (l.has(w)) n += 1; });
  return n / s.size;
}
const plain = (v) => String(v == null ? '' : v).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const told = (f) => f.what || f.description || '';
const pinOf = (f) => (/\b[1-9]\d{2}\s?\d{3}\b/.exec(String(f.pincode || f.pin || '')) || [''])[0].replace(/\s/g, '');
function spotOf(f) {
  const m = /(-?\d{1,2}\.\d{3,})\s*(?:,|%2C)\s*(-?\d{1,3}\.\d{3,})/i.exec(String(f.mapLink || ''));
  return m ? { lat: Number(m[1]), lng: Number(m[2]) } : null;
}
function kmBetween(a, b) {
  const r = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}
function addressWords(f) {
  const wide = words([f.city, f.district, f.state, f.pincode, 'india'].join(' '));
  const out = words([f.address, f.location, f.landmark, f.area].join(' '));
  return new Set([...out].filter((w) => !wide.has(w)));
}

/* 'same', 'near' (one PIN code), 'far', or 'unknown' */
function placeOf(a, b) {
  const x = spotOf(a); const y = spotOf(b);
  if (x && y) { const km = kmBetween(x, y); return km <= 0.5 ? 'same' : km <= 3 ? 'near' : 'far'; }
  const p = pinOf(a); const q = pinOf(b);
  if (p && q && p !== q) return 'far';
  const m = addressWords(a); const n = addressWords(b);
  const alike = m.size && n.size ? shared(m, n) : 0;
  if (alike >= 0.5) return 'same';
  return p && q ? 'near' : 'unknown';
}

const photoKeysOf = (photos) => (photos || []).map((p) => crypto.createHash('sha256').update(p.bytes).digest('hex').slice(0, 32));

/* later and earlier are records from the same person */
function compare(later, earlier) {
  const a = later.fields || {}; const b = earlier.fields || {};
  const gap = (Number(later.receivedAtMs) || 0) - (Number(earlier.receivedAtMs) || 0);
  if (!(gap >= 0) || gap > WINDOW_MS) return 'none';
  const place = placeOf(a, b);
  const wa = words(told(a)); const wb = words(told(b));
  const exact = Boolean(plain(told(a))) && plain(told(a)) === plain(told(b));
  /* too few words to compare says nothing either way */
  const alike = Math.min(wa.size, wb.size) >= 4 ? shared(wa, wb) : null;
  const sameWords = exact || (alike !== null && alike >= 0.6);
  const keys = new Set(earlier.photoKeys || []);
  const samePhoto = (later.photoKeys || []).some((k) => keys.has(k));
  const animal = (f) => String(f.animal || '').trim().toLowerCase();
  const otherAnimal = Boolean(animal(a) && animal(b) && animal(a) !== animal(b) && animal(a) !== 'other' && animal(b) !== 'other');
  const named = (f) => (/\b(?:not known|unknown|don'?t know|no idea|not sure|none|nil|na|pata nahi)\b/i.test(String(f.accused || '')) ? new Set() : words(f.accused));
  const who = named(a); const whom = named(b);
  const otherPerson = Boolean(who.size && whom.size && shared(who, whom) === 0);

  if (place === 'far') return sameWords || samePhoto ? 'maybe' : 'none';
  if (otherAnimal) return samePhoto || sameWords ? 'maybe' : 'none';
  let same = samePhoto || sameWords;
  if (!same && place === 'same') same = (gap <= HOUR && (alike === null || alike >= 0.2)) || (gap <= 72 * HOUR && alike !== null && alike >= 0.35);
  if (!same && place === 'near') same = gap <= HOUR && alike !== null && alike >= 0.35;
  if (same) return otherPerson && !exact && !samePhoto ? 'maybe' : 'same';
  if (place === 'same' || place === 'near') return 'maybe';
  return gap <= HOUR ? 'maybe' : 'none';
}

const postOf = (d) => (d.kind === 'PFA-J' ? String((d.fields || {}).roleId || '').trim() || 'zonal-head' : '');
const CONTACT = /^(name|email|mobile|phone|contact|altmobile|confidential|address|city|district|state|pin|pincode|floor|landmark|maplink)$/i;

function compareForms(later, earlier) {
  const a = later.fields || {}; const b = earlier.fields || {};
  const gap = (Number(later.receivedAtMs) || 0) - (Number(earlier.receivedAtMs) || 0);
  if (!(gap >= 0)) return 'none';
  const apart = (k) => { const x = words(a[k]); const y = words(b[k]); return Boolean(x.size && y.size && shared(x, y) === 0); };
  /* a family or an office can share one number or one inbox */
  const otherName = apart('name');
  if (APPLY[later.kind]) return otherName || APPLY[later.kind].some(apart) ? 'maybe' : 'same';
  if (gap > WINDOW_MS || otherName) return 'none';
  /* said again: nothing they wrote differs, but for a word or two in the longest answer */
  const keys = [...new Set(Object.keys(a).concat(Object.keys(b)))].filter((k) => !CONTACT.test(k) && (plain(a[k]) || plain(b[k])));
  if (!keys.length) return 'none';
  const size = (k) => Math.max(plain(a[k]).length, plain(b[k]).length);
  const longest = keys.slice().sort((x, y) => size(y) - size(x))[0];
  if (keys.some((k) => k !== longest && plain(a[k]) !== plain(b[k]))) return 'none';
  if (plain(a[longest]) === plain(b[longest])) return 'same';
  const x = words(a[longest]); const y = words(b[longest]);
  return Math.min(x.size, y.size) >= 5 && shared(x, y) >= 0.85 ? 'same' : 'none';
}
const judge = (later, earlier) => (later.kind !== earlier.kind ? 'none' : later.kind === KIND ? compare(later, earlier) : compareForms(later, earlier));

const keysOf = (d) => (Array.isArray(d.contactKeys) && d.contactKeys.length ? d.contactKeys : S.contactKeysFor(d.fields || {})).filter(Boolean).slice(0, 10);
const rootOf = (id, d) => (d.status === JOINED && d.sameAs ? d.sameAs : id);

/* The verdict on one report against the same person's earlier ones, as
   [[id, record]]: { same: number } or { maybe: [numbers] } or null */
function verdict(id, d, earlier) {
  const refused = new Set(d.notSame || []);
  const maybe = [];
  let same = null;
  earlier.slice().sort((x, y) => (Number(y[1].receivedAtMs) || 0) - (Number(x[1].receivedAtMs) || 0)).forEach(([other, o]) => {
    if (other === id || GONE.has(o.status) || TEST.isTest(o)) return;
    const root = rootOf(other, o);
    if (root === id || refused.has(other) || refused.has(root)) return;
    const v = judge(d, o);
    if (v === 'same' && !same) same = root;
    else if (v === 'maybe' && !maybe.includes(root)) maybe.push(root);
  });
  return same ? { same } : maybe.length ? { maybe: maybe.slice(0, 3) } : null;
}

/* Read before the emails go, so the inbox is told too. Never throws: a
   report is never refused or held up over this. */
async function decide(db, reference, data) {
  try {
    const d = data || {};
    if (!handles(d.kind) || d.status === JOINED) return null;
    const keys = keysOf(d);
    if (!keys.length) return null;
    const snap = await db.collection('submissions').where('contactKeys', 'array-contains-any', keys).limit(200).get();
    const earlier = snap.docs.map((doc) => [doc.id, doc.data() || {}]).filter(([, o]) => o.kind === d.kind);
    const v = verdict(reference, d, earlier);
    if (v && v.same) {
      /* only into a case still open: after a close it may be happening again */
      const first = await db.collection('submissions').doc(v.same).get();
      const o = first.exists ? first.data() || {} : null;
      if (!o || !isOpen(o)) return { maybe: [v.same] };
      /* the sender is told only at the address the first one was sent from:
         anyone can type another person's number into a form */
      const mail = (r) => String(S.contactOf(r.fields || {}).email || '').trim().toLowerCase();
      v.tell = Boolean(mail(d)) && mail(d) === mail(o);
    }
    return v;
  } catch (error) {
    console.warn('same case not checked', { reference, message: error && error.message });
    return null;
  }
}

const has = (v, x) => (Array.isArray(v) ? v : []).includes(x);
const plus = (v, x) => (has(v, x) ? v : (Array.isArray(v) ? v : []).concat(x));
const less = (v, x) => (Array.isArray(v) ? v : []).filter((y) => y !== x);

/* the fields as they are shown: confidential if any report of the case asked */
function fieldsOf(data) {
  const f = (data || {}).fields || {};
  return ((data || {}).confidentialBy || []).length ? Object.assign({}, f, { confidential: 'Yes' }) : f;
}

/* Makes `later` part of `first`. In a transaction that reads both, so two
   reports arriving together are both kept. by: '' when the site did it. */
async function join(db, later, first, { by, at, onlyUntouched }) {
  const col = db.collection('submissions');
  const a = col.doc(later); const b = col.doc(first);
  return db.runTransaction(async (tx) => {
    const [x, y] = [await tx.get(a), await tx.get(b)];
    if (!x.exists || !y.exists) return { ok: false, http: 404, code: 'NOT_FOUND', message: 'One of the two is not on record.' };
    const d = x.data() || {}; const o = y.data() || {};
    if (later === first || !handles(d.kind) || o.kind !== d.kind) return { ok: false, http: 400, code: 'NOT_ALIKE', message: 'Only two forms of the same type can be made one ticket.' };
    if (d.status === JOINED || o.status === JOINED) return { ok: false, http: 409, code: 'JOINED', message: 'One of the two is already part of a case. Open that case first.' };
    if (GONE.has(d.status) || GONE.has(o.status)) return { ok: false, http: 409, code: 'GONE', message: 'A form marked Spam or removed cannot be joined.' };
    if (!keysOf(d).some((k) => keysOf(o).includes(k))) return { ok: false, http: 409, code: 'OTHER_PERSON', message: 'The two are from different people, so they stay two tickets.' };
    if ((d.joined || []).length) return { ok: false, http: 409, code: 'HAS_REPORTS', message: 'That one already has others joined to it. Separate them first.' };
    if (onlyUntouched && ((d.status || 'new') !== 'new' || d.replyCount || d.noteCount || d.assignedTo || !isOpen(o))) return { ok: false, code: 'TOUCHED' };
    tx.update(a, { status: JOINED, sameAs: first, joinedWas: d.status || 'new', joinedAt: at, joinedBy: by || '', maybeSame: [], joinedUnread: false, awaitingReply: false, updatedAt: at });
    const patch = { joined: plus(o.joined, later), maybeSame: less(o.maybeSame, later), updatedAt: at };
    /* new words on the case: marked New until someone opens it */
    if (!by) patch.joinedUnread = true;
    if (d.awaitingReply) patch.awaitingReply = true;
    /* asked to be kept confidential on either, kept so on the case; beside
       the fields, never in them: those are the sender's own */
    if (fieldsOf(d).confidential === 'Yes') patch.confidentialBy = plus(o.confidentialBy, later);
    /* one applicant, more than one post: the ticket names each */
    if (postOf(d) && postOf(d) !== postOf(o)) patch.alsoFor = Object.assign({}, o.alsoFor, { [later]: postOf(d) });
    tx.update(b, patch);
    return { ok: true, first, later };
  });
}

/* Two tickets again, and never suggested for each other again. */
async function separate(db, later, { at }) {
  const col = db.collection('submissions');
  const a = col.doc(later);
  return db.runTransaction(async (tx) => {
    const x = await tx.get(a);
    const d = x.exists ? x.data() || {} : {};
    if (d.status !== JOINED || !d.sameAs) return { ok: false, http: 409, code: 'NOT_JOINED', message: 'That report is not part of another case.' };
    const b = col.doc(d.sameAs);
    const y = await tx.get(b);
    const o = y.exists ? y.data() || {} : null;
    /* the case may have moved on since; what stood waiting waits again */
    tx.update(a, { status: d.joinedWas || 'new', sameAs: null, joinedWas: null, notSame: plus(d.notSame, d.sameAs), updatedAt: at });
    const alsoFor = Object.assign({}, o && o.alsoFor); delete alsoFor[later];
    if (o) tx.update(b, { alsoFor, joined: less(o.joined, later), notSame: plus(o.notSame, later), confidentialBy: less(o.confidentialBy, later), updatedAt: at });
    return { ok: true, first: d.sameAs, later };
  });
}

/* "May be the same": said on both, or taken off both */
async function maybe(db, one, two, { drop } = {}) {
  const col = db.collection('submissions');
  await db.runTransaction(async (tx) => {
    const x = await tx.get(col.doc(one)); const y = await tx.get(col.doc(two));
    if (!x.exists || !y.exists) return;
    const d = x.data() || {}; const o = y.data() || {};
    if (drop) {
      tx.update(col.doc(one), { maybeSame: less(d.maybeSame, two), notSame: plus(d.notSame, two) });
      tx.update(col.doc(two), { maybeSame: less(o.maybeSame, one), notSame: plus(o.notSame, one) });
    } else if (d.status !== JOINED && o.status !== JOINED && !has(d.notSame, two)) {
      tx.update(col.doc(one), { maybeSame: plus(d.maybeSame, two) });
      tx.update(col.doc(two), { maybeSame: plus(o.maybeSame, one) });
    }
  });
}

/* Acts on a verdict. Never throws. */
async function apply(db, reference, v, at) {
  if (!v) return null;
  try {
    if (v.same) {
      const done = await join(db, reference, v.same, { by: '', at, onlyUntouched: true });
      if (done.ok) return done;
      await maybe(db, reference, v.same);
      return null;
    }
    for (const other of v.maybe || []) await maybe(db, reference, other);
  } catch (error) {
    console.warn('same case not joined', { reference, message: error && error.message });
  }
  return null;
}

/* Reports already on file, once: oldest first, only those nobody has begun
   work on are joined, and only into a case still open. */
const VERSION = 2;
let marking = null;
function markOnce(db, now) {
  if (marking) return marking;
  marking = (async () => {
    const flag = db.collection('siteMeta').doc('sameCases');
    const seen = await flag.get();
    if (seen.exists && Number((seen.data() || {}).version) >= VERSION) return 0;
    const at = new Date(now ? now() : Date.now()).toISOString();
    const snap = await db.collection('submissions').where('kind', 'in', KINDS).limit(5000).get();
    const rows = snap.docs.map((doc) => [doc.id, doc.data() || {}]).filter(([, d]) => !GONE.has(d.status) && !TEST.isTest(d))
      .sort((x, y) => (Number(x[1].receivedAtMs) || 0) - (Number(y[1].receivedAtMs) || 0));
    const byKey = new Map();
    const byId = new Map(rows);
    let joined = 0;
    /* photographs kept before photoKeys were: read only for reports with
       another from the same person inside the week */
    const near = (x, y) => x !== y && x[1].kind === y[1].kind && Math.abs((Number(x[1].receivedAtMs) || 0) - (Number(y[1].receivedAtMs) || 0)) <= WINDOW_MS && keysOf(x[1]).some((k) => keysOf(y[1]).includes(k));
    for (const row of rows) {
      const [id, d] = row;
      if (d.kind !== KIND || d.photoKeys || !Number(d.attachments) || !rows.some((r) => near(row, r))) continue;
      try {
        const files = require('./file-store');
        const got = [];
        for (let n = 1; n <= Math.min(6, Number(d.attachments)); n += 1) {
          const doc = await db.collection('submissions').doc(id).collection('attachments').doc(String(n)).get();
          const bytes = doc.exists ? await files.readStrict(doc.data() || {}) : null;
          if (bytes && bytes.length) got.push({ bytes });
        }
        d.photoKeys = photoKeysOf(got);
        await db.collection('submissions').doc(id).update({ photoKeys: d.photoKeys });
      } catch (error) { console.warn('photographs not compared', { reference: id, message: error && error.message }); }
    }
    for (const row of rows) {
      const [id, d] = row;
      const keys = keysOf(d).map((k) => `${d.kind}|${k}`);
      const earlier = [...new Set(keys.flatMap((k) => byKey.get(k) || []))];
      keys.forEach((k) => byKey.set(k, (byKey.get(k) || []).concat([row])));
      if (d.status === JOINED) continue;
      const v = verdict(id, d, earlier);
      if (!v) continue;
      /* two that are both finished are left as they are */
      const open = (n) => isOpen(byId.get(n) || {});
      if (v.maybe) v.maybe = v.maybe.filter((n) => open(id) || open(n));
      if (v.same && !open(id) && !open(v.same)) continue;
      const done = await apply(db, id, v, at);
      if (done) { d.status = JOINED; d.sameAs = done.first; joined += 1; }
    }
    await flag.set({ version: VERSION, at, joined, read: rows.length });
    return joined;
  })().catch((error) => {
    console.warn('same cases not marked', error && error.message);
    marking = null;
    return 0;
  });
  return marking;
}

const POSTS = { 'zonal-head': 'Zonal Head', 'veterinary-team': 'Veterinary doctors', 'cruelty-response-coordinator': 'Cruelty Response Coordinator', 'social-media-fundraising': 'Social Media and Fundraising', internship: 'Internship' };
/* every post a ticket is for */
const postsOf = (data) => [...new Set([postOf(data), ...Object.values(data.alsoFor || {})])].filter(Boolean);

/* the joined reports, for the case they are part of: what each says that
   the case does not already say, and its photographs */
async function partsOf(db, data) {
  const list = (Array.isArray(data.joined) ? data.joined : []).slice(0, 10);
  const own = data.fields || {};
  const docs = await Promise.all(list.map((id) => db.collection('submissions').doc(id).get()));
  return docs.filter((s) => s.exists).map((s) => {
    const d = s.data() || {};
    const f = d.fields || {};
    const fields = {};
    if (postOf(d) !== postOf(data)) fields.roleId = POSTS[postOf(d)] || postOf(d);
    Object.keys(f).forEach((k) => { if (k !== 'confidential' && k !== 'roleId' && String(f[k] || '').trim() && plain(f[k]) !== plain(own[k])) fields[k] = f[k]; });
    return { reference: s.id, createdAt: d.createdAt || null, attachments: Number(d.attachments) || 0, fields };
  });
}

/* the case a joined report is part of, or itself */
async function caseOf(db, reference, data) {
  if (!data || data.status !== JOINED || !data.sameAs) return { reference, data };
  const snap = await db.collection('submissions').doc(data.sameAs).get();
  return snap.exists ? { reference: data.sameAs, data: snap.data() || {} } : { reference, data };
}

module.exports = { handles, compareForms, postsOf, POSTS, KINDS, fieldsOf, photoKeysOf, KIND, JOINED, WINDOW_MS, compare, placeOf, verdict, decide, apply, join, separate, maybe, markOnce, partsOf, caseOf, _reset() { marking = null; } };
