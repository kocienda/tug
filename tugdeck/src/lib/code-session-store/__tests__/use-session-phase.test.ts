/**
 * The doubt rule, and the fold that carries it.
 *
 * `useSessionPhase` walks session → card → services → snapshot, and that walk
 * only exists in a running app; the picker row for a closed session is covered
 * by an app-test. What IS a decision rather than plumbing is what the hook
 * answers when the walk comes up empty, and that lives in
 * `sessionPhaseFromSnapshot`, which is pure — and, beside it, which arc row in
 * the changes feed makes a card's join offer stand (`joinOfferStands`).
 *
 * One leg of the walk IS checkable here: a card this page holds no services
 * for answers from the phase reported for it — a body's `card.facts` in the
 * shell, the shell's arrangement mirrored into `cardActivityElsewhere` in a
 * body page — and reads idle only when neither has one ([B06]).
 */

import { afterEach, describe, expect, test } from "bun:test";

import type { TugProgressIndicatorPhaseVisual } from "@/components/tugways/tug-progress-indicator";
import type { JobItem } from "../select-jobs";
import type { ArcChangesetEntry } from "@/lib/changeset-types";
import {
  SESSION_PHASE_LABELS,
  sessionSessionPhaseVisual,
  type SessionPhaseKey,
} from "../session-phase-visual";
import {
  joinOfferStands,
  joinOfferBase,
  reportedPhaseOf,
  sessionPhaseFromSnapshot,
  sessionPhaseNow,
  wheelDrives,
  withTurnEndUnseen,
  withWheelDriving,
  type SessionPhaseSource,
} from "../use-session-phase";
import { cardSessionBindingStore } from "@/lib/card-session-binding-store";
import { cardActivityElsewhere } from "@/lib/card-activity-elsewhere";
import { cardFacts } from "@/bus/declarations/card";
import { createTestBus, type TestBus } from "@/bus/test-bus";

function snapshot(over: Partial<SessionPhaseSource> = {}): SessionPhaseSource {
  return {
    phase: "idle",
    transportState: "online",
    interruptInFlight: false,
    stopStalled: false,
    compacting: false,
    streamStalled: false,
    apiRetry: null,
    jobs: [],
    pendingAsk: null,
    ...over,
  };
}

describe("sessionPhaseFromSnapshot — an unanswered stop reads from a list", () => {
  test("reads stop_stalled rather than the turn phase underneath it", () => {
    expect(
      sessionPhaseFromSnapshot(
        snapshot({ phase: "streaming", stopStalled: true }),
      ),
    ).toBe("stop_stalled");
  });
});

let bus: TestBus | null = null;
afterEach(() => {
  cardActivityElsewhere._reset();
  bus?.dispose();
  bus = null;
  cardSessionBindingStore.clearAll();
});

describe("unknown liveness reads idle, never danger", () => {
  test("a card with no services answers from what was reported for it, and idle when nothing was", async () => {
    bus = createTestBus();
    bus.install(bus.shell());
    const body = bus.body("c-mirrored", "session");
    await bus.flush();
    expect(reportedPhaseOf("c-unreported")).toBe("idle");
    cardActivityElsewhere.set("c-mirrored", "tool_work");
    expect(reportedPhaseOf("c-mirrored")).toBe("tool_work");
    // What the card's own body told this page outranks what another page relayed.
    cardFacts.on(body.bus).set({
      title: "",
      masthead: null,
      activity: "streaming",
      identity: null,
      titleBar: null,
      canInterrupt: true,
      compacted: false,
      directories: [],
      dormant: false,
    });
    await bus.flush();
    expect(reportedPhaseOf("c-mirrored")).toBe("streaming");
  });

  test("a session bound to a card this page has no store for reads the mirrored phase", () => {
    cardSessionBindingStore.setBinding("c-elsewhere", {
      tugSessionId: "tug-elsewhere",
      lineId: "line-elsewhere",
      workspaceKey: "wk",
      projectDir: "/p",
      sessionMode: "resume",
    });
    expect(sessionPhaseNow("tug-elsewhere"), "a bound card nobody reported is doubt").toBe("idle");
    cardActivityElsewhere.set("c-elsewhere", "awaiting_approval");
    expect(sessionPhaseNow("tug-elsewhere")).toBe("awaiting_approval");
    cardActivityElsewhere.set("c-elsewhere", null);
    expect(sessionPhaseNow("tug-elsewhere"), "forgotten is doubt again").toBe("idle");
    expect(sessionPhaseNow("tug-unbound"), "no card at all is still idle").toBe("idle");
  });

  test("no snapshot — no card, or services not yet constructed — is idle", () => {
    expect(sessionPhaseFromSnapshot(null)).toBe("idle");
  });

  test("idle is not the danger role, which is what makes the fallback safe", () => {
    // The two halves of the decision have to be checked together: answering
    // `idle` would buy nothing if `idle` painted red, and this is the mapping
    // the retired offline fallback went through to get there.
    expect(sessionSessionPhaseVisual("idle").tone).not.toBe("danger");
    expect(sessionSessionPhaseVisual("offline").tone).toBe("danger");
  });

  test("a card whose transport is genuinely offline still reads danger", () => {
    // Doubt is not failure, but failure is still failure: a session with a live
    // card and a dead wire has something real to report.
    expect(
      sessionPhaseFromSnapshot(snapshot({ transportState: "offline" })),
    ).toBe("offline");
  });
});

describe("the fold reports what the snapshot holds", () => {
  test("a quiet session is idle", () => {
    expect(sessionPhaseFromSnapshot(snapshot())).toBe("idle");
  });

  test("agents running with no turn in flight is background, not idle", () => {
    const job: JobItem = {
      jobId: "j1",
      source: "claude",
      kind: "agent",
      toolUseId: "t1",
      description: "auditing the theme tokens",
      status: "running",
      startedAtMs: 0,
      endedAtMs: null,
    };
    expect(
      sessionPhaseFromSnapshot(snapshot({ phase: "idle", jobs: [job] })),
    ).toBe("background");
  });

  test("a turn in flight reports its own phase", () => {
    expect(sessionPhaseFromSnapshot(snapshot({ phase: "streaming" }))).toBe(
      "streaming",
    );
  });
});

function arcRow(over: Partial<ArcChangesetEntry> = {}): ArcChangesetEntry {
  return {
    kind: "arc",
    owner_id: "tugarc/ready#a1",
    display_name: "ready",
    files: [],
    ...over,
  } as ArcChangesetEntry;
}

describe("joinOfferStands — the offer-stands fact", () => {
  const offer = {
    request_id: "ready:base1:head1",
    base_sha: "base1",
    arc_head: "head1",
    work_id: "ready:1:00000001",
  };

  test("an arc row carrying an offer stands", () => {
    expect(
      joinOfferStands("tugarc/ready#a1", [
        arcRow({ join: { phase: "resolved", offer } }),
      ]),
    ).toBe(true);
  });

  test("the same arc with no offer does not — a working arc is not ready", () => {
    expect(
      joinOfferStands("tugarc/ready#a1", [arcRow({ join: { phase: "resolved" } })]),
    ).toBe(false);
  });

  test("an arc with no join block at all does not", () => {
    expect(joinOfferStands("tugarc/ready#a1", [arcRow()])).toBe(false);
  });

  test("a card mated to no arc never reads ready", () => {
    expect(
      joinOfferStands(null, [arcRow({ join: { phase: "resolved", offer } })]),
    ).toBe(false);
  });

  test("another arc's standing offer is not this card's", () => {
    expect(
      joinOfferStands("tugarc/mine#b2", [
        arcRow({ join: { phase: "resolved", offer } }),
      ]),
    ).toBe(false);
  });

  test("an empty feed reads quiet rather than unknown", () => {
    expect(joinOfferStands("tugarc/ready#a1", [])).toBe(false);
  });
});

describe("the fold folds the offer in", () => {
  test("a quiet session whose arc has finished reads ready, not idle", () => {
    expect(sessionPhaseFromSnapshot(snapshot(), true)).toBe("ready");
  });

  test("omitted makes no Ready claim — a replayed row has no register to read", () => {
    expect(sessionPhaseFromSnapshot(snapshot())).toBe("idle");
  });

  test("a turn in flight keeps its own phase over a standing offer", () => {
    expect(sessionPhaseFromSnapshot(snapshot({ phase: "streaming" }), true)).toBe(
      "streaming",
    );
  });

  test("no snapshot still reads idle, offer or not", () => {
    expect(sessionPhaseFromSnapshot(null, true)).toBe("idle");
  });
});

describe("the fold folds the unread mark in", () => {
  test("a quiet session whose answer the user has not seen reads done", () => {
    expect(sessionPhaseFromSnapshot(snapshot(), false, true)).toBe("done");
  });

  test("a standing join offer outranks it", () => {
    expect(sessionPhaseFromSnapshot(snapshot(), true, true)).toBe("ready");
  });

  test("a turn in flight keeps its own phase — the mark waits", () => {
    expect(sessionPhaseFromSnapshot(snapshot({ phase: "streaming" }), false, true)).toBe(
      "streaming",
    );
  });

  test("a session with no store here still reads done from its ledger row", () => {
    expect(sessionPhaseFromSnapshot(null, false, true)).toBe("done");
    expect(sessionPhaseFromSnapshot(null, false, false)).toBe("idle");
  });
});

describe("withTurnEndUnseen — the mark on a key computed without it", () => {
  test("promotes idle alone", () => {
    expect(withTurnEndUnseen("idle", true)).toBe("done");
  });

  test("a session still running in the background is not done", () => {
    expect(withTurnEndUnseen("background", true)).toBe("background");
  });

  test("leaves every louder key where it is", () => {
    for (const key of ["ready", "streaming", "tool_work", "awaiting_approval", "offline", "errored"] as const) {
      expect(withTurnEndUnseen(key, true)).toBe(key);
    }
  });

  test("a spent mark moves nothing", () => {
    expect(withTurnEndUnseen("idle", false)).toBe("idle");
    expect(withTurnEndUnseen("background", false)).toBe("background");
  });
});

describe("wheelDrives — the Wheel is still walking the arc", () => {
  test("a rotated stage, neither done nor stopped, is a live walk", () => {
    expect(wheelDrives({ stage: "working", arc: { stage: "implement" } })).toBe(true);
  });

  test("each way the Wheel hands the session back ends it", () => {
    expect(wheelDrives({ stage: "working", arc: { stage: "implement", done: true } })).toBe(false);
    expect(wheelDrives({ stage: "working", arc: { stage: "implement", stopped: "refused" } })).toBe(false);
    expect(wheelDrives({ stage: "audited", arc: { stage: "audit" } })).toBe(false);
  });

  test("a hand-driven arc, or no arc, is never driven", () => {
    expect(wheelDrives({ stage: "working", arc: null })).toBe(false);
    expect(wheelDrives({ stage: "working", arc: {} })).toBe(false);
    expect(wheelDrives(null)).toBe(false);
  });
});

describe("the fold folds the Wheel's walk in", () => {
  test("the quiet between two steps reads wheel, over the unread mark", () => {
    expect(sessionPhaseFromSnapshot(snapshot(), false, true, true)).toBe("wheel");
    expect(sessionPhaseFromSnapshot(null, false, true, true)).toBe("wheel");
  });

  test("withWheelDriving promotes idle and done alone", () => {
    expect(withWheelDriving("idle", true)).toBe("wheel");
    expect(withWheelDriving("done", true)).toBe("wheel");
    for (const key of ["ready", "background", "streaming", "awaiting_approval", "offline", "errored"] as const) {
      expect(withWheelDriving(key, true)).toBe(key);
    }
    expect(withWheelDriving("idle", false)).toBe("idle");
  });

  test("a reported key folds the walk before the mark", () => {
    expect(withTurnEndUnseen(withWheelDriving("idle", true), true)).toBe("wheel");
    expect(withTurnEndUnseen(withWheelDriving("idle", false), true)).toBe("done");
  });
});

describe("joinOfferBase — what stands, and where it lands", () => {
  const offer = {
    request_id: "ready:base1:head1",
    base_sha: "base1",
    arc_head: "head1",
    work_id: "ready:1:00000001",
  };
  const standing = [
    arcRow({ base: "main", join: { phase: "resolved", offer } }),
  ];

  test("the base is the branch the offer would land on", () => {
    expect(joinOfferBase("tugarc/ready#a1", standing)).toBe("main");
  });

  test("no offer, no base — an arc still being worked names nothing", () => {
    expect(
      joinOfferBase("tugarc/ready#a1", [
        arcRow({ base: "main", join: { phase: "resolved" } }),
      ]),
    ).toBe(null);
  });

  test("both readings agree about whether an offer stands", () => {
    // The beat's sentence and the dot's key are two surfaces of one fact; a
    // row where they could disagree is the bug.
    for (const arcs of [standing, [arcRow({ base: "main" })], []]) {
      const stands = joinOfferStands("tugarc/ready#a1", arcs);
      expect(joinOfferBase("tugarc/ready#a1", arcs) !== null).toBe(stands);
    }
  });
});

/**
 * The phase → visual triple mapping, which is what `useSessionPhaseVisual`
 * hands the dot.
 *
 * Asserted over `sessionSessionPhaseVisual` directly rather than through the
 * hook: the mapping is the decision, the hook is the walk, and the walk needs
 * a React runtime and a live card to say anything at all.
 */
describe("the visual triple a working session holds still on", () => {
  /**
   * The six keys the deck flips between while a session works. Every flip
   * among them must write nothing to the DOM, which is only true if they all
   * map to one triple BY VALUE.
   */
  const WORKING_KEYS: readonly SessionPhaseKey[] = [
    "streaming",
    "tool_work",
    "submitting",
    "awaiting_first_token",
    "replaying",
    "waking",
  ];

  test("all six map to the same triple by value", () => {
    const expected: TugProgressIndicatorPhaseVisual = {
      tone: "action",
      state: "running",
    };
    for (const key of WORKING_KEYS) {
      expect(sessionSessionPhaseVisual(key), `${key} differs`).toEqual(
        expected,
      );
    }
    // And no `shape`: the indicator's default is `dot`, and a key that named
    // one here would put a diamond on an ordinary working session.
    for (const key of WORKING_KEYS) {
      expect(sessionSessionPhaseVisual(key).shape).toBeUndefined();
    }
  });

  test("the neighbours that must NOT collapse into them still differ", () => {
    // If these matched, a session crossing into them would also write
    // nothing — and the whole point of those keys is that they look
    // different. The zero-mutation property is only worth having if it is
    // zero for the states that are visually identical and non-zero for the
    // states that are not.
    const working = sessionSessionPhaseVisual("streaming");
    for (const key of ["idle", "background", "ready", "offline"] as const) {
      expect(sessionSessionPhaseVisual(key), `${key} collapsed`).not.toEqual(
        working,
      );
    }
  });

  test("every phase key yields a role and a state", () => {
    for (const key of Object.keys(SESSION_PHASE_LABELS) as SessionPhaseKey[]) {
      const visual = sessionSessionPhaseVisual(key);
      expect(visual.tone, `${key} has no tone`).toBeDefined();
      expect(visual.state, `${key} has no state`).toBeDefined();
    }
  });

  test("shape is returned for background alone", () => {
    const withShape = (Object.keys(SESSION_PHASE_LABELS) as SessionPhaseKey[])
      .filter((key) => sessionSessionPhaseVisual(key).shape !== undefined);
    expect(withShape).toEqual(["background"]);
  });
});
