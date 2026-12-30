/**
 * The activity line's rest grammar — the gallery's form.
 *
 * The turns segment always prints (zero reads `No turns`: a fresh session's line
 * is `No turns, 8 KB. Ready.`), the labeled stamp appears only for a session
 * with turns to have been updated by, an unknown size drops its segment, and
 * `Ready.` always closes the line.
 */

import { describe, expect, test } from "bun:test";

import type { NowLineSnapshot } from "@/lib/now-line";
import { bash } from "@/lib/transcript-rows/__tests__/recorded-turns";

import {
  formatRestingStamp,
  sessionActivityBeat,
  sessionActivityCopy,
  sessionActivityFactsLine,
  sessionActivityRestCloser,
  sessionActivityRestLine,
} from "@/lib/session-activity-line";

/** Aug 9 2026, 9:41 AM local — the stamp the assertions read back. */
const AT_MS = new Date(2026, 7, 9, 9, 41, 0).getTime();
const STAMP = "Aug 9, 9:41 AM";

function line(over: Parameters<typeof sessionActivityRestLine>[0]) {
  return sessionActivityRestLine(over);
}

describe("what Copy Activity Line copies", () => {
  const BEAT = "Editing foo.ts, 37 lines";
  const session = (more: Partial<NowLineSnapshot> = {}): NowLineSnapshot => ({
    phase: "tool_work",
    transportState: "online",
    transportDowntimeSegmentStartedAt: null,
    interruptInFlight: false,
    interruptInFlightSegmentStartedAt: null,
    interruptInFlightIntervals: [],
    stopStalled: false,
    streamStalled: false,
    apiRetry: null,
    compacting: false,
    compactingSince: null,
    pendingApproval: null,
    pendingQuestion: null,
    pendingAsk: null,
    pendingAskSince: null,
    awaitingApprovalSegmentStartedAt: null,
    commandDescriptions: {},
    activeTurn: {
      turnKey: "t",
      submitAt: 1_000,
      origin: "user",
      suppressed: false,
      messages: [bash("a", "bun test")],
      inputProgress: {},
      inputLandedAt: { a: 7_000 },
      lastHeardAt: null,
    },
    ...more,
  });

  test("with the card open, the now line's words, whatever the digest last said", () => {
    expect(sessionActivityCopy(session(), BEAT)).toBe("Running bun test");
    expect(sessionActivityCopy(session(), null)).toBe("Running bun test");
    expect(sessionActivityCopy(session({ phase: "submitting", activeTurn: null }), BEAT)).toBe("Waiting for the model");
  });

  test("with the card open and no turn running, nothing", () => {
    expect(sessionActivityCopy(session({ phase: "idle", activeTurn: null }), BEAT)).toBeNull();
  });

  test("with no card open here, the digest's newest beat", () => {
    expect(sessionActivityCopy(null, BEAT)).toBe(BEAT);
    expect(sessionActivityCopy(null, null)).toBeNull();
  });
});

describe("sessionActivityRestLine", () => {
  test("everything known — the full sentence", () => {
    expect(
      line({ turnCount: 7, fileSize: 49_357, lastUsedAtMs: AT_MS }),
    ).toBe(`7 turns, 48 KB. Last updated: ${STAMP}. Ready.`);
  });

  test("an unread turn end closes the line Done.", () => {
    expect(
      line({ turnCount: 7, fileSize: 49_357, lastUsedAtMs: AT_MS, turnEndUnseen: true }),
    ).toBe(`7 turns, 48 KB. Last updated: ${STAMP}. Done.`);
  });

  test("a spent mark closes it Ready. again, and omitted reads as spent", () => {
    expect(
      line({ turnCount: 7, fileSize: 49_357, lastUsedAtMs: AT_MS, turnEndUnseen: false }),
    ).toBe(`7 turns, 48 KB. Last updated: ${STAMP}. Ready.`);
  });

  test("the closer swaps one word and nothing else", () => {
    const seen = line({ turnCount: 3, fileSize: null, lastUsedAtMs: null });
    const unseen = line({ turnCount: 3, fileSize: null, lastUsedAtMs: null, turnEndUnseen: true });
    expect(unseen).toBe(seen.replace(/Ready\.$/, "Done."));
  });

  test("one turn is singular", () => {
    expect(line({ turnCount: 1, fileSize: 900, lastUsedAtMs: AT_MS })).toBe(
      `1 turn, 900 B. Last updated: ${STAMP}. Ready.`,
    );
  });

  test("a fresh session prints its zero — and no stamp, nothing to date", () => {
    expect(line({ turnCount: 0, fileSize: 8_192, lastUsedAtMs: AT_MS })).toBe(
      "No turns, 8.0 KB. Ready.",
    );
  });

  test("no size drops that segment and keeps the rest", () => {
    expect(line({ turnCount: 3, fileSize: null, lastUsedAtMs: AT_MS })).toBe(
      `3 turns. Last updated: ${STAMP}. Ready.`,
    );
  });

  test("a zero size is no size — an empty file is not a fact worth a segment", () => {
    expect(line({ turnCount: 3, fileSize: 0, lastUsedAtMs: AT_MS })).toBe(
      `3 turns. Last updated: ${STAMP}. Ready.`,
    );
  });

  test("no stamp drops the label with it", () => {
    expect(line({ turnCount: 3, fileSize: 2_048, lastUsedAtMs: null })).toBe(
      "3 turns, 2.0 KB. Ready.",
    );
  });

  test("nothing known — the count still prints and Ready still closes", () => {
    expect(line({ turnCount: 0, fileSize: null, lastUsedAtMs: null })).toBe(
      "No turns. Ready.",
    );
  });
});

describe("the rest line, split for a standing line", () => {
  // The Workspaces card's rows say the facts on a standing line and close
  // the activity on the state alone; the two halves are the joined sentence.
  test("the facts carry every segment but the closer", () => {
    expect(
      sessionActivityFactsLine({ turnCount: 7, fileSize: 49_357, lastUsedAtMs: AT_MS }),
    ).toBe(`7 turns, 48 KB. Last updated: ${STAMP}.`);
    expect(
      sessionActivityFactsLine({ turnCount: 0, fileSize: 8_192, lastUsedAtMs: null }),
    ).toBe("No turns, 8.0 KB.");
  });

  test("the closer is Ready., or Done. while an unread turn end stands", () => {
    const facts = { turnCount: 7, fileSize: 49_357, lastUsedAtMs: AT_MS };
    expect(sessionActivityRestCloser(facts)).toBe("Ready.");
    expect(sessionActivityRestCloser({ ...facts, turnEndUnseen: true })).toBe("Done.");
  });

  test("facts and closer joined are exactly the rest line", () => {
    const cases = [
      { turnCount: 7, fileSize: 49_357, lastUsedAtMs: AT_MS, turnEndUnseen: true },
      { turnCount: 0, fileSize: null, lastUsedAtMs: null },
      { turnCount: 1, fileSize: 0, lastUsedAtMs: AT_MS },
    ];
    for (const facts of cases) {
      expect(
        `${sessionActivityFactsLine(facts)} ${sessionActivityRestCloser(facts)}`,
      ).toBe(sessionActivityRestLine(facts));
    }
  });
});

describe("sessionActivityBeat", () => {
  test("the bare turn-end marker is not a beat", () => {
    expect(sessionActivityBeat({ text: "Done" })).toBeNull();
    // Whitespace around it is still the marker and nothing else.
    expect(sessionActivityBeat({ text: "  Done \n" })).toBeNull();
  });

  test("anything the voice actually said passes through, identity and all", () => {
    const beat = { text: "Reading the masthead's CSS" };
    expect(sessionActivityBeat(beat)).toBe(beat);
    // Only the bare marker: a sentence that merely contains the word is news.
    const sentence = { text: "Done with the first pass; starting the second" };
    expect(sessionActivityBeat(sentence)).toBe(sentence);
  });

  test("no beat is no beat", () => {
    expect(sessionActivityBeat(null)).toBeNull();
  });
});

describe("formatRestingStamp", () => {
  // The stamp's exact string is locale- and timezone-dependent, so what is
  // pinned is its SHAPE: the day is always there, and so is the clock.
  const LAST_MONTH = new Date(2026, 5, 17, 6, 11).getTime();
  const EARLIER_TODAY = new Date(2026, 6, 30, 9, 3).getTime();

  test("carries the day AND the clock", () => {
    const stamp = formatRestingStamp(LAST_MONTH);
    expect(stamp).toContain(
      new Date(LAST_MONTH).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
      }),
    );
    expect(stamp).toContain(
      new Date(LAST_MONTH).toLocaleTimeString(undefined, {
        hour: "numeric",
        minute: "2-digit",
      }),
    );
  });

  test("a timestamp from today keeps its day like any other", () => {
    // No same-day shortening: a rail of rows is read by comparing the rows to
    // each other, and one row that dropped its day is the one whose day the
    // reader has to infer.
    expect(formatRestingStamp(EARLIER_TODAY)).toContain(
      new Date(EARLIER_TODAY).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
      }),
    );
  });

  test("two different days never read the same", () => {
    expect(formatRestingStamp(LAST_MONTH)).not.toBe(
      formatRestingStamp(new Date(2026, 6, 30, 6, 11).getTime()),
    );
  });

  test("joins the day and the clock itself, so the sentence supplies its own connective", () => {
    // One `toLocaleString` for both writes its own (`Jun 17 at 6:11 AM`),
    // which lands inside the rest line as a preposition nobody asked for.
    expect(formatRestingStamp(LAST_MONTH)).not.toContain(" at ");
    expect(
      sessionActivityRestLine({
        turnCount: 2,
        fileSize: 1_024,
        lastUsedAtMs: LAST_MONTH,
      }).match(/\bat\b/g),
    ).toBeNull();
  });
});
