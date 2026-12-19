#!/usr/bin/env node
'use strict';

/* Settings handed to a deploy on its own command line, put into Firebase's
   Secret Manager on the way (owner, 25 Nov 2026: "i cant do it in parts..
   give me 1 zip and 1 cmd").

     PFA_SET_CCAVENUE_MERCHANT_ID=10880 ./DEPLOY.command

   Every variable named PFA_SET_<NAME>, where <NAME> is one of the secrets the
   function mounts (scripts/firebase-secrets.js KNOWN), is stored as the
   secret <NAME> before the function is deployed, so this same deploy mounts
   it. Only names are printed, never a value. Anything else named PFA_SET_ is
   ignored with a note. Never stops a release: a setting that could not be
   stored is said plainly, and the check at the end of the deploy lists it. */

const { spawnSync } = require('child_process');
const { KNOWN } = require('./firebase-secrets.js');

const PROJECT = 'pfa-new-website';

function setOne(name, value) {
  const args = ['functions:secrets:set', name, '--project', PROJECT, '--data-file=-', '--non-interactive'];
  let r = spawnSync('firebase', args, { input: value, encoding: 'utf8' });
  if (r.error) r = spawnSync('npx', ['--yes', 'firebase-tools'].concat(args), { input: value, encoding: 'utf8' });
  return r.status === 0;
}

/* One mailbox, one password (owner, 19 Dec 2026: "why same issue. email box
   is fine"). The reading password PFA_IMAP_PASS, when it exists, overrides
   the sending one, and was left on the old password when only the sending
   one was set again: the mailbox kept sending while replies could not be
   read. So setting the sending password sets the reading one with it,
   unless the deploy names a reading password of its own. */
function withMailboxPair(env) {
  const out = Object.assign({}, env);
  if (String(out.PFA_SET_PFA_SMTP_PASS || '').trim() && !String(out.PFA_SET_PFA_IMAP_PASS || '').trim()) out.PFA_SET_PFA_IMAP_PASS = out.PFA_SET_PFA_SMTP_PASS;
  return out;
}

function main(given) {
  const env = withMailboxPair(given);
  const wanted = Object.keys(env).filter((k) => k.startsWith('PFA_SET_')).sort();
  if (!wanted.length) return 0;
  for (const k of wanted) {
    const name = k.slice('PFA_SET_'.length);
    const value = String(env[k] || '').trim();
    if (!KNOWN.includes(name)) { console.log(`  ${k}: ${name} is not a setting the site reads; left alone`); continue; }
    if (!value) { console.log(`  ${k}: empty; left alone`); continue; }
    console.log(setOne(name, value) ? `  ${name}: stored in Firebase` : `  ${name}: could not be stored (run \`firebase login\`?); the check at the end will list it`);
  }
  return 0;
}

module.exports = { main, withMailboxPair };
if (require.main === module) process.exit(main(process.env));
