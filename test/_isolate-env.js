'use strict';

/* Preloaded before every test file (see "test" in package.json).
 *
 * The suite must not see the developer's shell or a pulled .env.local. With a
 * real PFA_SHOPIFY_ADMIN_TOKEN exported, the order-status tests would call the
 * live Shopify Admin API; with PUBLIC_SITE_URL set to a Vercel placeholder, the
 * product page would render it into the canonical tag. Each test sets exactly
 * the variables it needs, so everything else is dropped here. Anything matched
 * below that a test genuinely wants is set again inside that test. */

const AMBIENT = /^(PFA_|FIREBASE_|CCAVENUE_|PAWS_|PHOTO_CUTOUT_|PUBLIC_SITE_URL$|SITE_URL$|CRON_SECRET$|VERCEL)/;

for (const key of Object.keys(process.env)) {
  if (AMBIENT.test(key)) delete process.env[key];
}

/* Saving sent email into the mailbox's Sent folder (lib/sent-copy.js) would
   reach for a real IMAP server from any test that sets up the mailbox. Off
   here; test/sent-copy.test.js turns it on with a stand-in mailbox. */
process.env.PFA_SENT_COPY = 'off';

/* The mail servers' addresses are looked up on the internet and tried by
   number (lib/mail-reach.js). Off here, so a stand-in mailbox is handed the
   server's name and nothing is looked up; test/mail-reach.test.js turns it
   on with a stand-in resolver. */
process.env.PFA_MAIL_DIRECT = 'off';

/* The Monday digest (lib/weekly-digest.js, Monday to Wednesday, India time)
   and the monthly payments report (lib/finance-report.js, the 1st to the
   7th) ride along with every email worker run and add one more email to
   whatever a test counts. Off here so the suite gives the same answer on
   every day of the year; their own tests call them with a fixed date. */
process.env.PFA_WEEKLY_DIGEST = 'off';
process.env.PFA_BIRTHDAY_GREETINGS = 'off';
process.env.PFA_FINANCE_REPORT = 'off';
/* and the monthly cruelty report (lib/cruelty-report.js, the 2nd to the 8th) */
process.env.PFA_CRUELTY_REPORT = 'off';
/* and the Monday internship quiz email (lib/quiz-report.js) */
process.env.PFA_QUIZ_REPORT = 'off';
process.env.PFA_INTERN_APPS_REPORT = 'off';
/* The updates that ship with a release (lib/site-updates.js SEED) would
   join every list a test builds. Off here; test/updates-seed.test.js
   writes them itself. */
process.env.PFA_SEED_UPDATES = 'off';

/* Fixtures use example.com and 9876543210 everywhere, which the site now
   refuses as certainly fake (assets/field-rules.js), and a domain's mail
   servers would be looked up on the internet (lib/email-domain.js). Both
   off here; test/fake-contacts.test.js turns them on with a stand-in. */
process.env.PFA_FAKE_CONTACT_CHECK = 'off';
process.env.PFA_EMAIL_DOMAIN_CHECK = 'off';

/* The same two switches for the simulated browsers the tests build
   (jsdom): the page's field rules see PFA_FAKE_CONTACT_CHECK, and the last
   look before sending (assets/form-preview.js) holds its contact step for
   8 seconds, which PFA_PREVIEW_HOLD_MS = 0 skips. Set before the page's
   own scripts run; a test's own beforeParse runs after and may set them
   back (test/fake-contacts.test.js does). */
try {
  const jsdom = require('jsdom');
  const Original = jsdom.JSDOM;
  class Quiet extends Original {
    constructor(html, options) {
      const own = options && options.beforeParse;
      super(html, Object.assign({}, options, {
        beforeParse(window) {
          window.PFA_FAKE_CONTACT_CHECK = 'off';
          window.PFA_PREVIEW_HOLD_MS = 0;
          if (typeof own === 'function') own(window);
        }
      }));
    }
  }
  for (const key of Object.getOwnPropertyNames(Original)) {
    if (!['length', 'name', 'prototype'].includes(key)) { try { Quiet[key] = Original[key]; } catch (e) { /* read-only */ } }
  }
  jsdom.JSDOM = Quiet;
} catch (e) { /* jsdom not installed: no simulated browsers to quieten */ }
