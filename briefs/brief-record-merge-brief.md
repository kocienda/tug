<!-- tug-brief: d2f4f459 -->
# One record for a brief recorded twice

**Purpose:** A brief can hold two records, one under a path inside a worktree that no longer exists, held by two different cycles; nothing reports the pair and nothing can fold it into one.

---

## Purpose {#purpose}

In the Liven project `briefs/instant-frames-brief.md` has two records: 55fa2e8b under its own path, on cycle cfa55083, and f976d6b6 under `.tug/worktrees/liven-rig-engine-tools/briefs/instant-frames-brief.md`, on cycle ae6514a1. The second cycle ("Check of looks") holds the arc `looks-check`, which is one of the pieces the brief promises, so the brief's work reads as split across two unrelated cycles and neither shows the whole.

---

## Evidence {#evidence}

**[F01] The two records exist and are held by two cycles.** `tugtool brief show 55fa2e8b` lists three entries on cfa55083; `tugtool brief show f976d6b6` lists entry 1 of ae6514a1, with the same title and no sketches or versions. **(verified)**

**[F02] The cause is already fixed.** `967dc8f40` (2026-12-05 16:59Z) made `relative_path` in `tugrust/crates/tugarc-core/src/brief.rs` read a path under `.tug/worktrees/<arc>/` or `.tugtree/<dir>/` as the path it has in its own tree. The arc `looks-check` started at 2026-12-05T03:04Z, before it. No new record of this kind can be made. **(verified)**

**[F03] Nothing repairs a record made before the fix.** The fix's commit touches the resolver and its tests; it carries no pass over existing records. `check_cycles` in `tugrust/crates/tugarc-core/src/cycle.rs` reports broken chains and an arc carried twice, and does not look at a brief record's path. **(verified)**

**[F04] The stray record's path is recognisable without guessing.** `in_its_tree` in `brief.rs` already strips the worktree prefix, so a record whose stored path changes under it is a stray, and the record at the stripped path in the same checkout is the one it duplicates. **(verified, by reading the code)**

---

## Decisions {#decisions}

**[B01] `tugtool cycle check` reports a brief recorded under a worktree path.** Each is one line naming the stray id, the path it should have, and the record that already holds that path, when one does. The check stays read-only, as it is today.

**[B02] `tugtool brief merge <stray> <keep>` folds one record into another.** Every cycle entry that links the stray is relinked to the kept record; the stray's sketches, paths and versions that the kept record lacks are added to it; the stray is then retired, never silently deleted, so the id still resolves to the kept record. It is refused unless the two records are in one checkout and are the same brief by [F04] or by the user's explicit `--force`.

**[B03] A stray with no twin is renamed, not merged.** When no record holds the stripped path, the stray's path is rewritten to it and its id kept. `brief merge` is for two records; this case is the check's own repair, offered in its line as the command to run.

**[B04] Entries are relinked and never moved between cycles.** After the merge, `looks-check` is still entry 1 of ae6514a1, now linking the real brief. Whether that entry belongs on cfa55083 instead is the keeper's question and the user's, and a merge that also moved it would be making that call.

**[B05] The repair is a verb the user or a session runs, never a pass at startup.** Install base is one, the count of strays is small, and a silent rewrite of records at launch is how a wrong guess goes unseen.

---

## Open Questions {#open-questions}

- Whether a retired record id is kept as an alias file or as a field on the kept record. The record store's existing rename handling decides it; either satisfies [B02]. **Settled while building it: an alias file.** The record store had no rename or alias handling to decide it. The stray's directory keeps a `merged.json` that names the kept id and holds the stray's record as it was, in place of its `brief.json`; `find_brief` follows it, so the id answers with the kept record and the stray leaves every list. The merge is logged as a `brief.recorded` line on the kept record with `merged_from` in its detail, the way a move carries `moved_from`, rather than as a work kind of its own.

---

## Non-goals {#non-goals}

- **Merging two different briefs.** This folds two records of one file. Two briefs that cover the same work are the user's to reconcile.
- **Deciding which cycle the brief's pieces belong on.** See [B04].

---

## Exit {#exit}

**An arc.** The check's new line first, with a test that builds a record under each worktree spelling; then `brief merge` in `tugarc-core` and its `tugtool` verb, with tests that an entry on another cycle is relinked and that the stray id still resolves; then the rename of [B03]. Run against Liven's pair as the last act, by the user's hand.
