/**
 * transcript-row-context — tells a tool block which grouped row it belongs to.
 *
 * A grouped row is a head standing before its calls. The calls stay where they
 * are in the transcript's flat list, each the block it always was, so nothing
 * remounts when the view changes ([L26]). What makes them a row is this context:
 * `BlockChrome` stamps the row's kind and whether it is open on its root, and
 * a stylesheet hides the calls of a closed one ([L06]).
 *
 * The provider is mounted around every call whether or not it is in a row, and
 * says `null` when it is not, so joining a row changes no call's position in
 * the tree.
 *
 * A row's fold lives in the card's `ToolBlockExpansionState` beside the
 * blocks' own, under the row's key, and is closed by default. The head and
 * each call's provider read it for themselves ([L02]), so a press renders one
 * row and not the turn.
 *
 * A finished turn's "Worked" row is the same arrangement one level out: its
 * head stands first, and {@link WorkedPart} tells every part of the turn's
 * work, a grouped row's head included, whether that fold is open.
 *
 * @module components/tugways/blocks/transcript-row-context
 */

import React from "react";

import { useSyncExternalStore } from "@/lib/gesture-scope";
import type { RowKind } from "@/lib/transcript-rows/rows";

import { ToolBlockExpansionContext } from "./collapse-context";

/** The row a block is in, or `null` for a block that stands alone. */
export interface TranscriptRowMembership {
  kind: RowKind;
  open: boolean;
}

export const TranscriptRowContext = React.createContext<TranscriptRowMembership | null>(null);

/** A row nobody has pressed is closed. */
export const ROW_CLOSED_BY_DEFAULT = true;

const subscribeToNothing = (): (() => void) => () => {};

/**
 * Whether the row under `key` is open, and the setter its head calls. With no
 * fold state above to hold a press, a row is open, so its calls can be read.
 */
export function useTranscriptRowFold(key: string | null): { open: boolean; setOpen: (open: boolean) => void } {
  const expansion = React.useContext(ToolBlockExpansionContext);
  const open = useSyncExternalStore(
    key === null ? subscribeToNothing : (expansion?.subscribe ?? subscribeToNothing),
    () => key === null || expansion === null || !expansion.resolve(key, ROW_CLOSED_BY_DEFAULT),
  );
  const setOpen = React.useCallback(
    (next: boolean): void => {
      if (key !== null) expansion?.set(key, !next, ROW_CLOSED_BY_DEFAULT);
    },
    [expansion, key],
  );
  return { open, setOpen };
}

/** Puts a call in the row under `rowKey`, or in none when either is `null`. */
export function TranscriptRowMember({
  rowKey,
  kind,
  children,
}: {
  rowKey: string | null;
  kind: RowKind | null;
  children: React.ReactNode;
}): React.ReactElement {
  const { open } = useTranscriptRowFold(rowKey);
  const value = React.useMemo(
    () => (rowKey === null || kind === null ? null : { kind, open }),
    [rowKey, kind, open],
  );
  return React.createElement(TranscriptRowContext.Provider, { value }, children);
}

/** Whether the fold a part of a turn's work belongs to is open, or `null` for a part of none. */
export type WorkedPartState = "open" | "closed" | null;

export const WorkedPartContext = React.createContext<WorkedPartState>(null);

/**
 * Puts one part of a turn's work under the fold `foldKey`, or under none. It
 * is mounted around every part whether or not the turn is condensed, so condensing
 * a turn remounts nothing ([L26]).
 */
export function WorkedPart({
  foldKey,
  children,
}: {
  foldKey: string | null;
  children?: React.ReactNode;
}): React.ReactElement {
  const { open } = useTranscriptRowFold(foldKey);
  const value: WorkedPartState = foldKey === null ? null : open ? "open" : "closed";
  return React.createElement(WorkedPartContext.Provider, { value }, children);
}

/** What a part stamps on its own root, for the stylesheet and for Find. */
export interface WorkedPartAttributes {
  "data-worked-part"?: "open" | "closed";
  "data-tugx-find-hidden"?: "";
}

/** The attributes for the part this component is the root of. */
export function useWorkedPartAttributes(): WorkedPartAttributes {
  const state = React.useContext(WorkedPartContext);
  if (state === null) return {};
  return state === "closed"
    ? { "data-worked-part": state, "data-tugx-find-hidden": "" }
    : { "data-worked-part": state };
}
