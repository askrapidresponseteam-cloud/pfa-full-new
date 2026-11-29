'use strict';

/* Each unit's weekly report to PFA headquarters, made and sent by itself
   (owner, 29 Nov 2026: "automatically generate and send a weekly report to
   PFA headquarters").

   Every Monday from 9 am in India, for the week that ended on Sunday, Monday
   to Sunday. The ten-minute worker (functions/index.js) asks every run; the
   first run after 9 am on Monday sends, and a lock on the week keeps it to
   once, whichever server or run gets there first. A run that was missed
   (the server down all Monday) sends on the next one, any day that week.

   What goes where, by the owner's standing rules:
     - PFA headquarters (the forms inbox, gandhim@...; PFA_UNIT_REPORT_INBOX
       to change it) gets ONE email for all units: each unit's animals,
       intakes, outcomes, care, sterilisations and follow-ups, and which
       units wrote nothing all week. Never a word about money.
     - The payments inboxes (and only they) get the units' money: received,
       disbursed, spent, by unit.
     - Each unit's lead, and the unit's own email, get their own unit's
       report, money included, since it is their own books.
   Every report is kept with its unit (pfaUnits/{unit}/reports/{monday}), so
   the portal and the HQ panel show them. */

const UNITS = require('./unit-portal');

const LOCKS = 'unitReportRuns';
const SEND_HOUR_IST = 9;

/* The Monday that starts the week holding `ms`, in India, as YYYY-MM-DD. */
function mondayOf(ms) {
  const ist = new Date(ms + 5.5 * 3600e3);
  const day = (ist.getUTCDay() + 6) % 7; // Monday 0
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - day)).toISOString().slice(0, 10);
}
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/* The week due to be reported at `ms`, or null before 9 am on Monday. */
function dueWeek(ms) {
  const thisMonday = mondayOf(ms);
  const ist = new Date(ms + 5.5 * 3600e3);
  const isMonday = ist.getUTCDay() === 1;
  if (isMonday && ist.getUTCHours() < SEND_HOUR_IST) return null;
  const from = addDays(thisMonday, -7);
  return { from, to: addDays(from, 6) };
}

const inWeek = (iso, w) => { const d = UNITS.istDay(Date.parse(iso)); return d >= w.from && d <= w.to; };
const dayIn = (d, w) => d >= w.from && d <= w.to;

function countBy(list, key) {
  const out = {};
  list.forEach((x) => { const k = typeof key === 'function' ? key(x) : x[key]; out[k] = (out[k] || 0) + (Number(x.count) || 1); });
  return out;
}

async function build(db, unit, week) {
  const [intake, animals, care, ledger, members] = await Promise.all([
    UNITS.all(db, unit.slug, 'intake'), UNITS.all(db, unit.slug, 'animals'), UNITS.all(db, unit.slug, 'care'), UNITS.all(db, unit.slug, 'ledger'), UNITS.members(db, unit.slug)
  ]);
  const wIntake = intake.filter((i) => inWeek(i.at, week));
  const outcomes = animals.filter((a) => a.statusAt && !UNITS.OPEN_STATUS.has(a.status) && inWeek(a.statusAt, week));
  const wCare = care.filter((c) => dayIn(c.date, week));
  const end = week.to;
  const fu = UNITS.followUps(care, animals, addDays(end, 1));
  const money = UNITS.totals(ledger, week.from, week.to);
  const year = UNITS.totals(ledger, `${end.slice(0, 4)}-01-01`, end);
  const allTime = UNITS.totals(ledger, '', end);
  return {
    unit: { slug: unit.slug, name: unit.name, city: unit.city || '', state: unit.state || '' },
    week,
    animals: {
      intakes: wIntake.reduce((n, i) => n + (Number(i.count) || 1), 0),
      bySpecies: countBy(wIntake, 'species'), byReason: countBy(wIntake, (i) => UNITS.REASONS[i.reason] || i.reason),
      outcomes: countBy(outcomes, (a) => UNITS.STATUS[a.status] || a.status),
      inCare: animals.filter((a) => UNITS.OPEN_STATUS.has(a.status)).length,
      care: countBy(wCare, (c) => UNITS.CARE[c.kind] || c.kind),
      sterilised: wCare.filter((c) => c.kind === 'sterilisation').length,
      vaccinated: wCare.filter((c) => c.kind === 'vaccination').length,
      overdue: fu.filter((f) => f.due <= end).length
    },
    money: { week: money, year, balance: allTime.balance },
    activity: {
      entries: wIntake.length + wCare.length + ledger.filter((e) => dayIn(e.date, week)).length,
      team: members.filter((m) => m.active !== false).length
    }
  };
}

/* words for the emails */
const list = (o) => Object.entries(o || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ') || 'none';
function animalLines(r) {
  const a = r.animals;
  return [
    `Intakes: ${a.intakes}${a.intakes ? ` (${list(a.bySpecies)})` : ''}`,
    a.intakes ? `Why: ${list(a.byReason)}` : '',
    `Outcomes: ${list(a.outcomes)}`,
    `In care at the end of the week: ${a.inCare}`,
    `Care given: ${list(a.care)}`,
    `Sterilised: ${a.sterilised}. Vaccinated: ${a.vaccinated}`,
    a.overdue ? `Follow-ups overdue: ${a.overdue}` : 'No follow-ups overdue'
  ].filter(Boolean);
}
function moneyLines(r) {
  const m = r.money.week; const R = UNITS.rupees;
  return [
    `Received: Rs ${R(m.received)} (donations Rs ${R(m.donation)}, funds Rs ${R(m['funds-in'])})`,
    `Disbursed: Rs ${R(m.disbursed)}. Expenses: Rs ${R(m.expense)}`,
    Object.keys(m.byCategory).length ? `Spent on: ${Object.entries(m.byCategory).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${UNITS.CATEGORIES[k] || k} Rs ${R(v)}`).join(', ')}` : '',
    `This year so far: received Rs ${R(r.money.year.received)}, spent Rs ${R(r.money.year.spent)}`,
    `Balance in the unit's books: Rs ${R(r.money.balance)}`
  ].filter(Boolean);
}

async function keep(db, unit, report, sent, nowMs) {
  await UNITS.unitRef(db, unit.slug).collection('reports').doc(report.week.from).set(Object.assign({}, report, {
    madeAt: new Date(nowMs || Date.now()).toISOString(), sent
  }), { merge: true });
}

function hqInbox() {
  const raw = String(process.env.PFA_UNIT_REPORT_INBOX || '').trim();
  const list = raw ? raw.split(',').map((s) => s.trim().toLowerCase()).filter((s) => UNITS.EMAIL.test(s)) : [];
  return list.length ? list : require('./submission-forward').formInboxes();
}

async function unitCopies(unit, report, mail) {
  const ms = await Promise.resolve(unit._members || []);
  const to = new Set();
  ms.filter((m) => m.active !== false && m.role === 'lead').forEach((m) => to.add(m.email));
  if (unit.email) to.add(unit.email);
  const out = [];
  for (const addr of to) {
    try {
      await mail.deliver({ to: addr, template: 'unit_weekly_report', payload: { scope: 'unit', unitName: unit.name, week: report.week, animals: animalLines(report), money: moneyLines(report), portalUrl: require('./unit-accounts').portalUrl() } });
      out.push(addr);
    } catch (error) { console.warn('unit report copy not sent', unit.slug, addr, error && error.message); }
  }
  return out;
}

/* Every active unit's report for `week`, kept, and sent: one email to HQ,
   one to the payments inboxes, and each unit its own. */
async function sendAll(db, mail, week, nowMs) {
  /* a unit reports from the week it was set up in: one set up after the week ended has nothing to say for it */
  const units = (await UNITS.listUnits(db)).filter((u) => u.status === 'active' && (!u.createdAt || UNITS.istDay(Date.parse(u.createdAt)) <= week.to));
  const reports = [];
  for (const u of units) {
    u._members = await UNITS.members(db, u.slug);
    reports.push({ unit: u, report: await build(db, u, week) });
  }
  const sent = { hq: [], money: [], units: 0 };
  if (!reports.length || !mail.isConfigured()) {
    for (const r of reports) await keep(db, r.unit, r.report, { hq: [], money: [], unit: [] }, nowMs);
    return { ok: true, units: reports.length, sent, mail: mail.isConfigured() };
  }
  const quiet = reports.filter((r) => !r.report.activity.entries).map((r) => r.unit.name);
  const byUnit = reports.map((r) => ({ name: r.unit.name, city: r.unit.city || '', lines: animalLines(r.report) }));
  for (const to of hqInbox()) {
    try { await mail.deliver({ to, template: 'unit_weekly_report', payload: { scope: 'hq', week, units: byUnit, quiet, portalUrl: require('./unit-accounts').portalUrl() } }); sent.hq.push(to); }
    catch (error) { console.warn('unit weekly report to HQ not sent', to, error && error.message); }
  }
  /* money: the payments inboxes only (owner, 21 Oct 2026) */
  const moneyTo = require('./submission-forward').paymentInboxes();
  const byUnitMoney = reports.map((r) => ({ name: r.unit.name, lines: moneyLines(r.report) }));
  for (const to of moneyTo) {
    try { await mail.deliver({ to, template: 'unit_weekly_money', payload: { week, units: byUnitMoney } }); sent.money.push(to); }
    catch (error) { console.warn('unit weekly money not sent', to, error && error.message); }
  }
  for (const r of reports) {
    const copies = await unitCopies(r.unit, r.report, mail);
    sent.units += copies.length ? 1 : 0;
    await keep(db, r.unit, r.report, { hq: sent.hq, money: sent.money, unit: copies }, nowMs);
  }
  return { ok: true, units: reports.length, sent };
}

/* Called by the ten-minute worker: sends the week's reports once. */
async function runIfDue(db, mail, nowMs) {
  const now = nowMs || Date.now();
  const week = dueWeek(now);
  if (!week) return { ok: true, due: false };
  const lock = db.collection(LOCKS).doc(week.from);
  try { await lock.create({ startedAt: new Date(now).toISOString(), week }); } catch (error) {
    if (error && (error.code === 6 || /already exists/i.test(String(error.message)))) return { ok: true, due: false, already: true };
    throw error;
  }
  const out = await sendAll(db, mail, week, now);
  await lock.set({ doneAt: new Date().toISOString(), result: { units: out.units, hq: out.sent.hq.length, money: out.sent.money.length, unitCopies: out.sent.units } }, { merge: true });
  return Object.assign({ due: true, week }, out);
}

/* "Send this week's report now", from the portal: the last seven days,
   to HQ and the unit. */
async function sendNow(db, mail, unit, nowMs) {
  const to = UNITS.istDay(nowMs || Date.now());
  const week = { from: addDays(to, -6), to };
  unit._members = await UNITS.members(db, unit.slug);
  const report = await build(db, unit, week);
  const sent = { hq: [], money: [], unit: [] };
  if (mail.isConfigured()) {
    for (const addr of hqInbox()) {
      try { await mail.deliver({ to: addr, template: 'unit_weekly_report', payload: { scope: 'hq', week, units: [{ name: unit.name, city: unit.city || '', lines: animalLines(report) }], quiet: [], early: true, portalUrl: require('./unit-accounts').portalUrl() } }); sent.hq.push(addr); }
      catch (error) { console.warn('unit report to HQ not sent', addr, error && error.message); }
    }
    for (const addr of require('./submission-forward').paymentInboxes()) {
      try { await mail.deliver({ to: addr, template: 'unit_weekly_money', payload: { week, units: [{ name: unit.name, lines: moneyLines(report) }], early: true } }); sent.money.push(addr); }
      catch (error) { console.warn('unit money report not sent', addr, error && error.message); }
    }
    sent.unit = await unitCopies(unit, report, mail);
  }
  await keep(db, unit, Object.assign({}, report, { early: true }), sent, nowMs);
  return { ok: true, report, sent, mail: mail.isConfigured() };
}

module.exports = { mondayOf, dueWeek, build, sendAll, runIfDue, sendNow, animalLines, moneyLines, hqInbox, LOCKS, SEND_HOUR_IST };
