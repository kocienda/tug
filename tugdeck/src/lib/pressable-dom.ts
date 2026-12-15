/**
 * `buildPressable` — the bare press, for chrome built outside React.
 *
 * Markdown blocks and charts build their chrome in the DOM, after React has
 * rendered: a copy button, a fold, a chart's view toggle. Each used to call
 * `document.createElement("button")` and repeat the reset by hand. This
 * builds the same element `TugPressable` renders — a `type="button"` wearing
 * the press's class (`tug-pressable`, so `tug-pressable.css` resets it at
 * zero specificity and the site's own class still wins), its `data-slot`,
 * its `data-variant`, and the click-time focus refusal every library button
 * carries (`data-tug-focus="refuse"`). The site adds its own class, its
 * children and its listeners, exactly as it did on the raw button.
 *
 * What it does not give: a focus ring. The ring paints on the element the
 * focus engine marks as the key view, and a press built here registers with
 * nothing, so it draws no ring of its own. Nor does it swallow a Control-click
 * or carry an `aria-disabled` path, as `TugPressable` does.
 *
 * It lives in `lib/` because `lib/` may not import components, and
 * `TugPressable` re-exports it, so it is the library's press: U01 counts no
 * raw control where feature code calls it, and reads this module as the
 * library's own. It imports no stylesheet; `tug-pressable.css` rides
 * `TugPressable`, which the deck's own chrome loads before any markdown block
 * or chart can build a press.
 *
 * Laws:
 *  - [L06] appearance via the `data-variant` attribute and CSS.
 *  - [L19] `data-slot="tug-pressable"` on the root unless the site names its
 *    own, as `TugPressable` does.
 *
 * @module lib/pressable-dom
 */

/** What a DOM-built press wears beyond the press's own attributes. */
export interface BuildPressableOptions {
  /** The site's own class or classes, written after `tug-pressable`. */
  className?: string;
  /**
   * How the press sits in its surroundings, as `TugPressable`'s `variant`.
   * @default "bare"
   */
  variant?: "bare" | "link";
  /**
   * The site's own `data-slot`, in place of the press's.
   * @default "tug-pressable"
   */
  slot?: string;
}

/** A new, unattached press: a `<button type="button">` wearing the press's class and attributes. */
export function buildPressable(options: BuildPressableOptions = {}): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = options.className === undefined ? "tug-pressable" : `tug-pressable ${options.className}`;
  button.setAttribute("data-slot", options.slot ?? "tug-pressable");
  button.setAttribute("data-variant", options.variant ?? "bare");
  button.setAttribute("data-tug-focus", "refuse");
  return button;
}
