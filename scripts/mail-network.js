#!/usr/bin/env node
/* Part of every deploy (scripts/ship.sh), after scripts/firebase-secrets.js:
   says in functions/.env whether PFA's own mail network is there
   (PFA_MAIL_STATIC=on|off). functions/index.js puts the two mail functions
   on it only when this says on, so a deploy never points a function at a
   network that does not exist. The network is made once by
   scripts/mail-fixed-address.sh. Without gcloud, or signed out, nothing can
   be checked: the line is left as the last deploy wrote it, since the
   network does not go away by itself. */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ENV = path.join(__dirname, '..', 'functions', '.env');
const PROJECT = process.env.PFA_PROJECT || 'pfa-new-website';
const REGION = process.env.PFA_MAIL_GATE_REGION || 'us-central1';

function ask(args) {
  try { return execFileSync('gcloud', ['--project', PROJECT, '--quiet'].concat(args), { stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000 }).toString().trim(); } catch (e) { return e && e.code === 'ENOENT' ? null : ''; }
}

function write(value) {
  let lines = [];
  try { lines = fs.readFileSync(ENV, 'utf8').split('\n'); } catch (_) { lines = []; }
  lines = lines.filter((l) => !/^PFA_MAIL_STATIC=/.test(l));
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  lines.push(`PFA_MAIL_STATIC=${value}`, '');
  fs.writeFileSync(ENV, lines.join('\n'));
}

function main() {
  const nat = ask(['compute', 'routers', 'nats', 'describe', 'pfa-mail-nat', '--router=pfa-mail-router', `--region=${REGION}`, '--format=value(name)']);
  if (nat === null) {
    console.log('  Mail fixed address: gcloud is not installed here, so it could not be checked; functions/.env left as it was.');
    console.log('  To give the mail its own address (once): bash scripts/mail-fixed-address.sh');
    return;
  }
  const subnet = ask(['compute', 'networks', 'subnets', 'describe', 'pfa-mail-us', `--region=${REGION}`, '--format=value(name)']);
  if (nat === 'pfa-mail-nat' && subnet === 'pfa-mail-us') {
    const ip = ask(['compute', 'addresses', 'describe', 'pfa-mail-ip', `--region=${REGION}`, '--format=value(address)']);
    write('on');
    console.log(`  Mail fixed address: on (${ip || 'reserved'}). The two mail functions call GoDaddy from it.`);
  } else {
    write('off');
    console.log('  Mail fixed address: not set up, so mail uses Google\u2019s shared addresses, which GoDaddy blocks at times.');
    console.log('  To give the mail its own address (once): bash scripts/mail-fixed-address.sh');
  }
}

if (require.main === module) main();
module.exports = { write, ENV };
