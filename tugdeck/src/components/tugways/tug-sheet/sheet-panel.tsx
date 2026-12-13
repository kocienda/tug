/**
 * The sheet's panel box: the face props a live sheet and its panel share,
 * `TugSheetPanel` itself, the one expression that measures its natural
 * height, and the event its content dispatches when it has drawn.
 *
 * Laws: [L04] ready callbacks, [L06] appearance via CSS and DOM,
 *       [L19] component authoring guide.
 */

import React from "react";
import { TugSheetHeader } from "../tug-sheet-header";
import { cn } from "@/lib/utils";
import type {
  TugSheetSize,
  TugSheetIconTone,
  TugSheetPanelElementProps,
  TugSheetPresentation,
} from "./sheet-types";

/**
 * What a sheet's face is described by — its header and its panel's tiers —
 * shared by {@link TugSheetContent}, the live modal sheet, and
 * {@link TugSheetPanel}, the panel box it renders (and that a card measures
 * before it commits). The live sheet forwards these to the panel whole, so the
 * two cannot describe different boxes.
 */
export interface TugSheetFaceProps extends TugSheetPanelElementProps {
  /**
   * Sheet title (required — renders in header row, wired to aria-labelledby).
   */
  title: string;
  /**
   * Optional icon element (e.g. `<Pencil />`) shown to the left of the
   * title — the TugAlert header layout, sized to the header's icon box.
   * Omit for no icon.
   */
  icon?: React.ReactNode;
  /**
   * Color role for {@link icon}. Defaults to `"muted"`. Pass `"agent"` for the
   * Z4B picker sheets so the icon carries the agent tone. See
   * {@link TugSheetIconTone}.
   */
  iconTone?: TugSheetIconTone;
  /**
   * Optional description text (wired to aria-describedby).
   */
  description?: string;
  /**
   * Visual entrance/exit style. All styles share the identical
   * fully-presented geometry — only the animated transition differs
   * [L06]. Defaults to `"scale-fade"` (fade in while scaling up). See
   * {@link TugSheetPresentation}.
   */
  presentation?: TugSheetPresentation;
  /**
   * Resting width of the panel within the host pane. Defaults to `"sm"`.
   * See {@link TugSheetSize}.
   */
  size?: TugSheetSize;
  /**
   * When `true`, the sheet can be drag-resized by the user (a grab handle
   * at the bottom-right corner; native CSS `resize`, so the browser owns
   * the geometry and no React state is involved — [L06]). The chosen
   * `size` is the starting size; dragging overrides it for the
   * life of the open sheet. Defaults to `false`.
   */
  resizable?: boolean;
  /**
   * When `true`, the panel is a column whose body is the part that gives:
   * under a canvas too short for the whole panel, the header stays put and
   * the body shrinks and scrolls, rather than the panel scrolling as one
   * piece. It is the layout {@link resizable} has, reached without the drag
   * handles, for a sheet whose body knows how to lay out in less room — the
   * body is itself a flex column, so a consumer's root may take
   * `flex: 1 1 auto; min-height: 0` and hand the shortfall to one region of
   * its own (a list) while its footer stays on screen. A consumer that does
   * not flex is still safe: the body scrolls. Defaults to `false`.
   */
  bodyScroll?: boolean;
  /**
   * Lock the panel's proportions to an aspect-ratio'd content region so the
   * margin around that region stays uniform at every size (e.g. an image
   * preview). The body must mark its aspect region with
   * `data-tug-aspect-region`; the panel's height then becomes
   * content-driven (the region's `aspect-ratio` sets it from the width) and
   * drag-resize is width-only — height follows the aspect, so dragging can't
   * produce lopsided letterbox margins. The live sheet caps the width to its
   * `maxHostFraction` of the card, and additionally clamps it so the
   * content-driven height never exceeds that same fraction. Requires
   * `resizable`. Defaults to `false`.
   */
  aspectLockContent?: boolean;
  /**
   * Draw the sheet's title-bar header (the `<h2>` + divider). Off, the
   * content owns the whole panel — used by `TugAlertSheet`, which
   * renders its own icon + title layout. `title` is still required and is
   * wired to the dialog's `aria-label` for accessibility. Defaults to
   * `true`.
   */
  showHeader?: boolean;
  /**
   * Draw the divider rule beneath the title. Forwarded to the header's
   * `showRule`; the shared modal-header convention draws no rule, so today
   * both values look the same. Unlike {@link showHeader} the title row
   * still renders. Defaults to `true`.
   */
  showHeaderRule?: boolean;
}

/* ---------------------------------------------------------------------------
 * TugSheetPanel — the panel box, and the one expression that measures it
 * ---------------------------------------------------------------------------*/

/**
 * The panel's NATURAL height: what the box wants, whatever room it was given.
 *
 * `scrollHeight` plus both border widths plus both block margins ([F05]). It is
 * `scrollHeight` rather than the border box because `scrollHeight` is stable
 * against a cap that is currently biting — the number does not move under the
 * room a report wins — and the margins are in because the panel's own gutters
 * are part of what it occupies.
 *
 * A {@link ShowSheetOptions.bodyScroll} panel is the exception that
 * `scrollHeight` alone gets wrong. It is a flex column that clips, so a biting
 * cap shrinks the body rather than overflowing the panel, and `scrollHeight`
 * reads the capped box. So its cap is lifted for the read and put straight
 * back: one synchronous write-read-write inside the caller's layout phase,
 * which no observer sees, since an observer compares boxes at delivery and the
 * box at delivery is the one the cap left.
 *
 * This is the ONE copy in the deck: the bottom-anchor effect's `needed` and the
 * natural-height report both call it. `tests/app-test/picker-sessions-fixture.ts`
 * carries a deliberate copy as `pickerPanelNaturalHeight` — the harness runs in
 * the app's page, not in this module's import graph — and it must move with this.
 */
export function sheetPanelNaturalHeight(el: HTMLElement): number {
  const cs = getComputedStyle(el);
  const px = (value: string): number => Number.parseFloat(value) || 0;
  let scrollHeight: number;
  if (el.dataset.bodyScroll === "true") {
    const cap = el.style.maxHeight;
    el.style.maxHeight = "none";
    scrollHeight = el.scrollHeight;
    el.style.maxHeight = cap;
  } else {
    scrollHeight = el.scrollHeight;
  }
  return (
    scrollHeight +
    px(cs.borderTopWidth) +
    px(cs.borderBottomWidth) +
    px(cs.marginTop) +
    px(cs.marginBottom)
  );
}

/**
 * The event a sheet's content dispatches, bubbling, when it has just DRAWN
 * something that may have changed the panel's height — so the panel
 * re-measures and re-reports inside the same layout-effect phase, ahead of
 * the `ResizeObserver` that would otherwise deliver a frame later.
 *
 * This is the ready callback of [L04]: the child that changed the DOM says
 * so, from its own `useLayoutEffect`, and the parent measures then. Without
 * it a reader of the report has to guess whether the observer has caught up
 * with the last render, and the two ways of guessing — a timer, or a direct
 * DOM read from outside the sheet — are the two things [L05] and [L10] forbid.
 */
export const SHEET_CONTENT_CHANGED_EVENT = "tug-sheet-content-changed";

/** Dispatch {@link SHEET_CONTENT_CHANGED_EVENT} from `el`, up to its sheet. */
export function notifySheetContentChanged(el: HTMLElement): void {
  el.dispatchEvent(new CustomEvent(SHEET_CONTENT_CHANGED_EVENT, { bubbles: true }));
}

/** {@link TugSheetPanel} props. */
export interface TugSheetPanelProps extends TugSheetFaceProps {
  /** Ref to the `.tug-sheet-content` element itself. */
  panelRef?: React.Ref<HTMLDivElement>;
  /** The panel element's `id` (the live sheet's `contentId`). */
  id?: string;
  /** Element id for the title heading (`aria-labelledby`). */
  titleId?: string;
  /** Element id for the description (`aria-describedby`). */
  descriptionId?: string;
  onKeyDown?: React.KeyboardEventHandler<HTMLDivElement>;
  onMouseDown?: React.MouseEventHandler<HTMLDivElement>;
  /**
   * Wraps the header + body interior. The live sheet supplies its
   * `<ResponderScope>`; a caller with no chain to register into supplies
   * nothing.
   */
  wrapInterior?: (interior: React.ReactNode) => React.ReactNode;
  /** Rendered inside the panel box after the interior — the resize handles. */
  trailing?: React.ReactNode;
  /**
   * The sheet body, already wrapped in whatever the caller's body needs. The
   * live sheet hands its `FocusModeScope` in here rather than having the panel
   * build one, because the scope comes from the focus trap {@link TugSheetContent}
   * owns.
   */
  children?: React.ReactNode;
}

/**
 * The sheet's panel box: the `.tug-sheet-content` element, its header and its
 * body, and nothing that makes a sheet modal. The Radix content, the focus
 * scope, the responder scope, the key handlers and the ref compositions all
 * stay in {@link TugSheetContent}.
 *
 * It is one component because the height measured before a card commits and the
 * height the live sheet reports have to be the same box by construction rather
 * than by two authors keeping two trees in step.
 */
export function TugSheetPanel({
  panelRef,
  id,
  title,
  icon,
  iconTone = "muted",
  description,
  titleId,
  descriptionId,
  presentation,
  size,
  resizable = false,
  bodyScroll = false,
  aspectLockContent = false,
  showHeader = true,
  showHeaderRule = true,
  onKeyDown,
  onMouseDown,
  wrapInterior,
  trailing,
  children,
  className,
  ...rest
}: TugSheetPanelProps) {
  const interior = (
    <>
      {/* Sheet header: an optional role-colored icon left of the
          title + description (the TugAlert header layout). No close
          button — sheets dismiss via Cancel/Escape. Suppressed when
          `showHeader={false}` (e.g. TugAlertSheet owns the panel); the title
          still labels the dialog via aria-label above. */}
      {showHeader && (
        <TugSheetHeader
          title={title}
          icon={icon}
          iconTone={iconTone}
          description={description}
          titleId={titleId}
          descriptionId={descriptionId}
          showRule={showHeaderRule}
        />
      )}

      {/* Headerless sheets (e.g. TugAlertSheet) still expose their
          description for aria-describedby and reading order. */}
      {!showHeader && description && (
        <p id={descriptionId} className="tug-sheet-description">{description}</p>
      )}

      {/* Sheet body: arbitrary content, wrapped by the caller — the live
          sheet hands it in inside the trap's focus mode, so focusables
          there join this sheet's mode. */}
      <div className="tug-sheet-body">
        {children}
      </div>
    </>
  );

  return (
    <div
      ref={panelRef}
      className={cn("tug-sheet-content", className)}
      data-slot="tug-sheet"
      {...rest}
      id={id}
      role="dialog"
      aria-labelledby={showHeader ? titleId : undefined}
      aria-label={showHeader ? undefined : title}
      aria-describedby={description ? descriptionId : undefined}
      data-tug-sheet-presentation={presentation}
      data-size={size}
      data-resizable={resizable ? "true" : undefined}
      data-body-scroll={bodyScroll ? "true" : undefined}
      data-aspect-lock={aspectLockContent ? "true" : undefined}
      onKeyDown={onKeyDown}
      onMouseDown={onMouseDown}
    >
      {wrapInterior ? wrapInterior(interior) : interior}
      {trailing}
    </div>
  );
}
