<!-- tug-brief: a812e34c -->
# After an audit fix, verify runs only the checks the fix could have reached

**Purpose:** When the audit stage fixes something, the follow-up `tugtool arc verify` reruns every check of every surface the arc touches, whatever the fix was. The verify must still verify, so the narrowing has to be one whose every skipped check has a stated reason.

---

## Purpose {#purpose}

The user's report: "During the audit operation, if a problem is found, and we need to reverify the arc, the code loses its mind, and pays no attention to whatever fix up change was made and rebuilds the entire world every time." The ask: "the follow-up checks to confirm that those changes are fine only test code that could possibly have changed as a result of the fix up."

And the constraint that bounds it: "the whole idea of verifying is that it actually verifies. So we need to take some care to make sure that we are allowing only properly written code that passes the relevant tests and checks get through the audit phase. We just have to make sure that the scope of the checks, in the case that an audit actually performs a change, are only done if there's some justification."

---

## Evidence {#evidence}

**[F01] Three small audit fixes each drew the whole fit.** In the arc `session-time-list-layout-and-paging` (audit session `cf822d9a-753f-47f9-9437-14c724b4c1f0`), the audit committed three fix rounds: a copy label, a scroller hold in two `.tsx` files, and one colon inside a CSS comment. It ran `tugtool arc verify` after the second and third, and was about to a third time when the user stopped it; it also ran the eight-file app-test batch three times by hand. Read from the session transcript. **(verified)**

**[F02] Reuse is all-or-nothing per surface.** `run_plans` in `tugrust/crates/tugarc-core/src/surfaces.rs` relies on the record only when every check of a surface, own and borrowed, has a green row over the same command and input key; otherwise the surface "runs whole". The record itself (`checks` in `tugrust/crates/tugtool-core/src/test_ledger.rs`) is already one row per check, with the head it ran at. **(verified)**

**[F03] The `deck` surface is keyed on the whole tree.** It declares no `inputs` in `.tugtool/config.toml`, and `input_key` treats an empty list as every tracked file. Any changed byte anywhere reruns `tsc`, `vite build`, `just test-ts`, `just app-test-changed` and `just lint-audit`. **(verified)**

**[F04] The `rust` surface's inputs name whole directories it reads a few files of.** Its `inputs` list all of `tugdeck/` and `tugplug/`, so a CSS comment under `tugdeck/` changes its key and reruns clippy and `cargo nextest run`. A grep of the Rust sources for deck paths finds about a dozen distinct locations (`tugdeck/src/lib`, `tugdeck/src/main`, `tugdeck/styles/themes`, `tugdeck/src/deck-manager`, `tugdeck/public/fonts`, `tugdeck/crates/tugmark`, and a few under `src/components` and `src/protocol`). The grep counts string literals, so the exact list is not established. **(verified for the config; the path list is an estimate)**

**[F05] `{paths}` is the arc's whole touched-path list.** `plan_verification` expands it from the range `merge-base..head`, so `just app-test-changed {paths}` selects every app-test covering anything the arc ever touched, on every verify. **(verified)**

**[F06] The mark is refused without a verify recorded at the exact head.** So the audit cannot skip the verify after a fix, and `tugplug/skills/arc-audit/SKILL.md` §5 names plain `tugtool arc verify <name>` as the one tool for a fix round. **(verified)**

**[F07] The cheapest check runs last.** `just lint-audit` (about 7 s) is the fifth of `deck`'s five checks, behind the unit suite (about 100 s recorded mean) and the app-tests. In the session its red arrived only after a full app-test batch. **(verified)**

**[F08] A red app-test inside a verify left no failure text to read.** The audit found `tugtool test last --failures` empty for the app-test check and re-ran the batch with `TUG_APPTEST_JSON` set, only to read why it failed. **(verified from the transcript; the cause in the recording path was not read)**

**[F09] The app bundle is not rebuilt by an app-test run.** `tests/app-test/scripts/app-test.sh` runs `just build-app` only when the bundle is absent. The Rust work the user saw was the `rust` surface (F04) and that script's `cargo build -p tugtool`. **(verified in the script; which of the two the user was watching is inference)**

---

## Decisions {#decisions}

**[B01] A check is skipped only on a stated justification, and everything else runs.** The justification is exactly one: this check was green at a recorded head, and no path it declares it reads has different bytes now. A check with no declaration, no green row, a red row, a row older than the reuse limit, a changed command, or a recorded head git cannot diff against runs in full. Doubt always resolves to running. This is the user's constraint, and every later decision is read under it.

**[B02] Verify decides per check, not per surface.** Each check is carried or run on its own. Nothing is lost: the one-process leak check lives inside `just test-ts`, a single command, and no check of a surface depends on a sibling having run in the same verify (the app-test script builds its own deck dist). Rules out the whole-surface rule of F02.

**[B03] A check may declare what it reads.** A check gains its own `reads` (path prefixes, the rule `inputs` already uses) and `only` (file-name patterns, the idiom `commit_check_only` already uses). A check that declares neither falls back to its surface's `inputs`, and a surface with none is the whole tree, which is today's behaviour and the safe default under B01.

**[B04] What moved is the tree diff from the check's last green head to the head being verified.** Not the fix round's own diff: the diff between two trees holds through a replay and includes whatever the base brought in, so base motion reaches checks the same way a fix does. Added, deleted and renamed paths all count as moved. The moved paths that fall under the check's reads are the ones that reach it; none reaching is the justification of B01.

**[B05] A new placeholder `{moved}` scopes a check that selects its own work.** It expands to the reaching paths of B04. `{paths}` keeps its meaning. `deck`'s and `app`'s and `app-tests`' app-test lines become `just app-test-changed {moved}`, so a fix runs the app-tests whose `@covers` match what moved. The argument is induction over the project's own reach model: the full selection was green at the recorded head, the tests covering what moved are green now, and a test covering nothing that moved read the same bytes both times. With no green row `{moved}` is the arc's whole path list, so a batch that has never been green is run whole until it is.

**[B06] `just test-ts` stays whole whenever a path it reads moved.** A process-wide leak check has no smaller honest form, and about 100 s on a TypeScript fix is a justified cost. A fix that moves nothing it reads (a CSS comment) does not run it.

*Revised when the reads were declared.* The CSS example does not hold: `just test-ts` runs the tugcode, tugproto, tugembed and app-test-logic suites beside the deck's, builds tugtool, and its tests read CSS, `tuglaws/`, `capabilities/`, `tugapp/` and `docs/`. So it declares no reads and keys the whole tree, and under [B01] a CSS fix runs it. What carries on a CSS-only fix is `tsc`, whose reads end at TypeScript, JSON and the lockfile. `just lint-audit` reads the plugin, the scripts and every shell file, and also keys the whole tree.

**[B07] Every verify records the head, carried or run, and the report shows its reasoning.** The mark still requires a verify at the exact head (F06), and now gets one cheaply. For each carried check the report names the row it rests on, the head that row ran at, and that none of the N moved paths reach it; for each run check, the paths that did. A carried row is itself recorded as carried, pointing at the green run it rests on, so a chain of carries always ends at a real run inside the reuse limit. `--fresh` runs everything.

**[B08] The `reads` lists are guarded, not trusted.** `rust`'s deck and plugin inputs are narrowed to the files the Rust sources actually read, and a Rust test fails when a source reads a path outside the declared list. `deck`'s checks each declare their reads. The standing bounds stay: the 24-hour reuse limit, `--fresh`, and `just ci` at the push. A change to `.tugtool/config.toml` reaches every check.

**[B09] Cheap checks run first.** `deck`'s order becomes `tsc`, `lint-audit`, `vite build`, `just test-ts`, app-tests. A red command already ends its own surface, so a 7-second red no longer waits behind minutes.

**[B12] This checkout's config adopts the per-check tables and `{moved}` only once the installed engine reads them.** *Added when the config was edited.* `tugtool arc verify` loads the surface table from the arc's worktree, and an engine that predates [B03] refuses the whole file on the first per-check table ("invalid type: map, expected a string"). An engine that predates [B05] passes `{moved}` through as literal text, so the app-test selector selects nothing and the check passes. Either would leave this arc's own audit, and every `tugtool arc` verb on `main` after the join, running an engine that cannot read the file. The house precedent is the `[tugtool.dash]` rename, which kept the old spelling in this checkout for the length of its arc. So this arc lands what the installed engine reads correctly: the reorder of [B09], `rust`'s narrowed inputs, and the guard of [B08]. The `deck` checks keep plain strings, and the app-test lines keep `{paths}`. Once a Tug.app built with this engine is installed, a follow-up replaces the first and third `deck` checks with these tables, which `tsc --noEmit --listFilesOnly` and the build's `@tugproto` alias establish:

```toml
{ run = "cd tugdeck && bunx tsc --noEmit", reads = ["tugdeck/", "tugproto/", "tests/app-test/_harness/matchers.ts"], only = ["*.ts", "*.tsx", "*.json", "bun.lock"] },
{ run = "cd tugdeck && bunx vite build", reads = ["tugdeck/", "tugproto/"] },
```

The same follow-up changes `just app-test-changed {paths}` to `just app-test-changed {moved}` on `deck`, `app` and `app-tests`. `just lint-audit`, `just test-ts` and the app-tests keep no `reads`, because each reads the whole tree.

The test results ledger is the other half of the same seam. It is machine-global, and the first run of this engine migrates it to schema v4. An engine that predates the migration then refuses the file as newer than it knows. It loses no correctness: its verify runs every check instead of relying on the record, and the mark reads the arc log, not the ledger. Until a Tug.app built with this engine is installed, though, the installed `tugtool test last` cannot read the record and the installed recorder writes nothing to it.

**[B10] A red check's failure is readable from the record.** Verify keeps the app-test report of a red app-test check where `tugtool test last --call <id> --failures` names it, so a batch is never re-run to be read (F08).

**[B11] The audit skill and the doctrine say how a fix is checked.** Reproduce a red with the narrowest command that shows it, fix, run that command, commit, and then run one `tugtool arc verify`. Verify is the verdict and never the loop. `tugplug/skills/arc-audit/SKILL.md` §4–§5 and `tugplug/doctrine/arc-work-doctrine.md` carry the general rule; `tuglaws/arc-supplement.md` carries what is true of this checkout's surfaces.

---

## Non-goals {#non-goals}

- **Narrowing `just test-ts` to changed files and their dependents.** It would give up the leak check on exactly the rounds nobody else reads (B06).
- **Letting the mark through without a verify at the head.** The record at the exact head is what makes the join safe; this work makes that verify cheap rather than optional.
- **Inferring what a check reads.** Tracing file access or guessing from a command's name is uncertainty, and B01 resolves uncertainty to running. Reads are declared.
- **Changing the first verify of an arc.** With no green row everything runs, as today.
- **Changing how app-tests are selected.** `@covers` and `select-tests.ts` are used as they are.

---

## Exit {#exit}

**An arc.** Its work, in the order it wants to land:

1. Per-check carry in `run_plans`, with `reads`/`only` on a check in the config schema and the fallback of B03.
2. The last-green lookup and tree diff of B04, the `{moved}` placeholder, the carried row and the report lines of B07.
3. The config: each `deck` check's reads, the reorder of B09, `{moved}` on the app-test lines, and `rust`'s narrowed inputs with the guard test of B08.
4. The red app-test report kept in the record (B10).
5. The skill, the doctrine and the supplement (B11).

Its tests replay the session's two rounds against a fixture table: a two-file source fix runs the checks that read those files and carries the rest; a comment-only style fix runs the lint and the build and carries the type check, the unit suite and the other surface; a check with no declaration, a red row or a changed command always runs.
