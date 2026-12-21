'use strict';

/* Partners, their services, where each shows, and whether a service can be
   booked right now.

   Whether a service is open is one answer, worked out in one place
   (`effective`), and asked by the website, by every booking route and by
   the panel alike, so a hidden service cannot be booked by its address:

     the partner is active                       (its master switch)
     the service is on                           (its own switch)
     the service's details are confirmed by the partner
     today is inside its availability period, if it has one
     the visitor's state is one the service covers, if it names any
     the integration is not failing              (where it is checked)

   A partner switched off keeps every booking and number it ever had; only
   new bookings stop. Switching it on again brings back exactly the
   placements that were set, because the switch never touches them. */

const M = require('./model');
const { C, text } = M;

const sid = (partnerId, serviceId) => `${partnerId}__${serviceId}`;
const PAGE = /^[a-z0-9][a-z0-9-]{0,40}$/;

function cleanPartner(input, was) {
  const p = Object.assign({}, was || {});
  const i = input || {};
  if (i.name !== undefined) p.name = text(i.name, 80);
  if (i.description !== undefined) p.description = text(i.description, 600);
  if (i.website !== undefined) p.website = /^https:\/\/[^\s]+$/.test(String(i.website || '')) ? text(i.website, 200) : '';
  if (i.logo !== undefined) p.logo = /^(img|media)\/[A-Za-z0-9._/-]+\.(png|svg|webp|jpg)$/.test(String(i.logo || '')) || /^data:image\/(png|svg\+xml|webp|jpeg);base64,[A-Za-z0-9+/=]{1,400000}$/.test(String(i.logo || '')) ? String(i.logo) : '';
  if (i.contact !== undefined) {
    const c = i.contact || {};
    p.contact = { name: text(c.name, 80), email: text(c.email, 120).toLowerCase(), phone: text(c.phone, 20) };
  }
  if (i.support !== undefined) p.support = text(i.support, 300);
  if (i.terms !== undefined) p.terms = text(i.terms, 6000);
  if (i.categories !== undefined) p.categories = (Array.isArray(i.categories) ? i.categories : String(i.categories || '').split(',')).map((x) => text(x, 40)).filter(Boolean).slice(0, 12);
  if (i.model !== undefined && M.MODELS[i.model]) p.model = i.model;
  /* its own white-labelled dashboard (lib/channel/brand.js, 21 Dec 2026) */
  if (i.brand !== undefined) p.brand = require('./brand').clean(i.brand, p.brand);
  return p;
}

function cleanService(input, was) {
  const s = Object.assign({}, was || {});
  const i = input || {};
  if (i.name !== undefined) s.name = text(i.name, 80);
  if (i.category !== undefined) s.category = text(i.category, 40);
  if (i.summary !== undefined) s.summary = text(i.summary, 400);
  if (i.priceAmount !== undefined || i.price !== undefined) {
    const amount = Number(i.priceAmount !== undefined ? i.priceAmount : (i.price || {}).amount);
    s.price = Number.isFinite(amount) && amount >= 0 && amount < 1e7 ? { amount: Math.round(amount * 100) / 100, currency: 'INR' } : null;
  }
  if (i.priceNote !== undefined) s.priceNote = text(i.priceNote, 120);
  if (i.page !== undefined) s.page = PAGE.test(String(i.page || '')) ? String(i.page) : '';
  if (i.states !== undefined) s.states = (Array.isArray(i.states) ? i.states : String(i.states || '').split(',')).map((x) => text(x, 40)).filter(Boolean).slice(0, 40);
  if (i.from !== undefined) s.from = /^\d{4}-\d{2}-\d{2}$/.test(String(i.from || '')) ? String(i.from) : '';
  if (i.to !== undefined) s.to = /^\d{4}-\d{2}-\d{2}$/.test(String(i.to || '')) ? String(i.to) : '';
  if (i.confirmed !== undefined) s.confirmed = i.confirmed === true;
  if (i.handover !== undefined) s.handover = /^https:\/\/[^\s]+$/.test(String(i.handover || '')) ? text(i.handover, 300) : '';
  if (i.shares !== undefined) s.shares = text(i.shares, 300);
  return s;
}

async function listPartners(db) {
  const snap = await db.collection(C.partners).get();
  return snap.docs.map((d) => d.data()).sort((a, b) => String(a.name).localeCompare(String(b.name)));
}
async function getPartner(db, partnerId) {
  if (!M.ID.test(String(partnerId || ''))) return null;
  const snap = await db.collection(C.partners).doc(partnerId).get();
  return snap.exists ? snap.data() : null;
}
async function listServices(db, partnerId) {
  const q = partnerId ? db.collection(C.services).where('partnerId', '==', partnerId) : db.collection(C.services);
  const snap = await q.get();
  return snap.docs.map((d) => d.data()).sort((a, b) => String(a.name).localeCompare(String(b.name)));
}
async function getService(db, partnerId, serviceId) {
  if (!M.ID.test(String(partnerId || '')) || !M.ID.test(String(serviceId || ''))) return null;
  const snap = await db.collection(C.services).doc(sid(partnerId, serviceId)).get();
  return snap.exists ? snap.data() : null;
}
async function getIntegration(db, partnerId) {
  const snap = await db.collection(C.integrations).doc(partnerId).get();
  return snap.exists ? snap.data() : { partnerId, sandbox: true, endpoints: {}, health: { state: 'unknown' } };
}
async function getPlacement(db, partnerId, serviceId) {
  const snap = await db.collection(C.placements).doc(sid(partnerId, serviceId)).get();
  const d = snap.exists ? snap.data() : {};
  const out = { partnerId, serviceId };
  for (const k of Object.keys(M.PLACEMENTS)) out[k] = d[k] !== false;
  return out;
}

/* The partner's id is given once and never changes: every referral, booking
   and number is filed under it. */
async function createPartner(db, input, now) {
  const partnerId = String((input && input.partnerId) || '').trim().toLowerCase();
  if (!M.ID.test(partnerId)) throw Object.assign(new Error('The partner ID is 2 to 31 small letters, numbers or hyphens, starting with a letter. It can never be changed.'), { code: 'BAD_ID' });
  const at = new Date(now || Date.now()).toISOString();
  const ref = db.collection(C.partners).doc(partnerId);
  const partner = Object.assign(cleanPartner(input, { model: 'reconcile', categories: [] }), { partnerId, status: 'draft', createdAt: at, updatedAt: at });
  if (!partner.name) throw Object.assign(new Error('Give the partner a name.'), { code: 'NO_NAME' });
  try { await ref.create(partner); } catch (error) {
    throw Object.assign(new Error('A partner with this ID already exists.'), { code: 'EXISTS' });
  }
  await db.collection(C.integrations).doc(partnerId).set({ partnerId, sandbox: true, endpoints: {}, health: { state: 'unknown' }, updatedAt: at });
  await db.collection(C.agreements).doc(partnerId).set({ partnerId, type: 'none', enabled: false, updatedAt: at });
  return partner;
}
async function updatePartner(db, partnerId, input, now) {
  const was = await getPartner(db, partnerId);
  if (!was) throw Object.assign(new Error('No such partner.'), { code: 'NOT_FOUND' });
  const next = Object.assign(cleanPartner(input, was), { partnerId: was.partnerId, status: was.status, createdAt: was.createdAt, updatedAt: new Date(now || Date.now()).toISOString() });
  await db.collection(C.partners).doc(partnerId).set(next);
  return next;
}

/* The master switch. Resolves to { partner, from, to }. */
async function setPartnerStatus(db, partnerId, status, reason, now) {
  if (!M.PARTNER_STATUS.includes(status) || status === 'draft') throw Object.assign(new Error('Unknown status.'), { code: 'BAD_STATUS' });
  const was = await getPartner(db, partnerId);
  if (!was) throw Object.assign(new Error('No such partner.'), { code: 'NOT_FOUND' });
  if (was.status === 'archived' && status !== 'suspended') throw Object.assign(new Error('An archived partner is first brought back as suspended.'), { code: 'ARCHIVED' });
  const at = new Date(now || Date.now()).toISOString();
  const next = Object.assign({}, was, { status, statusReason: text(reason, 300), statusAt: at, updatedAt: at });
  await db.collection(C.partners).doc(partnerId).set(next);
  return { partner: next, from: was.status, to: status };
}

async function saveService(db, partnerId, input, now) {
  const partner = await getPartner(db, partnerId);
  if (!partner) throw Object.assign(new Error('No such partner.'), { code: 'NOT_FOUND' });
  const serviceId = String((input && input.serviceId) || '').trim().toLowerCase();
  if (!M.ID.test(serviceId)) throw Object.assign(new Error('The service ID is 2 to 31 small letters, numbers or hyphens, starting with a letter.'), { code: 'BAD_ID' });
  const at = new Date(now || Date.now()).toISOString();
  const was = await getService(db, partnerId, serviceId);
  const next = Object.assign(cleanService(input, was || { active: false, confirmed: false, states: [] }), { partnerId, serviceId, active: was ? was.active === true : false, createdAt: (was && was.createdAt) || at, updatedAt: at });
  if (!next.name) throw Object.assign(new Error('Give the service a name.'), { code: 'NO_NAME' });
  await db.collection(C.services).doc(sid(partnerId, serviceId)).set(next);
  return next;
}
async function setServiceActive(db, partnerId, serviceId, active, now) {
  const was = await getService(db, partnerId, serviceId);
  if (!was) throw Object.assign(new Error('No such service.'), { code: 'NOT_FOUND' });
  const at = new Date(now || Date.now()).toISOString();
  const next = Object.assign({}, was, { active: active === true, updatedAt: at });
  await db.collection(C.services).doc(sid(partnerId, serviceId)).set(next);
  return { service: next, from: was.active === true, to: next.active };
}
async function savePlacement(db, partnerId, serviceId, input, now) {
  const was = await getPlacement(db, partnerId, serviceId);
  const next = Object.assign({}, was, { updatedAt: new Date(now || Date.now()).toISOString() });
  for (const k of Object.keys(M.PLACEMENTS)) if (input && typeof input[k] === 'boolean') next[k] = input[k];
  await db.collection(C.placements).doc(sid(partnerId, serviceId)).set(next);
  return next;
}
async function saveIntegration(db, partnerId, input, now) {
  const was = await getIntegration(db, partnerId);
  const i = input || {};
  const next = Object.assign({}, was, { partnerId, updatedAt: new Date(now || Date.now()).toISOString() });
  if (i.sandbox !== undefined) next.sandbox = i.sandbox === true;
  if (i.baseUrl !== undefined) next.baseUrl = /^https:\/\/[^\s]+$/.test(String(i.baseUrl || '')) ? text(i.baseUrl, 200).replace(/\/+$/, '') : '';
  if (i.endpoints && typeof i.endpoints === 'object') {
    next.endpoints = {};
    for (const k of ['catalogue', 'locations', 'availability', 'createBooking', 'bookingStatus', 'paymentStatus', 'fulfilmentStatus', 'refundStatus']) {
      const v = text(i.endpoints[k], 200);
      if (v && /^\/[^\s]*$/.test(v)) next.endpoints[k] = v;
    }
  }
  if (i.checkHealth !== undefined) next.checkHealth = i.checkHealth === true;
  await db.collection(C.integrations).doc(partnerId).set(next);
  return next;
}
async function noteHealth(db, partnerId, ok, message, now) {
  const was = await getIntegration(db, partnerId);
  const at = new Date(now || Date.now()).toISOString();
  const h = Object.assign({}, was.health || {});
  if (ok) Object.assign(h, { state: 'ok', lastOkAt: at, failStreak: 0, lastError: '' });
  else Object.assign(h, { state: (Number(h.failStreak) || 0) + 1 >= 3 ? 'failing' : 'degraded', failStreak: (Number(h.failStreak) || 0) + 1, lastError: text(message, 300), lastErrorAt: at });
  await db.collection(C.integrations).doc(partnerId).set(Object.assign({}, was, { health: h }));
  return h;
}
async function saveAgreement(db, partnerId, input, who, now) {
  const snap = await db.collection(C.agreements).doc(partnerId).get();
  const was = snap.exists ? snap.data() : { partnerId, type: 'none', enabled: false };
  const i = input || {};
  const next = Object.assign({}, was, { partnerId, updatedAt: new Date(now || Date.now()).toISOString() });
  if (i.type !== undefined && M.AGREEMENT_TYPES[i.type]) next.type = i.type;
  if (i.amount !== undefined) { const a = Number(i.amount); next.amount = Number.isFinite(a) && a >= 0 ? a : 0; }
  if (i.notes !== undefined) next.notes = text(i.notes, 1000);
  /* commercial terms count only once PFA has approved them, by name */
  if (i.enabled !== undefined) {
    next.enabled = i.enabled === true && next.type !== 'none';
    next.approvedBy = next.enabled ? text(who && (who.email || who.uid), 120) : '';
    next.approvedAt = next.enabled ? next.updatedAt : '';
  }
  if (next.type === 'none') next.enabled = false;
  await db.collection(C.agreements).doc(partnerId).set(next);
  return next;
}
async function getAgreement(db, partnerId) {
  const snap = await db.collection(C.agreements).doc(partnerId).get();
  return snap.exists ? snap.data() : { partnerId, type: 'none', enabled: false };
}
async function saveLocation(db, partnerId, input, now) {
  const id = String((input && input.locationId) || '').trim().toLowerCase();
  if (!M.ID.test(id)) throw Object.assign(new Error('The location ID is 2 to 31 small letters, numbers or hyphens.'), { code: 'BAD_ID' });
  const loc = { partnerId, locationId: id, name: text(input.name, 80), state: text(input.state, 40), district: text(input.district, 60), online: input.online === true, active: input.active !== false, updatedAt: new Date(now || Date.now()).toISOString() };
  await db.collection(C.locations).doc(sid(partnerId, id)).set(loc);
  return loc;
}
async function listLocations(db, partnerId) {
  const snap = await db.collection(C.locations).where('partnerId', '==', partnerId).get();
  return snap.docs.map((d) => d.data()).sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

/* Is this service open for a new booking, and if not, why not. */
function effective(partner, service, integration, context) {
  const ctx = context || {};
  const today = M.dayOf(ctx.now || Date.now());
  const reasons = [];
  if (!partner || partner.status !== 'active') reasons.push('partner');
  if (!service || service.active !== true) reasons.push('service');
  if (service && service.from && today < service.from) reasons.push('not-started');
  if (service && service.to && today > service.to) reasons.push('ended');
  if (service && Array.isArray(service.states) && service.states.length && ctx.state && !service.states.map((x) => x.toLowerCase()).includes(String(ctx.state).toLowerCase())) reasons.push('location');
  if (integration && integration.checkHealth === true && integration.health && integration.health.state === 'failing') reasons.push('integration');
  /* 20 Dec 2026 (owner): "online consult button and the whole booking flow
     should appear on the pfa site ... when it is enabled on admin side". The
     panel's switches alone decide: the partner on and the service on means
     it is on the website. Partner test mode (integration.sandbox) only marks
     the partner's own test events, and a preview link always runs against
     the mock partner; neither hides anything from visitors, and a visitor's
     journey never runs against the mock. */
  return { open: reasons.length === 0, reasons };
}

const WHY = {
  partner: 'the partner is switched off', service: 'the service is switched off', unconfirmed: 'the partner has not confirmed the service\u2019s details',
  'not-started': 'its availability period has not started', ended: 'its availability period is over', location: 'it is not offered in this state',
  integration: 'the connection to the partner is failing', sandbox: 'it is in sandbox, for PFA\u2019s trial only'
};

/* Every service with its partner and whether it is open: one read each of
   three small collections. */
async function overview(db, context) {
  /* each read inside its own async step, so one that cannot even start leaves no promise behind unanswered */
  const all = async (name) => db.collection(name).get();
  const [partners, services, iSnap, pSnap] = await Promise.all([listPartners(db), listServices(db), all(C.integrations), all(C.placements)]);
  const integ = Object.fromEntries(iSnap.docs.map((d) => [d.id, d.data()]));
  const place = Object.fromEntries(pSnap.docs.map((d) => [d.id, d.data()]));
  return services.map((service) => {
    const partner = partners.find((p) => p.partnerId === service.partnerId) || null;
    const integration = integ[service.partnerId] || { sandbox: true };
    const placement = { };
    const stored = place[sid(service.partnerId, service.serviceId)] || {};
    for (const k of Object.keys(M.PLACEMENTS)) placement[k] = stored[k] !== false;
    return { partner, service, integration, placement, state: effective(partner, service, integration, context) };
  });
}

/* What the website must hide, in the words lib/site-visibility.js already
   speaks: the pages of services that are not open (every link to one goes
   with it). `quiet` is the open ones, each with whether it is in the menus.
   Their cards on other pages need no hiding: they are in the page empty,
   and assets/partner-cards.js fills one only for an open service whose
   placement there is on. */
async function hidden(db, now) {
  const rows = await overview(db, { now });
  const pages = new Set();
  const openPages = new Set();
  for (const r of rows) {
    const page = r.service.page;
    if (!page) continue;
    if (r.state.open) openPages.add(page); else pages.add(page);
  }
  for (const p of openPages) pages.delete(p);
  const quiet = rows.filter((r) => r.state.open && r.service.page).map((r) => ({ page: r.service.page, nav: r.placement.nav, header: r.placement.header }));
  return { pages: [...pages].sort(), modules: [], quiet };
}

/* What a visitor may be told about a service: nothing internal. */
function publicService(row) {
  const { partner, service, integration } = row;
  return {
    partnerId: service.partnerId, serviceId: service.serviceId, name: service.name, category: service.category || '', summary: service.summary || '',
    price: service.price || null, priceNote: service.priceNote || '', page: service.page || '', states: service.states || [], shares: service.shares || '',
    partner: { name: partner ? partner.name : '', website: partner ? partner.website || '' : '', support: partner ? partner.support || '' : '', terms: partner ? partner.terms || '' : '', logo: partner ? partner.logo || '' : '' },
    model: (partner && partner.model) || 'reconcile', sandbox: integration && integration.sandbox === true
  };
}

/* The first partner, set up and left switched off, in sandbox, with nothing
   on the website: Conbun's online vet consultation. Its price and wording
   are placeholders until Conbun confirms them (the service is marked not
   confirmed, so it cannot go live as it is). Made once; never overwrites. */
async function seed(db, now) {
  if (await getPartner(db, 'conbun')) return false;
  await createPartner(db, {
    partnerId: 'conbun', name: 'Conbun', website: 'https://conbun.com/', model: 'reconcile', categories: ['Veterinary care'],
    description: 'Online consultations with veterinarians.',
    support: 'For help with a consultation, payment or refund, contact Conbun.',
    terms: 'Facilitated by People for Animals India. Services are provided by Conbun. PFA does not charge for this facilitation. Applicable payments are made directly to Conbun.'
  }, now);
  await saveService(db, 'conbun', {
    serviceId: 'online-vet', name: 'Online vet consultation', category: 'Veterinary care', page: 'online-vet', priceAmount: 199, priceNote: 'Per consultation, paid directly to Conbun', confirmed: false,
    summary: 'When an animal needs help, speak to a veterinarian from wherever you are, in a video consultation.',
    shares: 'Conbun receives only the animal type, the issue and the booking reference. Your contact details stay with PFA.'
  }, now);
  return true;
}

module.exports = {
  sid, cleanPartner, cleanService, listPartners, getPartner, listServices, getService, getIntegration, getPlacement, createPartner, updatePartner, setPartnerStatus,
  saveService, setServiceActive, savePlacement, saveIntegration, noteHealth, saveAgreement, getAgreement, saveLocation, listLocations, effective, WHY, overview, hidden, publicService, seed
};
