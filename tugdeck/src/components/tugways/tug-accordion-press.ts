/**
 * tug-accordion-press — what a press on an accordion header does to the open set.
 *
 * Pure functions over values, so the press rules are stated once and tested
 * without a DOM. `TugAccordion` reads them for a plain press, an Option-press
 * and the keyboard's Space; the open set they return is what it dispatches as
 * `toggleSection`.
 *
 * - A plain press toggles the pressed section and nothing else.
 * - An Option-press on a multiple-open accordion moves every sibling the way
 *   the pressed section moves: pressing a closed section opens all of them,
 *   pressing an open one closes all of them — the macOS outline's Option-click.
 *   A single-open accordion has no "all open", so Option there is a plain press.
 *
 * @module components/tugways/tug-accordion-press
 */

/** Toggle one section of a single-open accordion; `""` means none open. */
export function singleToggled(open: string, pressed: string): string {
  return open === pressed ? "" : pressed;
}

/** Toggle one section of a multiple-open accordion, leaving the rest as they are. */
export function multiToggled(open: readonly string[], pressed: string): string[] {
  return open.includes(pressed)
    ? open.filter((v) => v !== pressed)
    : [...open, pressed];
}

/**
 * Move every sibling the way the pressed section moves.
 *
 * `siblings` are the enabled sections of the accordion pressed in, in order.
 * When `pressed` is open every sibling closes; otherwise every sibling opens.
 * Values in `open` that are not siblings (a disabled section left open) keep
 * their state: an Option-press moves only what it could have pressed.
 */
export function siblingsToggled(
  open: readonly string[],
  siblings: readonly string[],
  pressed: string,
): string[] {
  const kept = open.filter((v) => !siblings.includes(v));
  if (open.includes(pressed)) return kept;
  return [...kept, ...siblings];
}

/** What opened a section: a pointer's press or a key's. */
export type SectionOpener = "pointer" | "keyboard";
