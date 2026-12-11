// `/compact-then` on the deck's side. tugcast sends two turns as the user's
// own — the `/compact`, and after it the held prompt — each as a `tug_notice`
// with origin `user` beside a submission it dispatched itself. The reducer
// opens each as a typed send would open it, and sends nothing back out.
//
// While the compaction runs, the prompt is held in tugcast and drawn on the
// card as a queued row: `heldPrompt`, set from the card's reading of
// tugcast's sideband, and never a `queuedSends` entry, which the reducer
// would dispatch at the compaction's end as a second send. A prompt tugcast
// hands back goes to the composer through `pendingDraftRestore`.

import { describe, it, expect } from "bun:test";

import {
  reduce,
  createInitialState,
  type CodeSessionState,
} from "@/lib/code-session-store/reducer";
import type { CodeSessionEvent, TugNoticeEvent } from "@/lib/code-session-store/events";
import type { Effect } from "@/lib/code-session-store/effects";
import { CodeSessionStore } from "@/lib/code-session-store";
import { ConnectionLifecycle } from "@/lib/connection-lifecycle";
import type { TugConnection } from "@/connection";
import { TestFrameChannel } from "@/lib/code-session-store/testing/mock-feed-store";
import { FIXTURE_IDS } from "@/lib/code-session-store/testing/golden-catalog";
import { FeedId } from "@/protocol";
import type { AtomSegment } from "@/lib/tug-atom-img";

const TUG = FIXTURE_IDS.TUG_SESSION_ID;

function fresh(): CodeSessionState {
  return createInitialState(TUG, "test", "new");
}

function apply(
  state: CodeSessionState,
  event: CodeSessionEvent,
): { state: CodeSessionState; effects: Effect[] } {
  return reduce(state, event);
}

function userNotice(fields: Partial<TugNoticeEvent>): TugNoticeEvent {
  return {
    type: "tug_notice",
    origin: "user",
    turnKey: "k-user",
    submissionId: "sub-1",
    ...fields,
  } as TugNoticeEvent;
}

const FILE_ATOM: AtomSegment = { kind: "atom", type: "file", label: "parser.rs", value: "src/parser.rs" };

describe("a user notice opens the user's own turn", () => {
  it("opens a user-origin turn carrying the notice's text, atoms and submission id, and sends nothing", () => {
    const idle = fresh();
    expect(idle.phase).toBe("idle");
    const { state, effects } = apply(
      idle,
      userNotice({
        text: "fix ￼ please",
        atoms: [FILE_ATOM],
        content: [{ type: "text", text: "fix src/parser.rs please" }],
      }),
    );

    expect(state.pendingTurn).toMatchObject({ turnKey: "k-user", origin: "user", turnId: "sub-1" });
    const entry = state.scratch.get("k-user");
    const head = entry?.messages[0];
    expect(head?.kind).toBe("user_message");
    if (head?.kind !== "user_message") return;
    expect(head.origin).toBe("user");
    expect(head.text).toBe("fix ￼ please");
    expect(head.attachments).toEqual([FILE_ATOM]);
    expect(effects.filter((e) => e.kind === "send-frame")).toHaveLength(0);
  });

  it("gives a bare `/compact` the command atom a typed one has", () => {
    const { state } = apply(fresh(), userNotice({ text: "/compact" }));
    const head = state.scratch.get("k-user")?.messages[0];
    expect(head?.kind).toBe("user_message");
    if (head?.kind !== "user_message") return;
    expect(head.attachments[0]).toMatchObject({ type: "command", value: "compact" });
  });
});

describe("the held prompt", () => {
  const HELD = { text: "and then fix it", atoms: [] as AtomSegment[], queuedAt: 1_765_450_000_000 };

  it("held_prompt_changed sets and clears heldPrompt without touching queuedSends", () => {
    const idle = fresh();
    const set = apply(idle, { type: "held_prompt_changed", held: HELD });
    expect(set.state.heldPrompt).toEqual(HELD);
    expect(set.state.queuedSends).toBe(idle.queuedSends);
    expect(set.effects).toHaveLength(0);

    const cleared = apply(set.state, { type: "held_prompt_changed", held: null });
    expect(cleared.state.heldPrompt).toBeNull();
    expect(cleared.state.queuedSends).toBe(idle.queuedSends);

    // Clearing an already clear slot moves nothing.
    const again = apply(cleared.state, { type: "held_prompt_changed", held: null });
    expect(again.state).toBe(cleared.state);
  });

  it("restore_held_prompt offers the prompt back through pendingDraftRestore", () => {
    const { state, effects } = apply(fresh(), {
      type: "restore_held_prompt",
      text: "fix ￼",
      atoms: [FILE_ATOM],
    });
    expect(state.pendingDraftRestore).toEqual({ text: "fix ￼", atoms: [FILE_ATOM] });
    expect(effects).toHaveLength(0);
  });

  it("restore_held_prompt carries a refused /compact-then draft back unchanged", () => {
    // The refusal path: the composer already cleared the draft, and the card
    // puts the whole line back — the command chip and the file chip alike.
    const commandAtom: AtomSegment = {
      kind: "atom",
      type: "command",
      label: "compact-then",
      value: "compact-then",
    };
    const text = "￼ fix the bug in ￼";
    const { state, effects } = apply(fresh(), {
      type: "restore_held_prompt",
      text,
      atoms: [commandAtom, FILE_ATOM],
    });
    expect(state.pendingDraftRestore).toEqual({ text, atoms: [commandAtom, FILE_ATOM] });
    expect(state.queuedSends).toHaveLength(0);
    expect(effects).toHaveLength(0);
  });
});

describe("a user notice over the wire", () => {
  function makeStore(): { store: CodeSessionStore; conn: TestFrameChannel } {
    const conn = new TestFrameChannel();
    const store = new CodeSessionStore({
      conn: conn as unknown as TugConnection,
      lifecycle: new ConnectionLifecycle(),
      tugSessionId: TUG,
      sessionMode: "resume",
    });
    return { store, conn };
  }

  // The held prompt's content carries an image; the engine synthesizes the
  // turn from the content, so the row draws the image's atom where the user
  // put it, rather than the notice's text alone.
  it("synthesizes the turn from the notice's content", () => {
    const { store, conn } = makeStore();
    const before = conn.recordedFrames.length;
    conn.dispatchDecoded(FeedId.CODE_OUTPUT, {
      type: "tug_notice",
      tug_session_id: TUG,
      origin: "user",
      text: "look at this",
      submission_id: "sub-2",
      content: [
        { type: "text", text: "look at this " },
        { type: "image", source: { type: "base64", media_type: "image/png", data: "PNG-DATA" } },
      ],
    });

    const active = store.getSnapshot().activeTurn;
    expect(active?.origin).toBe("user");
    const head = active?.messages[0];
    expect(head?.kind).toBe("user_message");
    if (head?.kind !== "user_message") return;
    expect(head.text).toContain("￼");
    expect(head.attachments.map((a) => a.type)).toEqual(["image"]);
    expect(
      conn.recordedFrames.slice(before).filter((f) => f.feedId === FeedId.CODE_INPUT),
      "no submission goes back out",
    ).toHaveLength(0);
  });
});
