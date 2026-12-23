/**
 * bullseye-column — the text column a card keeps in bullseye, told to its page.
 *
 * In bullseye a card may stand wider than its text should run. The shell says
 * how wide a card the text would have (`pane.chrome`'s `bullseyeColumn`), and
 * this writes what the page's stylesheets need of it on the document: that
 * the card has a column ({@link BULLSEYE_COLUMN_ATTRIBUTE}), and how much of
 * the card's width is over it on each side ({@link BULLSEYE_SLACK_PROPERTY}).
 * It is appearance, so it goes to the DOM and never through React ([L06]).
 *
 * The slack is worked out from the pane's width as it stands, so it is zero
 * until the view has grown: the column arriving before the resize moves
 * nothing, and the resize's own frame lays the text out once. Leaving is the
 * same from the other end. The shell's word goes first and the view narrows
 * after, so a column no longer told is kept while the pane is still on its way
 * down to it, and the text never runs out to a width the card is about to
 * lose. A pane bound for a wider place than its column, as one whose user
 * chose Wide in bullseye is, keeps the text to that place's width instead, so
 * no column outlives the bullseye.
 *
 * @module body/bullseye-column
 */

/** On the document while its card has a bullseye column. */
export const BULLSEYE_COLUMN_ATTRIBUTE = "data-bullseye-column";

/** The width over the column on each side, in layout px. */
export const BULLSEYE_SLACK_PROPERTY = "--tug-bullseye-slack";

/** Under this much over, the pane is at the column's width: the view's own rounding. */
const AT_COLUMN_PX = 1;

/**
 * The column to draw by, given the shell's word, the one drawn by now, the
 * pane's width, and the width the pane is bound for (null when nobody said).
 */
export function bullseyeColumnHeld(
  told: number | null,
  held: number | null,
  paneWidth: number,
  outerWidth: number | null,
): number | null {
  if (told !== null) return told;
  if (held === null) return null;
  const column = Math.max(held, outerWidth ?? 0);
  return paneWidth - column >= AT_COLUMN_PX ? column : null;
}

/** What `paneWidth` has over `column` on each side; never negative. */
export function bullseyeSlack(column: number, paneWidth: number): number {
  return Math.max(0, (paneWidth - column) / 2);
}

export interface BullseyeColumnSources {
  /** The shell's word: the outer width of the card the text would have, or null out of bullseye. */
  readonly column: () => number | null;
  readonly subscribeColumn: (listener: () => void) => () => void;
  /** The shell's word, by the same subscription: the width the pane stands at or is on its way to. */
  readonly outerWidth: () => number | null;
  /** The pane's outer width now, in layout px. */
  readonly paneWidth: () => number;
  readonly subscribePaneWidth: (listener: () => void) => () => void;
  /**
   * Called each time the column comes or goes, once the document has been
   * told, and each time the pane is bound for another width while it stands,
   * with whether the pane has still to change width for it.
   */
  readonly onTurn?: (moving: boolean) => void;
}

/** Keep `root` told of the column while the frame is mounted. Returns the release. */
export function holdBullseyeColumn(root: HTMLElement, sources: BullseyeColumnSources): () => void {
  let held: number | null = null;
  let written: string | null = null;
  let boundFor: number | null = null;
  const write = (): void => {
    const told = sources.column();
    // Out of bullseye with nothing held, a resize reads and writes nothing.
    if (told === null && held === null) return;
    const width = sources.paneWidth();
    const bound = sources.outerWidth();
    const had = held !== null;
    held = bullseyeColumnHeld(told, held, width, bound);
    // The card is on its way to another width inside its bullseye, as when a
    // wider figure has arrived: a turn, like coming and going.
    const rebound = had && told !== null && bound !== null && boundFor !== null && bound !== boundFor;
    boundFor = told === null ? null : bound;
    if (rebound) sources.onTurn?.(Math.abs(width - bound) >= AT_COLUMN_PX);
    const next = held === null ? null : `${bullseyeSlack(held, width)}px`;
    if (next === written) return;
    written = next;
    if (next === null) {
      root.removeAttribute(BULLSEYE_COLUMN_ATTRIBUTE);
      root.style.removeProperty(BULLSEYE_SLACK_PROPERTY);
    } else {
      root.setAttribute(BULLSEYE_COLUMN_ATTRIBUTE, "");
      root.style.setProperty(BULLSEYE_SLACK_PROPERTY, next);
    }
    if (had !== (held !== null)) sources.onTurn?.(bound === null || Math.abs(width - bound) >= AT_COLUMN_PX);
  };
  write();
  const releases = [sources.subscribeColumn(write), sources.subscribePaneWidth(write)];
  return () => {
    for (const release of releases) release();
    root.removeAttribute(BULLSEYE_COLUMN_ATTRIBUTE);
    root.style.removeProperty(BULLSEYE_SLACK_PROPERTY);
  };
}
