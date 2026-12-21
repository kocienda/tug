#!/usr/bin/env bash
#
# sign-dev-tool.sh — give a cargo-built command-line tool the same code
# identity as the copy Tug.app ships.
#
# Usage:
#   sign-dev-tool.sh <binary> [<identifier>]
#
# Why: the linker signs every cargo build ad hoc, and an ad-hoc binary's
# designated requirement is its own cdhash, which changes on every relink.
# macOS records a Keychain "Always Allow" against the designated requirement,
# so each rebuilt `tugtool` is a stranger to the ChatGPT credential item
# (`dev.tugapp.openai`) and the user is asked again, forever. Signed with the
# Developer ID identity and a fixed identifier, a dev build's requirement is
# the one the bundled `Contents/MacOS/tugtool` has:
#
#   identifier tugtool and anchor apple generic and … certificate
#   leaf[subject.OU] = <team>
#
# so one answer covers the app's copy and every dev build after it, in every
# worktree. See tuglaws/code-signing-mac.md.
#
# Without a Developer ID identity the binary is left as cargo made it, with a
# warning: it runs, and the Keychain asks after each rebuild.

set -euo pipefail

if [ "$#" -lt 1 ] || [ "$#" -gt 2 ]; then
    echo "usage: $(basename "$0") <binary> [<identifier>]" >&2
    exit 2
fi

BINARY="$1"
IDENTIFIER="${2:-$(basename "$BINARY")}"

if [ "$(uname -s)" != "Darwin" ]; then
    exit 0
fi
if [ ! -f "$BINARY" ]; then
    echo "error: $BINARY is not a file" >&2
    exit 1
fi

IDENTITY="$(
    security find-identity -v -p codesigning 2>/dev/null \
        | awk -F'"' '/Developer ID Application:/ {print $2; exit}'
)"
if [ -z "$IDENTITY" ]; then
    echo "warning: no Developer ID Application identity found; $IDENTIFIER stays ad-hoc signed." >&2
    echo "         The Keychain will ask about it again after each rebuild." >&2
    echo "         See DEVELOPING.md to set up the certificate." >&2
    exit 0
fi

# Already carrying the stable requirement: nothing to do, and no rewrite of a
# binary that may be running.
CURRENT="$(codesign -d -r- "$BINARY" 2>&1 || true)"
if grep -q "designated => identifier \"\\{0,1\\}$IDENTIFIER\"\\{0,1\\} and anchor apple generic" <<<"$CURRENT"; then
    exit 0
fi

if ! log="$(codesign --force --sign "$IDENTITY" --identifier "$IDENTIFIER" "$BINARY" 2>&1)"; then
    echo "error: codesign failed for $BINARY" >&2
    echo "$log" >&2
    exit 1
fi
echo "    codesign: $IDENTIFIER signed for development ($IDENTITY)"
