/**
 * rows — a turn's calls gathered into the few rows the transcript draws.
 *
 * The rules:
 *
 *   1. A row is born where its first call stands, and it never moves.
 *   2. The next call of the same kind joins the row while nothing else has
 *      been painted between them. Anything that has, a sentence as much as a
 *      call of another kind, closes the row for good.
 *   3. A row only gains. The one call that leaves is one Tug's own hook
 *      corrected, which never ran and paints nothing. It keeps its place
 *      even so, because rows on either side of it may already be drawn.
 *   4. A call whose kind is not known yet is not in any row, and neither is a
 *      call after it. So no call is ever placed and then moved.
 *
 * Every prefix of a turn's messages therefore gives the rows its longer ones
 * start with. A call of no kind stands in a row of its own, and so does a lone
 * call of any kind.
 *
 * Pure. What a message's live text is, and what the transcript would mount for
 * a call, are the caller's to know, and it hands them in ({@link RowReaders}).
 *
 * @module lib/transcript-rows/rows
 */

import type { AssistantText, AssistantThinking, Message, ToolUseMessage } from "@/lib/code-session-store";

import { type CallKind, callKind } from "./call-kind";

/** The kinds a grouped row can be of. */
export type GroupKind = "read" | "check" | "edit";
/** The kinds a row with a head can be of. */
export type RowKind = GroupKind | "records";

/** One message of an assistant row, as far as its rows are concerned. */
export type RowItem =
  | {
      type: "call";
      toolUseId: string;
      /** `null` until the input it depends on has arrived. */
      kind: CallKind | null;
      /** Tug's hook declined it, so it holds its place and shows nothing. */
      corrected: boolean;
    }
  /** Something else the reader sees. */
  | { type: "paints" };

interface RowBase {
  /** Made from the row's first call, which is Claude's own and outlives a replay. */
  key: string;
  /** The calls to draw, oldest first. Empty when every one was corrected. */
  callIds: readonly string[];
}

export type TranscriptRow =
  | (RowBase & { type: "group"; kind: GroupKind })
  | (RowBase & { type: "records" })
  | (RowBase & { type: "other" });

/** The key of the row whose first call is `toolUseId`. */
export const rowKey = (toolUseId: string): string => `row:${toolUseId}`;

/** The rows `items` make, in order. */
export const transcriptRows = (items: readonly RowItem[]): TranscriptRow[] => rowsSoFar(items).rows;

/** The rows `items` make, and whether the last of them may still gain a call. */
export function rowsSoFar(items: readonly RowItem[]): { rows: TranscriptRow[]; lastIsOpen: boolean } {
  const rows: (TranscriptRow & { callIds: string[] })[] = [];
  /** The kind the next call must be of to join the last row. */
  let open: CallKind | null = null;
  for (const item of items) {
    if (item.type === "paints") {
      open = null;
      continue;
    }
    if (item.kind === null) break;
    const callIds = item.corrected ? [] : [item.toolUseId];
    if (item.kind !== "other" && item.kind === open) {
      rows[rows.length - 1].callIds.push(...callIds);
      continue;
    }
    open = item.kind;
    const key = rowKey(item.toolUseId);
    if (item.kind === "other") rows.push({ type: "other", key, callIds });
    else if (item.kind === "record") rows.push({ type: "records", key, callIds });
    else rows.push({ type: "group", kind: item.kind, key, callIds });
  }
  return { rows, lastIsOpen: open !== null && open !== "other" };
}

/** What the transcript knows of a message that the message does not say. */
export interface RowReaders {
  /**
   * The text a message shows now, which while it streams is in no snapshot.
   * Empty for one the transcript leaves out.
   */
  textOf(message: AssistantText | AssistantThinking): string;
  /** A call of this tool never paints. */
  neverPaints(call: ToolUseMessage): boolean;
  /** Tug's own hook declined the call and told the model to write it again. */
  corrected(call: ToolUseMessage): boolean;
}

/**
 * One assistant row's messages as items. A message that never paints gives
 * none, so it cannot part two rows that stand together on screen. `turnOver`
 * says no input is still to come.
 */
export function rowItems(messages: readonly Message[], readers: RowReaders, turnOver = false): RowItem[] {
  const items: RowItem[] = [];
  for (const message of messages) {
    switch (message.kind) {
      case "assistant_text":
      case "assistant_thinking":
        if (readers.textOf(message).trim() !== "") items.push({ type: "paints" });
        break;
      case "system_note":
        // A note of no named source has no renderer.
        if (message.source !== "other") items.push({ type: "paints" });
        break;
      case "tool_use":
        // A subagent's call is drawn inside its parent's block.
        if (message.parentToolUseId !== undefined || readers.neverPaints(message)) break;
        items.push({
          type: "call",
          toolUseId: message.toolUseId,
          kind: callKind(message, turnOver),
          corrected: readers.corrected(message),
        });
        break;
      default:
        // A user's words are their own row, and a shell or refs exchange its own turn.
        break;
    }
  }
  return items;
}
