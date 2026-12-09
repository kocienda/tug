#!/usr/bin/env bash
# check-identity.sh — refuse a build or a source tree that carries the
# building developer's identity: their username, their home folder, or the
# checkout's place in it.
#
#   check-identity.sh --bundle <path/to/Tug.app>   every byte of Contents/
#   check-identity.sh --source                     the source trees that ship
#
# Nothing is hard-coded about whose identity it is. The patterns come from the
# environment the check runs in, which is the environment that built the
# bundle or that is about to commit the source:
#
#   - $HOME, /Users/$USER and /home/$USER, as a path or a path's prefix;
#   - the checkout root, in its logical and its physical spelling;
#   - $USER as a whole word, case-sensitive, so a lowercase account name in an
#     email or a path is caught and an author's name ("Jane Doe") in a
#     copyright line or a Developer ID is not. A generic build account
#     (`runner`, `root`, …) is not a person, and a word that common would
#     flag prose, so it is checked only as a path;
#   - a `{{cwd}}` or `{{home}}` placeholder followed by the checkout's path, the
#     shape a capture leaves when it replaces the home folder but not the
#     working directory under it.
#
# Allowed: `github.com/$USER/`, the public repository's URLs (the Sparkle
# appcast, the app's links). In a bundle, the bun runtime compiled into
# MacOS/tugcode carries paths from bun's own build machines, which are not
# ours to change, and those are allowed there and nowhere else.
#
# --bundle is run by build-app.sh on the finished bundle, before it is signed
# and before the DMG is made. --source is a `just lint` check; it leaves out
# tests, fixtures and test-only Rust (everything after a file's first
# `#[cfg(test)]`), none of which ships.
#
# Exits 0 when clean, 1 with every finding listed, 2 on a usage error.

set -euo pipefail

usage() {
    echo "usage: $(basename "$0") --bundle <app> | --source" >&2
    exit 2
}

MODE="${1:-}"
case "$MODE" in
    --bundle) [ $# -eq 2 ] || usage; APP="$2" ;;
    --source) [ $# -eq 1 ] || usage ;;
    *) usage ;;
esac

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
REPO_PHYS="$(cd "$REPO_ROOT" && pwd -P)"

# The system grep, not whatever `grep` the PATH finds first: the patterns
# below are POSIX ERE and the check must read the same everywhere.
GREP=/usr/bin/grep
export LC_ALL=C

USER_NAME="${USER:-$(id -un)}"
HOME_DIR="${HOME:-}"

# ERE-escape a literal.
esc() { printf '%s' "$1" | sed -E 's/[][\.*^$+?(){}|]/\\&/g'; }

BOUND='([^A-Za-z0-9._-]|$)'
ALTS=()
add_path() {  # a literal path that must not appear as itself or a prefix
    local p="${1%/}"
    if [ -n "$p" ] && [ "$p" != "/" ] && [ "$p" != "/Users" ] && [ "$p" != "/home" ]; then
        ALTS+=("$(esc "$p")$BOUND")
    fi
}
add_path "$HOME_DIR"
add_path "/Users/$USER_NAME"
add_path "/home/$USER_NAME"
add_path "$REPO_ROOT"
add_path "$REPO_PHYS"
add_path "${REPO_PHYS#/System/Volumes/Data}"

case "$USER_NAME" in
    runner|root|admin|user|ci|build|builder|jenkins) ;;
    *)
        if [ "${#USER_NAME}" -ge 3 ]; then
            ALTS+=("(^|[^A-Za-z0-9_])$(esc "$USER_NAME")([^A-Za-z0-9_]|$)")
        fi
        ;;
esac

# The checkout's path below the home folder, as a capture placeholder leaves
# it (`{{cwd}}/Mounts/src/tug`) or a home-folder remap does (`~/Mounts/src/tug`),
# and the placeholder shape for any checkout name.
PLACEHOLDER='\{\{(cwd|home)\}\}/'
HOME_RELATIVE='(\{\{(cwd|home)\}\}|~)/'
# Every spelling of the checkout, with the Data volume's firmlink prefix
# taken off so a physical path compares with $HOME.
for repo in "$REPO_ROOT" "$REPO_PHYS" "${REPO_PHYS#/System/Volumes/Data}"; do
    case "$repo/" in
        "${HOME_DIR%/}/"?*)
            REL="${repo#"${HOME_DIR%/}/"}"
            ALTS+=("$HOME_RELATIVE$(esc "$REL")$BOUND")
            ;;
    esac
done
ALTS+=("$PLACEHOLDER([^\"'/[:space:]]+/)+$(esc "$(basename "$REPO_PHYS")")$BOUND")

FORBIDDEN="$(IFS='|'; echo "${ALTS[*]}")"

# Remove what is allowed from one finding's text, so what is left can be
# tested again. A line that carried only allowed strings comes back clean.
strip_allowed() {  # <file> ; text on stdin
    local file="$1"
    local sed_args=(-E -e "s#github\\.com/$(esc "$USER_NAME")/##g")
    case "$file" in
        */Contents/MacOS/tugcode)
            sed_args+=(-e 's#/Users/runner/work/_temp/webkit-release/##g'
                       -e 's#/home/runner/\.cargo/registry/##g')
            ;;
    esac
    sed "${sed_args[@]}"
}

FOUND=0
report() {  # <file> <text>
    local file="$1" text="$2" left
    left="$(printf '%s\n' "$text" | strip_allowed "$file")"
    if printf '%s\n' "$left" | $GREP -qE "$FORBIDDEN"; then
        printf '  %s: %s\n' "${file#"$ROOT_FOR_DISPLAY"/}" "$text"
        FOUND=$((FOUND + 1))
    fi
}

# Each hit with up to 48 printable bytes either side, so a finding in a
# binary reads as the string it sits in.
CONTEXT="[[:print:]]{0,48}($FORBIDDEN)[[:print:]]{0,48}"

if [ "$MODE" = "--bundle" ]; then
    [ -d "$APP/Contents" ] || { echo "error: no Contents/ in $APP" >&2; exit 2; }
    ROOT_FOR_DISPLAY="$APP"
    echo "==> Checking $APP for the build machine's identity (user $USER_NAME)"
    # One pass to find the files, then the context pass on those alone. Both
    # read the raw bytes. `strings` would be faster, but macOS `strings` does
    # not read a Mach-O symbol table, which is where a debug map keeps the
    # paths it names, so it would pass a binary that carries them.
    while IFS= read -r file; do
        hits="$({ $GREP -aoE "$CONTEXT" "$file" || true; } | sort -u)"
        if [ -z "$hits" ]; then
            # The first pass matched and no printable context holds it:
            # still a finding, named by its file.
            printf '  %s: (a match outside any printable run)\n' "${file#"$ROOT_FOR_DISPLAY"/}"
            FOUND=$((FOUND + 1))
            continue
        fi
        while IFS= read -r text; do
            report "$file" "$text"
        done <<< "$hits"
    done < <($GREP -rlaE "$FORBIDDEN" "$APP/Contents" || true)
else
    ROOT_FOR_DISPLAY="$REPO_ROOT"
    cd "$REPO_ROOT"
    # What ships: the deck and the protocol it bundles, the bridge, the
    # plugin, the capabilities snapshot, the app's Swift and the Rust that
    # builds every binary. Tests and fixtures never ship.
    SCOPES=(tugdeck/src tugdeck/styles tugdeck/index.html tugdeck/crates tugproto
            tugcode/src tugplug capabilities tugapp/Sources tugrust/crates)
    TEST_PATHS='(^|/)(__tests__|tests?|testing|fixtures|benches|full-lane)/|\.test\.[cm]?[jt]sx?$|_tests?\.rs$|_cases\.json$|(^|/)test-[^/]*\.ts$'
    while IFS= read -r file; do
        [ -f "$file" ] || continue
        case "$file" in
            *.rs)
                # Only what precedes the first #[cfg(test)] ships.
                awk '/^[[:space:]]*#\[cfg\(test\)\]/ { exit } { print FILENAME ":" FNR ":" $0 }' "$file" \
                    | { $GREP -aE "$FORBIDDEN" || true; }
                ;;
            *)
                $GREP -HnaE "$FORBIDDEN" "$file" || true
                ;;
        esac
    done < <(git ls-files -co --exclude-standard -- "${SCOPES[@]}" | $GREP -vE "$TEST_PATHS") \
        > "${TMPDIR:-/tmp}/check-identity.$$"
    while IFS= read -r line; do
        file="${line%%:*}"
        report "$file" "${line#*:}"
    done < "${TMPDIR:-/tmp}/check-identity.$$"
    rm -f "${TMPDIR:-/tmp}/check-identity.$$"
fi

if [ "$FOUND" -gt 0 ]; then
    echo "error: $FOUND place(s) carry the build machine's identity (user $USER_NAME, home ${HOME_DIR:-unset})." >&2
    echo "       A string in source: replace it with a neutral example such as /Users/you/src/tug." >&2
    echo "       A build path in a binary: remap or strip it where the binary is built" >&2
    echo "       (build-release-inputs.sh for Rust, build-app.sh for the app executable)." >&2
    exit 1
fi
echo "    clean: no username, home folder or checkout path"
