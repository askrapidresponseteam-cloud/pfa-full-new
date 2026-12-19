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
