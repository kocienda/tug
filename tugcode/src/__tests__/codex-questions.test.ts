import { describe, expect, test } from "bun:test";

import type { OutboundMessage } from "@tugproto/outbound";

import { openedEngine, recordedInbound, recordedSent, settle } from "./codex-fixture.ts";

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
    await settle();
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
