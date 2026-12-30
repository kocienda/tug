/**
 * now-line — what a running turn is doing at this moment, in words.
 *
 * The rows of a transcript say what a turn has done, and may be compressed.
 * This says its present, which never is: the state, what it is about, and for
 * how long. It answers for every state a turn can be in, so the line it feeds
 * is never blank while a turn runs, and it names a call only while that call
 * is being written or is running.
 *
 * A call is named by `callWords`, the words its own row uses, so the line and
 * the row above it cannot disagree.
 *
 * Pure, and it reads no clock: it says when the state began, so its answer
 * holds still for as long as the state does.
 *
 * @module lib/now-line
 */

import { classifyApiRetry } from "@/lib/api-retry";
import type { Message, ToolUseMessage } from "@/lib/code-session-store";
import { phaseCanInterrupt } from "@/lib/code-session-store/lifecycle-state";
import {
  type ActiveTurnSnapshot,
  type CodeSessionSnapshot,
  isQuestionCall,
  questionHoldsTurn,
} from "@/lib/code-session-store/types";
import { COMPACTING_BEAT_TEXT } from "@/lib/compaction-progress-store";
import { basename } from "@/lib/display-path";
import { formatBytes } from "@/lib/transfer-rate";
import { callWords, inputCompleteAt } from "@/lib/transcript-rows/head-text";


/** The session's state, as far as the line reads it. */
export interface NowLineInput
  extends Pick<ActiveTurnSnapshot, "messages" | "inputProgress" | "inputLandedAt" | "lastHeardAt">,
    Pick<
    CodeSessionSnapshot,
    | "phase"
    | "transportState"
    | "transportDowntimeSegmentStartedAt"
    | "interruptInFlight"
    | "interruptInFlightSegmentStartedAt"
    | "interruptInFlightIntervals"
    | "stopStalled"
    | "streamStalled"
    | "apiRetry"
    | "compacting"
    | "compactingSince"
    | "pendingApproval"
    | "pendingQuestion"
    | "pendingAsk"
    | "pendingAskSince"
    | "awaitingApprovalSegmentStartedAt"
    | "commandDescriptions"
  > {
  /** When the running turn began, or `null` when none is held. */
  submitAt: number | null;
}

/** The parts of the line. How long it has stood is counted from `since`. */
export interface NowLine {
  /** The state in words: `Writing a Bash call`. */
  state: string;
  /** What the state is about: a call's words, a file, a reason. */
  subject?: string;
  /** How much has been written, while a call is: `2.1 kB`. */
  size?: string;
  /** The call the line names, when it names one. */
  callId?: string;
  /** When the state began, or `null` when nothing says. */
  since: number | null;
}

/** What the line says, or `null` when no turn is running. */
export function nowLine(input: NowLineInput): NowLine | null {
  if (!phaseCanInterrupt(input.phase)) return null;
  return overlay(input) ?? work(input);
}

/**
 * A condition that holds the turn whatever it was doing. The order is the one
 * the STATE cell reads by (`sessionSessionPhaseKey`), so the two agree.
 */
function overlay(input: NowLineInput): NowLine | null {
  if (input.transportState !== "online") {
    return {
      state: input.transportState === "offline" ? "Disconnected" : "Reconnecting",
      since: input.transportDowntimeSegmentStartedAt,
    };
  }
  if (input.interruptInFlight) return { state: "Interrupting", since: input.interruptInFlightSegmentStartedAt };
  if (input.stopStalled) {
    // The wait began when the stop was asked for, which its closed interval holds.
    const asked = input.interruptInFlightIntervals[input.interruptInFlightIntervals.length - 1];
    return { state: "Stop not answered", since: asked?.[0] ?? input.lastHeardAt };
  }
  if (input.pendingAsk !== null) {
    return { state: "Waiting for your answer", subject: input.pendingAsk.title, since: input.pendingAskSince };
  }
  if (input.phase === "awaiting_approval") return waitingForUser(input);
  if (input.compacting) return { state: COMPACTING_BEAT_TEXT, since: input.compactingSince };
  if (input.apiRetry !== null) {
    const { attempt, maxRetries, error, errorStatus } = input.apiRetry;
    return {
      state: "Retrying",
      subject: `${classifyApiRetry(error, errorStatus).label}, try ${attempt} of ${maxRetries}`,
      since: input.lastHeardAt ?? input.submitAt,
    };
  }
  return null;
}

/** The turn is held on a dialog: a question, or a call to be allowed. */
function waitingForUser(input: NowLineInput): NowLine {
  const since = input.awaitingApprovalSegmentStartedAt;
  const approval = input.pendingApproval;
  if (approval === null) {
    const question = questionHoldsTurn(input.pendingQuestion) ? input.pendingQuestion?.question : undefined;
    return { state: "Waiting for your answer", subject: question, since };
  }
  const call = pendingCalls(input.messages).find((one) => one.toolUseId === approval.tool_use_id);
  const tool = call?.toolName ?? approval.tool_name;
  return {
    state: tool === undefined ? "Waiting for you to allow a call" : `Waiting for you to allow ${aCall(tool)}`,
    subject: call && callWords(call, input.commandDescriptions),
    callId: call?.toolUseId,
    since,
  };
}

/** What the turn is doing when nothing holds it. */
function work(input: NowLineInput): NowLine {
  const calls = pendingCalls(input.messages);
  const running = calls.filter((call) => hasInput(call, input));
  // A tool runs in silence for as long as it takes. In any other state the
  // next word is the model's, and its silence is the news.
  if (running.length === 0 && input.streamStalled) {
    return { state: "No word from the model", since: input.lastHeardAt ?? input.submitAt };
  }
  const written = calls.filter((call) => !hasInput(call, input)).pop();
  if (written !== undefined) return writing(written, input);
  if (running.length > 0) return runningCalls(running, input);

  const last = input.messages.filter(isTopLevel).pop();
  if (last?.kind === "assistant_thinking") return { state: "Thinking", since: last.createdAt };
  if (last?.kind === "assistant_text") return { state: "Answering", since: last.createdAt };
  return { state: "Waiting for the model", since: waitingSince(input) };
}

function writing(call: ToolUseMessage, input: NowLineInput): NowLine {
  const progress = input.inputProgress[call.toolUseId];
  return {
    state: `Writing ${aCall(call.toolName)}`,
    subject: progress?.path === undefined ? undefined : basename(progress.path),
    size: progress === undefined || progress.bytes === 0 ? undefined : formatBytes(progress.bytes),
    callId: call.toolUseId,
    since: call.createdAt,
  };
}

/** Of several, the one that has run longest is named: it is the one waited on. */
function runningCalls(calls: readonly ToolUseMessage[], input: NowLineInput): NowLine {
  const startOf = (call: ToolUseMessage): number => inputCompleteAt(call, input.inputLandedAt) ?? call.createdAt;
  const longest = calls.reduce((a, b) => (startOf(b) < startOf(a) ? b : a));
  const subject = callWords(longest, input.commandDescriptions);
  // A command's own words say what it is; any other call needs its tool's name.
  const alone = longest.toolName === "Bash" && subject !== undefined ? "Running" : `Running ${aCall(longest.toolName)}`;
  return {
    state: calls.length === 1 ? alone : `Running ${calls.length} calls`,
    subject: subject ?? (calls.length === 1 ? undefined : toolWord(longest.toolName)),
    callId: longest.toolUseId,
    since: startOf(longest),
  };
}

const isTopLevel = (message: Message): boolean =>
  message.kind !== "tool_use" || message.parentToolUseId === undefined;

/**
 * The turn's own calls that have not ended. A subagent's calls are its
 * block's to show, and a question is the user's to answer, not a call at work.
 */
function pendingCalls(messages: readonly Message[]): ToolUseMessage[] {
  return messages.filter(
    (message): message is ToolUseMessage =>
      message.kind === "tool_use" &&
      message.status === "pending" &&
      isTopLevel(message) &&
      !(isQuestionCall(message.toolName) && inputFilled(message)),
  );
}

const inputFilled = (call: ToolUseMessage): boolean =>
  call.input !== null && typeof call.input === "object" && Object.keys(call.input).length > 0;

const hasInput = (call: ToolUseMessage, input: NowLineInput): boolean =>
  inputCompleteAt(call, input.inputLandedAt) !== undefined;

/** The model has been waited on since the last thing that happened in the turn. */
function waitingSince({ messages, submitAt }: NowLineInput): number | null {
  const times = messages.map((message) =>
    message.kind === "tool_use" ? message.createdAt + (message.toolWallMs ?? 0) : message.createdAt,
  );
  if (submitAt !== null) times.push(submitAt);
  return times.length === 0 ? null : times.reduce((a, b) => Math.max(a, b));
}

/** A tool's name as a person says it: an MCP tool's without its server. */
const toolWord = (toolName: string): string => toolName.replace(/^mcp__.+?__(?=.)/, "");

/** `a Bash call`, `an Edit call`. */
function aCall(toolName: string): string {
  const word = toolWord(toolName);
  return `${/^[aeiou]/i.test(word) ? "an" : "a"} ${word} call`;
}
