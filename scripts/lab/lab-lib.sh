# shellcheck shell=bash
# lab-lib.sh — what every lab script that boots a guest shares. Sourced, never
# run. Expects TART_HOME to be exported already.
#
# A run's clone is `run-<kind>-<base>-p<pid>r<n>`: the kind of run, the base it
# was cloned from, the pid of the script that made it and a random number. Two
# runs therefore never share a clone, even on one base, and the pid is what
# tells a clone some live run is using from one a dead run left behind.
# `lab_sweep` deletes the second kind, and every run calls it before it clones.
# A clone kept for a look (`--keep`) is renamed `run-<kind>-<base>-kept-<n>`,
# which the sweep never matches.

# The lab's local VMs, one name per line, read from Tart's own directory
# ($TART_HOME/vms/<name>/config.json) rather than from `tart list`. `tart list`
# reads every VM's disk image to report its size, and while a macOS 27 guest is
# running that read fails ("Resource temporarily unavailable"), so the whole
# listing fails, with or without --quiet, for as long as the guest runs. A lab
# script that listed would fail whenever another run had Golden Gate up.
lab_vm_names() {
    local dir
    for dir in "$TART_HOME"/vms/*/; do
        [ -f "$dir/config.json" ] && basename "$dir"
    done
    return 0
}

# Exit 0 when a local VM of this exact name exists: lab_vm_exists <name>.
lab_vm_exists() {
    [ -f "$TART_HOME/vms/$1/config.json" ]
}

# What a guest of this base takes of the host, as the words burse is asked with:
# lab_guest_ask <base> prints `--cores <n> --memory <gb>`. The two are the
# base's own `cpuCount` and `memorySize`, in bytes, in Tart's config, since a
# clone starts with what its base has. A base whose config cannot be read is
# taken to be the size the lab makes one, 4 cores and 8 GB.
lab_guest_ask() {
    local config="$TART_HOME/vms/base-$1/config.json" cores bytes
    cores="$(plutil -extract cpuCount raw -o - "$config" 2>/dev/null || true)"
    bytes="$(plutil -extract memorySize raw -o - "$config" 2>/dev/null || true)"
    case "$cores" in '' | *[!0-9]* | 0) cores=4 ;; esac
    case "$bytes" in '' | *[!0-9]* | 0) bytes=8589934592 ;; esac
    printf -- '--cores %s --memory %s\n' "$cores" "$(((bytes + 1073741823) / 1073741824))"
}

# The run name `lab-new` and `lab-wipe` take (no `run-` prefix) for this script's
# clone of <base>: lab_run_name <kind> <base>.
lab_run_name() {
    printf '%s-%s-p%sr%s\n' "$1" "$2" "$$" "$RANDOM"
}

# Delete every run clone whose maker is no longer running: a run killed before
# its cleanup could delete its own. Clones of live runs, kept clones, clones
# named any other way, and the bases are left alone.
lab_sweep() {
    local name pid
    lab_vm_names | sed -n 's/^\(run-.*-p\([0-9][0-9]*\)r[0-9][0-9]*\)$/\1 \2/p' | while read -r name pid; do
        if ! ps -p "$pid" >/dev/null 2>&1; then
            echo "==> sweeping $name, left by a run that is gone"
            tart stop "$name" >/dev/null 2>&1 || true
            tart delete "$name" >/dev/null 2>&1 || echo "warning: could not delete $name" >&2
        fi
    done
}

# Keep this run's clone for a look, under a name the sweep never takes:
# lab_keep <kind> <base> <run>. Prints the wipe command.
lab_keep() {
    local kept="$1-$2-kept-$RANDOM"
    if tart rename "run-$3" "run-$kept" >/dev/null 2>&1; then
        echo "==> kept run-$kept (stopped); wipe it with: just lab-wipe $kept"
    else
        echo "==> kept run-$3 (stopped), but could not rename it; the next lab run will sweep it" >&2
    fi
}
