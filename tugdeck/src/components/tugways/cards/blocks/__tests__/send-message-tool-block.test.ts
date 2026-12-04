/**
 * Pure-logic tests for `SendMessageToolBlock`'s wire-narrowing and
 * header composition, plus the dispatch registration pin
 * (`sendmessage` → `SendMessageToolBlock`).
 *
 * No DOM: `bun:test` pure-logic assertions only.
 *
 * @module components/tugways/cards/blocks/__tests__/send-message-tool-block
 */

import { describe, expect, test } from "bun:test";

import {
  SendMessageToolBlock,
  composeSendMessageHeaderTarget,
  composeSendMessageLabel,
  narrowSendMessageInput,
  sendMessageHasRun,
} from "../send-message-tool-block";
import type { JobItem } from "@/lib/code-session-store/select-jobs";
import type { ToolUseMessage } from "@/lib/code-session-store";
import { composeAgentTranscriptData } from "../task-tool-block";
import { collapseDefaultForMessage } from "../tool-collapse-defaults";
import { BESPOKE_FACTORY_BY_NAME } from "../../session-assistant-renderer-registrations";

describe("narrowSendMessageInput", () => {
  test("keeps the four wire fields", () => {
    expect(
      narrowSendMessageInput({
        to: "researcher",
        message: "start on task #1",
        summary: "assign task 1",
        notify_when_idle: true,
      }),
    ).toEqual({
      to: "researcher",
      message: "start on task #1",
      summary: "assign task 1",
      notify_when_idle: true,
    });
  });

  test("treats empty strings as absent and drops mistyped fields", () => {
    expect(
      narrowSendMessageInput({ to: "", message: 7, summary: null, notify_when_idle: "yes" }),
    ).toEqual({
      to: undefined,
      message: undefined,
      summary: undefined,
      notify_when_idle: undefined,
    });
  });

  test("returns {} for non-object input", () => {
    expect(narrowSendMessageInput(null)).toEqual({});
    expect(narrowSendMessageInput("x")).toEqual({});
  });
});

describe("composeSendMessageLabel", () => {
  test("prefers the summary the model wrote for the row", () => {
    expect(
      composeSendMessageLabel({ summary: "assign task 1", message: "Hello\nmore" }),
    ).toBe("assign task 1");
  });

  test("falls back to the message's first non-empty line", () => {
    expect(
      composeSendMessageLabel({ message: "\n  \nCheck the tests over there.\nThanks." }),
    ).toBe("Check the tests over there.");
  });

  test("is undefined for a pure idle subscription", () => {
    expect(composeSendMessageLabel({ to: "worker", notify_when_idle: true })).toBeUndefined();
  });
});

describe("composeSendMessageHeaderTarget", () => {
  test("joins recipient and label as one unit, the projection's shape", () => {
    expect(
      composeSendMessageHeaderTarget({ to: "worker", summary: "re-run suite" }),
    ).toBe("workerre-run suite");
  });

  test("is undefined when the input carries neither", () => {
    expect(composeSendMessageHeaderTarget({})).toBeUndefined();
  });
});

describe("a restarted run", () => {
  const job = (kind: JobItem["kind"]): JobItem => ({
    jobId: "a0d7f29090112c6fc",
    source: "claude",
    kind,
    toolUseId: "toolu_send",
    description: "restarted",
    status: "running",
    startedAtMs: 0,
    endedAtMs: null,
  });
  const child: ToolUseMessage = {
    kind: "tool_use",
    messageKey: "agent-child-toolu_c1",
    createdAt: 0,
    toolUseId: "toolu_c1",
    toolName: "Bash",
    input: { command: "ls" },
    status: "done",
    result: "a",
    structuredResult: null,
    parentToolUseId: "toolu_send",
    toolWallMs: null,
  };

  test("an agent row keyed by the call is a run, before any call arrives", () => {
    expect(sendMessageHasRun(job("agent"), undefined)).toBe(true);
  });

  test("the run's calls alone are a run, as on a reload with no row", () => {
    const data = composeAgentTranscriptData({}, {}, [child]);
    expect(sendMessageHasRun(undefined, data)).toBe(true);
  });

  test("a SendMessage that restarts nothing is the plain block", () => {
    expect(sendMessageHasRun(undefined, undefined)).toBe(false);
    // The restart echo alone narrows to nothing to draw.
    const echo = composeAgentTranscriptData({}, {}, []);
    expect(sendMessageHasRun(undefined, echo)).toBe(false);
    // Another kind of row under the same id is not an agent run.
    expect(sendMessageHasRun(job("bash"), undefined)).toBe(false);
  });

  const call = (structuredResult: unknown): ToolUseMessage => ({
    kind: "tool_use",
    messageKey: "m",
    createdAt: 0,
    toolUseId: "toolu_send",
    toolName: "SendMessage",
    input: { to: "a0d7f29", message: "again" },
    status: "done",
    result: null,
    structuredResult,
    toolWallMs: null,
  });

  test("a restart answer mounts open on reload; a plain delivery stays collapsed", () => {
    expect(collapseDefaultForMessage(call({ success: true, resumedAgentId: "a0d7f29090112c6fc" }))).toBe(false);
    expect(collapseDefaultForMessage(call({ success: true, message: "Message sent" }))).toBe(true);
    expect(collapseDefaultForMessage(call(null))).toBe(true);
  });
});

describe("dispatch registration", () => {
  test("sendmessage → SendMessageToolBlock", () => {
    expect(BESPOKE_FACTORY_BY_NAME.get("sendmessage")).toBe(SendMessageToolBlock);
  });
});
