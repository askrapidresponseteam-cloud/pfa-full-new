/* Counts of the forms that arrived between two days, for Ask Claude
   (lib/admin-claude.js, tool count_submissions), for those whose account
   carries Submissions. Reads only; writes nothing anywhere. Test records
   (lib/test-data.js), spam and removed records are left out. */

'use strict';

const IST_MS = 330 * 60000;
const short = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
const dayOf = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);

const FORM_CODE = /^PFA-[A-Z]{1,5}$/;

/* counts of what arrived, read directly, for those with Submissions */
async function countSubmissions(db, input, nowMs) {
  const S = require('./submissions');
  const TEST = require('./test-data');
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  const today = dayOf(nowMs);
  const to = iso.test(String(input.to || '')) ? String(input.to) : today;
  const from = iso.test(String(input.from || '')) ? String(input.from) : dayOf(nowMs - 29 * 864e5);
  const fromMs = Date.parse(`${from}T00:00:00Z`) - IST_MS;
  const toMs = Date.parse(`${to}T00:00:00Z`) - IST_MS + 864e5;
  if (!(toMs > fromMs)) return { error: 'The first day must be on or before the last.' };
  const kind = FORM_CODE.test(String(input.kind || '').toUpperCase()) ? String(input.kind).toUpperCase() : '';
  const stateWanted = short(input.state, 60).toLowerCase();
  const CAP = 4000;
  const snap = await db.collection('submissions').where('receivedAtMs', '>=', fromMs).where('receivedAtMs', '<', toMs).limit(CAP).get();
  const by = { kind: {}, status: {}, state: {}, district: {}, day: {} };
  const recent = [];
  let total = 0;
  const add = (map, k) => { const key = k || 'Not given'; map[key] = (map[key] || 0) + 1; };
  snap.docs.forEach((doc) => {
    const d = doc.data() || {};
    if (TEST.isTest(d) || d.status === 'removed' || d.status === 'spam') return;
    if (kind && d.kind !== kind) return;
    const f = d.fields || {};
    const state = short(f.state || f.State || '', 60);
    if (stateWanted && state.toLowerCase() !== stateWanted) return;
    total += 1;
    add(by.kind, `${d.kind || ''} ${S.KIND_LABELS[d.kind] || d.kindLabel || ''}`.trim());
    add(by.status, d.status || 'new');
    add(by.state, state);
    add(by.district, short(f.district || f.District || '', 60) + (state ? `, ${state}` : ''));
    add(by.day, dayOf(Number(d.receivedAtMs) || 0));
    recent.push({ reference: doc.id, kind: d.kind || '', at: Number(d.receivedAtMs) || 0, status: d.status || 'new', state, district: short(f.district || '', 60) });
  });
  const top = (map, n) => Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => ({ [k]: v }));
  recent.sort((a, b) => b.at - a.at);
  return {
    from, to, kind: kind || 'every kind', state: stateWanted || 'every state', total,
    capped: snap.docs.length >= CAP,
    byKind: top(by.kind, 40), byStatus: top(by.status, 20), byState: top(by.state, 40), byDistrict: top(by.district, 30),
    byDay: Object.entries(by.day).sort().map(([k, v]) => ({ [k]: v })),
    newest: recent.slice(0, 25).map((r) => ({ reference: r.reference, day: dayOf(r.at), status: r.status, state: r.state, district: r.district }))
  };
}


module.exports = { countSubmissions };
