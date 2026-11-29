'use strict';

/* The unit portal's API (lib/unit-portal.js), for unit-portal.html and for
   the rescue app that will use the same calls.

   GET  /api/unit/portal?view=me              who I am, my unit, the choices
   GET  /api/unit/portal?view=dashboard       today: counts, follow-ups due
   GET  /api/unit/portal?view=intake          the diary (?q=, ?from=, ?to=)
   GET  /api/unit/portal?view=animals         the register (?status=)
   GET  /api/unit/portal?view=animal&id=      one animal, its intakes and care
   GET  /api/unit/portal?view=followups       due, overdue, upcoming
   GET  /api/unit/portal?view=money           the books (?from=, ?to=)
   GET  /api/unit/portal?view=reports         the weekly reports kept
   GET  /api/unit/portal?view=team            the team (lead)
   GET  /api/unit/portal?view=log             what was done, by whom
   GET  /api/unit/portal?view=export&what=    a register as CSV (comma-separated values, for a spreadsheet)
   POST /api/unit/portal { action, ... }      see `ACTIONS` below

   Every call needs the person's Firebase ID token (lib/unit-auth.js): a
   viewer reads, staff write, the lead also runs the team, the unit's details
   and the report. Every change is written to the unit's log. */

const { getDb } = require('../../firebase');
const UNITS = require('../../unit-portal');
const ACCOUNTS = require('../../unit-accounts');
const REPORT = require('../../unit-report');
const { requireUnit } = require('../../unit-auth');
const mail = require('../../caregiver-mail');

function sendJson(response, status, payload) {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.end(JSON.stringify(payload));
}

function readBody(request, max) {
  if (request.body && typeof request.body === 'object') return Promise.resolve(request.body);
  return new Promise((resolve) => {
    let raw = typeof request.body === 'string' ? request.body : '';
    if (raw) { try { return resolve(JSON.parse(raw)); } catch (_) { return resolve({}); } }
    let size = 0; let over = false;
    request.on('data', (chunk) => { size += chunk.length; if (size > (max || 200000)) { over = true; return; } raw += chunk; });
    request.on('end', () => { if (over) return resolve({ _tooLarge: true }); try { resolve(raw ? JSON.parse(raw) : {}); } catch (_) { resolve({}); } });
    request.on('error', () => resolve({}));
  });
}

function queryOf(request) {
  if (request.query && Object.keys(request.query).length) return request.query;
  try { return Object.fromEntries(new URL(request.url, 'http://x').searchParams); } catch (_) { return {}; }
}

const CHOICES = {
  species: UNITS.SPECIES, sex: UNITS.SEX, age: UNITS.AGE, reasons: UNITS.REASONS, via: UNITS.VIA, status: UNITS.STATUS,
  care: UNITS.CARE, money: UNITS.MONEY, modes: UNITS.MODES, categories: UNITS.CATEGORIES, roles: UNITS.ROLE_LABEL
};

/* what a person sees of the unit */
const unitOut = (u) => ({ slug: u.slug, name: u.name, city: u.city || '', state: u.state || '', district: u.district || '', code: u.code, address: u.address || '', phone: u.phone || '', email: u.email || '', status: u.status, rep: u.rep || null });

/* CSV, with every cell quoted, and amounts in plain rupees */
function csv(rows, cols) {
  const q = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
  return [cols.map((c) => q(c[0])).join(','), ...rows.map((r) => cols.map((c) => q(c[1](r))).join(','))].join('\r\n') + '\r\n';
}

async function exportCsv(db, unit, what) {
  if (what === 'intake') {
    const rows = (await UNITS.all(db, unit.slug, 'intake')).sort((a, b) => String(a.at).localeCompare(String(b.at)));
    return csv(rows, [['Number', (r) => r.id], ['When', (r) => r.at], ['Animal', (r) => r.species + (r.speciesOther ? ' (' + r.speciesOther + ')' : '')], ['How many', (r) => r.count],
      ['Sex', (r) => r.sex], ['Age', (r) => r.age], ['Colour', (r) => r.colour], ['Why', (r) => UNITS.REASONS[r.reason] || r.reason], ['Condition', (r) => r.condition],
      ['Where', (r) => (r.place || {}).text], ['Landmark', (r) => (r.place || {}).landmark], ['PIN code', (r) => (r.place || {}).pincode], ['Latitude', (r) => (r.place || {}).lat], ['Longitude', (r) => (r.place || {}).lng],
      ['Rescuer', (r) => (r.by || {}).rescuer], ['Reported by', (r) => (r.by || {}).caller], ['Their phone', (r) => (r.by || {}).callerPhone], ['Animal record', (r) => r.animalId], ['Photographs', (r) => (r.photos || []).length], ['Written by', (r) => (r.createdBy || {}).email]]);
  }
  if (what === 'animals') {
    const rows = (await UNITS.all(db, unit.slug, 'animals')).sort((a, b) => a.id.localeCompare(b.id));
    return csv(rows, [['Number', (r) => r.id], ['Name', (r) => r.name], ['Animal', (r) => r.species], ['Sex', (r) => r.sex], ['Age', (r) => r.age], ['Colour', (r) => r.colour], ['Marks', (r) => r.marks],
      ['Status', (r) => UNITS.STATUS[r.status] || r.status], ['Since', (r) => String(r.since || '').slice(0, 10)], ['Status from', (r) => String(r.statusAt || '').slice(0, 10)], ['Sterilised', (r) => (r.sterilised ? 'Yes ' + (r.sterilisedOn || '') : 'No')],
      ['Adopter or foster', (r) => (r.outcome && r.outcome.person ? r.outcome.person.name + ' ' + r.outcome.person.phone : '')], ['Note', (r) => r.statusNote]]);
  }
  if (what === 'care') {
    const rows = (await UNITS.all(db, unit.slug, 'care')).sort((a, b) => a.date.localeCompare(b.date));
    return csv(rows, [['Number', (r) => r.id], ['Date', (r) => r.date], ['Animal', (r) => r.animalId], ['What', (r) => UNITS.CARE[r.kind] || r.kind], ['Vet', (r) => r.vet], ['Diagnosis', (r) => r.diagnosis],
      ['Given or done', (r) => r.given], ['Vaccine', (r) => r.vaccine], ['Batch', (r) => r.batch], ['Cost (Rs)', (r) => (r.cost ? UNITS.rupees(r.cost) : '')], ['Next due', (r) => r.nextDue], ['Next', (r) => r.nextWhat], ['Follow-up done', (r) => (r.followDone ? 'Yes' : r.nextDue ? 'No' : '')]]);
  }
  if (what === 'money') {
    const rows = (await UNITS.all(db, unit.slug, 'ledger')).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    return csv(rows, [['Number', (r) => r.id], ['Date', (r) => r.date], ['Kind', (r) => UNITS.MONEY[r.kind]], ['In (Rs)', (r) => (UNITS.MONEY_IN.has(r.kind) && !r.voided ? UNITS.rupees(r.amount) : '')], ['Out (Rs)', (r) => (!UNITS.MONEY_IN.has(r.kind) && !r.voided ? UNITS.rupees(r.amount) : '')],
      ['From or to', (r) => r.party], ['Phone', (r) => r.partyPhone], ['PAN (Permanent Account Number)', (r) => r.partyPan], ['Mode', (r) => UNITS.MODES[r.mode] || r.mode], ['Reference', (r) => r.reference], ['Category', (r) => UNITS.CATEGORIES[r.category] || ''], ['Purpose', (r) => r.purpose],
      ['Animal', (r) => r.animalId], ['Receipt number', (r) => r.receiptNo], ['Voided', (r) => (r.voided ? 'Yes: ' + r.voided.reason : '')]]);
  }
  return null;
}

/* what each POST action needs */
const ACTIONS = {
  'intake-add': 'write', 'intake-edit': 'write', 'animal-add': 'write', 'animal-edit': 'write', 'animal-status': 'write',
  'care-add': 'write', 'followup-done': 'write', 'followup-move': 'write', 'money-add': 'write', 'photo-add': 'write',
  'money-void': 'lead', 'report-send': 'lead', 'team-add': 'lead', 'team-off': 'lead', 'team-on': 'lead', 'team-resend': 'lead', 'unit-edit': 'lead'
};

function createHandler(deps) {
  const d = deps || {};
  const db0 = d.getDb || getDb;
  const authOf = d.getAuth || (() => { getDb(); return require('firebase-admin/auth').getAuth(); });
  const now = d.now || (() => Date.now());
  const mailer = d.mail || mail;

  return async function handler(request, response) {
    let db;
    try { db = db0(); } catch (error) { return sendJson(response, 503, { code: 'NOT_CONFIGURED', message: 'The portal cannot reach its records just now.' }); }
    try {
      if (request.method === 'GET') {
        const q = queryOf(request);
        const view = String(q.view || 'me');
        /* the books are for those who keep them: staff and the lead */
        const need = view === 'team' ? 'lead' : view === 'money' || (view === 'export' && q.what === 'money') ? 'write' : 'read';
        const who = await requireUnit(request, response, need, db);
        if (!who) return undefined;
        const unit = who.unit;
        if (view === 'me') {
          return sendJson(response, 200, { ok: true, me: { uid: who.uid, email: who.email, name: who.name, role: who.role, roleLabel: UNITS.ROLE_LABEL[who.role] }, unit: unitOut(unit), choices: CHOICES, today: UNITS.istDay(now()) });
        }
        if (view === 'dashboard') {
          const dash = await UNITS.dashboard(db, unit, now());
          if (who.role === 'viewer') delete dash.money;
          return sendJson(response, 200, Object.assign({ ok: true }, dash));
        }
        if (view === 'intake') {
          let rows = await UNITS.all(db, unit.slug, 'intake');
          const from = UNITS.isoDay(q.from); const to = UNITS.isoDay(q.to); const text = String(q.q || '').trim().toLowerCase();
          if (from) rows = rows.filter((r) => UNITS.istDay(Date.parse(r.at)) >= from);
          if (to) rows = rows.filter((r) => UNITS.istDay(Date.parse(r.at)) <= to);
          if (text) rows = rows.filter((r) => JSON.stringify([r.id, r.species, r.name, r.colour, r.condition, r.place, r.by, r.notes, r.animalId]).toLowerCase().includes(text));
          rows.sort((a, b) => String(b.at).localeCompare(String(a.at)));
          return sendJson(response, 200, { ok: true, total: rows.length, rows: rows.slice(0, 300) });
        }
        if (view === 'animals') {
          let rows = await UNITS.all(db, unit.slug, 'animals');
          const st = String(q.status || 'open');
          if (st === 'open') rows = rows.filter((a) => UNITS.OPEN_STATUS.has(a.status));
          else if (UNITS.STATUS[st]) rows = rows.filter((a) => a.status === st);
          const text = String(q.q || '').trim().toLowerCase();
          if (text) rows = rows.filter((a) => JSON.stringify([a.id, a.name, a.species, a.colour, a.marks, a.tag, a.breed]).toLowerCase().includes(text));
          rows.sort((a, b) => String(b.since || '').localeCompare(String(a.since || '')));
          return sendJson(response, 200, { ok: true, total: rows.length, rows: rows.slice(0, 500) });
        }
        if (view === 'animal') {
          const snap = await UNITS.unitRef(db, unit.slug).collection('animals').doc(String(q.id || '')).get();
          if (!snap.exists) return sendJson(response, 404, { code: 'NOT_FOUND', message: 'That animal is not in this unit’s register.' });
          const a = Object.assign({ id: snap.id }, snap.data() || {});
          const [care, intake, ledger] = await Promise.all([UNITS.all(db, unit.slug, 'care'), UNITS.all(db, unit.slug, 'intake'), UNITS.all(db, unit.slug, 'ledger')]);
          return sendJson(response, 200, {
            ok: true, animal: a,
            intake: intake.filter((i) => (a.intakeIds || []).includes(i.id) || i.animalId === a.id),
            care: care.filter((c) => c.animalId === a.id).sort((x, y) => y.date.localeCompare(x.date) || y.id.localeCompare(x.id)),
            spent: ledger.filter((e) => e.animalId === a.id && !e.voided && !UNITS.MONEY_IN.has(e.kind)).reduce((n, e) => n + e.amount, 0)
          });
        }
        if (view === 'followups') {
          const [care, animals] = await Promise.all([UNITS.all(db, unit.slug, 'care'), UNITS.all(db, unit.slug, 'animals')]);
          return sendJson(response, 200, { ok: true, today: UNITS.istDay(now()), rows: UNITS.followUps(care, animals, UNITS.istDay(now())) });
        }
        if (view === 'money') {
          const rows = (await UNITS.all(db, unit.slug, 'ledger')).sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
          const today = UNITS.istDay(now());
          const from = UNITS.isoDay(q.from) || `${today.slice(0, 8)}01`; const to = UNITS.isoDay(q.to) || today;
          return sendJson(response, 200, {
            ok: true, from, to, totals: UNITS.totals(rows, from, to), year: UNITS.totals(rows, `${today.slice(0, 4)}-01-01`, today), allTime: UNITS.totals(rows, '', today),
            rows: rows.filter((r) => r.date >= from && r.date <= to).slice(0, 500)
          });
        }
        if (view === 'reports') {
          const rows = (await UNITS.all(db, unit.slug, 'reports')).sort((a, b) => String(b.week && b.week.from).localeCompare(String(a.week && a.week.from)));
          const next = REPORT.mondayOf(now() + 7 * 864e5);
          const p = await REPORT.build(db, unit, { from: UNITS.istDay(now() - 6 * 864e5), to: UNITS.istDay(now()) });
          return sendJson(response, 200, { ok: true, next: `${next} 09:00`, preview: { week: p.week, animals: REPORT.animalLines(p), money: who.role === 'viewer' ? [] : REPORT.moneyLines(p) },
            rows: rows.slice(0, 60).map((r) => ({ id: r.id, week: r.week, early: Boolean(r.early), madeAt: r.madeAt, sent: r.sent, animals: REPORT.animalLines(r), money: who.role === 'viewer' ? [] : REPORT.moneyLines(r) })) });
        }
        if (view === 'team') return sendJson(response, 200, { ok: true, team: (await UNITS.members(db, unit.slug)).map((m) => ({ uid: m.uid, email: m.email, name: m.name, role: m.role, roleLabel: UNITS.ROLE_LABEL[m.role], phone: m.phone || '', active: m.active !== false, addedAt: m.addedAt || '' })) });
        if (view === 'log') {
          const rows = (await UNITS.all(db, unit.slug, 'log')).sort((a, b) => String(b.at).localeCompare(String(a.at)));
          return sendJson(response, 200, { ok: true, rows: rows.slice(0, 300) });
        }
        if (view === 'export') {
          const body = await exportCsv(db, unit, String(q.what || ''));
          if (body == null) return sendJson(response, 400, { code: 'BAD_EXPORT', message: 'Choose intake, animals, care or money.' });
          await UNITS.log(db, unit.slug, who, 'exported', String(q.what), '', now());
          response.statusCode = 200;
          response.setHeader('Content-Type', 'text/csv; charset=utf-8');
          response.setHeader('Content-Disposition', `attachment; filename="${unit.slug}-${q.what}-${UNITS.istDay(now())}.csv"`);
          return response.end('﻿' + body);
        }
        return sendJson(response, 400, { code: 'BAD_VIEW', message: 'Unknown view.' });
      }

      if (request.method !== 'POST') {
        response.setHeader('Allow', 'GET, POST');
        return sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' });
      }
      const body = await readBody(request, 6 * 1024 * 1024);
      if (body._tooLarge) return sendJson(response, 413, { code: 'TOO_LARGE', message: 'That is too large to send. Try a smaller photograph.' });
      const action = String(body.action || '');
      const need = ACTIONS[action];
      if (!need) return sendJson(response, 400, { code: 'BAD_ACTION', message: 'Unknown action.' });
      const who = await requireUnit(request, response, need, db);
      if (!who) return undefined;
      const unit = who.unit;
      const t = now();
      let out;
      if (action === 'intake-add') out = await UNITS.addIntake(db, unit, who, body, t);
      else if (action === 'intake-edit') out = await UNITS.updateIntake(db, unit, who, body.id, body, t);
      else if (action === 'animal-add') out = await UNITS.addAnimal(db, unit, who, body, t);
      else if (action === 'animal-edit') out = await UNITS.updateAnimal(db, unit, who, body.id, body, t);
      else if (action === 'animal-status') out = await UNITS.setStatus(db, unit, who, body.id, body, t);
      else if (action === 'care-add') out = await UNITS.addCare(db, unit, who, body, t);
      else if (action === 'followup-done') out = await UNITS.completeFollowUp(db, unit, who, body.id, { note: body.note }, t);
      else if (action === 'followup-move') out = await UNITS.completeFollowUp(db, unit, who, body.id, { moveTo: body.moveTo }, t);
      else if (action === 'money-add') out = await UNITS.addMoney(db, unit, who, body, t);
      else if (action === 'money-void') out = await UNITS.voidMoney(db, unit, who, body.id, body.reason, t);
      else if (action === 'photo-add') out = await UNITS.addPhoto(db, unit, who, body, t);
      else if (action === 'report-send') {
        out = await REPORT.sendNow(db, mailer, unit, t);
        await UNITS.log(db, unit.slug, who, 'report-sent', 'weekly report', `to ${out.sent.hq.length + out.sent.money.length + out.sent.unit.length} inboxes`, t);
        out = { ok: true, sent: out.sent, mail: out.mail, message: out.mail ? 'Sent to PFA headquarters and to your unit.' : 'Kept, but this server cannot send email just now.' };
      } else if (action === 'unit-edit') {
        const patch = { address: UNITS.clean(body.address, 300), phone: UNITS.PHONE(body.phone), email: UNITS.EMAIL.test(String(body.email || '').trim()) ? String(body.email).trim().toLowerCase() : '', updatedAt: new Date(t).toISOString() };
        await UNITS.unitRef(db, unit.slug).set(patch, { merge: true });
        await UNITS.log(db, unit.slug, who, 'unit-edited', unit.name, 'contact details', t);
        out = { ok: true };
      } else if (action === 'team-add') {
        if (!UNITS.ROLES.includes(body.role)) return sendJson(response, 400, { code: 'BAD_ROLE', message: 'Choose lead, staff or read only.' });
        const auth = authOf();
        const made = await ACCOUNTS.provision(db, auth, unit, { email: body.email, name: body.name, role: body.role, phone: body.phone }, who, t);
        if (!made.ok) return sendJson(response, made.status || 400, { code: 'NOT_ADDED', message: made.message });
        const invite = await ACCOUNTS.sendSetup(db, mailer, unit, made, { nowMs: t, reason: 'invite', invitedBy: who.name || who.email });
        await UNITS.log(db, unit.slug, who, 'member-added', made.email, `${UNITS.ROLE_LABEL[made.role]}${invite.sent ? ', setup link emailed' : ', setup link not emailed'}`, t);
        out = { ok: true, uid: made.uid, invite, message: invite.sent ? `Added. ${made.email} has been emailed how to set their password.` : `Added, but the email did not go. Send ${made.email} the link below yourself.` };
      } else if (action === 'team-off' || action === 'team-on') {
        if (String(body.uid) === who.uid) return sendJson(response, 409, { code: 'SELF', message: 'You cannot switch yourself off.' });
        out = await ACCOUNTS.setActive(db, authOf(), unit, body.uid, action === 'team-on', who, t);
      } else if (action === 'team-resend') {
        const m = await UNITS.unitRef(db, unit.slug).collection('members').doc(String(body.uid || '')).get();
        if (!m.exists) return sendJson(response, 404, { code: 'NOT_FOUND', message: 'That person is not on this unit’s team.' });
        const invite = await ACCOUNTS.sendSetup(db, mailer, unit, Object.assign({ uid: m.id }, m.data() || {}), { nowMs: t, reason: 'invite', invitedBy: who.name || who.email });
        out = { ok: true, invite, message: invite.sent ? 'A new setup link has been emailed.' : 'The email did not go. Send the link below yourself.' };
      }
      if (!out || !out.ok) return sendJson(response, (out && out.status) || 422, { code: 'NOT_DONE', message: (out && out.message) || 'That did not go through.' });
      return sendJson(response, 200, out);
    } catch (error) {
      console.error('unit portal', error && error.message);
      return sendJson(response, 500, { code: 'FAILED', message: 'That could not be done just now. Try again.' });
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
module.exports._csv = csv;
