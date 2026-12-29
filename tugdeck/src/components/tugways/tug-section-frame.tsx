/**
 * TugSectionFrame — one section of a panel: the sheet's header in a frame of
 * its own, with what the section holds under the title and its buttons at the
 * bottom right.
 *
 * It composes `TugSheetHeader` at its large step and `TugSheetActions`, so a
 * section reads as a small sheet. The body stands under the title, clear of
 * the icon column. A `question` turns the section's own button row into an
 * answer: its words stand above the row, in the body's column, and the host
 * passes the answers as `footer`, so nothing is raised over the panel.
 *
 * The frame folds nothing and holds no state. Sections that fold together
 * stand in a `TugSectionGroup`.
 *
 * Sibling: `TugSheetPanel`, which frames a header, a body and a row of
 * buttons the same way for a sheet.
 *
 * Laws: [L06] appearance via CSS and DOM (`dimmed` is a `data-*` attribute),
 *       [L16] pairings declared,
 *       [L19] component authoring guide,
 *       [L20] token sovereignty (the header, the buttons and whatever the body
 *       holds keep their own tokens)
 *
 * @module components/tugways/tug-section-frame
 */

import "./tug-section-frame.css";

import React from "react";

import { cn } from "@/lib/utils";
import { TugSheetActions } from "./tug-sheet-actions";
import { TugSheetHeader } from "./tug-sheet-header";
import type { TugSheetIconTone } from "./tug-sheet";

/** TugSectionFrame props. */
export interface TugSectionFrameProps
  extends Omit<React.ComponentPropsWithoutRef<"section">, "title"> {
  /** The section's name, or the question it asks. It names the region. */
  title: React.ReactNode;
  /** Left of the title, sized to the header's icon box. */
  icon?: React.ReactNode;
  /** @default "muted" */
  iconTone?: TugSheetIconTone;
  /** Under the title. */
  description?: React.ReactNode;
  /** Beside the title (a badge that says what kind of section it is). */
  trailing?: React.ReactNode;
  /**
   * Draw the header quieter, for a section that is not in use.
   * @selector [data-dimmed]
   * @default false
   */
  dimmed?: boolean;
  /** What the section holds, under the title. Absent, no body is drawn. */
  children?: React.ReactNode;
  /** Words the button row answers, between the body and the row. */
  question?: React.ReactNode;
  /** The section's buttons, the default last. Absent, no row is drawn. */
  footer?: React.ReactNode;
}

/** Whether a slot holds something to draw. */
function filled(node: React.ReactNode): boolean {
  return node !== undefined && node !== null && node !== false;
}

export const TugSectionFrame = React.forwardRef<HTMLElement, TugSectionFrameProps>(
  function TugSectionFrame(
    {
      title,
      icon,
      iconTone,
      description,
      trailing,
      dimmed = false,
      children,
      question,
      footer,
      className,
      ...rest
    },
    ref,
  ) {
    const titleId = React.useId();
    return (
      <section
        ref={ref}
        data-slot="tug-section-frame"
        className={cn("tug-section-frame", className)}
        {...rest}
        aria-labelledby={titleId}
        data-dimmed={dimmed ? "" : undefined}
        data-has-icon={filled(icon) ? "" : undefined}
        data-has-description={filled(description) ? "" : undefined}
      >
        <TugSheetHeader
          className="tug-section-frame-header"
          size="lg"
          titleId={titleId}
          icon={icon}
          iconTone={iconTone}
          title={title}
          description={description}
          trailing={trailing}
        />
        {filled(children) ? <div className="tug-section-frame-body">{children}</div> : null}
        {filled(question) ? <div className="tug-section-frame-question">{question}</div> : null}
        {filled(footer) ? <TugSheetActions>{footer}</TugSheetActions> : null}
      </section>
    );
  },
);
