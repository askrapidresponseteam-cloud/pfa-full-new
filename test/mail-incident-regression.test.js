'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const NET = require('../scripts/mail-network');
const IMAP = require('../lib/imap-open');
const REACH = require('../lib/mail-reach');

const fixture = () => ({
  network: { name: 'pfa-mail' },
  subnet: { name: 'pfa-mail-us', network: 'projects/test/global/networks/pfa-mail', region: 'regions/us-central1', ipCidrRange: '10.124.0.0/26' },
  address: { name: 'pfa-mail-ip', address: '203.0.113.12', addressType: 'EXTERNAL', region: 'regions/us-central1' },
  router: { name: 'pfa-mail-router', network: 'networks/pfa-mail', region: 'regions/us-central1' },
  nat: { name: 'pfa-mail-nat', natIpAllocateOption: 'MANUAL_ONLY', natIps: ['addresses/pfa-mail-ip'], sourceSubnetworkIpRangesToNat: 'LIST_OF_SUBNETWORKS', subnetworks: [{ name: 'subnetworks/pfa-mail-us', sourceIpRangesToNat: ['ALL_IP_RANGES'] }] }
});
const service = () => ({
  spec: { template: { metadata: { annotations: {
    'run.googleapis.com/network-interfaces': JSON.stringify([{network:'pfa-mail',subnetwork:'pfa-mail-us'}]),
    'run.googleapis.com/vpc-access-egress': 'all-traffic'
  } } } },
  status: { latestReadyRevisionName: 'mailgate-123', latestCreatedRevisionName: 'mailgate-123', conditions: [{type:'Ready',status:'True'}], traffic: [{revisionName:'mailgate-123',percent:100}] }
});
test('a reserved address and correct NAT/subnet validate together', () => assert.equal(NET.validate(fixture()), '203.0.113.12'));
test('same resource names are insufficient: manual allocation, correct IP, source ranges and region matter', () => {
  for (const mutate of [
    f => { f.nat.natIpAllocateOption = 'AUTO_ONLY'; },
    f => { f.nat.natIps = ['addresses/wrong']; },
    f => { f.nat.natIps.push('addresses/second'); },
    f => { f.nat.subnetworks = []; },
    f => { f.subnet.network = 'networks/another'; },
    f => { f.subnet.ipCidrRange = '10.124.0.0/28'; },
    f => { f.address.region = 'regions/us-west1'; },
    f => { f.router.network = 'networks/other'; }
  ]) {
    const f = fixture(); mutate(f);
    assert.throws(() => NET.validate(f));
  }
});
test('unavailable IAM or network inspection propagates failure instead of silently choosing shared IPs', () => {
  assert.throws(() => NET.inspect(() => { throw new Error('PERMISSION_DENIED'); }), /PERMISSION_DENIED/);
});
test('both the live network attachment and full traffic routing are required', () => {
  NET.verifyService(service(), 'mailgate');
  for (const mutate of [
    s => { s.spec.template.metadata.annotations['run.googleapis.com/vpc-access-egress'] = 'private-ranges-only'; },
    s => { s.spec.template.metadata.annotations['run.googleapis.com/network-interfaces'] = '[]'; },
    s => { s.status.latestCreatedRevisionName = 'mailgate-new'; },
    s => { s.status.traffic[0].percent = 90; }
  ]) {
    const s = service(); mutate(s);
    assert.throws(() => NET.verifyService(s, 'mailgate'));
  }
});
test('both deployment entry points verify fixed routing before and after deploy', () => {
  const p = require('../package.json').scripts['deploy:firebase'];
  const ship = fs.readFileSync(path.join(__dirname, '../scripts/ship.sh'), 'utf8');
  assert.ok(p.indexOf('node scripts/mail-network.js') < p.indexOf('firebase-tools deploy'));
  assert.ok(p.indexOf('firebase-tools deploy') < p.indexOf('node scripts/mail-network.js --verify-deployed'));
  assert.ok(ship.includes('node scripts/mail-network.js --verify-deployed'));
});
test('quiet timeout attempts only one address, preserves TLS hostname, reports expected vs observed egress without blaming passwords', async () => {
  const prior = {...process.env};
  Object.assign(process.env, {PFA_SMTP_USER:'mail@example.test',PFA_SMTP_PASS:'test-only',PFA_MAIL_DIRECT:'on',PFA_MAIL_EXPECTED_IP:'203.0.113.12'});
  const lookup = REACH._setLookup(async () => ['198.51.100.1','198.51.100.2']);
  const outbound = REACH._setOutbound(async () => '203.0.113.13');
  const calls = [];
  try {
    await assert.rejects(IMAP.open(opts => ({
      async connect() { calls.push(opts); throw new Error('Failed to establish connection in required time'); },
      async logout() {}
    }), {quick:true,quickTurn:1}), e => {
      assert.equal(e.code, 'IMAP_UNREACHABLE');
      assert.equal(e.authentication, false);
      assert.match(e.message, /Reserved egress: 203\.0\.113\.12/);
      assert.match(e.message, /Probe mismatch/);
      assert.match(e.message, /No authentication response/);
      return true;
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].host, '198.51.100.2');
    assert.equal(calls[0].servername, 'imap.secureserver.net');
    assert.equal(calls[0].secure, true);
  } finally {
    REACH._setLookup(lookup);
    REACH._setOutbound(outbound);
    REACH._reset();
    for (const key of Object.keys(process.env)) if (!(key in prior)) delete process.env[key];
    Object.assign(process.env, prior);
  }
});
