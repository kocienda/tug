#!/bin/sh
# burse-run.sh — `burse_run` as a command.
#
# For a place that takes a command and cannot take a shell function: after the
# `--` of `tugtool host gate run` or `scripts/lab/lab-slot`, or a program that
# starts a process. The words are those of `burse run`:
#
#     burse-run.sh --quiet --wait=60 -- just --quiet app-test
#
# It asks burse and runs the command, and ends with the command's status. On a
# Mac with no burse the command runs as it would have, and nothing is said.
# burse.sh beside it is burse's own, copied unedited (burse/VENDORED.md).

# shellcheck source=tugrust/scripts/burse.sh
. "$(dirname "$0")/burse.sh"
burse_run "$@"
