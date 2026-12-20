'use strict';

/* The whole API as one Cloud Function.
 *
 * api/index.js is a plain Node handler - `async (request, response)` with no
 * Vercel SDK anywhere - so it drops straight into onRequest. One thing differs
 * from Vercel, and the router already handles it:
 *
 *   Vercel rewrote /api/<x> to /api/index?__route=<x>. Firebase Hosting cannot
 *   add a query parameter in a rewrite, but the router falls back to reading
 *   the pathname, so /api/<x> resolves on its own.
 *
 * A second case, /products/<handle>, injected parameters from the path. It
 * retired with the shop.
 */

const { onRequest } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
/* Settings that are not secrets, so they live here rather than in a file a
   fresh unzip does not have. On 8 Oct 2026 a deploy from a newly unzipped
   folder had no functions/.env, the function lost PFA_SMTP_USER, and the
   panel said "No email can leave the site" while the password sat ready in
   Secret Manager. functions/.env still overrides either one.

   PUBLIC_SITE_URL is where links in emails (the panel link in the inbox
   copy, the tracking link people get) and the CCAvenue return point. It is
   this deployment's own address, not peopleforanimalsindia.org, because on
   8 Oct 2026 that domain still served PFA's old site, where those links
   would land on nothing. Change it here once the domain points at this site. */
const DEFAULTS = {
  PFA_SMTP_USER: 'info@peopleforanimalsindia.org',
  /* live payments, as on Vercel (25 Nov 2026, for the public website on
     Firebase); 'test' in functions/.env sends them to CCAvenue's test host */
  CCAVENUE_MODE: 'production',
  PUBLIC_SITE_URL: 'https://pfa-new-website.web.app'
};
for (const [key, value] of Object.entries(DEFAULTS)) {
  if (!String(process.env[key] || '').trim()) process.env[key] = value;
}

const router = require('./api/index.js');

const REGION = 'asia-south1';   // Mumbai, beside the Firestore database

/* Where mail is sent and read from (lib/mail-gate.js). 19 Dec 2026: GoDaddy
   was dropping every connection from the addresses Google's Mumbai servers
   call from, on all four of its mail addresses, for hours at a time. The
   same API is deployed once more in this region, and all mail goes out
   through it. Iowa (us-central1), where the reading of the mailbox was
   first tried from outside Mumbai (inboundMailCheckUS, below).
   PFA_MAIL_GATE_REGION in functions/.env names another; PFA_MAIL_GATE=off
   there sends mail from Mumbai directly, as before. */
const MAIL_REGION = String(process.env.PFA_MAIL_GATE_REGION || '').trim() || 'us-central1';
process.env.PFA_MAIL_GATE_REGION = MAIL_REGION;
/* PFA's own fixed address for mail (20 Dec 2026). The cause of every
   "GoDaddy is not answering" since 16 Dec: Google's functions call out from
   a pool of addresses shared with every other customer (34.96.x), and
   GoDaddy blocks and unblocks that pool on its own; moving the mail to the
   US kept the same pool. Google's own advice for a reputation-sensitive
   endpoint is a dedicated address: the two mail functions send all their
   traffic into PFA's own network (pfa-mail), whose Cloud NAT gives it one
   reserved address that nobody else uses. scripts/mail-fixed-address.sh
   makes that network once; every deploy (scripts/mail-network.js) writes
   PFA_MAIL_STATIC=on into functions/.env only when it is really there, so
   a deploy never points a function at a network that does not exist. */
const MAIL_NET = /^on$/i.test(String(process.env.PFA_MAIL_STATIC || '').trim())
  ? { networkInterface: { network: 'pfa-mail', subnetwork: 'pfa-mail-us' }, vpcEgress: 'ALL_TRAFFIC' }
  : {};
/* the two functions that run in MAIL_REGION connect to GoDaddy themselves */
if (['mailgate', 'inboundmailcheckus'].includes(String(process.env.K_SERVICE || '').toLowerCase())) process.env.PFA_MAIL_GATE_HERE = '1';

/* The secrets each function reads. Firebase mounts a secret from Secret
   Manager only into a function that names it here; one set with
   `firebase functions:secrets:set` and not named is simply absent, and
   until 7 Oct 2026 none was named, so email through info@ and the two
   schedules could never have worked on this deployment. They are named in
   functions/.env as PFA_FUNCTION_SECRETS=A,B,C: naming one that does not
   exist in Secret Manager fails the deploy, so the list is explicit.
   Since the evening of 7 Oct 2026 nothing is named unconditionally: naming
   PFA_SMTP_PASS and CRON_SECRET always meant a project without them could
   not deploy the API at all. scripts/firebase-secrets.js (part of
   npm run deploy:firebase) writes PFA_FUNCTION_SECRETS from what Secret
   Manager actually holds, so every secret that exists is mounted and a
   missing one turns off only its own feature. */
const SECRETS = [...new Set(String(process.env.PFA_FUNCTION_SECRETS || '').split(',').map((s) => s.trim()).filter(Boolean))];

exports.api = onRequest(
  { region: REGION, memory: '512MiB', timeoutSeconds: 60, invoker: 'public', secrets: SECRETS },
  async (request, response) => {
    return router(request, response);
  }
);

/* The mail gate: the same API, in MAIL_REGION. Only /api/mail-gate and the
   reading of the mailbox are asked of it, both with the schedule's secret.
   The header tells the caller it was the gate that answered. A reading can
   file forty replies with their photographs, so it has the two minutes the
   scheduled reading had. */
exports.mailgate = onRequest(
  Object.assign({ region: MAIL_REGION, memory: '512MiB', timeoutSeconds: 120, invoker: 'public', secrets: SECRETS }, MAIL_NET),
  async (request, response) => {
    process.env.PFA_MAIL_GATE_HERE = '1';
    /* nothing else of the API is served from here */
    const path = String(request.path || request.url || '').split('?')[0].replace(/\/+$/, '');
    if (request.method !== 'POST' || !/^\/api\/(mail-gate|inbound-mail)$/.test(path)) {
      response.status(404).json({ code: 'NOT_FOUND' });
      return undefined;
    }
    response.setHeader('x-pfa-mail-gate', MAIL_REGION);
    return router(request, response);
  }
);

/* vercel.json ran this at 03:00 daily. Cloud Scheduler does it here, and the
   worker checks CRON_SECRET itself, so the schedule is the only change.

   27 Oct 2026: this is now the ten-minute job, and the reading of replies
   below has the two-minute schedule to itself (owner: "The info@ check
   could run every 2 minutes instead of every 10"). The same two Cloud
   Scheduler jobs as before, so nothing is added to the bill. Each part runs
   on its own, so one failing never stops the others:
   - the email worker: emails waiting for another try are sent within
     minutes (a refused login backs off on its own, lib/caregiver-store.js),
     and payments whose callback never came are asked about and settled
     (lib/payment-reconcile.js);
   - the panel's search index takes in what changed (lib/admin-search.js);
   - the watch on the reading of replies (lib/reply-watch.js): if replies
     have not been read for thirty minutes, the reading has stopped running
     and cannot say so itself, so it is said from here. */
/* cpu 'gcf_gen1' (2 Dec 2026): a third of a processor in place of a whole
   one. A scheduled run is billed for every second it is alive, and nearly
   all of those seconds are spent waiting on the database and the mail
   server, not computing; nobody is waiting on it. The website's own
   function above keeps its whole processor. */
exports.caregiverEmailWorker = onSchedule(
  { region: REGION, schedule: 'every 10 minutes', timeZone: 'Asia/Kolkata', memory: '512MiB', cpu: 'gcf_gen1', timeoutSeconds: 300, secrets: SECRETS },
  async () => {
    /* The worker checks CRON_SECRET itself, and it does - but until 7 Oct
       2026 nothing was presenting one. With no Authorization header the
       worker answered 401 every night and no caregiver email was ever sent
       from this deployment. */
    const token = String(process.env.CRON_SECRET || process.env.PFA_ADMIN_TOKEN || '');
    try {
      const worker = require('./lib/routes/caregiver/email-worker.js');
      const request = {
        method: 'POST', url: '/api/caregiver/email-worker', query: {}, body: {},
        headers: token ? { authorization: `Bearer ${token}` } : {}
      };
      const response = {
        statusCode: 200, _body: '',
        setHeader() {}, end(body) { this._body = body || ''; }
      };
      await worker(request, response);
      console.log('caregiver email worker', response.statusCode, String(response._body).slice(0, 200));
    } catch (error) {
      console.error('email worker failed', String(error && error.message).slice(0, 300));
    }
    try {
      const SEARCH = require('./lib/admin-search.js');
      const { getDb } = require('./lib/firebase.js');
      const ran = await SEARCH.sync(getDb(), { budgetMs: 60000 });
      console.log('admin search index', JSON.stringify(ran));
    } catch (error) {
      console.error('admin search index not brought up to date', String(error && error.message).slice(0, 300));
    }
    /* the two registers in the office's Google Sheet, and what the office
       typed in its yellow columns back into the panel (lib/register-sheet.js) */
    try {
      const SHEET = require('./lib/register-sheet.js');
      const { getDb } = require('./lib/firebase.js');
      const ran = await SHEET.sync(getDb());
      console.log('register sheet', JSON.stringify({ ok: ran.ok, code: ran.code || '', wrote: ran.wrote || false, applied: (ran.applied || []).length, refused: (ran.refused || []).length }));
    } catch (error) {
      console.error('register sheet not brought up to date', String(error && error.message).slice(0, 300));
    }
    /* each unit's weekly report to PFA headquarters, Mondays from 9 am in
       India, once a week whichever run gets there first (lib/unit-report.js) */
    try {
      const REPORT = require('./lib/unit-report.js');
      const { getDb } = require('./lib/firebase.js');
      const ran = await REPORT.runIfDue(getDb(), require('./lib/caregiver-mail.js'));
      if (ran.due) console.log('unit weekly reports', JSON.stringify({ week: ran.week, units: ran.units, hq: ran.sent.hq.length, money: ran.sent.money.length, unitCopies: ran.sent.units }));
    } catch (error) {
      console.error('unit weekly reports failed', String(error && error.message).slice(0, 300));
    }
    /* intern timesheets: the report to the forms inbox, reminders to interns,
       and examination attempts whose time ran out (lib/intern-work-mail.js) */
    try {
      const { getDb } = require('./lib/firebase.js');
      const did = await require('./lib/intern-work-mail.js').tick(getDb());
      if (did.reports || did.exam) console.log('intern work', JSON.stringify(did));
    } catch (error) {
      console.error('intern work tick failed', String(error && error.message).slice(0, 300));
    }
    /* letters of thanks to donors, when the panel has set them to go by
       themselves: every week, every month or once (lib/donor-letters-auto.js) */
    try {
      const AUTO = require('./lib/donor-letters-auto.js');
      const { getDb } = require('./lib/firebase.js');
      const ran = await AUTO.runIfDue(getDb());
      if (ran.due) console.log('donor letters, sent by themselves', JSON.stringify(ran));
    } catch (error) {
      console.error('donor letters not sent by themselves', String(error && error.message).slice(0, 300));
    }
    /* channel partners (19 Dec 2026): events kept for another try, bookings
       left half way marked abandoned, live bookings asked about, and contact
       details past their keeping period removed (lib/channel) */
    try {
      const { getDb } = require('./lib/firebase.js');
      const retried = await require('./lib/channel/webhooks.js').retry(getDb(), {});
      const tidied = await require('./lib/channel/bookings.js').tidy(getDb(), {});
      if (retried || tidied.abandoned || tidied.cleared || tidied.synced) console.log('channel partners', JSON.stringify(Object.assign({ retried }, tidied)));
    } catch (error) {
      console.error('channel partners tick failed', String(error && error.message).slice(0, 300));
    }
    try {
      const WATCH = require('./lib/reply-watch.js');
      const { getDb } = require('./lib/firebase.js');
      const seen = await WATCH.watch(getDb());
      console.log('reply watch', JSON.stringify(seen).slice(0, 300));
    } catch (error) {
      console.error('reply watch failed', String(error && error.message).slice(0, 300));
    }
  }
);

/* Replies to the copies sent to PFA's inbox are read from the site's own
   mailbox and filed on the submission (lib/inbound-mail.js). Vercel Hobby
   can only do this once a day; Cloud Scheduler does it every two minutes
   (owner, 27 Oct 2026: "makes a typed Reply feel almost instant to the
   applicant"). Only the reading runs here, so a run is short; one reading
   at a time is kept by a lease on its record, and the route checks after
   each reading whether replies are being picked up (lib/reply-watch.js).
   Two minutes is 720 runs a day, well inside the free allowance. */
exports.inboundMailCheck = onSchedule(
  { region: REGION, schedule: 'every 2 minutes', timeZone: 'Asia/Kolkata', memory: '512MiB', cpu: 'gcf_gen1', timeoutSeconds: 110, secrets: SECRETS },
  async () => {
    /* 19 Dec 2026: with the mail gate on, the reading belongs to
       inboundMailCheckUS below, which calls GoDaddy from MAIL_REGION. This
       one stays deployed and reads only when the gate is switched off. */
    if (MAIL_NET.networkInterface || require('./lib/mail-gate.js').remote()) { console.log('inbound mail check: read from', MAIL_REGION); return; }
    const route = require('./lib/routes/inbound-mail.js');
    const token = String(process.env.CRON_SECRET || process.env.PFA_ADMIN_TOKEN || '');
    const request = {
      method: 'POST', url: '/api/inbound-mail', query: {}, body: {},
      headers: token ? { authorization: `Bearer ${token}` } : {}
    };
    const response = { statusCode: 200, _body: '', setHeader() {}, end(body) { this._body = body || ''; } };
    try {
      await route(request, response);
      console.log('inbound mail check', response.statusCode, String(response._body).slice(0, 300));
    } catch (error) {
      console.error('inbound mail check failed', String(error && error.message).slice(0, 300));
    }
  }
);

/* The reading of replies, from MAIL_REGION (19 Dec 2026): the same route as
   above, run where GoDaddy takes the connection, every two minutes. It
   reads the mailbox itself (it is on the gate's side), files the replies,
   saves the Sent copies and keeps the watch. One reading at a time is kept
   by the same lease, so this and a Check now from the panel never overlap. */
exports.inboundMailCheckUS = onSchedule(
  /* a whole CPU when on PFA's own network: the network needs the second-generation environment */
  Object.assign({ region: MAIL_REGION, schedule: 'every 2 minutes', timeZone: 'Asia/Kolkata', memory: '512MiB', cpu: MAIL_NET.networkInterface ? 1 : 'gcf_gen1', timeoutSeconds: 180, secrets: SECRETS }, MAIL_NET),
  async () => {
    process.env.PFA_MAIL_GATE_HERE = '1';
    if (/^off$/i.test(String(process.env.PFA_MAIL_GATE || '').trim())) return;
    const route = require('./lib/routes/inbound-mail.js');
    const token = String(process.env.CRON_SECRET || process.env.PFA_ADMIN_TOKEN || '');
    const request = {
      method: 'POST', url: '/api/inbound-mail', query: {}, body: {},
      headers: token ? { authorization: `Bearer ${token}` } : {}
    };
    const response = { statusCode: 200, _body: '', setHeader() {}, end(body) { this._body = body || ''; } };
    try {
      await route(request, response);
      console.log('inbound mail check from', MAIL_REGION, response.statusCode, String(response._body).slice(0, 300));
    } catch (error) {
      console.error('inbound mail check failed', String(error && error.message).slice(0, 300));
    }
  }
);
