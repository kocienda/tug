/**
 * TugSheetActions — a sheet's footer row of buttons.
 *
 * The trailing buttons sit at the row's end, the default last. A sheet whose
 * footer also carries a control that is not one of its answers (a Refresh, a
 * Done that is not the default) puts it in `leading`, at the row's start, and
 * a line of state beside it ("Rendering…") in `status`; the answers then sit
 * in a trailing group pushed to the end.
 *
 * With neither `leading` nor `status` the buttons are the row's direct
 * children, which is the markup every sheet footer drew by hand before this
 * component: `div.tug-sheet-actions` and its buttons. The row's base look
 * (flex, the gap, the top margin, the buttons' width floor) is in
 * `tug-sheet.css` beside the rest of the sheet; this component's own file
 * holds only the leading layout.
 *
 * Laws: [L06] appearance via CSS and DOM,
 *       [L19] component authoring guide (`data-slot`, `cn`, the rest spread),
 *       [L20] token sovereignty (the buttons keep their own tokens)
 *
 * @module components/tugways/tug-sheet-actions
 */

import "./tug-sheet-actions.css";

import React from "react";

import { cn } from "@/lib/utils";

/** TugSheetActions props. */
export interface TugSheetActionsProps extends React.ComponentPropsWithoutRef<"div"> {
  /** At the leading edge (a Done that is not the default, a Refresh). */
  leading?: React.ReactNode;
  /** Beside `leading` (a "Rendering…" line). */
  status?: React.ReactNode;
  /** The trailing buttons, default last. */
  children?: React.ReactNode;
}

export const TugSheetActions = React.forwardRef<HTMLDivElement, TugSheetActionsProps>(
  function TugSheetActions({ leading, status, children, className, ...rest }, ref) {
    const hasLeading =
      (leading !== undefined && leading !== null) ||
      (status !== undefined && status !== null);
    return (
      <div
        ref={ref}
        className={cn("tug-sheet-actions", className)}
        data-slot="tug-sheet-actions"
        {...rest}
        data-has-leading={hasLeading ? "true" : undefined}
      >
        {hasLeading ? (
          <>
            {leading}
            {status}
            <span className="tug-sheet-actions-trailing">{children}</span>
          </>
        ) : (
          children
        )}
      </div>
    );
  },
);
