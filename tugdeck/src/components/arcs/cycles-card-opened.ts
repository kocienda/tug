/**
 * cycles-card-opened — which marks a full-size Cycles & Arcs card has open.
 *
 * A press opens a mark alone, whichever of the card's cycles it stands on, and
 * a Shift-press opens one beside the others or shuts it. What has to shut does
 * so before anything new opens, so for a while there are two answers: the
 * marks that are wanted, and the ones that are drawn open until they have shut.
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

/** Both lists are in the order the marks were opened. */
export interface CyclesCardOpened {
  /** The marks the user asked for. */
  readonly wanted: readonly CyclesCardMark[];
  /** The marks drawn open: opening, open, or on their way shut. */
  readonly drawn: readonly CyclesCardMark[];
}

export const NOTHING_OPENED: CyclesCardOpened = { wanted: [], drawn: [] };

export function sameMark(a: CyclesCardMark | null, b: CyclesCardMark | null): boolean {
  return a === b || (a !== null && b !== null && a.cycle === b.cycle && a.key === b.key);
}

export const hasMark = (marks: readonly CyclesCardMark[], mark: CyclesCardMark): boolean =>
  marks.some((one) => sameMark(one, mark));

const without = (marks: readonly CyclesCardMark[], gone: readonly CyclesCardMark[]): CyclesCardMark[] =>
  marks.filter((mark) => !hasMark(gone, mark));

const sameMarks = (a: readonly CyclesCardMark[], b: readonly CyclesCardMark[]): boolean =>
  a.length === b.length && a.every((mark, i) => sameMark(mark, b[i]!));

/** The state with these marks wanted and drawn: every wanted one is drawn, unless something has yet to shut. */
function moved(state: CyclesCardOpened, wanted: readonly CyclesCardMark[], drawn: readonly CyclesCardMark[]): CyclesCardOpened {
  const next = drawn.every((mark) => hasMark(wanted, mark)) ? [...drawn, ...without(wanted, drawn)] : drawn;
  return sameMarks(state.wanted, wanted) && sameMarks(state.drawn, next) ? state : { wanted, drawn: next };
}

/** Ask for these marks and no others. */
export function wantMarks(state: CyclesCardOpened, marks: readonly CyclesCardMark[]): CyclesCardOpened {
  return moved(state, marks, state.drawn);
}

/**
 * A press on a mark. A wanted one shuts, and leaves the others. Any other
 * opens: alone, or with `beside` (Shift) beside the ones that are open.
 */
export function pressMark(state: CyclesCardOpened, mark: CyclesCardMark, beside: boolean): CyclesCardOpened {
  if (hasMark(state.wanted, mark)) return wantMarks(state, without(state.wanted, [mark]));
  return wantMarks(state, beside ? [...state.wanted, mark] : [mark]);
}

/** A mark drawn open has shut. Once none is left to shut, the wanted ones are drawn. */
export function markShut(state: CyclesCardOpened, mark: CyclesCardMark): CyclesCardOpened {
  return moved(state, state.wanted, without(state.drawn, [mark]));
}

/**
 * A map has no room for all its open marks: the ones in `gives` shut, and the
 * ones in `waits`, which had not begun to open, do so once they have.
 */
export function crowdedMarks(
  state: CyclesCardOpened,
  gives: readonly CyclesCardMark[],
  waits: readonly CyclesCardMark[],
): CyclesCardOpened {
  return moved(state, without(state.wanted, gives), without(state.drawn, waits));
}

/** Whether a mark drawn open is on its way shut. */
export function markClosing(state: CyclesCardOpened, mark: CyclesCardMark): boolean {
  return hasMark(state.drawn, mark) && !hasMark(state.wanted, mark);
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
 * card opened again finds its marks when the record arrives.
 */
export function settleOpened(
  state: CyclesCardOpened,
  standing: (mark: CyclesCardMark) => CyclesCardMarkStanding,
): CyclesCardOpened {
  const wanted = state.wanted.filter((mark) => standing(mark) !== "gone");
  return moved(
    state,
    wanted,
    state.drawn.filter((mark) => hasMark(wanted, mark) || standing(mark) === "here"),
  );
}

/** The saved marks read back, less anything that is not one. */
export function parseOpenedMarks(value: unknown): CyclesCardMark[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((one: unknown) => {
    if (typeof one !== "object" || one === null) return [];
    const { cycle, key } = one as Record<string, unknown>;
    return typeof cycle === "string" && typeof key === "string" ? [{ cycle, key }] : [];
  });
}
