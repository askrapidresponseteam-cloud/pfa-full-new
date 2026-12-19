'use strict';

/* The mail gate: every connection to GoDaddy's mail servers is made from a
 * second copy of the API in another region, not from Mumbai.
 *
 * Owner, 19 Dec 2026, 5:59 pm, v1.727 live: "still shows". The panel named
 * all four of GoDaddy's addresses, Phoenix's included, each silent to the
 * site's own address (34.96.40.105; an hour earlier 34.96.40.153). So it is
 * not one bad address on GoDaddy's side: GoDaddy is dropping connections
 * from the addresses Google's Mumbai servers call from, for hours at a
 * time. Nothing sent from there gets through, whatever it tries.
 *
 * The site's own function stays in Mumbai, beside the database. One more
 * function, `mailgate`, is the same API deployed in PFA_MAIL_GATE_REGION
 * (functions/index.js), and it calls GoDaddy from that region's addresses:
 *
 *   - sending: lib/caregiver-mail.js hands the finished email to the gate
 *     (POST /api/mail-gate), which sends it by SMTP and answers what the
 *     server said;
 *   - reading: the schedule runs in that region too (inboundMailCheckUS),
 *     and a Check now from the panel is passed on to the gate by
 *     lib/routes/inbound-mail.js; either way the mailbox is read, the
 *     replies filed and the Sent copies saved from there.
 *
 * If the gate itself cannot be reached, the site connects directly as
 * before, so the gate can never be the reason an email does not go.
 * Opened only with the schedule's secret (CRON_SECRET or PFA_ADMIN_TOKEN).
 */

function here() {
  return String(process.env.PFA_MAIL_GATE_HERE || '') === '1';
}

function token() {
  return String(process.env.CRON_SECRET || process.env.PFA_ADMIN_TOKEN || '');
}

function base() {
  const named = String(process.env.PFA_MAIL_GATE_URL || '').trim().replace(/\/+$/, '');
  if (named) return /^https:\/\//.test(named) ? named : '';
  const region = String(process.env.PFA_MAIL_GATE_REGION || '').trim();
  const project = String(process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || '').trim();
  if (!/^[a-z0-9-]+$/.test(region) || !/^[a-z0-9-]+$/.test(project)) return '';
  return `https://${region}-${project}.cloudfunctions.net/mailgate`;
}

/* true where mail should go through the gate: not in the gate itself, and
   only when there is a gate and a secret to open it with */
function remote() {
  if (here() || /^off$/i.test(String(process.env.PFA_MAIL_GATE || '').trim())) return false;
  return Boolean(base() && token());
}

let post = (url, options) => fetch(url, options);

/* Asks the gate. Resolves to { status, json } with the gate's own answer;
   { timedOut: true } when it was asked and did not answer in time; or null
   when the gate was not reached or it was not the gate that answered (the
   caller then connects directly). */
async function call(path, body, options) {
  const o = options || {};
  if (!remote()) return null;
  try {
    const response = await post(`${base()}${path}`, {
      method: 'POST',
      headers: Object.assign({ 'content-type': 'application/json', authorization: `Bearer ${token()}` }, o.headers || {}),
      body: JSON.stringify(body || {}),
      signal: globalThis.AbortSignal.timeout(Number(o.timeoutMs) || 50000)
    });
    if (!response.headers || !response.headers.get('x-pfa-mail-gate')) return null;
    const json = await response.json();
    return json && typeof json === 'object' ? { status: response.status, json } : null;
  } catch (error) {
    console.warn('mail gate not reached', String(error && error.message).slice(0, 200));
    /* it was asked and did not answer in time: it may still be doing the
       work, so the caller must not do the same work again */
    if (error && (error.name === 'TimeoutError' || error.name === 'AbortError')) return { timedOut: true, status: 0, json: {} };
    return null;
  }
}

module.exports = {
  here, remote, base, call,
  _setPost: (fn) => { const was = post; post = fn || was; return was; }
};
