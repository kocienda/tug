<!-- tug-brief: 18651534 -->
# A brief read from inside an arc's worktree is the same brief

**Purpose:** An arc opened on a brief from a card whose shell stood in another arc's worktree. The brief was recorded a second time under a new id, and the arc landed on a cycle of its own instead of the cycle its brief was on.

---

## Purpose {#purpose}

In liven, `looks-check` was one of the arcs of the cycle *Instant frames*. It is not on that cycle. It is entry 1 of a second cycle, *Check of looks*, whose brief is a path under another arc's worktree.

---

## Evidence {#evidence}

**[F01] The brief was recorded twice.** Liven's work log, 2026-12-05T03:04:55Z, session `2568e760-51ce-4b57-9d0e-a26216264409`: `brief.recorded` for brief `f976d6b6` at `.tug/worktrees/liven-rig-engine-tools/briefs/instant-frames-brief.md`, with the same title as brief `55fa2e8b` at `briefs/instant-frames-brief.md`. **(verified)**

**[F02] The copy carried the original's id line.** The file in the base checkout opens `<!-- tug-brief: 55fa2e8b -->`, and a worktree's copy of a committed file has the same bytes. The worktree itself is gone, so its file was not read. **(the base file verified; the copy inferred)**

**[F03] The arc landed on a cycle of its own.** `tugtool cycle show ae6514a1`: *Check of looks*, 1 of 1 landed, entry 1 holding the worktree path, arc `looks-check`. `tugtool cycle show cfa55083` has no entry for `looks-check`. **(verified)**

**[F04] The resolver reads a worktree's copy as a copy, by design.** `resolve_moving` in `tugrust/crates/tugarc-core/src/brief.rs` finds the record the id line names, then keeps it only if `record.path == rel || !still_holds(&root, &record.path, id)`. Its comment: "The original still in its place makes this file a copy, with a record of its own." A file under `.tug/worktrees/<arc>/` has a different relative path from the main repository's root, and the original still holds its id line, so the worktree's file gets a new record. **(verified)**

**[F05] The rule it trips is right for a real copy.** A brief duplicated to a new name in the same tree, to be rewritten as a different brief, should have a record of its own, and the tests in `brief.rs` hold that. The case missed is a second checkout of the same commit.

---

## Decisions {#decisions}

**[B01] A brief's path is read relative to the tree it is in.** A path inside an arc's worktree resolves to the path it has in that tree, so `.tug/worktrees/<arc>/briefs/x-brief.md` is `briefs/x-brief.md`. It then matches the record by path, or by its id line with no original elsewhere, and no second record is made.

**[B02] A copy inside one tree keeps a record of its own.** [F05]'s rule stands. Only the worktree prefix stops making a file a copy.

**[B03] The case is held by a test.** A brief recorded in the base and then resolved from inside an arc worktree of the same repository answers with the one record, and an arc placed from there joins the cycle its brief is on.

---

## Open Questions {#open-questions}

- **How the path arrived with the worktree prefix. (settled)** The path was handed in that way. The transcript of `2568e760-51ce-4b57-9d0e-a26216264409` opens with `/tugplug:arc looks-check` citing `@.tug/worktrees/liven-rig-engine-tools/briefs/instant-frames-brief.md`, every command in it ran from the liven base checkout, and the door passed the same prefixed path to `tugtool cycle place --brief`. No shell stood in a worktree. Nothing resolves a cited brief against the shell's cwd either: `brief_path` in `tugrust/crates/tugtool/src/cycle.rs` makes an absolute path relative to the repository root, `find_repo_root_from` answers a linked worktree with the main checkout, and `relative_path` in `brief.rs` reads what is left against that root. So [B01] covers the arrival whole, and the door needed no change.

---

## Non-goals {#non-goals}

- **Merging liven's two records or moving `looks-check` onto its cycle.** The user set the repair aside; `tugtool cycle keep` is the door for it if wanted later.
- **Finding a brief by id across projects.** The resolver answers an id line only from this checkout's store, on purpose: an id line copied from another project names a record that is not this brief's.

---

## Exit {#exit}

**An arc.** The test of [B03] first, then the path's reading in `brief.rs`, and a look at the open question to see whether the door also wants to resolve a cited brief against the base.
