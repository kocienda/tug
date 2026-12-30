/**
 * mark-section — the parts an opened mark is made of on the full-size card: a
 * section under a heading as large as its text, with where its words are from
 * at the heading's far end, and the sections under the mark's header, which
 * fold.
 *
 * The folding sections are one `TugAccordion`, each ruled off from what stands
 * above it. Any of them may be open at once. With more than one, each is
 * carried by its header and set down above or below the others
 * (`useBlockReorder`); the drop is the host's to keep.
 *
 * Laws: [L06] a carry is on the DOM until it is dropped; [L11] a header's
 *       press reaches this responder as `toggleSection`; [L16] pairings
 *       declared; [L19] component authoring guide; [L20] the accordion keeps
 *       its own tokens.
 *
 * @module components/arcs/mark-section
 */

import "./mark-section.css";

import React, { useCallback, useId, useRef } from "react";

import { useBlockReorder, type BlockReorderHandle } from "@/components/tugways/block-reorder";
import { TugAccordion, TugAccordionItem } from "@/components/tugways/tug-accordion";
import { TugBlockDropCaret } from "@/components/tugways/tug-block-drop-caret";
import { useResponderForm } from "@/components/tugways/use-responder-form";

export interface MarkSectionProps extends Omit<React.ComponentPropsWithoutRef<"section">, "title"> {
  title: React.ReactNode;
  /** Where the words are from, or what may be done with them. */
  from?: React.ReactNode;
}

export function MarkSection({ title, from, className, children, ...rest }: MarkSectionProps): React.ReactElement {
  return (
    <section className={className !== undefined ? `mark-section ${className}` : "mark-section"} {...rest}>
      <div className="mark-section-head">
        <h3 className="mark-section-title">{title}</h3>
        {from !== undefined ? <span className="mark-section-from">{from}</span> : null}
      </div>
      {children}
    </section>
  );
}

/** One folding section of an opened mark. */
export interface MarkFoldSection {
  /** What the section is, among its siblings. */
  name: string;
  title: string;
  slot: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
}

export interface MarkSectionsProps {
  /** The sections, in the order they stand. */
  sections: readonly MarkFoldSection[];
  /** The sections were set down in this order: a drop. Absent, none is carried. */
  onReorder?: (order: readonly string[]) => void;
}

const SECTIONS_SELECTOR = ".mark-sections > .tug-accordion-item";
/** A section is carried by its own header, whose trigger is the header's surface. */
const SECTIONS_HANDLE: BlockReorderHandle = {
  selector: `${SECTIONS_SELECTOR} > .tug-accordion-header`,
  surface: ".tug-accordion-trigger",
};

/** The sections under an opened mark's header. */
export function MarkSections({ sections, onReorder }: MarkSectionsProps): React.ReactElement | null {
  const sender = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    toggleSectionMulti: {
      [sender]: (next) => {
        for (const section of sections) {
          const open = next.includes(section.name);
          if (open !== section.open) section.onOpenChange(open);
        }
      },
    },
  });
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const caretRef = useRef<HTMLDivElement | null>(null);
  const setWrap = useCallback(
    (el: HTMLDivElement | null): void => {
      wrapRef.current = el;
      responderRef(el);
    },
    [responderRef],
  );
  const carried = onReorder !== undefined && sections.length > 1;
  const { onRowPointerDown } = useBlockReorder({
    containerRef: wrapRef,
    caretRef,
    getVisibleOrder: () => sections.map((section) => section.name),
    commit: (order) => onReorder?.(order),
    selector: SECTIONS_SELECTOR,
    kindAttr: "data-accordion-item-value",
    handle: SECTIONS_HANDLE,
  });
  if (sections.length === 0) return null;
  return (
    <ResponderScope>
      {/* The carry's container: the caret is placed within it. */}
      <div ref={setWrap} className="mark-sections-wrap" data-slot="mark-sections">
        <TugBlockDropCaret ref={caretRef} />
        <TugAccordion
          type="multiple"
          value={sections.filter((section) => section.open).map((section) => section.name)}
          senderId={sender}
          variant="plain"
          density="compact"
          chevron="leading"
          contentInset="none"
          className="mark-sections"
        >
          {sections.map((section) => (
            <TugAccordionItem
              key={section.name}
              value={section.name}
              variant="section"
              data-slot={section.slot}
              trigger={<span className="mark-section-title">{section.title}</span>}
              {...(carried ? { onPointerDown: (event) => onRowPointerDown(section.name, event) } : {})}
            >
              <div className="mark-sections-body">{section.children}</div>
            </TugAccordionItem>
          ))}
        </TugAccordion>
      </div>
    </ResponderScope>
  );
}
