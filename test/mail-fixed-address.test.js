'use strict';

/* PFA's own fixed address for mail (20 Dec 2026): GoDaddy blocks the pool of
   addresses Google's functions share with every other customer, so the two
   mail functions are put on PFA's own network, whose Cloud NAT gives them
   one reserved address. Only those two, only when the network is there. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const ROOT = path.join(__dirname, '..');

function load(env) {
  const seen = {};
  const keep = Module._load;
  const before = Object.assign({}, process.env);
  Object.assign(process.env, env);
  Module._load = function (request, parent, ...rest) {
    if (request === 'firebase-functions/v2/https') return { onRequest: (o) => ({ o }) };
    if (request === 'firebase-functions/v2/scheduler') return { onSchedule: (o) => ({ o }) };
    if (request === './api/index.js') return () => {};
    return keep.call(this, request, parent, ...rest);
  };
  try {
    const file = path.join(ROOT, 'functions', 'index.js');
    delete require.cache[file];
    const f = require(file);
    for (const k of Object.keys(f)) if (f[k] && f[k].o) seen[k] = f[k].o;
  } finally {
    Module._load = keep;
    for (const k of Object.keys(process.env)) if (!(k in before)) delete process.env[k];
    Object.assign(process.env, before);
  }
  return seen;
}

test('with the network there, only the two mail functions go out through PFA\u2019s own address', () => {
  const on = load({ PFA_MAIL_STATIC: 'on' });
  for (const name of ['mailgate', 'inboundMailCheckUS']) {
    assert.deepEqual(on[name].networkInterface, { network: 'pfa-mail', subnetwork: 'pfa-mail-us' }, name);
    assert.equal(on[name].vpcEgress, 'ALL_TRAFFIC', `${name}: all of its traffic, GoDaddy included`);
    assert.equal(on[name].region, 'us-central1', `${name}: in the network\u2019s region`);
  }
  assert.equal(on.inboundMailCheckUS.cpu, 1);
  for (const name of ['api', 'caregiverEmailWorker', 'inboundMailCheck']) assert.equal(on[name].networkInterface, undefined, `${name} stays as it was`);
});

test('without it, nothing is pointed at a network that does not exist', () => {
  for (const env of [{}, { PFA_MAIL_STATIC: 'off' }, { PFA_MAIL_STATIC: '' }]) {
    const off = load(env);
    for (const name of Object.keys(off)) assert.equal(off[name].networkInterface, undefined, name);
    assert.equal(off.inboundMailCheckUS.cpu, 'gcf_gen1');
  }
});

test('the deploy writes the switch into functions/.env and keeps every other line', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pfa-env-'));
  const keep = fs.readFileSync.bind(fs);
  const file = path.join(dir, '.env');
  fs.writeFileSync(file, 'PFA_FUNCTION_SECRETS=PFA_SMTP_PASS,CRON_SECRET\nPFA_MAIL_STATIC=off\nOTHER=1\n');
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'mail-network.js'), 'utf8');
  const fn = new Function('fs', 'ENV', src.slice(src.indexOf('function write('), src.indexOf('function main(')) + '; return write;')(fs, file);
  fn('on');
  assert.equal(keep(file, 'utf8'), 'PFA_FUNCTION_SECRETS=PFA_SMTP_PASS,CRON_SECRET\nOTHER=1\nPFA_MAIL_STATIC=on\n');
  fn('off');
  assert.equal((keep(file, 'utf8').match(/PFA_MAIL_STATIC=/g) || []).length, 1, 'one line, never two');
});

test('the deploy runs the check before Firebase deploys, and the setup script makes what the functions use', () => {
  const ship = fs.readFileSync(path.join(ROOT, 'scripts', 'ship.sh'), 'utf8');
  assert.match(ship, /node scripts\/firebase-secrets\.js \\\n\s+&& PFA_PROJECT="\$PROJECT" node scripts\/mail-network\.js \\\n\s+&& npm --prefix functions install/);
  const setup = fs.readFileSync(path.join(ROOT, 'scripts', 'mail-fixed-address.sh'), 'utf8');
  for (const name of ['networks create pfa-mail', 'subnets create pfa-mail-us', 'addresses create pfa-mail-ip', 'routers create pfa-mail-router', 'nats create pfa-mail-nat']) assert.ok(setup.includes(name), name);
  assert.match(setup, /--nat-external-ip-pool=pfa-mail-ip/, 'the NAT uses the reserved address, not one of Google\u2019s');
  assert.match(JSON.parse(fs.readFileSync(path.join(ROOT, 'functions', 'package.json'), 'utf8')).dependencies['firebase-functions'], /^\^7\./, 'version 7: the first with the direct network setting');
  assert.ok(!/[\u2013\u2014]/.test(setup));
});
