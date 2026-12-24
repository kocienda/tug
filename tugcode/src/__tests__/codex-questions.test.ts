import { describe, expect, test } from "bun:test";

import type { OutboundMessage } from "@tugproto/outbound";

import { HeldClock, openedEngine, recordedInbound, recordedSent, settle } from "./codex-fixture.ts";

type Forward = Extract<OutboundMessage, { type: "control_request_forward" }>;

const questions = (frames: OutboundMessage[]): Forward[] =>
  frames.filter((f): f is Forward => f.type === "control_request_forward" && f.is_question);

/** Replay the recorded question up to the moment the dialog would open. */
async function asked() {
  const opened = await openedEngine();
  for (const line of recordedInbound("user-input")) {
    opened.transport.deliver(line);
    if (questions(opened.frames).length > 0) break;
  }
  return opened;
}

describe("a recorded question", () => {
  test("opens the question dialog once, with Codex's options", async () => {
    const { frames } = await asked();
    const forwards = questions(frames);
    expect(forwards).toHaveLength(1);
    expect(forwards[0]!.tool_name).toBe("AskUserQuestion");
    expect(forwards[0]!.input).toEqual({
      questions: [
        {
          question: "Which colour do you prefer?",
          multiSelect: false,
          options: [{ label: "red" }, { label: "blue" }],
        },
      ],
    });
  });

  test("is a tool use of the message's own id, and none of the message's text is sent", async () => {
    const { frames } = await asked();
    const forward = questions(frames)[0]!;
    const use = frames.find((f) => f.type === "tool_use");
    expect(use).toMatchObject({ tool_name: "AskUserQuestion", tool_use_id: forward.tool_use_id!, input: forward.input });
    expect(frames.indexOf(use!)).toBeLessThan(frames.indexOf(forward));
    const said = frames.flatMap((f) => (f.type === "assistant_text" ? [f.text] : [])).join("");
    expect(said).not.toContain("Which colour do you prefer?");
  });

  test("the whole recording asks only once", async () => {
    const { transport, frames } = await openedEngine();
    for (const line of recordedInbound("user-input")) transport.deliver(line);
    expect(questions(frames)).toHaveLength(1);
  });

  test("an answer goes in by turn/steer, as the recording's did", async () => {
    const { engine, transport, frames } = await asked();
    engine.handleQuestionAnswer({
      type: "question_answer",
      request_id: questions(frames)[0]!.request_id,
      answers: { "Which colour do you prefer?": "blue" },
    });

    const steers = transport.requests("turn/steer");
    expect(steers).toHaveLength(1);
    const recorded = recordedSent("user-input", "turn/steer")[0]!;
    expect(steers[0]!.params.expectedTurnId).toBe(recorded.expectedTurnId);
    expect(steers[0]!.params.input).toEqual(recorded.input);
    expect(steers[0]!.params.input[0].text).toContain("blue");
  });

  test("a reply in the user's own words goes in the same way", async () => {
    const { engine, transport, frames } = await asked();
    engine.handleQuestionAnswer({
      type: "question_answer",
      request_id: questions(frames)[0]!.request_id,
      response: "neither, use green",
    });
    expect(transport.requests("turn/steer")[0]!.params.input[0].text).toBe("neither, use green");
  });

  test("a question is answered once", async () => {
    const { engine, transport, frames } = await asked();
    const answer = {
      type: "question_answer" as const,
      request_id: questions(frames)[0]!.request_id,
      answers: { "Which colour do you prefer?": "red" },
    };
    engine.handleQuestionAnswer(answer);
    engine.handleQuestionAnswer(answer);
    expect(transport.requests("turn/steer")).toHaveLength(1);
  });

  test("an answer that arrives after the turn ended opens the next turn", async () => {
    const { engine, transport, frames } = await asked();
    const request_id = questions(frames)[0]!.request_id;
    // The answer is still owed when the turn ends.
    const turnId = recordedSent("user-input", "turn/steer")[0]!.expectedTurnId;
    transport.push("turn/completed", { turn: { id: turnId, status: "completed" } });
    engine.handleQuestionAnswer({ type: "question_answer", request_id, answers: { "Which colour do you prefer?": "blue" } });
    expect(transport.requests("turn/steer")).toHaveLength(0);
    const starts = transport.requests("turn/start");
    expect(starts).toHaveLength(1);
    expect(starts[0]!.params.input[0].text).toBe("blue");
    // The question keeps its answer, and the card is told of the turn it did not open.
    const told = frames.map((f) => f.type);
    expect(told.lastIndexOf("tool_result")).toBeGreaterThan(told.lastIndexOf("turn_complete"));
    expect(frames.at(-1)).toMatchObject({ type: "follow_on_started", content: [{ type: "text", text: "blue" }] });
    await settle();
  });

  test("the card is told the turn does not wait for it", async () => {
    const { frames } = await asked();
    expect(questions(frames)[0]!.holds_turn).toBe(false);
  });

  test("an answer the ending turn does not take opens the next one instead", async () => {
    const { engine, transport, frames } = await asked();
    transport.refuse.add("turn/steer");
    engine.handleQuestionAnswer({ type: "question_answer", request_id: questions(frames)[0]!.request_id, response: "blue" });
    await settle();
    const turnId = recordedSent("user-input", "turn/steer")[0]!.expectedTurnId;
    transport.push("turn/completed", { turn: { id: turnId, status: "completed" } });
    await settle();
    expect(transport.requests("turn/start").map((r) => r.params.input[0].text)).toEqual(["blue"]);
    expect(frames.some((f) => f.type === "error")).toBe(false);
  });
});

describe("questions asked by message", () => {
  /** Codex's message asking `title`, in the turn the recording opened. */
  const message = (id: string, title: string, options: string[] | null) => ({
    turnId: recordedSent("user-input", "turn/steer")[0]!.expectedTurnId,
    item: { type: "agentMessage", id, text: title, delivery: "async", questions: [{ title, options }] },
  });

  test("two open at once are both kept, and each takes its own answer", async () => {
    const { engine, transport, frames } = await asked();
    transport.push("item/completed", message("call-2", "What name?", null));
    const [colour, name] = questions(frames);
    expect(name!.input).toEqual({ questions: [{ question: "What name?", multiSelect: false, options: [] }] });
    engine.handleQuestionAnswer({ type: "question_answer", request_id: name!.request_id, answers: { "What name?": "Halcyon" } });
    engine.handleQuestionAnswer({
      type: "question_answer",
      request_id: colour!.request_id,
      answers: { "Which colour do you prefer?": "blue" },
    });
    expect(frames.flatMap((f) => (f.type === "tool_result" ? [f.tool_use_id] : []))).toEqual([
      name!.tool_use_id!,
      colour!.tool_use_id!,
    ]);
    const said = transport.requests("turn/steer").map((r) => r.params.input[0].text);
    expect(said[0]).toContain("Halcyon");
    expect(said[1]).toContain("blue");
  });

  test("one whose choices cannot be read opens no dialog, and its words are said instead", async () => {
    const { transport, frames } = await asked();
    const before = frames.length;
    transport.push("item/completed", message("call-2", "Which size?", [{ label: "S" }, " "] as unknown as string[]));
    const since = frames.slice(before);
    expect(questions(since)).toEqual([]);
    expect(since.flatMap((f) => (f.type === "assistant_text" ? [f.text] : []))).toEqual(["Which size?"]);
  });

  test("a stop closes them, so an answer after it opens no turn", async () => {
    const { engine, transport, frames } = await asked();
    const { request_id } = questions(frames)[0]!;
    const turnId = recordedSent("user-input", "turn/steer")[0]!.expectedTurnId;
    transport.push("turn/completed", { turn: { id: turnId, status: "interrupted" } });
    const types = frames.map((f) => f.type);
    expect(types.indexOf("tool_result")).toBeGreaterThan(-1);
    expect(types.indexOf("tool_result")).toBeLessThan(types.indexOf("turn_cancelled"));
    engine.handleQuestionAnswer({ type: "question_answer", request_id, response: "blue" });
    expect(transport.requests("turn/start")).toHaveLength(0);
  });
});

describe("a recorded request that says it does not block", () => {
  /** Replay the recording up to its question, and hand back that request. */
  async function requested() {
    const clock = new HeldClock();
    const opened = await openedEngine({ after: clock.after });
    const lines = recordedInbound("native-question");
    const at = lines.findIndex((line) => line.method === "item/tool/requestUserInput");
    const request = lines[at]!;
    for (const line of lines.slice(0, at + 1)) opened.transport.deliver(line);
    return { ...opened, clock, request };
  }

  test("is left open: Tug answers nothing, and no deadline runs on it", async () => {
    const { engine, transport, frames, clock, request } = await requested();
    expect(request.params.isBlocking).toBe(false);
    await settle();
    expect(clock.armed()).toEqual([]);
    expect(transport.answerTo(request.id!)).toBeUndefined();
    expect(transport.requests("turn/steer")).toHaveLength(0);

    engine.handleQuestionAnswer({
      type: "question_answer",
      request_id: questions(frames)[0]!.request_id,
      answers: { "Which colour do you prefer?": "Blue" },
    });
    expect(transport.answerTo(request.id!)?.result).toEqual({ answers: { colour: { answers: ["Blue"] } } });
  });

  test("a turn that ends with it open leaves it unanswered", async () => {
    const { engine, transport, frames, request } = await requested();
    transport.push("serverRequest/resolved", { threadId: request.params.threadId, requestId: request.id });
    transport.push("turn/completed", { turn: { id: request.params.turnId, status: "interrupted" } });
    const asked = questions(frames)[0]!;
    const results = frames.filter((f) => f.type === "tool_result");
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ tool_use_id: asked.tool_use_id!, is_error: false });
    // Whoever still has the dialog up answers a question that is over.
    engine.handleQuestionAnswer({ type: "question_answer", request_id: asked.request_id, response: "Blue" });
    await settle();
    expect(transport.answerTo(request.id!)).toBeUndefined();
    expect(transport.requests("turn/start")).toHaveLength(0);
  });
});

describe("a question asked by request", () => {
  test("opens the same dialog and is answered in the request's own shape", async () => {
    const { engine, transport, frames } = await openedEngine();
    transport.ask(4, "item/tool/requestUserInput", {
      threadId: "t",
      turnId: "turn-1",
      itemId: "item-9",
      questions: [
        {
          id: "colour",
          header: "Colour",
          question: "Which colour?",
          options: [{ label: "red", description: "warm" }, { label: "blue" }],
        },
      ],
    });

    const forward = questions(frames)[0]!;
    expect(forward.input).toEqual({
      questions: [
        {
          question: "Which colour?",
          header: "Colour",
          multiSelect: false,
          options: [{ label: "red", description: "warm" }, { label: "blue" }],
        },
      ],
    });

    engine.handleQuestionAnswer({
      type: "question_answer",
      request_id: forward.request_id,
      answers: { "Which colour?": "blue" },
    });
    expect(transport.answerTo(4)?.result).toEqual({ answers: { colour: { answers: ["blue"] } } });
    expect(transport.requests("turn/steer")).toHaveLength(0);
  });
});
