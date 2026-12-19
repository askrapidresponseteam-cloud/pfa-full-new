# Channel Partners

How PFA's website offers a partner's service, counts what came of it, and lets
PFA switch it on and off. Built 19 Dec 2026 (v1.730). First partner: Conbun,
online vet consultation. Nothing in the code is specific to Conbun: a second
partner is added in the panel, with no code change.

## What it is, in one screen

| Part | Where | What it does |
| --- | --- | --- |
| Public journey | `online-vet.html`, `assets/online-vet.js` | The service in PFA's own design. Name, price and wording come from the panel. |
| Cards | home page and Find help (`assets/partner-cards.js`) | Hidden until the server says the service is open. |
| Panel section | admin panel, Channel Partners (`assets/admin-channels.js`) | Partners, services, switches, placements, integration, partner users, numbers, referrals, change log. |
| Partner portal | `/partner-portal/` | The partner's own numbers, referrals, integration tools and reports. Its own data only. |
| API | `/api/v1/...` (`lib/routes/channel/v1.js`) | Referrals, events, bookings, signed webhooks. |
| Partner kit | `/partner-kit/` | OpenAPI specification, Postman collection, onboarding guide. |
| Mock partner | `tools/mock-partner-api.js` | Stands in for a partner's API and sends signed test events. |

API: application programming interface. Webhook: a message one system sends
another when something happens. OpenAPI: a standard description of an API.

## The rules it keeps

1. PFA charges nothing and collects nothing. The visitor pays the partner.
2. A redirect to the partner is never a booking. Payment, confirmation,
   fulfilment, cancellation and refunds are recorded only from the partner
   (signed event, API answer or imported report). PFA's own page is refused
   if it tries to claim them.
3. A stage the integration cannot report is shown as "Not reported", never 0.
4. Sandbox is never shown to visitors and never counted. Trial data is seen
   only by ticking "Show trial (sandbox) data", and says so on screen.
5. Switches act within about ten seconds, with nothing redeployed, on the
   page, the menus, the cards and the API. History and bookings already made
   are kept, and a visitor can still open a booking they made.
6. If the server cannot tell whether a service is open, it is hidden.
7. A partner sees its own data only. The partner comes from the signed-in
   account, never from the request. A visitor's name, phone and email are
   never shown to a partner and never sent to one.
8. Commercial arrangements are off until a super administrator approves one.
   Nothing is ever deducted from a customer's payment.
9. Every change is in the audit log: who, when, from what, to what, and why.

## Integration models

| Model | Visitor | Partner builds | PFA can report |
| --- | --- | --- | --- |
| A. Native API | Books, pays and consults inside PFA's page | The partner API and signed events | Every stage |
| B. Tracked redirect with signed events | Details on PFA's page, then the partner's page | Reads `pfa_ref`, sends signed events | To the handover, then what events say |
| C. Tracked redirect with a report | Same as B | Reads `pfa_ref`, uploads a CSV report | To the handover, then what the report says |

CSV: comma-separated values, a spreadsheet file. Conbun has given PFA nothing
yet, so it is seeded as a draft, in sandbox, Model C, with its service
unconfirmed. Nothing of it is visible to visitors.

## Going live with Conbun

1. Panel, Channel Partners, Conbun, Details: name, logo, contact, support
   line, terms, integration model.
2. The service: confirm the name, price and wording with Conbun, set the
   handover address (Models B and C), then tick "The partner has confirmed".
3. Preview link: try the whole journey in sandbox.
4. The partner's own users: add Conbun's people; each gets a setup link.
5. Integration: make the signing secret (Conbun can also do this in the
   portal). For Model A, enter the base address and only the paths Conbun
   confirms.
6. Switch the service on, activate the partner, then switch Sandbox off.

## Roles

| Role | How it is given | Can |
| --- | --- | --- |
| PFA Super Administrator | super admin | Everything, and approving a commercial arrangement |
| PFA Partner Manager | modules Channel Partners and Channel Partners: manage | Manage partners, services, switches, integration, users; all numbers |
| PFA Analytics Viewer | module Channel Partners | Read the numbers and referrals |
| PFA Finance Viewer | modules Channel Partners and Channel Partners: finance | Numbers with booking value; the commercial arrangement |
| Partner Administrator | added in the panel | Portal: everything, including the signing secret |
| Partner Operations User | added in the panel | Portal: numbers and report upload |
| Partner Analytics Viewer | added in the panel | Portal: numbers only |

## Data (Firestore, server only)

`channelPartners`, `partnerServices`, `partnerLocations`, `partnerUsers`,
`partnerIntegrations`, `partnerSecrets` (sealed), `partnerAgreements`,
`partnerPlacements`, `partnerCampaigns`, `referrals`, `referralEvents`,
`partnerBookings`, `partnerWebhookEvents`, `partnerDailyMetrics`,
`partnerDailyVisitors`, `integrationErrors`, `reconciliationRuns`,
`partnerSetup`. `firestore.rules` shuts browsers out of all of them. The exact
names are in `lib/channel/model.js`.

Retention: a visitor's name, phone, email and issue are removed from a
booking 180 days after it was made (or earlier from the referral's page in
the panel, with a reason). The anonymous referral stays for the numbers.

## Setup

- `PFA_PARTNER_KEY` (optional): the key that seals partner secrets. Unset,
  `CRON_SECRET` is used. Set once; changing it means making each partner's
  signing secret again.
- No new scheduled job and no new cost: the retry of kept events and the
  tidy run inside the existing ten-minute worker.
- Deploy as usual. No index needs creating.

## Tests

`test/channel-partners.test.js` covers the acceptance criteria: switches,
sandbox separation, attribution without personal data, verified-only stages,
signed events (bad signature, stale, replay, duplicate, out of order, unknown
referral), report import, tenant isolation, roles, audit, retention, Model A
against the mock partner, and the pages themselves.

## Adding the next partner

Panel, Channel Partners, Add a partner. Give it an ID (permanent), add its
service with the website page that carries the journey, and follow "Going
live" above. A partner whose API differs from the proposed contract gets a
small adapter in `lib/channel/adapters/` (see `conbun.js` for the shape).
