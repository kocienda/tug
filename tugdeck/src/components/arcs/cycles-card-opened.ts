/**
 * cycles-card-opened — which mark a full-size Cycles & Arcs card has open.
 *
 * One mark is open at a time in a card, whichever of its cycles it stands on.
 * A press on another closes the open one and then opens it, so for a while
 * there are two answers: the mark that is wanted, and the one that is drawn
 * open until it has shut.
 *
 * Pure: no React, no DOM.
 *
 * @module components/arcs/cycles-card-opened
 */

/** A mark on a card: its cycle, and its key on that cycle's map. */
export interface CyclesCardMark {
  readonly cycle: string;
  readonly key: string;
}

export interface CyclesCardOpened {
  /** The mark the user asked for, or null for none. */
  readonly wanted: CyclesCardMark | null;
  /** The mark drawn open: opening, open, or on its way shut. */
  readonly drawn: CyclesCardMark | null;
}

export const NOTHING_OPENED: CyclesCardOpened = { wanted: null, drawn: null };

export function sameMark(a: CyclesCardMark | null, b: CyclesCardMark | null): boolean {
  return a === b || (a !== null && b !== null && a.cycle === b.cycle && a.key === b.key);
}

/** Ask for a mark, or for none. It opens at once unless another has to shut first. */
export function wantMark(state: CyclesCardOpened, mark: CyclesCardMark | null): CyclesCardOpened {
  if (sameMark(state.wanted, mark)) return state;
  return { wanted: mark, drawn: state.drawn ?? mark };
}

/** A press on a mark: the wanted one shuts, and any other opens. */
export function pressMark(state: CyclesCardOpened, mark: CyclesCardMark): CyclesCardOpened {
  return wantMark(state, sameMark(state.wanted, mark) ? null : mark);
}

/** The mark drawn open has shut: the wanted one takes its place. */
export function markShut(state: CyclesCardOpened): CyclesCardOpened {
  return { ...state, drawn: state.wanted };
}

/** Whether the mark drawn open is on its way shut. */
export function markClosing(state: CyclesCardOpened): boolean {
  return state.drawn !== null && !sameMark(state.drawn, state.wanted);
}

/**
 * Where a mark stands now: `here` on a map the card draws, `gone` from the
 * card or from its cycle, or `unread` while its cycle's record has not been
 * met.
 */
export type CyclesCardMarkStanding = "here" | "gone" | "unread";

/**
 * The state read against what the card draws. A mark that is gone is no longer
 * wanted. One drawn open with no map to shut it on gives way at once, since
 * nothing would ever say it had shut. A wanted one not read yet is kept, so a
 * card opened again finds its mark when the record arrives.
 */
export function settleOpened(
  state: CyclesCardOpened,
  standing: (mark: CyclesCardMark) => CyclesCardMarkStanding,
): CyclesCardOpened {
  const wanted = state.wanted !== null && standing(state.wanted) === "gone" ? null : state.wanted;
  const stuck = state.drawn !== null && !sameMark(state.drawn, wanted) && standing(state.drawn) !== "here";
  const drawn = stuck ? wanted : state.drawn;
  return wanted === state.wanted && drawn === state.drawn ? state : { wanted, drawn };
}

/** A saved mark read back, or null for anything that is not one. */
export function parseOpenedMark(value: unknown): CyclesCardMark | null {
  if (typeof value !== "object" || value === null) return null;
  const { cycle, key } = value as Record<string, unknown>;
  return typeof cycle === "string" && typeof key === "string" ? { cycle, key } : null;
}
