/**
 * `HeaderMeasure` — a time, a count or a size in a block's header or rows.
 *
 * Plain text in the `measure` role (`styles/tug-type.css`), so every such
 * figure looks alike wherever it stands. `DiffMeasures` is the `+N` / `−M`
 * pair, each its own measure and neither tinted ([P27]).
 *
 * `HeaderMeasures` seats them in a header's one-line box. A measure is smaller
 * than the words beside it, so centring it would lift it off their baseline;
 * the wrapper is a line of the header's own type, and what it holds sits on
 * that line's baseline (`tuglaws/type-alignment.md` rule (ii)).
 *
 * Laws: [L06] the look is CSS keyed on the role; [L19] no stylesheet of its
 * own: the role file sets the type and `block-header.css` the wrapper's line.
 *
 * @module components/tugways/blocks/header-measure
 */

import React from "react";

import { formatDiffSummaryParts } from "./tool-result-summary";

/** An outcome a measure can report. */
export type MeasureTone = "good" | "bad";

export interface HeaderMeasureProps {
  tone?: MeasureTone;
  /** Forwarded to the element, for text painted outside React. */
  ref?: React.Ref<HTMLSpanElement>;
  children?: React.ReactNode;
}

export function HeaderMeasure({ tone, ref, children }: HeaderMeasureProps): React.ReactElement {
  return (
    <span ref={ref} data-type-role="measure" data-type-tone={tone}>
      {children}
    </span>
  );
}

export function DiffMeasures({ added, removed }: { added: number; removed: number }): React.ReactElement {
  const parts = formatDiffSummaryParts({ added, removed });
  return (
    <>
      <HeaderMeasure>{parts.added}</HeaderMeasure>
      <HeaderMeasure>{parts.removed}</HeaderMeasure>
    </>
  );
}

export function HeaderMeasures({ children }: { children: React.ReactNode }): React.ReactElement {
  return <span className="tool-call-header-measures">{children}</span>;
}
