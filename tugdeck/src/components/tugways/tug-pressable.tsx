/**
 * `TugPressable` — the bare press.
 *
 * A button with none of a button's paint: the reset every hand-rolled press
 * used to repeat (`appearance`, padding, border, background, font and ink
 * inherited, a pointer), the library's focus ring, and the click-time focus
 * refusal every library button carries. The composing site draws the face —
 * a hit target that paints its own, or a run of text that reads as a link —
 * and owns its hover. `onClick`, `type`, `tabIndex`, `aria-*` and a site's
 * own `data-slot` pass through as written. Where it differs from a raw
 * `<button>`, it differs as every library button does:
 *
 *  - A Control-click is a secondary gesture on macOS, and WebKit still sends
 *    it a `click`; the press ignores it, so a Control-click raises the
 *    context menu and nothing else.
 *  - Given an `action`, the press asks the chain whether its target answers
 *    it; when nothing does, it writes `aria-disabled="true"` and swallows the
 *    click. The site draws that state as it draws `disabled`.
 *  - Its children are set inside one `span` (`tug-button-rest-content`), so
 *    a site's selector for the content names that span or a class of its own,
 *    never the button's direct child.
 *
 * Two variants:
 *  - `bare` (default) — a hit target that draws its own face; the reset and
 *    nothing more.
 *  - `link` — a press set in running text: the reset, aligned to the start
 *    and sitting on the line's baseline.
 *
 * The reset is written at zero specificity, so the site's own class always
 * wins over it and a site keeps exactly the layout it had.
 *
 * Laws:
 *  - [L06] appearance via the `data-variant` attribute and CSS, never React
 *    state.
 *  - [L19] component authoring guide — file pair, module docstring,
 *    exported props interface, `data-slot="tug-pressable"` on the root
 *    unless the site names its own.
 *  - [L20] component-token sovereignty — owns no token family and composes
 *    no other component's tokens.
 *
 * Built on the internal `TugButton` with its paint dropped (`unstyled`), so
 * the press keeps everything the base owns that is not paint: chain dispatch
 * when given an `action`, focus refusal, `disabled` and `refused`. The base's
 * painted surface (its icon slot, label and layouts, subtypes, the activity
 * and confirmation swaps, its trailing glyph) is not on the press's props,
 * since an unstyled base draws none of it.
 *
 * Chrome built in the DOM outside React takes the same press from
 * `buildPressable`, re-exported here from `lib/pressable-dom.ts`.
 *
 * @module components/tugways/tug-pressable
 */

import "./tug-pressable.css";

import React from "react";

import { cn } from "@/lib/utils";
import { TugButton, type TugButtonProps } from "./internal/tug-button";

export { buildPressable, type BuildPressableOptions } from "@/lib/pressable-dom";

/** How a press sits in its surroundings — see the module docstring. */
export type TugPressableVariant = "bare" | "link";

/**
 * The base's props that paint: a press draws none of them, so it takes none.
 */
type TugButtonPaint =
  | "emphasis"
  | "size"
  | "rounded"
  | "minWidth"
  | "subtype"
  | "icon"
  | "iconSize"
  | "label"
  | "labelSize"
  | "showLabel"
  | "layout"
  | "activity"
  | "activityIcon"
  | "trailing"
  | "confirmation"
  | "isConfirming"
  | "widthStabilize"
  | "fillFollowsFocus";

export interface TugPressableProps
  extends Omit<TugButtonProps, TugButtonPaint | "unstyled" | "onClick"> {
  /**
   * The press's variant: `bare` for a hit target that draws its own face, `link`
   * for a press set in running text.
   * @default "bare"
   */
  variant?: TugPressableVariant;
  /**
   * The press, with its event — the shape a raw `<button>`'s `onClick` has,
   * so a site reading `shiftKey` or `currentTarget` moves over unchanged.
   */
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void;
}

export const TugPressable = React.forwardRef<HTMLButtonElement, TugPressableProps>(
  function TugPressable({ variant = "bare", className, onClick, ...rest }, ref) {
    return (
      <TugButton
        ref={ref}
        unstyled
        type="button"
        data-slot="tug-pressable"
        {...rest}
        data-variant={variant}
        className={cn("tug-pressable", className)}
        onClick={
          onClick === undefined
            ? undefined
            : (event) => {
                // The base calls `onClick` from the native click alone, so the
                // event is always there; its type is optional for `asChild`.
                if (event !== undefined) onClick(event);
              }
        }
      />
    );
  },
);
