#!/bin/bash
# PFA's own fixed address for mail (20 Dec 2026). Run once; running it again
# changes nothing that is already there.
#
# Why: GoDaddy keeps refusing the website's mail connections because Google's
# functions call out from addresses shared with every other Google customer.
# This makes, in project pfa-new-website, region us-central1 (where the two
# mail functions run):
#   network   pfa-mail          PFA's own private network
#   subnet    pfa-mail-us       10.124.0.0/26, for the two mail functions
#   address   pfa-mail-ip       one reserved public address, PFA's alone
#   router    pfa-mail-router   and its Cloud NAT gateway pfa-mail-nat, which
#   nat       pfa-mail-nat      sends the functions' traffic out from that address
# Google bills the reserved address and the NAT gateway by the hour (about
# 5 US dollars a month for PFA's mail; see Google's Cloud NAT price list).
# The next deploy (scripts/mail-network.js) sees the network and moves the
# two mail functions onto it. Nothing else of the website changes.
set -u
PROJECT="${PFA_PROJECT:-pfa-new-website}"
REGION="${PFA_MAIL_GATE_REGION:-us-central1}"
say() { printf '%s\n' "$*"; }

if ! command -v gcloud >/dev/null 2>&1; then
  if command -v brew >/dev/null 2>&1; then
    say "==> Installing the Google Cloud command line (gcloud), once"
    brew install --cask google-cloud-sdk || { say "Could not install gcloud. Install it from https://cloud.google.com/sdk/docs/install and run this again."; exit 1; }
    for f in /opt/homebrew/share/google-cloud-sdk/path.bash.inc /usr/local/share/google-cloud-sdk/path.bash.inc; do [ -f "$f" ] && . "$f"; done
  fi
fi
command -v gcloud >/dev/null 2>&1 || { say "gcloud is not installed. Install it from https://cloud.google.com/sdk/docs/install and run this again."; exit 1; }

if [ -z "$(gcloud auth list --filter=status:ACTIVE --format='value(account)' 2>/dev/null)" ]; then
  say "==> Sign in to Google Cloud in the browser that opens (use the account that owns $PROJECT)"
  gcloud auth login || exit 1
fi
G=(gcloud --project "$PROJECT" --quiet)

say "==> Turning on the Compute API (networks)"
"${G[@]}" services enable compute.googleapis.com || exit 1

have() { "${G[@]}" "$@" >/dev/null 2>&1; }
step() { local what="$1"; shift; if have "$@" ; then say "  $what: already there"; return 1; fi; return 0; }

if step "network pfa-mail" compute networks describe pfa-mail; then
  "${G[@]}" compute networks create pfa-mail --subnet-mode=custom || exit 1
fi
if step "subnet pfa-mail-us" compute networks subnets describe pfa-mail-us --region "$REGION"; then
  "${G[@]}" compute networks subnets create pfa-mail-us --network=pfa-mail --region="$REGION" --range=10.124.0.0/26 --enable-private-ip-google-access || exit 1
fi
if step "address pfa-mail-ip" compute addresses describe pfa-mail-ip --region "$REGION"; then
  "${G[@]}" compute addresses create pfa-mail-ip --region="$REGION" || exit 1
fi
if step "router pfa-mail-router" compute routers describe pfa-mail-router --region "$REGION"; then
  "${G[@]}" compute routers create pfa-mail-router --network=pfa-mail --region="$REGION" || exit 1
fi
if step "nat pfa-mail-nat" compute routers nats describe pfa-mail-nat --router=pfa-mail-router --region "$REGION"; then
  "${G[@]}" compute routers nats create pfa-mail-nat --router=pfa-mail-router --region="$REGION" \
    --nat-custom-subnet-ip-ranges=pfa-mail-us --nat-external-ip-pool=pfa-mail-ip || exit 1
fi

IP="$("${G[@]}" compute addresses describe pfa-mail-ip --region "$REGION" --format='value(address)' 2>/dev/null)"
say ""
say "PFA's fixed mail address: ${IP:-unknown}"
say "Verifying the complete network before allowing deployment..."
node "$(dirname "$0")/mail-network.js" || exit 1
say "The next deploy moves the two mail functions onto it. Verify after deployment with node scripts/mail-network.js --diagnose."
