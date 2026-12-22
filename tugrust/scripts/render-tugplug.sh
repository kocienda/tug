#!/usr/bin/env bash
# render-tugplug.sh — produce the Claude Code plugin from tugplug/.
#
# Usage:
#   render-tugplug.sh <OUT>
#
# OUT is the produced directory, named `tugplug`; an earlier rendering there is
# replaced whole. This is scripts/tugplug-render.ts for callers that may have
# no bun on their PATH: an Xcode build phase started from the Xcode app gets
# only the system's directories, so the usual install places are tried too.

set -euo pipefail

if [ "$#" -ne 1 ]; then
    echo "usage: $(basename "$0") <OUT>" >&2
    exit 2
fi

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BUN="$(PATH="$PATH:${BUN_INSTALL:-$HOME/.bun}/bin:/opt/homebrew/bin:/usr/local/bin" command -v bun || true)"
if [ -z "$BUN" ]; then
    echo "error: bun not found -- it renders tugplug; install it from https://bun.sh" >&2
    exit 1
fi
exec "$BUN" "$REPO_ROOT/scripts/tugplug-render.ts" --out "$1"
