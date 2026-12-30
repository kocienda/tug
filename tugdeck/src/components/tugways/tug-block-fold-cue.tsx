/**
 * `TugBlockFoldCue` — reusable fold-cue affordance for body kinds.
 *
 * Standardizes the action-row fold cue (the trailing-edge chevron
 * + count label that toggles a body's collapsed state) across
 * `FileBlock`, `TerminalBlock`, `DiffBlock`, and any future body
 * kind that surfaces an expand/fold gesture. Encapsulates:
 *
 *  - Chevron icon swap (`ChevronsDown` when collapsed → "expand
 *    me"; `ChevronsUp` when expanded → "collapse me"). Same shape
 *    across the rest / hover states; only the direction flips.
 *  - `aria-expanded` reflecting the current state.
 *  - **Fixed button width across the label swap.** When the
 *    collapsed and expanded labels differ (e.g. "22 more lines" vs
 *    "Collapse"), the button reserves the width of the WIDER of the
 *    two — both labels share one grid cell via `TugPushButton`'s
 *    `widthStabilize`. The button never changes size when toggled,
 *    so a click never shifts the surrounding action row. This is
 *    structural: a consumer that passes a state-dependent label
 *    cannot accidentally produce a width-shifting cue.
 *  - Position-stable click (`usePositionStableClick`). The fold
 *    gesture inherently changes document height, so the wrapper
 *    measures the cluster's pre-click viewport position and writes
 *    the post-click `scrollTop` to keep the user's cursor over the
 *    button across the layout change.
 *  - Follow-bottom release BEFORE the toggle, via
 *    `useScroller().disengage("block-fold")`. The nearest scrolling
 *    host (a `TugListView`) publishes the `Scroller` façade; the
 *    `disengage` call flips its `isFollowingBottom` to false so the
 *    subsequent `ResizeObserver` flush (triggered by the cell-height
 *    change) finds `shouldAutoPin` false and bails out of
 *    `pinToBottom`. Without this, expanding a body inside a
 *    follow-bottom list scrolls the cue off-screen. A composition
 *    with no scrolling host above gets a no-op façade.
 *
 * The variable parts the consumer provides are minimal:
 *
 *  - `open` — current state: `true` when the block's body is shown.
 *  - `onOpenChange(next)` — called with the new open value. The
 *    affordance has already dispatched the disengage event and
 *    routed the call through the position-stable wrapper; the
 *    consumer's callback just owns its own state update +
 *    side effects (e.g., first-responder promotion).
 *  - `collapsedLabel` — the label shown while collapsed, typically a
 *    formatted count ("8 hunks", "22 more lines").
 *  - `expandedLabel` — the label shown while expanded. Optional;
 *    defaults to `collapsedLabel`. Pass it only when the expanded
 *    state reads differently (e.g. the verb "Collapse").
 *  - `collapsedAriaLabel` / `expandedAriaLabel` — the accessible name
 *    for each state, pairing with `collapsedLabel` / `expandedLabel`:
 *    each labels the state it is named for, so it says what a press
 *    from that state does ("Expand file" while collapsed, "Collapse
 *    file" while expanded).
 *
 * Laws: [L03] `usePositionStableClick` honors the layout-effect
 *       registration contract internally; [L06] the chevron icon
 *       is a render-time JSX choice driven by the `open` prop
 *       (data, not appearance — the chevron *direction* is
 *       state-derived structure, not a CSS-only visual).
 *
 * @module components/tugways/tug-block-fold-cue
 */

import React from "react";
import { ChevronsDown, ChevronsUp } from "lucide-react";

import { TugPushButton, type TugPushButtonProps } from "@/components/tugways/tug-push-button";
import { TugTooltip } from "@/components/tugways/tug-tooltip";
import type { TugSize } from "@/components/tugways/tug-vocabulary";
import { useOuterScrollport } from "@/components/tugways/internal/outer-scrollport-context";
import { useScroller } from "@/components/tugways/internal/scroller-context";
import { usePositionStableClick } from "@/components/tugways/internal/use-position-stable-click";

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

/**
 * Props for {@link TugBlockFoldCue}: the push button's, less what the cue
 * decides for itself, plus the fold it toggles.
 *
 * @no-element — the cue's element is the {@link TugPushButton} it composes;
 * the slot, the class and the rest reach it.
 */
export interface TugBlockFoldCueProps
  extends Omit<
    TugPushButtonProps,
    | "size"
    | "subtype"
    | "children"
    | "icon"
    | "emphasis"
    | "onClick"
    | "widthStabilize"
    | "disabled"
    | "focusGroup"
    | "focusOrder"
    | "className"
  > {
  /** Whether the block's body is shown; `false` is collapsed. */
  open: boolean;
  /**
   * Called with the new open value. The affordance has
   * already:
   *  - Released the host scroller's follow-bottom lock via
   *    `useScroller().disengage("block-fold")`.
   *  - Wrapped the call in `usePositionStableClick` so the
   *    cluster's viewport position holds across the height change.
   *
   * The consumer's callback owns block-specific concerns: state
   * mutation (controlled vs uncontrolled), first-responder
   * promotion via the chain manager, host-notification callbacks.
   */
  onOpenChange: (open: boolean) => void;
  /**
   * Label shown while the block is COLLAPSED — typically a formatted
   * count of what is hidden ("8 hunks", "22 more lines", "3 nested
   * calls"). The consumer applies locale-aware number rules
   * (`toLocaleString`) and singular/plural words; the affordance
   * renders the resulting string.
   */
  collapsedLabel: string;
  /**
   * Label shown while the block is EXPANDED. Optional — defaults to
   * `collapsedLabel`, the right choice when the label is the same in
   * both states (a static count like "8 hunks"). Pass a distinct
   * value when the expanded state reads differently — e.g. the verb
   * "Collapse" against a collapsed "22 more lines". When the two
   * differ the button reserves the wider label's width so toggling
   * never resizes it.
   */
  expandedLabel?: string;
  /**
   * Accessible name while the block is COLLAPSED, pairing with
   * {@link collapsedLabel}. It says what a press does from that state
   * ("Expand file").
   */
  collapsedAriaLabel: string;
  /**
   * Accessible name while the block is EXPANDED, pairing with
   * {@link expandedLabel}. It says what a press does from that state
   * ("Collapse file").
   */
  expandedAriaLabel: string;
  /**
   * Optional `data-slot` for per-block test selectors. Falls back
   * to `"block-fold-cue"` when omitted; consumers typically pass
   * a block-specific slot (e.g., `"diff-fold-cue"`, `"file-fold-cue"`).
   */
  "data-slot"?: string;
  /**
   * Affordance scale. `"2xs"` (default) is the body-kind action-row
   * scale; `"xs"` is one step up, for the tool-call header where the
   * cue sits beside an `xs` Copy and must match it.
   */
  size?: Extract<TugSize, "2xs" | "xs">;
  /**
   * Button shape. `"icon-text"` (default) shows the chevron + label —
   * the body-kind action-row form. `"icon"` is glyph-only (chevron, no
   * label) — the compact form for the tool-call header's whole-block
   * Expand/Collapse, where a run of blocks would be too busy with text.
   * The chevron still swaps direction to convey state.
   */
  subtype?: "icon-text" | "icon";
  /**
   * Whether the click runs through the body-fold scroll machinery —
   * `usePositionStableClick` (hold the cue under the cursor across the
   * height change) + `useScroller().disengage` (release follow-bottom).
   * `true` (default) for any fold inside a scrolling host — both a fold
   * WITHIN a body and the tool-call header's whole-block Expand/Collapse.
   * Pass `false` only for a fold with no scrolling host above (a
   * standalone gallery composition), where the machinery resolves to
   * no-ops anyway and the extra `flushSync` is pure cost.
   */
  stabilizeScroll?: boolean;
  /**
   * A glyph shown in both states, in place of the chevron that turns with
   * `open`. For a cue that opens one part of a block and sits beside the cue
   * that folds the whole of it, where two chevron pairs would read as one
   * control drawn twice. The state is then said by `aria-expanded`, the
   * `tooltip` and the part itself.
   */
  icon?: React.ReactNode;
  /**
   * Render the cue visible but non-interactive (`aria-disabled`). Used when
   * there is nothing to reveal — e.g. a tool block whose body is empty, where
   * the whole-block chevron would otherwise expand to nothing. The button
   * keeps its place in the affordance cluster (never hidden) so the header
   * layout stays stable across blocks; it just doesn't toggle.
   */
  disabled?: boolean;
  /**
   * Author the cue into a keyboard walk — forwarded to the button's own
   * opt-in. A cue inside a transcript body leaves this off (the block's own
   * surface decides how it is reached); the rail section bands pass their
   * section's group, which is what makes a fold reachable by arrow.
   */
  focusGroup?: string;
  /** Order within {@link focusGroup}. */
  focusOrder?: number;
  /** Optional className for cascade-scoped customization. */
  className?: string;
  /**
   * A hover phrase for the cue. Optional, and meant for the `icon` subtype:
   * with no label beside it, the chevron's direction is the only thing saying
   * which way a press goes, which is a lot to ask of an arrowhead. The
   * `icon-text` form already carries its label and wants none.
   *
   * Rendered here rather than by the caller because the cue is a function
   * component, not a `forwardRef` — a {@link TugTooltip} wrapped around it at
   * the call site would clone a child that drops the trigger's ref and its
   * hover handlers, and the bubble would never open. Inside, the tooltip
   * wraps the {@link TugPushButton} itself, which does forward its ref.
   *
   * The phrase should say what the press WOULD do, so it changes with
   * `open` — the caller authors both faces. A `disabled` cue is
   * DOM-disabled and takes no pointer events, so it shows no bubble.
   */
  tooltip?: React.ReactNode;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function TugBlockFoldCue({
  open,
  onOpenChange,
  collapsedLabel,
  expandedLabel,
  collapsedAriaLabel,
  expandedAriaLabel,
  "data-slot": dataSlot = "block-fold-cue",
  size = "2xs",
  subtype = "icon-text",
  stabilizeScroll = true,
  icon,
  disabled = false,
  focusGroup,
  focusOrder,
  className,
  tooltip,
  ...rest
}: TugBlockFoldCueProps): React.ReactElement {
  const buttonRef = React.useRef<HTMLButtonElement | null>(null);
  const collapsed = !open;

  const scrollport = useOuterScrollport();
  const scrollportRef = React.useRef<HTMLElement | null>(null);
  scrollportRef.current = scrollport;
  const { stableClick } = usePositionStableClick({
    targetRef: buttonRef,
    scrollportRef,
  });

  // Follow-bottom handle from the nearest scrolling host. A stable
  // singleton per [L07]: the host publishes a reference-stable façade
  // and a host-less tree gets the module-constant no-op — so listing
  // it in `handleClick`'s deps below never recreates the callback.
  const scroller = useScroller();

  // [L07] — the click handler is `useCallback` over the stable
  // `scroller` singleton and reads `open` + `onOpenChange` through
  // latest-refs mirrored via `useLayoutEffect`. This avoids the
  // deps-array pattern's closure-recreation churn AND matches the
  // literal wording of L07 ("Every action handler must access current
  // state through refs or stable singletons, never stale
  // closures"). The consumer's `onOpenChange` may itself be deps-based
  // (e.g., FileBlock's `handleFoldToggle` recreates when
  // `chainManager` changes); the mirror picks up the latest
  // reference at every commit.
  const openRef = React.useRef(open);
  React.useLayoutEffect(() => {
    openRef.current = open;
  }, [open]);
  const onOpenChangeRef = React.useRef(onOpenChange);
  React.useLayoutEffect(() => {
    onOpenChangeRef.current = onOpenChange;
  }, [onOpenChange]);

  const handleClick = React.useCallback(() => {
    // Release follow-bottom BEFORE calling onOpenChange so the host
    // stops pinning before React commits the new cell height; the
    // subsequent ResizeObserver flush then finds `shouldAutoPin`
    // false and bails out of `pinToBottom`. `useScroller()` resolves
    // to the nearest scrolling host's façade (a `TugListView`), or a
    // no-op when no host is above (standalone gallery, non-list
    // composition). The `"block-fold"` source tags the disengage in
    // the deck trace so a follow-bottom regression is traceable.
    // Skipped only when `stabilizeScroll` is off (a host-less gallery
    // composition), where the disengage would be a no-op anyway.
    if (stabilizeScroll) scroller.disengage("block-fold");
    onOpenChangeRef.current(!openRef.current);
  }, [scroller, stabilizeScroll]);

  // Resolve the visible label and, when the two fold states read
  // differently, the off-state label the button must also reserve
  // room for. `widthStabilize` overlays both in one grid cell so the
  // button width is `max-content` of the pair — invariant across the
  // toggle. When the labels match (a static count) there is nothing
  // to reserve and `widthStabilize` stays off.
  const resolvedExpandedLabel = expandedLabel ?? collapsedLabel;
  const visibleLabel = collapsed ? collapsedLabel : resolvedExpandedLabel;
  const offStateLabel = collapsed ? resolvedExpandedLabel : collapsedLabel;

  const button = (
    <TugPushButton
      ref={buttonRef}
      className={className}
      data-slot={dataSlot}
      {...rest}
      icon={icon ?? (collapsed ? <ChevronsDown /> : <ChevronsUp />)}
      subtype={subtype}
      emphasis="ghost"
      size={size}
      disabled={disabled}
      focusGroup={focusGroup}
      focusOrder={focusOrder}
      aria-expanded={!collapsed}
      aria-label={collapsed ? collapsedAriaLabel : expandedAriaLabel}
      onClick={() => (stabilizeScroll ? stableClick(handleClick) : handleClick())}
      widthStabilize={
        subtype === "icon" || visibleLabel === offStateLabel
          ? undefined
          : { alternateLabel: offStateLabel }
      }
    >
      {visibleLabel}
    </TugPushButton>
  );

  // The bubble is the caller's to ask for, and it wraps the BUTTON rather than
  // standing outside this component: the trigger has to be an element whose
  // ref and hover handlers survive the clone, and `TugPushButton` is the
  // forwardRef in this file.
  return tooltip === undefined ? (
    button
  ) : (
    <TugTooltip content={tooltip}>{button}</TugTooltip>
  );
}
