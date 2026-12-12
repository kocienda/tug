/**
 * catalog-sheet-row.tsx — one row of a catalogue sheet: the Explain Code
 * sheet's diagram forms and the Visualize Data sheet's chart recipes.
 *
 * A row is its title across the top (an icon, a name, and a Sample mark when
 * the figure is a sample), then its text on the left and a thumbnail figure on
 * the right. A sheet too narrow for both stacks them; the sheet's body is the
 * query container. The two sheets differ only in the figure's height, a
 * diagram's being taller than a chart's, and in a name that is a sentence
 * rather than a word to type, so those are props.
 *
 * Compositional — composes `TugLabel`; the figure and the button are the
 * sheet's and keep their own tokens ([L20]).
 *
 * Laws: [L06] the figure kind and the plain name are attributes, [L16] every
 *       colour rule names its surface, [L19] the file pair, [L20] composed
 *       children keep tokens.
 *
 * @module components/tugways/cards/catalog-sheet-row
 */

import "./catalog-sheet-row.css";

import type { LucideIcon } from "lucide-react";
import React from "react";

import { TugLabel } from "@/components/tugways/tug-label";

export interface CatalogSheetRowProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "children"> {
  /** The row's name, set as code unless `plainName`. */
  name: React.ReactNode;
  /** The name is a sentence, not a word to type, so it is set in the text face. */
  plainName?: boolean;
  /** The icon before the name. */
  icon: LucideIcon;
  /** The figure is a sample rather than the project's own, so the row says so. */
  sampled: boolean;
  /** Which kind of figure the row shows: a diagram is drawn taller than a chart. */
  figure: "diagram" | "chart";
  /** What the figure column holds; absent for a row with no figure. */
  figureContent?: React.ReactNode;
  /** The row's action, under its text. */
  button: React.ReactNode;
  /** The text column's lines, above the button. */
  children?: React.ReactNode;
}

export function CatalogSheetRow({
  name,
  plainName = false,
  icon: Icon,
  sampled,
  figure,
  figureContent,
  button,
  children,
  className,
  ...rest
}: CatalogSheetRowProps): React.ReactElement {
  return (
    <div {...rest} className={className === undefined ? "catalog-sheet-row" : `catalog-sheet-row ${className}`}>
      <div className="catalog-sheet-row-title">
        <div className="catalog-sheet-row-heading">
          <Icon className="catalog-sheet-row-icon" size={16} aria-hidden />
          <div className="catalog-sheet-row-name" data-plain={plainName ? "" : undefined}>
            {name}
          </div>
        </div>
        {sampled ? (
          <TugLabel size="2xs" volume="eyebrow" className="catalog-sheet-row-sample-mark">
            Sample
          </TugLabel>
        ) : null}
      </div>
      <div className="catalog-sheet-row-text">
        {children}
        <div className="catalog-sheet-row-actions">{button}</div>
      </div>
      {figureContent !== undefined ? (
        <div className="catalog-sheet-row-figure" data-figure={figure}>
          {figureContent}
        </div>
      ) : null}
    </div>
  );
}
