<!-- tug-brief: 20a23d12 -->
# Arcs that join one after another

**Purpose:** When several arcs finish together and are joined one at a time, each join after the first has a harder time reconciling with the new `main`, explains less clearly what it did, and the last one can be offered as ready when it cannot land.

---

## Purpose {#purpose}

In the user's words: "I had four arcs running simultaneously. They all finished. When it came time to join them, the first went well (since main was unchanged underneath), but then each successive arc had more and more trouble doing the arc replay and giving me good feedback and guidance about its efforts to reconcile the arc branch against main. The fourth one basically failed altogether."

The case is buckaroo's four joins on 2026-12-15: `measure-history`, `forecast-calibration`, `neglect-measures` and `series-measures`, joined between 14:05 and 14:27 UTC. All four landed in the end, and `main` is tested. They landed because the sessions worked around Tug's faults, not because the process held. buckaroo stays as it is, as the test bed for this work.

---

## Evidence {#evidence}

Sources: buckaroo's `arc-log.md` and `work-log.jsonl` in the app's project store, the release instance's `tugcast.log.2026-12-15`, and the audit sessions `121674f1-5dca-4cf8-a335-01e772e391d7` (`series-measures`) and `67bc926c-a575-475f-b60e-6d77a64f09c9` (`neglect-measures`), with their tool-call timestamps.

**[F01] Base-motion rewrote two worktrees while their audit turns were running.** `series-measures`' session started `cargo test` at 14:07:08 and read its result at about 14:09:24. At 14:08:38 tugcast logged `base-motion: replayed arc=series-measures base=0e7b7669e`, which moved the worktree onto `forecast-calibration` in the middle of that test run. `neglect-measures`' session committed a fix at 14:09:04 and ran `tugtool arc replay` at 14:09:07. Between those two calls base-motion replayed it onto `0e7b766` at 14:09:06.9. The session then marked the arc audited "onto `0e7b766`", but its tests had run on the `dfe0022` tree, and its report mentions only `measure-history`. **(verified, from the log and transcript timestamps)**

**[F02] The base-motion gate meant to prevent this treats a session it cannot find as idle.** `decide_for_arc` in `tugrust/crates/tugcast/src/feeds/base_motion.rs` skips a replay with `session-busy`. `bound_session` reads busyness from the supervisor's ledger and returns `busy: false` when the bound id has no entry: "a session the supervisor is not running simply has no entry and reads as idle". Both sessions were mid-turn (`arc.tick … turn_active=true`), so the gate must have read them idle. The likeliest cause is the missing entry, since the audits had been resumed and continued (`arc.picked_back_up`, `arc.continued`) on the bound session. That is **inference**: the arc confirms it by reproducing a resumed audit and reading what `bound_session` finds.

**[F03] `arc mark audited` stamps the live base tip, not the base the head sits on.** `mark_in` in `tugrust/crates/tugarc-core/src/ops/commit.rs` records `base = rev-parse <base branch>`. Its only guard, `verified_elsewhere`, compares against the last `verified` line and does nothing when there is none. At 14:15:24 `series-measures` was stamped `audited e3e9d95… onto e5fe4aa…`. But `e3e9d95` was the head of the 14:08:38 replay onto `0e7b766`, and `e5fe4aa` (`neglect-measures`' join) is not its ancestor. Readiness is derived from that pair, so the arc read "audited, not stale" and was offered for joining. **(verified, from code and log)**

**[F04] A project with no declared surfaces never writes a `verified` line, so [F03]'s guard never fires there.** buckaroo has no `.tugtool/config.toml`. `arc verify` resolves to `Resolution::DeclaresNone`, whose receipt is "this project declares no surfaces", and buckaroo's arc log holds no `verified` line at all. Base-motion's own restamp logs `verdict="declares-none"` for the same reason. **(verified)**

**[F05] Tug knew `series-measures` could not land, offered its join anyway, and then logged the failed join as "completed".** At 14:09:49, `base-motion: replay conflicts arc=series-measures round=27d863228 paths=1`. At 14:11:05 the crossing resolver gave up on `src/panel/measures.rs` ("the resolver rewrote lines outside the conflicts"). At 14:15:38 the join board logged `offer-receipt arc=series-measures verdict="offered"`. The user's two presses at 14:15:42 and 14:16:21 passed the gate with `auditStale:false … outcome:"clean"`, and each was logged `arc-join: completed … commit="-" conflicts=2`. The only landing line in the transcript was "arc complete · series-measures", the `/arc-run` landing for a finished run, not for a join. The session's model had to tell the user the arc was not joined. **(verified, from the log. What the Changes shade drew for `joinPhase: conflict` was not checked.)**

**[F06] Every join re-audits every sibling at once.** At 14:05:30–34, right after `measure-history` joined, base-motion replayed all three siblings and resumed three audits in parallel. Each audit then reconciled against a base that moved again minutes later, once when `forecast-calibration` joined and again when `neglect-measures` did. In a batch of N arcs the replays and re-audits grow roughly as N². In buckaroo each re-audit also carried a 5–7 minute panel rebuild, which widened the window for the next base move. **(verified, from the log)**

**[F07] Conflict resolution happened outside the tool.** `tugtool arc replay` stopped at a conflict. Both times, the `series-measures` session fell back to a raw `git rebase main` and resolved by hand. The shared rerere cache, which crossing-settle writes on purpose (`tugarc-core/src/crossing.rs`, `resolve.rs`), silently replayed resolutions recorded in another arc's context. The arc log recorded these as `replayed … by rebase`. The model checked each recalled file because it chose to, not because the tool asked it to. **(verified, from the transcript and log)**

**[F08] `main` is sound.** `series-measures`' last turn rebased onto `e5fe4aa`, ran `cargo test` (1,079 tests, none failed), and joined as `86afc65`. No join commit needs repair. **(verified)**

---

## Decisions {#decisions}

**[B01] An audit mark vouches only for the tree it was checked on.** `arc mark audited` refuses unless the live base tip is an ancestor of the arc's head. The refusal says to replay and check again. The pair it records is the head and the fork the head sits on. This holds whether or not the project declares surfaces: with surfaces, the last `verified` line must also match the pair, as it does today. This closes [F03] and [F04] directly. Without this rule, readiness can be stamped onto a base nobody tested, and every other fix below is undermined.

**[B02] Joinability is read live, at offer and at press.** The join board offers a join only when a `git merge-tree` of the arc's head against the live base tip is clean. The press checks again before it writes anything. A recorded base-motion conflict withdraws the offer and puts the arc back into re-audit. A join that makes no commit is a **refusal**: the user sees, in the shade and as a landing line, that the join did not happen and which paths conflict. tugcast never logs it as `completed`, and no "arc complete" line may be the only thing the transcript says. This closes [F05]: the gate's cached `outcome:"clean"` is no longer trusted.

**[B03] A worktree under a live turn is never moved by anything but that turn.** An audit, implement or resume turn holds a lease on its arc's worktree. Base-motion's replay and restamp skip a leased worktree and wait for the lease to end, which is the turn-end wake the engine already has. When base-motion cannot read a bound session's state, it treats the session as **busy**. The arc pins [F02]'s actual cause with a reproduction before writing the fix, so the lease closes the hole rather than covering it. This closes [F01].

*Resolved in the arc, from the reproduction:* [F02]'s cause is the binding's id. A rotation or a resume mints a segment under claude's own id and moves the arc binding onto it, while the supervisor keeps the card's entry under the card's address, which never moves. `bound_session` looked the binding up by its own id, found no entry, and read the working audit as idle. It now finds the entry the way the arc runner does, by the segment the entry is running, and a binding no entry answers for reads as busy. The lease lives **in memory**, beside the replay's `in_flight`, keyed by the arc: the runner takes it before it sends a stage a turn (an opening, a step's ask, a continue or a resume), and it ends when that turn has opened and ended, when the card is gone, or when the arc stops. A lock file would survive a restart, but the turn would not: the bridge that carries it is tugcast's child, so a turn ends with the tugcast that sent it, and a file left behind by a crash would hold the worktree for a turn nobody is taking. The window a restart opens, a bound card whose session no entry runs yet, is closed by the unknown-is-busy rule. The join journal is on disk for the opposite reason: a join must be finished by the next process.

*Resolved in the arc, from the lab:* the buckaroo-shaped lab scenario found a second way a session reads idle while it works. A prompt sent into a running turn is held in claude's input queue and, unless claude steers it into that turn, run as a turn of its own after the running one ends. The supervisor took every such prompt for steering, so the running turn's end closed the latch and the queued turn ran with the session reading quiet, and base-motion replayed its worktree 0.3 s into it. The supervisor now reads the `command_lifecycle` frames tugcode already forwarded: a submission claude reports `queued` keeps the session from reading quiet until it starts or is dropped, and its `started` opens the latch when it arrives at a closed one. A steered prompt starts inside the open turn and opens nothing.

**[B04] A replay says what it brought in.** When `tugtool arc replay`, run by a session, moves the arc onto a base the session has not seen, its output names the commits that came in (the sha and subject of each join) and says that checks run before the replay no longer count. A model that does not know `forecast-calibration` arrived cannot tell the user about it. This is what [F01]'s `neglect-measures` report lacked.

**[B05] When several arcs are behind, only the head of the line re-audits.** After a join, the siblings left behind form a line in their cycle's order. Arcs outside any shared cycle go in the order they finished. Only the first arc in the line is replayed and re-audited. The others show as "behind <arc>" and wait, at no cost, until the arc ahead joins or leaves the line. The user can still press Join on any arc whose live check ([B02]) is clean. The line orders re-audit work, not the user's choice of what to land. This turns [F06]'s N² into N.

*Resolved in the arc, the order:* a line is per base branch, and its members are the finished arcs on that base: every arc whose current generation has been audited at least once, and which base-motion is allowed to move. Members are first laid out by when they were **first audited**, the generation's first `audited` line, which a re-stamp never moves, so an arc's place does not change because it was re-audited. Then the slots a cycle's members hold are refilled in that cycle's entry order, so arcs of one cycle keep the cycle's order between them, and an arc of no cycle keeps its place by its finish. A tie falls to the name. An arc that is finished stays in the line until it joins or ends, whether or not its re-audit re-stamped, so the arc behind it waits for its join rather than for its re-audit. An arc ending writes a terminal line in the arc log, and that wakes base-motion, so a discard that moves no base still hands the head to the next arc in line. The queue order a cycle states for arcs not yet opened orders nothing here: the arcs in a line are all open, and the entry order is the order the cycle has for them.

**[B06] A conflicted replay is resolved through the tool, and every recalled resolution is named.** When `tugtool arc replay` meets a conflict, it leaves the worktree in a resumable state and lists the conflicting paths. The session resolves those files and continues with the same verb, so no session needs raw `git rebase`. The shared rerere cache stays, because crossing-settle depends on it. But every file a rerere resolution was recalled for is listed in the replay's output as recalled, so it reads as something to check rather than something already settled. This closes [F07].

**[B07] This is one arc, in Tug, on `main`.** The six decisions share one subject: what Tug believes about an arc relative to a moving base. They touch the same few modules (`ops/commit.rs`, `replay.rs`, `base_motion.rs`, `join_board.rs`, the join path in `control/changeset.rs`), and splitting them would leave the fixes half-landed against each other. buckaroo is not changed by this arc, apart from the user's own change to declare a verify surface. After this arc lands, buckaroo's next batch of joins is the field test.

---

## Open Questions {#open-questions}

- **Where the lease lives.** Settled in the arc: in memory, keyed by the arc, with a restart covered by reading an unreadable bound session as busy. See [B03].
- **Which order the line takes when siblings share no cycle.** Settled in the arc: the order they were first audited, with arcs that share a cycle taking the cycle's entry order in the places they hold. See [B05].

---

## Non-goals {#non-goals}

- **Fixing anything in buckaroo.** It stays as it is. Its four joins are the evidence, and its next batch is the test.
- **Dropping the shared rerere cache.** Crossing-settle exists to pre-resolve crossings, and the problem in [F07] is the silence around recalled resolutions, not the cache. [B06] keeps the cache and removes the silence.
- **Auto-joining a line of arcs.** A "join all" action that lands arc after arc was considered. Landing stays the user's act, one press per arc. The line orders re-audits only.
- **Serializing implement work.** Running arcs side by side is fine. Only reconciliation with a moving base is put in order.
- **Making `arc verify` run something in a project that declares no surfaces.** [B01] makes the mark safe without evidence from verify, and declaring surfaces is the project's job.

---

## Exit {#exit}

**One arc:** `arc-join-line`, on Tug's `main`.

The first steps, in the order they need to land:

1. Pin the audit mark to the fork ([B01]). This is small and self-contained, and it alone stops a false "ready to join".
2. Read joinability live and make a no-commit join a named refusal ([B02]).
3. Reproduce the busy-gate miss, then add the worktree lease and treat an unknown session as busy ([B03]). Add the replay's "brought in" report ([B04]).
4. Make the replay resumable through the tool and name recalled resolutions ([B06]).
5. Re-audit only the head of the line ([B05]). This comes last because it changes base-motion's fan-out, and it is safest once the gates under it are sound.

Each step gets a scenario in `tugarclab` built on buckaroo's shape: three or four sibling arcs editing the same table, joined in turn.
