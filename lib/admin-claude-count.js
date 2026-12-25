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
    if (TEST.isTest(d) || d.status === 'removed' || d.status === 'spam' || d.status === 'joined') return;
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

/* A list of forms, made here and not by the model (owner, 24 Dec 2026: "ask
   pfa costs way too much"). Asked for every member by state, it had read the
   register page by page, opened records one at a time and then typed all 67
   rows out itself. Now one lookup reads them all, the table is built by this
   code from the records, and the model only says where it goes: it costs next
   to nothing, and no row can be mistyped or left out. */
const LIST_CAP = 4000;
const TABLE_ROWS = 200;
const ROWS_FOR_MODEL = 60;
const COLUMNS = {
  reference: 'Reference', name: 'Name', kind: 'Form', status: 'Status', membership: 'Membership', district: 'District',
  state: 'State', city: 'Town', pin: 'PIN', date: 'Date', mobile: 'Mobile', email: 'Email'
};
const GROUPS = ['state', 'district', 'status', 'kind', 'membership', 'month'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const niceDay = (ms) => { const d = new Date(ms + IST_MS); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
/* what a member of the public typed, as plain words in a table cell: nothing
   in it can close the cell, make a link or be read as formatting */
const cell = (v) => short(v, 80).replace(/[\u2013\u2014]/g, '-').replace(/[|\[\]*`{}<>\\]/g, ' ').replace(/\s+/g, ' ').trim();

async function listSubmissions(db, input, nowMs) {
  const S = require('./submissions');
  const TEST = require('./test-data');
  const PEOPLE = require('./people-directory');
  const MEMBERS = require('./members');
  const FLOW = require('./case-flow');
  const i = input || {};
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  const kind = FORM_CODE.test(String(i.kind || '').toUpperCase()) ? String(i.kind).toUpperCase() : '';
  if (!kind) return { error: 'Give the form code, such as PFA-MEM.' };
  const from = iso.test(String(i.from || '')) ? Date.parse(`${i.from}T00:00:00Z`) - IST_MS : 0;
  const to = iso.test(String(i.to || '')) ? Date.parse(`${i.to}T00:00:00Z`) - IST_MS + 864e5 : nowMs + 864e5;
  if (!(to > from)) return { error: 'The first day must be on or before the last.' };
  const want = (k) => short(i[k], 60).toLowerCase();
  const wantState = want('state'); const wantDistrict = want('district'); const wantStatus = want('status');
  const snap = await db.collection('submissions').where('kind', '==', kind).limit(LIST_CAP).get();
  const rows = [];
  snap.docs.forEach((doc) => {
    const d = doc.data() || {};
    if (TEST.isTest(d) || d.status === 'removed' || d.status === 'spam' || d.status === 'joined') return;
    /* the number of members is one number, everywhere */
    if (kind === MEMBERS.KIND && !wantStatus && !MEMBERS.isMember(d)) return;
    const at = Number(d.receivedAtMs) || Date.parse(d.createdAt || '') || 0;
    if (at < from || at >= to) return;
    const f = d.fields || {};
    const e = PEOPLE.entryOf(doc.id, d) || {};
    const status = d.status || 'new';
    const r = {
      at, reference: doc.id, kind: S.KIND_LABELS[kind] || kind, status: String(FLOW.labelOf(kind, status) || status), statusKey: status,
      name: e.name || short(f.name, 80), membership: short(f.tier, 60).replace(/\s*membership$/i, ''),
      state: e.state || short(f.state, 60), district: e.district || short(f.district, 60), city: e.city || short(f.city, 60), pin: e.pin || '',
      mobile: e.mobile || '', email: e.email || '', date: at ? niceDay(at) : '', month: at ? niceDay(at).replace(/^\d+ /, '') : ''
    };
    if (wantState && r.state.toLowerCase() !== wantState) return;
    if (wantDistrict && r.district.toLowerCase() !== wantDistrict) return;
    if (wantStatus && r.statusKey !== wantStatus && r.status.toLowerCase() !== wantStatus) return;
    rows.push(r);
  });
  rows.sort((a, b) => (String(i.order) === 'oldest' ? a.at - b.at : b.at - a.at) || a.reference.localeCompare(b.reference));
  const group = GROUPS.includes(String(i.group_by || '')) ? String(i.group_by) : '';
  const asked = (Array.isArray(i.columns) ? i.columns : []).map(String).filter((c, n, all) => Object.prototype.hasOwnProperty.call(COLUMNS, c) && all.indexOf(c) === n);
  const cols = (asked.length ? asked : ['reference', 'name'].concat(kind === 'PFA-MEM' ? ['membership'] : ['status'], ['district', 'state', 'date'])).filter((c) => c !== group);
  const limit = Math.min(Math.max(parseInt(i.limit, 10) || TABLE_ROWS, 1), TABLE_ROWS);
  const shown = rows.slice(0, limit);
  const count = (key) => {
    const m = new Map();
    rows.forEach((r) => { const k = r[key] || 'Not given'; m.set(k, (m.get(k) || 0) + 1); });
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  };
  const table = (list) => [`| ${cols.map((c) => COLUMNS[c]).join(' | ')} |`, `|${cols.map(() => '---').join('|')}|`]
    .concat(list.map((r) => `| ${cols.map((c) => cell(r[c]) || 'Not given').join(' | ')} |`)).join('\n');
  let markdown = '';
  if (shown.length) {
    markdown = group
      ? count(group).map(([k, n]) => {
        const list = shown.filter((r) => (r[group] || 'Not given') === k);
        return list.length ? `### ${cell(k)} (${n})\n\n${table(list)}` : '';
      }).filter(Boolean).join('\n\n')
      : table(shown);
    if (rows.length > shown.length) markdown += `\n\nShowing ${shown.length} of ${rows.length}.`;
  }
  const data = {
    form: S.KIND_LABELS[kind] || kind, total: rows.length, inTable: shown.length, capped: snap.docs.length >= LIST_CAP,
    first: rows.length ? niceDay(Math.min(...rows.map((r) => r.at))) : '', last: rows.length ? niceDay(Math.max(...rows.map((r) => r.at))) : '',
    byStatus: Object.fromEntries(count('status').slice(0, 20)), byState: Object.fromEntries(count('state').slice(0, 40))
  };
  if (group && group !== 'status' && group !== 'state') data[`by_${group}`] = Object.fromEntries(count(group).slice(0, 40));
  if (i.read_rows === true || i.read_rows === 'true') {
    data.rows = [cols.join(' | ')].concat(shown.slice(0, ROWS_FOR_MODEL).map((r) => cols.map((c) => cell(r[c])).join(' | '))).join('\n');
    if (shown.length > ROWS_FOR_MODEL) data.rowsNote = `Only the first ${ROWS_FOR_MODEL} rows are here; the table has them all.`;
  }
  return { data, markdown };
}

module.exports = { countSubmissions, listSubmissions, COLUMNS, GROUPS };
