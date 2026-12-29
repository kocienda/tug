/**
 * TugSectionGroup — sections that fold together, under a header that names
 * them at the left and says where each one stands at the right.
 *
 * The name is an eyebrow. What stands at the trailing edge, usually a badge
 * per section, is kept apart from it, because the one is a name and the other
 * is a call to action, and it wraps onto further lines rather than crowding
 * the name. A closed group still draws its header whole, so folding hides no
 * section's standing.
 *
 * It is a `TugAccordionItem` and folds as one: it must stand inside a
 * `TugAccordion`, which holds which groups are open and dispatches the
 * toggle. Give that accordion `variant="plain"`, `chevron="end"` and
 * `contentInset="none"`. Its children are `TugSectionFrame`s, nothing among
 * them folds, and a closed group unmounts them.
 *
 * Sibling: `TugAccordionItem`.
 *
 * Laws: [L06] appearance via CSS and DOM,
 *       [L11] the accordion emits the toggle and its host holds what is open,
 *       [L19] component authoring guide,
 *       [L20] token sovereignty (the accordion's header, the label and the
 *       badges keep their own tokens)
 *
 * @module components/tugways/tug-section-group
 */

import "./tug-section-group.css";

import React from "react";

import { cn } from "@/lib/utils";
import { TugAccordionItem } from "./tug-accordion";
import { TugLabel } from "./tug-label";

/** TugSectionGroup props. */
export interface TugSectionGroupProps
  extends Omit<React.ComponentPropsWithoutRef<"div">, "children"> {
  /** Identifies the group within its accordion. */
  value: string;
  /** The group's name, drawn as an eyebrow. */
  label: React.ReactNode;
  /**
   * Where the group's sections stand, at the header's trailing edge and
   * before the chevron. A press on a badge there folds the group as a press
   * anywhere on the header does; a live control keeps its own press.
   */
  trailing?: React.ReactNode;
  /** The sections. */
  children: React.ReactNode;
}

export const TugSectionGroup = React.forwardRef<HTMLDivElement, TugSectionGroupProps>(
  function TugSectionGroup({ value, label, trailing, children, className, ...rest }, ref) {
    const hasTrailing = trailing !== undefined && trailing !== null;
    return (
      <TugAccordionItem
        ref={ref}
        data-slot="tug-section-group"
        className={cn("tug-section-group", className)}
        {...rest}
        value={value}
        variant="section"
        // The trailing cell takes the row, so a long run of badges wraps in
        // the room the name leaves.
        fill={hasTrailing ? "trailing" : "trigger"}
        trigger={
          <TugLabel size="md" volume="eyebrow">
            {label}
          </TugLabel>
        }
        trailing={hasTrailing ? <span className="tug-section-group-trailing">{trailing}</span> : undefined}
      >
        <div className="tug-section-group-sections">{children}</div>
      </TugAccordionItem>
    );
  },
);
