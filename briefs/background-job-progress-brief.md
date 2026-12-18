<!-- tug-brief: 7df8eeac -->
# Background job progress

**Purpose:** A long download run in a background Bash job shows nothing on its block, and the wait the model sets beside it reads "22 probes · 22 pass" while no probe has held. The user should see the download itself: bytes, rate and time left, on the job's own block.

---

## Purpose {#purpose}

In `liven:small-sushi` (turn 28) the model started Apple's FLiTo demo server in the background; its first start downloads about 8 GB of weights. The transcript showed:

- the server's block: "in background 5m 27s", and nothing else;
- a `tugtool report wait --label "FLiTo server" --until 'curl -sf http://localhost:8000/health'` block beside it: "FLiTo server 22 probes ● 22 pass", and under it "waiting 5m 15s".

The user's words: "We clearly need a better download interface for the transcript. This sucks." When the shape below was put to them (the background block as the progress surface, with the wait panel made honest), they confirmed it: "Yeah, This is what I was thinking."

---

## Evidence {#evidence}

**[F01] The wait panel counts every probe as a pass.** `run_wait` (`tugrust/crates/tugtool/src/report.rs:302`) posts each probe as a report with `done` = probes run, `unit: "probe"` and no failures. The panel's `Tally` (`tugdeck/src/components/tugways/cards/blocks/report-panel.tsx:163`) prints `counts.pass`, which for this report is every probe. So "22 pass" meant 22 probes, none of which held. **(verified, read from the code)**

**[F02] A silent probe leaves the wait with no line.** `wait_text` appends the probe's last output line, and `curl -sf` prints nothing on failure, so the panel said only "waiting 5m 15s". The probe's exit status (curl's 7, connection refused) was never shown. **(verified, read from the code and the screenshot)**

**[F03] The progress existed, in a file the card never reads.** The server command was `pixi run python demos/flito/fastapi_flito_demo.py … > scratch/outside-in/shape/flito-server.log 2>&1` with `run_in_background`. That log is 165 KB and holds 1,690 tqdm progress lines, separated by carriage returns, such as `flito_4step_dmdinit.ckpt (8 connections):  70%|███████   | 2.36G/3.36G [01:17<00:25, 42.7MB/s]`. Several files came down in turn (1.02 GB, 3.36 GB, 1.13 GB). **(verified, read from the log)**

**[F04] Because of the redirect, the job's own output file was empty.** The task output files under `/private/tmp/claude-501/…/0e425972-…/tasks/` for that session's two recent background jobs are 0 bytes. So reading only the harness's output file would have shown nothing for this exact case. Commands that redirect to a log are common for servers. **(verified)**

**[F05] The card already knows each background job's output file.** `tugdeck/src/lib/code-session-store/select-jobs.ts` parses "Command running in background with ID: … Output is being written to: <path>" into `outputFile` on the job's roster row, and the reducer carries it (`reducer.ts:4037`). What is missing is a host-side read of that file and a face to draw it. **(verified, read from the code)**

**[F06] The redirect target is readable from the command text.** `tugchanges-core::shell_ops` already parses shell commands to attribute file writes, and a plain `> path` / `>> path` / `&> path` redirect is among the shapes it reads. **(inferred from its role; confirm the redirect target is exposed before relying on it)**

**[F07] tqdm writes progress to a non-tty.** The log in [F03] shows that huggingface_hub's bars were written to a redirected file. pip's progress bar and `git clone`'s "Receiving objects: 45%" are suppressed or reduced when the output is not a terminal. **(tqdm verified from the log; pip and git are inferred and untested)**

---

## Decisions {#decisions}

**[B01] The background job's block is the progress surface.** While a background Bash job runs, its block shows the newest progress line it wrote, parsed into a bar, bytes done and total, rate, and time left; with several files in turn, the current file's name. The user confirmed this over a separate download row in JOBS or a band of its own. Progress belongs to the command that makes it, and every model download, `pip install` and clone already prints it.

**[B02] The card reads the job's output file and, when the command redirected its output, the redirect target.** [F04] shows that the output file alone misses the common server shape. The target is read from the command text by the same grammar that attributes edits ([F06]); a target the grammar cannot read is not guessed at.

**[B03] The read follows the file and is not a timer.** The host reads the tail of a growing file as it changes, per "No polling in the product", and only while the job runs and its block is on screen. It reads the last few KB only, splitting on both `\r` and `\n`, because a tqdm file is mostly overwritten lines ([F03]).

**[B04] The parser knows a small, named set of formats and draws nothing it does not recognise.** At least tqdm (percent, `done/total` with a unit, `[elapsed<left, rate]`, an optional `name:` prefix). The arc's steps decide whether curl's meter and git's "Receiving objects" earn a place, based on what those tools actually write when not on a tty ([F07]). A line that does not parse shows nothing. A raw log line on the block is not progress.

**[B05] A wait is drawn as a wait, never as a tally.** `report wait`'s panel shows how long it has waited and what the last probe said, with no pass or fail count. A failed probe is not a failed unit, and the probe that holds ends the wait. When a probe prints nothing, the line names its exit status ("not yet · exit 7"). This changes `run_wait`'s report, the panel's model for a `probe` unit, or both. The arc picks the smaller change that keeps the panel's other faces as they are.

**[B06] `report wait` gains `--watch <path> [--expect <size>]` for a download that prints no progress.** It samples the size of a file or directory, such as the Hugging Face cache, and reports bytes, rate and, with `--expect`, a bar and time left. It is the fallback rung, not the primary interface.

**[B07] The prompt says so.** `tugplug/tool-calls.md` gains a short passage: a background command that downloads is its own progress surface, so the model starts it without silencing its output (a redirect to a log is fine; `-q` or `HF_HUB_DISABLE_PROGRESS_BARS` is not), and it does not set up a health-check wait to stand in for progress. A wait for readiness after the download is still fine. The passage ships in the plugin, so it holds on every project ([the standalone contract](../tugplug/CLAUDE.md#the-standalone-contract)).

---

## Open Questions {#open-questions}

- **Where does the host read come from?** tugcast reading a path under `/private/tmp/claude-501/…` or a project log, on the deck's behalf: confirm which endpoint or feed carries it and that reading a path the session named needs no new permission. The arc settles this from the code.
- **What does the block show after the job ends?** Likely the last progress reading, frozen, or nothing, since a background job's end already posts its own notification. Decide when the face is drawn.

---

## Non-goals {#non-goals}

- **A download row in JOBS, or a separate band.** Considered and declined by the user in favour of [B01].
- **Showing a background job's raw output on its block.** A live log tail is a different feature with its own noise problem. Only a parsed progress line is drawn ([B04]).
- **Progress for foreground calls.** A foreground runner already reports through the report ladder. This brief is about the background job that has no voice.
- **Parsing arbitrary formats, or a config-declared progress regex.** Start with the named few. A project-declared pattern can come later, if a real case shows the need.

---

## Exit {#exit}

One arc. A sketch of its steps, in order:

1. Make the wait honest: no pass tally for a `probe` report, and the exit status on a silent probe ([B05]), with tests in `report.rs` and the panel's model.
2. Add `report wait --watch <path> [--expect <size>]` ([B06]).
3. Write a progress-line parser over recorded fixtures, starting from tqdm lines taken from the FLiTo log in [F03]. Settle curl and git by capturing their non-tty output ([B04]).
4. Resolve the file a background job writes: its output file, or the redirect target read through `shell_ops` ([B02]).
5. Have the host read the tail of that file and carry the parsed reading to the deck, following the file as it grows ([B03]).
6. Draw the progress face on the running background block ([B01]), including several files in turn.
7. Add the `tugplug/tool-calls.md` passage ([B07]).
