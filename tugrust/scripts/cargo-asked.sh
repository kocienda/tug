#!/usr/bin/env bash
# cargo-asked.sh — run cargo after asking burse how much of this Mac it may use.
#
#     cargo-asked.sh build -p tugtool
#     cargo-asked.sh nextest run -p tugcast
#
# Run it where cargo would be run, with cargo's own words. It is for the
# recipes and scripts that start cargo themselves. A cargo run that goes
# through `tugtool test run` is asked for there, and is not started by this.
#
# A build is asked for by job slots, as wide as the Mac, which burse takes
# some of back while others need the cores. A test run is asked for by cores,
# and told how many it may use for its build and its tests by environment. On
# a Mac with no burse both are as wide as cargo is by itself.
set -euo pipefail

# shellcheck source=tugrust/scripts/burse.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/burse.sh"

CORES="$(sysctl -n hw.ncpu)"
case "${1:-}" in
    nextest | test)
        # A width that is already in the environment is one the caller chose.
        # shellcheck disable=SC2016  # The shell that burse starts expands these.
        burse_run --cores "$CORES" --what "cargo $1" -- /bin/sh -c \
            ': "${CARGO_BUILD_JOBS:=$BURSE_CORES}" "${NEXTEST_TEST_THREADS:=$BURSE_CORES}" "${RUST_TEST_THREADS:=$BURSE_CORES}"
              export CARGO_BUILD_JOBS NEXTEST_TEST_THREADS RUST_TEST_THREADS
              exec "$@"' sh cargo "$@"
        ;;
    *)
        burse_run --jobs "$CORES" --what "cargo ${1:-}" -- cargo "$@"
        ;;
esac
