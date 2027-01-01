/**
 * session-transcript-data-source.test.ts — pin the invariants of the
 * substrate-aware row layout. Under [D07] the data source projects:
 *   - 1 row per wake turn (no `user_message` Message at head → assistant row only)
 *   - 2 rows per normal turn (user + assistant)
 *   - +1 row per in-flight turn (1 if wake, 2 if normal)
 *   - +1 row per queued send (ghost)
 *
 * The previous test file pinned the OLD substrate shape extensively
 * (`turn.userMessage.text`, `snap.activeTurn`, etc.) — those
 * pins were rewritten here to assert the substrate's behavior through
 * the data-source's public surface (kindForIndex / idForIndex / rowAt
 * / numberOfItems / buildRowLayout). Internal helpers
 * (`assistantRowIndexForTurn` / `userRowIndexForTurn`) are pinned
 * because the Z2 popovers route scroll clicks through them.
 */

import { describe, expect, test } from "bun:test";

import {
  MODAL_OUTSIDE_ROW_ID,
  SessionTranscriptDataSource,
  assistantRowIndexForTurn,
  buildRowLayout,
  userRowIndexForTurn,
  sameTranscriptRowData,
} from "@/lib/session-transcript-data-source";
import { parseArcReceipt } from "@/lib/arc-receipt";
import { shouldOfferResume } from "@/lib/arc-stop-offer";
import { ARC_ASK_STOP_WORD } from "@/lib/arc-ask-question";
import {
  NO_ARC_ANSWER,
  nextArcAnswerLatch,
  pendingArcQuestion,
  resumeRefusalSeq,
  samePendingArcQuestion,
  type ArcPressPending,
} from "@/lib/arc-pending-question";
import type { ArcSessionFact } from "@/lib/arc-session-index";
import type { CodeSessionStore } from "@/lib/code-session-store";
import type {
  ActiveTurnSnapshot,
  CodeSessionSnapshot,
  QueuedSend,
  TurnEntry,
} from "@/lib/code-session-store";

import {
  assistantText,
  toolUseMessage,
  turnEntry,
  userMessage,
} from "../code-session-store/__tests__/_helpers/messages";
import { createInitialState, reduce } from "@/lib/code-session-store/reducer";
import type { CodeSessionEvent } from "@/lib/code-session-store/events";
import type {
  AppendTranscriptEffect,
  IngestInkTurnEffect,
} from "@/lib/code-session-store/effects";
import { FIXTURE_IDS } from "@/lib/code-session-store/testing/golden-catalog";

// ---------------------------------------------------------------------------
// Fixture builders
// ---------------------------------------------------------------------------

function normalTurn(turnKey: string, userText: string, assistantTextBody: string): TurnEntry {
  return turnEntry({
    turnKey,
    msgId: `msg-${turnKey}`,
    messages: [
      userMessage({ turnKey, text: userText }),
      assistantText({ msgId: `msg-${turnKey}`, blockIndex: 0, text: assistantTextBody }),
    ],
  });
}

function wakeTurn(turnKey: string, assistantTextBody: string): TurnEntry {
  return turnEntry({
    turnKey,
    msgId: `msg-${turnKey}`,
    messages: [
      assistantText({ msgId: `msg-${turnKey}`, blockIndex: 0, text: assistantTextBody }),
    ],
  });
}

/**
 * A turn that merged a steered mid-turn message: `[user, assistant, user,
 * assistant]`. The second `user_message` carries its own queue-time
 * turnKey ("S") so its messageKey is distinct from the host opener's.
 */
function mergedTurn(hostKey: string, steerKey: string): TurnEntry {
  return turnEntry({
    turnKey: hostKey,
    msgId: `msg-${hostKey}`,
    origin: "user",
    messages: [
      userMessage({ turnKey: hostKey, text: "first" }),
      assistantText({ msgId: `msg-${hostKey}`, blockIndex: 0, text: "answer one" }),
      userMessage({ turnKey: steerKey, text: "steered" }),
      assistantText({ msgId: `msg-${hostKey}`, blockIndex: 1, text: "answer two" }),
    ],
  });
}

/**
 * A `shell`-origin turn — one `shell_exchange` Message, the whole turn ([P06]).
 * `startedAt` is the exchange's start, which is also the turn's sort key against
 * pending submissions.
 */
function shellTurn(turnKey: string, command: string, startedAt = 0, output = ""): TurnEntry {
  return turnEntry({
    turnKey,
    msgId: `msg-${turnKey}`,
    origin: "shell",
    messages: [
      {
        kind: "shell_exchange",
        messageKey: `shell-${turnKey}`,
        createdAt: startedAt,
        exchangeId: turnKey,
        command,
        output,
        exitCode: 0,
        cwd: "/tmp",
        cwdAfter: "/tmp",
        startedAtMs: startedAt,
        settledAtMs: startedAt + 1,
      },
    ],
  });
}

function activeTurn(args: {
  turnKey: string;
  isWake: boolean;
  withText?: string;
  submitAt?: number;
}): ActiveTurnSnapshot {
  const messages: import("@/lib/code-session-store").Message[] = [];
  if (!args.isWake) {
    messages.push(userMessage({ turnKey: args.turnKey, text: args.withText ?? "", submitAt: args.submitAt }));
  }
  if (args.withText !== undefined && args.isWake) {
    messages.push(assistantText({ msgId: "live", blockIndex: 0, text: args.withText }));
  }
  return {
    turnKey: args.turnKey,
    submitAt: args.submitAt ?? 0,
    origin: args.isWake ? "assistant" : "user",
    suppressed: false,
    messages,
    inputProgress: {},
    inputLandedAt: {},
    lastHeardAt: null,
  };
}

function snapshotWith(args: {
  transcript?: ReadonlyArray<TurnEntry>;
  activeTurn?: ActiveTurnSnapshot | null;
  queuedSends?: ReadonlyArray<QueuedSend>;
  heldPrompt?: CodeSessionSnapshot["heldPrompt"];
}): CodeSessionSnapshot {
  return {
    phase: "idle",
    transportState: "online",
    interruptInFlight: false,
    stopStalled: false,
    streamStalled: false,
    tugSessionId: "s",
    displayLabel: "test",
    sessionMode: "new",
    restoreWindowTurns: 25,
    activeMsgId: null,
    canSubmit: true,
    canInterrupt: false,
    pendingApproval: null,
    pendingAsk: null,
    pendingAskSince: null,
    pendingQuestion: null,
    waitingQuestions: [],
    queuedSends: args.queuedSends ?? [],
    transcript: args.transcript ?? [],
    rewindPreviews: new Map(),
    lastRewindResult: null,
    activeTurn: args.activeTurn ?? null,
    pendingDraftRestore: null,
    heldPrompt: args.heldPrompt ?? null,
    pendingCommandInsert: null,
    pendingJotInsert: null,
    pendingAtomInsert: null,
    pendingFileInsert: null,
    lastCost: null,
    apiRetry: null,
    refusalFallback: null,
    outputTruncated: false,
    compacting: false,
    compactingSince: null,
    unknownEvent: null,
    permissionModeRefused: null,
    compactionSeed: null,
    permissionDenials: [],
    sessionInitTokens: null,
    lastContextBreakdown: null,
    lastDirectoryResult: null,
    lastError: null,
    lastReplayResult: null,
    replayEverCompleted: false,
    coldRevealSettled: false,
    replayWindow: null,
    transcriptIncomplete: false,
    sessionCreatedAtMs: null,
    loadingPrevious: false,
    catchingUp: false,
    loadingPreviousTarget: 0,
    loadingPreviousLoaded: 0,
    replayPreflightActive: false,
    replaySoftBudgetElapsed: false,
    replayTimeoutDwellActive: false,
    awaitingApprovalIntervals: [],
    awaitingApprovalSegmentStartedAt: null,
    transportDowntimeIntervals: [],
    transportDowntimeSegmentStartedAt: null,
    interruptInFlightIntervals: [],
    wakeTrigger: null,
    jobs: [],
    goal: null,
    commandDescriptions: {},
    workSummaries: {},
    interruptInFlightSegmentStartedAt: null,
  };
}

function storeWith(snap: CodeSessionSnapshot): CodeSessionStore {
  return {
    getSnapshot: () => snap,
    subscribe: () => () => {},
    streamingDocument: { get: () => undefined, observe: () => () => {} },
  } as unknown as CodeSessionStore;
}

// ---------------------------------------------------------------------------
// Layout invariants
// ---------------------------------------------------------------------------

describe("[D07] row layout: variable rows per turn driven by user_message presence", () => {
  test("empty snapshot has zero rows", () => {
    const layout = buildRowLayout(snapshotWith({}));
    expect(layout.totalRows).toBe(0);
  });

  test("normal committed turn contributes 2 rows; wake turn contributes 1", () => {
    const layout = buildRowLayout(
      snapshotWith({
        transcript: [
          normalTurn("t1", "hi", "hello"),
          wakeTurn("t2", "monitor fired"),
          normalTurn("t3", "x", "y"),
        ],
      }),
    );
    expect(layout.totalRows).toBe(2 + 1 + 2);
    expect(layout.turnRowCount).toEqual([2, 1, 2]);
    expect(layout.turnStartRow).toEqual([0, 2, 3]);
  });

  test("in-flight normal turn adds 2 rows; in-flight wake adds 1", () => {
    // A wake in-flight turn (no user_message) still gets a trailing
    // assistant row even before any assistant Message has streamed.
    const wakeLayout = buildRowLayout(
      snapshotWith({
        activeTurn: activeTurn({ turnKey: "live", isWake: true }),
      }),
    );
    expect(wakeLayout.totalRows).toBe(1);
    expect(wakeLayout.slots.map((s) => s.cellKind)).toEqual(["assistant"]);

    // A normal in-flight turn with only its head user_message so far
    // still shows the forthcoming assistant row (user + assistant).
    const normalLayout = buildRowLayout(
      snapshotWith({
        activeTurn: activeTurn({ turnKey: "live", isWake: false, withText: "x" }),
      }),
    );
    expect(normalLayout.totalRows).toBe(2);
    expect(normalLayout.slots.map((s) => s.cellKind)).toEqual([
      "user",
      "assistant",
    ]);
  });

  test("merged turn (user, assistant, user, assistant) yields 4 rows in order", () => {
    // A steered/merged mid-turn message lands as a second `user_message`
    // partway through the turn's `messages` (see {@link mergedTurn}).
    const merged = mergedTurn("T", "S");
    const layout = buildRowLayout(snapshotWith({ transcript: [merged] }));
    expect(layout.totalRows).toBe(4);
    expect(layout.turnRowCount).toEqual([4]);
    expect(layout.slots.map((s) => s.cellKind)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
    ]);

    const ds = new SessionTranscriptDataSource(
      storeWith(snapshotWith({ transcript: [merged] })),
    );
    // Each user row keys by its own messageKey; the head is `${turnKey}-user`,
    // the merged row keeps its distinct queue-time key ([P04]).
    expect(ds.idForIndex(0)).toBe("T-user");
    expect(ds.idForIndex(2)).toBe("S-user");
    // The first assistant run keeps `${turnKey}-assistant`; the second
    // (after the merge) is `${turnKey}-assistant-1`, stable under append.
    expect(ds.idForIndex(1)).toBe("T-assistant");
    expect(ds.idForIndex(3)).toBe("T-assistant-1");
  });

  test("within-turn ordinals: durable badge sub-address for a merged turn ([P09])", () => {
    // rows: user(opener), assistant(run0), user(steer), assistant(run1).
    // The within-turn per-kind ordinal is the second, durable component of
    // the badge — derived from the turn's own fixed message order, so it is
    // stable across reopen/paging (it never depends on the loaded window).
    const layout = buildRowLayout(
      snapshotWith({ transcript: [mergedTurn("T", "S")] }),
    );
    expect(layout.slots.map((s) => s.userRowOrdinal)).toEqual([0, -1, 1, -1]);
    expect(layout.slots.map((s) => s.assistantRunOrdinal)).toEqual([
      -1, 0, -1, 1,
    ]);

    const ds = new SessionTranscriptDataSource(
      storeWith(snapshotWith({ transcript: [mergedTurn("T", "S")] })),
    );
    // user→userRowOrdinal, assistant→assistantRunOrdinal. With turn 1 this
    // renders #u1, #a1, #u1.2, #a1.2 (opener has no suffix; steer gets .2).
    expect([0, 1, 2, 3].map((i) => ds.withinTurnOrdinalForRow(i))).toEqual([
      0, 0, 1, 1,
    ]);
  });

  test("normal turn: within-turn ordinal is 0 (badge shows no suffix)", () => {
    const ds = new SessionTranscriptDataSource(
      storeWith(snapshotWith({ transcript: [normalTurn("T", "hi", "yo")] })),
    );
    expect(ds.withinTurnOrdinalForRow(0)).toBe(0); // user row
    expect(ds.withinTurnOrdinalForRow(1)).toBe(0); // assistant row
  });

  test("shell rows carry a session-wide 1-based counter, independent of Claude turns", () => {
    // Interleave: normal turn, shell, normal turn, shell. The shell rows
    // count #s1, #s2 as their own sequence — the Claude turns between them
    // don't advance (or reset) the shell counter, and non-shell rows carry 0.
    const transcript = [
      normalTurn("t1", "hi", "yo"),
      shellTurn("s1", "ls"),
      normalTurn("t2", "again", "sure"),
      shellTurn("s2", "pwd"),
    ];
    const layout = buildRowLayout(snapshotWith({ transcript }));
    // rows: user, assistant, shell, user, assistant, shell
    expect(layout.slots.map((s) => s.cellKind)).toEqual([
      "user",
      "assistant",
      "shell",
      "user",
      "assistant",
      "shell",
    ]);
    expect(layout.slots.map((s) => s.shellRowOrdinal)).toEqual([0, 0, 1, 0, 0, 2]);

    const ds = new SessionTranscriptDataSource(storeWith(snapshotWith({ transcript })));
    expect(ds.shellOrdinalForRow(2)).toBe(1); // first shell row → #s1
    expect(ds.shellOrdinalForRow(5)).toBe(2); // second shell row → #s2
    expect(ds.shellOrdinalForRow(0)).toBe(0); // a user row carries no shell number
  });

  test("queued sends add one ghost row each at the tail", () => {
    const layout = buildRowLayout(
      snapshotWith({
        transcript: [normalTurn("t1", "x", "y")],
        queuedSends: [
          { turnKey: "q1", text: "queued", atoms: [], origin: "user", queuedAt: 10, held: false },
          { turnKey: "q2", text: "another", atoms: [], origin: "user", queuedAt: 11, held: false },
        ],
      }),
    );
    expect(layout.totalRows).toBe(2 + 2);
    expect(layout.ghostStartRow).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Shell rows vs pending submissions ([D111])
// ---------------------------------------------------------------------------

describe("trailing shell rows merge into the pending block by timestamp", () => {
  test("an exchange run AFTER the submit paints below the in-flight turn", () => {
    // The user submits at 50, then runs `$ ls` at 100. The exchange commits
    // to the transcript immediately while their message is still in flight —
    // a plain append would paint the shell row above the message they had
    // already sent.
    const layout = buildRowLayout(
      snapshotWith({
        transcript: [normalTurn("t1", "hi", "yo"), shellTurn("s1", "ls", 100)],
        activeTurn: activeTurn({ turnKey: "L", isWake: false, withText: "go", submitAt: 50 }),
      }),
    );
    expect(layout.slots.map((s) => s.cellKind)).toEqual([
      "user",
      "assistant",
      "user", // ← the in-flight submission
      "assistant",
      "shell", // ← the exchange the user ran after it
    ]);
    expect(layout.activeStartRow).toBe(2);
    // The moved turn's start row is patched, so turn-anchored scrolls land.
    expect(layout.turnStartRow[1]).toBe(4);
    // Ordinals survive the move — shell rows never reorder among themselves.
    expect(layout.slots[4].shellRowOrdinal).toBe(1);
  });

  test("an exchange run BEFORE the submit stays above it", () => {
    const layout = buildRowLayout(
      snapshotWith({
        transcript: [normalTurn("t1", "hi", "yo"), shellTurn("s1", "ls", 10)],
        activeTurn: activeTurn({ turnKey: "L", isWake: false, withText: "go", submitAt: 50 }),
      }),
    );
    expect(layout.slots.map((s) => s.cellKind)).toEqual([
      "user",
      "assistant",
      "shell",
      "user",
      "assistant",
    ]);
    expect(layout.activeStartRow).toBe(3);
    expect(layout.turnStartRow[1]).toBe(2);
  });

  test("an arc note stamped before the pending submission never seats at the foot", () => {
    // An arc note lands as its own quiet row between turns, through the same
    // reducer arm a live frame takes. Its clock is the ledger row's, so a
    // note written before the ask it precedes sits above the in-flight turn
    // for the whole turn — not beneath it, where a row stamped at arrival
    // would ride until the turn committed.
    const quietRow = (timestamp: number): TurnEntry => {
      const state = createInitialState(FIXTURE_IDS.TUG_SESSION_ID, "test", "new");
      const r = reduce(state, {
        type: "arc_note",
        exchangeId: "restored-7",
        command: "arc resume demo",
        text: "demo: picked back up · a resume asked for it",
        cwd: "/proj",
        timestamp,
      });
      const ink = r.effects.filter((e): e is IngestInkTurnEffect => e.kind === "ingest-ink-turn");
      expect(ink).toHaveLength(1);
      return ink[0].entry;
    };
    const layoutAt = (timestamp: number) =>
      buildRowLayout(
        snapshotWith({
          transcript: [normalTurn("t1", "hi", "yo"), quietRow(timestamp)],
          activeTurn: activeTurn({ turnKey: "L", isWake: false, withText: "go", submitAt: 50 }),
        }),
      );

    const written = layoutAt(40);
    expect(written.slots.map((s) => s.cellKind)).toEqual([
      "user",
      "assistant",
      "shell", // ← the note, above the turn it preceded
      "user",
      "assistant",
    ]);
    expect(written.activeStartRow).toBe(3);

    // The contrast is the defect the row's clock retires: the same note
    // stamped when it arrived, after the submit, sits at the foot.
    const arrived = layoutAt(100);
    expect(arrived.slots[arrived.slots.length - 1].cellKind).toBe("shell");
    expect(arrived.activeStartRow).toBe(2);
  });

  test("the merge splits a run of exchanges around the submissions they bracket", () => {
    // s1 at 20 (before the in-flight submit at 50), s2 at 70 (after it, but
    // before the queued send at 90), s3 at 120 (after everything).
    const layout = buildRowLayout(
      snapshotWith({
        transcript: [
          normalTurn("t1", "hi", "yo"),
          shellTurn("s1", "ls", 20),
          shellTurn("s2", "pwd", 70),
          shellTurn("s3", "date", 120),
        ],
        activeTurn: activeTurn({ turnKey: "L", isWake: false, withText: "go", submitAt: 50 }),
        queuedSends: [{ turnKey: "Q", text: "later", atoms: [], origin: "user", queuedAt: 90, held: false }],
      }),
    );
    expect(layout.slots.map((s) => s.cellKind)).toEqual([
      "user",
      "assistant",
      "shell", // s1 — ran before the submit
      "user", // in-flight submission
      "assistant",
      "shell", // s2 — ran during the turn
      "ghost", // queued send
      "shell", // s3 — ran after the queued send
    ]);
    expect(layout.activeStartRow).toBe(3);
    expect(layout.ghostStartRow).toBe(6);
    expect(layout.slots.map((s) => s.shellRowOrdinal)).toEqual([0, 0, 1, 0, 0, 2, 0, 3]);
    expect(layout.turnStartRow).toEqual([0, 2, 5, 7]);
  });

  test("a suppressed in-flight turn holds no position — shell rows stay put", () => {
    const active = activeTurn({ turnKey: "L", isWake: false, withText: "go", submitAt: 50 });
    const layout = buildRowLayout(
      snapshotWith({
        transcript: [shellTurn("s1", "ls", 100)],
        activeTurn: { ...active, suppressed: true },
      }),
    );
    expect(layout.slots.map((s) => s.cellKind)).toEqual(["shell"]);
    expect(layout.activeStartRow).toBe(-1);
  });

  test("a non-shell turn stops the walk — committed Claude turns never move", () => {
    // Only the TRAILING shell run is eligible. A shell row buried behind a
    // committed Claude turn stays where the reducer seated it, whatever its
    // timestamp says.
    const layout = buildRowLayout(
      snapshotWith({
        transcript: [shellTurn("s1", "ls", 100), normalTurn("t1", "hi", "yo")],
        activeTurn: activeTurn({ turnKey: "L", isWake: false, withText: "go", submitAt: 50 }),
      }),
    );
    expect(layout.slots.map((s) => s.cellKind)).toEqual([
      "shell",
      "user",
      "assistant",
      "user",
      "assistant",
    ]);
    expect(layout.activeStartRow).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// idForIndex stability across inflight → committed
// ---------------------------------------------------------------------------

describe("[L26] idForIndex stability: `${turnKey}-{user,assistant}` survives inflight → committed", () => {
  test("normal turn: inflight ids match the committed pair's ids", () => {
    const liveSnap = snapshotWith({
      activeTurn: activeTurn({ turnKey: "T", isWake: false, withText: "hi" }),
    });
    const ds = new SessionTranscriptDataSource(storeWith(liveSnap));
    expect(ds.idForIndex(0)).toBe("T-user");
    expect(ds.idForIndex(1)).toBe("T-assistant");

    const committedSnap = snapshotWith({
      transcript: [normalTurn("T", "hi", "hello")],
    });
    const ds2 = new SessionTranscriptDataSource(storeWith(committedSnap));
    expect(ds2.idForIndex(0)).toBe("T-user");
    expect(ds2.idForIndex(1)).toBe("T-assistant");
  });

  test("wake turn: only `${turnKey}-assistant` is ever minted (no -user key)", () => {
    const liveSnap = snapshotWith({
      activeTurn: activeTurn({ turnKey: "W", isWake: true, withText: "wake" }),
    });
    const ds = new SessionTranscriptDataSource(storeWith(liveSnap));
    expect(ds.numberOfItems()).toBe(1);
    expect(ds.idForIndex(0)).toBe("W-assistant");

    const committedSnap = snapshotWith({ transcript: [wakeTurn("W", "wake")] });
    const ds2 = new SessionTranscriptDataSource(storeWith(committedSnap));
    expect(ds2.numberOfItems()).toBe(1);
    expect(ds2.idForIndex(0)).toBe("W-assistant");
  });
});

// ---------------------------------------------------------------------------
// Row descriptors expose committed turn / active turn / queued send
// ---------------------------------------------------------------------------

describe("layout memo: committed walk keyed on transcript identity", () => {
  test("a fresh snapshot with the SAME transcript ref still sees new in-flight/ghost rows", () => {
    // The streaming-delta shape: every delta replaces the snapshot
    // object while `transcript` keeps its identity (turns commit only
    // at turn_complete). The committed walk memoizes on the transcript
    // ref, so the tail (in-flight + ghosts) must still recompute per
    // snapshot — a stale memo here would freeze the active turn's rows.
    const transcript = [normalTurn("T", "hello", "world")];
    const holder = { snap: snapshotWith({ transcript }) };
    const ds = new SessionTranscriptDataSource({
      getSnapshot: () => holder.snap,
      subscribe: () => () => {},
      streamingDocument: { get: () => undefined, observe: () => () => {} },
    } as unknown as CodeSessionStore);
    expect(ds.numberOfItems()).toBe(2);

    const active = activeTurn({ turnKey: "L", isWake: false, withText: "hi" });
    holder.snap = snapshotWith({ transcript, activeTurn: active });
    expect(ds.numberOfItems()).toBe(4);
    expect(ds.rowAt(2).activeTurn).toBe(active);
    // Committed rows are untouched by the tail recompute.
    expect(ds.rowAt(0).turn?.turnKey).toBe("T");

    // A new transcript ref (turn_complete) rebuilds the committed walk.
    const grown = [...transcript, normalTurn("U", "again", "sure")];
    holder.snap = snapshotWith({ transcript: grown });
    expect(ds.numberOfItems()).toBe(4);
    expect(ds.rowAt(2).turn?.turnKey).toBe("U");
  });
});

describe("rowAt produces a descriptor consumers can narrow on", () => {
  test("normal committed: row 0 is `user` with turn payload; row 1 is `assistant`", () => {
    const snap = snapshotWith({
      transcript: [normalTurn("T", "hello", "world")],
    });
    const ds = new SessionTranscriptDataSource(storeWith(snap));
    expect(ds.kindForIndex(0)).toBe("user");
    expect(ds.kindForIndex(1)).toBe("assistant");
    expect(ds.rowAt(0).turn?.turnKey).toBe("T");
    expect(ds.rowAt(1).turn?.turnKey).toBe("T");
  });

  test("in-flight normal: row 0 is `user` carrying activeTurn; row 1 is `assistant`", () => {
    const active = activeTurn({ turnKey: "L", isWake: false, withText: "hi" });
    const snap = snapshotWith({ activeTurn: active });
    const ds = new SessionTranscriptDataSource(storeWith(snap));
    expect(ds.kindForIndex(0)).toBe("user");
    expect(ds.kindForIndex(1)).toBe("assistant");
    expect(ds.rowAt(0).activeTurn).toBe(active);
    expect(ds.rowAt(1).activeTurn).toBe(active);
  });

  test("merged turn: user/assistant descriptors carry their own message + slice; badge anchors to the last run", () => {
    const ds = new SessionTranscriptDataSource(
      storeWith(snapshotWith({ transcript: [mergedTurn("T", "S")] })),
    );
    // Rows in arrival order: user, assistant(run 0), user, assistant(run 1).
    expect([0, 1, 2, 3].map((i) => ds.kindForIndex(i))).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
    ]);

    // Each user row resolves the specific `user_message` it renders — the
    // opener, then the merged/steered message — never `messages[0]`.
    expect(ds.rowAt(0).userMessage?.text).toBe("first");
    expect(ds.rowAt(0).userMessage?.messageKey).toBe("T-user");
    expect(ds.rowAt(2).userMessage?.text).toBe("steered");
    expect(ds.rowAt(2).userMessage?.messageKey).toBe("S-user");

    // Each assistant row carries the half-open slice of its run.
    const a0 = ds.rowAt(1);
    expect([a0.messageStart, a0.messageEnd]).toEqual([1, 2]);
    const a1 = ds.rowAt(3);
    expect([a1.messageStart, a1.messageEnd]).toEqual([3, 4]);

    // The per-turn end-state anchor (badge + Z1B) rides only the last run.
    expect(a0.isLastAssistantOfTurn).toBe(false);
    expect(a1.isLastAssistantOfTurn).toBe(true);
    expect(a0.perTurnTokens).toBeUndefined();
    expect(typeof a1.perTurnTokens).toBe("number");
  });

  test("ghost: a queued send produces a `ghost` row with the queued payload", () => {
    const snap = snapshotWith({
      queuedSends: [{ turnKey: "Q", text: "later", atoms: [], origin: "user", queuedAt: 10, held: false }],
    });
    const ds = new SessionTranscriptDataSource(storeWith(snap));
    expect(ds.numberOfItems()).toBe(1);
    expect(ds.kindForIndex(0)).toBe("ghost");
    const row = ds.rowAt(0);
    expect(row.kind).toBe("ghost");
    expect(row.queued?.text).toBe("later");
  });

  test("held: a held /compact-then prompt is the last row, after the active turn", () => {
    const heldPrompt = { text: "and then fix it", atoms: [], queuedAt: 60 };
    const snap = snapshotWith({
      transcript: [normalTurn("t1", "hi", "yo")],
      activeTurn: activeTurn({ turnKey: "C", isWake: false, withText: "/compact", submitAt: 50 }),
      heldPrompt,
    });
    const ds = new SessionTranscriptDataSource(storeWith(snap));
    const last = ds.numberOfItems() - 1;
    expect(ds.kindForIndex(last)).toBe("held");
    const row = ds.rowAt(last);
    expect(row.kind).toBe("held");
    expect(row.held).toBe(heldPrompt);
    expect(ds.idForIndex(last)).toBe("compact-then-held");
    // Not a committed turn's row: no turn depth and no persistent id.
    expect(ds.turnDepthFromEnd(last)).toBeUndefined();
    expect(ds.persistentIdForIndex(last)).toBeNull();
  });

  test("held: with no held prompt there is no held row", () => {
    const snap = snapshotWith({
      transcript: [normalTurn("t1", "hi", "yo")],
      activeTurn: activeTurn({ turnKey: "C", isWake: false, withText: "/compact", submitAt: 50 }),
    });
    const ds = new SessionTranscriptDataSource(storeWith(snap));
    for (let i = 0; i < ds.numberOfItems(); i++) {
      expect(ds.kindForIndex(i)).not.toBe("held");
    }
  });

  test("liveForIndex names the in-flight assistant row, wherever later rows push it", () => {
    // The Z1C wave rides the in-flight turn's last assistant row. A queued
    // send's ghost and a shell row run after submit both land after it, so
    // the list view's `:last-child` opt-out no longer covers it — the data
    // source must name it, or the wave judders while the send is held.
    const snap = snapshotWith({
      transcript: [normalTurn("t1", "hi", "yo"), shellTurn("s1", "ls", 100)],
      activeTurn: activeTurn({ turnKey: "L", isWake: false, withText: "go", submitAt: 50 }),
      queuedSends: [{ turnKey: "Q", text: "later", atoms: [], origin: "user", queuedAt: 150, held: false }],
    });
    const ds = new SessionTranscriptDataSource(storeWith(snap));
    const kinds = Array.from({ length: ds.numberOfItems() }, (_, i) => ds.kindForIndex(i));
    expect(kinds).toEqual(["user", "assistant", "user", "assistant", "shell", "ghost"]);
    const live = kinds.map((_, i) => ds.liveForIndex(i));
    expect(live).toEqual([false, false, false, true, false, false]);
  });

  test("liveForIndex is false everywhere once nothing is in flight", () => {
    const snap = snapshotWith({ transcript: [normalTurn("t1", "hi", "yo")] });
    const ds = new SessionTranscriptDataSource(storeWith(snap));
    expect([0, 1].map((i) => ds.liveForIndex(i))).toEqual([false, false]);
  });
});

// ---------------------------------------------------------------------------
// Per-turn row index helpers (consumed by Z2 popover scroll-to-row)
// ---------------------------------------------------------------------------

describe("userRowIndexForTurn / assistantRowIndexForTurn", () => {
  test("normal-only transcript: alternating user/assistant row indices", () => {
    const transcript: TurnEntry[] = [
      normalTurn("t1", "a", "A"),
      normalTurn("t2", "b", "B"),
    ];
    expect(userRowIndexForTurn(0, transcript)).toBe(0);
    expect(assistantRowIndexForTurn(0, transcript)).toBe(1);
    expect(userRowIndexForTurn(1, transcript)).toBe(2);
    expect(assistantRowIndexForTurn(1, transcript)).toBe(3);
  });

  test("merged turn: user index is the opener (first user row), assistant index is the LAST run", () => {
    // [u(0), a(1), u(2), a(3)] — the per-turn telemetry anchor ([P02]) is the
    // bracket's last assistant row (3), and the addressable `#u` is the opener
    // (0). The merged mid-turn user row (2) is not separately addressed ([P05]).
    const transcript: TurnEntry[] = [mergedTurn("T", "S")];
    expect(userRowIndexForTurn(0, transcript)).toBe(0);
    expect(assistantRowIndexForTurn(0, transcript)).toBe(3);
  });

  test("merged turn followed by a normal turn: addresses stay turn-numbered (#u1/#a1, #u2/#a2)", () => {
    // The popover derives `#u{turn}`/`#a{turn}` from these row indices plus
    // the turn number (`base + turnIndex + 1`); the labels read #u1/#a1 for
    // the merged turn 1 and #u2/#a2 for turn 2 — the merged turn's extra user
    // row does not renumber anything (Risk R01 — labels kept).
    const transcript: TurnEntry[] = [
      mergedTurn("T", "S"), // turn 1 → rows 0,1,2,3
      normalTurn("t2", "b", "B"), // turn 2 → rows 4,5
    ];
    // turn 1 (#u1 opener row 0, #a1 anchor row 3)
    expect(userRowIndexForTurn(0, transcript)).toBe(0);
    expect(assistantRowIndexForTurn(0, transcript)).toBe(3);
    // turn 2 (#u2 row 4, #a2 row 5)
    expect(userRowIndexForTurn(1, transcript)).toBe(4);
    expect(assistantRowIndexForTurn(1, transcript)).toBe(5);
  });

  test("wake turn: no user row (#a1 only) — userRowIndexForTurn returns -1", () => {
    const transcript: TurnEntry[] = [wakeTurn("w1", "Wake")];
    expect(userRowIndexForTurn(0, transcript)).toBe(-1);
    expect(assistantRowIndexForTurn(0, transcript)).toBe(0);
  });

  test("wake-in-middle transcript: assistant indices reflect variable rows-per-turn", () => {
    const transcript: TurnEntry[] = [
      normalTurn("t1", "a", "A"), // rows 0, 1
      wakeTurn("t2", "Wake"), // row 2 (no user row)
      normalTurn("t3", "c", "C"), // rows 3, 4
    ];
    expect(assistantRowIndexForTurn(0, transcript)).toBe(1);
    expect(assistantRowIndexForTurn(1, transcript)).toBe(2);
    expect(assistantRowIndexForTurn(2, transcript)).toBe(4);
    // Callers gate on `turn.messages[0]?.kind === "user_message"`
    // before calling userRowIndexForTurn; the helper itself doesn't
    // know the turn kind.
    expect(userRowIndexForTurn(0, transcript)).toBe(0);
    expect(userRowIndexForTurn(2, transcript)).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// Turn-aware anchor depth ([P06]) — the restore anchor speaks turns
// ---------------------------------------------------------------------------

describe("turnDepthFromEnd / rowIndexForTurnDepthFromEnd", () => {
  test("normal-only: every row maps to its turn's depth-from-end", () => {
    // [t1,t2,t3] → rows t1:0,1  t2:2,3  t3:4,5 (n = 3 turns)
    const snap = snapshotWith({
      transcript: [
        normalTurn("t1", "a", "A"),
        normalTurn("t2", "b", "B"),
        normalTurn("t3", "c", "C"),
      ],
    });
    const ds = new SessionTranscriptDataSource(storeWith(snap));
    // Both rows of a turn report the same depth (n − turnIndex).
    expect(ds.turnDepthFromEnd(0)).toBe(3);
    expect(ds.turnDepthFromEnd(1)).toBe(3);
    expect(ds.turnDepthFromEnd(2)).toBe(2);
    expect(ds.turnDepthFromEnd(3)).toBe(2);
    expect(ds.turnDepthFromEnd(4)).toBe(1);
    expect(ds.turnDepthFromEnd(5)).toBe(1);
  });

  test("relocation lands on the anchored turn's FIRST row (canonicalizes the half)", () => {
    const snap = snapshotWith({
      transcript: [
        normalTurn("t1", "a", "A"),
        normalTurn("t2", "b", "B"),
        normalTurn("t3", "c", "C"),
      ],
    });
    const ds = new SessionTranscriptDataSource(storeWith(snap));
    // Anchored on the assistant row (3) → depth 2 → relocates to the turn's
    // user row (2). The within-turn delta lives in the pixel offset.
    const depth = ds.turnDepthFromEnd(3)!;
    expect(depth).toBe(2);
    expect(ds.rowIndexForTurnDepthFromEnd(depth)).toBe(2);
    // Round-trip the other turns to their first rows.
    expect(ds.rowIndexForTurnDepthFromEnd(3)).toBe(0);
    expect(ds.rowIndexForTurnDepthFromEnd(1)).toBe(4);
  });

  test("wake-in-middle: variable rows-per-turn map correctly both ways", () => {
    // [t1 normal, t2 wake, t3 normal] → rows t1:0,1  t2:2  t3:3,4 (n = 3)
    const snap = snapshotWith({
      transcript: [
        normalTurn("t1", "a", "A"),
        wakeTurn("t2", "Wake"),
        normalTurn("t3", "c", "C"),
      ],
    });
    const ds = new SessionTranscriptDataSource(storeWith(snap));
    expect(ds.turnDepthFromEnd(2)).toBe(2); // the wake row
    expect(ds.rowIndexForTurnDepthFromEnd(2)).toBe(2); // back to the wake row
    expect(ds.turnDepthFromEnd(4)).toBe(1);
    expect(ds.rowIndexForTurnDepthFromEnd(1)).toBe(3);
    expect(ds.rowIndexForTurnDepthFromEnd(3)).toBe(0);
  });

  test("anchored turn older than everything loaded → null (window must page in)", () => {
    const snap = snapshotWith({
      transcript: [normalTurn("t1", "a", "A"), normalTurn("t2", "b", "B")],
    });
    const ds = new SessionTranscriptDataSource(storeWith(snap));
    // n = 2; a saved depth of 5 turns is older than the 2 loaded.
    expect(ds.rowIndexForTurnDepthFromEnd(5)).toBeNull();
  });

  test("non-committed rows (in-flight, ghost) have no turn depth", () => {
    const active = activeTurn({ turnKey: "L", isWake: false, withText: "hi" });
    const snap = snapshotWith({
      transcript: [normalTurn("t1", "a", "A")], // rows 0,1
      activeTurn: active, // rows 2,3
      queuedSends: [{ turnKey: "Q", text: "later", atoms: [], origin: "user", queuedAt: 10, held: false }], // row 4
    });
    const ds = new SessionTranscriptDataSource(storeWith(snap));
    expect(ds.turnDepthFromEnd(0)).toBe(1); // committed
    expect(ds.turnDepthFromEnd(2)).toBeUndefined(); // in-flight
    expect(ds.turnDepthFromEnd(4)).toBeUndefined(); // ghost
  });

  test("empty transcript: undefined depth, null relocation", () => {
    const ds = new SessionTranscriptDataSource(storeWith(snapshotWith({})));
    expect(ds.turnDepthFromEnd(0)).toBeUndefined();
    expect(ds.rowIndexForTurnDepthFromEnd(1)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Spec S04 — a stop receipt a later row has answered
// ---------------------------------------------------------------------------

/**
 * The demotion pass, and the reason it is a pass at all.
 *
 * A stop receipt is frozen text — true when the server wrote it and replayed
 * forever afterwards, offering a way back into work that may already have
 * landed. What answers it is a fact the same transcript already carries, so
 * the classification is pinned here over the exact receipt headers the server
 * writes; the shapes below are the ones read out of a real
 * `shell_exchanges.db`, not invented for the test.
 */
const stopReceipt = (arc: string): string =>
  `arc stopped · ${arc} · in audit — it went silent — no turn ended and no step closed before the arc's clock ran out`;

const joinReceipt = (arc: string): string =>
  `joined fa1e96b414 · ${arc} → main · 18 round(s)\n${arc} landed`;

const completeReceipt = (arc: string): string =>
  `arc complete · ${arc}\nopened on .tug/arcs/${arc}/brief.md`;

/** The `arcStopSuperseded` flag of every shell slot, in flat-row order. */
function supersededFlags(transcript: TurnEntry[]): boolean[] {
  const layout = buildRowLayout(snapshotWith({ transcript }));
  return layout.slots
    .filter((s) => s.cellKind === "shell")
    .map((s) => s.arcStopSuperseded);
}

describe("superseded arc stop receipts (Spec S04)", () => {
  test("a join for the same arc supersedes an earlier stop", () => {
    expect(
      supersededFlags([
        shellTurn("s1", "/arc-run", 1, stopReceipt("alpha")),
        shellTurn("s2", "/arc-join", 2, joinReceipt("alpha")),
      ]),
    ).toEqual([true, false]);
  });

  test("the retired join spelling supersedes too — every one already in a ledger", () => {
    expect(
      supersededFlags([
        shellTurn("s1", "/arc-run", 1, stopReceipt("alpha")),
        shellTurn("s2", "/dash-join", 2, joinReceipt("alpha")),
      ]),
    ).toEqual([true, false]);
  });

  test("a join for a different arc supersedes nothing (R02)", () => {
    expect(
      supersededFlags([
        shellTurn("s1", "/arc-run", 1, stopReceipt("alpha")),
        shellTurn("s2", "/arc-join", 2, joinReceipt("beta")),
      ]),
    ).toEqual([false, false]);
  });

  test("a stop with nothing after it keeps its live instruction", () => {
    expect(supersededFlags([shellTurn("s1", "/arc-run", 1, stopReceipt("alpha"))])).toEqual([
      false,
    ]);
  });

  test("a later stop supersedes the earlier one and stays live itself", () => {
    expect(
      supersededFlags([
        shellTurn("s1", "/arc-run", 1, stopReceipt("alpha")),
        shellTurn("s2", "/arc-run", 2, stopReceipt("alpha")),
      ]),
    ).toEqual([true, false]);
  });

  test("a completed arc answers the stop that came before it", () => {
    expect(
      supersededFlags([
        shellTurn("s1", "/arc-run", 1, stopReceipt("alpha")),
        shellTurn("s2", "/arc-run", 2, completeReceipt("alpha")),
      ]),
    ).toEqual([true, false]);
  });

  test("a stop AFTER the join is not superseded — order is the whole claim", () => {
    expect(
      supersededFlags([
        shellTurn("s1", "/arc-join", 1, joinReceipt("alpha")),
        shellTurn("s2", "/arc-run", 2, stopReceipt("alpha")),
      ]),
    ).toEqual([false, false]);
  });

  test("an unparseable row is neither candidate nor superseder", () => {
    // The safe direction: a join whose output cannot be read contributes no
    // name, so the stop it should have answered keeps its instruction rather
    // than losing one.
    expect(
      supersededFlags([
        shellTurn("s1", "/arc-run", 1, "arc gibberish · alpha"),
        shellTurn("s2", "/arc-join", 2, "not a receipt at all"),
        shellTurn("s3", "/arc-run", 3, stopReceipt("alpha")),
      ]),
    ).toEqual([false, false, false]);
  });

  test("a plain shell command between the two changes nothing", () => {
    expect(
      supersededFlags([
        shellTurn("s1", "/arc-run", 1, stopReceipt("alpha")),
        shellTurn("s2", "git status", 2, "clean"),
        shellTurn("s3", "/arc-join", 3, joinReceipt("alpha")),
      ]),
    ).toEqual([true, false, false]);
  });

  test("rowAt carries the flag onto the descriptor the cell reads", () => {
    const transcript = [
      shellTurn("s1", "/arc-run", 1, stopReceipt("alpha")),
      shellTurn("s2", "/arc-join", 2, joinReceipt("alpha")),
    ];
    const ds = new SessionTranscriptDataSource(storeWith(snapshotWith({ transcript })));
    expect(ds.rowAt(0).arcStopSuperseded).toBe(true);
    expect(ds.rowAt(1).arcStopSuperseded).toBe(false);
  });

  test("the memo gate compares the flag — without this the demotion never paints", () => {
    // Every other field in `sameTranscriptRowData` is reference-stable because
    // a finalized row is immutable. This one is not: a join arriving later
    // flips an earlier row's value while its `turn` never moves. Drop it from
    // the comparison and this is the only test in the file that fails.
    const turn = shellTurn("s1", "/arc-run", 1, stopReceipt("alpha"));
    const live = { kind: "shell" as const, turn, turnKey: "s1", arcStopSuperseded: false };
    const demoted = { ...live, arcStopSuperseded: true };
    expect(sameTranscriptRowData(live, live)).toBe(true);
    expect(sameTranscriptRowData(live, demoted)).toBe(false);
  });

  // The Wheel's pick-up and endings are arc notes, and a note has two seats:
  // its own quiet row between turns, and a `source: "arc"` system note inside
  // a turn that was open when it was said ([B05]).

  /** A between-turns arc note: the quiet row `handleArcNote` ingests. */
  const noteRow = (key: string, command: string, at: number, sentence: string): TurnEntry =>
    shellTurn(key, command, at, sentence);

  /** A turn with an arc note seated inside it, among the work it narrated. */
  function turnWithNote(turnKey: string, command: string, text: string): TurnEntry {
    return turnEntry({
      turnKey,
      msgId: `msg-${turnKey}`,
      messages: [
        userMessage({ turnKey, text: "go on" }),
        assistantText({ msgId: `msg-${turnKey}`, blockIndex: 0, text: "working" }),
        {
          kind: "system_note",
          messageKey: `arc-note-${turnKey}`,
          createdAt: 0,
          text,
          command,
          source: "arc",
        },
      ],
    });
  }

  test("a pick-up's quiet row supersedes the stop before it", () => {
    expect(
      supersededFlags([
        shellTurn("s1", "/arc-run", 1, stopReceipt("alpha")),
        noteRow("s2", "arc resume alpha", 2, "alpha: picked back up · a resume asked for it"),
      ]),
    ).toEqual([true, false]);
  });

  test("a join or discard note's quiet row supersedes it the same way", () => {
    for (const word of ["joined", "discarded"]) {
      expect(
        supersededFlags([
          shellTurn("s1", "/arc-run", 1, stopReceipt("alpha")),
          noteRow("s2", `arc ${word} alpha`, 2, `alpha: ${word} · the card returns to opus`),
        ]),
      ).toEqual([true, false]);
    }
  });

  test("a pick-up seated inside a later turn supersedes the stop", () => {
    expect(
      supersededFlags([
        shellTurn("s1", "/arc-run", 1, stopReceipt("alpha")),
        turnWithNote("T", "arc resume alpha", "alpha: picked back up · a resume asked for it"),
      ]),
    ).toEqual([true]);
  });

  test("a note for another arc, or a step note for this one, answers nothing", () => {
    expect(
      supersededFlags([
        shellTurn("s1", "/arc-run", 1, stopReceipt("alpha")),
        noteRow("s2", "arc resume beta", 2, "beta: picked back up · a resume asked for it"),
        noteRow("s3", "arc step alpha start 2", 3, "alpha: step 2/3 started"),
        turnWithNote("T", "arc commit alpha", "alpha: round abc1234"),
      ]),
    ).toEqual([false, false, false]);
  });

  test("a pick-up BEFORE the stop answers nothing — order is still the whole claim", () => {
    expect(
      supersededFlags([
        noteRow("s1", "arc resume alpha", 1, "alpha: picked back up · a resume asked for it"),
        shellTurn("s2", "/arc-run", 2, stopReceipt("alpha")),
      ]),
    ).toEqual([false, false]);
  });

  test("the legacy pick-up receipt still supersedes through the /arc-run arm (B06)", () => {
    expect(
      supersededFlags([
        shellTurn("s1", "/arc-run", 1, stopReceipt("alpha")),
        shellTurn("s2", "/arc-run", 2, "arc picked back up · alpha · in audit · a resume asked for it"),
      ]),
    ).toEqual([true, false]);
  });

  test("a pick-up inside the open turn folds the stop before the turn commits", () => {
    const stop = shellTurn("s1", "/arc-run", 1, stopReceipt("alpha"));
    const open = activeTurn({ turnKey: "L", isWake: false, withText: "go on", submitAt: 5 });
    const live: ActiveTurnSnapshot = {
      ...open,
      messages: [
        ...open.messages,
        {
          kind: "system_note",
          messageKey: "arc-note-live",
          createdAt: 6,
          text: "alpha: picked back up · a resume asked for it",
          command: "arc resume alpha",
          source: "arc",
        },
      ],
    };
    const before = buildRowLayout(snapshotWith({ transcript: [stop], activeTurn: open }));
    const after = buildRowLayout(snapshotWith({ transcript: [stop], activeTurn: live }));
    expect(before.slots[0].arcStopSuperseded).toBe(false);
    expect(after.slots[0].arcStopSuperseded).toBe(true);
  });

  test("a resume onto a working stage withdraws the stop's Resume offer mid-turn", () => {
    // The runner's line for a resume that found the stage's own session
    // mid-turn, in the exact command and sentence it writes
    // (`announce_pickup` with `ALREADY_WORKING` in tugcast's `arc_runner.rs`).
    // It lands inside the turn that is running, and the stalled stop before
    // that turn must stop offering Resume at once: the receipt reads only its
    // own row and this flag, so the flag is the whole of what withdraws it.
    const stop = shellTurn("s1", "/arc-run", 1, stopReceipt("alpha"));
    const parsed = parseArcReceipt(stopReceipt("alpha"));
    expect(parsed).not.toBeNull();
    const open = activeTurn({ turnKey: "L", isWake: false, withText: "go on", submitAt: 5 });
    const live: ActiveTurnSnapshot = {
      ...open,
      messages: [
        ...open.messages,
        {
          kind: "system_note",
          messageKey: "arc-note-live",
          createdAt: 6,
          text: "alpha: picked back up · its session is already working",
          command: "arc resume alpha",
          source: "arc",
        },
      ],
    };
    const before = buildRowLayout(snapshotWith({ transcript: [stop], activeTurn: open }));
    const after = buildRowLayout(snapshotWith({ transcript: [stop], activeTurn: live }));
    expect(shouldOfferResume(parsed!, before.slots[0].arcStopSuperseded)).toBe(true);
    expect(after.slots[0].arcStopSuperseded).toBe(true);
    expect(shouldOfferResume(parsed!, after.slots[0].arcStopSuperseded)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// A stop that landed while a turn ran, and what that turn went on to say
// ---------------------------------------------------------------------------

/**
 * The stop's row sits below the turn it landed in and the pick-up is seated
 * inside that turn, above it, so row order alone never answers the stop. Seen
 * on 2027-01-01: an arc resumed while its stage was still working kept a red
 * `Stopped` at the foot of the transcript, under the work it said had stopped.
 */
describe("an arc stop inside a turn that went on", () => {
  const ask = (arc: string): string =>
    `arc stopped · ${arc} · in implement — it met a decision that is yours to make, so it stopped rather than asking\nShould the cache key include the locale?`;

  const note = (at: number, command = "arc resume alpha") => ({
    kind: "system_note" as const,
    messageKey: `arc-note-${at}`,
    createdAt: at,
    text: "alpha: picked back up · its session is already working",
    command,
    source: "arc" as const,
  });

  /** The open turn, asked for at 5, with the notes given seated in it. */
  function open(...notes: ReturnType<typeof note>[]): ActiveTurnSnapshot {
    const turn = activeTurn({ turnKey: "L", isWake: false, withText: "go on", submitAt: 5 });
    return { ...turn, messages: [...turn.messages, ...notes] };
  }

  /** The same turn once it has ended. */
  function ended(...notes: ReturnType<typeof note>[]): TurnEntry {
    return turnEntry({
      turnKey: "L",
      msgId: "msg-L",
      messages: [{ ...userMessage({ turnKey: "L", text: "go on", submitAt: 5 }), createdAt: 5 }, ...notes],
    });
  }

  const stopAt = (at: number, output = stopReceipt("alpha")) => shellTurn(`stop-${at}`, "/arc-run", at, output);
  const kinds = (layout: ReturnType<typeof buildRowLayout>) => layout.slots.map((slot) => slot.cellKind);

  test("the row goes when the turn is picked back up, and stays gone when it ends", () => {
    const before = buildRowLayout(snapshotWith({ transcript: [stopAt(7)], activeTurn: open() }));
    expect(kinds(before)).toEqual(["user", "assistant", "shell"]);
    const after = buildRowLayout(snapshotWith({ transcript: [stopAt(7)], activeTurn: open(note(9)) }));
    expect(kinds(after)).toEqual(["user", "assistant"]);
    expect(after.totalRows).toBe(2);
    const committed = buildRowLayout(snapshotWith({ transcript: [ended(note(9)), stopAt(7)] }));
    expect(kinds(committed)).toEqual(["user", "assistant"]);
  });

  test("the rows after it keep their places, and a shell row its number", () => {
    const transcript = [
      ended(note(9)),
      stopAt(7),
      shellTurn("s2", "git status", 20, "clean"),
      turnEntry({ turnKey: "N", msgId: "msg-N", messages: [userMessage({ turnKey: "N", text: "next" })] }),
    ];
    const layout = buildRowLayout(snapshotWith({ transcript }));
    expect(kinds(layout)).toEqual(["user", "assistant", "shell", "user"]);
    expect(layout.turnStartRow).toEqual([0, 2, 2, 3]);
    expect(layout.turnRowCount).toEqual([2, 0, 1, 1]);
    expect(layout.slots[2].shellRowOrdinal).toBe(2);
    expect(userRowIndexForTurn(3, transcript)).toBe(3);
  });

  test("a stop after the pick-up is a new stop and stands", () => {
    const live = buildRowLayout(snapshotWith({ transcript: [stopAt(12)], activeTurn: open(note(9)) }));
    expect(live.slots[2]).toMatchObject({ cellKind: "shell", arcStopSuperseded: false });
    const committed = buildRowLayout(snapshotWith({ transcript: [ended(note(9)), stopAt(12)] }));
    expect(committed.slots[2]).toMatchObject({ cellKind: "shell", arcStopSuperseded: false });
  });

  test("a pick-up of another arc leaves the stop standing", () => {
    const layout = buildRowLayout(
      snapshotWith({ transcript: [stopAt(7)], activeTurn: open(note(9, "arc resume beta")) }),
    );
    expect(layout.slots[2]).toMatchObject({ cellKind: "shell", arcStopSuperseded: false });
  });

  test("an answered ask keeps its question, folded, and offers it no more", () => {
    const transcript = [stopAt(7, ask("alpha"))];
    const live = buildRowLayout(snapshotWith({ transcript, activeTurn: open(note(9)) }));
    expect(live.slots[2]).toMatchObject({ cellKind: "shell", arcStopSuperseded: true });
    expect(live.arcAskOffers.size).toBe(0);
    const committed = buildRowLayout(snapshotWith({ transcript: [ended(note(9)), ...transcript] }));
    expect(committed.slots[2]).toMatchObject({ cellKind: "shell", arcStopSuperseded: true });
    expect(committed.arcAskOffers.size).toBe(0);
  });

  test("an ask put after the pick-up, in the same turn, is offered at once", () => {
    const layout = buildRowLayout(
      snapshotWith({ transcript: [stopAt(12, ask("alpha"))], activeTurn: open(note(9)) }),
    );
    expect(layout.arcAskOffers.get("alpha")).toBe("stop-12");
  });

  test("an arc that ended in the turn folds its stop rather than dropping it", () => {
    const layout = buildRowLayout(
      snapshotWith({ transcript: [stopAt(7)], activeTurn: open(note(9, "arc discarded alpha")) }),
    );
    expect(layout.slots[2]).toMatchObject({ cellKind: "shell", arcStopSuperseded: true });
  });
});

// ---------------------------------------------------------------------------
// The receipt that offers an arc's question
// ---------------------------------------------------------------------------

/**
 * The walk's second product: per arc, the one stop receipt that still offers
 * the question dialog, named by its exchange id. It is what lets the card hold
 * itself while an arc's question is up and lets exactly one row mount the
 * dialog, so it must name the live ask and nothing else.
 */
describe("the receipt that offers an arc's question", () => {
  const ASK_HEADER = (arc: string): string =>
    `arc stopped · ${arc} · in implement — it met a decision that is yours to make, so it stopped rather than asking`;
  const askReceipt = (arc: string): string =>
    `${ASK_HEADER(arc)}\nShould the cache key include the locale?`;

  const offersOf = (transcript: TurnEntry[], active: ActiveTurnSnapshot | null = null) =>
    buildRowLayout(snapshotWith({ transcript, activeTurn: active })).arcAskOffers;

  test("an unanswered ask with its question is named by its exchange id", () => {
    expect([...offersOf([shellTurn("s1", "/arc-run", 1, askReceipt("alpha"))])]).toEqual([
      ["alpha", "s1"],
    ]);
  });

  test("an ask a later row answered offers nothing", () => {
    expect(
      offersOf([
        shellTurn("s1", "/arc-run", 1, askReceipt("alpha")),
        noteRowFor("s2", "arc resume alpha", 2),
      ]).size,
    ).toBe(0);
  });

  test("only the arc's last stop counts: a later plain stop leaves no ask", () => {
    expect(
      offersOf([
        shellTurn("s1", "/arc-run", 1, askReceipt("alpha")),
        shellTurn("s2", "/arc-run", 2, stopReceipt("alpha")),
      ]).size,
    ).toBe(0);
  });

  test("a later ask is named over an earlier one", () => {
    expect([
      ...offersOf([
        shellTurn("s1", "/arc-run", 1, askReceipt("alpha")),
        shellTurn("s2", "/arc-run", 2, askReceipt("alpha")),
      ]),
    ]).toEqual([["alpha", "s2"]]);
  });

  test("an ask whose question did not land, a plain stop and a terminal stop offer no dialog", () => {
    expect(
      offersOf([
        shellTurn("s1", "/arc-run", 1, ASK_HEADER("alpha")),
        shellTurn("s2", "/arc-run", 2, stopReceipt("beta")),
        shellTurn("s3", "/arc-run", 3, "arc stopped · gamma · in review — the arc was discarded\nthere is nothing to resume"),
      ]).size,
    ).toBe(0);
  });

  test("each arc is named on its own", () => {
    expect(
      new Map(
        offersOf([
          shellTurn("s1", "/arc-run", 1, askReceipt("alpha")),
          shellTurn("s2", "/arc-run", 2, askReceipt("beta")),
        ]),
      ),
    ).toEqual(
      new Map([
        ["alpha", "s1"],
        ["beta", "s2"],
      ]),
    );
  });

  test("a pick-up inside the open turn withdraws the ask before the turn commits", () => {
    const ask = shellTurn("s1", "/arc-run", 1, askReceipt("alpha"));
    const open = activeTurn({ turnKey: "L", isWake: false, withText: "go on", submitAt: 5 });
    const live: ActiveTurnSnapshot = {
      ...open,
      messages: [
        ...open.messages,
        {
          kind: "system_note",
          messageKey: "arc-note-live",
          createdAt: 6,
          text: "alpha: picked back up · a resume asked for it",
          command: "arc resume alpha",
          source: "arc",
        },
      ],
    };
    const before = buildRowLayout(snapshotWith({ transcript: [ask], activeTurn: open }));
    const after = buildRowLayout(snapshotWith({ transcript: [ask], activeTurn: live }));
    expect(before.arcAskOffers.get("alpha")).toBe("s1");
    expect(after.arcAskOffers.has("alpha")).toBe(false);
  });

  test("an open turn that answers nothing keeps the ask, and the data source reports it", () => {
    const ds = new SessionTranscriptDataSource(
      storeWith(snapshotWith({ transcript: [shellTurn("s1", "/arc-run", 1, askReceipt("alpha"))] })),
    );
    expect(ds.arcAskOffers().get("alpha")).toBe("s1");
    const open = activeTurn({ turnKey: "L", isWake: false, withText: "go on", submitAt: 5 });
    const transcript = [shellTurn("s1", "/arc-run", 1, askReceipt("alpha"))];
    const committedOnly = buildRowLayout(snapshotWith({ transcript }));
    const withOpen = buildRowLayout(snapshotWith({ transcript, activeTurn: open }));
    expect(withOpen.arcAskOffers).toEqual(committedOnly.arcAskOffers);
  });
});

/**
 * The card-level fact both readers read: the arc question the card holds
 * for, composed from the real walk's offers, the live arc model and the press
 * store. Each case is one way the card must NOT hold, beside the one it must.
 */
describe("the card's pending arc question", () => {
  const askReceipt = (arc: string): string =>
    `arc stopped · ${arc} · in implement — it met a decision that is yours to make, so it stopped rather than asking\nShould the cache key include the locale?`;
  const askedFact = (name: string, arc: { stopped?: string; done?: boolean } | null = { stopped: ARC_ASK_STOP_WORD }) =>
    ({ name, arc }) as unknown as ArcSessionFact;
  const noPress: ArcPressPending = () => false;
  const offersOf = (transcript: TurnEntry[]) =>
    buildRowLayout(snapshotWith({ transcript })).arcAskOffers;

  test("an offered ask on a live question names the arc and its receipt", () => {
    const offers = offersOf([shellTurn("s1", "/arc-run", 1, askReceipt("alpha"))]);
    expect(pendingArcQuestion(offers, askedFact("alpha"), noPress)).toEqual({
      arc: "alpha",
      exchangeId: "s1",
    });
  });

  test("a superseded ask holds nothing, even while the model still says asked", () => {
    const offers = offersOf([
      shellTurn("s1", "/arc-run", 1, askReceipt("alpha")),
      shellTurn("s2", "arc resume alpha", 2, "alpha: picked back up · a resume asked for it"),
    ]);
    expect(pendingArcQuestion(offers, askedFact("alpha"), noPress)).toBeNull();
  });

  test("an ask whose question did not land holds nothing: there is no dialog to answer", () => {
    const offers = offersOf([
      shellTurn(
        "s1",
        "/arc-run",
        1,
        "arc stopped · alpha · in implement — it met a decision that is yours to make, so it stopped rather than asking",
      ),
    ]);
    expect(pendingArcQuestion(offers, askedFact("alpha"), noPress)).toBeNull();
  });

  test("a terminal stop holds nothing", () => {
    const offers = offersOf([
      shellTurn("s1", "/arc-run", 1, "arc stopped · alpha · in review — the arc was discarded\nthere is nothing to resume"),
    ]);
    expect(pendingArcQuestion(offers, askedFact("alpha"), noPress)).toBeNull();
  });

  test("a live arc with no receipt row in this transcript holds nothing", () => {
    // A restarted app or a rotated session: the model still says asked, but
    // this card has nothing to answer it with, so its composer stays live.
    expect(pendingArcQuestion(offersOf([]), askedFact("alpha"), noPress)).toBeNull();
    expect(
      pendingArcQuestion(offersOf([shellTurn("s1", "/arc-run", 1, askReceipt("beta"))]), askedFact("alpha"), noPress),
    ).toBeNull();
  });

  test("a receipt the live model has moved past holds nothing", () => {
    const offers = offersOf([shellTurn("s1", "/arc-run", 1, askReceipt("alpha"))]);
    expect(pendingArcQuestion(offers, askedFact("alpha", {}), noPress)).toBeNull();
    expect(pendingArcQuestion(offers, askedFact("alpha", { stopped: ARC_ASK_STOP_WORD, done: true }), noPress)).toBeNull();
    expect(pendingArcQuestion(offers, null, noPress)).toBeNull();
  });

  test("a resume or keep press in flight lets go at once", () => {
    const offers = offersOf([shellTurn("s1", "/arc-run", 1, askReceipt("alpha"))]);
    for (const verb of ["resume", "keep"] as const) {
      const pressing: ArcPressPending = (arc, v) => arc === "alpha" && v === verb;
      expect(pendingArcQuestion(offers, askedFact("alpha"), pressing)).toBeNull();
    }
    const otherArc: ArcPressPending = (arc) => arc === "beta";
    expect(pendingArcQuestion(offers, askedFact("alpha"), otherArc)).not.toBeNull();
  });

  test("an answered receipt stays let go while the model still says asked", () => {
    // `arc_resume_ok` settles the press before the aggregate's next beat says
    // the arc moved; the hold must not come back in that gap.
    const offers = offersOf([shellTurn("s1", "/arc-run", 1, askReceipt("alpha"))]);
    expect(pendingArcQuestion(offers, askedFact("alpha"), noPress, "s1")).toBeNull();
    expect(pendingArcQuestion(offers, askedFact("alpha"), noPress, "s0")).not.toBeNull();
  });

  test("the answer latch holds an answer from its press until the model moves", () => {
    const beat = { exchangeId: "s1", live: true, resuming: false, refusalSeq: 0 };
    let latch = nextArcAnswerLatch(NO_ARC_ANSWER, beat);
    expect(latch.answered).toBeNull();
    latch = nextArcAnswerLatch(latch, { ...beat, resuming: true });
    expect(latch.answered).toBeNull();
    // Rendering the same beat again lands on the same latch.
    expect(nextArcAnswerLatch(latch, { ...beat, resuming: true })).toBe(latch);
    // The press settles; the model still reads the question.
    latch = nextArcAnswerLatch(latch, beat);
    expect(latch.answered).toBe("s1");
    expect(nextArcAnswerLatch(latch, beat)).toBe(latch);
    // The model moves: nothing left to remember.
    expect(nextArcAnswerLatch(latch, { ...beat, live: false })).toEqual(NO_ARC_ANSWER);
    expect(nextArcAnswerLatch(latch, { ...beat, exchangeId: null })).toEqual(NO_ARC_ANSWER);
  });

  test("a refused answer is not remembered, so the question comes back", () => {
    const beat = { exchangeId: "s1", live: true, resuming: false, refusalSeq: 3 };
    let latch = nextArcAnswerLatch(NO_ARC_ANSWER, { ...beat, resuming: true });
    latch = nextArcAnswerLatch(latch, { ...beat, refusalSeq: 4 });
    expect(latch.answered).toBeNull();
    expect(pendingArcQuestion(
      offersOf([shellTurn("s1", "/arc-run", 1, askReceipt("alpha"))]),
      askedFact("alpha"),
      noPress,
      latch.answered,
    )).not.toBeNull();
  });

  test("a later question on the same arc is offered past an earlier answer", () => {
    const beat = { exchangeId: "s1", live: true, resuming: false, refusalSeq: 0 };
    let latch = nextArcAnswerLatch(NO_ARC_ANSWER, { ...beat, resuming: true });
    latch = nextArcAnswerLatch(latch, beat);
    expect(latch.answered).toBe("s1");
    const offers = offersOf([shellTurn("s2", "/arc-run", 2, askReceipt("alpha"))]);
    expect(pendingArcQuestion(offers, askedFact("alpha"), noPress, latch.answered)).toEqual({
      arc: "alpha",
      exchangeId: "s2",
    });
  });

  test("the resume refusal seq reads only this arc's resume refusals", () => {
    expect(resumeRefusalSeq({ pending: [], refusals: {} }, "alpha")).toBe(0);
    expect(
      resumeRefusalSeq(
        {
          pending: [],
          refusals: {
            a: { arc: "alpha", verb: "resume", reason: "x", seq: 2 },
            b: { arc: "alpha", verb: "stop", reason: "x", seq: 9 },
            c: { arc: "beta", verb: "resume", reason: "x", seq: 7 },
            d: { arc: "alpha", verb: "resume", reason: "x", seq: 5 },
          },
        },
        "alpha",
      ),
    ).toBe(5);
  });

  test("two readings of one question are the same; any difference is not", () => {
    const q = { arc: "alpha", exchangeId: "s1" };
    expect(samePendingArcQuestion(q, { ...q })).toBe(true);
    expect(samePendingArcQuestion(null, null)).toBe(true);
    expect(samePendingArcQuestion(q, null)).toBe(false);
    expect(samePendingArcQuestion(q, { ...q, exchangeId: "s2" })).toBe(false);
  });
});

/** A between-turns arc note's quiet row, as `handleArcNote` ingests it. */
function noteRowFor(key: string, command: string, at: number): TurnEntry {
  return shellTurn(key, command, at, `${command.split(" ")[2]}: picked back up · a resume asked for it`);
}

// ---------------------------------------------------------------------------
// List and row versions — what the list view's memoized row wrapper keys on
// ---------------------------------------------------------------------------

describe("versions: a publish reconciles the rows it changed", () => {
  function liveSource(initial: CodeSessionSnapshot) {
    const holder = { snap: initial };
    const ds = new SessionTranscriptDataSource({
      getSnapshot: () => holder.snap,
      subscribe: () => () => {},
      streamingDocument: { get: () => undefined, observe: () => () => {} },
    } as unknown as CodeSessionStore);
    return { holder, ds };
  }

  function versions(ds: SessionTranscriptDataSource): unknown[] {
    const out: unknown[] = [];
    for (let i = 0; i < ds.numberOfItems(); i++) out.push(ds.rowVersion(i));
    return out;
  }

  test("a publish that adds one row moves one row version", () => {
    const transcript = [normalTurn("A", "one", "uno"), normalTurn("B", "two", "dos")];
    const active = activeTurn({ turnKey: "L", isWake: false, withText: "hi" });
    const { holder, ds } = liveSource(snapshotWith({ transcript, activeTurn: active }));
    const before = versions(ds);
    expect(before).toHaveLength(6);

    // A send queues behind the open turn: one ghost row joins the tail.
    // The snapshot object is new and the in-flight turn is the same.
    const queued = { turnKey: "Q", queuedAt: 10 } as unknown as QueuedSend;
    holder.snap = snapshotWith({ transcript, activeTurn: active, queuedSends: [queued] });
    const after = versions(ds);
    expect(after).toHaveLength(7);
    const moved = after.filter((v, i) => i >= before.length || v !== before[i]);
    expect(moved).toHaveLength(1);
    expect(ds.kindForIndex(6)).toBe("ghost");
  });

  test("a structural in-flight publish moves the in-flight rows and holds every committed row", () => {
    const transcript = [normalTurn("A", "one", "uno"), normalTurn("B", "two", "dos")];
    // One press for both publishes: a later one would condense the turns before it.
    const submitAt = Date.now() + 1;
    const { holder, ds } = liveSource(
      snapshotWith({ transcript, activeTurn: activeTurn({ turnKey: "L", isWake: false, submitAt }) }),
    );
    const before = versions(ds);
    holder.snap = snapshotWith({
      transcript,
      activeTurn: activeTurn({ turnKey: "L", isWake: false, withText: "grew", submitAt }),
    });
    const after = versions(ds);
    expect(after.slice(0, 4)).toEqual(before.slice(0, 4));
    for (let i = 0; i < 4; i++) expect(after[i]).toBe(before[i]);
    expect(after[4]).not.toBe(before[4]);
    expect(after[5]).not.toBe(before[5]);
  });

  test("the list version holds across a publish that moves no row field", () => {
    const transcript = [normalTurn("A", "one", "uno")];
    const first = snapshotWith({ transcript });
    const { holder, ds } = liveSource(first);
    const version = ds.getVersion();
    // A pending dialog, a phase mark, a cost tick: a new snapshot, no row field moved.
    holder.snap = { ...first, phase: "awaiting_approval", canSubmit: false };
    expect(ds.getVersion()).toBe(version);
    // A turn commits: the transcript moved, so the list version does.
    holder.snap = snapshotWith({ transcript: [...transcript, normalTurn("B", "two", "dos")] });
    expect(ds.getVersion()).not.toBe(version);
  });

  test("reading a row version twice in one snapshot returns the same token", () => {
    const { ds } = liveSource(snapshotWith({ transcript: [normalTurn("A", "one", "uno")] }));
    expect(ds.rowVersion(1)).toBe(ds.rowVersion(1));
  });
});

describe("a finished turn's work is condensed on the user's next press, and by nothing else", () => {
  type Sent = { at: number; by?: "user" | "wheel" };

  /** A turn that made one call and answered. With no `sent`, a wake opened it. */
  function worked(key: string, endedAt: number, sent?: Sent): TurnEntry {
    const opener =
      sent === undefined ? [] : [userMessage({ turnKey: key, text: "go", submitAt: sent.at, origin: sent.by })];
    return turnEntry({
      turnKey: key,
      msgId: `msg-${key}`,
      endedAt,
      messages: [
        ...opener,
        toolUseMessage({ msgId: key, blockIndex: 0, toolUseId: `call-${key}`, toolName: "Read", status: "done" }),
        assistantText({ msgId: key, blockIndex: 1, text: "done" }),
      ],
    });
  }

  /** Whether each committed turn's work is condensed, as a new store's card reads it. */
  function condensed(...args: Parameters<typeof snapshotWith>): (boolean | undefined)[] {
    const ds = new SessionTranscriptDataSource(storeWith(snapshotWith(...args)));
    return Array.from({ length: ds.numberOfItems() }, (_, i) => ds.rowAt(i))
      .filter((row) => row.kind === "assistant" && row.turn !== undefined)
      .map((row) => row.workCondensed);
  }

  const first = worked("A", 100, { at: 10 });

  test("a turn just finished stands open until a prompt is sent after it", () => {
    expect(condensed({ transcript: [first] })).toEqual([false]);
    const next = activeTurn({ turnKey: "B", isWake: false, submitAt: 200 });
    const sent = { ...next, messages: [userMessage({ turnKey: "B", text: "next", submitAt: 200 })] };
    expect(condensed({ transcript: [first], activeTurn: sent })).toEqual([true]);
    expect(condensed({ transcript: [first, worked("B", 300, { at: 200 })] })).toEqual([true, false]);
  });

  test("a prompt queued while the turn ran condenses nothing when it goes out, and the one after it does", () => {
    const queued = worked("B", 200, { at: 50 });
    expect(condensed({ transcript: [first, queued] })).toEqual([false, false]);
    expect(condensed({ transcript: [first, queued, worked("C", 400, { at: 300 })] })).toEqual([true, true, false]);
  });

  test("a prompt condenses the turns that had ended when it was pressed, waiting or not", () => {
    // B is a wheel's turn, still running when the user queues a prompt behind it.
    const running = activeTurn({ turnKey: "B", isWake: true, submitAt: 150 });
    const waiting = { turnKey: "Q", origin: "user", queuedAt: 180 } as unknown as QueuedSend;
    expect(condensed({ transcript: [first], activeTurn: running, queuedSends: [waiting] })).toEqual([true]);
    expect(condensed({ transcript: [first, worked("B", 200), worked("Q", 300, { at: 180 })] })).toEqual([
      true,
      false,
      false,
    ]);
    const wheels = { ...waiting, origin: "wheel" } as QueuedSend;
    expect(condensed({ transcript: [first], activeTurn: running, queuedSends: [wheels] })).toEqual([false]);
  });

  test("a wheel's turn and a wake condense nothing", () => {
    expect(condensed({ transcript: [first, worked("B", 300, { at: 200, by: "wheel" })] })).toEqual([false, false]);
    expect(condensed({ transcript: [first, worked("B", 300)] })).toEqual([false, false]);
  });

  test("a prompt pressed while the next one's turn runs leaves the turn both were waiting on", () => {
    // B was pressed while A ran, so its turn carries A's on. C is pressed while B's runs.
    const running = activeTurn({ turnKey: "B", isWake: false });
    const carriedOn = { ...running, messages: [userMessage({ turnKey: "B", text: "next", submitAt: 50 })] };
    const waiting = (key: string, queuedAt: number): QueuedSend =>
      ({ turnKey: key, origin: "user", queuedAt }) as unknown as QueuedSend;
    expect(condensed({ transcript: [first], queuedSends: [waiting("B", 50), waiting("C", 150)] })).toEqual([false]);
    expect(condensed({ transcript: [first], activeTurn: carriedOn, queuedSends: [waiting("C", 150)] })).toEqual([false]);
    const both = [first, worked("B", 200, { at: 50 })];
    expect(condensed({ transcript: both, queuedSends: [waiting("C", 150)] })).toEqual([false, false]);
    expect(condensed({ transcript: [...both, worked("C", 300, { at: 150 })] })).toEqual([false, false, false]);
    expect(condensed({ transcript: both, queuedSends: [waiting("D", 250)] })).toEqual([true, true]);
  });

  test("a turn that only answered settles as one that worked does", () => {
    const said = (key: string, at: number, endedAt: number): TurnEntry => {
      const messages = [
        userMessage({ turnKey: key, text: "go", submitAt: at }),
        assistantText({ msgId: key, blockIndex: 0, text: "done" }),
      ];
      return turnEntry({ turnKey: key, msgId: `msg-${key}`, endedAt, messages });
    };
    const settled = (transcript: TurnEntry[]): boolean[] => {
      const ds = new SessionTranscriptDataSource(storeWith(snapshotWith({ transcript })));
      ds.numberOfItems();
      return ds.sessionTurns().map((turn) => turn.settled);
    };
    expect(settled([said("A", 10, 100), said("B", 200, 300)])).toEqual([true, false]);
  });
});

// ---------------------------------------------------------------------------
// Persistent row ids
// ---------------------------------------------------------------------------

describe("persistentIdForIndex", () => {
  function refsTurn(turnKey: string): TurnEntry {
    return turnEntry({
      turnKey,
      msgId: `msg-${turnKey}`,
      origin: "refs",
      messages: [userMessage({ turnKey, text: "refs" })],
    });
  }

  test("every committed row kind gets a distinct `${msgId}#${ordinal}` id", () => {
    const snap = snapshotWith({
      transcript: [
        normalTurn("A", "one", "uno"),
        mergedTurn("M", "S"),
        shellTurn("H", "ls"),
        refsTurn("R"),
      ],
    });
    const ds = new SessionTranscriptDataSource(storeWith(snap));
    const ids = Array.from({ length: ds.numberOfItems() }, (_, i) => ds.persistentIdForIndex(i));
    expect(ids).toEqual([
      "msg-A#0",
      "msg-A#1",
      // The steered turn: user, assistant, user, assistant runs, each its own ordinal.
      "msg-M#0",
      "msg-M#1",
      "msg-M#2",
      "msg-M#3",
      "msg-H#0",
      "msg-R#0",
    ]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("a ghost row, an in-flight row and a turn with an empty msgId have none", () => {
    const empty = turnEntry({
      turnKey: "E",
      msgId: "",
      messages: [userMessage({ turnKey: "E", text: "x" }), assistantText({ msgId: "", blockIndex: 0, text: "y" })],
    });
    const snap = snapshotWith({
      transcript: [normalTurn("A", "one", "uno"), empty],
      activeTurn: activeTurn({ turnKey: "L", isWake: false, withText: "live", submitAt: 10 }),
      queuedSends: [{ turnKey: "Q", text: "queued", atoms: [], queuedAt: 20 } as unknown as QueuedSend],
    });
    const ds = new SessionTranscriptDataSource(storeWith(snap));
    const n = ds.numberOfItems();
    expect(ds.persistentIdForIndex(0)).toBe("msg-A#0");
    expect(ds.persistentIdForIndex(2)).toBeNull();
    expect(ds.persistentIdForIndex(3)).toBeNull();
    for (let i = 4; i < n; i += 1) expect(ds.persistentIdForIndex(i)).toBeNull();
    expect(ds.kindForIndex(n - 1)).toBe("ghost");
  });

  test("a replayed turn's id equals the live turn's, though its React key does not", () => {
    function commit(events: ReadonlyArray<CodeSessionEvent>): TurnEntry {
      let state = createInitialState(FIXTURE_IDS.TUG_SESSION_ID, "test", "new");
      const appended: AppendTranscriptEffect[] = [];
      for (const ev of events) {
        const r = reduce(state, ev);
        state = r.state;
        for (const e of r.effects) if (e.kind === "append-transcript") appended.push(e);
      }
      expect(appended).toHaveLength(1);
      return appended[0].entry;
    }
    const content = (msgId: string): CodeSessionEvent[] => [
      {
        type: "assistant_text",
        msg_id: msgId,
        block_index: 0,
        text: "answer",
        is_partial: false,
        rev: 0,
        seq: 0,
        status: "complete",
      },
      { type: "turn_complete", msg_id: msgId, result: "success", seq: 1 },
    ];
    const live = commit([
      { type: "send", text: "ask", atoms: [], content: [{ type: "text" as const, text: "ask" }], turnKey: "tk-live" },
      ...content("msg_01Real"),
    ]);
    const replayed = commit([
      { type: "replay_started" },
      { type: "add_user_message", text: "ask", atoms: [], turnKey: "tk-replay" },
      ...content("msg_01Real"),
    ]);

    const liveDs = new SessionTranscriptDataSource(storeWith(snapshotWith({ transcript: [live] })));
    const replayDs = new SessionTranscriptDataSource(storeWith(snapshotWith({ transcript: [replayed] })));
    expect(liveDs.numberOfItems()).toBe(replayDs.numberOfItems());
    for (let i = 0; i < liveDs.numberOfItems(); i += 1) {
      expect(replayDs.persistentIdForIndex(i)).toBe(liveDs.persistentIdForIndex(i));
      expect(replayDs.idForIndex(i)).not.toBe(liveDs.idForIndex(i));
    }
  });
});

// ---------------------------------------------------------------------------
// modalRowId: the row the list holds modal while a dialog waits
// ---------------------------------------------------------------------------

describe("modalRowId names the row holding the pending dialog", () => {
  test("nothing pending answers null", () => {
    const ds = new SessionTranscriptDataSource(
      storeWith(snapshotWith({ activeTurn: activeTurn({ turnKey: "T", isWake: false, withText: "hi" }) })),
    );
    expect(ds.modalRowId(null)).toBeNull();
  });

  test("a permission waiting in the live turn names its last assistant row", () => {
    const snap = {
      ...snapshotWith({
        transcript: [normalTurn("A", "earlier", "done")],
        activeTurn: activeTurn({ turnKey: "T", isWake: false, withText: "hi" }),
      }),
      pendingApproval: { request_id: "r1" },
    } as unknown as CodeSessionSnapshot;
    const ds = new SessionTranscriptDataSource(storeWith(snap));
    expect(ds.modalRowId(null)).toBe("T-assistant");
  });

  test("an arc's question names the stop receipt's row", () => {
    const ds = new SessionTranscriptDataSource(
      storeWith(
        snapshotWith({
          transcript: [normalTurn("A", "earlier", "done"), shellTurn("s1", "/arc-run", 1)],
        }),
      ),
    );
    const index = ds.numberOfItems() - 1;
    expect(ds.modalRowId("s1")).toBe(ds.idForIndex(index));
  });

  test("an ask held outside the transcript names no row, so every row dims", () => {
    const snap = {
      ...snapshotWith({ transcript: [normalTurn("A", "earlier", "done")] }),
      pendingAsk: { requestId: "q1" },
    } as unknown as CodeSessionSnapshot;
    const ds = new SessionTranscriptDataSource(storeWith(snap));
    const ids = Array.from({ length: ds.numberOfItems() }, (_, i) => ds.idForIndex(i));
    expect(ds.modalRowId(null)).toBe(MODAL_OUTSIDE_ROW_ID);
    expect(ids).not.toContain(MODAL_OUTSIDE_ROW_ID);
  });
});
