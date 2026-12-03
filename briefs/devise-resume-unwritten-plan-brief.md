<!-- tug-brief: 5a2f050c -->
# A planned arc before its plan and its branch exist

**Purpose:** A planned arc whose plan stage stops before it has written the plan can never be resumed, and two readings of the same arc in that window are wrong. All three come from code that assumes a planned arc already has its plan file, its branch and its worktree.

---

## Purpose {#purpose}

Tito reported this from `webbo-ci`, on Tug 0.9.6 (`f2a620051`), arc `insights-patterns`:

> A planned arc gets stuck if its plan stage (devise) stops to ask a question before it has written `plan.md`. After I answer, every resume is refused because `plan.md` is missing. That file is exactly what the stage was going to write, so the arc can never recover; the only way out is to discard it and open it again.

The arc log shows the sequence: `arc-stop devise needs a decision`, then `arc-answer`, `arc-resume devise`, and six seconds later an `arc-note` and `arc-stop devise records disagree`. A second resume fails the same way. The note reads:

> the arc record names `.tug/arcs/insights-patterns/plan.md` as the document it is driving and no file stands there, nor does the arc have a plan or task list anywhere else.

The plan stage's session has no new turns after either resume.

Tito noticed two smaller things in the same window:

> `tugtool arc status insights-patterns` printed `Error: Arc not found` while the arc was stuck, but `tugtool arc show` and `tugtool arc list` both found it (status paperwork, no branch yet).

> The plan stage was told it was running in the worktree `.tug/worktrees/insights-patterns`, but no such worktree or branch existed. The stage worked in the main checkout instead.

---

## Evidence {#evidence}

Every finding below was read out of the code at `9c2255cd7`. None was reproduced by running an arc.

**[F01] The doctor reports a plan that has not been written yet as a missing document.** `check_arc` in `tugrust/crates/tugarc-core/src/doctor.rs` (line 419) takes `arc.plan`, falling back to `arc.document`, and emits `arc-document-missing` when no file stands at that path and the arc has no ledger file. It does not look at which stage the arc is in. **(verified by reading)**

**[F02] The first devise dispatch passes only because of the order of two acts.** `rotate` in `tugrust/crates/tugcast/src/feeds/arc_runner.rs` calls `records_agree_or_stop` at line 2950 and writes the `arc-plan` line (`append_arc_plan`) at line 3020. When the doctor runs, the record names no plan, so [F01]'s check reads the brief, which exists. After the dispatch the record names the plan's target path. **(verified by reading)**

**[F03] Every resume of a devise stage with no plan file is stopped before a prompt is sent.** `continue_stage` calls `records_agree_or_stop(ctx, arc, stage, true)` at `arc_runner.rs:3505`. The doctor now emits `arc-document-missing`, which is not among the codes the runner excludes (`arc-unbound`, `SEAT_LIVENESS_CODE`, `BASE_ECHO_CODE`, and on a resume `OPEN_STEP_CODES`), so the arc is stopped as `RecordsDisagree` with the finding's sentence as its note. This matches the reported log and the absence of new turns. A resume that seats a fresh session goes through `rotate`, which runs the same check with the plan line already recorded, so it is refused too. **(verified by reading)**

**[F04] The cause of the stop does not matter.** Nothing in [F01]–[F03] depends on `needs a decision`. Any stop in devise before the plan file lands, such as a user Stop, an API error or a stall, leaves the same record and meets the same refusal. **(inference from [F01]–[F03]; a runner test over a different stop reason would confirm it)**

**[F05] The false finding is not confined to the runner.** `tugtool arc doctor` calls the same `diagnose`, and `show.rs` carries the findings onto the arc's surfaces ("Where this arc's five records disagree", `tugrust/crates/tugarc-core/src/ops/show.rs:1106`). An arc that is mid-devise and healthy is reported as having a missing document. **(verified by reading; not observed on a surface)**

**[F06] Once a plan is named, the brief is no longer checked.** The `arc.plan.as_deref().or(arc.document.as_deref())` expression in [F01] reads the brief only when no plan is recorded. During devise the brief is the one document the stage is working from. **(verified by reading)**

**[F07] `arc status` refuses any arc with no branch.** `status_in` (`show.rs:1320`) returns `ArcError::NotFound` when `tugarc/<name>` does not exist. A planned arc has no branch until its implement stage: `seat_for` (`arc_runner.rs:2477`) calls `create_in` for implement and audit only. The `arc show` CLI handles the same arc by falling back from `show_in` to `show_record_in` (`tugrust/crates/tugtool/src/arc.rs:3170`–`3178`), and `list_in` lists it with status `paperwork` (`show.rs:153`–`170`). **(verified by reading)**

**[F08] The `where:` line names a worktree that does not exist for devise and review.** `seat_for` returns `worktree_path(project, name)` for `ArcStage::Devise | ArcStage::Review` without creating anything (`arc_runner.rs:2492`). `where_clause` (`tugrust/crates/tugcast/src/wheel/prompt.rs:240`) prints `where: worktree <path> · session <id> bound · stage <stage>` for every stage. **(verified by reading)**

**[F09] The skills tell those stages to trust the line.** `tugplug/skills/arc-devise/SKILL.md` (section 5) says the line names "the arc's worktree" and that "there is nothing to probe for and nothing to confirm". `tugplug/skills/arc-review/SKILL.md` (section 0) says the same of `where: worktree <abs path> · session <id> bound · stage review`. Both stages work on documents under `.tug/arcs/<name>/` in the base checkout; the record's own comment calls the plan path "base-relative, and superseded by the worktree copy from adoption on" (`tugrust/crates/tugarc-core/src/arc.rs:486`). **(verified by reading)**

---

## Decisions {#decisions}

**[B01] The fix for the resume goes in the doctor, not the runner.** While the arc's current stage is devise, or no stage has been seated yet, a named plan path is where the plan will land, and its absence is not a finding. From review onward the check is unchanged. An exclusion in `records_agree_or_stop` was the alternative and is rejected: it would repair the resume and leave `tugtool arc doctor` and the arc's surfaces reporting a false disagreement ([F05]). The doctor is where the sentence is wrong, so that is where it is corrected.

**[B02] During devise the doctor checks the brief.** In the window [B01] opens, `check_arc` checks `arc.document` in place of the plan, so a devise stage whose brief has gone is still caught ([F06]). The finding keeps the code `arc-document-missing`.

**[B03] The predicate reads only the arc record.** It uses the record's stages, not a marker written at dispatch or at stop. An arc already stuck in this state, Tito's included, resumes on its next Resume under the fixed build, and nothing is migrated.

**[B04] `rotate`'s ordering is left as it is.** After [B01] the first dispatch no longer depends on the doctor running before the `arc-plan` line ([F02]), and moving either act buys nothing. The plan should not reorder them.

**[B05] `arc status` answers for an arc with no branch.** A paperwork arc is an arc, and `arc show` and `arc list` already say so ([F07]). `status_in` reports it with the fields a branchless arc has, such as its documents, its stage and stop from the record, and its bound session, and with the branch-derived fields (rounds, worktree dirt, readiness to join) empty or false. `Arc not found` is kept for a name that has no branch, no documents and no record.

**[B06] For devise and review the `where:` line names the base checkout.** The line reads `where: checkout <abs path> · session <id> bound · stage <stage>` for those two stages, with the project's path, and keeps `where: worktree <abs path> · …` for implement and audit, whose worktree `seat_for` has made. The line is handed to the stage as a fact it must not probe, so it has to be one ([F08], [F09]). Creating the worktree early was the alternative and is rejected under Non-goals.

**[B07] The skill text changes in the same arc.** `tugplug/skills/arc-devise/SKILL.md` and `tugplug/skills/arc-review/SKILL.md` describe the line as [B06] writes it: the checkout the arc's documents live in, with the worktree made when the implement stage is seated. The plugin ships in the bundle, so the two must not land apart.

**[B08] The tests assert the guarantees, in three places.** A doctor unit test: plan named, file absent, stage devise yields no `arc-document-missing`; the same record at review yields it; a devise record whose brief is absent yields it. A runner test: devise stops on `needs a decision`, the answer lands, and the resume delivers the continue prompt with the answer and no `records disagree` stop. Tests for `status_in` on a paperwork arc, and for the `where:` line on each of the four stages. Existing assertions on `where: worktree` for implement and audit hold unchanged; the `prompt.rs` tests that pass `"devise"` and `"review"` to `where_clause` (lines 563 and 569) assert the old wording for those stages, and they move with [B06], said plainly in the commit.

---

## Open Questions {#open-questions}

- **Does anything else read the devise or review seat as a worktree?** `continue_stage` passes the same `seat` on, and `worktree_dirt_for(arc)` composes the dirty clause on every resume. I did not read what either does when the worktree is absent. Reading those two call sites settles it; if the dirty clause reports on a path that is not there, it takes the checkout under [B06] or is skipped for these stages.

---

## Non-goals {#non-goals}

- **Creating the worktree and branch at devise.** It would make the old `where:` line true, and it would also give every planned arc a branch before its plan exists, change what `paperwork` means on the list, and put an arc that may never be implemented into `git branch`. The wording is wrong, not the lifecycle.
- **Excluding `arc-document-missing` in the runner.** Rejected in [B01].
- **Changing when the plan path is recorded.** Recording it at the devise dispatch is deliberate ("where the plan's path is *chosen*", `arc_runner.rs:3016`). The record is right; the doctor's reading of it was wrong.
- **A repair verb or migration for stuck arcs.** [B03] makes one unnecessary.
- **What happens when devise ends its turn without writing a plan.** That is the runner's existing lint and document stops, and nothing here changes it.

---

## Exit {#exit}

**An arc.** The work is three small changes that share one cause and can land in any order, though the resume fix is the one that matters and goes first:

- `check_arc` in `tugrust/crates/tugarc-core/src/doctor.rs`: the stage-aware document check of [B01] and [B02], with its unit tests.
- A runner test in `tugrust/crates/tugcast/src/feeds/arc_runner.rs` for the stop, answer, resume path of [B08].
- `status_in` in `tugrust/crates/tugarc-core/src/ops/show.rs`: the paperwork answer of [B05], and its CLI rendering in `tugrust/crates/tugtool/src/arc.rs`.
- `seat_for` and `where_clause` (`arc_runner.rs`, `tugrust/crates/tugcast/src/wheel/prompt.rs`): the checkout wording of [B06], after the open question's two call sites are read.
- The two skill files of [B07], then `just tugplug-lint`.
