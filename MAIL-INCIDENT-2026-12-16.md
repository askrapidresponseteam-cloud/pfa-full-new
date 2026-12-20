# PFA mail incident: 16 December onward

## What we know

The 20 December screenshot shows a connection timeout before the IMAP server
returned an authentication response. SMTP and webmail are separate from IMAP;
their working does not prove that this client can reach the mailbox. The
existing changelog attributes failures around 16–18 December to a stale IMAP
password, repeated logins and a possible provider-side reputation throttle.
This is a hypothesis, not confirmation from Google Cloud or GoDaddy logs.

The old deployment path had two reproducible weaknesses: npm deploy did not
run the mail network preflight, and gcloud failures could be interpreted as
a missing network and overwrite fixed egress with shared egress. The old
manual retry also ignored outage backoff and tried multiple endpoints.

## Read-only investigation (do not deploy yet)

Run from the extracted patched PFA_Full_Website directory on the Mac:

```bash
node scripts/mail-network.js --diagnose
```

Requires gcloud already installed and signed into the project. The check does
not create or change resources or print secrets. It validates the network and
both live mail services. It is not a live IMAP handshake.

Compare the reserved IP reported by the diagnostic with the screenshot's
observed DNS egress IP, 34.34.233.34. A match shows the DNS probe observed
the reserved IP; it does not prove that all traffic had that source address.
A mismatch calls for verifying the live VPC and NAT settings, before changing
passwords. If the network is correct and an IMAP connection still times out,
ask GoDaddy to investigate connectivity from the reserved IP to
imap.secureserver.net TCP/993, including any rate limit or IP block.

For the incident sequence (timestamps are UTC; this window covers 16–20 Dec IST):

```bash
gcloud logging read 'resource.type="cloud_run_revision" AND (resource.labels.service_name="inboundmailcheck" OR resource.labels.service_name="inboundmailcheckus" OR resource.labels.service_name="mailgate") AND timestamp>="2026-12-15T18:30:00Z" AND timestamp<"2026-12-20T18:30:00Z" AND (textPayload:"inbound mail check" OR jsonPayload.message:"inbound mail check")' --project=pfa-new-website --order=asc --limit=500 --format='table(timestamp,resource.labels.service_name,severity,textPayload,jsonPayload.message)'
```

Inspect whether AUTHENTICATIONFAILED precedes CONNECT_TIMEOUT and whether
the first failure aligns with a deployment. Log retention may limit results.
Do not share secrets, message contents or unrelated personal details.

## Deployment

If the network does not exist, the existing setup command provisions billable
Google Cloud resources. Run only if you intend to provision them:
```bash
bash scripts/mail-fixed-address.sh
```

If the network is already present but wrong, correct its configuration with
the Cloud administrator rather than creating a second network. Login or
permission errors are not proof of missing resources.

The patched npm run deploy:firebase and scripts/ship.sh include network
preflight and post-deploy verification. To deploy just backend functions
instead of hosting or database rules:

```bash
node scripts/build-firebase.js &&
node scripts/firebase-secrets.js &&
node scripts/mail-network.js &&
npm --prefix functions install --no-audit --no-fund &&
npx --yes firebase-tools deploy --only functions --project pfa-new-website &&
node scripts/mail-network.js --verify-deployed
```

Verify the admin panel's last successful mailbox read, then send a controlled
reply to an existing test case and verify it is filed once. Also check that
queued Sent copies catch up. During an outage, use webmail to review pending
replies. Do not reset cursor documents or delete queues.

If the provider continues to drop TCP connections from verified fixed egress,
the lasting architectural alternative is provider-supported inbound forwarding
to an authenticated email-to-webhook service. The code already has a secret-
authenticated inbound route, but that requires an approved provider and
verified forwarding configuration; it is not part of this patch.

## Testing limitations

Standalone network/IMAP regressions and syntax checks can be run without
cloud access. The complete suite needs the project's npm dependencies.
No changes to production, infrastructure, credentials or DNS were made
during this source-code investigation.
