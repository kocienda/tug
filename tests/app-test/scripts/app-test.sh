#!/usr/bin/env bash
# app-test.sh — the body of `just app-test`, which execs it with its FILES.
#
# Run it through `just app-test [FILES…]`: the gate below re-executes the run
# through `just --quiet app-test`, so the recipe stays the door.
#
# Deliberately NOT `set -e` — we want to keep iterating past per-
# file failures so the summary captures every file's status.
set -uo pipefail

# A recipe runs from the justfile's directory; so does this script, wherever it
# is called from. REPO_ROOT stands where the recipe read `justfile_directory()`.
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd -P)"
cd "$REPO_ROOT" || exit 1

# Repo universe. Names the checkout that owns this run's repo universe,
# which is always the one the recipe was invoked from — worktree or main.
#
# Every `tugtool arc` verb resolves a repo root before it does anything
# (tugarc-core::ops::main_repo_root, via tugtool-core's
# find_repo_root_from), and that resolution hops from a linked worktree to
# the checkout that owns its common dir. Unscoped, a fixture arc made from
# a worktree is therefore created against the base checkout while the app
# under test has the WORKTREE open — the lane can never list the arc its
# own fixture just made, and the run leaves branches, worktrees and
# arc-log lines in someone else's checkout.
#
# The export names the owner instead of letting the hop assume it, so
# fixtures are born, listed, joined and torn down inside the checkout under
# test. The semantics — containment, canonicalization, and what an invalid
# universe does — are specified beside find_repo_root_from in
# tugrust/crates/tugtool-core/src/worktree.rs. It reaches the app through
# forwardableEnv (every TUG* var), and tugcast inherits it from the app.
export TUG_REPO_UNIVERSE="$(pwd -P)"

# App-test always drives the dedicated `dev.tugapp.app.apptest`
# identity — the same one `build-app` produces and `app-test-grant`
# granted AX to. This is baked in (no env-var prefix) so the build
# and the run can never disagree on which bundle to launch.
: "${TUG_FORCE_BUNDLE_ID:=dev.tugapp.app.apptest}"
export TUG_FORCE_BUNDLE_ID

# Worktree identity. Scopes the per-launch instance ids
# (apptest-<wtslug>-<uuid>, minted by the harness from
# TUG_APPTEST_ID_PREFIX) and every destructive sweep below to THIS
# worktree, so one worktree's run can never stop another worktree's
# instances, wipe its data dirs, or reap its tmux server. Same
# branch → slug derivation as bundle-id-from-cwd.sh.
if BRANCH="$(git rev-parse --abbrev-ref HEAD 2>/dev/null)" && [ "$BRANCH" != "HEAD" ]; then :; else
    SHA="$(git rev-parse HEAD 2>/dev/null | cut -c1-8)"
    BRANCH="detached-${SHA:-unknown}"
fi
WTSLUG="$(bash tugrust/scripts/branch-slug.sh "$BRANCH")"
export TUG_APPTEST_ID_PREFIX="apptest-${WTSLUG}"

# One app-test invocation at a time, machine-wide. Native CGEvent
# input, app activation, and key-window status are login-session
# singletons — two concurrent runs would interleave each other's
# gestures no matter how well files and ports are namespaced. The
# gate is a localhost port bind (tugtool host gate; kernel-released on
# any death, no lock file): the whole invocation — clean slate,
# build-if-missing, dist refresh, every file, exit cleanup — runs
# under it, so one run completes before the next begins. A waiting
# invocation prints who holds the gate and since when.
if [ "${TUG_APPTEST_GATED:-}" != "1" ]; then
    if [ ! -x tugrust/target/debug/tugtool ]; then
        echo "==> building tug (needed for the app-test gate)…"
        (cd tugrust && bash scripts/cargo-asked.sh build -p tugtool >/dev/null)
    fi

    # Most tests now run in the background and are nobody's business but
    # this shell's. A few genuinely cannot — their subject IS activation —
    # so they launch with `foreground: true` and take the screen. Those get
    # announced first, because a run that seizes the machine mid-thought
    # with no warning is the thing this gate exists to prevent.
    #
    # The question is RAISED here and answered later. It does not block:
    # the background tests start immediately and the screen-takers are run
    # last, by which time the answer has usually already arrived. Anything
    # that needed no permission must never wait on something that did.
    #
    # And it always arrives — the question carries `--unattended run-all`,
    # so thirty seconds of nobody saying otherwise IS the answer. Waiting
    # forever for a developer who has left the room was the same failure in
    # a slower form: the run stopped, and nothing was on screen to notice.
    #
    # It is raised before the gate re-exec, and never while holding the
    # gate — a run waiting on a human would otherwise block every other
    # worktree's run for as long as the dialog sat unanswered. The asker is
    # a detached process; the answer reaches the gated child through a file
    # named in $TUG_APPTEST_ASK_OUT.
    #
    # TUG_APPTEST_ASSUME=all|background|cancel answers ahead of time and
    # raises nothing. `cancel` is checked here, before any work starts,
    # because as an explicit directive it means "run nothing" — whereas
    # declining the DIALOG only skips the screen-takers, the background run
    # having already happened.
    if [ "${TUG_APPTEST_ASSUME:-}" = "cancel" ]; then
        echo "==> TUG_APPTEST_ASSUME=cancel — nothing was run." >&2
        exit 1
    fi

    if [ -z "${TUG_APPTEST_ASSUME:-}" ]; then
        if [ -z "$*" ]; then
            ASK_FILES="$(cd tests/app-test && bun scripts/select-tests.ts --core)"
        else
            ASK_FILES="$(printf '%s\n' "$@")"
        fi
        # ASK_FILES is a newline-separated list, split into arguments on purpose.
        # shellcheck disable=SC2086
        FG_FILES="$(cd tests/app-test && bun scripts/select-tests.ts --foreground $ASK_FILES)"

        if [ -n "$FG_FILES" ]; then
            FG_COUNT="$(printf '%s\n' "$FG_FILES" | grep -c .)"

            # Two choices, because by the time this is answered the
            # background run is already under way — "cancel everything" is
            # no longer a coherent thing to offer. Declining is last, which
            # is what Escape chooses.
            #
            # Neither the question nor its options carry a description.
            # The dialog renders a two-option question as a single header
            # row, and there is nothing to put on the rows it no longer
            # has: the test names are in the run's own report, and the
            # option descriptions only ever restated the labels.

            # The question is a chance to intervene, not a request for
            # permission: unanswered, it runs them. A developer at the
            # keyboard has the countdown to say otherwise (or Escape, which
            # says it immediately); a developer who has walked away no
            # longer leaves the run parked in a dialog nobody is reading.
            # TUG_APPTEST_COUNTDOWN overrides it — mostly for tests, which
            # cannot afford to sit out the real one.
            FG_COUNTDOWN_SECS="${TUG_APPTEST_COUNTDOWN:-30}"

            ASK_OUT="$(mktemp -t apptest-ask.XXXXXX)"
            export TUG_APPTEST_ASK_OUT="$ASK_OUT"
            (
                CHOICE="$(tugrust/target/debug/tugtool host ask \
                    ${TUG_INSTANCE:+--instance "$TUG_INSTANCE"} \
                    --title "$FG_COUNT app-test(s) want to take over the screen" \
                    --timeout-secs "$FG_COUNTDOWN_SECS" \
                    --unattended run-all \
                    --option "run-all:Run" \
                    --option "background:Skip" \
                    2>/dev/null)"
                ASK_STATUS=$?
                printf '%s\n%s\n' "$ASK_STATUS" "$CHOICE" > "$ASK_OUT.part"
                # Rename so the reader never sees a half-written answer.
                mv "$ASK_OUT.part" "$ASK_OUT.done"
            ) &
            # Hand the asker's pid forward so the gated child can reap it.
            # `disown` detaches it from THIS shell, which `exec` is about to
            # replace; without the pid, a ^C'd run would leave the question
            # standing in the Session card with nobody left to hear it.
            export TUG_APPTEST_ASK_PID=$!
            export TUG_APPTEST_COUNTDOWN="$FG_COUNTDOWN_SECS"
            disown 2>/dev/null || true
        fi
    fi

    export TUG_APPTEST_GATED=1
    # `--quiet` on the inner invocation, because a failing run otherwise
    # reports `error: Recipe \`app-test\` failed with exit code 1` twice —
    # once from the inner `just` under the gate and once from this one, the
    # recipe having re-exec'd itself. Quiet suppresses only that line; the
    # exit code, and everything the recipe body prints, are unchanged.
    #
    # Inside the gate, once it is held, the run asks burse for a quiet Mac:
    # while it runs, every other project that asks is told to keep to one
    # core, so a timing in a test is not spoiled by somebody else's build.
    # The gate is what keeps two runs apart, and burse is only advice. So the
    # wait for quiet is a short one, since other runs stand behind the gate,
    # and the run then starts whatever the answer. With no burse it starts at
    # once, as it did before.
    exec tugrust/target/debug/tugtool host gate run --name apptest --label "$WTSLUG" -- \
        tugrust/scripts/burse-run.sh --quiet --wait=60 --what "app-test · $WTSLUG" -- just --quiet app-test "$@"
fi
echo "==> app-test instance prefix: $TUG_APPTEST_ID_PREFIX"

export TUG_PRODUCT_NAME="$(bash tugrust/scripts/product-name-from-cwd.sh debug)"
PRODUCT_NAME="$TUG_PRODUCT_NAME"
APP_DIR="$(bash tugrust/scripts/derived-data-path.sh debug)/Build/Products/Debug/${PRODUCT_NAME}.app"
APP_BIN="$APP_DIR/Contents/MacOS/${PRODUCT_NAME}"
# Build-if-missing: one command does the whole thing. Only builds when
# the bundle is ABSENT — changed Swift/Rust/harness source needs an
# explicit `just app-test-build` to force a fresh build. The build
# goes to the app-test variant's own DerivedData, never touching a
# live `app-debug` bundle.
if [ ! -x "$APP_BIN" ]; then
    echo "==> ${PRODUCT_NAME}.app not built yet — building once (slow only the first time)…"
    just build-app
fi

# Surface the identity we're about to drive and confirm the built
# bundle matches it. The Accessibility (AX) grant is keyed on this
# bundle ID's designated requirement; a mismatch fails the
# native-event preflight. The grant is given once via
# `just app-test-grant` and carries across every worktree.
# See tuglaws/code-signing-mac.md.
BUILT_BUNDLE_ID="$(plutil -extract CFBundleIdentifier raw "$APP_DIR/Contents/Info.plist" 2>/dev/null || echo '?')"
echo "==> app-test bundle id: $BUILT_BUNDLE_ID (identity: $TUG_FORCE_BUNDLE_ID)"
# The deck this run serves is the dist the refresh below builds, so the
# reach instrumentation follows the run's own environment, never how the
# bundle was built. Say which deck it is.
if [ "${TUG_APPTEST_REACH:-}" = "1" ]; then
    echo "==> deck instrumented for reach (TUG_APPTEST_REACH=1)"
fi
if [ "$BUILT_BUNDLE_ID" != "$TUG_FORCE_BUNDLE_ID" ]; then
    echo "[warn] built bundle is $BUILT_BUNDLE_ID but app-test drives $TUG_FORCE_BUNDLE_ID." >&2
    echo "       Run 'just build-app' to rebuild the app-test bundle." >&2
fi

# Refresh tugdeck/dist so the harness (which loads prod-built
# static files via tugcast's ServeDir, not Vite — see the
# TUGAPP_APP_TEST branch in AppDelegate.loadPreferences)
# reflects current source. A failed build MUST abort the run:
# continuing would silently test whatever stale dist is on disk,
# producing verdicts about old code.
# Its stderr is held rather than printed: a green build's rollup
# chunking advisories are several screens of noise ahead of the summary,
# and they are the same thing the per-file stream is being quieted for.
# On failure every held line is printed before aborting.
DIST_LOG="$(mktemp -t apptest-dist.XXXXXX)"
if ! (cd tugdeck && bun run build >/dev/null 2>"$DIST_LOG"); then
    cat "$DIST_LOG" >&2
    rm -f "$DIST_LOG"
    echo "[app-test] tugdeck dist build FAILED — aborting; a stale dist would test old code." >&2
    echo "           Run 'cd tugdeck && bunx vite build' to see the build error." >&2
    exit 1
fi
rm -f "$DIST_LOG"

# Clean slate before the first spawn: wipe THIS WORKTREE's
# apptest data dirs from earlier runs and stop any of its tugcasts
# that are still alive. Every match is scoped to
# $TUG_APPTEST_ID_PREFIX — another worktree's instances, like a
# developer's `app-debug` / `app-release`, are structurally out of
# reach (and the gate above means none should be running anyway).
rm -rf "$HOME/Library/Application Support/Tug/instances/${TUG_APPTEST_ID_PREFIX}-"* 2>/dev/null || true
while read -r ID; do
    case "$ID" in "${TUG_APPTEST_ID_PREFIX}-"*)
        tugrust/target/debug/tugtool host instance stop "$ID" --timeout 2 >/dev/null 2>&1 || true ;;
    esac
done < <(tugrust/target/debug/tugtool host instance list 2>/dev/null | tail -n +2 | awk '{print $1}')
# Registry-blind orphan backstop. An app that spawned but hung
# BEFORE its test socket accepted (e.g. a mid-run dist rebuild
# broke the splash load) is invisible to every layer above: the
# harness's connect-failure catch kills only the `open -n -W`
# wrapper (it never learned the GUI PID), and the instance-registry
# stop above never saw it (registration happens later in boot).
# Kill by EXACT binary path: the apptest bundle lives in THIS
# worktree's own DerivedData, and the gate guarantees no app-test
# instance of it is running when a sweep starts — so a path-scoped
# reap takes exactly this orphan class and can never touch a
# developer's real Tug.app or another worktree's bundle. The one
# other user of the same bundle is a shoot (tuglaws/subject-door.md):
# Liven launches it as an `apptest-shoot-<uuid>` instance, outside
# the gate, and ends it itself. So each process is killed by its pid,
# and one whose launch environment names a shoot instance is spared.
reap_orphan_apps() {
    local pid
    for pid in $(pgrep -f "$APP_BIN" 2>/dev/null); do
        if grep -q 'TUG_INSTANCE_ID=apptest-shoot-' <<<"$(ps -E -ww -o command= -p "$pid" 2>/dev/null)"; then
            continue
        fi
        kill "$pid" 2>/dev/null || true
    done
}
reap_orphan_apps
sleep 0.3

# Reclaim leaked runtime debris before the first spawn: orphaned
# per-instance tmux servers from SIGKILLed runs, dead control /
# notify / harness sockets, aged $TMPDIR test litter, and finished
# app-test data dirs. One janitor, shared with tugcast's startup
# sweep, so there is no second implementation to drift.
#
# This replaces a worktree-scoped shell reaper that could only ever
# match `cc-${TUG_APPTEST_ID_PREFIX}-*` — by construction it could
# not reach a server leaked by a since-deleted worktree, which is
# how one sat idle for 20 hours. The sweep is registry-anchored
# instead of slug-anchored, so it reaches every worktree's orphans
# while a live dev/release instance and an in-flight app-test are
# still never candidates.
#
# It also supersedes the old "no cross-instance socket sweep" rule.
# That rule existed because the only glob anyone had written
# (`tugcast-ctl-*.sock`) was unscoped and could reach a live
# instance's socket; the sweep probes and registry-checks every
# candidate instead, so cross-instance reclamation is now safe —
# and necessary, since $TMPDIR does not in fact reap these (9,833
# had accumulated).
#
# The sweep must never take the app-test gate: this whole recipe
# body already runs under it, so acquiring it here would deadlock
# against ourselves. Safety comes from the probes and the age
# floor, not from serialization.
tugrust/target/debug/tugtool host sweep --yes --quiet || true

# Sweep the scratch-fixture namespace a previous run left behind.
#
# No app-test cuts an arc in this checkout — `arc-fixture.ts` refuses
# the very attempt — so there are no stranded fixture branches here to
# janitor anymore. What a killed run *can* leave is its scratch
# repositories (`tug-scratch-*` under the system temp dir) and the
# transcript directories their encoded paths land under
# `~/.claude/projects`: `afterAll` never runs on a kill. Both carry
# the namespace in their names, no live run holds them (this recipe
# owns the machine-wide gate), and nothing a person made ever lives
# in either shape, so removal is safe by construction.
find "${TMPDIR:-/tmp}" -maxdepth 1 -name 'tug-scratch-*' -exec rm -rf {} + 2>/dev/null || true
find "$HOME/.claude/projects" -maxdepth 1 -name '*tug-scratch-*' -exec rm -rf {} + 2>/dev/null || true

# The GPU watcher (`scripts/gpu-watch.ts`, started below once the batch is
# about to launch) is a process meant to outlive the call that started it, so
# every way out of this recipe stops it. It also stops itself once this shell
# is gone.
GPU_WATCH_PIDFILE=""
stop_gpu_watch() {
    if [ -n "$GPU_WATCH_PIDFILE" ] && [ -f "$GPU_WATCH_PIDFILE" ]; then
        kill "$(cat "$GPU_WATCH_PIDFILE")" 2>/dev/null || true
        rm -f "$GPU_WATCH_PIDFILE"
    fi
    return 0
}
TMPOUT="$(mktemp -t app-test.XXXXXX)"
# shellcheck disable=SC2317,SC2329  # invoked by the trap below
cleanup() {
    # Targeted teardown — stop only THIS WORKTREE's apptest
    # instances. Another worktree's run and a developer's
    # separately-running app-debug session continue unaffected
    # (and `instance stop` is identity-checked, so a recycled PID
    # is never signalled).
    # The recipe has moved into tests/app-test by the time this runs,
    # and the paths below are the repository root's.
    cd "$REPO_ROOT" 2>/dev/null || true
    while read -r ID; do
        case "$ID" in "${TUG_APPTEST_ID_PREFIX}-"*)
            tugrust/target/debug/tugtool host instance stop "$ID" --timeout 2 >/dev/null 2>&1 || true ;;
        esac
    done < <(tugrust/target/debug/tugtool host instance list 2>/dev/null | tail -n +2 | awk '{print $1}')
    # Registry-blind orphan backstop (same rationale as the
    # clean-slate copy above): reap any apptest app that hung
    # before registering, by its worktree-scoped binary path, a
    # shoot's instance spared.
    reap_orphan_apps
    # Reap any private tmux servers (and stale socket files) the
    # stopped apptest instances left behind, so a run leaves nothing.
    tugrust/target/debug/tugtool host sweep --yes --quiet || true
    rm -f "$TMPOUT"
    stop_gpu_watch
}
trap cleanup EXIT INT TERM

export TUGAPP_APP_TEST=1
export TUGAPP_DEBUG_PATH="$APP_BIN"
REPO_ROOT_FAST="$(pwd)"
export TUGAPP_TUGCODE_BINARY="$REPO_ROOT_FAST/tugrust/target/debug/tugcode"
# tugbank binary path used by tests/app-test/_harness/tugbank-helpers.ts
# for cold-boot disk-side reads.
export TUGAPP_TUGBANK_BINARY="$REPO_ROOT_FAST/tugrust/target/debug/tugbank"
cd tests/app-test || exit 1

FILES_INPUT="$*"
if [ -z "$FILES_INPUT" ]; then
    # The CORE tier: one test per load-bearing surface, not a sweep. The
    # list itself lives in select-tests.ts, because the pre-gate approval
    # check above has to know which files a bare `just app-test` will run
    # before this point in the recipe is ever reached.
    read -r -a FILES <<< "$(bun scripts/select-tests.ts --core | tr '\n' ' ')"
    SWEEP_LABEL="core"
    SELECTION_DEFAULT="core"
else
    read -r -a FILES <<< "$FILES_INPUT"
    SWEEP_LABEL="explicit-files"
    SELECTION_DEFAULT="explicit"
fi

# How this run was *selected*, which the sweep label cannot say: every
# other app-test recipe reaches this body by delegating to
# `just app-test <files>`, so a changed-derived run and a hand-named one
# arrive here identical. The delegating recipe exports its own answer;
# absent, the run is what it looks like, and the runner never guesses.
SELECTION_LABEL="${TUG_APPTEST_SELECTION:-$SELECTION_DEFAULT}"

# Normalize paths so a repo-root-relative path (e.g. the
# `tests/app-test/at0001-...` form tab-completion produces) works the same as
# a bare filename. The suite runs from tests/app-test/, so strip that prefix
# (and any leading `./`) from each entry before bun sees it.
for i in "${!FILES[@]}"; do
    f="${FILES[$i]}"
    f="${f#./}"
    f="${f#tests/app-test/}"
    FILES[i]="$f"
done

# Background tests never wait on anybody. Screen-taking ones go LAST, and
# the question about them is answered while the background work is already
# running — a test that needs no permission must never be held up by one
# that does.
#
# The reordering happens here rather than before the gate re-exec because
# that exec re-passes the arguments `just app-test` was given, unreordered,
# so the pre-gate shell never hands a reordered list forward.
# It hands the pending question forward instead ($TUG_APPTEST_ASK_OUT), and
# this is where the answer is collected.
#
# Motion files (`@motion`) sample frame timing, and a frame read beside other
# apps launching is a reading of the batch: they go red in batches and green
# alone. So they run after the batched set, one at a time — before the
# screen-takers, which still wait on their question. `select-tests.ts --queues`
# names each file's queue; a file that is both is a screen-taker.
#
# If the queue read fails, every file runs in the batch, as it did before the
# tags existed: an empty QUEUES would otherwise empty all three queues, and
# the run would launch nothing at all.
if ! QUEUES="$(bun scripts/select-tests.ts --queues "${FILES[@]}")"; then
    echo "==> select-tests.ts --queues failed; running every file in the batch." >&2
    QUEUES="$(printf 'batch\t%s\n' "${FILES[@]}")"
fi
# All three queues are always built: the runner drives them separately, on
# different concurrency rules, so "there are no screen-takers" is an empty
# FG_QUEUE rather than an unpartitioned FILES.
declare -a FG_QUEUE=()
declare -a MOTION_QUEUE=()
declare -a BG_QUEUE=()
while IFS="$(printf '\t')" read -r queue f; do
    case "$queue" in
        foreground) FG_QUEUE+=("$f") ;;
        motion) MOTION_QUEUE+=("$f") ;;
        batch) BG_QUEUE+=("$f") ;;
    esac
done <<< "$QUEUES"
FILES=(${BG_QUEUE[@]+"${BG_QUEUE[@]}"} ${MOTION_QUEUE[@]+"${MOTION_QUEUE[@]}"} ${FG_QUEUE[@]+"${FG_QUEUE[@]}"})

# A file's identity in this run is its POSITION — its 0-based index in FILES,
# the order the three run loops walk and the order the report panel's plan
# declares — never its name. A file named twice runs twice, and each copy is
# a result of its own: its own files under $RUNDIR, its own row, its own cell
# on the block. Keyed by name, a red copy was overwritten by a green one and
# the run read all green.
#
# A copy's ORDINAL is 1 for the first time its name appears in FILES and n for
# the n-th; its DISPLAY name is the file name with ` #n` appended from the
# second copy on. The text output prints the display name; the ledger, the
# history lookup and the JSON document's `file` keep the plain name, so
# repeats add to one file's history. Built by a loop over earlier entries:
# bash 3.2 has no associative arrays.
declare -a FILE_ORD=() FILE_DISP=()
for ((fi_ = 0; fi_ < ${#FILES[@]}; fi_++)); do
    ord_=1
    for ((fj_ = 0; fj_ < fi_; fj_++)); do
        [ "${FILES[$fj_]}" = "${FILES[$fi_]}" ] && ord_=$((ord_ + 1))
    done
    FILE_ORD+=("$ord_")
    if [ "$ord_" -ge 2 ]; then
        FILE_DISP+=("${FILES[$fi_]} #$ord_")
    else
        FILE_DISP+=("${FILES[$fi_]}")
    fi
done
if [ "${#MOTION_QUEUE[@]}" -gt 0 ] && [ "${#BG_QUEUE[@]}" -gt 0 ]; then
    echo "==> the ${#MOTION_QUEUE[@]} motion test(s) run after the batched set, one at a time."
fi
if [ "${#FG_QUEUE[@]}" -gt 0 ] && [ "${#BG_QUEUE[@]}" -gt 0 ]; then
    echo "==> running ${#BG_QUEUE[@]} background test(s) now; the ${#FG_QUEUE[@]} that take the screen come last."
fi

# A ^C (or any other death) must not leave the question standing in the
# Session card with this run gone. Kill the detached asker — that drops its
# HTTP request, tugcast clears the pending entry, and the dialog's Escape is
# all that is left to tidy — and take the handoff files with it. Harmless
# when the answer already landed: the pid is reaped and the files are gone.
# A trap replaces the one before it, so this one runs the recipe's own
# `cleanup` too; without it the teardown above never ran at exit.
# shellcheck disable=SC2317,SC2329  # invoked by the trap below
cleanup_pending_ask() {
    [ -n "${TUG_APPTEST_ASK_PID:-}" ] && kill "$TUG_APPTEST_ASK_PID" 2>/dev/null
    [ -n "${TUG_APPTEST_ASK_OUT:-}" ] && rm -f \
        "$TUG_APPTEST_ASK_OUT" "$TUG_APPTEST_ASK_OUT.part" "$TUG_APPTEST_ASK_OUT.done" \
        2>/dev/null
    return 0
}
trap 'cleanup_pending_ask; cleanup' EXIT INT TERM

# Collect the answer to the question raised before the gate. Called just
# before the first screen-taking test, so the background run has already had
# however long it took as thinking time. Sets FG_DECISION to run|skip.
FG_DECISION=""
resolve_foreground_decision() {
    [ -n "$FG_DECISION" ] && return 0
    case "${TUG_APPTEST_ASSUME:-}" in
        all)        FG_DECISION=run;  return 0 ;;
        background) FG_DECISION=skip; return 0 ;;
    esac
    local out="${TUG_APPTEST_ASK_OUT:-}"
    if [ -z "$out" ]; then
        FG_DECISION=run
        return 0
    fi
    # The question resolves itself — the dialog counts down and commits, and
    # tugcast answers for a deck that stopped ticking — so this waits for
    # that answer rather than racing it. The ceiling is a backstop against
    # an asker that died with the answer still in it, which is a broken
    # pipe rather than silence; skipping is the safe reading of a break.
    local ceiling=$(( ${TUG_APPTEST_COUNTDOWN:-30} + 120 ))
    local waited=0
    while [ ! -f "$out.done" ]; do
        if [ "$waited" -ge "$ceiling" ]; then
            echo "==> the approval request never came back — skipping the screen-takers." >&2
            FG_DECISION=skip
            return 0
        fi
        [ "$waited" -eq 0 ] && echo "==> waiting on your answer about the ${#FG_QUEUE[@]} test(s) that take the screen…"
        sleep 1
        waited=$((waited + 1))
    done
    local status choice
    status="$(sed -n '1p' "$out.done")"
    choice="$(sed -n '2p' "$out.done")"
    rm -f "$out.done" "$out" 2>/dev/null || true
    case "$status:$choice" in
        # Exit 3 is "nobody to ask", not a refusal. A terminal-only run
        # could never have shown a dialog, and the developer typed the
        # command themselves — so it proceeds, having said so.
        3:*)
            echo "==> no Tug instance to ask — these take the screen: $(printf '%s\n' "${FG_QUEUE[@]}" | sed 's/\.test\.ts$//' | paste -sd ',' - | sed 's/,/, /g')" >&2
            FG_DECISION=run ;;
        0:run-all)
            FG_DECISION=run ;;
        # Declined. Note this also covers "the deck had no card to show it
        # on" — the store answers with the declining option rather than
        # leaving this run blocked, so a $TUG_SESSION_ID pointing at some
        # other instance lands here. Skipping is the safe reading either
        # way, and the summary lists every skipped file.
        0:*)
            echo "==> skipping the ${#FG_QUEUE[@]} test(s) that take the screen." >&2
            FG_DECISION=skip ;;
        *)
            echo "==> the approval request failed — skipping the screen-takers." >&2
            FG_DECISION=skip ;;
    esac
}

declare -a RESULT_ROWS=()
# Each entry: position US title US message US location. `note()` values and
# per-failure detail are extracted ONCE, here, and both the human summary
# and the JSON document render from these arrays — never by re-parsing
# printed text.
declare -a FAIL_DETAILS=()
# Each entry: position US <the raw TUG-NOTE json object>. A position is a
# copy's index in FILES; the renderers print its FILE_DISP.
declare -a NOTE_ROWS=()
US=$'\037'
RS=$'\036'

# Quiet by default: the per-file bun stream is the single largest reason
# app-test output gets piped through grep/head. TUG_APPTEST_STREAM=1
# restores it verbatim.
STREAM="${TUG_APPTEST_STREAM:-}"

# Every file reports the moment it finishes — status, counts, seconds, its
# place in the run, and for a red file the first failure — whether stdout is
# a terminal, a file, or a model's context. A full-corpus run is an hour, and
# an hour with nothing on the wire is indistinguishable from a hang; a
# captured run is exactly the one somebody is tailing. The finished summary
# still follows, complete on its own. Off only under STREAM, which prints
# its own `---- file ----` framing.
PROGRESS=""
[ -z "$STREAM" ] && PROGRESS=1

# bun prints a failing test's error block BEFORE its `(fail) <title>` line,
# so each block is read forward and emitted when its title arrives. Only the
# first error and the first locator per test are kept — a file with ten
# identical timeouts should not reprint them ten times.
extract_failures() {
    awk -v US=$'\037' -v RS_OUT=$'\036' -v TESTFILE="${2##*/}" '
        # An `expect` failure announces itself with `error: …`; a thrown one
        # arrives as `SomeError: …` with no prefix. Both are the message.
        /^error:?( |$)/ {
            if (msg == "") { msg = substr($0, 8); capturing = 1 }
            else { capturing = 0 }
            next
        }
        /^[A-Za-z][A-Za-z0-9_]*(Error|Exception): / {
            if (msg == "") { msg = $0; capturing = 1; next }
        }
        capturing == 1 {
            if ($0 ~ /^[ \t]+at /) { capturing = 0 }
            else if (lines < 12) { msg = msg "\n" $0; lines++ }
        }
        # A stack whose top frames are harness internals still has to point
        # at the test, so a frame in the test file wins over the first one.
        /^[ \t]+at / {
            if (loc == "") loc = $0
            if (testloc == "" && TESTFILE != "" && index($0, TESTFILE) > 0) testloc = $0
        }
        /^\(fail\) / {
            title = substr($0, 8)
            sub(/ \[[0-9.]+ *m?s\]$/, "", title)
            where = (testloc != "" ? testloc : loc)
            if (match(where, /\(([^)]*)\)$/)) {
                where = substr(where, RSTART + 1, RLENGTH - 2)
            } else {
                sub(/^[ \t]*at +/, "", where)
            }
            sub(/.*\//, "", where)
            while (msg ~ /\n$/) sub(/\n$/, "", msg)
            printf "%s%s%s%s%s%s", title, US, msg, US, where, RS_OUT
            msg = ""; loc = ""; testloc = ""; lines = 0; capturing = 0
        }
    ' "$1"
}

# How many background files run at once.
#
# Serializing the whole corpus was never what the hardware required. Native
# input, app activation and the key window are login-session singletons, so
# the SCREEN-TAKING tier genuinely cannot be shared — but a background test
# posts its keys with `CGEvent.postToPid(ownPid)` and rebuilds its mouse
# events as in-process `NSEvent`s, and every per-instance resource it owns
# already derives from a UUID `TUG_INSTANCE_ID`. Two of them have nothing in
# common to fight over. The invocation gate still serializes whole runs
# against each OTHER, and the screen-takers below still run one at a time.
#
# 4 is measured, not guessed, and so is the fact that it is the ceiling. On a
# 16-core machine the core tier runs clean and repeatably at 4 — three runs at
# 59s/59s/60s against a 103s serial baseline, 29/29 tests each time.
#
# At 6 and above it does NOT hold, and the reason is worth knowing before
# anybody raises this. The failures are not timeouts (those are handled by the
# scale below): every file dies on its FIRST `evalJS` with "returned a result
# of an unsupported type", `evalJS("1 + 1")` included. That is the launch
# handshake reporting ready before the WebView can actually evaluate — a
# readiness race that only has a window wide enough to lose under load.
# Raising this number is a fix to that race, not an edit here.
JOBS="${TUG_APPTEST_JOBS:-4}"
case "$JOBS" in ''|*[!0-9]*) JOBS=4 ;; esac
[ "$JOBS" -lt 1 ] && JOBS=1
[ "$JOBS" -gt 8 ] && JOBS=8
if [ "$JOBS" -gt 4 ]; then
    echo "==> TUG_APPTEST_JOBS=$JOBS is above the measured-clean ceiling of 4; expect the launch-readiness race." >&2
fi
# Streaming interleaves each file's raw output; concurrent streams would be
# shuffled into nonsense, so asking for them asks for a serial run.
[ -n "$STREAM" ] && JOBS=1
# The concurrency is what actually shares the machine: never more files at
# once than the background queue holds (motion and foreground files run
# alone, at scale 1, below). Unclamped, a one-file run scaled every timeout
# by 4 — a wait written to time out after 6 s cost 24 s, and one missed
# retry in at0683 was 80 of its 85 s (2026-10-16).
BG_COUNT=${#BG_QUEUE[@]}
[ "$BG_COUNT" -ge 1 ] && [ "$BG_COUNT" -lt "$JOBS" ] && JOBS=$BG_COUNT

# Timeout budgets are sized for a file that has the machine to itself. Under
# concurrency the same work takes longer in wall time with nothing wrong, so
# the budgets travel with the contention. At JOBS=1 this is unset and every
# byte on the wire is what a serial run always sent. A caller that sets the
# scale itself keeps it: a triage sweep whose reds are mostly timeouts pins
# it at 1 so a red costs its own budget and not four of them.
[ "$JOBS" -gt 1 ] && export TUG_APPTEST_TIMEOUT_SCALE="${TUG_APPTEST_TIMEOUT_SCALE:-$JOBS}"

RUNDIR="$(mktemp -d -t apptest-run.XXXXXX)"

# Stop the apptest stragglers under a prefix: this worktree's by default, or
# one file's when the pool names that file's own (`$1`). The harness's
# `app.close()` already targets its own instance; this is defence-in-depth
# for a file that was stopped, or panicked, before reaching `close`. An app
# launched through `open` is outside the file's process group, so stopping
# the file does not stop its app — this does.
#
# The worktree prefix reaches every concurrent file's app as readily as its
# own, so under the pool a file is reaped by its own prefix and never by
# the worktree's.
reap_stragglers() {
    local prefix="${1:-$TUG_APPTEST_ID_PREFIX}"
    while read -r ID; do
        case "$ID" in "${prefix}-"*)
            tugrust/target/debug/tugtool host instance stop "$ID" --timeout 2 >/dev/null 2>&1 || true ;;
        esac
    done < <(tugrust/target/debug/tugtool host instance list 2>/dev/null | tail -n +2 | awk '{print $1}')
}

# Each line of a tail of raw output, held to a width a failure can be read
# at. A tail is kept to say where a file was when it stopped, and one
# diagnostic note of several kilobytes on a line buries that under itself.
# The notes themselves are in the report's Diagnostics section, whole.
# awk counts bytes or characters by its locale, so a cut may land inside a
# character; iconv drops the broken one, since an argument that is not UTF-8
# is one `tugtool report unit` refuses.
clip_lines() {
    awk '{ if (length($0) > 240) print substr($0, 1, 240) " …"; else print }' | iconv -c -f UTF-8 -t UTF-8
}

# Run one file — the copy at position `$2` in FILES — and write its outcome
# to $RUNDIR under that position, so a concurrent job can report without
# sharing a shell array with anybody, and two copies of one file never share
# a result.
run_one_file() {
    local f="$1" pos="$2"
    local out="$RUNDIR/f$pos"
    local tmpout="$out.out"
    local file_start rc passed failed total secs status
    # Under TUG_APPTEST_REACH=1 the harness folds each page's reach map into
    # this file's own JSON before every teardown; empty, it writes nothing.
    local reach_out=""
    if [ "${TUG_APPTEST_REACH:-}" = "1" ]; then
        mkdir -p "$RUNDIR/reach"
        reach_out="$RUNDIR/reach/f$pos.json"
    fi
    file_start="$(date +%s)"
    # The block's report panel draws this file's lane from here.
    printf '%s' "$((file_start * 1000))" > "$out.start"
    local _cap basis
    IFS=$'\t' read -r _cap basis <<< "$(wedge_cap_for "$f")"
    if [ -n "$basis" ] && [ "$basis" != "-" ]; then
        unit_report start app-test "${f%.test.ts}" --slot "$pos" --median "$basis"
    else
        unit_report start app-test "${f%.test.ts}" --slot "$pos"
    fi
    # The file runs under the budget (run-capped.sh), which stops it and
    # leaves $out.wedged behind when it has not finished by then.
    local cap="$BUDGET_SECS"
    # Every wait inside the file is held to this, a few seconds short of the
    # stop, so a red fails with its own message and still tears down in time
    # (`_harness/rpc.ts`, withinFileDeadline).
    export TUG_APPTEST_FILE_DEADLINE_MS=$(( (file_start + BUDGET_SECS) * 1000 - 3000 ))
    if [ -n "$STREAM" ]; then
        echo "---- $f ----"
        # bun's stdout/stderr both stream to the user's terminal AND
        # land in $tmpout for parsing. `tee` truncates without `-a`.
        # shellcheck disable=SC2086  # BUN_TIMEOUT_ARG is empty or a flag and its value
        if TUG_APPTEST_REACH_OUT="$reach_out" bash scripts/run-capped.sh "$cap" "$out.wedged" \
                bun test $BUN_TIMEOUT_ARG "$f" 2>&1 | tee "$tmpout"; then
            rc=0
        else
            rc="${PIPESTATUS[0]}"
        fi
    else
        # shellcheck disable=SC2086  # BUN_TIMEOUT_ARG is empty or a flag and its value
        if TUG_APPTEST_REACH_OUT="$reach_out" bash scripts/run-capped.sh "$cap" "$out.wedged" \
                bun test $BUN_TIMEOUT_ARG "$f" > "$tmpout" 2>&1; then
            rc=0
        else
            rc=$?
        fi
    fi
    # Bun emits "  N pass\n  N fail" near the end of each file.
    # Match the LAST occurrence so per-test mentions earlier in
    # the output do not confuse the count.
    passed="$(grep -E '^[ \t]*[0-9]+ pass$' "$tmpout" | tail -n 1 | grep -oE '[0-9]+' | head -n 1)"
    failed="$(grep -E '^[ \t]*[0-9]+ fail$' "$tmpout" | tail -n 1 | grep -oE '[0-9]+' | head -n 1)"
    passed="${passed:-0}"
    failed="${failed:-0}"
    total=$((passed + failed))
    secs=$(( $(date +%s) - file_start ))

    # Diagnostics the test asked to be seen, on green runs as well as red.
    grep '^TUG-NOTE: ' "$tmpout" 2>/dev/null | sed 's/^TUG-NOTE: //' > "$out.notes" || true

    # A file stopped at the budget is a red, like any file past it: OVERTIME,
    # which the ledger records as a failure. Its failures are what it printed
    # before the stop, and the stop itself with the tail of its output — so
    # the report says where it was, not just that it was slow.
    if [ -e "$out.wedged" ]; then
        status=OVERTIME
        extract_failures "$tmpout" "$f" > "$out.fails"
        failed="$(grep -c '^(fail) ' "$tmpout" 2>/dev/null || true)"
        passed=0; total=$(( ${failed:-0} + 1 ))
        printf '%s' "(stopped at the ${BUDGET_SECS}s budget, unfinished)$US$(grep -v '^[[:space:]]*$' "$tmpout" | tail -n 12 | clip_lines)$US$RS" >> "$out.fails"
    elif [ "$rc" -eq 0 ] && [ "$total" -eq 0 ]; then
        status=SKIP; passed=0; total=0
    elif [ "$rc" -eq 0 ]; then
        status=PASS
        [ "$secs" -gt "$BUDGET_SECS" ] && status=OVERTIME
    else
        if [ "$total" -gt 0 ]; then
            status=FAIL
        else
            status=ERR; passed=0; total=0
        fi
        extract_failures "$tmpout" "$f" > "$out.fails"
        # A file that died before any test reported has no `(fail)` line to
        # hang detail off — carry the tail of its output instead, so an
        # early crash is not silently reduced to `[ERR]`.
        if [ ! -s "$out.fails" ]; then
            printf '%s' "(the file failed before any test reported)$US$(tail -n 12 "$tmpout" | clip_lines)$US$RS" > "$out.fails"
        fi
    fi
    printf '%s\n' "$status:$f:$passed:$total:$secs:$pos:${FILE_ORD[$pos]}" > "$out.row"
    report_progress "$f" "$pos" "$status" "$passed" "$total" "$secs" "$out.fails"
}

# The word a row's status code prints as — the report panel's own vocabulary,
# so the text report and the block read one run in one set of words. A file
# past the budget is a `fail`; that it was OVERTIME is the reason its line
# gives (`overtime_reason`), never a status of its own.
status_word() {
    case "$1" in
        PASS) printf 'pass' ;;
        FAIL|OVERTIME) printf 'fail' ;;
        ERR) printf 'error' ;;
        SKIP) printf 'skipped' ;;
        STALLED) printf 'stalled' ;;
        *) printf '%s' "$1" ;;
    esac
}

# Why an OVERTIME file is red, as its line says it: stopped at the budget,
# or green but past it. Takes the copy's position.
overtime_reason() {
    if [ -e "$RUNDIR/f$1.wedged" ]; then
        printf 'stopped at %ss' "$BUDGET_SECS"
    else
        printf 'over the %ss budget' "$BUDGET_SECS"
    fi
}

# One line per finished file, printed from inside the job that ran it, so a
# concurrent batch reports each file as it lands rather than when the batch's
# slowest file does. `nth` counts the rows already written — two files that
# finish in the same instant can share a number, which costs nothing. The
# whole report is one printf, so concurrent jobs never interleave mid-line.
#
# The live report to the calling Session card's block goes first, above the
# guard: `TUG_APPTEST_STREAM=1` empties PROGRESS, and the block's line must
# not depend on these text lines being on. The verb is silent and bounded.
report_progress() {
    local f="$1" pos="$2" status="$3" passed="$4" total="$5" secs="$6" fails="$7"
    local nth elapsed detail="" first title msg
    # shellcheck disable=SC2012  # counting rows the runner named itself
    nth="$(ls "$RUNDIR"/*.row 2>/dev/null | wc -l | tr -d ' ')"
    report_unit_done "$f" "$pos" "$status" "$passed" "$total" "$secs" "$fails"
    [ -n "$PROGRESS" ] || return 0
    elapsed=$(( $(date +%s) - START_EPOCH ))
    # The first record's title and the first line of its message: enough to
    # know which test went red and why without waiting for the summary.
    if { [ "$status" = FAIL ] || [ "$status" = ERR ]; } && [ -s "$fails" ]; then
        first="$(head -n 1 "$fails")"
        title="${first%%"$US"*}"
        msg="${first#*"$US"}"
        msg="${msg%%"$US"*}"
        detail="$(printf '\n          ↳ %s\n            %s' "${title:0:140}" "${msg:0:160}")"
    fi
    if [ "$status" = OVERTIME ] && [ -e "$RUNDIR/f$pos.wedged" ]; then
        detail="$(printf '\n          ↳ stopped at the %ss budget, unfinished' "$BUDGET_SECS")"
        first="$(head -n 1 "$fails")"
        title="${first%%"$US"*}"
        case "$title" in "(stopped at"*) ;; *) detail="$detail$(printf ' — first red: %s' "${title:0:140}")" ;; esac
    elif [ "$status" = OVERTIME ]; then
        detail="$(printf '\n          ↳ green, but %ss is over the %ss budget every file is held to: split it or make it faster' "$secs" "$BUDGET_SECS")"
    fi
    printf '%3d/%-3d %02d:%02d  %-7s %-56s (%d/%d)  %4ds%s\n' \
        "$nth" "${#FILES[@]}" $((elapsed / 60)) $((elapsed % 60)) \
        "$(status_word "$status")" "${FILE_DISP[$pos]}" "$passed" "$total" "$secs" "$detail"
}

# The run as the calling Session card's block draws it: one row per file,
# reported through `tugtool report unit`, which keeps the rows and posts
# them with the one line a reader without the panel sees. The verb is silent
# with no calling session, so a run from a plain terminal spends nothing on
# it; synchronous, so a file's start can never land after its own result.
# Telemetry: a missing or older verb, or one that refuses, never touches the
# run.
unit_report() {
    [ -n "$TUGTOOL_BIN" ] || return 0
    "$TUGTOOL_BIN" report unit "$@" >/dev/null 2>&1 || true
}

# Trim leading and trailing whitespace.
trim() {
    local s="$1"
    s="${s#"${s%%[![:space:]]*}"}"
    printf '%s' "${s%"${s##*[![:space:]]}"}"
}

# One landed file as its row: the row word mapped to the panel's status, and
# a red carrying the first failure record's title and message. A file stopped
# at the budget carries its records like any red; one that finished green
# past it says so.
report_unit_done() {
    local f="$1" pos="$2" status="$3" passed="$4" total="$5" secs="$6" fails="$7"
    local word first title="" msg=""
    local -a extra=()
    case "$status" in
        PASS) word=pass ;;
        FAIL|OVERTIME) word=fail ;;
        SKIP) word=skipped ;;
        STALLED) word=stalled ;;
        *) word=error ;;
    esac
    if [ "$status" = OVERTIME ] && [ ! -e "${fails%.fails}.wedged" ]; then
        msg="green, but ${secs}s is over the per-file budget: split it or make it faster"
    elif { [ "$word" = fail ] || [ "$word" = error ]; } && [ -s "$fails" ]; then
        first="$(cat "$fails")"
        first="${first%%"$RS"*}"
        title="$(trim "${first%%"$US"*}")"
        case "$first" in *"$US"*) first="${first#*"$US"}"; msg="$(trim "${first%%"$US"*}")" ;; esac
    fi
    [ -n "$title" ] && extra+=(--title "$title")
    [ -n "$msg" ] && extra+=(--message "$msg")
    [ "$word" = skipped ] || extra+=(--secs "$secs")
    unit_report "done" app-test "${f%.test.ts}" "$word" --slot "$pos" \
        --passed "$passed" --total "$total" ${extra[@]+"${extra[@]}"}
}

# Fold one finished copy's $RUNDIR output into the arrays the summary reads.
# Takes the copy's position; the notes and failures it gathers lead with it.
collect_file() {
    local pos="$1"
    local out="$RUNDIR/f$pos"
    local row
    [ -f "$out.row" ] || return 0
    row="$(cat "$out.row")"
    RESULT_ROWS+=("$row")
    if [ -f "$out.notes" ]; then
        while IFS= read -r ln; do
            [ -n "$ln" ] && NOTE_ROWS+=("$pos$US$ln")
        done < "$out.notes"
    fi
    if [ -f "$out.fails" ]; then
        while IFS= read -r -d "$RS" rec; do
            [ -n "$rec" ] && FAIL_DETAILS+=("$pos$US$rec")
        done < "$out.fails"
    fi
}

# `tugtool` here is the workspace's own build, not whatever a PATH symlink
# resolves to: run from an arc worktree, a PATH `tugtool` is the base
# checkout's binary, which is exactly the wrong one to trust about a
# feature under development.
TUGTOOL_BIN="$REPO_ROOT/tugrust/target/debug/tugtool"
[ -x "$TUGTOOL_BIN" ] || TUGTOOL_BIN="$(command -v tugtool 2>/dev/null || true)"

# Every file's recorded time, from one history call before anything runs:
# the median of its recent wall times (wedge-cap.ts's basis), which the cost
# estimate below sums. No ledger means every file is unknown.
CAPS_FILE="$RUNDIR/caps"
if [ -n "$TUGTOOL_BIN" ]; then
    "$TUGTOOL_BIN" apptest history --root "$REPO_ROOT" --json "${FILES[@]}" 2>/dev/null || true
fi | bun scripts/wedge-cap.ts "${FILES[@]}" > "$CAPS_FILE" 2>/dev/null || true
wedge_cap_for() {
    local line
    line="$(awk -F'\t' -v f="$1" '$1 == f { print $2 "\t" $3; exit }' "$CAPS_FILE" 2>/dev/null)"
    [ -n "$line" ] || line="$(printf '120\t-')"
    printf '%s\n' "$line"
}

# Every file is held to one budget of wall time, 20 s unless the caller says
# otherwise, and is stopped there: a file past it is OVERTIME, a red the
# summary and the ledger count as a failure, because a slow test is a defect
# of the test. Nothing inside a file waits longer either — the harness holds
# every wait to the same 20 s (`_harness/rpc.ts`, WAIT_CEILING_MS), and bun's
# per-test timeout is the budget — so a red fails with its own message rather
# than being stopped with none. No number of stopped files stops the run.
BUDGET_SECS="${TUG_APPTEST_FILE_BUDGET_SECS:-20}"
case "$BUDGET_SECS" in ''|*[!0-9]*) BUDGET_SECS=20 ;; esac
BUN_TIMEOUT_ARG="--timeout $((BUDGET_SECS * 1000))"

# What this run will cost, said before it starts, from the ledger's recorded
# times: the sum of each file's basis (the median of its recent times), the
# wall time that sum makes at this concurrency, and how many files the record
# already puts over the budget. A file with no record counts as unknown.
est_known=0; est_secs=0; est_over=0; est_unknown=0
declare -a UNIT_NAMES=() UNIT_MEDIANS=()
for f in "${FILES[@]}"; do
    IFS=$'\t' read -r _cap basis <<< "$(wedge_cap_for "$f")"
    UNIT_NAMES+=("${f%.test.ts}")
    UNIT_MEDIANS+=("${basis:--}")
    if [ "$basis" = "-" ] || [ -z "$basis" ]; then
        est_unknown=$((est_unknown + 1))
    else
        est_known=$((est_known + 1))
        est_secs=$((est_secs + ${basis%.*}))
        [ "${basis%.*}" -gt "$BUDGET_SECS" ] && est_over=$((est_over + 1))
    fi
done
if [ "${#FILES[@]}" -gt 0 ]; then
    est_wall=$(( (est_secs + JOBS - 1) / JOBS ))
    echo "==> ${#FILES[@]} file(s); the record says ~${est_secs}s of file time (~${est_wall}s wall at ${JOBS} at a time) for the ${est_known} with a record, ${est_unknown} unknown; ${est_over} already over the ${BUDGET_SECS}s budget by their recorded times."
    # The block's report panel: every file pending, each carrying the time the
    # record expects of it, which the panel sums for the time left.
    unit_report plan app-test --unit file --jobs "$JOBS" --needle "just app-test" \
        --medians "${UNIT_MEDIANS[@]}" --of "${UNIT_NAMES[@]}"
fi

# The machine's GPU service, asked about before anything launches and again
# as files finish (`scripts/gpu-health.ts`). When macOS's shared WebKit GPU
# service wedges, every app that shows web content stalls with it, and a
# runner that keeps launching instances onto it makes it worse and records a
# batch of reds that say nothing about the code.
#
# The evidence only ever makes the machine suspect: an instance's own
# page-load stall reading, which an app-test instance writes into
# TUG_APPTEST_STALL_DIR (forwarded to it like every TUG* variable), or the
# unified log's GPU-hang signature, which WebKit also writes for a GPU process
# it killed and relaunched while the machine was fine. A suspect holds
# launches, lets the files already running finish, and runs the canary: the
# `tug-gpu-canary` helper, a tiny page in a fresh process that must load,
# draw a canvas and snapshot inside a deadline (the same canary the app runs).
# A pass resumes the run and moves the judged-since mark, so the evidence it
# answered is not judged again; a canary that cannot run is printed and the
# run resumes, because a check that cannot run never stops a run. Only a
# failed canary stops the run: it launches nothing more and is recorded
# STOPPED with the reason, and its files that did not pass are recorded
# STALLED, a machine state and not a red.
#
# The stall directory outlives the run, so a stopped run's readings are still
# there to read; an empty one is removed at the end. TUG_APPTEST_GPU_CHECK=0
# turns the check off. TUG_APPTEST_GPU_FORCE_SUSPECT=1 makes the first check
# after the first retired file read suspect, a seam for testing the cycle.
#
# Each suspect cycle leaves a reading of its own in the stall directory,
# `suspect-<UTC>/reading.json` (`gpu-health.ts reading`): the hung GPU
# processes with the stage their logs place them in, the canaries and the
# rungs, coreaudiod's log, the audio apps and HAL plug-ins, the load, and any
# samples. The coreaudiod rung's root script samples coreaudiod and
# WindowServer into it before the restart. While the batch runs,
# `scripts/gpu-watch.ts` samples a GPU process it sees stalled in CoreAudio
# setup into `gpu-samples/`, at most three a run; TUG_APPTEST_GPU_WATCH=0
# turns it off.
GPU_CHECK="${TUG_APPTEST_GPU_CHECK:-1}"
export TUG_GPU_CANARY_BIN="$REPO_ROOT_FAST/tugrust/target/debug/tug-gpu-canary"
if [ "$GPU_CHECK" != 0 ] && [ "${#FILES[@]}" -gt 0 ]; then
    if ! bash "$REPO_ROOT_FAST/tugrust/scripts/compile-gpu-canary.sh" "$TUG_GPU_CANARY_BIN" >/dev/null 2>&1; then
        echo "==> the GPU canary helper did not compile; a suspect will resume unjudged."
    fi
fi
if [ -z "${TUG_APPTEST_STALL_DIR:-}" ]; then
    TUG_APPTEST_STALL_DIR="$HOME/Library/Application Support/Tug/apptest-stalls/$(date -u +%Y-%m-%dT%H-%M-%SZ)-${WTSLUG}"
fi
export TUG_APPTEST_STALL_DIR
HALT_REASON=""
GPU_SUSPECT=""
GPU_WHY=""
GPU_FAIL_STAGE=""
GPU_STALL_STAGE=""
GPU_HAND=""
COREAUDIOD_ASKED=""
GPU_SINCE="$(( $(date +%s) - 600 ))"
GPU_FORCE_SUSPECT="${TUG_APPTEST_GPU_FORCE_SUSPECT:-}"
gpu_health() {
    bun scripts/gpu-health.ts "$@" 2>/dev/null || echo ok
}
# Read the evidence since the judged-since mark. `$1` is the position of the
# file that just retired: the instances' readings are read every time, and
# the log only after a file that did not pass, which is how a stall first
# shows. A suspect is only marked here; `settle_gpu` answers it before the
# next launch.
check_gpu() {
    [ -n "$HALT_REASON" ] && return 0
    [ "$GPU_CHECK" = 0 ] && return 0
    [ -n "$GPU_SUSPECT" ] && return 0
    local row status line
    if [ "$GPU_FORCE_SUSPECT" = 1 ]; then
        GPU_FORCE_SUSPECT=""
        line=$'suspect\tforced by TUG_APPTEST_GPU_FORCE_SUSPECT'
    else
        row="$(cat "$RUNDIR/f$1.row" 2>/dev/null)"
        status="${row%%:*}"
        case "$status" in
            PASS|SKIP) line="$(gpu_health --no-log --since "$GPU_SINCE" --stall-dir "$TUG_APPTEST_STALL_DIR")" ;;
            *) line="$(gpu_health --since "$GPU_SINCE" --stall-dir "$TUG_APPTEST_STALL_DIR")" ;;
        esac
    fi
    case "$line" in
        suspect*)
            GPU_SUSPECT=1
            GPU_WHY="${line#*$'\t'}"
            echo "==> GPU suspect: ${GPU_WHY}. Holding launches; running the canary when the running files finish." ;;
    esac
    return 0
}
gpu_canary() {
    bun scripts/gpu-health.ts canary --deadline 10 2>/dev/null || printf 'unknown\tgpu-health.ts did not run\n'
}
# Run the canary and act on it. A pass, or a canary that could not run,
# resumes and moves the judged-since mark. A failure walks the repair ladder
# before it stops anything (`gpu-health.ts rung`): first kill the GPU
# processes app-test instances are charged to; then, only when the stall sat
# in CoreAudio and the prompt has not been raised this run, ask for the
# administrator password and restart coreaudiod; the canary runs again after
# each rung, and a pass at any rung resumes. Only a canary that still fails
# when no rung is left stops the run, naming the canary's stage and the
# stage the stall was stuck in, read from the hung GPU process's own log.
# A declined or unanswered prompt stops at once, naming the command to run
# by hand. `$1` prefixes the stop's reason. TUG_APPTEST_GPU_FORCE_STAGE
# replaces the stall stage read from the log, a seam for testing the ladder.
run_canary_cycle() {
    local line ms gpu_pid stall="" tried="" done_text="" rung out n since="$GPU_SINCE" why="$GPU_WHY" reading_dir
    local -a canaries=() rungs=()
    reading_dir="$TUG_APPTEST_STALL_DIR/suspect-$(date -u +%Y-%m-%dT%H-%M-%SZ)"
    [ -e "$reading_dir" ] && reading_dir="${reading_dir}-$$-${RANDOM}"
    line="$(gpu_canary)"
    while :; do
        canaries+=(--canary "$line")
        case "$line" in
            pass*)
                ms="$(printf '%s' "$line" | cut -f2)"
                echo "==> GPU canary passed in ${ms} ms${done_text:+ after ${done_text}}; resuming."
                GPU_SINCE="$(date +%s)"
                break ;;
            fail*) ;;
            *)
                echo "==> GPU canary could not run (${line#*$'\t'}); resuming."
                GPU_SINCE="$(date +%s)"
                break ;;
        esac
        GPU_FAIL_STAGE="$(printf '%s' "$line" | cut -f2)"
        gpu_pid="$(printf '%s' "$line" | cut -f4)"
        if [ -z "$stall" ]; then
            if [ -n "${TUG_APPTEST_GPU_FORCE_STAGE:-}" ]; then
                stall="$TUG_APPTEST_GPU_FORCE_STAGE"
            else
                case "$gpu_pid" in
                    ''|-) out="$(bun scripts/gpu-health.ts stage --since "$GPU_SINCE" 2>/dev/null)" ;;
                    *) out="$(bun scripts/gpu-health.ts stage --since "$GPU_SINCE" --pid "$gpu_pid" 2>/dev/null)" ;;
                esac
                stall="$(printf '%s' "$out" | cut -f1)"
                [ -n "$stall" ] || stall=unknown
            fi
            GPU_STALL_STAGE="$stall"
        fi
        rung="$(bun scripts/gpu-health.ts rung --stage "$stall" --tried "${tried}${COREAUDIOD_ASKED:+,coreaudiod}" 2>/dev/null)" || rung=stop
        case "$rung" in
            kill-gpu)
                tried="${tried:+$tried,}kill-gpu"
                out="$(bun scripts/gpu-health.ts recover kill-gpu 2>/dev/null)" || out=$'unknown\tgpu-health.ts did not run'
                case "$out" in
                    killed*) n="$(printf '%s' "$out" | cut -f2)" ;;
                    *) n=0; echo "==> could not tell which GPU processes are app-test's (${out#*$'\t'})." ;;
                esac
                rungs+=(--rung "kill-gpu=${out//$'\t'/ }")
                echo "==> GPU canary failed at ${GPU_FAIL_STAGE} (stall stage: ${stall}); killed ${n} leftover app-test GPU process(es); trying again."
                done_text="${done_text:+$done_text and }killing leftover app-test GPU processes" ;;
            coreaudiod)
                tried="${tried:+$tried,}coreaudiod"
                COREAUDIOD_ASKED=1
                echo "==> GPU canary failed at ${GPU_FAIL_STAGE} (stall stage: ${stall}); asking for an administrator password to restart coreaudiod (up to 120 s)."
                out="$(bun scripts/gpu-health.ts recover coreaudiod --deadline 120 --reading-dir "$reading_dir" 2>/dev/null)" || out=$'unknown\tgpu-health.ts did not run'
                rungs+=(--rung "coreaudiod=${out//$'\t'/ }")
                case "$out" in
                    declined|timeout)
                        GPU_HAND=1
                        HALT_REASON="${1}the canary page could not draw (failed at ${GPU_FAIL_STAGE}) and the password prompt was ${out/timeout/not answered}; the stall was stuck in ${stall}; restart coreaudiod by hand with: sudo killall coreaudiod"
                        echo "==> STOPPING: ${HALT_REASON}. Launching nothing more."
                        break ;;
                    done) ;;
                    *) echo "==> restarting coreaudiod did not run (${out#*$'\t'}); trying the canary again." ;;
                esac
                done_text="${done_text:+$done_text and }restarting coreaudiod" ;;
            *)
                HALT_REASON="${1}the canary page could not draw (failed at ${GPU_FAIL_STAGE}) after ${done_text:-no repair}; the stall was stuck in ${stall}"
                echo "==> STOPPING: ${HALT_REASON}. Launching nothing more."
                break ;;
        esac
        line="$(gpu_canary)"
    done
    GPU_SUSPECT=""
    GPU_WHY=""
    out="$(bun scripts/gpu-health.ts reading --dir "$reading_dir" --since "$since" --why "$why" "${canaries[@]}" ${rungs[@]+"${rungs[@]}"} 2>/dev/null)" || out=""
    case "$out" in
        wrote*) echo "==> GPU reading: ${out#*$'\t'}" ;;
    esac
}
# Answer a suspect before the next launch: wait for every running file of the
# pool to retire (collecting each as usual), then run the canary. Outside the
# pool nothing is running, so this only runs the cycle.
settle_gpu() {
    [ -n "$GPU_SUSPECT" ] || return 0
    [ -n "$HALT_REASON" ] && return 0
    local drained
    while [ "${pool_running:-0}" -gt 0 ]; do
        read -r drained <&3
        collect_file "$drained"
        pool_running=$((pool_running - 1))
    done
    run_canary_cycle ""
}
if [ "$GPU_CHECK" != 0 ] && [ "${#FILES[@]}" -gt 0 ]; then
    gpu_line="$(gpu_health --last 10m --stall-dir "$TUG_APPTEST_STALL_DIR")"
    case "$gpu_line" in
        suspect*)
            echo "==> GPU suspect: ${gpu_line#*$'\t'} in the last 10 minutes. Running the canary before the batch."
            GPU_SUSPECT=1
            run_canary_cycle "before the batch: "
            [ -n "$HALT_REASON" ] && echo "==> NOT STARTING." ;;
    esac
fi
if [ "$GPU_CHECK" != 0 ] && [ "${TUG_APPTEST_GPU_WATCH:-1}" != 0 ] && [ "${#FILES[@]}" -gt 0 ] && [ -z "$HALT_REASON" ]; then
    # Started in a subshell so it is not one of this shell's jobs: the pool's
    # `wait` must not wait on it.
    GPU_WATCH_PIDFILE="$RUNDIR/gpu-watch.pid"
    ( bun scripts/gpu-watch.ts --stall-dir "$TUG_APPTEST_STALL_DIR" --parent "$$" >/dev/null 2>&1 &
      echo $! > "$GPU_WATCH_PIDFILE" )
fi

# Launches wait while the machine is overloaded (`scripts/load-hold.ts`): a
# build beside a run, or a load far past the core count, is what bunched the
# GPU processes up on 2026-12-13. Asked before each launch; while it says
# hold, re-asked every 5 s, for at most TUG_APPTEST_LOAD_HOLD_MAX_SECS (600)
# at a time, after which one file launches and it is asked again, so a
# machine that never eases slows a run and never stops it. Files already
# running are left alone. TUG_APPTEST_LOAD_HOLD=0 turns it off.
LOAD_HOLD="${TUG_APPTEST_LOAD_HOLD:-1}"
LOAD_HOLD_MAX="${TUG_APPTEST_LOAD_HOLD_MAX_SECS:-600}"
wait_for_load() {
    [ "$LOAD_HOLD" = 0 ] && return 0
    [ -n "$HALT_REASON" ] && return 0
    local line started waited
    line="$(bun scripts/load-hold.ts 2>/dev/null)" || return 0
    case "$line" in hold*) ;; *) return 0 ;; esac
    started="$(date +%s)"
    echo "==> holding launches: ${line#*$'\t'}; waiting for it to ease (up to ${LOAD_HOLD_MAX}s)."
    while :; do
        sleep 5
        waited=$(( $(date +%s) - started ))
        line="$(bun scripts/load-hold.ts 2>/dev/null)" || line=go
        case "$line" in
            hold*) ;;
            *) echo "==> load eased after ${waited}s; launching."; return 0 ;;
        esac
        if [ "$waited" -ge "$LOAD_HOLD_MAX" ]; then
            echo "==> load held ${LOAD_HOLD_MAX}s; launching one file and asking again."
            return 0
        fi
    done
}

START_EPOCH="$(date +%s)"
[ -n "$PROGRESS" ] && [ -z "$HALT_REASON" ] && echo "==> running ${#FILES[@]} file(s), $JOBS at a time; each reports as it finishes."

# The background tier, a rolling pool of JOBS: the moment a file finishes,
# the next starts in its slot, so a slow file holds only its own. macOS ships
# bash 3.2, which has no `wait -n`; each job instead writes its file's
# position to a FIFO as its last act, and a blocking read on it is the
# retirement. Each file runs under an instance prefix of its own, so its
# stragglers are reaped without touching the apps of the files still running
# beside it.
#
# The three loops walk BG_QUEUE, MOTION_QUEUE and FG_QUEUE in FILES's order
# with one counter, so `pos` is each copy's position.
pos=0
if [ "${#BG_QUEUE[@]}" -gt 0 ]; then
    POOL_FIFO="$RUNDIR/pool.fifo"
    mkfifo "$POOL_FIFO"
    exec 3<>"$POOL_FIFO"
    pool_seq=0
    pool_running=0
    for f in "${BG_QUEUE[@]}"; do
        if [ "$pool_running" -ge "$JOBS" ]; then
            read -r done_pos <&3
            collect_file "$done_pos"
            pool_running=$((pool_running - 1))
            check_gpu "$done_pos"
        fi
        settle_gpu
        [ -n "$HALT_REASON" ] && break
        wait_for_load
        pool_seq=$((pool_seq + 1))
        (
            export TUG_APPTEST_ID_PREFIX="${TUG_APPTEST_ID_PREFIX}-f${pool_seq}"
            run_one_file "$f" "$pos"
            reap_stragglers "$TUG_APPTEST_ID_PREFIX"
            printf '%s\n' "$pos" >&3
        ) &
        pool_running=$((pool_running + 1))
        pos=$((pos + 1))
    done
    while [ "$pool_running" -gt 0 ]; do
        read -r done_pos <&3
        collect_file "$done_pos"
        pool_running=$((pool_running - 1))
        check_gpu "$done_pos"
    done
    wait
    exec 3<&-
    reap_stragglers
fi
# Every queue starts at its own span of FILES, so a halted queue leaves its
# unlaunched copies' positions to them.
pos=${#BG_QUEUE[@]}

# The motion tail, strictly one at a time and at an unscaled budget: alone,
# a motion file has the machine its frame bars were sized for.
for f in ${MOTION_QUEUE[@]+"${MOTION_QUEUE[@]}"}; do
    settle_gpu
    [ -n "$HALT_REASON" ] && break
    wait_for_load
    TUG_APPTEST_TIMEOUT_SCALE=1 run_one_file "$f" "$pos"
    reap_stragglers
    collect_file "$pos"
    check_gpu "$pos"
    pos=$((pos + 1))
done
pos=$(( ${#BG_QUEUE[@]} + ${#MOTION_QUEUE[@]} ))

# The screen-takers, strictly one at a time. The decision resolves here,
# after every background file has already run.
for f in ${FG_QUEUE[@]+"${FG_QUEUE[@]}"}; do
    settle_gpu
    [ -n "$HALT_REASON" ] && break
    resolve_foreground_decision
    if [ "$FG_DECISION" = "skip" ]; then
        [ -n "$STREAM" ] && echo "---- $f (skipped — takes the screen) ----"
        RESULT_ROWS+=("SKIP:$f:0:0:0:$pos:${FILE_ORD[$pos]}")
        printf '%s\n' "SKIP:$f:0:0:0:$pos:${FILE_ORD[$pos]}" > "$RUNDIR/f$pos.row"
        unit_report "done" app-test "${f%.test.ts}" skipped --slot "$pos"
        [ -n "$PROGRESS" ] && printf '%3d/%-3d %5s  %-7s %-56s (takes the screen)\n' \
            "${#RESULT_ROWS[@]}" "${#FILES[@]}" "" "skipped" "${FILE_DISP[$pos]}"
        pos=$((pos + 1))
        continue
    fi
    wait_for_load
    TUG_APPTEST_TIMEOUT_SCALE=1 run_one_file "$f" "$pos"
    reap_stragglers
    collect_file "$pos"
    check_gpu "$pos"
    pos=$((pos + 1))
    sleep 0.3
done

# The confirm tail: each batch red runs once more, alone, at an unscaled
# budget, and only a red that reproduces alone stays red. A batch is several
# apps launching at once on a machine that may be busy with other work, and a
# file that passes alone and fails beside them has told you about the batch,
# not about itself. Without this every batch red reached the verdict, a
# caller fixed nothing and ran the batch again, and the next run went red on
# a different file: one arc's audit spent four twenty-file batches that way.
#
# Only the batched tier is confirmed: the motion and screen-taking tails
# already ran alone. A run with more batch reds than TUG_APPTEST_CONFIRM_MAX
# (4) is a real break or a wedged machine, and confirming each would double
# its cost, so none is re-run. A file green alone is recorded green, and the
# report names it under `Contended:` with the batch's reading beside it.
# TUG_APPTEST_CONFIRM=0 turns the tail off.
CONFIRM="${TUG_APPTEST_CONFIRM:-1}"
CONFIRM_MAX="${TUG_APPTEST_CONFIRM_MAX:-4}"
declare -a CONFIRM_POS=() CONTENDED_POS=()
if [ "$CONFIRM" != 0 ] && [ "$JOBS" -gt 1 ] && [ -z "$HALT_REASON" ]; then
    for row in ${RESULT_ROWS[@]+"${RESULT_ROWS[@]}"}; do
        IFS=':' read -r status _file _rp _rt _rs rpos _ro <<< "$row"
        [ "$rpos" -lt "${#BG_QUEUE[@]}" ] || continue
        case "$status" in FAIL|OVERTIME|ERR) CONFIRM_POS+=("$rpos") ;; esac
    done
fi
if [ "${#CONFIRM_POS[@]}" -gt "$CONFIRM_MAX" ]; then
    echo "==> ${#CONFIRM_POS[@]} batch reds, more than the $CONFIRM_MAX contention explains: none is re-run alone."
    CONFIRM_POS=()
fi
if [ "${#CONFIRM_POS[@]}" -gt 0 ]; then
    echo "==> ${#CONFIRM_POS[@]} batch red(s) run once more, alone: a red that passes alone was the batch's, not the file's."
    mkdir -p "$RUNDIR/batch"
    for p in "${CONFIRM_POS[@]}"; do
        settle_gpu
        [ -n "$HALT_REASON" ] && break
        wait_for_load
        batch_status="$(cut -d: -f1 "$RUNDIR/f$p.row")"
        # The batch's reading is kept, and the lone run writes the copy's
        # files afresh: a stale `.wedged` would make a green run OVERTIME.
        for ext in row fails notes out wedged start; do
            [ -e "$RUNDIR/f$p.$ext" ] && mv "$RUNDIR/f$p.$ext" "$RUNDIR/batch/f$p.$ext"
        done
        TUG_APPTEST_TIMEOUT_SCALE=1 run_one_file "${FILES[$p]}" "$p"
        reap_stragglers
        check_gpu "$p"
        if [ ! -f "$RUNDIR/f$p.row" ]; then
            for ext in row fails notes out wedged start; do
                [ -e "$RUNDIR/batch/f$p.$ext" ] && mv "$RUNDIR/batch/f$p.$ext" "$RUNDIR/f$p.$ext"
            done
        elif [ "$(cut -d: -f1 "$RUNDIR/f$p.row")" = PASS ]; then
            printf '%s' "$batch_status" > "$RUNDIR/f$p.contended"
            CONTENDED_POS+=("$p")
        fi
    done
    # The confirmed copies' batch readings leave the arrays the summary and
    # the record are built from, and their lone readings take their place.
    declare -a kept_rows=() kept_fails=() kept_notes=()
    is_confirmed() {
        local q
        for q in "${CONFIRM_POS[@]}"; do [ "$q" = "$1" ] && return 0; done
        return 1
    }
    for row in ${RESULT_ROWS[@]+"${RESULT_ROWS[@]}"}; do
        IFS=':' read -r _s _f _rp _rt _rs rpos _ro <<< "$row"
        is_confirmed "$rpos" || kept_rows+=("$row")
    done
    for rec in ${FAIL_DETAILS[@]+"${FAIL_DETAILS[@]}"}; do
        is_confirmed "${rec%%"$US"*}" || kept_fails+=("$rec")
    done
    for rec in ${NOTE_ROWS[@]+"${NOTE_ROWS[@]}"}; do
        is_confirmed "${rec%%"$US"*}" || kept_notes+=("$rec")
    done
    RESULT_ROWS=(${kept_rows[@]+"${kept_rows[@]}"})
    FAIL_DETAILS=(${kept_fails[@]+"${kept_fails[@]}"})
    NOTE_ROWS=(${kept_notes[@]+"${kept_notes[@]}"})
    for p in "${CONFIRM_POS[@]}"; do collect_file "$p"; done
fi

# A suspect raised by the last files to retire has no launch ahead of it to
# answer it, so it is answered here; nothing is running.
settle_gpu
stop_gpu_watch

END_EPOCH="$(date +%s)"
ELAPSED=$((END_EPOCH - START_EPOCH))

# A stopped run's unlaunched copies: never run, so no row and no record, and
# drawn skipped on the block so the panel does not hold them pending.
declare -a NOT_LAUNCHED=()
if [ -n "$HALT_REASON" ]; then
    for ((p = 0; p < ${#FILES[@]}; p++)); do
        [ -f "$RUNDIR/f$p.row" ] && continue
        NOT_LAUNCHED+=("$p")
        unit_report "done" app-test "${FILES[$p]%.test.ts}" skipped --slot "$p"
    done
fi
# The stall directory outlives the run only when it holds a reading.
rmdir "$TUG_APPTEST_STALL_DIR" 2>/dev/null || true
[ -d "$TUG_APPTEST_STALL_DIR" ] && echo "==> stall readings from this run: $TUG_APPTEST_STALL_DIR"

files_run=${#RESULT_ROWS[@]}
files_passed=0
files_failed=0
files_errored=0
files_skipped=0
files_stalled=0
files_overtime=0
tests_passed_total=0
tests_total=0
for row in ${RESULT_ROWS[@]+"${RESULT_ROWS[@]}"}; do
    IFS=':' read -r status _file rpassed rtotal _rsecs _rpos _rord <<< "$row"
    case "$status" in
        PASS) files_passed=$((files_passed + 1)) ;;
        FAIL) files_failed=$((files_failed + 1)) ;;
        OVERTIME) files_overtime=$((files_overtime + 1)) ;;
        ERR)  files_errored=$((files_errored + 1)) ;;
        SKIP) files_skipped=$((files_skipped + 1)) ;;
        STALLED) files_stalled=$((files_stalled + 1)) ;;
    esac
    tests_passed_total=$((tests_passed_total + rpassed))
    tests_total=$((tests_total + rtotal))
done

BANNER="========================================================"
echo
echo "$BANNER"
echo "APP-TEST SUMMARY"
echo "$BANNER"
printf '%-14s  %s\n' 'Sweep:' "$SWEEP_LABEL"
printf '%-14s  %d\n' 'Files run:' "$files_run"
printf '%-14s  %d\n' 'Files passed:' "$files_passed"
printf '%-14s  %d\n' 'Files failed:' "$files_failed"
printf '%-14s  %d\n' 'Files errored:' "$files_errored"
[ "$files_skipped" -gt 0 ] && printf '%-14s  %d\n' 'Files skipped:' "$files_skipped"
[ "$files_stalled" -gt 0 ] && printf '%-14s  %d\n' 'Files stalled:' "$files_stalled"
[ "$files_overtime" -gt 0 ] && printf '%-14s  %d (past the %ss budget)\n' 'Files overtime:' "$files_overtime" "$BUDGET_SECS"
if [ "$ELAPSED" -lt 60 ]; then
    printf '%-14s  %ds\n' 'Wall time:' "$ELAPSED"
else
    printf '%-14s  %dm %ds\n' 'Wall time:' $((ELAPSED / 60)) $((ELAPSED % 60))
fi
if [ "${#CONTENDED_POS[@]}" -gt 0 ]; then
    printf '%-14s  %d (red in the batch, green alone: recorded green)\n' 'Contended:' "${#CONTENDED_POS[@]}"
fi
if [ -n "$HALT_REASON" ]; then
    printf '%-14s  %s\n' 'Stopped:' "$HALT_REASON"
    printf '%-14s  %d\n' 'Not launched:' "${#NOT_LAUNCHED[@]}"
fi

echo
echo "Per-file results:"
for row in ${RESULT_ROWS[@]+"${RESULT_ROWS[@]}"}; do
    IFS=':' read -r status _file rpassed rtotal rsecs rpos _rord <<< "$row"
    reason=""
    [ "$status" = OVERTIME ] && reason="  $(overtime_reason "$rpos")"
    [ -e "$RUNDIR/f$rpos.contended" ] && \
        reason="  $(status_word "$(cat "$RUNDIR/f$rpos.contended")") in the batch, green alone"
    printf '  %-7s %-56s (%d/%d)  %4ds%s\n' "$(status_word "$status")" "${FILE_DISP[$rpos]}" "$rpassed" "$rtotal" "$rsecs" "$reason"
done

if [ ${#NOTE_ROWS[@]} -gt 0 ]; then
    echo
    echo "Diagnostics:"
    note_pos=""
    for row in "${NOTE_ROWS[@]}"; do
        npos="${row%%"$US"*}"
        njson="${row#*"$US"}"
        if [ "$npos" != "$note_pos" ]; then
            echo "  ${FILE_DISP[$npos]}"
            note_pos="$npos"
        fi
        if command -v jq >/dev/null 2>&1; then
            printf '%s' "$njson" | jq -r \
                '"    \(.label)" + (if has("value") then ": " + (if (.value|type) == "string" then .value else (.value|tojson) end) else "" end)' \
                2>/dev/null || printf '    %s\n' "$njson"
        else
            printf '    %s\n' "$njson"
        fi
    done
fi

# What the ledger already knows about the files that just went red. Asked
# BEFORE this run is recorded, so the answer is the history the reader is
# comparing against rather than one this run has already contaminated with
# its own failure. One call for the whole set, and never on a green run —
# the question only exists where there is a red file to ask it about.
# It asks the same TUGTOOL_BIN the wedge caps were read from.
HISTORY_JSON=""
HISTORY_ERR=""
declare -a RED_FILES=()
declare -a RED_POS=()
for row in ${RESULT_ROWS[@]+"${RESULT_ROWS[@]}"}; do
    IFS=':' read -r status file _p _t _s rpos _o <<< "$row"
    case "$status" in FAIL|ERR|OVERTIME) RED_FILES+=("$file"); RED_POS+=("$rpos") ;; esac
done
if [ "${#RED_FILES[@]}" -gt 0 ]; then
    if [ -z "$TUGTOOL_BIN" ]; then
        HISTORY_ERR="tugtool is not on PATH"
    elif ! command -v jq >/dev/null 2>&1; then
        HISTORY_ERR="jq is not on PATH"
    elif ! HISTORY_RAW="$("$TUGTOOL_BIN" apptest history --root "$REPO_ROOT" --json "${RED_FILES[@]}" 2>&1)"; then
        HISTORY_ERR="tugtool apptest history exited non-zero"
    elif ! HISTORY_JSON="$(printf '%s' "$HISTORY_RAW" | jq -c '[(.data.files // .files)[] | {key: .file, value: .}] | from_entries' 2>/dev/null)"; then
        HISTORY_ERR="tugtool apptest history returned unreadable JSON"
        HISTORY_JSON=""
    fi
fi

# Render one file's recorded history as the line that sits under it in the
# Failures section. Formatted from the verb's JSON, never re-derived — the
# same rule that keeps the summary and the document from drifting.
#
# Every outcome names its run's batch size, because that is what tells a
# defect from contention: some files pass alone in six seconds and time
# out at eighty in a sixteen-file batch, and without the size the two
# shapes read identically.
#
# Skew: an older `tugtool` on PATH answers without the size fields, so
# every size clause degrades to nothing rather than printing "of null".
# The direction is the harness's usual one — the recipe ships with the
# binary, but nothing makes the two versions agree.
history_line() {
    if [ -n "$HISTORY_ERR" ]; then
        echo "    history: unavailable ($HISTORY_ERR)"
        return
    fi
    [ -n "$HISTORY_JSON" ] || return 0
    printf '%s' "$HISTORY_JSON" | jq -r --arg f "$1" '
        def ago($n):
            if $n == 0 then "the last recorded run"
            elif $n == 1 then "1 recorded run ago"
            else "\($n) recorded runs ago" end;
        def size($n):
            if $n == null then null
            elif $n == 1 then "alone"
            else "in a batch of \($n)" end;
        def sizes($lo; $hi):
            if $lo == null or $hi == null then null
            elif $lo == $hi then size($lo)
            else "in batches of \($lo)-\($hi)" end;
        def clause($sep; $phrase): if $phrase == null then "" else $sep + $phrase end;
        (.[$f] // empty) as $h
        | if $h == null then empty
          elif $h.answer == "no-history" then
            "    history: no recorded runs for this file"
          elif $h.answer == "last-green" then
            "    history: last green \($h.sha) (\($h.date), \(ago($h.runsAgo))"
            + clause(", "; size($h.filesInRun))
            + (if $h.dirty then ", dirty tree" else "" end) + ")"
          else
            "    history: red in the last "
            + (if $h.count == 1 then "recorded run" else "\($h.count) recorded runs" end)
            + clause(" "; sizes($h.minFilesInRun; $h.maxFilesInRun))
            + ", back to \($h.backToSha) (\($h.backToDate))"
            + (if $h.lastGreen then "; last green \($h.lastGreen.sha) (\($h.lastGreen.date)"
                 + clause(", "; size($h.lastGreen.filesInRun)) + ")" else "" end)
          end'
}

if [ ${#FAIL_DETAILS[@]} -gt 0 ]; then
    echo
    echo "Failures:"
    fail_pos=""
    for row in "${FAIL_DETAILS[@]}"; do
        dpos="${row%%"$US"*}"; rest="${row#*"$US"}"
        dtitle="${rest%%"$US"*}"; rest="${rest#*"$US"}"
        dmsg="${rest%%"$US"*}"
        dloc="${rest##*"$US"}"
        if [ "$dpos" != "$fail_pos" ]; then
            echo "  ${FILE_DISP[$dpos]}"
            history_line "${FILES[$dpos]}"
            fail_pos="$dpos"
        fi
        echo "    > $dtitle"
        [ -n "$dmsg" ] && printf '%s\n' "$dmsg" | sed 's/^/      /'
        [ -n "$dloc" ] && echo "      $dloc"
    done
fi

# A green file the record had red is a recovery, as much news as a failure:
# asked of the green files in one more history call, before this run is
# recorded, and only when the run has a block to draw it on. A file whose
# recorded runs end in a red streak is amended with that history, which is
# what the panel reads as "recovered".
declare -a GREEN_FILES=()
declare -a GREEN_POS=()
for row in ${RESULT_ROWS[@]+"${RESULT_ROWS[@]}"}; do
    IFS=':' read -r status file _p _t _s rpos _o <<< "$row"
    [ "$status" = PASS ] && GREEN_FILES+=("$file") && GREEN_POS+=("$rpos")
done
if [ "${#GREEN_FILES[@]}" -gt 0 ] && [ -n "$TUGTOOL_BIN" ] && [ -n "${TUG_SESSION_ID:-}" ] \
    && command -v jq >/dev/null 2>&1; then
    GREEN_HISTORY_RAW="$("$TUGTOOL_BIN" apptest history --root "$REPO_ROOT" --json "${GREEN_FILES[@]}" 2>/dev/null || true)"
    RECOVERED_JSON="$(printf '%s' "$GREEN_HISTORY_RAW" \
        | jq -c '[(.data.files // .files // [])[] | select(.answer == "red-streak") | {key: .file, value: .}] | from_entries' 2>/dev/null || true)"
    if [ -n "$RECOVERED_JSON" ] && [ "$RECOVERED_JSON" != "{}" ]; then
        SAVED_HISTORY_JSON="$HISTORY_JSON"; SAVED_HISTORY_ERR="$HISTORY_ERR"
        HISTORY_JSON="$RECOVERED_JSON"; HISTORY_ERR=""
        # Each copy's cell is amended by its position; the history is the
        # file's, so every copy of a recovered file says so.
        for p in "${GREEN_POS[@]}"; do
            f="${FILES[$p]}"
            green_history="$(history_line "$f" | sed 's/^ *history: //')"
            [ -n "$green_history" ] && unit_report amend app-test "${f%.test.ts}" --slot "$p" --history "$green_history"
        done
        HISTORY_JSON="$SAVED_HISTORY_JSON"; HISTORY_ERR="$SAVED_HISTORY_ERR"
    fi
fi

# The block's last report: every file landed, and each red carrying the line
# the record says of it. Posted before the call returns, so the block settles
# on this.
for p in ${RED_POS[@]+"${RED_POS[@]}"}; do
    f="${FILES[$p]}"
    red_history="$(history_line "$f" | sed 's/^ *history: //')"
    [ -n "$red_history" ] && unit_report amend app-test "${f%.test.ts}" --slot "$p" --history "$red_history"
done
unit_report finish app-test "${HALT_REASON:+stopped: GPU canary failed (${GPU_STALL_STAGE}); }$files_passed passed, $((files_failed + files_errored + files_overtime)) failed, $files_stalled stalled"

# The JSON document, when asked for. It is serialized from the SAME arrays
# the summary above renders — never by re-parsing the printed text — so the
# two renderings cannot drift. It never touches stdout: mixing a document
# into the human summary would recreate the parsing problem in a new form.
if [ -n "${TUG_APPTEST_JSON:-}" ]; then
    if ! command -v jq >/dev/null 2>&1; then
        echo "[app-test] TUG_APPTEST_JSON is set but jq is not on PATH — no document written." >&2
    else
        if [ "$files_failed" -eq 0 ] && [ "$files_errored" -eq 0 ] && [ "$files_stalled" -eq 0 ]; then
            json_verdict=PASS
        else
            json_verdict=FAIL
        fi
        [ -n "$HALT_REASON" ] && json_verdict=STOPPED
        {
            for row in ${RESULT_ROWS[@]+"${RESULT_ROWS[@]}"}; do
                IFS=':' read -r status file rpassed rtotal rsecs rpos rord <<< "$row"
                fails="$(
                    for d in ${FAIL_DETAILS[@]+"${FAIL_DETAILS[@]}"}; do
                        dpos="${d%%"$US"*}"; rest="${d#*"$US"}"
                        [ "$dpos" = "$rpos" ] || continue
                        dtitle="${rest%%"$US"*}"; rest="${rest#*"$US"}"
                        jq -n --arg title "$dtitle" \
                              --arg message "${rest%%"$US"*}" \
                              --arg location "${rest##*"$US"}" \
                              '{title:$title,message:$message,location:$location}'
                    done | jq -s '.'
                )"
                # `fromjson? // empty` drops a note that is not valid JSON
                # instead of failing the whole object. Nothing but `note()`
                # should be emitting this sentinel, but a hand-written
                # `console.log("TUG-NOTE: …")` can, and one of those used to
                # take its entire FILE out of the document while `totals`
                # went on counting it — the two renderings disagreeing is
                # the one thing this channel promised could not happen. The
                # human summary already prints such a line raw, so it is
                # reported either way.
                notes="$(
                    for n in ${NOTE_ROWS[@]+"${NOTE_ROWS[@]}"}; do
                        [ "${n%%"$US"*}" = "$rpos" ] || continue
                        printf '%s\n' "${n#*"$US"}"
                    done | jq -R 'fromjson? // empty' | jq -s '.'
                )"
                # Belt and braces: `--argjson` on an empty string is a hard
                # error, and no single file is worth losing the document.
                [ -n "$notes" ] || notes='[]'
                [ -n "$fails" ] || fails='[]'
                # The same answer the text line formats, from the same
                # JSON — a red file carries its history in both renderings
                # or in neither. `null` on a green file, on a file the
                # lookup could not answer for, and on a lookup that failed.
                history='null'
                if [ -n "$HISTORY_JSON" ]; then
                    history="$(printf '%s' "$HISTORY_JSON" | jq -c --arg f "$file" '.[$f] // null')"
                    [ -n "$history" ] || history='null'
                fi
                jq -n --arg file "$file" --arg status "$status" \
                      --argjson passed "$rpassed" --argjson total "$rtotal" \
                      --argjson seconds "$rsecs" \
                      --argjson ordinal "$rord" --argjson position "$rpos" \
                      --argjson failures "$fails" --argjson notes "$notes" \
                      --argjson history "$history" \
                      '{file:$file,ordinal:$ordinal,position:$position,status:$status,passed:$passed,total:$total,seconds:$seconds,failures:$failures,notes:$notes,history:$history}'
            done
        } | jq -s \
            --arg sweep "$SWEEP_LABEL" \
            --arg verdict "$json_verdict" \
            --argjson wall "$ELAPSED" \
            --argjson filesRun "$files_run" \
            --argjson filesPassed "$files_passed" \
            --argjson filesFailed "$files_failed" \
            --argjson filesErrored "$files_errored" \
            --argjson filesSkipped "$files_skipped" \
            --argjson filesStalled "$files_stalled" \
            --argjson testsPassed "$tests_passed_total" \
            --argjson testsTotal "$tests_total" \
            --arg stoppedReason "$HALT_REASON" \
            --argjson notLaunched "${#NOT_LAUNCHED[@]}" \
            '{sweep:$sweep, wallSeconds:$wall, verdict:$verdict}
             + (if $stoppedReason == "" then {} else {stoppedReason:$stoppedReason, notLaunched:$notLaunched} end)
             + {
              totals:{filesRun:$filesRun, filesPassed:$filesPassed,
                      filesFailed:$filesFailed, filesErrored:$filesErrored,
                      filesSkipped:$filesSkipped, filesStalled:$filesStalled,
                      testsPassed:$testsPassed,
                      testsTotal:$testsTotal},
              files: .}' > "$TUG_APPTEST_JSON"
    fi
fi

# Leave the record behind. Assembled from the same arrays both renderings
# above came from, and written only through `tugtool` — the recipe never
# opens SQLite, so no foreign build ever joins a live ledger's WAL.
#
# This is telemetry, and telemetry never gates a run: every failure here is
# one stderr line naming the skip, and the verdict and exit code below do
# not move. A test runner that failed because its diagnostics failed would
# be a worse tool than the one we have.
if [ -z "$TUGTOOL_BIN" ]; then
    echo "[app-test] results not recorded: tugtool is not on PATH" >&2
elif ! command -v jq >/dev/null 2>&1; then
    echo "[app-test] results not recorded: jq is not on PATH" >&2
else
    record_verdict=PASS
    { [ "$files_failed" -eq 0 ] && [ "$files_errored" -eq 0 ] && [ "$files_stalled" -eq 0 ] && [ "$files_overtime" -eq 0 ]; } || record_verdict=FAIL
    [ -n "$HALT_REASON" ] && record_verdict=STOPPED
    record_head="$(git -C "$REPO_ROOT" rev-parse --short HEAD 2>/dev/null || echo unknown)"
    record_branch="$(git -C "$REPO_ROOT" rev-parse --abbrev-ref HEAD 2>/dev/null || echo unknown)"
    record_dirty=false
    [ -n "$(git -C "$REPO_ROOT" status --porcelain 2>/dev/null)" ] && record_dirty=true
    record_payload="$(
        {
            # One row per copy, each under the plain file name: repeats add
            # to the history of one file. A copy is a screen-taker when its
            # position falls in the span of FILES that FG_QUEUE takes.
            fg_from=$(( ${#BG_QUEUE[@]} + ${#MOTION_QUEUE[@]} ))
            for row in ${RESULT_ROWS[@]+"${RESULT_ROWS[@]}"}; do
                IFS=':' read -r status file rpassed rtotal rsecs rpos _rord <<< "$row"
                # The ledger knows no OVERTIME: it is a red with its real time.
                [ "$status" = OVERTIME ] && status=FAIL
                # The reds of a stopped run ran on a wedged GPU service, which
                # says nothing about the file: a machine state, not a red.
                if [ -n "$HALT_REASON" ]; then
                    case "$status" in (PASS|SKIP) ;; (*) status=STALLED ;; esac
                fi
                fg=false
                [ "$rpos" -ge "$fg_from" ] && fg=true
                # A red file's failures, from the rows the report's
                # `Failures:` section prints, so the run is recorded where
                # `tugtool test last --failures` names them.
                rfails="$(
                    for d in ${FAIL_DETAILS[@]+"${FAIL_DETAILS[@]}"}; do
                        dpos="${d%%"$US"*}"; rest="${d#*"$US"}"
                        [ "$dpos" = "$rpos" ] || continue
                        dtitle="${rest%%"$US"*}"; rest="${rest#*"$US"}"
                        jq -n --arg title "$dtitle" \
                              --arg message "${rest%%"$US"*}" \
                              --arg location "${rest##*"$US"}" \
                              '{title:$title,message:$message,location:$location}'
                    done | jq -s '.'
                )"
                [ -n "$rfails" ] || rfails='[]'
                jq -n --arg file "$file" --arg status "$status" \
                      --argjson passed "$rpassed" --argjson total "$rtotal" \
                      --argjson secs "$rsecs" --argjson foreground "$fg" \
                      --argjson failures "$rfails" \
                      '{file:$file,status:$status,passed:$passed,total:$total,secs:$secs,foreground:$foreground,failures:$failures}'
            done
        } | jq -s \
            --argjson startedAt "$START_EPOCH" --argjson endedAt "$END_EPOCH" \
            --arg runRoot "$REPO_ROOT" \
            --arg branch "$record_branch" --arg headSha "$record_head" \
            --argjson dirty "$record_dirty" \
            --arg sweep "$SWEEP_LABEL" --arg selection "$SELECTION_LABEL" \
            --argjson wallSecs "$ELAPSED" --arg verdict "$record_verdict" \
            --arg stoppedReason "$HALT_REASON" \
            '{startedAt:$startedAt, endedAt:$endedAt, runRoot:$runRoot,
              branch:$branch, headSha:$headSha, dirty:$dirty, sweep:$sweep,
              selection:$selection, wallSecs:$wallSecs, verdict:$verdict,
              files: .} + (if $stoppedReason == "" then {} else {stoppedReason:$stoppedReason} end)'
    )"
    if [ -z "$record_payload" ]; then
        echo "[app-test] results not recorded: could not assemble the run payload" >&2
    elif ! printf '%s' "$record_payload" | "$TUGTOOL_BIN" apptest record >/dev/null; then
        echo "[app-test] results not recorded: tugtool apptest record exited non-zero" >&2
    fi

    # The reach maps of the files that passed: what each one's run actually
    # executed, which the selector ranks by. A red file's map is not a fact
    # about the test, so it is never recorded. One map per file name, the
    # first passing copy's. Telemetry, like the record above.
    if [ "${TUG_APPTEST_REACH:-}" = "1" ]; then
        reach_payload="$(
            {
                reach_seen=" "
                for row in ${RESULT_ROWS[@]+"${RESULT_ROWS[@]}"}; do
                    IFS=':' read -r status file _p _t _s rpos _o <<< "$row"
                    [ "$status" = PASS ] || continue
                    case "$reach_seen" in *" $file "*) continue ;; esac
                    reach_file="$RUNDIR/reach/f$rpos.json"
                    [ -s "$reach_file" ] || continue
                    reach_seen="$reach_seen$file "
                    jq -c --arg file "$file" '{file:$file, map:.}' "$reach_file"
                done
            } | jq -s \
                --arg runRoot "$REPO_ROOT" --arg headSha "$record_head" \
                --argjson recordedAt "$END_EPOCH" \
                'if length == 0 then empty else
                 {runRoot:$runRoot, headSha:$headSha, recordedAt:$recordedAt, files: .} end'
        )" || reach_payload=""
        if [ -n "$reach_payload" ] && \
            ! printf '%s' "$reach_payload" | "$TUGTOOL_BIN" apptest reach record >/dev/null; then
            echo "[app-test] reach maps not recorded: tugtool apptest reach record exited non-zero" >&2
        fi
    fi
fi

echo "$BANNER"
# The denominator is what RAN. `files_run` is the requested count and includes
# skipped files, so using it read as "5 files are not green" on a run where five
# files were never asked to be green. Skips are named in their own clause instead.
files_ran=$((files_run - files_skipped))
skip_clause=""
[ "$files_skipped" -gt 0 ] && skip_clause="; $files_skipped skipped"
# A stalled file is not a red, but it is not a green either: nobody learned
# whether that file works, so the run cannot say PASS.
stall_clause=""
[ "$files_stalled" -gt 0 ] && stall_clause="; $files_stalled stalled"
[ "$files_overtime" -gt 0 ] && stall_clause="$stall_clause; $files_overtime over the ${BUDGET_SECS}s budget"
if [ -n "$HALT_REASON" ]; then
    if [ -n "$GPU_HAND" ]; then
        remedy="run sudo killall coreaudiod, or restart the Mac, and run again"
    else
        remedy="restart the Mac and run again"
    fi
    printf 'VERDICT: STOPPED  (the GPU canary failed after in-place recovery, stuck in %s; %d/%d files green, %d not launched; %s)\n' \
        "$GPU_STALL_STAGE" "$files_passed" "$files_ran" "${#NOT_LAUNCHED[@]}" "$remedy"
    exit 1
elif [ "$files_failed" -eq 0 ] && [ "$files_errored" -eq 0 ] && [ -z "$stall_clause" ]; then
    printf 'VERDICT: PASS  (%d/%d files green%s; %d/%d tests passed)\n' \
        "$files_passed" "$files_ran" "$skip_clause" "$tests_passed_total" "$tests_total"
    exit 0
else
    printf 'VERDICT: FAIL  (%d/%d files green; %d file(s) failed%s%s; %d/%d tests passed)\n' \
        "$files_passed" "$files_ran" $((files_failed + files_errored)) "$stall_clause" "$skip_clause" \
        "$tests_passed_total" "$tests_total"
    exit 1
fi
