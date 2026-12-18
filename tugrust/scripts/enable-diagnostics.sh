#!/usr/bin/env bash
# enable-diagnostics.sh — turn Settings → Diagnostics on in an instance's bank,
# before the app launches.
#
#   bash tugrust/scripts/enable-diagnostics.sh <app-bundle> <instance-id>
#
# A rehearsal that launches under TUG_SPARKLE_FEED needs it: the Mac app
# honours the feed override only when Diagnostics was on at launch, and the
# switch has no environment or build exemption, so the rehearsal does what a
# user does, in the bank the instance opens. It writes with the bundle's own
# `tugbank`, so the bank format is the one that app reads.
#
# The switch stays on afterwards, and the app shows "Diagnostics on" while it
# is; turn it off in Settings → Diagnostics when the rehearsal is done.

set -euo pipefail

APP_DIR="${1:?usage: enable-diagnostics.sh <app-bundle> <instance-id>}"
INSTANCE_ID="${2:?usage: enable-diagnostics.sh <app-bundle> <instance-id>}"

TUGBANK="$APP_DIR/Contents/MacOS/tugbank"
if [ ! -x "$TUGBANK" ]; then
    echo "error: no tugbank in $APP_DIR/Contents/MacOS" >&2
    exit 1
fi

if [ -n "${TUG_DATA_DIR:-}" ]; then
    ROOT="$TUG_DATA_DIR/Tug"
else
    ROOT="$HOME/Library/Application Support/Tug"
fi
BANK="$ROOT/instances/$INSTANCE_ID/tugbank.db"
mkdir -p "$(dirname "$BANK")"

"$TUGBANK" --path "$BANK" write dev.tugapp.diagnostics enabled --type bool true
echo "==> Diagnostics on for $INSTANCE_ID (turn it off in Settings → Diagnostics when done)"
