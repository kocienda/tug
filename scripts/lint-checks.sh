#!/usr/bin/env bash
# lint-checks.sh — run one group of the repository's lint checks.
#
#   bash scripts/lint-checks.sh <audit|ts|rust|all>
#
# Every check in the group starts at once, from the repository root, with
# its output held in a log of its own. Each log is printed whole, in the order
# the checks are declared, once that check has ended, followed by `PASS:
# <name>` or `FAIL: <name>` on a line of its own. A failure does not stop the
# group, so one run names every red check; the script exits 1 if any failed.
# Written for the bash 3.2 macOS ships. The `PASS:`/`FAIL:` lines are the items
# `tugtool test run --kind lines` records, which is how `tugtool test last
# --failures` names a red check without a second run (the `lint-*` recipes).
#
# `BUN_HANG_GUARD_MS` is the Justfile's one bun hang guard, passed in by the
# recipes so the value is written once.

set -u
cd "$(dirname "${BASH_SOURCE[0]}")/.." || exit 1

: "${BUN_HANG_GUARD_MS:?set by the Justfile lint recipes}"
guard="--timeout $BUN_HANG_GUARD_MS"

failed=0
logs="$(mktemp -d)"
trap 'rm -rf "$logs"' EXIT
pids=()
names=()
check() {
    local name="$1" command="$2"
    bash -c "$command" >"$logs/$name" 2>&1 &
    pids+=("$!")
    names+=("$name")
}

# Wait for every check started, in the order declared, and print each one's
# log and verdict.
settle() {
    local i verdict
    for i in "${!pids[@]}"; do
        if wait "${pids[$i]}"; then
            verdict=PASS
        else
            verdict=FAIL
            failed=1
        fi
        cat "$logs/${names[$i]}"
        echo "$verdict: ${names[$i]}"
    done
}

audit() {
    check tugplug-lint "bun scripts/tugplug-lint.ts && bun test $guard scripts/__tests__/tugplug-lint.test.ts"
    check tugplug-stages "bun scripts/tugplug-stages.ts && bun test $guard scripts/__tests__/tugplug-stages.test.ts"
    check tugplug-render "bun scripts/tugplug-render.ts --check && bun test $guard scripts/__tests__/tugplug-render.test.ts"
    check identity-lint "bash tugrust/scripts/check-identity.sh --source"
    check recipe-lint "bun scripts/recipe-lint.ts && bun test $guard scripts/__tests__/recipe-lint.test.ts"
    check test-shape-lint "bun scripts/test-shape-lint.ts && bun test $guard scripts/__tests__/test-shape-lint.test.ts"
    check workflow-lint "bun scripts/workflow-lint.ts && bun test $guard scripts/__tests__/workflow-lint.test.ts"
    check deck-globals-lint "bun scripts/deck-globals-lint.ts && bun test $guard scripts/__tests__/deck-globals-lint.test.ts"
    check dev-setup "bun test $guard scripts/__tests__/dev-setup.test.ts"
    check shellcheck "just shellcheck"
    check app-test-foreground-check "just app-test-foreground-check"
    check app-test-covers-check "just app-test-covers-check"
    check build-identity "bash tests/build-info/test-distribution-identity.sh && bash tests/build-info/test-bundle-id-mapping.sh && bash tests/build-info/test-apptest-profile.sh"
    check audit-visibility "cd tugdeck && bun run audit:visibility"
    check audit-motion "cd tugdeck && bun run audit:motion"
    check audit-type-alignment "cd tugdeck && bun run audit:type-alignment"
    check audit-tokens "cd tugdeck && bun run audit:tokens lint"
    check audit-components "cd tugdeck && bun run audit:components && bun test $guard ./scripts/__tests__/component-conformance.test.ts ./scripts/__tests__/component-census.test.ts ./scripts/__tests__/component-reach.test.ts ./scripts/__tests__/component-tokens.test.ts"
    check library-docs-gate "cd tugdeck && bun run docs:gate && bun test $guard ./scripts/__tests__/library-docs-gate.test.ts ./scripts/__tests__/library-docs-stamp.test.ts"
    check theme-token-refs "cd tugdeck && bun run audit:theme-token-refs && bun test $guard ./scripts/__tests__/theme-token-refs.test.ts"
    check verify-pairings "cd tugdeck && bun run verify:pairings"
    check audit-theme-contrast "cd tugdeck && bun run audit:theme-contrast"
    check third-party-notices "bun scripts/third-party-notices.ts --check"
    check slim-tokens "bun tugslim/tools/tokens.ts --check && bun test $guard tugslim/tools/__tests__/tokens.test.ts"
    check slim-icons "bun tugslim/tools/icons.ts --check && bun test $guard tugslim/tools/__tests__/icons.test.ts"
}

ts() {
    check tugdeck-check "cd tugdeck && bun run check"
    check tugdeck-lint "cd tugdeck && bun run lint"
    check tugcode-check "cd tugcode && bun run check"
    check tugcode-lint "cd tugcode && bun run lint"
    check app-test-check "cd tests/app-test && bun run check"
    check app-test-lint "cd tests/app-test && bun run lint"
}

rust() {
    check clippy "cd tugrust && cargo clippy --workspace --all-targets -- -D warnings"
    check fmt "cd tugrust && cargo fmt --all -- --check"
}

case "${1:-}" in
    audit) audit ;;
    ts) ts ;;
    rust) rust ;;
    all) audit; ts; rust ;;
    *)
        echo "usage: $(basename "$0") <audit|ts|rust|all>" >&2
        exit 2
        ;;
esac
settle
exit "$failed"
