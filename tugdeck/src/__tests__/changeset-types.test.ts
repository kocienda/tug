/**
 * Wire-contract test for the CHANGESET feed types.
 *
 * Validates the shared golden fixture (also deserialized by the Rust side
 * in tugcast-core) against the TS type guards, so a drifted mirror fails
 * here even when tsc is happy.
 */

import { describe, expect, test } from "bun:test";
import golden from "./fixtures/changeset-snapshot.golden.json";
import aggregateGolden from "./fixtures/workspaces-changeset-snapshot.golden.json";
import {
  isChangesetEntry,
  isChangesetFile,
  isChangesetSnapshot,
  isChecklistWire,
  isCycleEntryWire,
  isOptionalChangesetDraft,
  isDocumentArcEntry,
  isProjectChangeset,
  isSpikeWire,
  isWorkspacesChangesetSnapshot,
  type ChangesetSnapshot,
  type WorkspacesChangesetSnapshot,
} from "@/lib/changeset-types";
import { FeedId } from "@/protocol";

describe("changeset wire contract", () => {
  test("golden fixture satisfies the snapshot guard", () => {
    expect(isChangesetSnapshot(golden)).toBe(true);
    const snapshot = golden as ChangesetSnapshot;
    expect(snapshot.branch).toBe("main");
    expect(snapshot.changesets).toHaveLength(2);
    expect(snapshot.unattributed).toHaveLength(1);
    // An older sender's orphan carries no reason; an elsewhere orphan names
    // the repo its owner is rooted on.
    const [closed, elsewhere] = snapshot.orphaned ?? [];
    expect(closed.reason).toBeUndefined();
    expect(elsewhere.reason).toBe("elsewhere");
    expect(elsewhere.prior_owner_project).toBe("/Users/dev/src/vids");

    const [session, arc] = snapshot.changesets;
    expect(session.kind).toBe("session");
    if (session.kind === "session") {
      expect(session.live).toBe(true);
      expect(session.files[1].shared).toBe(true);
    }
    expect(arc.kind).toBe("arc");
    if (arc.kind === "arc") {
      expect(arc.base).toBe("main");
      expect(arc.rounds).toBe(3);
      expect(arc.worktree_dirty).toBe(false);
      // This fixture is deliberately an *older* sender's shape — no id in the
      // key, none of the added fields — so the guard's tolerance for both is
      // covered by a real payload rather than a hand-built one.
      expect(arc.owner_id).toBe("tugarc/fix-join");
      expect(arc.branch).toBeUndefined();
      expect(arc.stage).toBeUndefined();
      expect(arc.bound_session).toBeUndefined();
    }
  });

  test("the aggregate fixture carries the extended arc shape", () => {
    const aggregate = aggregateGolden as WorkspacesChangesetSnapshot;
    const arc = aggregate.projects[0].changesets.find((e) => e.kind === "arc");
    expect(arc).toBeDefined();
    if (arc?.kind !== "arc") throw new Error("expected an arc entry");
    // `owner_id` is the opaque owner key; the git ref is its own field.
    expect(arc.owner_id).toBe("tugarc/fix-join#1723500000000-a1b2c3");
    expect(arc.branch).toBe("tugarc/fix-join");
    expect(arc.stage).toBe("draft-ready");
    expect(arc.bound_session).toBe("sess-0197a2b4-c8d1-7e02-9f3a-b5c6d7e8f901");
    // Phase 3's slots are declared but not yet sent.
    expect(arc.step_current).toBeUndefined();
    expect(arc.step_total).toBeUndefined();
  });

  test("the arc guard rejects wrong types on the added fields", () => {
    const base = {
      kind: "arc",
      owner_id: "tugarc/x",
      display_name: "x",
      base: "main",
      rounds: 0,
      worktree: ".tug/worktrees/x",
      worktree_dirty: false,
      files: [],
    };
    expect(isChangesetEntry(base)).toBe(true);
    // An arc's timeline may carry the project's learned history; a part of
    // the wrong shape rejects the fact.
    const history = {
      mean_step_ms: 420_000,
      left_curve: [{ at: 0, left: 1 }],
      spread: [{ done: 2, lo: 0.8, hi: 1.4 }],
      audit_fit: { a: 2, b: 0.8, n: 12 },
    };
    expect(isChangesetEntry({ ...base, timeline: { typical_audit_ms: 1 } })).toBe(true);
    expect(isChangesetEntry({ ...base, timeline: { history } })).toBe(true);
    expect(isChangesetEntry({ ...base, timeline: { history: {} } })).toBe(true);
    expect(isChangesetEntry({ ...base, timeline: { history: { ...history, left_curve: [{ at: "x" }] } } })).toBe(false);
    expect(isChangesetEntry({ ...base, timeline: { history: { ...history, audit_fit: { a: 2 } } } })).toBe(false);
    expect(isChangesetEntry({ ...base, timeline: { history: 7 } })).toBe(false);
    expect(isChangesetEntry({ ...base, branch: 7 })).toBe(false);
    expect(isChangesetEntry({ ...base, stage: {} })).toBe(false);
    expect(isChangesetEntry({ ...base, bound_session: 7 })).toBe(false);
    // An entry still carrying the retired array is rejected outright rather
    // than read as unbound — a silent "nobody holds this arc" is the failure
    // the scalar exists to make impossible.
    expect(isChangesetEntry({ ...base, bound_sessions: ["x"] })).toBe(false);
    expect(isChangesetEntry({ ...base, bound_session: "sess-1" })).toBe(true);
    // Unbound is a legal shape: the field is simply absent.
    expect(isChangesetEntry(base)).toBe(true);
    expect(isChangesetEntry({ ...base, step_total: "3" })).toBe(false);
    // The run's counters are optional both ways: absent from every arc-log
    // written before runs were declared, a number once one is.
    expect(isChangesetEntry({ ...base, run_position: 2, run_length: 3 })).toBe(
      true,
    );
    expect(isChangesetEntry({ ...base, run_position: "2" })).toBe(false);
    expect(isChangesetEntry({ ...base, run_length: null })).toBe(false);
    // The run's completion is the server's fact: absent when false, a
    // boolean once the run has closed, never a number or a string.
    expect(isChangesetEntry({ ...base, run_complete: true })).toBe(true);
    expect(isChangesetEntry({ ...base, run_complete: 1 })).toBe(false);
    // `documents` is optional both ways: absent on an arc with neither
    // document, an object of absolute paths and titles once one exists. Each
    // field inside it is optional and, when present, a string.
    expect(
      isChangesetEntry({
        ...base,
        documents: { plan: "/repo/.tug/arcs/x/plan.md", plan_title: "X" },
      }),
    ).toBe(true);
    expect(isChangesetEntry({ ...base, documents: {} })).toBe(true);
    expect(isChangesetEntry({ ...base, documents: { plan: 7 } })).toBe(false);
    expect(isChangesetEntry({ ...base, documents: { brief: null } })).toBe(
      false,
    );
    expect(isChangesetEntry({ ...base, documents: 7 })).toBe(false);
    expect(isChangesetEntry({ ...base, documents: null })).toBe(false);
    // The ledger is optional both ways: the wire skips it entirely for an arc
    // driving no plan, and a whole array of `{title, status}` arrives once one
    // is. A row missing either half is drift, not a sparse row — a step list
    // that cannot say what a step is or where it stands is not a step list.
    expect(
      isChangesetEntry({
        ...base,
        steps: [{ title: "Do it", status: "in progress" }],
      }),
    ).toBe(true);
    expect(isChangesetEntry({ ...base, steps: [] })).toBe(true);
    expect(isChangesetEntry({ ...base, steps: [{ title: "Do it" }] })).toBe(
      false,
    );
    expect(isChangesetEntry({ ...base, steps: ["Do it"] })).toBe(false);
    expect(isChangesetEntry({ ...base, steps: null })).toBe(false);
    // `last_activity` is an ISO-8601 string or nothing. A number — an epoch
    // millisecond count, the plausible drift — is not a date this side parses.
    expect(isChangesetEntry({ ...base, last_activity: "2026-08-14T12:00:00Z" })).toBe(true);
    expect(isChangesetEntry({ ...base, last_activity: 1_755_000_000_000 })).toBe(false);
    // The quiet re-stamp's fact: a running job's two times, or a seat's
    // reason, each an optional string; a bare number is drift.
    expect(
      isChangesetEntry({
        ...base,
        restamp: {
          running_since: "2026-10-29T12:00:00+00:00",
          deadline: "2026-10-29T12:30:00+00:00",
        },
      }),
    ).toBe(true);
    expect(
      isChangesetEntry({ ...base, restamp: { seated_why: "the fit did not verify" } }),
    ).toBe(true);
    expect(isChangesetEntry({ ...base, restamp: { deadline: 1_755_000_000_000 } })).toBe(false);
    expect(isChangesetEntry({ ...base, restamp: "running" })).toBe(false);
    // The re-audit's run: the golden fixture's whole block passes, and a
    // surface list that is not a list, a surface without a status, or a
    // trigger without a sha is drift.
    const goldenArc = (golden as { changesets: Record<string, unknown>[] }).changesets.find(
      (e) => e.kind === "arc",
    );
    const restamp = goldenArc?.restamp as Record<string, unknown>;
    expect(restamp.run_id).toBe("0f3c1e5a9b7d4e21a8c6f0b2d4e6a8c0");
    expect(isChangesetEntry({ ...base, restamp })).toBe(true);
    expect(isChangesetEntry({ ...base, restamp: { ...restamp, surfaces: "rust" } })).toBe(false);
    expect(
      isChangesetEntry({ ...base, restamp: { ...restamp, surfaces: [{ name: "rust" }] } }),
    ).toBe(false);
    expect(
      isChangesetEntry({ ...base, restamp: { ...restamp, trigger: { subject: "s" } } }),
    ).toBe(false);
    expect(
      isChangesetEntry({
        ...base,
        restamp: { ...restamp, surfaces: [{ name: "rust", status: "pass", ms: "30s" }] },
      }),
    ).toBe(false);
    // The staleness kind: one of three words, or absent.
    for (const kind of ["head", "base", "both"]) {
      expect(isChangesetEntry({ ...base, audit_staleness: kind })).toBe(true);
    }
    expect(isChangesetEntry({ ...base, audit_staleness: "stale" })).toBe(false);
    expect(isChangesetEntry({ ...base, audit_staleness: true })).toBe(false);
  });

  test("guards reject shape drift", () => {
    expect(isChangesetSnapshot({})).toBe(false);
    expect(isChangesetSnapshot(null)).toBe(false);
    expect(isChangesetEntry({ kind: "session", owner_id: "x" })).toBe(false);
    expect(isChangesetEntry({ kind: "branch", owner_id: "x", display_name: "x", files: [] })).toBe(
      false,
    );
    expect(
      isChangesetFile({
        path: "a",
        git_status: ".M",
        op: "edit",
        origin: "exact",
        shared: false,
        last_touched: "not-a-number",
      }),
    ).toBe(false);

    const missingUnattributed = { ...(golden as Record<string, unknown>) };
    delete missingUnattributed.unattributed;
    expect(isChangesetSnapshot(missingUnattributed)).toBe(false);
  });

  test("file guard is tolerant of shared_with's absence and strict about its shape", () => {
    const base = {
      path: "a",
      git_status: ".M",
      op: "edit",
      origin: "exact",
      shared: true,
      last_touched: 1,
    };
    // A pre-plan server sends no `shared_with` at all.
    expect(isChangesetFile(base)).toBe(true);
    expect(
      isChangesetFile({
        ...base,
        shared_with: [{ id: "s1", name: "probe", live: false }],
      }),
    ).toBe(true);
    expect(
      isChangesetFile({ ...base, shared_with: [{ id: "s1", name: "probe" }] }),
    ).toBe(false);
    expect(isChangesetFile({ ...base, shared_with: "probe" })).toBe(false);
  });

  test("draft guard accepts old and new shapes", () => {
    // Pre-edited/selection shape (legacy wire) is still valid.
    expect(
      isOptionalChangesetDraft({ fingerprint: "fp", message: "m", updated_at: 1 }),
    ).toBe(true);
    // The extended shape rides through.
    expect(
      isOptionalChangesetDraft({
        fingerprint: "fp",
        message: "m",
        updated_at: 1,
        edited: true,
        selection: { include: ["a.rs"], exclude: [] },
      }),
    ).toBe(true);
    // Absent draft is valid; malformed extensions are not.
    expect(isOptionalChangesetDraft(undefined)).toBe(true);
    expect(
      isOptionalChangesetDraft({
        fingerprint: "fp",
        message: "m",
        updated_at: 1,
        edited: "yes",
      }),
    ).toBe(false);
    expect(
      isOptionalChangesetDraft({
        fingerprint: "fp",
        message: "m",
        updated_at: 1,
        selection: { include: [42] },
      }),
    ).toBe(false);
  });

  test("CHANGESET feed id is registered at 0x23", () => {
    expect(FeedId.CHANGESET).toBe(0x23);
  });
});

describe("aggregate changeset wire contract", () => {
  test("golden fixture satisfies the aggregate guard", () => {
    expect(isWorkspacesChangesetSnapshot(aggregateGolden)).toBe(true);
    const snapshot = aggregateGolden as WorkspacesChangesetSnapshot;
    expect(snapshot.projects).toHaveLength(2);

    const [repo, nonRepo] = snapshot.projects;
    expect(repo.display_name).toBe("tugtool");
    expect(repo.no_repo).toBe(false);
    // The per-project payload is flattened onto the project (Spec S06).
    expect(repo.branch).toBe("main");
    expect(repo.workspace_key).toBe("a1b2c3d4e5f60718");
    expect(repo.changesets).toHaveLength(2);
    expect(repo.unattributed).toHaveLength(1);

    expect(nonRepo.display_name).toBe("scratchpad");
    expect(nonRepo.no_repo).toBe(true);
    expect(nonRepo.branch).toBe("");
    expect(nonRepo.changesets).toHaveLength(0);
  });

  test("a document-only arc rides the aggregate, guarded field for field", () => {
    const snapshot = aggregateGolden as WorkspacesChangesetSnapshot;
    const planning = snapshot.projects[0]!.document_arcs;
    expect(planning).toHaveLength(2);
    const first = planning![0]!;
    expect(first.display_name).toBe("arc-cockpit");
    // Absolute, because the deck composes nothing: it is handed the path.
    expect(first.documents.plan).toBe("/repo/.tug/arcs/arc-cockpit/plan.md");
    expect(first.documents.brief_title).toBe("The arc cockpit");
    expect(first.review).toBe("reviewed");
    expect([first.steps_done, first.steps_begun]).toEqual([1, 2]);
    // A project with none carries no key at all, so an older sender decodes.
    expect(snapshot.projects[1]!.document_arcs).toBeUndefined();

    expect(isDocumentArcEntry(first)).toBe(true);
    // The documents object is required — a row with no document is not a row.
    const { documents: _dropped, ...documentless } = first;
    expect(isDocumentArcEntry(documentless)).toBe(false);
    expect(isDocumentArcEntry({ ...first, step_total: "3" })).toBe(false);
    expect(isDocumentArcEntry({ ...first, owner_id: 7 })).toBe(false);
    // `review` is optional: an arc with a brief and no plan has none.
    const { review: _review, ...unreviewed } = first;
    expect(isDocumentArcEntry(unreviewed)).toBe(true);
    // The same retired-array refusal, on the document row's guard.
    expect(isDocumentArcEntry({ ...first, bound_sessions: ["x"] })).toBe(false);
    expect(isDocumentArcEntry({ ...first, bound_session: "x" })).toBe(true);
    expect(isDocumentArcEntry({ ...first, bound_session: 7 })).toBe(false);
  });

  test("a project's own spikes and checklists ride the aggregate, guarded field for field", () => {
    const [repo, nonRepo] = (aggregateGolden as WorkspacesChangesetSnapshot).projects;
    const spike = repo!.spikes![0]!;
    expect([spike.effect, spike.answer]).toEqual(["informs", undefined]);
    expect(spike.options[0]!.drops).toEqual([4]);
    const list = repo!.checklists![0]!;
    expect(list.state).toBe("standing");
    expect(list.items.map((i) => i.can_check === true)).toEqual([false, false, true]);
    expect(nonRepo!.spikes).toBeUndefined();
    expect(nonRepo!.checklists).toBeUndefined();

    expect(isSpikeWire(spike)).toBe(true);
    expect(isSpikeWire({ ...spike, effect: "holds" })).toBe(false);
    expect(isSpikeWire({ ...spike, state: "done" })).toBe(false);
    expect(isSpikeWire({ ...spike, tried: { by: "guess", name: "x" } })).toBe(false);
    expect(isSpikeWire({ ...spike, options: [{ n: "1", label: "x" }] })).toBe(false);
    expect(isChecklistWire(list)).toBe(true);
    expect(isChecklistWire({ ...list, ordered: undefined })).toBe(false);
    expect(isChecklistWire({ ...list, items: [{ n: 1, text: "x", state: "checked" }] })).toBe(false);
    expect(isProjectChangeset({ ...repo, checklists: [{ id: "5e6f7081" }] })).toBe(false);
  });

  test("a cycle's entry says its kind, and a spike or a checklist rides on it whole", () => {
    const repo = (aggregateGolden as WorkspacesChangesetSnapshot).projects[0]!;
    const asks = {
      n: 5,
      kind: "spike",
      work_id: "4d5e6f70",
      spike: repo.spikes![0],
      suggested: [4],
      brief: "",
      waits: [1, 2],
      open_waits: [2],
      added: "2026-12-20T10:00:00Z",
      state: "done",
    };
    expect(isCycleEntryWire(asks)).toBe(true);
    // One whose record is gone still names its kind and id.
    const { spike: _spike, ...gone } = asks;
    expect(isCycleEntryWire(gone)).toBe(true);
    expect(isCycleEntryWire({ ...asks, kind: "question" })).toBe(false);
    expect(isCycleEntryWire({ ...asks, spike: { id: "4d5e6f70" } })).toBe(false);
    expect(isCycleEntryWire({ ...asks, open_waits: ["2"] })).toBe(false);
    // An entry with no kind is a brief's, as the first cycle's are.
    expect(repo.cycles![0]!.entries[0]!.kind).toBeUndefined();
  });

  test("aggregate guards reject shape drift", () => {
    expect(isWorkspacesChangesetSnapshot({})).toBe(false);
    expect(isWorkspacesChangesetSnapshot(null)).toBe(false);
    // A project missing its identity fields is not a ProjectChangeset even
    // though it is a valid ChangesetSnapshot.
    expect(isProjectChangeset(golden)).toBe(false);
    // A project missing the flattened snapshot payload is rejected too.
    expect(
      isProjectChangeset({ project_dir: "/x", display_name: "x", no_repo: true }),
    ).toBe(false);
  });


  test("the fixture's arc carries its join block, field for field", () => {
    const arc = golden.changesets.find((e) => e.kind === "arc");
    if (arc?.kind !== "arc") throw new Error("expected an arc entry");
    const join = arc.join;
    expect(join).toBeDefined();
    if (!join) throw new Error("expected a join block");

    expect(join.phase).toBe("conflicted");
    expect(join.conflicts).toEqual(["tugrust/crates/tugtool/src/commands/arc.rs"]);
  });

  test("an arc entry with no join block still parses", () => {
    // An older server sends none, and absence has to read as "nothing to say"
    // rather than as a parse failure — otherwise a version skew drops the whole
    // entry and the card shows no arc at all.
    const joinless = {
      kind: "arc",
      owner_id: "tugarc/x",
      display_name: "x",
      base: "main",
      rounds: 0,
      worktree: "/repo/.tug/worktrees/x",
      worktree_dirty: false,
      files: [],
    };
    expect(isChangesetEntry(joinless)).toBe(true);
  });

  test("the arc guard admits absence and every sparse shape, and rejects drift", () => {
    const withArc = (arc: unknown) => ({
      kind: "arc",
      owner_id: "tugarc/x",
      display_name: "x",
      base: "main",
      rounds: 0,
      worktree: "/repo/.tug/worktrees/x",
      worktree_dirty: false,
      files: [],
      arc,
    });

    // No arc at all is the ordinary case — most arcs are hand-driven, and a
    // server that predates arcs sends nothing. Both have to read as an entry.
    expect(isChangesetEntry(withArc(undefined))).toBe(true);
    // Every field is optional: an arc that has started but not yet rotated has
    // no stage to name, and saying so is not drift.
    expect(isChangesetEntry(withArc({}))).toBe(true);
    expect(isChangesetEntry(withArc({ stage: "devise" }))).toBe(true);
    expect(
      isChangesetEntry(
        withArc({ stage: "review", stopped: "lint failed", stopped_stage: "review" }),
      ),
    ).toBe(true);
    // The stop's sentence rides beside its word, and an older server sending
    // the word alone still reads.
    expect(
      isChangesetEntry(
        withArc({
          stage: "review",
          stopped: "lint",
          stopped_stage: "review",
          stopped_why: "the plan does not lint",
        }),
      ),
    ).toBe(true);
    expect(isChangesetEntry(withArc({ stage: "implement", done: true }))).toBe(true);

    // Drift is rejected rather than passed through, so a surface reading
    // `arc.stopped` can trust it is a string it can render.
    expect(isChangesetEntry(withArc({ stage: 3 }))).toBe(false);
    expect(isChangesetEntry(withArc({ stopped: true }))).toBe(false);
    expect(isChangesetEntry(withArc({ stopped_stage: 1 }))).toBe(false);
    expect(isChangesetEntry(withArc({ stopped_why: 1 }))).toBe(false);
    expect(isChangesetEntry(withArc({ done: "yes" }))).toBe(false);
    expect(isChangesetEntry(withArc("devise"))).toBe(false);
  });

  test("the join guard rejects shape drift rather than passing it through", () => {
    const withJoin = (join: unknown) => ({
      kind: "arc",
      owner_id: "tugarc/x",
      display_name: "x",
      base: "main",
      rounds: 0,
      worktree: "/repo/.tug/worktrees/x",
      worktree_dirty: false,
      files: [],
      join,
    });

    // A sparse block is the ordinary case — the wire skips empty collections.
    expect(isChangesetEntry(withJoin({ phase: "previewed" }))).toBe(true);
    // …but the one required field really is required.
    expect(isChangesetEntry(withJoin({}))).toBe(false);
    expect(isChangesetEntry(withJoin({ phase: 3 }))).toBe(false);
    expect(
      isChangesetEntry(
        withJoin({ phase: "blocked", blockers: [{ kind: "empty" }] }),
      ),
    ).toBe(false);
    // The retired join pipeline's fields — a candidate, a resolve ledger, the
    // per-path rungs — are nothing this deck reads, so a block an older server
    // sends with them still parses on the fields that remain.
    expect(
      isChangesetEntry(withJoin({ phase: "previewed", candidate: 7, ledger: "x" })),
    ).toBe(true);
  });

  test("the live-run fact round-trips, and absence means nothing is running", () => {
    const withJoin = (join: unknown) => ({
      kind: "arc",
      owner_id: "tugarc/x",
      display_name: "x",
      base: "main",
      rounds: 0,
      worktree: "/repo/.tug/worktrees/x",
      worktree_dirty: false,
      files: [],
      join,
    });

    const running: unknown = withJoin({ phase: "conflicted", run: "resolve" });
    if (!isChangesetEntry(running) || running.kind !== "arc") {
      throw new Error("expected an arc entry carrying a live run");
    }
    expect(running.join?.run).toBe("resolve");

    // The server skips the field entirely when nothing holds the arc, so
    // absence is the ordinary case and must not read as drift.
    expect(isChangesetEntry(withJoin({ phase: "conflicted" }))).toBe(true);
    expect(isChangesetEntry(withJoin({ phase: "conflicted", run: 1 }))).toBe(false);
  });

  test("CHANGESET_ALL feed id is registered at 0x24", () => {
    expect(FeedId.CHANGESET_ALL).toBe(0x24);
  });

  test("the fixture's arc carries its resolve receipt, field for field", () => {
    const aggregate = aggregateGolden as WorkspacesChangesetSnapshot;
    const arc = aggregate.projects[0].changesets.find((e) => e.kind === "arc");
    if (arc?.kind !== "arc") throw new Error("expected an arc entry");
    const receipt = arc.join?.resolved_base;
    expect(receipt).toBeDefined();
    expect(receipt?.seq).toBe(12);
    expect(receipt?.commit).toBe(
      "0123456789abcdef0123456789abcdef01234567",
    );
    expect(receipt?.base).toBe("main");
    expect(receipt?.folded).toEqual([
      "tugrust/crates/tugtool/src/commands/arc.rs",
    ]);
    expect(receipt?.dropped).toEqual([]);
    expect(receipt?.folded_from).toEqual({
      "tugrust/crates/tugtool/src/commands/arc.rs": "other-session",
    });
  });

  test("the join guard rejects a resolve receipt with a non-numeric seq", () => {
    const withJoin = (join: unknown) => ({
      kind: "arc",
      owner_id: "tugarc/x",
      display_name: "x",
      base: "main",
      rounds: 0,
      worktree: "/repo/.tug/worktrees/x",
      worktree_dirty: false,
      files: [],
      join,
    });

    const receipt = { seq: 3, base: "main", folded: ["a.ts"] };
    expect(
      isChangesetEntry(withJoin({ phase: "blocked", resolved_base: receipt })),
    ).toBe(true);
    // The seq is what an Undo names, so a receipt carrying a string there
    // would offer a control that cannot address anything.
    expect(
      isChangesetEntry(
        withJoin({
          phase: "blocked",
          resolved_base: { ...receipt, seq: "3" },
        }),
      ),
    ).toBe(false);
    // …and a holder map whose values are not names is not a holder map.
    expect(
      isChangesetEntry(
        withJoin({
          phase: "blocked",
          resolved_base: { ...receipt, folded_from: { "a.ts": 7 } },
        }),
      ),
    ).toBe(false);
    // Absent is the ordinary case — most arcs have had no fold.
    expect(isChangesetEntry(withJoin({ phase: "blocked" }))).toBe(true);
  });
});
