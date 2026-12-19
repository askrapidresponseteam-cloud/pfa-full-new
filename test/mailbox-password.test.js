'use strict';
/* One mailbox, one password (owner, 19 Dec 2026: "why same issue. email box
   is fine. it shouldnt keep breaking for no reason"). */
const test = require('node:test');
const assert = require('node:assert/strict');
const { withMailboxPair } = require('../scripts/firebase-set-secrets.js');

test('setting the sending password at deploy sets the reading one with it', () => {
  assert.equal(withMailboxPair({ PFA_SET_PFA_SMTP_PASS: 'new' }).PFA_SET_PFA_IMAP_PASS, 'new');
  assert.equal(withMailboxPair({ PFA_SET_PFA_SMTP_PASS: 'new', PFA_SET_PFA_IMAP_PASS: 'own' }).PFA_SET_PFA_IMAP_PASS, 'own', 'a reading password named on its own is kept');
  assert.equal(withMailboxPair({}).PFA_SET_PFA_IMAP_PASS, undefined, 'nothing set, nothing changed');
  assert.equal(withMailboxPair({ PFA_SET_PFA_SMTP_PASS: '  ' }).PFA_SET_PFA_IMAP_PASS, undefined);
});

/* owner, 19 Dec 2026: "same fucking error. this is unacceptable. find a way
   to solve this". The deploy command checks the password from the owner's
   own computer first, and stores it only when the mailbox takes it. */
test('the mailbox check: deploys on a password the mailbox takes, stops on one it refuses', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'scripts', 'check-mailbox.js'), 'utf8');
  assert.match(src, /if \(reader && sender\) \{[\s\S]*?process\.exit\(0\);/);
  assert.match(src, /if \(sender && !reader\) \{[\s\S]*?Enable Titan on other apps[\s\S]*?process\.exit\(0\);/);
  assert.match(src, /No mail server could be reached from this computer, so the password was not tried\. Nothing was deployed\.[\s\S]*?process\.exit\(1\);/);
  assert.match(src, /No mail server accepted this password from this computer either\. So it is not the site, and nothing was deployed\.[\s\S]*?process\.exit\(1\);/);
  assert.doesNotMatch(src, /vercel/i, 'nothing on Vercel');
  assert.doesNotMatch(src, /[\u2013\u2014]/);
});
