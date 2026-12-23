#!/bin/bash
set -euo pipefail

# test-xcode-container.sh — what `just app-debug` hands xcodebuild, with and
# without TUG_SLIM_DIR. Runs the script against a scratch folder (no
# xcodebuild), so it is fast and hermetic.

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT="$REPO_ROOT/tugrust/scripts/xcode-container.sh"
PINS="xcshareddata/swiftpm/Package.resolved"
cd "$REPO_ROOT"

WORK="$(cd "$(mktemp -d)" && pwd)"
trap 'rm -rf "$WORK"' EXIT
FAIL=0
check() {
    if [ "$2" = "$3" ]; then
        printf '  ok    %s\n' "$1"
    else
        printf '  FAIL  %s: got %s, expected %s\n' "$1" "$2" "$3"
        FAIL=1
    fi
}
refused() { if env TUG_SLIM_DIR="$1" bash "$SCRIPT" "$WORK/dd" >/dev/null 2>&1; then echo no; else echo yes; fi; }

check "unset builds the project" \
    "$(env -u TUG_SLIM_DIR bash "$SCRIPT" "$WORK/dd" | tr '\n' ' ')" "-project tugapp/Tug.xcodeproj "
check "unset writes nothing" "$(test -e "$WORK/dd" && echo wrote || echo nothing)" "nothing"

mkdir -p "$WORK/empty/slim" "$WORK/other" "$WORK/a & b/slim"
touch "$WORK/other/Package.swift" "$WORK/a & b/slim/Package.swift"
check "a folder with no package is refused" "$(refused "$WORK/empty/slim")" "yes"
check "a clone not named slim is refused" "$(refused "$WORK/other")" "yes"

OUT="$(env TUG_SLIM_DIR="$WORK/a & b/slim/" bash "$SCRIPT" "$WORK/dd" 2>/dev/null)"
WORKSPACE="$WORK/dd/TugLocalSlim.xcworkspace"
check "a clone builds the workspace" "$OUT" "-workspace"$'\n'"$WORKSPACE"
check "the workspace names the project, then the clone" \
    "$(xmllint --xpath '//FileRef/@location' "$WORKSPACE/contents.xcworkspacedata" | sed -e 's/^ *location="absolute://' -e 's/"$//' -e 's/&amp;/\&/' | tr '\n' '|')" \
    "$REPO_ROOT/tugapp/Tug.xcodeproj|$WORK/a & b/slim|"
check "the workspace starts from the project's pins" \
    "$(cmp -s "tugapp/Tug.xcodeproj/project.xcworkspace/$PINS" "$WORKSPACE/$PINS" && echo same || echo differs)" "same"

exit "$FAIL"
