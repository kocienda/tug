/**
 * Unit tests for the session-notify rule (`notifyEventFor`) and its watcher
 * (`installSessionNotify`): when the shell asks the host to bounce the dock
 * or post a notification for a session card.
 */

import { describe, expect, it } from "bun:test";

import {
  checksCardFor,
  checksEventFor,
  checksStateOf,
  installChecksNotify,
  installSessionNotify,
  notifyEventFor,
  type ChecksNotifySources,
  type SessionNotifyPost,
  type SessionNotifySources,
} from "@/lib/session-notify";
import {
  DEFAULT_DOCK_BOUNCE,
  SESSION_NOTIFY_BANNER_KEYS,
  SESSION_NOTIFY_BOUNCE_KEYS,
  SESSION_NOTIFY_ROWS,
  parseDockBounce,
  parseNotifyBanner,
  type DockBounce,
  type SessionNotifyEvent,
} from "@/settings-api";
import {
  EMPTY_LOOKOUT_SNAPSHOT,
  type CheckOutcome,
  type LookoutMode,
  type LookoutPr,
  type LookoutSnapshot,
} from "@/lib/lookout-store";
import { LOOKOUT_CARD_ID } from "@/lib/lookout-card-id";

describe("notifyEventFor", () => {
  it("treats a card's first reading as a baseline, whatever it says", () => {
    expect(notifyEventFor(null, "idle")).toBeNull();
    expect(notifyEventFor(null, "awaiting_approval")).toBeNull();
    expect(notifyEventFor(null, "done")).toBeNull();
  });

  it("calls a live turn falling to rest a completion", () => {
    for (const live of ["submitting", "awaiting_first_token", "streaming", "tool_work", "waking"]) {
      for (const rest of ["idle", "done", "ready"]) {
        expect(notifyEventFor(live, rest)).toBe("complete");
      }
    }
  });

  it("calls a dialog raised inside a live turn a request for input", () => {
    expect(notifyEventFor("tool_work", "awaiting_approval")).toBe("input");
    expect(notifyEventFor("streaming", "awaiting_approval")).toBe("input");
  });

  it("calls a turn that ends straight from a dialog a completion", () => {
    expect(notifyEventFor("awaiting_approval", "idle")).toBe("complete");
  });

  it("says nothing for an interrupt, which the user asked for", () => {
    expect(notifyEventFor("streaming", "interrupting")).toBeNull();
    expect(notifyEventFor("interrupting", "idle")).toBeNull();
  });

  it("says nothing for a replay settling or a wire coming back", () => {
    expect(notifyEventFor("replaying", "idle")).toBeNull();
    expect(notifyEventFor("restoring", "awaiting_approval")).toBeNull();
    expect(notifyEventFor("offline", "idle")).toBeNull();
  });

  it("says nothing for a step of an arc the Wheel walks, and completes when it hands back", () => {
    expect(notifyEventFor("tool_work", "wheel")).toBeNull();
    expect(notifyEventFor("wheel", "submitting")).toBeNull();
    for (const rest of ["idle", "done", "ready"]) {
      expect(notifyEventFor("wheel", rest)).toBe("complete");
    }
    expect(notifyEventFor("wheel", "awaiting_approval")).toBe("input");
  });

  it("says nothing for a turn that hands its work to the background or errors", () => {
    expect(notifyEventFor("tool_work", "background")).toBeNull();
    expect(notifyEventFor("streaming", "errored")).toBeNull();
  });

  it("says nothing for a key that did not move", () => {
    expect(notifyEventFor("streaming", "streaming")).toBeNull();
  });
});

describe("parseDockBounce / parseNotifyBanner", () => {
  it("reads the three bounce choices and defaults anything else", () => {
    expect(parseDockBounce({ kind: "string", value: "continued" })).toBe("continued");
    expect(parseDockBounce({ kind: "string", value: "never" })).toBe("never");
    expect(parseDockBounce({ kind: "string", value: "twice" })).toBe(DEFAULT_DOCK_BOUNCE);
    expect(parseDockBounce(undefined)).toBe(DEFAULT_DOCK_BOUNCE);
  });

  it("reads the notification switch as off unless it is a true bool", () => {
    expect(parseNotifyBanner({ kind: "bool", value: true })).toBe(true);
    expect(parseNotifyBanner({ kind: "bool", value: false })).toBe(false);
    expect(parseNotifyBanner({ kind: "string", value: "true" })).toBe(false);
    expect(parseNotifyBanner(undefined)).toBe(false);
  });
});

/** A deck of cards whose phases the test moves by hand. */
function fakeDeck(settings: Partial<Record<SessionNotifyEvent, { bounce: DockBounce; notification: boolean }>>) {
  const phases = new Map<string, string>();
  const listeners = new Set<() => void>();
  const posts: SessionNotifyPost[] = [];
  const sources: SessionNotifySources = {
    cardIds: () => phases.keys(),
    phaseOf: (cardId) => phases.get(cardId) ?? "idle",
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    settingsFor: (event) => settings[event] ?? { bounce: "never", notification: false },
    describe: (cardId, event) => ({ title: event, body: cardId }),
    post: (note) => posts.push(note),
  };
  const set = (cardId: string, phase: string | null): void => {
    if (phase === null) phases.delete(cardId);
    else phases.set(cardId, phase);
    for (const listener of listeners) listener();
  };
  return { sources, set, posts, listeners };
}

describe("installSessionNotify", () => {
  const both = {
    complete: { bounce: "once" as DockBounce, notification: false },
    input: { bounce: "continued" as DockBounce, notification: true },
  };

  it("posts nothing for the phases standing when it is installed", () => {
    const deck = fakeDeck(both);
    deck.set("a", "awaiting_approval");
    deck.set("b", "done");
    installSessionNotify(deck.sources);
    expect(deck.posts).toEqual([]);
  });

  it("posts each event once, with the settings for that event", () => {
    const deck = fakeDeck(both);
    deck.set("a", "idle");
    installSessionNotify(deck.sources);
    deck.set("a", "streaming");
    deck.set("a", "awaiting_approval");
    deck.set("a", "awaiting_approval");
    deck.set("a", "tool_work");
    deck.set("a", "idle");
    expect(deck.posts).toEqual([
      { event: "input", bounce: "continued", notification: true, cardId: "a", title: "input", body: "a" },
      { event: "complete", bounce: "once", notification: false, cardId: "a", title: "complete", body: "a" },
    ]);
  });

  it("posts one completion for a whole walk of the Wheel, not one per step", () => {
    const deck = fakeDeck(both);
    deck.set("a", "idle");
    installSessionNotify(deck.sources);
    for (let step = 0; step < 3; step += 1) {
      deck.set("a", "submitting");
      deck.set("a", "tool_work");
      deck.set("a", "wheel");
    }
    expect(deck.posts).toEqual([]);
    deck.set("a", "done");
    expect(deck.posts).toEqual([
      { event: "complete", bounce: "once", notification: false, cardId: "a", title: "complete", body: "a" },
    ]);
  });

  it("posts nothing for an event set to Never with no notification", () => {
    const deck = fakeDeck({ ...both, complete: { bounce: "never", notification: false } });
    deck.set("a", "streaming");
    installSessionNotify(deck.sources);
    deck.set("a", "idle");
    expect(deck.posts).toEqual([]);
  });

  it("forgets a card that leaves, so one that comes back starts from a baseline", () => {
    const deck = fakeDeck(both);
    deck.set("a", "streaming");
    installSessionNotify(deck.sources);
    deck.set("a", null);
    deck.set("a", "idle");
    expect(deck.posts).toEqual([]);
  });

  it("stops listening when released", () => {
    const deck = fakeDeck(both);
    const release = installSessionNotify(deck.sources);
    expect(deck.listeners.size).toBe(1);
    release();
    expect(deck.listeners.size).toBe(0);
  });
});

// ── The checks moment ──────────────────────────────────────────────────────

function pr(number: number, outcomes: CheckOutcome[], over: Partial<LookoutPr> = {}): LookoutPr {
  return {
    repo: "octo/tug",
    number,
    title: `PR ${number}`,
    url: `https://github.com/octo/tug/pull/${number}`,
    isDraft: false,
    headRef: `branch-${number}`,
    headOid: "abc",
    baseRef: "main",
    mergeable: "MERGEABLE",
    reviewDecision: null,
    updatedAt: "2026-12-19T10:00:00Z",
    checksState: null,
    checks: outcomes.map((outcome, i) => ({
      name: `check-${i}`,
      workflow: null,
      outcome,
      jobId: i + 1,
      runId: 1,
      url: null,
    })),
    projects: [],
    session: null,
    listenError: null,
    checksHidden: 0,
    ...over,
  };
}

describe("checksStateOf", () => {
  it("reads a failure first, then a running check, else a pass", () => {
    expect(checksStateOf([])).toBe("none");
    expect(checksStateOf(pr(1, ["passed", "failed", "pending"]).checks)).toBe("failed");
    expect(checksStateOf(pr(1, ["passed", "pending"]).checks)).toBe("pending");
    expect(checksStateOf(pr(1, ["passed", "skipped", "cancelled", "neutral"]).checks)).toBe("passed");
  });
});

describe("checksEventFor", () => {
  it("treats a PR's first reading as a baseline, whatever it says", () => {
    expect(checksEventFor(null, "failed")).toBeNull();
    expect(checksEventFor(null, "passed")).toBeNull();
    expect(checksEventFor(null, "pending")).toBeNull();
  });

  it("calls a PR seen running that passes or fails a finish", () => {
    expect(checksEventFor("pending", "passed")).toBe("passed");
    expect(checksEventFor("pending", "failed")).toBe("failed");
  });

  it("says nothing for a PR that was not seen running", () => {
    expect(checksEventFor("failed", "passed")).toBeNull();
    expect(checksEventFor("passed", "failed")).toBeNull();
    expect(checksEventFor("none", "passed")).toBeNull();
    expect(checksEventFor("pending", "none")).toBeNull();
  });
});

describe("checksCardFor", () => {
  const session = { sessionId: "s1", lineId: "l1", callsign: null, name: null, via: "created" as const };

  it("opens the card on the PR's line, else its session's card, else Lookout", () => {
    expect(checksCardFor(pr(1, [], { session }), () => "card-line", () => "card-session")).toBe("card-line");
    expect(checksCardFor(pr(1, [], { session }), () => null, () => "card-session")).toBe("card-session");
    expect(checksCardFor(pr(1, [], { session }), () => null, () => null)).toBe(LOOKOUT_CARD_ID);
    expect(checksCardFor(pr(1, []), () => "card-line", () => "card-session")).toBe(LOOKOUT_CARD_ID);
  });
});

/** A Lookout whose readings the test hands it by hand. */
function fakeLookout(settings: { bounce: DockBounce; notification: boolean }) {
  let snapshot: LookoutSnapshot = EMPTY_LOOKOUT_SNAPSHOT;
  const listeners = new Set<() => void>();
  const posts: SessionNotifyPost[] = [];
  const sources: ChecksNotifySources = {
    snapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    settings: () => settings,
    cardFor: (p) => `card-${p.number}`,
    post: (note) => posts.push(note),
  };
  const read = (prs: LookoutPr[], mode: LookoutMode | null = "live"): void => {
    snapshot = { ...EMPTY_LOOKOUT_SNAPSHOT, received: true, mode, prs };
    for (const listener of listeners) listener();
  };
  return { sources, read, posts, listeners };
}

describe("installChecksNotify", () => {
  const once = { bounce: "once" as DockBounce, notification: true };

  it("posts nothing for the checks standing when Lookout first reads", () => {
    const lookout = fakeLookout(once);
    installChecksNotify(lookout.sources);
    lookout.read([pr(1, ["failed"]), pr(2, ["passed"]), pr(3, ["pending"])]);
    expect(lookout.posts).toEqual([]);
  });

  it("posts once when a PR seen running fails, and once when one passes", () => {
    const lookout = fakeLookout(once);
    installChecksNotify(lookout.sources);
    lookout.read([pr(1, ["pending"]), pr(2, ["pending", "passed"])]);
    lookout.read([pr(1, ["failed"]), pr(2, ["pending", "passed"])]);
    lookout.read([pr(1, ["failed"]), pr(2, ["passed", "passed"])]);
    lookout.read([pr(1, ["failed"]), pr(2, ["passed", "passed"])]);
    expect(lookout.posts).toEqual([
      {
        event: "checks",
        bounce: "once",
        notification: true,
        cardId: "card-1",
        title: "Checks failed",
        body: "octo/tug#1, “PR 1”",
      },
      {
        event: "checks",
        bounce: "once",
        notification: true,
        cardId: "card-2",
        title: "Checks passed",
        body: "octo/tug#2, “PR 2”",
      },
    ]);
  });

  it("posts again when a new push runs the checks again", () => {
    const lookout = fakeLookout(once);
    installChecksNotify(lookout.sources);
    lookout.read([pr(1, ["pending"])]);
    lookout.read([pr(1, ["failed"])]);
    lookout.read([pr(1, ["pending"])]);
    lookout.read([pr(1, ["passed"])]);
    expect(lookout.posts.map((p) => p.title)).toEqual(["Checks failed", "Checks passed"]);
  });

  it("posts in Live and every 60 s, never in Manual", () => {
    for (const mode of ["live", "timer"] as const) {
      const lookout = fakeLookout(once);
      installChecksNotify(lookout.sources);
      lookout.read([pr(1, ["pending"])], mode);
      lookout.read([pr(1, ["passed"])], mode);
      expect(lookout.posts.length).toBe(1);
    }
    const manual = fakeLookout(once);
    installChecksNotify(manual.sources);
    manual.read([pr(1, ["pending"])], "manual");
    manual.read([pr(1, ["passed"])], "manual");
    expect(manual.posts).toEqual([]);
  });

  it("forgets a PR that closes, so its return is a fresh baseline", () => {
    const lookout = fakeLookout(once);
    installChecksNotify(lookout.sources);
    lookout.read([pr(1, ["pending"])]);
    lookout.read([]);
    lookout.read([pr(1, ["failed"])]);
    expect(lookout.posts).toEqual([]);
  });

  it("posts nothing when the user asked for neither a bounce nor a notification", () => {
    const lookout = fakeLookout({ bounce: "never", notification: false });
    installChecksNotify(lookout.sources);
    lookout.read([pr(1, ["pending"])]);
    lookout.read([pr(1, ["failed"])]);
    expect(lookout.posts).toEqual([]);
  });

  it("returns a release that unsubscribes", () => {
    const lookout = fakeLookout(once);
    const release = installChecksNotify(lookout.sources);
    expect(lookout.listeners.size).toBe(1);
    release();
    expect(lookout.listeners.size).toBe(0);
  });
});

describe("the Session Notifications rows", () => {
  it("draws the checks moment third, with keys of its own", () => {
    expect(SESSION_NOTIFY_ROWS.map((r) => r.event)).toEqual(["complete", "input", "checks"]);
    expect(SESSION_NOTIFY_BOUNCE_KEYS.checks).toBe("notify-checks-finished-bounce");
    expect(SESSION_NOTIFY_BANNER_KEYS.checks).toBe("notify-checks-finished-notification");
    const keys = [...Object.values(SESSION_NOTIFY_BOUNCE_KEYS), ...Object.values(SESSION_NOTIFY_BANNER_KEYS)];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("says on the checks row that it cannot fire in Manual", () => {
    const checks = SESSION_NOTIFY_ROWS.find((r) => r.event === "checks");
    expect(checks?.label).toBe("When a pull request’s checks finish");
    expect(checks?.description).toContain("can’t notify when it updates manually");
    for (const row of SESSION_NOTIFY_ROWS.filter((r) => r.event !== "checks")) {
      expect(row.description).toBeNull();
    }
  });
});
