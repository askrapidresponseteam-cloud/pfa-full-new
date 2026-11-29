'use strict';

/* The unit portal: each PFA unit's own register of its work (owner, 29 Nov
   2026: "an enterprise-grade admin portal with individual logins for each
   PFA unit").

   A unit keeps, in one place and from a phone:
     - an intake diary: which animal came in, when, from where, how, and who
       brought it, with its photographs (whose time and place are read from
       the pictures themselves where the camera kept them, assets/unit-exif.js);
     - its animals: each one's record, status and outcome (in care, released,
       adopted, died, transferred, with a foster), sterilised or not;
     - their care: treatments, vaccinations, deworming, sterilisations and
       check-ups, each with what is due next, so nothing is forgotten;
     - its money: donations and funds received, money disbursed, expenses,
       with receipts, and its balance;
     - its weekly report to PFA headquarters (lib/unit-report.js).

   Who may do what. Each person has their own login (Firebase Auth, the same
   project as the panel) with two custom claims: unit (the unit's slug) and
   unitRole:
     lead     everything, and the team, the unit's details and the report
     staff    keeps the registers: intakes, animals, care and money
     viewer   reads, never writes
   A unit account never carries the panel's admin claim, so it can never open
   the HQ panel; an HQ administrator with "Unit portals" may look into any
   unit, read only.

   Where it lives. Firestore, read and written only by the server (the rules
   refuse every browser): pfaUnits/{unit}, and under it members, intake,
   animals, care, ledger, photos, reports, counters and log. Photographs go
   to the project's private Storage bucket (lib/file-store.js).

   Nothing is ever deleted (the project's rule): a record is closed or
   archived, a money entry is voided with its reason, a person is switched
   off, and every change is written to the unit's log. */

const crypto = require('crypto');

const ROOT = 'pfaUnits';
const ROLES = ['lead', 'staff', 'viewer'];
const ROLE_LABEL = { lead: 'Unit lead', staff: 'Staff', viewer: 'Read only', hq: 'PFA headquarters' };

const SPECIES = ['dog', 'cat', 'cow', 'buffalo', 'bull', 'calf', 'donkey', 'horse', 'goat', 'pig', 'camel', 'monkey', 'bird', 'snake', 'turtle', 'other wildlife', 'other'];
const SEX = ['male', 'female', 'unknown'];
const AGE = ['baby', 'young', 'adult', 'old', 'unknown'];
const REASONS = {
  'injured': 'Injured', 'sick': 'Sick', 'trapped': 'Trapped or stuck', 'accident': 'Road accident', 'cruelty': 'Cruelty case',
  'abc': 'Sterilisation (ABC, Animal Birth Control) capture', 'orphan': 'Orphaned or abandoned young', 'surrender': 'Surrendered by owner',
  'seized': 'Seized (police or court)', 'wildlife': 'Wildlife rescue', 'other': 'Other'
};
const VIA = { phone: 'Phone call', walkin: 'Walk-in', helpline: 'Helpline', police: 'Police', social: 'Social media', team: 'Found by our team', other: 'Other' };
const STATUS = {
  'in-care': 'In care', 'foster': 'With a foster', 'released': 'Released', 'adopted': 'Adopted', 'returned': 'Returned to owner',
  'transferred': 'Transferred', 'died': 'Died', 'euthanised': 'Put to sleep by a vet'
};
const OPEN_STATUS = new Set(['in-care', 'foster']);
const CARE = {
  treatment: 'Treatment', vaccination: 'Vaccination', deworming: 'Deworming', sterilisation: 'Sterilisation (ABC)', checkup: 'Check-up', surgery: 'Surgery', note: 'Note'
};
const MONEY = { donation: 'Donation received', 'funds-in': 'Funds received', disbursed: 'Money disbursed', expense: 'Expense' };
const MONEY_IN = new Set(['donation', 'funds-in']);
const MODES = { cash: 'Cash', upi: 'UPI (Unified Payments Interface)', bank: 'Bank transfer', cheque: 'Cheque', card: 'Card', other: 'Other' };
const CATEGORIES = {
  food: 'Food', medicine: 'Medicines', vet: 'Vet fees', sterilisation: 'Sterilisation (ABC)', transport: 'Transport and ambulance',
  shelter: 'Shelter upkeep and rent', staff: 'Staff and helpers', equipment: 'Equipment', utilities: 'Electricity and water', other: 'Other'
};

const DASHES = /[‒–—―−⸺⸻﹘﹣－]/g;
function clean(v, max) {
  return String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(DASHES, '-')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max || 200);
}
const oneLine = (v, max) => clean(v, max).replace(/\s+/g, ' ');
const pick = (v, list, dflt) => (Array.isArray(list) ? list.includes(v) : Object.prototype.hasOwnProperty.call(list, v)) ? v : dflt;
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/;
const PHONE = (v) => { const d = String(v || '').replace(/[^\d+]/g, ''); return /^\+?\d{8,14}$/.test(d) ? d : ''; };

/* a date (YYYY-MM-DD) or a time (ISO), never in the future by more than a day */
function isoDay(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').trim());
  if (!m) return '';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && +m[1] >= 2000 ? `${m[1]}-${m[2]}-${m[3]}` : '';
}
function isoTime(v, nowMs) {
  const t = Date.parse(String(v || ''));
  if (!Number.isFinite(t)) return '';
  if (t > (nowMs || Date.now()) + 864e5 || t < Date.UTC(2000, 0, 1)) return '';
  return new Date(t).toISOString();
}
/* rupees as typed ("2500", "2500.50", "₹ 2500") into paise; never a comma-grouped figure */
function paise(v) {
  const s = String(v == null ? '' : v).replace(/[₹\s]/g, '').replace(/^Rs\.?/i, '');
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) return null;
  const [r, p = ''] = s.split('.');
  const n = Number(r) * 100 + Number((p + '00').slice(0, 2));
  return n > 0 ? n : null;
}
const rupees = (p) => { const n = Number(p) || 0; return n % 100 ? (n / 100).toFixed(2) : String(Math.round(n / 100)); };
function coord(v, min, max) { const n = Number(v); return Number.isFinite(n) && n >= min && n <= max ? Math.round(n * 1e6) / 1e6 : null; }

/* ---- the unit ----------------------------------------------------------- */

function slugOf(v) { return String(v || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40); }

/* three letters for a unit's record numbers: KHA for Khamgaon */
function codeFor(slug, taken) {
  const letters = String(slug).replace(/[^a-z]/g, '').toUpperCase() || 'UNT';
  const tries = [letters.slice(0, 3), letters[0] + letters.slice(-2), letters.slice(0, 2) + letters.slice(-1)];
  for (let i = 0; i < letters.length && tries.length < 30; i++) tries.push(letters.slice(0, 2) + letters[i]);
  for (const t of tries) if (t.length === 3 && !taken.has(t)) return t;
  for (let n = 1; n < 100; n++) { const t = letters.slice(0, 1) + String(n).padStart(2, '0'); if (!taken.has(t)) return t; }
  return crypto.randomBytes(2).toString('hex').toUpperCase().slice(0, 3);
}

function unitRef(db, slug) { return db.collection(ROOT).doc(slug); }

async function getUnit(db, slug) {
  if (!slug) return null;
  const snap = await unitRef(db, slug).get();
  return snap.exists ? Object.assign({ slug }, snap.data() || {}) : null;
}

async function listUnits(db) {
  const snap = await db.collection(ROOT).get();
  return snap.docs.map((d) => Object.assign({ slug: d.id }, d.data() || {})).sort((a, b) => String(a.city || a.name).localeCompare(String(b.city || b.name)));
}

function checkUnit(body) {
  const b = body || {};
  const city = oneLine(b.city, 60);
  const name = oneLine(b.name, 80) || (city ? `PFA ${city}` : '');
  const slug = slugOf(b.slug || city || name);
  const rep = { name: oneLine(b.repName, 80), email: oneLine(b.repEmail, 254).toLowerCase(), phone: PHONE(b.repPhone) };
  if (!slug || slug.length < 2) return { ok: false, message: 'Give the unit a town or city.' };
  if (!name) return { ok: false, message: 'Give the unit a name.' };
  if (!rep.name) return { ok: false, message: 'Name the unit’s authorised representative.' };
  if (!EMAIL.test(rep.email)) return { ok: false, message: 'Enter the representative’s email address: their login setup goes there.' };
  return {
    ok: true, slug, name, city, state: oneLine(b.state, 40), district: oneLine(b.district, 60),
    address: clean(b.address, 300), phone: PHONE(b.phone), email: EMAIL.test(oneLine(b.email, 254)) ? oneLine(b.email, 254).toLowerCase() : '', rep
  };
}

/* ---- members ------------------------------------------------------------ */

async function members(db, slug) {
  const snap = await unitRef(db, slug).collection('members').get();
  return snap.docs.map((d) => Object.assign({ uid: d.id }, d.data() || {}))
    .sort((a, b) => (a.active === b.active ? 0 : a.active ? -1 : 1) || ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || String(a.name || a.email).localeCompare(String(b.name || b.email)));
}

/* ---- record numbers ----------------------------------------------------- */

async function nextNumber(db, slug, key, width) {
  const ref = unitRef(db, slug).collection('counters').doc(key);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const n = (snap.exists ? Number((snap.data() || {}).n) || 0 : 0) + 1;
    tx.set(ref, { n }, { merge: true });
    return String(n).padStart(width || 4, '0');
  });
}

/* ---- the log ------------------------------------------------------------ */

async function log(db, slug, who, action, subject, detail, nowMs) {
  const at = new Date(nowMs || Date.now()).toISOString();
  const id = `${at.replace(/[^0-9]/g, '').slice(0, 17)}-${crypto.randomBytes(3).toString('hex')}`;
  try {
    await unitRef(db, slug).collection('log').doc(id).set({
      at, action, subject: oneLine(subject, 80), detail: oneLine(detail, 300),
      by: who ? { uid: who.uid || '', email: who.email || '', name: who.name || '', role: who.role || '' } : null
    });
  } catch (error) { console.warn('unit log not written', slug, action, error && error.message); }
}

const byOf = (who) => ({ uid: who.uid || '', email: who.email || '', name: who.name || '' });

/* ---- intake ------------------------------------------------------------- */

function checkPlace(p) {
  const x = p || {};
  const place = {
    text: clean(x.text, 300), landmark: oneLine(x.landmark, 120), pincode: /^\d{6}$/.test(String(x.pincode || '')) ? String(x.pincode) : '',
    city: oneLine(x.city, 60), district: oneLine(x.district, 60), state: oneLine(x.state, 40),
    lat: coord(x.lat, -90, 90), lng: coord(x.lng, -180, 180), source: pick(x.source, ['photo', 'device', 'typed'], 'typed')
  };
  if (place.lat == null || place.lng == null) { place.lat = null; place.lng = null; }
  return place;
}

function checkIntake(body, nowMs) {
  const b = body || {};
  const at = isoTime(b.at, nowMs);
  if (!at) return { ok: false, message: 'Say when the animal was rescued or caught.' };
  const species = pick(String(b.species || '').toLowerCase(), SPECIES, '');
  if (!species) return { ok: false, message: 'Choose the kind of animal.' };
  const place = checkPlace(b.place);
  if (!place.text && place.lat == null) return { ok: false, message: 'Say where the animal was found: an address or a landmark, or use the photo’s location.' };
  const reason = pick(b.reason, REASONS, 'other');
  return {
    ok: true,
    at, atSource: pick(b.atSource, ['photo', 'filename', 'file', 'typed'], 'typed'),
    species, speciesOther: species === 'other' || species === 'other wildlife' ? oneLine(b.speciesOther, 60) : '',
    count: Math.max(1, Math.min(50, parseInt(b.count, 10) || 1)),
    name: oneLine(b.name, 60), sex: pick(b.sex, SEX, 'unknown'), age: pick(b.age, AGE, 'unknown'),
    colour: oneLine(b.colour, 80), marks: oneLine(b.marks, 160), condition: clean(b.condition, 600),
    reason, place,
    by: { rescuer: oneLine(b.rescuer, 80), caller: oneLine(b.caller, 80), callerPhone: PHONE(b.callerPhone), via: pick(b.via, VIA, 'phone') },
    notes: clean(b.notes, 1500),
    photos: (Array.isArray(b.photos) ? b.photos : []).map((p) => String(p || '')).filter((p) => /^PH-[A-Z0-9]{3}-\d{4}-\d{5}$/.test(p)).slice(0, 12),
    admit: b.admit !== false
  };
}

async function addIntake(db, unit, who, body, nowMs) {
  const c = checkIntake(body, nowMs);
  if (!c.ok) return c;
  const now = new Date(nowMs || Date.now()).toISOString();
  const year = c.at.slice(0, 4);
  const id = `IN-${unit.code}-${year}-${await nextNumber(db, unit.slug, `intake-${year}`, 4)}`;
  const rec = Object.assign({ id }, c, { createdAt: now, createdBy: byOf(who), updatedAt: now, animalId: '' });
  delete rec.ok; delete rec.admit;
  let animal = null;
  if (c.admit) {
    animal = await addAnimal(db, unit, who, {
      name: c.name, species: c.species, speciesOther: c.speciesOther, sex: c.sex, age: c.age, colour: c.colour, marks: c.marks,
      photos: c.photos, intakeId: id, since: c.at, status: 'in-care'
    }, nowMs, true);
    if (animal.ok) rec.animalId = animal.id;
  }
  await unitRef(db, unit.slug).collection('intake').doc(id).set(rec);
  await linkPhotos(db, unit.slug, c.photos, { kind: 'intake', id });
  await log(db, unit.slug, who, 'intake-added', id, `${c.count > 1 ? c.count + ' ' : ''}${c.species}${c.place.text ? ' from ' + c.place.text : ''}`, nowMs);
  return { ok: true, id, animalId: rec.animalId, intake: rec };
}

async function updateIntake(db, unit, who, id, body, nowMs) {
  const ref = unitRef(db, unit.slug).collection('intake').doc(String(id || ''));
  const snap = await ref.get();
  if (!snap.exists) return { ok: false, status: 404, message: 'That intake is not in this unit’s diary.' };
  const was = snap.data() || {};
  const c = checkIntake(Object.assign({}, body, { admit: false }), nowMs);
  if (!c.ok) return c;
  delete c.ok; delete c.admit;
  const now = new Date(nowMs || Date.now()).toISOString();
  await ref.set(Object.assign({}, c, { updatedAt: now, updatedBy: byOf(who) }), { merge: true });
  await linkPhotos(db, unit.slug, c.photos.filter((p) => !(was.photos || []).includes(p)), { kind: 'intake', id });
  await log(db, unit.slug, who, 'intake-changed', id, 'details edited', nowMs);
  return { ok: true, id };
}

/* ---- animals ------------------------------------------------------------ */

function checkAnimal(b) {
  const species = pick(String((b || {}).species || '').toLowerCase(), SPECIES, '');
  if (!species) return { ok: false, message: 'Choose the kind of animal.' };
  return {
    ok: true, species, speciesOther: oneLine(b.speciesOther, 60), name: oneLine(b.name, 60), sex: pick(b.sex, SEX, 'unknown'), age: pick(b.age, AGE, 'unknown'),
    colour: oneLine(b.colour, 80), marks: oneLine(b.marks, 160), breed: oneLine(b.breed, 60), tag: oneLine(b.tag, 80), notes: clean(b.notes, 1500)
  };
}

async function addAnimal(db, unit, who, body, nowMs, fromIntake) {
  const c = checkAnimal(body);
  if (!c.ok) return c;
  const now = new Date(nowMs || Date.now()).toISOString();
  const id = `AN-${unit.code}-${await nextNumber(db, unit.slug, 'animal', 5)}`;
  delete c.ok;
  const rec = Object.assign({ id }, c, {
    status: 'in-care', statusAt: body.since || now, statusNote: '', since: body.since || now,
    intakeIds: body.intakeId ? [body.intakeId] : [], photos: (body.photos || []).slice(0, 12),
    sterilised: false, sterilisedOn: '', outcome: null, lastCareAt: '', createdAt: now, createdBy: byOf(who), updatedAt: now
  });
  await unitRef(db, unit.slug).collection('animals').doc(id).set(rec);
  await linkPhotos(db, unit.slug, rec.photos, { kind: 'animal', id });
  if (!fromIntake) await log(db, unit.slug, who, 'animal-added', id, c.name || c.species, nowMs);
  return { ok: true, id, animal: rec };
}

async function updateAnimal(db, unit, who, id, body, nowMs) {
  const ref = unitRef(db, unit.slug).collection('animals').doc(String(id || ''));
  const snap = await ref.get();
  if (!snap.exists) return { ok: false, status: 404, message: 'That animal is not in this unit’s register.' };
  const c = checkAnimal(body);
  if (!c.ok) return c;
  delete c.ok;
  const was = snap.data() || {};
  const photos = (Array.isArray(body.photos) ? body.photos : was.photos || []).map(String).filter((p) => /^PH-/.test(p)).slice(0, 24);
  await ref.set(Object.assign(c, { photos, updatedAt: new Date(nowMs || Date.now()).toISOString(), updatedBy: byOf(who) }), { merge: true });
  await linkPhotos(db, unit.slug, photos.filter((p) => !(was.photos || []).includes(p)), { kind: 'animal', id });
  await log(db, unit.slug, who, 'animal-changed', id, 'details edited', nowMs);
  return { ok: true, id };
}

/* An animal's outcome: what became of it. */
async function setStatus(db, unit, who, id, body, nowMs) {
  const ref = unitRef(db, unit.slug).collection('animals').doc(String(id || ''));
  const snap = await ref.get();
  if (!snap.exists) return { ok: false, status: 404, message: 'That animal is not in this unit’s register.' };
  const b = body || {};
  const status = pick(b.status, STATUS, '');
  if (!status) return { ok: false, message: 'Choose what has happened to the animal.' };
  const on = isoDay(b.on) || new Date(nowMs || Date.now()).toISOString().slice(0, 10);
  const outcome = { on, note: clean(b.note, 600) };
  if (status === 'adopted' || status === 'foster' || status === 'returned') {
    outcome.person = { name: oneLine(b.personName, 80), phone: PHONE(b.personPhone), address: clean(b.personAddress, 300) };
    if (!outcome.person.name || !outcome.person.phone) return { ok: false, message: `Give the ${status === 'foster' ? 'foster’s' : status === 'returned' ? 'owner’s' : 'adopter’s'} name and phone number, so the unit can follow up.` };
  }
  if (status === 'released') outcome.place = oneLine(b.place, 200);
  if (status === 'transferred') { outcome.to = oneLine(b.to, 120); if (!outcome.to) return { ok: false, message: 'Say where the animal was transferred to.' }; }
  if (status === 'died' || status === 'euthanised') outcome.cause = oneLine(b.cause, 200);
  const now = new Date(nowMs || Date.now()).toISOString();
  await ref.set({ status, statusAt: `${on}T12:00:00.000Z`, statusNote: outcome.note, outcome, updatedAt: now, updatedBy: byOf(who) }, { merge: true });
  /* an adoption or a foster is followed up after a week */
  if ((status === 'adopted' || status === 'foster') && b.followUp !== false) {
    const due = new Date(Date.parse(`${on}T00:00:00Z`) + 7 * 864e5).toISOString().slice(0, 10);
    await addCare(db, unit, who, { animalId: id, kind: 'note', date: on, given: `${STATUS[status]}: ${outcome.person.name}`, nextDue: due, nextWhat: `Check on the animal with ${outcome.person.name}` }, nowMs, true);
  }
  await log(db, unit.slug, who, 'animal-status', id, `${STATUS[status]}${outcome.note ? ': ' + outcome.note : ''}`, nowMs);
  return { ok: true, id, status };
}

/* ---- care --------------------------------------------------------------- */

function checkCare(b) {
  const x = b || {};
  const kind = pick(x.kind, CARE, '');
  if (!kind) return { ok: false, message: 'Choose what was done.' };
  const date = isoDay(x.date);
  if (!date) return { ok: false, message: 'Give the date.' };
  const nextDue = isoDay(x.nextDue);
  if (nextDue && nextDue < date) return { ok: false, message: 'The next due date is before this one.' };
  const cost = x.cost === '' || x.cost == null ? 0 : paise(x.cost);
  if (cost === null) return { ok: false, message: 'Write the cost in rupees, like 450 or 450.50.' };
  const c = {
    ok: true, animalId: String(x.animalId || ''), kind, date, vet: oneLine(x.vet, 80), diagnosis: clean(x.diagnosis, 600), given: clean(x.given, 600),
    vaccine: oneLine(x.vaccine, 80), batch: oneLine(x.batch, 40), cost, nextDue, nextWhat: oneLine(x.nextWhat, 160)
  };
  if (kind === 'vaccination' && !c.vaccine) return { ok: false, message: 'Name the vaccine (for example, anti-rabies).' };
  if (!c.given && !c.diagnosis && !c.vaccine && kind !== 'sterilisation') return { ok: false, message: 'Say what was done.' };
  return c;
}

async function addCare(db, unit, who, body, nowMs, quiet) {
  const c = checkCare(body);
  if (!c.ok) return c;
  const aRef = unitRef(db, unit.slug).collection('animals').doc(c.animalId);
  const aSnap = await aRef.get();
  if (!aSnap.exists) return { ok: false, status: 404, message: 'Choose an animal in this unit’s register.' };
  delete c.ok;
  const now = new Date(nowMs || Date.now()).toISOString();
  const id = `CR-${unit.code}-${c.date.slice(0, 4)}-${await nextNumber(db, unit.slug, `care-${c.date.slice(0, 4)}`, 5)}`;
  const rec = Object.assign({ id }, c, { followDone: false, createdAt: now, createdBy: byOf(who) });
  await unitRef(db, unit.slug).collection('care').doc(id).set(rec);
  const a = aSnap.data() || {};
  const patch = { lastCareAt: c.date > String(a.lastCareAt || '') ? c.date : a.lastCareAt || c.date, updatedAt: now };
  if (c.kind === 'sterilisation') { patch.sterilised = true; patch.sterilisedOn = c.date; }
  await aRef.set(patch, { merge: true });
  /* the follow-up this one was answering, if any, is done */
  if (body && body.answers) await completeFollowUp(db, unit, who, body.answers, { note: `Done: ${id}` }, nowMs, true);
  if (!quiet) await log(db, unit.slug, who, 'care-added', id, `${CARE[c.kind]} for ${c.animalId}${c.nextDue ? ', next due ' + c.nextDue : ''}`, nowMs);
  return { ok: true, id, care: rec };
}

async function completeFollowUp(db, unit, who, id, body, nowMs, quiet) {
  const ref = unitRef(db, unit.slug).collection('care').doc(String(id || ''));
  const snap = await ref.get();
  if (!snap.exists) return { ok: false, status: 404, message: 'That follow-up is not in this unit’s register.' };
  const b = body || {};
  const now = new Date(nowMs || Date.now()).toISOString();
  if (b.moveTo) {
    const to = isoDay(b.moveTo);
    if (!to) return { ok: false, message: 'Give the new date.' };
    await ref.set({ nextDue: to, movedAt: now, movedBy: byOf(who) }, { merge: true });
    if (!quiet) await log(db, unit.slug, who, 'follow-up-moved', id, `to ${to}`, nowMs);
    return { ok: true, id, nextDue: to };
  }
  await ref.set({ followDone: true, followDoneAt: now, followDoneBy: byOf(who), followNote: oneLine(b.note, 300) }, { merge: true });
  if (!quiet) await log(db, unit.slug, who, 'follow-up-done', id, oneLine(b.note, 120), nowMs);
  return { ok: true, id };
}

/* ---- money -------------------------------------------------------------- */

function checkMoney(b) {
  const x = b || {};
  const kind = pick(x.kind, MONEY, '');
  if (!kind) return { ok: false, message: 'Choose donation, funds received, money disbursed or expense.' };
  const date = isoDay(x.date);
  if (!date) return { ok: false, message: 'Give the date.' };
  const amount = paise(x.amount);
  if (!amount) return { ok: false, message: 'Write the amount in rupees, like 2500 or 2500.50 (no commas).' };
  const party = oneLine(x.party, 120);
  if (!party) return { ok: false, message: MONEY_IN.has(kind) ? 'Say who it came from.' : 'Say who was paid.' };
  return {
    ok: true, kind, date, amount, party, partyPhone: PHONE(x.partyPhone), partyPan: /^[A-Z]{5}\d{4}[A-Z]$/.test(String(x.partyPan || '').toUpperCase()) ? String(x.partyPan).toUpperCase() : '',
    mode: pick(x.mode, MODES, 'other'), reference: oneLine(x.reference, 80),
    category: kind === 'expense' || kind === 'disbursed' ? pick(x.category, CATEGORIES, 'other') : '',
    purpose: clean(x.purpose, 400), animalId: /^AN-[A-Z0-9]{3}-\d{5}$/.test(String(x.animalId || '')) ? String(x.animalId) : '',
    photos: (Array.isArray(x.photos) ? x.photos : []).map(String).filter((p) => /^PH-/.test(p)).slice(0, 6)
  };
}

async function addMoney(db, unit, who, body, nowMs) {
  const c = checkMoney(body);
  if (!c.ok) return c;
  delete c.ok;
  const now = new Date(nowMs || Date.now()).toISOString();
  const year = c.date.slice(0, 4);
  const id = `TX-${unit.code}-${year}-${await nextNumber(db, unit.slug, `money-${year}`, 4)}`;
  /* a donation gets the unit's own receipt number, for the donor */
  const receiptNo = c.kind === 'donation' ? `RC-${unit.code}-${year}-${await nextNumber(db, unit.slug, `receipt-${year}`, 4)}` : '';
  const rec = Object.assign({ id, receiptNo }, c, { voided: null, createdAt: now, createdBy: byOf(who) });
  await unitRef(db, unit.slug).collection('ledger').doc(id).set(rec);
  await linkPhotos(db, unit.slug, c.photos, { kind: 'money', id });
  await log(db, unit.slug, who, 'money-added', id, `${MONEY[c.kind]} Rs ${rupees(c.amount)} ${MONEY_IN.has(c.kind) ? 'from' : 'to'} ${c.party}`, nowMs);
  return { ok: true, id, receiptNo, entry: rec };
}

/* Never deleted: a wrong entry is voided, with its reason, by the lead. */
async function voidMoney(db, unit, who, id, reason, nowMs) {
  const ref = unitRef(db, unit.slug).collection('ledger').doc(String(id || ''));
  const snap = await ref.get();
  if (!snap.exists) return { ok: false, status: 404, message: 'That entry is not in this unit’s books.' };
  if ((snap.data() || {}).voided) return { ok: false, message: 'That entry is already voided.' };
  const why = oneLine(reason, 200);
  if (why.length < 4) return { ok: false, message: 'Say why it is being voided.' };
  await ref.set({ voided: { at: new Date(nowMs || Date.now()).toISOString(), by: byOf(who), reason: why } }, { merge: true });
  await log(db, unit.slug, who, 'money-voided', id, why, nowMs);
  return { ok: true, id };
}

function totals(entries, from, to) {
  const t = { donation: 0, 'funds-in': 0, disbursed: 0, expense: 0, received: 0, spent: 0, balance: 0, count: 0, byCategory: {} };
  for (const e of entries) {
    if (e.voided) continue;
    if (from && e.date < from) continue;
    if (to && e.date > to) continue;
    t[e.kind] += e.amount; t.count += 1;
    if (MONEY_IN.has(e.kind)) t.received += e.amount;
    else { t.spent += e.amount; if (e.category) t.byCategory[e.category] = (t.byCategory[e.category] || 0) + e.amount; }
  }
  t.balance = t.received - t.spent;
  return t;
}

/* ---- photographs --------------------------------------------------------- */

const PHOTO_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const PHOTO_MAX = 3 * 1024 * 1024;

function checkMeta(m) {
  const x = m || {};
  return {
    takenAt: isoTime(x.takenAt) || '', source: pick(x.source, ['exif', 'xmp', 'filename', 'file', 'none'], 'none'),
    lat: coord(x.lat, -90, 90), lng: coord(x.lng, -180, 180), altitude: Number.isFinite(Number(x.altitude)) ? Math.round(Number(x.altitude)) : null,
    make: oneLine(x.make, 40), model: oneLine(x.model, 60), description: oneLine(x.description, 300), originalName: oneLine(x.originalName, 120),
    width: Math.max(0, parseInt(x.width, 10) || 0), height: Math.max(0, parseInt(x.height, 10) || 0)
  };
}

let FILES = require('./file-store');

async function addPhoto(db, unit, who, body, nowMs) {
  const b = body || {};
  const type = String(b.type || '').toLowerCase();
  if (!PHOTO_TYPES[type]) return { ok: false, message: 'Photographs can be JPG, PNG or WebP.' };
  const m = /^data:image\/[a-z]+;base64,([A-Za-z0-9+/=]+)$/.exec(String(b.data || ''));
  const bytes = m ? Buffer.from(m[1], 'base64') : null;
  if (!bytes || !bytes.length) return { ok: false, message: 'The photograph did not arrive. Try again.' };
  if (bytes.length > PHOTO_MAX) return { ok: false, message: 'That photograph is too large even after shrinking. Try another.' };
  const sniff = bytes.slice(0, 12).toString('hex');
  const real = /^ffd8ff/.test(sniff) ? 'image/jpeg' : /^89504e47/.test(sniff) ? 'image/png' : /^52494646.{8}57454250/.test(sniff) ? 'image/webp' : '';
  if (real !== type) return { ok: false, message: 'That file is not the picture it says it is.' };
  const now = new Date(nowMs || Date.now());
  const year = now.toISOString().slice(0, 4);
  const id = `PH-${unit.code}-${year}-${await nextNumber(db, unit.slug, `photo-${year}`, 5)}`;
  const file = await FILES.put(`units/${unit.slug}/photos/${id}.${PHOTO_TYPES[type]}`, bytes, type);
  const rec = { id, type, size: bytes.length, file, meta: checkMeta(b.meta), for: null, at: now.toISOString(), by: byOf(who) };
  await unitRef(db, unit.slug).collection('photos').doc(id).set(rec);
  return { ok: true, id, meta: rec.meta };
}

async function linkPhotos(db, slug, ids, target) {
  for (const id of ids || []) {
    try {
      const ref = unitRef(db, slug).collection('photos').doc(id);
      const snap = await ref.get();
      if (snap.exists && !(snap.data() || {}).for) await ref.set({ for: target }, { merge: true });
    } catch (_) { /* the record keeps the id either way */ }
  }
}

async function photoBytes(db, slug, id) {
  const snap = await unitRef(db, slug).collection('photos').doc(String(id || '')).get();
  if (!snap.exists) return null;
  const p = snap.data() || {};
  const bytes = await FILES.read(p.file || {});
  return bytes ? { bytes, type: p.type || 'image/jpeg', meta: p.meta || {} } : null;
}

/* ---- reading -------------------------------------------------------------- */

async function all(db, slug, name) {
  const snap = await unitRef(db, slug).collection(name).get();
  return snap.docs.map((d) => Object.assign({ id: d.id }, d.data() || {}));
}

/* the day in India */
function istDay(ms) { return new Date((ms || Date.now()) + 5.5 * 3600e3).toISOString().slice(0, 10); }

function followUps(care, animals, todayIso) {
  const byId = new Map(animals.map((a) => [a.id, a]));
  return care.filter((c) => c.nextDue && !c.followDone && byId.has(c.animalId))
    .map((c) => {
      const a = byId.get(c.animalId);
      return {
        id: c.id, animalId: c.animalId, animal: a.name || `${a.species} ${a.id}`, species: a.species, status: a.status,
        due: c.nextDue, what: c.nextWhat || (c.kind === 'vaccination' ? `${c.vaccine} booster` : `Follow up: ${CARE[c.kind]}`),
        overdue: c.nextDue < todayIso, today: c.nextDue === todayIso
      };
    })
    .sort((x, y) => x.due.localeCompare(y.due));
}

async function dashboard(db, unit, nowMs) {
  const today = istDay(nowMs);
  const weekAgo = istDay((nowMs || Date.now()) - 6 * 864e5);
  const monthStart = today.slice(0, 8) + '01';
  const [intake, animals, care, ledger] = await Promise.all(['intake', 'animals', 'care', 'ledger'].map((n) => all(db, unit.slug, n)));
  const fu = followUps(care, animals, today);
  const inCare = animals.filter((a) => OPEN_STATUS.has(a.status));
  /* in care with no care written for ten days: worth a look */
  const quiet = inCare.filter((a) => !a.lastCareAt || a.lastCareAt < istDay((nowMs || Date.now()) - 10 * 864e5)).length;
  return {
    today,
    counts: {
      inCare: inCare.length, intakesWeek: intake.filter((i) => istDay(Date.parse(i.at)) >= weekAgo).length,
      overdue: fu.filter((f) => f.overdue).length, dueToday: fu.filter((f) => f.today).length, quiet,
      sterilisedYear: animals.filter((a) => a.sterilised && String(a.sterilisedOn).slice(0, 4) === today.slice(0, 4)).length
    },
    money: totals(ledger, monthStart, today),
    followUps: fu.filter((f) => f.due <= istDay((nowMs || Date.now()) + 7 * 864e5)).slice(0, 30),
    recent: intake.sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 5)
      .map((i) => ({ id: i.id, at: i.at, species: i.species, count: i.count, reason: i.reason, place: i.place && (i.place.landmark || i.place.text || i.place.city), animalId: i.animalId }))
  };
}

module.exports = {
  ROOT, ROLES, ROLE_LABEL, SPECIES, SEX, AGE, REASONS, VIA, STATUS, OPEN_STATUS, CARE, MONEY, MONEY_IN, MODES, CATEGORIES,
  clean, oneLine, paise, rupees, isoDay, isoTime, istDay, slugOf, codeFor, EMAIL, PHONE,
  unitRef, getUnit, listUnits, checkUnit, members, nextNumber, log,
  checkIntake, addIntake, updateIntake, checkAnimal, addAnimal, updateAnimal, setStatus,
  checkCare, addCare, completeFollowUp, checkMoney, addMoney, voidMoney, totals,
  addPhoto, linkPhotos, photoBytes, checkMeta, all, followUps, dashboard,
  _setFiles(f) { FILES = f || require('./file-store'); }
};
