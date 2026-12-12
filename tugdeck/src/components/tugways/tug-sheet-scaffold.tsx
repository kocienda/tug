/**
 * TugSheetScaffold — fixed-header / scrolling-body / fixed-footer layout for a
 * sheet's content.
 *
 * A common sheet shape is a document panel with a pinned header, a scrolling
 * middle, and a pinned footer of actions (e.g. `/diff`: title row → file list
 * → Done). Getting that to behave inside a {@link TugSheet} — where the panel
 * is JS-clamped to the canvas height — needs a specific flex chain so the body
 * (not the whole panel) scrolls and the footer never slides off. Rather than
 * reproduce that chain per sheet, render a `TugSheetScaffold` as the sheet
 * content and you get it for free.
 *
 * How it works: the scaffold's CSS marks its host (`tug-sheet-content:has(
 * .tug-sheet-scaffold)`) as a clipping flex column and makes `.tug-sheet-body`
 * fill it, so the scaffold can be `flex: 1` with a `flex: 1; overflow-y: auto`
 * body between two `flex: 0` regions. The {@link TugSheet} canvas clamp (always
 * on) bounds the panel height; the scaffold turns that bound into "body
 * scrolls, header + footer pinned." No per-sheet layout CSS, no `height: 100%`.
 *
 * Pair with `displayWidth` (`xl` for a document column) and, if desired,
 * `resizable` on the `showSheet` call — all orthogonal `TugSheet` capabilities.
 *
 * A sheet whose footer is a Done button passes `done` instead of a footer: the
 * scaffold renders the row as a `TugSheetActions` with the Done last, and
 * seeds the key view on it, which every such sheet otherwise wrote out by
 * hand. `done` and `footer` are exclusive; a sheet whose footer is more than
 * a Done keeps `footer`. The spacing a sheet used to add from outside is
 * three props: `scrollbarLane` keeps the body's text off the scrollbar,
 * `headerGap` spaces the header from the body, and `footerGap` lays the
 * footer out as a column with that gap, padded that much above.
 *
 * Laws: [L06] appearance via CSS, [L19] authoring guide, [L20] composed
 *       children keep their own tokens, [L11] the Done press is private to
 *       the sheet, so it is `onClick`-shaped.
 *
 * @module components/tugways/tug-sheet-scaffold
 */

import "./tug-sheet-scaffold.css";

import React from "react";

import { cn } from "@/lib/utils";
import { TugPushButton } from "./tug-push-button";
import { TugSheetActions } from "./tug-sheet-actions";
import { useSeedKeyView } from "./use-focusable";

/** The scaffold's own Done footer. */
export interface TugSheetScaffoldDone {
  /** @default "Done" */
  label?: string;
  testId: string;
  /** The scaffold's own group when omitted; pass the sheet's group to join its Tab walk. */
  focusGroup?: string;
  /** @default 0 */
  focusOrder?: number;
  /** The press (private to the sheet, so `onClick`-shaped by the chain law). */
  onPress: () => void;
  /** A control at the footer's leading edge (the usage sheet's Refresh). */
  leading?: React.ReactNode;
}

export interface TugSheetScaffoldProps extends React.ComponentPropsWithoutRef<"div"> {
  /** Pinned region above the scrolling body (e.g. a title + actions row). */
  header?: React.ReactNode;
  /** Pinned region below the scrolling body (e.g. a Done / Cancel row). */
  footer?: React.ReactNode;
  /** The scrolling body content. */
  children: React.ReactNode;
  /** Class on the scrollable body region. */
  bodyClassName?: string;
  /** A Done footer that seeds the key view; exclusive with `footer`. */
  done?: TugSheetScaffoldDone;
  /** Keep the body's content off the scrollbar (`padding-inline-end: md`). */
  scrollbarLane?: boolean;
  /** Space under the header (`lg`). */
  headerGap?: "lg";
  /** Lay the footer out as a column with this gap, padded this much above. */
  footerGap?: "xl" | "2xl";
}

/**
 * Lay out a sheet's content as header / scrolling-body / footer. Render this
 * as the `content` of a {@link TugSheet}; the body scrolls and the header +
 * footer stay pinned within the canvas-clamped panel.
 */
export const TugSheetScaffold = React.forwardRef<HTMLDivElement, TugSheetScaffoldProps>(function TugSheetScaffold(
  {
    header,
    footer,
    children,
    className,
    bodyClassName,
    done,
    scrollbarLane = false,
    headerGap,
    footerGap,
    ...rest
  },
  ref,
) {
  const ownGroup = React.useId();
  const doneGroup = done?.focusGroup ?? ownGroup;
  const doneOrder = done?.focusOrder ?? 0;
  // The Done is the key view the sheet opens on. The scaffold renders inside
  // the sheet's trapped focus mode, where the sheets' bodies seeded it before.
  useSeedKeyView(done !== undefined ? `${doneGroup}:${doneOrder}` : null);

  if (done !== undefined && footer !== undefined && import.meta.env.DEV) {
    console.error("TugSheetScaffold: `done` and `footer` are exclusive; the footer is not rendered.");
  }
  const footerNode =
    done !== undefined ? (
      <TugSheetActions leading={done.leading}>
        <TugPushButton
          size="sm"
          emphasis="primary"
          onClick={done.onPress}
          data-testid={done.testId}
          focusGroup={doneGroup}
          focusOrder={doneOrder}
        >
          {done.label ?? "Done"}
        </TugPushButton>
      </TugSheetActions>
    ) : (
      footer
    );

  return (
    <div
      ref={ref}
      className={cn("tug-sheet-scaffold", className)}
      data-slot="tug-sheet-scaffold"
      data-scrollbar-lane={scrollbarLane ? "true" : undefined}
      {...rest}
    >
      {header !== undefined ? (
        <div className="tug-sheet-scaffold-header" data-slot="tug-sheet-scaffold-header" data-gap={headerGap}>
          {header}
        </div>
      ) : null}
      <div
        className={cn("tug-sheet-scaffold-body", bodyClassName)}
        data-slot="tug-sheet-scaffold-body"
      >
        {children}
      </div>
      {footerNode !== undefined ? (
        <div className="tug-sheet-scaffold-footer" data-slot="tug-sheet-scaffold-footer" data-gap={footerGap}>
          {footerNode}
        </div>
      ) : null}
    </div>
  );
});
