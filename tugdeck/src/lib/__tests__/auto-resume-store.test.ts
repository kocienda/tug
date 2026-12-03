/**
 * AutoResumeStore — the scheduler's sideband frames read into one entry per
 * session, the presses sent as control frames, and the offer's words.
 */

import { describe, expect, it } from "bun:test";

import {
  type AutoResumeEntry,
  AutoResumeStore,
  autoResumeCountdown,
  autoResumeLine,
  autoResumeSleepLine,
  resetMoment,
  parseAutoResumePayload,
} from "../auto-resume-store";
import { noticeOwnsAutoResume } from "@/components/tugways/cards/session-usage-limit-notice";
import { receiptOwnsAutoResume } from "@/components/tugways/cards/session-arc-receipt-block";
import { parseArcReceipt } from "../arc-receipt";
import { CodeSessionStore } from "@/lib/code-session-store";
import type { AssistantText } from "@/lib/code-session-store/types";
import { ConnectionLifecycle } from "@/lib/connection-lifecycle";
import type { TugConnection } from "@/connection";
import { TestFrameChannel } from "@/lib/code-session-store/testing/mock-feed-store";
import { FeedId } from "@/protocol";

const RESET = 1_793_074_200; // 04:10 UTC

function frame(fields: Record<string, unknown>): Record<string, unknown> {
  return { type: "auto_resume", tug_session_id: "s1", ...fields };
}

const ARMED = frame({
  state: "armed",
  kind: "turn",
  arc: null,
  resets_at: RESET,
  rate_limit_type: "five_hour",
  anchor: "msg_01",
  at: RESET - 3_600,
});

function entry(fields: Partial<AutoResumeEntry> = {}): AutoResumeEntry {
  return {
    state: "armed",
    kind: "turn",
    arc: null,
    resetsAt: RESET,
    rateLimitType: "five_hour",
    anchor: "msg_01",
    at: RESET - 3_600,
    macMaySleepBelow: null,
    ...fields,
  };
}

describe("reading the scheduler's frames", () => {
  it("reads an entry, and `none` as the session having none", () => {
    expect(parseAutoResumePayload(ARMED)).toEqual({ session: "s1", entry: entry() });
    expect(parseAutoResumePayload(frame({ state: "none" }))).toEqual({
      session: "s1",
      entry: null,
    });
  });

  it("ignores the feed's other residents and a state it does not know", () => {
    expect(parseAutoResumePayload({ type: "rate_limit_event", tug_session_id: "s1" })).toBeNull();
    expect(parseAutoResumePayload(frame({ state: "paused" }))).toBeNull();
    expect(parseAutoResumePayload("nope")).toBeNull();
  });

  it("keeps one entry per session, and notifies only when one moves", () => {
    const store = new AutoResumeStore();
    let notified = 0;
    store.subscribe(() => {
      notified += 1;
    });
    store.ingest(ARMED);
    store.ingest(frame({ tug_session_id: "s2", state: "off", kind: "arc", arc: "gpu-wedge" }));
    expect(store.get("s1")?.state).toBe("armed");
    expect(store.get("s2")?.arc).toBe("gpu-wedge");
    store.ingest(frame({ state: "none" }));
    expect(store.get("s1")).toBeNull();
    // A `none` for a session with nothing moves nothing.
    store.ingest(frame({ state: "none" }));
    expect(notified).toBe(3);
  });
});

describe("pressing the offer", () => {
  it("sends each press as its control action, naming the session", () => {
    const store = new AutoResumeStore();
    const sent: Array<[string, Record<string, unknown>]> = [];
    store._setSinkForTest(() => ({
      sendControlFrame: (action, payload) => {
        sent.push([action, payload]);
      },
    }));
    expect(store.cancel("s1")).toBe(true);
    store.arm("s1");
    store.resumeNow("s1");
    expect(sent).toEqual([
      ["auto_resume_cancel", { tug_session_id: "s1" }],
      ["auto_resume_arm", { tug_session_id: "s1" }],
      ["auto_resume_now", { tug_session_id: "s1" }],
    ]);
  });

  it("makes no press with no connection", () => {
    const store = new AutoResumeStore();
    store._setSinkForTest(() => null);
    expect(store.resumeNow("s1")).toBe(false);
  });
});

describe("a relaunched card's notice and its stored row", () => {
  it("the replayed refusal commits a message whose key the stored row's anchor owns", () => {
    // After a relaunch the row comes back from the ledger as tugcast stored
    // it, anchored on the live refusal's msg_id, and the notice comes back
    // from the transcript's replay. The frames below are the ones tugcode's
    // replay emits for a refused turn (its test pins that they carry
    // claude's `message.id`, the id the live `turn_complete` carried).
    const anchor = "msg_limit";
    const stored = parseAutoResumePayload(frame({
      state: "missed",
      kind: "turn",
      arc: null,
      resets_at: RESET,
      rate_limit_type: "five_hour",
      anchor,
      at: RESET + 900,
    }))?.entry;
    expect(stored?.anchor).toBe(anchor);

    const conn = new TestFrameChannel();
    const store = new CodeSessionStore({
      conn: conn as unknown as TugConnection,
      lifecycle: new ConnectionLifecycle(),
      tugSessionId: "s1",
      sessionMode: "resume",
    });
    const replayed: Array<Record<string, unknown>> = [
      { type: "replay_started" },
      { type: "add_user_message", content: [{ type: "text", text: "go on" }] },
      {
        type: "content_block_start",
        msg_id: anchor,
        block_index: 0,
        kind: "text",
        api_error: { error: "rate_limit", rate_limit_info: { status: "rejected", resetsAt: RESET } },
      },
      {
        type: "assistant_text",
        msg_id: anchor,
        block_index: 0,
        text: "You've hit your session limit · resets 4:10am",
        is_partial: false,
        seq: 1,
        rev: 0,
        status: "complete",
      },
      { type: "turn_complete", msg_id: anchor, result: "success", seq: 2 },
      { type: "replay_complete", count: 1 },
    ];
    for (const f of replayed) {
      conn.dispatchDecoded(FeedId.CODE_OUTPUT, { ...f, tug_session_id: "s1" });
    }
    const committed = store
      .getSnapshot()
      .transcript.flatMap((turn) => turn.messages)
      .find((m): m is AssistantText => m.kind === "assistant_text");
    expect(committed?.apiError?.error).toBe("rate_limit");
    expect(committed?.messageKey.startsWith(`${anchor}-b`)).toBe(true);
    expect(noticeOwnsAutoResume(stored!, committed!.messageKey)).toBe(true);
  });
});

describe("what the offer says", () => {
  const now = (RESET - 2 * 3_600 - 14 * 60) * 1000;
  const line = (e: AutoResumeEntry, at = now) => autoResumeLine(e, at, "en-US", "UTC");

  it("counts an armed resume down to its reset and the grace after it", () => {
    expect(line(entry())).toBe("Resumes automatically in 2h 15m (4:10 AM)");
    expect(autoResumeCountdown(RESET, (RESET - 45) * 1000)).toBe("45s");
    expect(autoResumeCountdown(RESET, (RESET + 1) * 1000)).toBe("now");
  });

  it("says when an Off, Missed and Done entry's reset was or the resume came", () => {
    expect(line(entry({ state: "off" }))).toBe("Resets at 4:10 AM");
    expect(line(entry({ state: "off", resetsAt: null }))).toBe("");
    expect(line(entry({ state: "missed" }))).toBe(
      "The limit reset at 4:10 AM",
    );
    expect(line(entry({ state: "done", at: RESET + 61 }))).toBe("Resumed automatically at 4:11 AM");
  });

  it("says which day a missed reset was when it was not today, and never why it was missed", () => {
    const later = (days: number) => (RESET + days * 86_400 + 3_600) * 1000;
    const missed = entry({ state: "missed" });
    expect(line(missed, later(0))).toBe("The limit reset at 4:10 AM");
    expect(line(missed, later(3))).toBe("The limit reset Tuesday at 4:10 AM");
    expect(line(missed, later(9))).toBe("The limit reset on Oct 27 at 4:10 AM");
    expect(line(entry({ state: "missed", resetsAt: null }))).toBe("The limit has reset");
    expect(resetMoment(RESET, later(1), "en-US", "UTC")).toBe("Tuesday at 4:10 AM");
    expect(line(missed, later(3))).not.toContain("closed");
  });

  it("says the Mac may sleep only on an armed offer whose keep-awake was let go", () => {
    expect(parseAutoResumePayload({ ...ARMED, mac_may_sleep_below: 20 })?.entry?.macMaySleepBelow).toBe(20);
    expect(
      parseAutoResumePayload(frame({ state: "off", mac_may_sleep_below: 20 }))?.entry?.macMaySleepBelow,
    ).toBeNull();
    expect(autoResumeSleepLine(entry({ macMaySleepBelow: 20 }))).toBe(
      "Mac may sleep, battery below 20%",
    );
    expect(autoResumeSleepLine(entry())).toBe("");
    expect(autoResumeSleepLine(entry({ state: "done", macMaySleepBelow: 10 }))).toBe("");
  });
});

describe("which row carries the controls", () => {
  it("is the notice whose message was the refusal, for a plain session", () => {
    expect(noticeOwnsAutoResume(entry(), "msg_01-b0")).toBe(true);
    expect(noticeOwnsAutoResume(entry(), "msg_00-b0")).toBe(false);
    expect(noticeOwnsAutoResume(entry({ kind: "arc", arc: "demo" }), "msg_01-b0")).toBe(false);
  });

  it("is the receipt of the arc's stop at that reset, for an arc", () => {
    const parsed = parseArcReceipt(
      [
        "arc stopped · demo · in implement — its turn was refused at your usage limit",
        `limit resets ${RESET}`,
      ].join("\n"),
    );
    if (parsed === null) throw new Error("the receipt parses");
    const arcEntry = entry({ kind: "arc", arc: "demo" });
    expect(receiptOwnsAutoResume(arcEntry, parsed)).toBe(true);
    expect(receiptOwnsAutoResume({ ...arcEntry, resetsAt: RESET + 3_600 }, parsed)).toBe(false);
    expect(receiptOwnsAutoResume({ ...arcEntry, arc: "other" }, parsed)).toBe(false);
  });
});
