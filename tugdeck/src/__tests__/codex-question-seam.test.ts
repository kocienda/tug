/**
 * A Codex question, from what Codex sent to the state the card draws it from.
 *
 * The engine's tests end at the frames it emits and the deck's begin at frames
 * written by hand, so a question the engine sent without the tool block the
 * deck draws one in passed both and reached the user as plain text. Here the
 * real engine is fed the recorded traffic, its own frames go to the real
 * store, and the store's own answer goes back to the engine.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { OutboundMessage } from "@tugproto/outbound";

import {
  composeAnswerSummary,
  isQuestionLive,
  isYetToAsk,
  readAnswers,
  readDeclineResponse,
  wasClosedUnanswered,
} from "@/components/tugways/cards/blocks/ask-user-question-tool-block";
import { dispatchToolCallState } from "@/components/tugways/cards/session-assistant-renderer-dispatch";
import { parseQuestions } from "@/components/tugways/chrome/session-question-dialog";
import type { TugConnection } from "@/connection";
import { CodeSessionStore } from "@/lib/code-session-store";
import type { ToolUseMessage } from "@/lib/code-session-store/types";
import { TestFrameChannel } from "@/lib/code-session-store/testing/mock-feed-store";
import { ConnectionLifecycle } from "@/lib/connection-lifecycle";
import { FeedId } from "@/protocol";

/** The part of the engine's fixture this test drives. */
interface EngineFixture {
  openedEngine(options: {
    journalPath: string;
    jsonlReader: () => Promise<unknown>;
    emit: (frame: OutboundMessage) => void;
  }): Promise<{
    engine: {
      submitUserMessage(msg: unknown): unknown;
      handleQuestionAnswer(msg: unknown): void;
      runReplay(): Promise<void>;
      shutdown(opts?: { graceMs?: number }): Promise<void>;
    };
    transport: {
      deliver(line: { method: string }): void;
      ask(id: number, method: string, params: unknown): void;
      push(method: string, params: unknown): void;
      answerTo(id: number): { result?: unknown } | undefined;
      requests(method: string): Array<{ params: { input: Array<{ text: string }> } }>;
    };
  }>;
  recordedInbound(probe: string): Array<{ method: string; params: { turnId?: string } }>;
}

// Named by a variable, so this package's compiler does not take in tugcode's
// sources, which are written to a later language level than the deck's.
const FIXTURE = "../../../tugcode/src/__tests__/codex-fixture";
const { openedEngine, recordedInbound } = (await import(FIXTURE)) as EngineFixture;

/** Where a replay writes: the bridge's own stdout, one frame or batch to a line. */
interface Ipc {
  writeLine(frame: OutboundMessage): void;
  drainPendingWrites(): Promise<void>;
}
const IPC = "../../../tugcode/src/ipc";
const { writeLine, drainPendingWrites } = (await import(IPC)) as Ipc;

/** Every frame written to the bridge's stdout while `run` runs. */
async function written(run: () => Promise<void>): Promise<OutboundMessage[]> {
  const out: OutboundMessage[] = [];
  const write = Bun.write;
  Bun.write = (async (_to: unknown, line: string) => {
    out.push(JSON.parse(line));
    return line.length;
  }) as typeof Bun.write;
  try {
    await run();
    await drainPendingWrites();
  } finally {
    Bun.write = write;
  }
  return out;
}

const TUG = "tug-session-1";
const QUESTION = "Which colour do you prefer?";

function card(sessionMode: "new" | "resume") {
  const conn = new TestFrameChannel();
  const store = new CodeSessionStore({
    conn: conn as unknown as TugConnection,
    lifecycle: new ConnectionLifecycle(),
    tugSessionId: TUG,
    sessionMode,
  });
  const show = (frames: OutboundMessage[]) => {
    for (const frame of frames) conn.dispatchDecoded(FeedId.CODE_OUTPUT, { ...frame, tug_session_id: TUG });
  };
  return { conn, store, show };
}

type Card = ReturnType<typeof card>;

const messages = ({ store }: Card) => {
  const { activeTurn, transcript } = store.getSnapshot();
  return [...transcript.flatMap((turn) => turn.messages), ...(activeTurn?.messages ?? [])];
};

const asks = (on: Card) =>
  messages(on).filter((m): m is ToolUseMessage => m.kind === "tool_use" && m.toolName === "AskUserQuestion");

const prose = (on: Card) => messages(on).flatMap((m) => (m.kind === "assistant_text" ? [m.text] : []));

/** Each question on the card, as its own block reads it. */
const drawn = (on: Card) =>
  asks(on).map((call) => {
    const { transcript, pendingQuestion, waitingQuestions } = on.store.getSnapshot();
    // As the transcript reads a question's call in a turn that is over.
    const committed = transcript.some((turn) => turn.messages.includes(call));
    const { status, phase } = dispatchToolCallState(call, 0, undefined, undefined, false, committed).props as {
      status: Parameters<typeof isYetToAsk>[0];
      phase: Parameters<typeof isYetToAsk>[1];
    };
    if (isQuestionLive(status, pendingQuestion, call.toolUseId)) return "live";
    const isWaiting = waitingQuestions.some((q) => q.tool_use_id === call.toolUseId);
    if (isYetToAsk(status, phase, false, isWaiting)) return "nothing";
    return status === "streaming" || wasClosedUnanswered(call.structuredResult) ? "unanswered" : "answered";
  });

/** The one question on the card, as its block reads it. */
function block(on: Card) {
  expect(asks(on)).toHaveLength(1);
  const call = asks(on)[0]!;
  const status = dispatchToolCallState(call).props.status as Parameters<typeof isQuestionLive>[0];
  const pending = on.store.getSnapshot().pendingQuestion;
  return { call, pending, live: isQuestionLive(status, pending, call.toolUseId), status };
}

/** What the block shows once answered. */
function summary(on: Card) {
  const { call } = block(on);
  const questions = parseQuestions({ input: call.input } as Parameters<typeof parseQuestions>[0]);
  return composeAnswerSummary(questions, readAnswers(call.input, call.structuredResult));
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "tug-codex-seam-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** The recorded turn, run up to its question and shown on a card. */
async function asked(probe: string) {
  const journalPath = join(dir, "session.jsonl");
  const frames: OutboundMessage[] = [];
  let emit = (frame: OutboundMessage): void => void frames.push(frame);
  const { engine, transport } = await openedEngine({
    journalPath,
    emit: (frame) => emit(frame),
    jsonlReader: async () => ({ kind: "ok", jsonl: readFileSync(journalPath, "utf8"), claudeSessionId: "session" }),
  });
  const on = card("new");
  on.store.send("Ask me.", []);
  engine.submitUserMessage({ type: "user_message", content: [{ type: "text", text: "Ask me." }], submission_id: "sub-1" });
  const drain = (to: Card = on) => to.show(frames.splice(0));
  frames.length = 0;
  const lines = recordedInbound(probe);
  const first = lines.findIndex((line) => line.method === "turn/started");
  const end = lines.findIndex((line) => line.method === "turn/completed");
  let at = first;
  while (at < end && !frames.some((f) => f.type === "control_request_forward")) transport.deliver(lines[at++]!);
  drain();
  return {
    on,
    engine,
    transport,
    drain,
    /** The turn that asked, as Codex names it. */
    turnId: lines[at - 1]!.params.turnId!,
    /** Answer the question a card is showing, by the message its own store sends. */
    answer(from: Card, payload: Parameters<CodeSessionStore["respondQuestion"]>[1]) {
      from.store.respondQuestion(from.store.getSnapshot().pendingQuestion!.request_id, payload);
      const sent = from.conn.recordedFramesExcludingStateChange.pop()!.decoded;
      expect(sent).toMatchObject({ type: "question_answer" });
      engine.handleQuestionAnswer(sent);
      drain(from);
    },
    finish(to: Card = on) {
      while (at <= end) transport.deliver(lines[at++]!);
      drain(to);
    },
    /** Another card on the session, as a reload makes one: the journal, then the turn in flight. */
    async reloaded({ offers = true } = {}) {
      const later = card("resume");
      const live = emit;
      // The turn in flight goes out among the journal's lines, so by the same door.
      emit = offers ? writeLine : () => {};
      later.show(await written(() => engine.runReplay()));
      emit = live;
      return later;
    },
  };
}

describe.each([
  ["by request", "native-question", "Blue", "awaiting_approval"],
  ["by message", "user-input", "blue", "streaming"],
])("a question Codex asks %s", (_how, probe, choice, phase) => {
  test("is the live question of its own block, and its words are no prose beside it", async () => {
    const { on } = await asked(probe);
    const { live, pending } = block(on);
    expect(live).toBe(true);
    const [question] = parseQuestions(pending!);
    expect(question!.question).toBe(QUESTION);
    expect(question!.options.map((o) => o.label)).toContain(choice);
    expect(on.store.getSnapshot().phase).toBe(phase as "streaming");
    expect(prose(on).join("\n")).not.toContain(QUESTION);
  });

  test("shows the choice once answered, and the turn goes on to its end", async () => {
    const { on, answer, finish } = await asked(probe);
    answer(on, { answers: { [QUESTION]: choice } });
    expect(block(on)).toMatchObject({ live: false, pending: null, status: "ready" });
    expect(summary(on)).toEqual([{ question: QUESTION, answers: [choice] }]);
    finish();
    expect(on.store.getSnapshot().transcript).toHaveLength(1);
    expect(summary(on)).toEqual([{ question: QUESTION, answers: [choice] }]);
  });

  test("shows a reply in the user's own words", async () => {
    const { on, answer } = await asked(probe);
    answer(on, { response: "neither, use green" });
    const { call, status } = block(on);
    expect(status).toBe("ready");
    expect(readDeclineResponse(call.input, call.structuredResult)).toBe("neither, use green");
  });

  test("is still open, and answered, on a card that connects while it waits", async () => {
    const { answer, finish, reloaded } = await asked(probe);
    const later = await reloaded();
    expect(block(later).live).toBe(true);
    expect(prose(later).join("\n")).not.toContain(QUESTION);
    answer(later, { answers: { [QUESTION]: choice } });
    expect(block(later)).toMatchObject({ live: false, status: "ready" });
    finish(later);
    expect(summary(later)).toEqual([{ question: QUESTION, answers: [choice] }]);
  });

  test("is read back from the journal once, with its answer", async () => {
    const { on, answer, finish, reloaded } = await asked(probe);
    answer(on, { answers: { [QUESTION]: choice } });
    finish();
    const later = await reloaded();
    expect(block(later)).toMatchObject({ live: false, status: "ready" });
    expect(summary(later)).toEqual([{ question: QUESTION, answers: [choice] }]);
    expect(prose(later).join("\n")).not.toContain(QUESTION);
  });
});

test("a question with no choices is asked, and takes a typed answer", async () => {
  const { on, answer, finish, reloaded } = await asked("async-question-no-choices");
  const name = "What should the boat be named?";
  expect(drawn(on)).toEqual(["live"]);
  expect(parseQuestions(block(on).pending!)).toEqual([{ question: name, multiSelect: false, options: [] }]);
  answer(on, { answers: { [name]: "Halcyon" } });
  finish();
  expect(summary(on)).toEqual([{ question: name, answers: ["Halcyon"] }]);
  expect(summary(await reloaded())).toEqual([{ question: name, answers: ["Halcyon"] }]);
});

describe("a question the agent works on past", () => {
  const PAST = { [QUESTION]: "blue" };
  /** The recorded question, with its turn ended and nobody having answered. */
  const left = async () => {
    const run = await asked("user-input");
    run.transport.push("turn/completed", { turn: { id: run.turnId, status: "completed" } });
    run.drain();
    return run;
  };

  test("leaves the card working: a tool's result lands beside it", async () => {
    const { on, transport, drain, turnId } = await asked("user-input");
    const command = { type: "commandExecution", id: "cmd-1", command: "ls", cwd: "/", status: "inProgress" };
    transport.push("item/started", { turnId, item: command });
    drain();
    expect(on.store.getSnapshot().phase).toBe("tool_work");
    transport.push("item/completed", {
      turnId,
      item: { ...command, status: "completed", exitCode: 0, aggregatedOutput: "a.txt" },
    });
    drain();
    const ran = messages(on).find((m) => m.kind === "tool_use" && m.toolUseId === "cmd-1");
    expect(ran).toMatchObject({ status: "done" });
    expect(on.store.getSnapshot().phase).toBe("streaming");
    expect(drawn(on)).toEqual(["live"]);
  });

  test("is still open when its turn is over, and its answer opens the next one", async () => {
    const { on, answer, transport, drain } = await left();
    expect(on.store.getSnapshot()).toMatchObject({ phase: "idle", canSubmit: true });
    expect(drawn(on)).toEqual(["live"]);
    const before = transport.requests("turn/start").length;
    answer(on, { answers: PAST });
    expect(drawn(on)).toEqual(["answered"]);
    expect(summary(on)).toEqual([{ question: QUESTION, answers: ["blue"] }]);
    // The card did not send that message, and draws the turn it opened.
    expect(transport.requests("turn/start").slice(before).map((r) => r.params.input[0]!.text)).toEqual(["blue"]);
    expect(on.store.getSnapshot().phase).toBe("submitting");
    transport.push("turn/started", { turn: { id: "turn-next" } });
    transport.push("item/completed", { turnId: "turn-next", item: { type: "agentMessage", id: "m-9", text: "Blue it is." } });
    transport.push("turn/completed", { turn: { id: "turn-next", status: "completed" } });
    drain();
    expect(prose(on)).toContain("Blue it is.");
    expect(on.store.getSnapshot().phase).toBe("idle");
    expect(drawn(on)).toEqual(["answered"]);
  });

  test("is offered again to a card that connects after its turn, and answered there", async () => {
    const { answer, reloaded } = await left();
    const later = await reloaded();
    expect(later.store.getSnapshot().phase).toBe("idle");
    expect(drawn(later)).toEqual(["live"]);
    answer(later, { answers: PAST });
    expect(drawn(later)).toEqual(["answered"]);
    expect(summary(await reloaded())).toEqual([{ question: QUESTION, answers: ["blue"] }]);
  });

  test("is put away by a cancel, which stops nothing and tells the agent nothing", async () => {
    const { on, answer, transport, reloaded } = await asked("user-input");
    answer(on, { dismissed: true });
    expect(drawn(on)).toEqual(["unanswered"]);
    expect(on.store.getSnapshot().phase).toBe("streaming");
    expect(transport.requests("turn/interrupt")).toEqual([]);
    expect(transport.requests("turn/steer")).toEqual([]);
    expect(drawn(await reloaded())).toEqual(["unanswered"]);
  });

  test("stays open past a stop of a later turn, and is answered into the one after", async () => {
    const { on, transport, drain, answer } = await left();
    on.store.send("Go on.", []);
    transport.push("turn/started", { turn: { id: "turn-next" } });
    drain();
    expect(drawn(on)).toEqual(["live"]);
    transport.push("turn/completed", { turn: { id: "turn-next", status: "interrupted" } });
    drain();
    expect(drawn(on)).toEqual(["live"]);
    answer(on, { answers: PAST });
    expect(drawn(on)).toEqual(["answered"]);
  });

  test("answered in the midst of a later turn, keeps its answer through a reload then and after", async () => {
    const { on, transport, drain, answer, reloaded } = await left();
    on.store.send("Go on.", []);
    transport.push("turn/started", { turn: { id: "turn-next" } });
    drain();
    answer(on, { answers: PAST });
    expect(drawn(on)).toEqual(["answered"]);
    expect(drawn(await reloaded())).toEqual(["answered"]);
    transport.push("turn/completed", { turn: { id: "turn-next", status: "completed" } });
    drain();
    expect(summary(await reloaded())).toEqual([{ question: QUESTION, answers: ["blue"] }]);
  });

  test("gives way to one the turn waits on, and comes back after it", async () => {
    const { on, transport, drain, turnId, answer } = await asked("user-input");
    transport.ask(7, "item/tool/requestUserInput", {
      turnId,
      itemId: "call-7",
      questions: [{ id: "size", header: "Size", question: "Which size?", options: [{ label: "S" }, { label: "L" }] }],
    });
    drain();
    expect(drawn(on)).toEqual(["nothing", "live"]);
    expect(on.store.getSnapshot().phase).toBe("awaiting_approval");
    answer(on, { answers: { "Which size?": "L" } });
    expect(drawn(on)).toEqual(["live", "answered"]);
    expect(on.store.getSnapshot().phase).not.toBe("awaiting_approval");
  });
});

test("a question left open by a bridge that is gone is drawn as unanswered", async () => {
  const { transport, drain, turnId, engine, reloaded } = await asked("user-input");
  transport.push("turn/completed", { turn: { id: turnId, status: "completed" } });
  drain();
  await engine.shutdown();
  expect(drawn(await reloaded({ offers: false }))).toEqual(["unanswered"]);
});

describe("a question the user stops", () => {
  test("is left on the card as unanswered, there and after a reload", async () => {
    const { on, finish, reloaded } = await asked("native-question-interrupted");
    on.store.interrupt();
    finish();
    expect(on.store.getSnapshot()).toMatchObject({ phase: "idle", pendingQuestion: null });
    expect(drawn(on)).toEqual(["unanswered"]);
    expect(summary(on)).toEqual([{ question: QUESTION, answers: [] }]);
    const later = await reloaded();
    expect(drawn(later)).toEqual(["unanswered"]);
    expect(summary(later)).toEqual([{ question: QUESTION, answers: [] }]);
  });

  test("is closed by the end of the turn when Codex says nothing of the request first", async () => {
    const { on, transport, drain, turnId } = await asked("native-question-interrupted");
    transport.push("turn/completed", { turn: { id: turnId, status: "interrupted" } });
    drain();
    expect(on.store.getSnapshot()).toMatchObject({ phase: "idle", pendingQuestion: null });
    expect(drawn(on)).toEqual(["unanswered"]);
  });
});

test("a question Codex settles by itself comes down, and the turn goes on", async () => {
  const { on, transport, drain } = await asked("native-question");
  transport.push("serverRequest/resolved", { requestId: 0 });
  drain();
  expect(drawn(on)).toEqual(["unanswered"]);
  expect(on.store.getSnapshot().pendingQuestion).toBeNull();
  expect(on.store.getSnapshot().phase).not.toBe("awaiting_approval");
});

describe("a question asked while another is open", () => {
  const SIZE = "Which size?";
  const second = async () => {
    const run = await asked("native-question");
    const itemId = asks(run.on)[0]!.toolUseId;
    // The same call may ask again: Codex names the call, not the question.
    run.transport.ask(7, "item/tool/requestUserInput", {
      turnId: run.turnId,
      itemId,
      questions: [{ id: "size", header: "Size", question: SIZE, options: [{ label: "S" }, { label: "L" }] }],
    });
    run.drain();
    return run;
  };

  test("waits its turn, and each answer goes to the question it was given for", async () => {
    const { on, answer, transport } = await second();
    expect(drawn(on)).toEqual(["live", "nothing"]);
    answer(on, { answers: { [QUESTION]: "Red" } });
    expect(drawn(on)).toEqual(["answered", "live"]);
    expect(on.store.getSnapshot().phase).toBe("awaiting_approval");
    expect(transport.answerTo(0)?.result).toEqual({ answers: { colour: { answers: ["Red"] } } });
    expect(transport.answerTo(7)).toBeUndefined();
    answer(on, { answers: { [SIZE]: "L" } });
    expect(drawn(on)).toEqual(["answered", "answered"]);
    expect(on.store.getSnapshot().phase).not.toBe("awaiting_approval");
    expect(transport.answerTo(7)?.result).toEqual({ answers: { size: { answers: ["L"] } } });
  });

  test("keeps its place on a card that connects while both wait", async () => {
    const { answer, reloaded } = await second();
    const later = await reloaded();
    expect(drawn(later)).toEqual(["live", "nothing"]);
    answer(later, { answers: { [QUESTION]: "Red" } });
    expect(drawn(later)).toEqual(["answered", "live"]);
  });

  test("is shown when the first is closed, and stays behind when it is the one closed", async () => {
    const first = await second();
    first.transport.push("serverRequest/resolved", { requestId: 0 });
    first.drain();
    expect(drawn(first.on)).toEqual(["unanswered", "live"]);
    const last = await second();
    last.transport.push("serverRequest/resolved", { requestId: 7 });
    last.drain();
    expect(drawn(last.on)).toEqual(["live", "unanswered"]);
    expect(last.on.store.getSnapshot().phase).toBe("awaiting_approval");
  });

  test("goes with the first at a stop", async () => {
    const { on, transport, drain, turnId } = await second();
    on.store.interrupt();
    transport.push("turn/completed", { turn: { id: turnId, status: "interrupted" } });
    drain();
    expect(drawn(on)).toEqual(["unanswered", "unanswered"]);
    expect(on.store.getSnapshot()).toMatchObject({ phase: "idle", pendingQuestion: null });
  });

  test("an answer to a question no longer open is not sent", async () => {
    const { on } = await second();
    const before = on.conn.recordedFramesExcludingStateChange.length;
    on.store.respondQuestion("a-question-that-is-over", { answers: {} });
    expect(on.conn.recordedFramesExcludingStateChange).toHaveLength(before);
    expect(drawn(on)).toEqual(["live", "nothing"]);
  });
});
