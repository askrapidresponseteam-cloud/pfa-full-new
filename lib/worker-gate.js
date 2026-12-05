'use strict';

/* The ten-minute worker's gate: a catch-up job that reads a whole
   collection runs only when there is something for it to find.

   Owner, 2 Dec 2026, with the month's usage open (128000 reads in a day
   against 50000 free): "is there anyway you can optimise consumption or
   reduce bill without compromising UX even 1 bit".

   Until now every run, 144 a day, read every membership, every caregiver
   application, every internship application and every intern, to find the
   few that were waiting; on almost every run there were none. A job behind
   the gate now runs when:
     - a submission is new or was changed since the last run (two reads to
       know), or
     - its last run left work over, or
     - it has not run for its longest wait (an hour for most), so nothing
       can be missed for longer than that even if a change went unseen.
   What each job does when it runs is unchanged.

   State: counters/workerGates, one read a run, one write when a job ran. */

const DOC = ['counters', 'workerGates'];
const HOUR = 60 * 60 * 1000;

function stamp(value) {
  if (value == null) return '';
  if (typeof value.toMillis === 'function') return `t${value.toMillis()}`;
  if (value instanceof Date) return `t${value.getTime()}`;
  return `${typeof value}:${String(value)}`;
}

async function open(db, nowMs = Date.now()) {
  const ref = db.collection(DOC[0]).doc(DOC[1]);
  let state = {};
  try { const snap = await ref.get(); state = snap.exists ? (snap.data() || {}) : {}; } catch (_) { state = {}; }
  const jobs = Object.assign({}, state.jobs || {});
  let marks = null; let changed = null; let dirty = false;

  /* has any submission arrived or been changed since the marks were kept? */
  async function submissionsChanged() {
    if (changed != null) return changed;
    try {
      const [a, b] = await Promise.all([
        db.collection('submissions').orderBy('receivedAtMs', 'desc').limit(1).get(),
        db.collection('submissions').orderBy('updatedAt', 'desc').limit(1).get()
      ]);
      const top = (snap, field) => ((snap.docs || [])[0] ? `${snap.docs[0].id}|${stamp((snap.docs[0].data() || {})[field])}` : '');
      marks = { received: top(a, 'receivedAtMs'), updated: top(b, 'updatedAt') };
      const was = state.marks || {};
      changed = marks.received !== (was.received || '') || marks.updated !== (was.updated || '');
      if (changed) dirty = true;
    } catch (error) {
      /* if it cannot be told, say yes: a job that runs for nothing costs
         reads; one that does not run costs someone a wait */
      console.warn('worker gate: could not tell whether submissions changed', error && error.message);
      changed = true;
    }
    return changed;
  }

  async function due(name, everyMs, options) {
    const o = options || {};
    const j = jobs[name];
    if (!j || !Number(j.at) || j.more) return true;
    if (nowMs - Number(j.at) >= (everyMs || HOUR)) return true;
    if (o.onSubmissions && await submissionsChanged()) return true;
    return false;
  }
  function done(name, more) { jobs[name] = { at: nowMs, more: Boolean(more) }; dirty = true; }
  async function save() {
    if (!dirty) return false;
    const next = { jobs, updatedAt: new Date(nowMs).toISOString() };
    next.marks = marks || state.marks || {};
    try { await ref.set(next); return true; } catch (error) { console.warn('worker gate not saved', error && error.message); return false; }
  }
  return { due, done, save, submissionsChanged };
}

module.exports = { open, HOUR, DOC };
