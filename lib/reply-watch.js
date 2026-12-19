'use strict';

/* Watches the reading of replies, so they can never pile up unseen.

   Owner, 27 Oct 2026: "An alert if replies get stuck. If the info@ check
   fails or hasn't run for 30 minutes, you get an email and the panel shows a
   red notice. Replies can never silently pile up."

   Every reply to an email PFA sends comes to the site's own mailbox (info@)
   and is filed and sent on from there (lib/inbound-mail.js, every two
   minutes on Firebase). If that reading stops, replies wait in the mailbox
   and nobody would know. So:

   - health() says how the reading stands: 'ok', 'failing' (the mailbox could
     not be read on FAIL_RUNS runs in a row, about six minutes, so one passing
     blip is not an alert), 'stale' (not read for STALE_MINUTES), or 'off'
     (no mailbox is read on this deployment, so replies go straight to the
     person and there is nothing to watch).
   - watch() acts on it: an email to the administrators when it goes wrong,
     again every REMIND_HOURS while it stays wrong, and one when it is
     working again. It runs after every reading (which catches a failing
     mailbox) and from the ten-minute job (which catches a reading that has
     stopped running at all: a stopped job cannot report itself).
   - The panel reads health() with the reading's status and shows a red
     notice on every page while it is not 'ok' (admin.html, replyAlert).

   Who is emailed: the site's builder only, karthik.dhanya11@gmail.com
   (owner, 18 Dec 2026: "dont send this to gandhim and all. only to
   karthik.dhanya11@gmail.com"), or PFA_ALERT_EMAIL (comma separated) when
   it is set. Never the panel's administrators or the forms inbox: it is a
   technical alert, not PFA's work. lib/caregiver-mail.js deliver() refuses
   it to any other address, so a copy queued before this rule never goes.
   The alert goes through the outbound queue like every other email, so if
   mail itself is down it waits and is retried; one that waited more than
   STALE_ALERT_HOURS is not sent (a newer one says it better, and a pile of
   old ones arriving together when mail comes back is noise). The panel's
   red notice does not depend on mail at all. */

const STATE = 'replyWatch';
const STALE_MINUTES = 30;
const FAIL_RUNS = 3;
const REMIND_HOURS = 6;
const OWNER_ALERT = 'karthik.dhanya11@gmail.com';
const STALE_ALERT_HOURS = 3;

/* who a technical alert may go to, and only them */
function alertTo() {
  const named = String(process.env.PFA_ALERT_EMAIL || '').split(',').map((s) => s.trim().toLowerCase()).filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s));
  return named.length ? [...new Set(named)] : [OWNER_ALERT];
}

/* an alert that waited in the queue for hours (mail itself was down) is
   old news by the time mail works: dropped rather than sent */
function alertIsOld(payload, nowMs) {
  const p = payload || {};
  const at = msOf(p.at) || (p.kind === 'failing' ? msOf(p.lastRunAt) : 0);
  return Boolean(at) && nowMs - at > STALE_ALERT_HOURS * 3600000;
}

function configured() {
  const INBOUND = require('./inbound-mail');
  const off = /^off$/i.test(String(process.env.PFA_CAPTURE_REPLIES || '').trim());
  return INBOUND.imapConfigured() && !off;
}

function msOf(iso) {
  const ms = Date.parse(String(iso || ''));
  return Number.isFinite(ms) ? ms : 0;
}

/* `reading` is counters/inboundMail; `watching` is counters/replyWatch. */
function health(reading, watching, nowMs, isConfigured) {
  const r = reading || {};
  const w = watching || {};
  const on = isConfigured === undefined ? configured() : Boolean(isConfigured);
  if (!on) return { state: 'off' };
  const lastRunMs = msOf(r.lastRunAt);
  const streak = Number(r.failStreak) || 0;
  if (r.lastError && streak >= FAIL_RUNS) {
    return { state: 'failing', error: String(r.lastError).slice(0, 1200), since: r.failingSince || r.lastRunAt || '', failStreak: streak, lastRunAt: r.lastRunAt || '' };
  }
  /* never read: counted from when the watch first looked, so a fresh deploy
     is not an alert before its first run */
  const fromMs = lastRunMs || msOf(w.watchingSince);
  if (fromMs && nowMs - fromMs > STALE_MINUTES * 60000) {
    return { state: 'stale', since: r.lastRunAt || w.watchingSince || '', lastRunAt: r.lastRunAt || '', minutes: Math.floor((nowMs - fromMs) / 60000) };
  }
  return { state: 'ok', lastRunAt: r.lastRunAt || '' };
}

/* The panel's sentence for a health that is not ok. */
function sentence(h) {
  if (!h || h.state === 'ok' || h.state === 'off') return '';
  if (h.state === 'failing') return `Replies to PFA's emails are not being picked up: the mailbox could not be read (${h.error}). They wait safely in the mailbox and are filed as soon as it works again.`;
  return `Replies to PFA's emails are not being picked up: the mailbox has not been checked ${h.lastRunAt ? `for ${h.minutes} minutes` : 'since the site was deployed'}. They wait safely in the mailbox and are filed as soon as the check runs again.`;
}

async function recipients() {
  return alertTo();
}

/* One look. Never throws; resolves to what it saw and did. */
async function watch(db, options) {
  const o = options || {};
  const nowMs = o.now ? o.now() : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  try {
    const watchRef = db.collection('counters').doc(STATE);
    const [readSnap, watchSnap] = await Promise.all([db.collection('counters').doc('inboundMail').get(), watchRef.get()]);
    const reading = readSnap.exists ? readSnap.data() || {} : {};
    const watching = watchSnap.exists ? watchSnap.data() || {} : {};
    const next = Object.assign({}, watching);
    if (!next.watchingSince) next.watchingSince = nowIso;
    const h = health(reading, next, nowMs, o.configured);
    const send = o.send || require('./membership-notify').send;
    const who = o.recipients ? o.recipients : null;
    const mailbox = String(process.env.PFA_IMAP_USER || process.env.PFA_SMTP_USER || '').trim().toLowerCase();
    const panelUrl = require('./membership-notify').panelUrl();
    let sent = '';

    if (h.state === 'failing' || h.state === 'stale') {
      const due = next.alertState !== h.state || nowMs - msOf(next.alertedAt) >= REMIND_HOURS * 3600000;
      if (due) {
        const to = who || await recipients();
        const key = `replies_stuck:${h.state}:${nowIso.slice(0, 13)}`;
        for (const address of to) {
          await send({ template: 'replies_stuck', to: address, dedupeKey: `${key}:${address}`, claimBy: 'reply-watch',
            payload: { kind: h.state, error: h.error || '', since: h.since || '', failStreak: h.failStreak || 0, lastRunAt: h.lastRunAt || '', mailbox, panelUrl, at: nowIso } });
        }
        next.alertState = h.state;
        next.alertedAt = nowIso;
        if (!next.troubleSince) next.troubleSince = h.since || nowIso;
        next.alertedTo = to;
        sent = 'alert';
      }
    } else if (next.alertState) {
      const to = who || await recipients();
      for (const address of to) {
        await send({ template: 'replies_working', to: address, dedupeKey: `replies_working:${nowIso.slice(0, 16)}:${address}`, claimBy: 'reply-watch',
          payload: { at: nowIso, since: next.troubleSince || '', mailbox, panelUrl } });
      }
      next.alertState = '';
      next.alertedAt = '';
      next.troubleSince = '';
      next.recoveredAt = nowIso;
      sent = 'recovered';
    }
    next.lastLookAt = nowIso;
    next.lastState = h.state;
    await watchRef.set(next);
    return { health: h, sent };
  } catch (error) {
    console.error('reply watch failed', String(error && error.message).slice(0, 300));
    return { error: String(error && error.message) };
  }
}

module.exports = { health, sentence, watch, recipients, alertTo, alertIsOld, configured, STATE, STALE_MINUTES, FAIL_RUNS, REMIND_HOURS, OWNER_ALERT, STALE_ALERT_HOURS };
