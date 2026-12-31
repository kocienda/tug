/**
 * transcript-worked — which parts of one assistant row a finished turn's
 * "Worked" row takes under it.
 *
 * What is condensed is the work: the calls, the heads over them, the thinking, and
 * what the model said between calls. What stays is the answer, which is the
 * text after the last call, every note, any call that drew a chart, which the
 * reader asked to see, and every report: a row of checks, and any other call
 * that reported. A row with no answer condenses nothing, since nothing would be
 * left to say what came of it.
 *
 * The pictures the work made or looked at stay too, though the calls that name
 * them are condensed: they stand as one strip of thumbnails between this row and the
 * answer (`transcript-turn-strip`). The strip is no message, so it is in no
 * set here, and nothing about it depends on whether the work is open.
 *
 * The transcript and Find's index both read the row here, so what is hidden
 * is what is not searched.
 *
 * @module components/tugways/cards/transcript-worked
 */

import type { Message, ToolUseMessage } from "@/lib/code-session-store";
import type { PropertyStore } from "@/lib/property-store";
import { workedLine } from "@/lib/transcript-rows/head-text";
import { type WorkStretch, type WorkSummaries, writtenLine } from "@/lib/transcript-rows/work-summary";

import { BashToolBlock, composeTerminalData, narrowStructured } from "./blocks/bash-tool-block";
import { extractTextOutput, isTugCorrectedCall, renderedToolBlock } from "./session-assistant-renderer-dispatch";
import { neverPaints, shownText, type TurnRows } from "./transcript-turn-rows";

export interface WorkedRow {
  /** The row's key in the card's expansion state. */
  key: string;
  /** The messages under the row, by `messageKey`. A head goes with its own row's first call. */
  condensed: ReadonlySet<string>;
  /** The calls among them, oldest first; never empty. */
  calls: readonly ToolUseMessage[];
}

/** The stretch of work the row stands for. */
export const workedStretch = ({ calls }: Pick<WorkedRow, "calls">): WorkStretch => ({
  scope: "turn",
  firstCall: calls[0].toolUseId,
  lastCall: calls[calls.length - 1].toolUseId,
});

/** The row's line: the one written for exactly its work, and what the work came to until there is one. */
export function workedTitle(work: Pick<WorkedRow, "calls">, summaries: WorkSummaries): string | undefined {
  return writtenLine(summaries, workedStretch(work)) ?? workedLine(work.calls);
}

/** The row's key. Its first call is Claude's own and outlives a replay. */
const workedKey = (toolUseId: string): string => `worked:${toolUseId}`;

function drewChart(call: ToolUseMessage): boolean {
  if (call.status === "pending" || renderedToolBlock(call) !== BashToolBlock) return false;
  const structured = narrowStructured(call.structuredResult);
  return composeTerminalData(structured, extractTextOutput(call.result), call.status === "error").charts.length > 0;
}

/**
 * The "Worked" row over `messages`, one assistant row's slice of a finished turn, or
 * `null` when it has nothing to condense or no answer to leave standing. `rows`
 * are the grouped rows the same messages are drawn as, and `reported` the calls
 * that reported (`reportedCalls`).
 */
export function workedRow(
  messages: readonly Message[],
  turnKey: string,
  streamingStore: PropertyStore,
  rows: TurnRows | null,
  reported: ReadonlySet<string>,
): WorkedRow | null {
  const calls = messages.filter(
    (message): message is ToolUseMessage =>
      message.kind === "tool_use" &&
      message.parentToolUseId === undefined &&
      !neverPaints(message) &&
      !isTugCorrectedCall(message),
  );
  if (calls.length === 0) return null;
  const lastCall = messages.indexOf(calls[calls.length - 1]);
  const textOf = shownText(messages, turnKey, streamingStore);
  // An error Claude Code wrote in place of a reply is not an answer.
  const answered = messages
    .slice(lastCall + 1)
    .some((message) => message.kind === "assistant_text" && message.apiError === undefined && textOf(message).trim() !== "");
  if (!answered) return null;

  // A chart or a report inside a grouped row keeps the row, whose head stands for it.
  const kept = new Set<string>();
  for (const call of calls) {
    const row = rows?.rowOf.get(call.toolUseId);
    if (row?.kind !== "check" && !reported.has(call.toolUseId) && !drewChart(call)) continue;
    kept.add(call.toolUseId);
    for (const one of row?.calls ?? []) kept.add(one.toolUseId);
  }
  const under = calls.filter((call) => !kept.has(call.toolUseId));
  if (under.length === 0) return null;

  const condensed = new Set(under.map((call) => call.messageKey));
  messages.forEach((message, at) => {
    const said = message.kind === "assistant_text" && message.apiError === undefined && at < lastCall;
    if (said || message.kind === "assistant_thinking") condensed.add(message.messageKey);
  });
  return { key: workedKey(calls[0].toolUseId), condensed, calls: under };
}
