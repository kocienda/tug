/**
 * transcript-turn-rows — one assistant row's calls as the grouped rows the
 * switches ask for, keyed by call.
 *
 * The transcript and Find's index both lay a turn out through this, so a row
 * that is drawn is a row that is searched.
 *
 * @module components/tugways/cards/transcript-turn-rows
 */

import type { AssistantText, AssistantThinking, Message, ToolUseMessage } from "@/lib/code-session-store";
import type { PropertyStore } from "@/lib/property-store";
import { type GroupKind, rowItems, type RowKind, rowsSoFar, type TranscriptRow } from "@/lib/transcript-rows/rows";
import type { TranscriptView } from "@/lib/transcript-view-store";

import { isTugCorrectedCall, NullToolBlock, resolveToolBlock } from "./session-assistant-renderer-dispatch";

/**
 * Claude Code's canned replies to a `/compact` dispatch. Both are
 * acknowledgements of the compaction, not the model addressing the user, and
 * both appear in real transcripts (`Compacted` on older builds, `No response
 * requested.` on current ones). A turn whose only assistant content is one of
 * these is a compaction boundary, so the transcript draws it as a standalone
 * divider rather than an assistant turn, and leaves the reply out.
 */
const COMPACT_ACKNOWLEDGEMENTS: ReadonlySet<string> = new Set(["Compacted", "No response requested."]);

export function isCompactAcknowledgement(text: string): boolean {
  return COMPACT_ACKNOWLEDGEMENTS.has(text.trim());
}

interface RowOfCalls<Kind extends RowKind> {
  key: string;
  kind: Kind;
  /** Its calls, oldest first; never empty. */
  calls: readonly ToolUseMessage[];
}

/** A stretch of one kind of call, drawn as a block above them. */
export type GroupedRow = RowOfCalls<GroupKind>;
/** A stretch of calls that kept a record of the work, drawn as one quiet line. */
export type RecordsRow = RowOfCalls<"records">;
/** A row that is drawn with a head. */
export type HeadedRow = GroupedRow | RecordsRow;

export interface TurnRows {
  /** The headed row whose head stands before this call. */
  headBefore: ReadonlyMap<string, HeadedRow>;
  /** The headed row this call is in. */
  rowOf: ReadonlyMap<string, HeadedRow>;
  /**
   * The calls whose place is settled. Any other top-level call is not drawn
   * yet: drawn now, it might have to move when its input arrives.
   */
  placed: ReadonlySet<string>;
  /** The key of the row the next call may still join, or `null` when something stands after them all. */
  openKey: string | null;
}

/** Whether any switch that gathers calls into rows is on. */
export function groupsCalls(view: TranscriptView): boolean {
  return view.group_reading || view.group_checks || view.group_edits || view.quiet_records;
}

/** The kind of head `row` is drawn with, or `null` when its calls stand alone. */
function headKind(row: TranscriptRow, view: TranscriptView): RowKind | null {
  if (row.type === "other") return null;
  if (row.type === "records") return view.quiet_records ? "records" : null;
  return isHeaded(row.kind, view) ? row.kind : null;
}

function isHeaded(kind: GroupKind, view: TranscriptView): boolean {
  switch (kind) {
    case "read":
      return view.group_reading;
    case "check":
      return view.group_checks;
    case "edit":
      return view.group_edits;
  }
}

/**
 * Reads the text a message of one assistant row shows now, which while it
 * streams is in no snapshot. Empty for a compaction's canned reply.
 */
export function shownText(
  messages: readonly Message[],
  turnKey: string,
  streamingStore: PropertyStore,
): (message: AssistantText | AssistantThinking) => string {
  const compacted = messages.some((message) => message.kind === "system_note" && message.source === "compact");
  return (message) => {
    const live = streamingStore.get(`turn.${turnKey}.message.${message.messageKey}.text`);
    const text = typeof live === "string" ? live : message.text;
    return compacted && message.kind === "assistant_text" && isCompactAcknowledgement(text) ? "" : text;
  };
}

/** Whether the transcript never draws a call of this tool. */
export const neverPaints = (call: ToolUseMessage): boolean => resolveToolBlock(call.toolName) === NullToolBlock;

function rowsIn(
  messages: readonly Message[],
  turnKey: string,
  streamingStore: PropertyStore,
  turnOver: boolean,
): ReturnType<typeof rowsSoFar> {
  const textOf = shownText(messages, turnKey, streamingStore);
  return rowsSoFar(rowItems(messages, { textOf, neverPaints, corrected: isTugCorrectedCall }, turnOver));
}

/** The rows of a whole finished turn, whichever switches are on. */
export function finishedRows(
  messages: readonly Message[],
  turnKey: string,
  streamingStore: PropertyStore,
): TranscriptRow[] {
  return rowsIn(messages, turnKey, streamingStore, true).rows;
}

/**
 * The rows of `messages`, one assistant row's slice, or `null` when no switch
 * groups anything and every call stands as its own block. `turnOver` says no
 * input is still to come.
 *
 * Streamed text is read here from the store and is in no snapshot. That is
 * fresh enough: only a call can join a row, and a call always arrives as a
 * change to the messages.
 */
export function turnRows(
  messages: readonly Message[],
  view: TranscriptView,
  turnKey: string,
  streamingStore: PropertyStore,
  turnOver: boolean,
): TurnRows | null {
  if (!groupsCalls(view)) return null;
  const calls = new Map<string, ToolUseMessage>();
  for (const message of messages) {
    if (message.kind === "tool_use") calls.set(message.toolUseId, message);
  }
  const headBefore = new Map<string, HeadedRow>();
  const rowOf = new Map<string, HeadedRow>();
  const placed = new Set<string>();
  const { rows, lastIsOpen } = rowsIn(messages, turnKey, streamingStore, turnOver);
  for (const row of rows) {
    for (const id of row.callIds) placed.add(id);
    const kind = headKind(row, view);
    if (kind === null || row.callIds.length === 0) continue;
    const headed: HeadedRow = {
      key: row.key,
      kind,
      calls: row.callIds.map((id) => calls.get(id)).filter((call) => call !== undefined),
    };
    headBefore.set(row.callIds[0], headed);
    for (const id of row.callIds) rowOf.set(id, headed);
  }
  return { headBefore, rowOf, placed, openKey: lastIsOpen ? rows[rows.length - 1].key : null };
}
