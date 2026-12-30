/**
 * join-mode-controller — the land gate, the outcome derivation, and the
 * controller's lifecycle ([P01], [P05]).
 *
 * The gate is commit's, field for field, with one reason swapped: the third
 * check is what is being landed rather than how many files are selected. That
 * parity is the point — two landing gates that disagreed about "a turn is
 * running" would be worse than one that is imprecise — so the table below walks
 * the reasons in the same precedence order commit's does.
 *
 * The controller half drives the real verb and draft singletons attached to a
 * fake connection, the way the verb-store suites do, so a land press is a real
 * frame on a real store rather than a spy. What a landing *would* do is not
 * asked for at all: it rides the arc's feed entry, so the fixtures below set a
 * `join` block and the controller reads it.
 */

import { beforeEach, afterEach, describe, expect, it } from "bun:test";

import {
  JoinModeController,
  deriveJoinOutcome,
  evaluateJoinGate,
  joinDisabledReason,
  joinModeOpenRefusal,
  joinRunLive,
  joinTargetFromEntry,
  type JoinTarget,
} from "@/lib/join-mode-controller";
import {
  _resetChangesetDraftStoreForTest,
  attachChangesetDraftStore,
} from "@/lib/changeset-draft-store";
import {
  _resetChangesetVerbStoreForTest,
  attachChangesetVerbStore,
} from "@/lib/changeset-verb-store";
import {
  _ingestJoinFrameForTest,
  _resetChangesetJoinStoreForTest,
  attachChangesetJoinStore,
  getChangesetJoinStore,
} from "@/lib/changeset-join-store";
import { CHANGES_SERVICE_DISCONNECTED } from "@/lib/landing-mode";
import type { ChangesRouteController } from "@/lib/changes-route-controller";
import type { CodeSessionStore } from "@/lib/code-session-store";
import type { Message } from "@/lib/code-session-store/types";
import type { CommitModeController } from "@/lib/commit-mode-controller";
import type { ArcChangesetEntry, ArcJoinStateWire } from "@/lib/changeset-types";

/**
 * An arc whose merge is clean — the state a join may actually proceed from.
 * The audit owns every conflict, so a clean merge is the whole of it.
 */
const CLEAN_JOIN: ArcJoinStateWire = { phase: "previewed" };

describe("joinDisabledReason", () => {
  // The regression this pins: a real `base-dirt` blocker derives `blocked`,
  // the gate refuses on the outcome, and the composer's land button used to
  // report a constant that named no cause — leaving a disabled button, a
  // generated message, and no way to learn what was wrong.
  it("names the cause for an arc the server reports blocked", () => {
    expect(joinDisabledReason("outcome", "blocked")).toBe(
      "Clear what blocks this join first",
    );
  });

  it("reports the turn and the round trip before the outcome has a say", () => {
    expect(joinDisabledReason("turn", "blocked")).toBe(
      "Wait for the turn to finish",
    );
    // `pending` can only mean an execute in flight now that nothing previews,
    // so the sentence says that rather than describing a round trip that no
    // longer exists.
    expect(joinDisabledReason("pending", "blocked")).toBe("Joining…");
  });

  it("names the missing message rather than falling through to the outcome", () => {
    // Without its own arm this reason lands in the outcome switch and, over a
    // clean preview, reads "This join cannot land yet" — which names nothing
    // the user can do about a message they simply have not typed.
    expect(joinDisabledReason("empty-message", "clean")).toBe("Write a join message");
  });

  it("distinguishes conflicted and empty", () => {
    expect(joinDisabledReason("outcome", "conflicted")).toBe(
      "The base moved past this arc's audit — it re-audits before it joins",
    );
    expect(joinDisabledReason("outcome", "empty")).toBe("Nothing to join");
  });
});


describe("evaluateJoinGate", () => {
  const base = {
    turnInProgress: false,
    holderBusy: false,
    runLive: false,
    auditStale: false,
    joinPhase: "idle" as const,
    outcome: "clean" as const,
    message: "land it",
  };

  it("passes over a clean merge with a message", () => {
    expect(evaluateJoinGate(base)).toEqual({ ok: true });
  });

  it("refuses while the arc's own session is still working", () => {
    expect(evaluateJoinGate({ ...base, holderBusy: true })).toEqual({
      ok: false,
      reason: "holder",
    });
  });

  it("names the arc, not the turn, when the holder is busy", () => {
    expect(joinDisabledReason("holder", "clean")).toBe("Wait for the arc to finish its work");
  });

  it("puts the holder above the round trip and the outcome", () => {
    // A blocked, mid-flight join on a busy arc still reports the holder: the
    // work is not finished, so nothing downstream of it is worth saying yet.
    expect(
      evaluateJoinGate({
        ...base,
        holderBusy: true,
        joinPhase: "pending",
        outcome: "blocked",
      }),
    ).toEqual({ ok: false, reason: "holder" });
  });

  it("refuses while a run holds the arc, though its merge is clean", () => {
    // A fold of the base work can run for seconds over a clean merge, and a
    // button lit over it would offer a press the server could only refuse.
    const join = { phase: "previewed" as const, run: "resolve-base" };
    expect(joinRunLive(join)).toBe(true);
    const outcome = deriveJoinOutcome(join);
    expect(outcome).toBe("clean");
    expect(evaluateJoinGate({ ...base, runLive: true, outcome })).toEqual({
      ok: false,
      reason: "running",
    });
    expect(joinDisabledReason("running", outcome)).toBe("Wait for the run on this arc to finish");
  });

  it("puts the run below the holder and above the round trip", () => {
    expect(evaluateJoinGate({ ...base, holderBusy: true, runLive: true })).toEqual({
      ok: false,
      reason: "holder",
    });
    expect(
      evaluateJoinGate({ ...base, runLive: true, joinPhase: "pending", outcome: "blocked" }),
    ).toEqual({ ok: false, reason: "running" });
  });

  it("reads no run from an absent or empty run word", () => {
    expect(joinRunLive(null)).toBe(false);
    expect(joinRunLive({ phase: "previewed" })).toBe(false);
    expect(joinRunLive({ phase: "previewed", run: "" })).toBe(false);
  });

  it("fails first on a running turn, before every other reason", () => {
    expect(
      evaluateJoinGate({
        ...base,
        turnInProgress: true,
        joinPhase: "pending",
        outcome: "blocked",
        message: "",
      }),
    ).toEqual({ ok: false, reason: "turn" });
  });

  it("fails on a pending round trip before the outcome / message checks", () => {
    expect(
      evaluateJoinGate({ ...base, joinPhase: "pending", outcome: "blocked", message: "" }),
    ).toEqual({ ok: false, reason: "pending" });
  });

  it("fails on the outcome before the message check", () => {
    expect(evaluateJoinGate({ ...base, outcome: "blocked", message: "" })).toEqual({
      ok: false,
      reason: "outcome",
    });
  });

  it("refuses an arc the server reports blocked", () => {
    // The face that carries blockers derives `blocked`, and blocked never lands.
    expect(evaluateJoinGate({ ...base, outcome: "blocked" })).toEqual({
      ok: false,
      reason: "outcome",
    });
  });

  it("refuses a conflicted merge — the audit resolves it, not the press", () => {
    const outcome = deriveJoinOutcome({ phase: "conflicted", conflicts: ["a.rs"] });
    expect(outcome).toBe("conflicted");
    expect(evaluateJoinGate({ ...base, outcome })).toEqual({ ok: false, reason: "outcome" });
  });

  it("refuses an arc the base still blocks, conflicts or not", () => {
    // A blocker naming the base's outstanding changes outranks the merge: a
    // clean merge does not commit them.
    const outcome = deriveJoinOutcome({
      phase: "blocked",
      conflicts: ["a.rs"],
      blockers: [{ kind: "base-dirt", title: "Base work in the way", detail: "commit outstanding changes", paths: ["x.ts"] }],
    });
    expect(outcome).toBe("blocked");
    expect(evaluateJoinGate({ ...base, outcome })).toEqual({
      ok: false,
      reason: "outcome",
    });
  });

  it("fails on the outcome before the message — nothing to join outranks a blank draft", () => {
    expect(
      evaluateJoinGate({ ...base, outcome: "blocked", message: "" }),
    ).toEqual({ ok: false, reason: "outcome" });
  });

  it("fails on an empty (whitespace) message when everything else is ready", () => {
    expect(evaluateJoinGate({ ...base, message: "   " })).toEqual({
      ok: false,
      reason: "empty-message",
    });
  });

  it("refuses a stale audit, over a clean merge, above the outcome", () => {
    // The server refuses a join its audit does not cover, so a lit button
    // could only bring back that refusal; and a stale arc's blockers carry
    // the readiness refusal, which is not the sentence that explains it.
    expect(evaluateJoinGate({ ...base, auditStale: true })).toEqual({
      ok: false,
      reason: "stale",
    });
    expect(evaluateJoinGate({ ...base, auditStale: true, outcome: "blocked" })).toEqual({
      ok: false,
      reason: "stale",
    });
    expect(evaluateJoinGate({ ...base, auditStale: true, joinPhase: "pending" })).toEqual({
      ok: false,
      reason: "pending",
    });
    expect(joinDisabledReason("stale", "clean")).toBe(
      "The audit is stale — it re-audits before it joins",
    );
  });
});

describe("joinModeOpenRefusal", () => {
  it("opens on an arc whose audit is not stale", () => {
    expect(joinModeOpenRefusal({ ...ARC_ENTRY, stage: "audited" })).toBeNull();
    expect(joinModeOpenRefusal(ARC_ENTRY)).toBeNull();
  });

  it("speaks the register's line for a stale arc, by who holds it", () => {
    const stale = { ...ARC_ENTRY, stage: "audit-stale" };
    expect(joinModeOpenRefusal({ ...stale, bound_session: "sess-1" })).toBe(
      "join-lane's audit is stale — the re-audit starts on its card, or press Re-audit",
    );
    expect(joinModeOpenRefusal(stale)).toBe(
      "join-lane's audit is stale — waiting for a card: bind one, or tugtool arc run join-lane",
    );
    expect(
      joinModeOpenRefusal({
        ...stale,
        bound_session: "sess-1",
        arc: { stage: "audit", done: false },
      }),
    ).toBe("join-lane's audit is stale — re-auditing on its card");
    expect(
      joinModeOpenRefusal({
        ...stale,
        bound_session: "sess-1",
        bound_callsign: "odd-kiln",
        arc: { stage: "audit", done: false },
      }),
    ).toBe("join-lane's audit is stale — re-auditing on odd-kiln");
  });
});

describe("deriveJoinOutcome", () => {
  const base: ArcJoinStateWire = { phase: "previewed" };
  const blocker = (kind: string) => ({
    kind,
    title: `${kind} title`,
    detail: `${kind} detail`,
    paths: [],
  });

  it("reads a clean merge as clean", () => {
    expect(deriveJoinOutcome(base)).toBe("clean");
  });

  it("refuses an arc the feed says nothing about", () => {
    // An older tugcast, or an entry that arrived before the board composed:
    // there is no reading of silence that makes a landing safe.
    expect(deriveJoinOutcome(undefined)).toBe("blocked");
    expect(deriveJoinOutcome(null)).toBe("blocked");
  });

  it("calls out empty separately from the other blockers", () => {
    expect(deriveJoinOutcome({ ...base, blockers: [blocker("empty")] })).toBe("empty");
    expect(deriveJoinOutcome({ ...base, blockers: [blocker("off-base")] })).toBe("blocked");
    // Empty wins when it arrives beside another blocker: release is the act.
    expect(
      deriveJoinOutcome({ ...base, blockers: [blocker("off-base"), blocker("empty")] }),
    ).toBe("empty");
  });

  it("reads conflicting paths as conflicted", () => {
    expect(deriveJoinOutcome({ ...base, conflicts: ["a.ts"] })).toBe("conflicted");
  });
});

// ---------------------------------------------------------------------------
// Controller — real verb / draft singletons over a fake connection.
// ---------------------------------------------------------------------------

interface Sent {
  action: string;
  body: Record<string, unknown>;
}

const sent: Sent[] = [];
/** Every CONTROL handler the attached stores registered, so `reply` reaches them. */
const controlHandlers: ((payload: Uint8Array) => void)[] = [];

function fakeConnection(): never {
  return {
    onFrame: (_feed: number, cb: (payload: Uint8Array) => void) => {
      controlHandlers.push(cb);
      return () => {};
    },
    sendControlFrame: (action: string, body: Record<string, unknown>) => {
      sent.push({ action, body });
    },
  } as never;
}

/** Deliver a server frame to the attached stores, the way the verb suites do. */
function reply(body: Record<string, unknown>): void {
  const payload = new TextEncoder().encode(JSON.stringify(body));
  for (const handler of [...controlHandlers]) handler(payload);
}

const ARC_ENTRY: ArcChangesetEntry = {
  kind: "arc",
  owner_id: "tugarc/join-lane#1",
  display_name: "join-lane",
  base: "main",
  rounds: 2,
  worktree: ".tug/worktrees/join-lane",
  worktree_dirty: false,
  files: [],
  draft: {
    fingerprint: "abc123",
    message: "the maintained join message",
    updated_at: 0,
    edited: false,
  },
  join: CLEAN_JOIN,
};

/**
 * The card's binding path and the workspace's canonical key, deliberately
 * spelled differently — the shape the 2026-08-18 deadlock was made of. Nothing
 * in the join pipeline may key on the raw one ([L29]).
 */
const RAW_DIR = "/Users/dev/Mounts/u/src/tugtool";
const WORKSPACE_KEY = "/u/src/tugtool";

function fakeChangesController(
  join: ArcJoinStateWire | undefined = CLEAN_JOIN,
): ChangesRouteController & {
  _setJoin: (next: ArcJoinStateWire | undefined) => void;
  _setStage: (stage: string) => void;
} {
  let notify: (() => void) | null = null;
  let entry: ArcChangesetEntry = { ...ARC_ENTRY, join };
  const controller = {
    entryKey: "session:s1",
    projectDir: RAW_DIR,
    workspaceKey: WORKSPACE_KEY,
    tugSessionId: "s1",
    subscribe: (listener: () => void) => {
      notify = listener;
      return () => {
        notify = null;
      };
    },
    getSnapshot: () => ({
      entry: null,
      arcs: [entry],
      unattributed: [],
      orphaned: [],
      project: { project_dir: RAW_DIR, workspace_key: WORKSPACE_KEY },
      committedPaths: new Set<string>(),
    }),
    commit: () => {},
    requestDraft: () => {},
    /** Test hook: fire the subscription without changing anything. */
    _notify: () => notify?.(),
    /** Test hook: republish the arc with a different server-owned join state. */
    _setJoin: (next: ArcJoinStateWire | undefined): void => {
      entry = { ...ARC_ENTRY, join: next };
      notify?.();
    },
    /** Test hook: republish the arc at another stage. */
    _setStage: (stage: string): void => {
      entry = { ...ARC_ENTRY, stage };
      notify?.();
    },
  };
  return controller as unknown as ChangesRouteController & {
    _setJoin: (next: ArcJoinStateWire | undefined) => void;
    _setStage: (stage: string) => void;
  };
}

function fakeCodeSessionStore(canInterrupt: boolean): CodeSessionStore & {
  _setTurn: (running: boolean) => void;
  _landJoinReceipt: (exchangeId: string) => void;
} {
  let running = canInterrupt;
  // The controller reads the transcript to find the durable `/arc-join` row a
  // landed join writes, so the fake carries a real one rather than a stub —
  // the rows below are the shape the reducer builds from the wire.
  const messages: Message[] = [];
  const listeners = new Set<() => void>();
  const store = {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => ({
      canInterrupt: running,
      transcript: [{ messages }],
      activeTurn: null,
    }),
    /** Test hook: start or end a turn between two presses. */
    _setTurn: (next: boolean): void => {
      running = next;
    },
    /** Test hook: append the settled `/arc-join` row a landed join writes. */
    _landJoinReceipt: (exchangeId: string): void => {
      messages.push({
        kind: "shell_exchange",
        exchangeId,
        command: "/arc-join join-lane",
        output: "joined abc1234 · join-lane → main · 2 round(s)\nsubject",
        exitCode: 0,
        cwd: RAW_DIR,
        cwdAfter: RAW_DIR,
        startedAtMs: 1,
        settledAtMs: 2,
      } as unknown as Message);
      for (const listener of [...listeners]) listener();
    },
  };
  return store as unknown as CodeSessionStore & {
    _setTurn: (running: boolean) => void;
    _landJoinReceipt: (exchangeId: string) => void;
  };
}

function fakeCommitMode(): CommitModeController & { exits: number } {
  const stub = {
    exits: 0,
    exit(): void {
      stub.exits += 1;
    },
  };
  return stub as unknown as CommitModeController & { exits: number };
}

const TARGET: JoinTarget = joinTargetFromEntry(ARC_ENTRY);

beforeEach(() => {
  sent.length = 0;
  controlHandlers.length = 0;
  _resetChangesetDraftStoreForTest();
  _resetChangesetVerbStoreForTest();
  _resetChangesetJoinStoreForTest();
  attachChangesetVerbStore(fakeConnection());
  attachChangesetDraftStore(fakeConnection());
  // Attached like the other two because the register reads its land beats.
  attachChangesetJoinStore(fakeConnection());
});

afterEach(() => {
  _resetChangesetDraftStoreForTest();
  _resetChangesetVerbStoreForTest();
  _resetChangesetJoinStoreForTest();
});


describe("JoinModeController", () => {
  function build(canInterrupt = false) {
    const commitMode = fakeCommitMode();
    const changesController = fakeChangesController();
    const codeSessionStore = fakeCodeSessionStore(canInterrupt);
    const controller = new JoinModeController({
      changesController,
      codeSessionStore,
      commitModeController: commitMode,
    });
    return { controller, commitMode, changesController, codeSessionStore };
  }

  it("enter seeds an edited arc draft and exits commit mode", () => {
    const { controller, commitMode } = build();
    controller.enter(TARGET, "a seeded join message");

    expect(controller.getSnapshot().active).toBe(true);
    expect(controller.getSnapshot().seedMessage).toBe("a seeded join message");
    expect(controller.getSnapshot().arc?.name).toBe("join-lane");
    expect(commitMode.exits).toBe(1);

    const draft = sent.find((s) => s.action === "changeset_draft_set");
    expect(draft?.body).toMatchObject({
      owner_kind: "arc",
      owner_id: ARC_ENTRY.owner_id,
      message: "a seeded join message",
      edited: true,
    });
    controller.dispose();
  });

  it("narrates a join the server started, without entering the mode", () => {
    // The prompt-sheet route. There is nothing to compose and no press to
    // make — the work is under way — so entering the mode would put the
    // composer into a landing editor over a join already running. All the
    // narration buys is that the register resolves and carries the beats.
    const { controller } = build();
    controller.narrateServerJoin(TARGET);

    expect(controller.getSnapshot().active).toBe(false);
    expect(controller.getSnapshot().narrating).toBe(true);
    // And it asks the server for nothing: the join is the server's already.
    expect(sent.filter((s) => s.action === "changeset_join")).toHaveLength(0);

    // What the narration buys: the register resolves, so the beats streaming
    // in from the server's own join reach the composer's status row. Without
    // it there is no target to derive a register from and the beats render
    // nowhere on this card.
    _ingestJoinFrameForTest({
      action: "changeset_join_land_delta",
      project_dir: WORKSPACE_KEY,
      arc: "join-lane",
      beat: "squash",
      status: "start",
    });
    expect(controller.getSnapshot().register?.line).toBe(
      "Joining join-lane into main — squashing",
    );
    controller.dispose();
  });

  it("enter asks the server nothing — the feed already answered", () => {
    // Entering used to fire a `--preview`, which is what made the surface's
    // answer a round trip that could come back after the face had moved on.
    const { controller } = build();
    controller.enter(TARGET);
    expect(sent.filter((s) => s.action === "changeset_join")).toHaveLength(0);
    expect(controller.getSnapshot().outcome).toBe("clean");
    controller.dispose();
  });

  it("aim costs nothing either — opening a row is not a question", () => {
    const { controller } = build();
    controller.aim(TARGET);
    expect(sent.filter((s) => s.action === "changeset_join")).toHaveLength(0);
    expect(controller.getSnapshot().active).toBe(false);
    controller.dispose();
  });

  it("derives every landing state from the feed's join block", () => {
    const { controller, changesController } = build();
    controller.enter(TARGET);
    expect(controller.getSnapshot().canLandIgnoringMessage).toBe(true);

    changesController._setJoin({
      phase: "blocked",
      blockers: [{ kind: "base-dirt", title: "Base work in the way", detail: "commit outstanding changes", paths: ["x.ts"] }],
    });
    expect(controller.getSnapshot().outcome).toBe("blocked");
    expect(controller.getSnapshot().landBlockedReason).toBe(
      "Clear what blocks this join first",
    );

    changesController._setJoin({ phase: "conflicted", conflicts: ["a.rs"] });
    expect(controller.getSnapshot().outcome).toBe("conflicted");
    expect(controller.getSnapshot().landBlockedReason).toBe(
      "The base moved past this arc's audit — it re-audits before it joins",
    );

    changesController._setJoin({ phase: "previewed" });
    expect(controller.getSnapshot().outcome).toBe("clean");
    expect(controller.getSnapshot().canLandIgnoringMessage).toBe(true);
    controller.dispose();
  });

  it("opens on a stale arc with only the join shut, and arms in place when the audit stands", () => {
    // The Changes door always opens: a stale audit refuses the join, never
    // the room. So the open mode has to hold the press by itself.
    const { controller, changesController } = build();
    changesController._setStage("audit-stale");
    controller.enter(TARGET);
    expect(controller.getSnapshot().active).toBe(true);
    expect(controller.getSnapshot().canLandIgnoringMessage).toBe(false);
    expect(controller.getSnapshot().landBlockedReason).toContain("join-lane's audit is stale");
    expect(controller.land("a message").kind).toBe("refused");
    expect(sent.filter((s) => s.action === "changeset_join")).toHaveLength(0);

    changesController._setStage("audited");
    expect(controller.getSnapshot().active).toBe(true);
    expect(controller.getSnapshot().canLandIgnoringMessage).toBe(true);
    controller.dispose();
  });

  it("addresses the land by workspace key, never by the card's binding path", () => {
    // The 2026-08-18 deadlock in one assertion: the card is bound with a raw
    // spelling of a directory whose canonical key reads differently, and every
    // address on the join path has to be the canonical one ([L29]).
    const { controller } = build();
    controller.enter(TARGET);
    controller.land("land it");
    const land = sent.find((s) => s.action === "changeset_join" && s.body.preview === false);
    expect(land?.body.project_dir).toBe(WORKSPACE_KEY);
    expect(land?.body.project_dir).not.toBe(RAW_DIR);
    controller.dispose();
  });

  it("opens on the arc's maintained draft when nothing was seeded", () => {
    const { controller } = build();
    controller.enter(TARGET);
    expect(controller.getSnapshot().persistedMessage).toBe("the maintained join message");
    expect(controller.getSnapshot().seedMessage).toBe(null);
    // Nothing was typed, so nothing was written.
    expect(sent.some((s) => s.action === "changeset_draft_set")).toBe(false);
    controller.dispose();
  });

  it("keeps the snapshot referentially stable across an unrelated notification", () => {
    const { controller, changesController } = build();
    controller.enter(TARGET);
    const before = controller.getSnapshot();
    (changesController as unknown as { _notify: () => void })._notify();
    expect(controller.getSnapshot()).toBe(before);
    controller.dispose();
  });

  it("a refused land speaks its reason and sends nothing ([L31])", () => {
    // Mid-turn: the gate's first reason. Nothing goes on the wire, and the
    // press produces a sentence rather than the silence that made the
    // dead-button incident unreproducible for days.
    const { controller } = build(true);
    controller.enter(TARGET);
    sent.length = 0;
    const outcome = controller.land("land it");
    expect(outcome).toEqual({ kind: "refused", sentence: "Wait for the turn to finish" });
    expect(sent.filter((s) => s.action === "changeset_join")).toHaveLength(0);
    const snapshot = controller.getSnapshot();
    expect(snapshot.active).toBe(true);
    expect(snapshot.landRefusal).toEqual({
      sentence: "Wait for the turn to finish",
      kind: "gate",
      seq: 1,
    });
    controller.dispose();
  });

  it("a second refused press speaks again, with a fresh seq", () => {
    // The two sentences are word for word identical; only `seq` distinguishes
    // them, which is what lets a notice surface re-post for the second press.
    const { controller } = build(true);
    controller.enter(TARGET);
    let fires = 0;
    controller.subscribe(() => {
      fires += 1;
    });
    controller.land("land it");
    const first = controller.getSnapshot().landRefusal;
    controller.land("land it");
    const second = controller.getSnapshot().landRefusal;
    expect(first?.seq).toBe(1);
    expect(second?.seq).toBe(2);
    expect(second?.sentence).toBe(first?.sentence);
    expect(fires).toBe(2);
    controller.dispose();
  });

  it("exiting the mode drops the published refusal", () => {
    const { controller } = build(true);
    controller.enter(TARGET);
    controller.land("land it");
    expect(controller.getSnapshot().landRefusal).not.toBe(null);
    controller.exit();
    expect(controller.getSnapshot().landRefusal).toBe(null);
    controller.dispose();
  });

  it("an accepted land clears a refusal the same press answered", () => {
    // Refuse once mid-turn, then land over a clean preview: the stale sentence
    // must not outlive the press that answered it.
    const { controller, codeSessionStore } = build();
    controller.enter(TARGET);
    codeSessionStore._setTurn(true);
    controller.land("land it");
    expect(controller.getSnapshot().landRefusal?.seq).toBe(1);

    codeSessionStore._setTurn(false);
    const outcome = controller.land("land it");
    expect(outcome).toEqual({ kind: "fired" });
    expect(controller.getSnapshot().landRefusal).toBe(null);
    expect(sent.some((s) => s.action === "changeset_join" && s.body.preview === false)).toBe(
      true,
    );
    controller.dispose();
  });

  it("the staged re-check refuses out loud and re-enters the mode ([L31])", () => {
    // The staged path fires a beat after the shade dismissed the mode. A
    // refusal there used to re-enter the mode and say nothing at all — the
    // exact shape that made the dead Join press unreadable.
    const { controller, codeSessionStore } = build();
    controller.enter(TARGET);
    let staged: (() => void) | null = null;
    controller.setLandHook((run) => {
      staged = run;
      controller.exit();
    });
    const outcome = controller.land("land it");
    expect(outcome).toEqual({ kind: "staged" });
    expect(controller.getSnapshot().active).toBe(false);

    // A turn starts between the press and the beat.
    codeSessionStore._setTurn(true);
    (staged as unknown as () => void)();
    const snapshot = controller.getSnapshot();
    expect(snapshot.active).toBe(true);
    expect(snapshot.landRefusal?.kind).toBe("gate");
    expect(snapshot.landRefusal?.sentence).toBe("Wait for the turn to finish");
    controller.dispose();
  });

  it("a staged land still reaches the wire after the host exits the mode", () => {
    // The host stages a landing by exiting the mode, and exiting clears the
    // target. A staged join that re-read `this.target` on the later beat found
    // null and returned — the press produced no frame, no error, and no trace,
    // which is the dead-Join-button failure exactly.
    const { controller } = build();
    controller.enter(TARGET);
    let staged: (() => void) | null = null;
    controller.setLandHook((run) => {
      staged = run;
      controller.exit();
    });
    controller.land("land it");
    sent.length = 0;
    (staged as unknown as () => void)();

    const lands = sent.filter((s) => s.action === "changeset_join" && s.body.preview === false);
    expect(lands).toHaveLength(1);
    expect(lands[0]?.body).toMatchObject({ arc: "join-lane", message: "land it" });
    expect(controller.getSnapshot().landRefusal).toBe(null);
    controller.dispose();
  });

  it("the press narrates itself, before the server has heard about it", () => {
    // The gap this closes: the staged press exits the mode, which clears the
    // register's first-choice target, and the narration used to be aimed only
    // once `performJoin` ran a beat later. Between the two the register either
    // did not mount or fell through to "Ready to join" — a green resting
    // sentence over a running join ([L31]).
    const { controller } = build();
    controller.enter(TARGET);
    controller.setLandHook(() => {
      controller.exit();
    });
    controller.land("land it");

    const snapshot = controller.getSnapshot();
    expect(snapshot.active).toBe(false);
    expect(snapshot.register).toMatchObject({
      phase: "in_flight",
      line: "Joining join-lane into main — starting",
      word: "joining",
    });
    // Keyed by the workspace key the wire echoes, never the card's raw
    // binding path ([L29]) — the beat and the frames must meet in one cell.
    expect(getChangesetJoinStore()?.landProgress(WORKSPACE_KEY, "join-lane")).toEqual({
      beat: "requested",
      status: "start",
    });
    expect(getChangesetJoinStore()?.landProgress(RAW_DIR, "join-lane")).toBeNull();
    controller.dispose();
  });

  it("entering the mode on the arc whose join is running keeps the narration", () => {
    // A re-entry over a running join — a reveal that raced the press, or a
    // hand door opened while it runs — used to null the narration, so the
    // register lost its subject the moment the mode closed again and the
    // join's progress row read nothing at all.
    const { controller } = build();
    controller.enter(TARGET);
    let staged: (() => void) | null = null;
    controller.setLandHook((run) => {
      staged = run;
      controller.exit();
    });
    controller.land("land it");
    (staged as unknown as () => void)();

    controller.enter(TARGET);
    controller.exit();

    const snapshot = controller.getSnapshot();
    expect(snapshot.narrating).toBe(true);
    expect(snapshot.register).toMatchObject({ phase: "in_flight", word: "joining" });
    controller.dispose();
  });

  it("entering the mode after the join settled drops the narration", () => {
    // The keep is only for a join still running: a settled one's sentence is
    // the last join's, and opening the mode puts the composer to a new use.
    const { controller } = build();
    controller.enter(TARGET);
    let staged: (() => void) | null = null;
    controller.setLandHook((run) => {
      staged = run;
      controller.exit();
    });
    controller.land("land it");
    (staged as unknown as () => void)();
    _ingestJoinFrameForTest({
      action: "changeset_join_ok",
      project_dir: WORKSPACE_KEY,
      arc: "join-lane",
      summary: "joined abc1234 · join-lane → main · 2 round(s)",
    });

    controller.enter(TARGET);
    controller.exit();

    expect(controller.getSnapshot().narrating).toBe(false);
    controller.dispose();
  });

  it("the server's front beat takes over the press's placeholder", () => {
    const { controller } = build();
    controller.enter(TARGET);
    let staged: (() => void) | null = null;
    controller.setLandHook((run) => {
      staged = run;
      controller.exit();
    });
    controller.land("land it");
    (staged as unknown as () => void)();

    _ingestJoinFrameForTest({
      action: "changeset_join_land_delta",
      project_dir: WORKSPACE_KEY,
      arc: "join-lane",
      beat: "preflight",
      status: "start",
    });
    expect(controller.getSnapshot().register?.line).toBe(
      "Joining join-lane into main — checking the base",
    );
    controller.dispose();
  });

  it("a refused staged press unsays what it announced", () => {
    // The press writes its own first beat, so a press refused on the live
    // re-check has to take it back. A register reporting a join nobody is
    // running is the same resting lie pointed the other way.
    const { controller, codeSessionStore } = build();
    controller.enter(TARGET);
    let staged: (() => void) | null = null;
    controller.setLandHook((run) => {
      staged = run;
      controller.exit();
    });
    controller.land("land it");
    expect(controller.getSnapshot().register?.phase).toBe("in_flight");

    codeSessionStore._setTurn(true);
    (staged as unknown as () => void)();

    expect(getChangesetJoinStore()?.landProgress(WORKSPACE_KEY, "join-lane")).toBeNull();
    expect(controller.getSnapshot().register?.word).not.toBe("joining");
    controller.dispose();
  });

  it("the join's receipt takes the live sentence down with it", () => {
    // The 2026-08-29 report: two identical "Joined lens-rename into main"
    // rows at the moment a join went through. One is the durable receipt's own
    // settled register, the other the live narration resting out its timer —
    // and for that window the transcript said the same thing twice. The
    // receipt is what the narration was narrating toward, so its arrival is
    // what retires the live copy, not the clock.
    const { controller, codeSessionStore } = build();
    controller.enter(TARGET);
    let staged: (() => void) | null = null;
    controller.setLandHook((run) => {
      staged = run;
      controller.exit();
    });
    controller.land("land it");
    (staged as unknown as () => void)();

    _ingestJoinFrameForTest({
      action: "changeset_join_ok",
      project_dir: WORKSPACE_KEY,
      arc: "join-lane",
      summary: "joined abc1234 · join-lane → main · 2 round(s)",
    });
    // The settled sentence stands while it is the only one there is.
    expect(controller.getSnapshot().register?.word).toBe("joined");

    codeSessionStore._landJoinReceipt("exch-1");
    expect(controller.getSnapshot().register).toBe(null);
    controller.dispose();
  });

  it("a receipt already in the transcript is not this join's", () => {
    // The mark is taken at the press, so an earlier join's row — an arc
    // recreated under the same name, joined twice in one session — cannot
    // retire the narration of the join now running.
    const { controller, codeSessionStore } = build();
    codeSessionStore._landJoinReceipt("exch-old");

    controller.enter(TARGET);
    let staged: (() => void) | null = null;
    controller.setLandHook((run) => {
      staged = run;
      controller.exit();
    });
    controller.land("land it");
    (staged as unknown as () => void)();

    _ingestJoinFrameForTest({
      action: "changeset_join_ok",
      project_dir: WORKSPACE_KEY,
      arc: "join-lane",
      summary: "joined abc1234 · join-lane → main · 2 round(s)",
    });
    expect(controller.getSnapshot().register?.word).toBe("joined");
    controller.dispose();
  });

  it("a missing changes service is a spoken fault, not a no-op ([L31])", () => {
    const { controller } = build();
    controller.enter(TARGET);
    let staged: (() => void) | null = null;
    controller.setLandHook((run) => {
      staged = run;
    });
    controller.land("land it");
    _resetChangesetVerbStoreForTest();
    (staged as unknown as () => void)();
    expect(controller.getSnapshot().landRefusal).toEqual({
      sentence: CHANGES_SERVICE_DISCONNECTED,
      kind: "fault",
      seq: 1,
    });
    controller.dispose();
  });

  it("exit clears the target and the seed", () => {
    const { controller } = build();
    controller.enter(TARGET, "seed");
    controller.exit();
    const snapshot = controller.getSnapshot();
    expect(snapshot.active).toBe(false);
    expect(snapshot.arc).toBe(null);
    expect(snapshot.seedMessage).toBe(null);
    controller.dispose();
  });

  it("exit clears a standing server failure, so re-entering is quiet ([P05])", () => {
    const { controller } = build();
    controller.enter(TARGET);
    controller.land("land it");
    reply({
      action: "changeset_join_err",
      project_dir: WORKSPACE_KEY,
      arc: "join-lane",
      detail: "Cannot join: the worktree is dirty",
    });
    expect(controller.getSnapshot().landError).toBe("Cannot join: the worktree is dirty");

    // `exit()` nulls the target before the clear runs, so the clear reads its
    // entry key from the changes controller — the bug this case pins.
    controller.exit();
    expect(controller.getSnapshot().landError).toBeNull();
    // The failure the user walked away from does not come back with them.
    controller.enter(TARGET);
    expect(controller.getSnapshot().landError).toBeNull();
    controller.dispose();
  });

  it("retry lands the composer's live message, through the same gate", () => {
    const { controller } = build();
    controller.enter(TARGET);
    controller.setMessageProvider(() => "the maintained join message");
    // The host stages the land behind the shade's dismissal, so a gated retry
    // reports `staged` and hands the run back rather than firing inline.
    let staged: (() => void) | null = null;
    controller.setLandHook((run) => {
      staged = run;
    });
    expect(controller.retry()).toEqual({ kind: "staged" });
    expect(staged).not.toBeNull();
    controller.dispose();
  });

  it("dispose releases every subscription ([L27])", () => {
    const { controller, changesController } = build();
    let fires = 0;
    controller.subscribe(() => {
      fires += 1;
    });
    controller.dispose();
    (changesController as unknown as { _notify: () => void })._notify();
    expect(fires).toBe(0);
  });
});
