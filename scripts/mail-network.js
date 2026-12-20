#!/usr/bin/env node
'use strict';

/* Verify the complete fixed-egress configuration, rather than treating a failed
   gcloud command as proof that networking does not exist. Never silently
   downgrade the mail functions to shared egress. --diagnose is read-only;
   --verify-deployed also inspects the live Cloud Run revisions. */
const fs = require('fs');
const path = require('path');
const net = require('net');
const { execFileSync } = require('child_process');

const ENV = path.join(__dirname, '..', 'functions', '.env');
const PROJECT = process.env.PFA_PROJECT || 'pfa-new-website';
function envRegion() {
  if (process.env.PFA_MAIL_GATE_REGION) return process.env.PFA_MAIL_GATE_REGION.trim();
  try {
    const m = fs.readFileSync(ENV, 'utf8').match(/^\s*PFA_MAIL_GATE_REGION\s*=\s*["']?([a-z0-9-]+)["']?\s*$/m);
    if (m) return m[1];
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return 'us-central1';
}
const REGION = envRegion();
const basename = (v) => String(v || '').split('/').filter(Boolean).pop() || '';
const must = (condition, message) => { if (!condition) throw new Error(message); };

function ask(args) {
  try {
    return JSON.parse(execFileSync('gcloud', ['--project', PROJECT, '--quiet'].concat(args, ['--format=json']), {
      stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000, encoding: 'utf8'
    }));
  } catch (e) {
    const cause = e.code === 'ENOENT' ? 'gcloud is not installed' : String(e.stderr || e.message || 'unknown error').trim().slice(0, 500);
    throw new Error(`Cannot verify ${args.join(' ')}: ${cause}`);
  }
}

function validate({ network, subnet, address, router, nat }) {
  must(network.name === 'pfa-mail', 'Expected VPC pfa-mail');
  must(subnet.name === 'pfa-mail-us' && basename(subnet.network) === network.name && basename(subnet.region) === REGION, 'Subnet is not on the expected VPC and region');
  const prefix = Number(String(subnet.ipCidrRange || '').split('/')[1]);
  must(Number.isInteger(prefix) && prefix > 0 && prefix <= 26, 'Direct VPC egress requires /26 or larger subnet');
  must(address.name === 'pfa-mail-ip' && address.addressType === 'EXTERNAL' && net.isIPv4(address.address) && basename(address.region) === REGION, 'Expected reserved regional external IPv4 address pfa-mail-ip');
  must(router.name === 'pfa-mail-router' && basename(router.network) === network.name && basename(router.region) === REGION, 'Cloud Router is on the wrong network or region');
  must(nat.name === 'pfa-mail-nat' && nat.natIpAllocateOption === 'MANUAL_ONLY', 'Cloud NAT must use manually reserved IPs');
  must(Array.isArray(nat.natIps) && nat.natIps.length === 1 && basename(nat.natIps[0]) === address.name, 'Cloud NAT must use pfa-mail-ip exclusively');
  must(nat.sourceSubnetworkIpRangesToNat === 'LIST_OF_SUBNETWORKS' && (nat.subnetworks || []).some(s => basename(s.name) === subnet.name && (s.sourceIpRangesToNat || []).some(r => r === 'ALL_IP_RANGES' || r === 'PRIMARY_IP_RANGE')), 'Cloud NAT does not cover the mail subnet primary ranges');
  return address.address;
}

function inspect(query = ask) {
  const r = `--region=${REGION}`;
  return validate({
    network: query(['compute', 'networks', 'describe', 'pfa-mail']),
    subnet: query(['compute', 'networks', 'subnets', 'describe', 'pfa-mail-us', r]),
    address: query(['compute', 'addresses', 'describe', 'pfa-mail-ip', r]),
    router: query(['compute', 'routers', 'describe', 'pfa-mail-router', r]),
    nat: query(['compute', 'routers', 'nats', 'describe', 'pfa-mail-nat', '--router=pfa-mail-router', r])
  });
}

function verifyService(service, name) {
  const annotations = service.spec?.template?.metadata?.annotations || {};
  const interfaces = JSON.parse(annotations['run.googleapis.com/network-interfaces'] || '[]');
  must(annotations['run.googleapis.com/vpc-access-egress'] === 'all-traffic', `${name}: live VPC egress is not all-traffic`);
  must(interfaces.some(i => basename(i.network) === 'pfa-mail' && basename(i.subnetwork || i.subnet) === 'pfa-mail-us'), `${name}: live revision does not use pfa-mail/pfa-mail-us`);
  const status = service.status || {};
  must(status.latestReadyRevisionName && status.latestReadyRevisionName === status.latestCreatedRevisionName && (status.conditions || []).some(c => c.type === 'Ready' && c.status === 'True'), `${name}: latest revision is not ready`);
  must((status.traffic || []).filter(t => t.revisionName === status.latestReadyRevisionName || (t.latestRevision && !t.revisionName)).reduce((n, t) => n + Number(t.percent || 0), 0) === 100, `${name}: traffic is not entirely on the verified revision`);
}

function verifyDeployed(query = ask) {
  for (const name of ['mailgate', 'inboundMailCheckUS']) {
    const fn = query(['functions', 'describe', name, '--gen2', `--region=${REGION}`]);
    const service = basename(fn.serviceConfig?.service);
    must(service, `${name}: Cloud Run service not found`);
    verifyService(query(['run', 'services', 'describe', service, `--region=${REGION}`]), name);
    console.log(`  ${name}: active revision has fixed-egress VPC configuration`);
  }
}

function write(value, ip) {
  let lines = [];
  try { lines = fs.readFileSync(ENV, 'utf8').split(/\r?\n/); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  lines = lines.filter((l) => !/^\s*(PFA_MAIL_STATIC|PFA_MAIL_EXPECTED_IP)\s*=/.test(l));
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  lines.push(`PFA_MAIL_STATIC=${value}`);
  if (value === 'on' && ip) lines.push(`PFA_MAIL_EXPECTED_IP=${ip}`);
  lines.push('');
  fs.writeFileSync(ENV, lines.join('\n'));
}

function main() {
  const diagnose = process.argv.includes('--diagnose');
  const verify = process.argv.includes('--verify-deployed') || diagnose;
  try {
    const ip = inspect();
    console.log(`  Verified Cloud NAT configuration: ${PROJECT}/${REGION}, reserved IP ${ip}`);
    if (verify) verifyDeployed();
    else write('on', ip);
    console.log(verify ? '  Static egress is configured on both live mail services. IMAP reachability still needs a successful mailbox read.' : '  Fixed egress enabled for next deployment.');
  } catch (e) {
    console.error(`  Mail network verification failed: ${e.message}`);
    console.error('  No settings changed by this failed check. Fix IAM/login or the network, then retry.');
    console.error('  If the network has never been created, run bash scripts/mail-fixed-address.sh once (billable Cloud resources).');
    process.exitCode = 1;
  }
}

if (require.main === module) main();
module.exports = { write, ENV, validate, inspect, verifyService, verifyDeployed };
