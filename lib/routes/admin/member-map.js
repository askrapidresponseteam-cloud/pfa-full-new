/* GET /api/admin/member-map
     -> { ok, total, placed, thisMonth, lastMonth, months: [{ month, n }],
          states: [{ state, n }], districts: [{ state, district, n }],
          points: [{ at: [lat, lng], n, state, district }] }

   The Member map (owner, 23 Dec 2026: "can you build a member map. that
   gives a count of members. and by state and dist if possible.. you built it
   for rapid-response.in"). Members counted once each, as the People
   directory joins them (lib/people-directory.js: everyone with a membership
   form that was not declined), by the state and district they gave, and
   placed on the map by their PIN code (lib/pin-places.js), or the middle of
   their district when no PIN is known. Counts only: no name, number or
   address leaves this route. Under Members, so it needs Members. */

'use strict';

const { requireAdmin } = require('../../admin-auth');
const { getDb } = require('../../firebase');
const D = require('../../people-directory');
const PLACES = require('../../pin-places');

const IST_MS = 330 * 60000;
const monthOf = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 7);

function sendJson(response, status, payload) {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.end(JSON.stringify(payload));
}

/* the people with a membership, shaped into counts (pure, tested) */
function countsOf(people, nowMs) {
  const members = (people || []).filter((p) => (p.categories || []).includes('member'));
  const states = new Map();
  const districts = new Map();
  const points = new Map();
  const months = new Map();
  let placed = 0;
  members.forEach((p) => {
    const state = String(p.state || '').trim() || 'State not given';
    const district = String(p.district || '').trim() || 'District not given';
    states.set(state, (states.get(state) || 0) + 1);
    const dk = `${state}|${district}`;
    districts.set(dk, (districts.get(dk) || 0) + 1);
    const place = PLACES.placeOf({ pin: p.pin, state: p.state, district: p.district });
    if (place && Array.isArray(place.at)) {
      placed += 1;
      /* a few hundred metres apart are one dot, so no dot is a home */
      const lat = Math.round(Number(place.at[0]) * 20) / 20;
      const lng = Math.round(Number(place.at[1]) * 20) / 20;
      const pk = `${lat},${lng}`;
      const was = points.get(pk) || { at: [lat, lng], n: 0, state, district };
      was.n += 1;
      points.set(pk, was);
    }
    const joined = (p.records || []).filter((r) => r.category === 'member').map((r) => Number(r.at) || 0).filter(Boolean);
    const first = joined.length ? Math.min(...joined) : Number(p.first) || 0;
    if (first) { const m = monthOf(first); months.set(m, (months.get(m) || 0) + 1); }
  });
  const now = monthOf(nowMs);
  const d = new Date(nowMs + IST_MS);
  const prev = monthOf(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 15) - IST_MS);
  const last12 = [];
  for (let i = 11; i >= 0; i -= 1) {
    const m = monthOf(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 15) - IST_MS);
    last12.push({ month: m, n: months.get(m) || 0 });
  }
  const byCount = (a, b) => b.n - a.n || String(a.state).localeCompare(String(b.state));
  return {
    total: members.length,
    placed,
    thisMonth: months.get(now) || 0,
    lastMonth: months.get(prev) || 0,
    months: last12,
    states: [...states].map(([state, n]) => ({ state, n })).sort(byCount),
    districts: [...districts].map(([k, n]) => { const [state, district] = k.split('|'); return { state, district, n }; }).sort((a, b) => b.n - a.n || a.district.localeCompare(b.district)),
    points: [...points.values()]
  };
}

module.exports = async function handler(request, response, deps) {
  const o = deps || {};
  const who = await requireAdmin(request, response, 'membership');
  if (!who) return undefined;
  if (String(request.method || 'GET').toUpperCase() !== 'GET') {
    response.setHeader('Allow', 'GET');
    return sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' });
  }
  try {
    const people = await D.read(o.getDb ? o.getDb() : getDb());
    return sendJson(response, 200, Object.assign({ ok: true, generatedAt: new Date().toISOString() }, countsOf(people, o.now ? o.now() : Date.now())));
  } catch (error) {
    console.error('member map failed', String((error && error.message) || error).slice(0, 200));
    return sendJson(response, 500, { code: 'FAILED', message: 'The members could not be counted just now. Try again in a moment.' });
  }
};
module.exports._private = { countsOf };
