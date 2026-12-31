/**
 * now-line — what a running turn is doing at this moment, in words.
 *
 * The rows of a transcript say what a turn has done, and may be compressed.
 * This says its present, which never is: the state, and for how long. It
 * answers for every state a turn can be in, so the line it feeds is never
 * blank while a turn runs, and it names a call only while that call is being
 * written or is running.
 *
 * It has two readings. At the foot of the turn the call's own row stands just
 * above and says which work it is, so the line says only what kind:
 * `Reading a file`, `Running a command` (`foot`). Read apart from the
 * transcript, as a copied line is, it says which as well.
 *
 * There a call is said verb first, `Reading parser.ts`, or by the words it has
 * of its own. Its subject is `callWords`, the words its own row uses, so the
 * two cannot disagree. The session digest says the same calls
 * and waits in the same words (`narrate_tool` in tugcast's
 * `session_digest.rs`), and `__tests__/fixtures/session-present.json` holds the
 * two together: a change of wording is an edit there first.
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
  type ControlRequestForward,
  isQuestionCall,
  questionHoldsTurn,
} from "@/lib/code-session-store/types";
import { COMPACTING_BEAT_TEXT } from "@/lib/compaction-progress-store";
import { basename } from "@/lib/display-path";
import { callKind } from "@/lib/transcript-rows/call-kind";
import { callWords, inputCompleteAt, ownWords } from "@/lib/transcript-rows/head-text";

type TurnParts = Pick<ActiveTurnSnapshot, "messages" | "inputProgress" | "inputLandedAt" | "lastHeardAt">;

const NO_TURN: TurnParts = { messages: [], inputProgress: {}, inputLandedAt: {}, lastHeardAt: null };

/** The session's state, as far as the line reads it. */
export interface NowLineInput
  extends TurnParts,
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

/** The same, as a session store's snapshot holds it. */
export type NowLineSnapshot = Omit<NowLineInput, keyof TurnParts | "submitAt"> &
  Pick<CodeSessionSnapshot, "activeTurn">;

/** A state in words, and what it is about. */
interface Phrase {
  /** The state: `Reading`, `Thinking`, or a call's own words. */
  state: string;
  /** What the state is about: a file, a command, a reason. */
  subject?: string;
  /**
   * How the subject follows the state: as a verb's object, or as what is
   * waited for. Absent, it stands apart.
   */
  join?: "object" | "awaited";
}

/** The parts of the line. How long it has stood is counted from `since`. */
export interface NowLine extends Phrase {
  /**
   * What to say at the foot of the turn in place of the state and its subject,
   * where what stands above already says which work it is.
   */
  foot?: string;
  /** The call the line names, when it names one. */
  callId?: string;
  /** When the state began, or `null` when nothing says. */
  since: number | null;
}

/** The state and its subject as one run of text. */
export function nowLineWords({ state, subject, join }: Phrase): string {
  if (subject === undefined) return state;
  return `${state}${join === "object" ? " " : join === "awaited" ? ": " : " · "}${subject}`;
}

/** What the line says, or `null` when no turn is running. */
export function nowLine(input: NowLineInput): NowLine | null {
  if (!phaseCanInterrupt(input.phase)) return null;
  return overlay(input) ?? work(input);
}

/** What the line says of a session, from its store's snapshot. */
export function sessionNowLine(snapshot: NowLineSnapshot): NowLine | null {
  return nowLine({
    ...snapshot,
    ...(snapshot.activeTurn ?? NO_TURN),
    submitAt: snapshot.activeTurn?.submitAt ?? null,
  });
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
  if (input.interruptInFlight) return { state: "Stopping", since: input.interruptInFlightSegmentStartedAt };
  if (input.stopStalled) {
    // The wait began when the stop was asked for, which its closed interval holds.
    const asked = input.interruptInFlightIntervals[input.interruptInFlightIntervals.length - 1];
    return { state: "Still trying to stop", since: asked?.[0] ?? input.lastHeardAt };
  }
  if (input.pendingAsk !== null) {
    return { ...awaited(YOUR_ANSWER, input.pendingAsk.title), foot: YOUR_ANSWER, since: input.pendingAskSince };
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
    const question = questionHoldsTurn(input.pendingQuestion) ? input.pendingQuestion : null;
    return { ...awaited(YOUR_ANSWER, question === null ? undefined : questionWords(question)), foot: YOUR_ANSWER, since };
  }
  // A subagent's call is asked about too, and it is among the turn's messages.
  const call = input.messages.find(
    (one): one is ToolUseMessage => one.kind === "tool_use" && one.toolUseId === approval.tool_use_id,
  );
  const phrase =
    call !== undefined
      ? runningPhrase(call, input)
      : approval.tool_name === undefined
        ? undefined
        : verbPhrase(approval.tool_name, undefined);
  return {
    ...awaited("Waiting for permission", phrase && nowLineWords(phrase)),
    foot: "Waiting for your permission",
    callId: call !== undefined && isTopLevel(call) ? call.toolUseId : undefined,
    since,
  };
}

const YOUR_ANSWER = "Waiting for your answer";

const awaited = (state: string, subject: string | undefined): Phrase =>
  subject === undefined ? { state } : { state, subject, join: "awaited" };

/** A question in a few words: its first one's header, else its text. */
function questionWords(asked: ControlRequestForward): string | undefined {
  const questions = (asked.input as { questions?: unknown } | null | undefined)?.questions;
  const first = (Array.isArray(questions) ? questions[0] : undefined) as
    | { header?: unknown; question?: unknown }
    | null
    | undefined;
  return [first?.header, first?.question, asked.question].find(
    (words): words is string => typeof words === "string" && words !== "",
  );
}

/** What the turn is doing when nothing holds it. */
function work(input: NowLineInput): NowLine {
  const calls = pendingCalls(input.messages);
  const running = calls.filter((call) => hasInput(call, input));
  // A tool runs in silence for as long as it takes. In any other state the
  // next word is the model's, and its silence is the news.
  if (running.length === 0 && input.streamStalled) {
    return { state: "Waiting for the model to respond", since: input.lastHeardAt ?? input.submitAt };
  }
  const written = calls.filter((call) => !hasInput(call, input)).pop();
  if (written !== undefined) return writing(written, input);
  if (running.length > 0) return runningCalls(running, input);

  const last = input.messages.filter(isTopLevel).pop();
  if (last?.kind === "assistant_text") return { state: "Answering", since: last.createdAt };
  // Whether or not it has sent a thought, the model has the turn.
  return { state: "Thinking", since: thinkingSince(input) };
}

function writing(call: ToolUseMessage, input: NowLineInput): NowLine {
  const progress = input.inputProgress[call.toolUseId];
  return {
    ...writingPhrase(call.toolName, progress?.path === undefined ? undefined : basename(progress.path)),
    foot: kindBeingWritten(call.toolName),
    callId: call.toolUseId,
    since: call.createdAt,
  };
}

/** Of several, the latest is named, as the row above names it, and they are counted. */
function runningCalls(calls: readonly ToolUseMessage[], input: NowLineInput): NowLine {
  const startOf = (call: ToolUseMessage): number => inputCompleteAt(call, input.inputLandedAt) ?? call.createdAt;
  const latest = calls[calls.length - 1];
  const phrase: Phrase =
    calls.length === 1
      ? runningPhrase(latest, input)
      : {
          state: countedWords(calls),
          subject: callWords(latest, input.commandDescriptions) ?? toolWord(latest.toolName),
        };
  return {
    ...phrase,
    foot: calls.length === 1 ? kindOfCall(latest) : countedWords(calls),
    callId: latest.toolUseId,
    since: startOf(latest),
  };
}

/** Several calls by what the row that holds them is called, and as calls when they are of several kinds. */
function countedWords(calls: readonly ToolUseMessage[]): string {
  const kinds = new Set(calls.map((call) => callKind(call)));
  const [kind] = kinds;
  if (kinds.size === 1 && kind === "check") return `Running ${calls.length} checks`;
  if (calls.every((call) => call.toolName === "Read")) return `Reading ${calls.length} files`;
  if (kinds.size === 1 && kind === "read") return `Running ${calls.length} reads`;
  if (kinds.size === 1 && kind === "edit") return `Making ${calls.length} changes`;
  return `Running ${calls.length} calls`;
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

/** The model has had the turn since the last thing in it that was not a thought. */
function thinkingSince({ messages, submitAt }: NowLineInput): number | null {
  const others = messages.filter((message) => message.kind !== "assistant_thinking");
  const times = others.map((message) =>
    message.kind === "tool_use" ? message.createdAt + (message.toolWallMs ?? 0) : message.createdAt,
  );
  if (submitAt !== null) times.push(submitAt);
  return times.length === 0 ? null : times.reduce((a, b) => Math.max(a, b));
}

/** A tool's verb, and what the line says while it has no subject. */
const VERBS: ReadonlyMap<string, { verb: string; alone: string }> = new Map(
  Object.entries({
    Read: { verb: "Reading", alone: "Reading" },
    Write: { verb: "Writing", alone: "Writing" },
    Edit: { verb: "Editing", alone: "Editing" },
    MultiEdit: { verb: "Editing", alone: "Editing" },
    NotebookEdit: { verb: "Editing", alone: "Editing" },
    Grep: { verb: "Searching", alone: "Searching" },
    Glob: { verb: "Finding", alone: "Finding files" },
    Bash: { verb: "Running", alone: "Running a command" },
    Skill: { verb: "Running", alone: "Running a skill" },
    AskUserQuestion: { verb: "Asking", alone: "Asking a question" },
  }),
);

/** What kind of work a tool does, for a tool that says so before its input is known. */
const KINDS: ReadonlyMap<string, string> = new Map(
  Object.entries({
    Read: "Reading a file",
    Write: "Writing a file",
    Edit: "Editing a file",
    MultiEdit: "Editing a file",
    NotebookEdit: "Editing a file",
    Grep: "Searching",
    Glob: "Finding files",
    WebFetch: "Reading a web page",
    WebSearch: "Searching the web",
    AskUserQuestion: "Asking a question",
  }),
);

/** A tool that is run, by what is run: a command, an agent or a skill. */
function whatIsRun(toolName: string): string | undefined {
  if (toolName === "Bash") return "a command";
  if (toolName === "Agent" || toolName === "Task") return "an agent";
  // A skill can be a tool of its own, named after its plugin.
  if (toolName === "Skill" || (toolName.includes(":") && !toolName.startsWith("mcp__"))) return "a skill";
  return undefined;
}

/** What kind of work a running call is. Which work is its row's to say. */
function kindOfCall(call: ToolUseMessage): string {
  if (callKind(call) === "check") return "Running a check";
  const run = whatIsRun(call.toolName);
  return KINDS.get(call.toolName) ?? (run === undefined ? `Using ${toolWord(call.toolName)}` : `Running ${run}`);
}

/** The same of a call still being written. Nothing runs yet, so what would be run is being prepared. */
const kindBeingWritten = (toolName: string): string => KINDS.get(toolName) ?? preparing(toolName);

const preparing = (toolName: string): string =>
  `Preparing ${whatIsRun(toolName) ?? `to use ${toolWord(toolName)}`}`;

/** A call at work: its own words, else its tool's verb and its subject. */
function runningPhrase(call: ToolUseMessage, input: NowLineInput): Phrase {
  const own = ownWords(call, input.commandDescriptions);
  if (own !== undefined) return { state: own };
  return verbPhrase(call.toolName, skillOf(call) ?? callWords(call, input.commandDescriptions));
}

/** A tool with no verb is run, by its name. */
function verbPhrase(toolName: string, subject: string | undefined): Phrase {
  const known = VERBS.get(toolName);
  if (known === undefined) return { state: `Running ${toolWord(toolName)}`, subject };
  return subject === undefined ? { state: known.alone } : { state: known.verb, subject, join: "object" };
}

/**
 * A call still being written, by the same verb. Nothing runs yet, so a tool
 * that would be run is being prepared.
 */
function writingPhrase(toolName: string, file: string | undefined): Phrase {
  if (whatIsRun(toolName) === undefined && VERBS.has(toolName)) return verbPhrase(toolName, file);
  return { state: preparing(toolName), subject: file };
}

/** The skill a call runs, without its plugin. */
function skillOf(call: ToolUseMessage): string | undefined {
  if (call.toolName !== "Skill") return undefined;
  const { command, name, skill } = (call.input ?? {}) as Record<string, unknown>;
  const id = [command, name, skill].find((one): one is string => typeof one === "string" && one !== "");
  return id?.slice(id.lastIndexOf(":") + 1);
}

/** A tool named as a person says it: without its server, or without its plugin. */
const toolWord = (toolName: string): string => toolName.replace(/^(mcp__.+?__|[\w.-]+:)(?=[^:]+$)/, "");
