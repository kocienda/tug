#!/usr/bin/env bash
# Print the xcodebuild container Tug is built from, as two lines: the flag,
# then its path.
#
# With TUG_SLIM_DIR unset this is the project, and slim is the version
# Tug.xcodeproj pins:
#
#   -project
#   tugapp/Tug.xcodeproj
#
# With TUG_SLIM_DIR naming a clone of slim, it is a workspace holding the
# project and that clone. Xcode takes a package in the workspace in place of a
# remote one of the same name, and the name is the folder's, so the clone's
# folder must be called `slim`. `xcodebuild -project` ignores such a workspace,
# even the project's own, which is why the flag changes too.
#
# The workspace is written under the DerivedData directory given, never in the
# checkout, so there is nothing to commit. It starts from the project's own
# Package.resolved: without one, Xcode would resolve every other package afresh
# and take newer versions than Tug pins. Xcode drops slim's pin from that copy
# and leaves the project's alone.
#
# Usage, from the checkout's root:
#   xcode-container.sh <derived-data-path>

set -euo pipefail

DERIVED="${1:-}"
if [ -z "$DERIVED" ]; then
    echo "usage: $0 <derived-data-path>" >&2
    exit 1
fi

PROJECT="tugapp/Tug.xcodeproj"
if [ -z "${TUG_SLIM_DIR:-}" ]; then
    printf '%s\n' -project "$PROJECT"
    exit 0
fi

if [ ! -f "$TUG_SLIM_DIR/Package.swift" ]; then
    echo "error: TUG_SLIM_DIR=$TUG_SLIM_DIR is not a clone of slim: it has no Package.swift" >&2
    exit 1
fi
SLIM="$(cd "$TUG_SLIM_DIR" && pwd)"
if [ "$(basename "$SLIM")" != "slim" ]; then
    echo "error: TUG_SLIM_DIR=$SLIM must be a folder named slim, or Xcode uses the pinned version instead" >&2
    exit 1
fi

xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/"/\&quot;/g'; }

WORKSPACE="$DERIVED/TugLocalSlim.xcworkspace"
PINS="xcshareddata/swiftpm"
mkdir -p "$WORKSPACE/$PINS"
cp "$PROJECT/project.xcworkspace/$PINS/Package.resolved" "$WORKSPACE/$PINS/Package.resolved"
cat >"$WORKSPACE/contents.xcworkspacedata" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<Workspace version="1.0">
   <FileRef location="absolute:$(xml "$(pwd)/$PROJECT")"></FileRef>
   <FileRef location="absolute:$(xml "$SLIM")"></FileRef>
</Workspace>
EOF

echo "==> Building against the slim in $SLIM (TUG_SLIM_DIR), not the pinned version" >&2
printf '%s\n' -workspace "$WORKSPACE"
