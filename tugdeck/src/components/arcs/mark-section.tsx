/**
 * mark-section — the parts an opened mark is made of on the full-size card: a
 * section under a heading as large as its text, with where its words are from
 * at the heading's far end, and a fold, ruled off from what stands above it.
 *
 * Laws: [L16] pairings declared; [L19] component authoring guide; [L20] the
 *       fold header keeps its own tokens.
 *
 * @module components/arcs/mark-section
 */

import "./mark-section.css";

import React from "react";

import { TugFoldHeader } from "@/components/tugways/tug-fold-header";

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

export interface MarkFoldProps {
  title: string;
  slot: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
}

/** What is drawn only while it is open. */
export function MarkFold({ title, slot, open, onOpenChange, children }: MarkFoldProps): React.ReactElement {
  return (
    <div className="mark-section mark-fold" data-slot={slot}>
      <TugFoldHeader className="mark-fold-press" open={open} chevron="leading" chevronSize="sm" onOpenChange={onOpenChange}>
        <span className="mark-section-title">{title}</span>
      </TugFoldHeader>
      {open ? children : null}
    </div>
  );
}
