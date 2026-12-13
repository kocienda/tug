/**
 * gallery-separator.tsx -- TugSeparator as the app uses it.
 *
 * The app's separators are plain horizontal rules between a block's parts
 * (a tool block's input and output, a dialog's rail and its working surface)
 * and one labelled form: a capped title over a section of the developer
 * panel, which is not decorative because it names the section. No call site
 * passes an ornament, a length, an alignment or a vertical orientation.
 *
 * App-tests use this page as a card with no editing surface, so it holds no
 * field.
 *
 * @shows tug-separator
 *
 * @module components/tugways/cards/gallery-separator
 */

import React from "react";
import { TugSeparator } from "@/components/tugways/tug-separator";
import { TugLabel } from "@/components/tugways/tug-label";

const blockStyle: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "8px",
  maxWidth: "420px",
  fontSize: "0.8125rem",
};

export function GallerySeparator() {
  return (
    <div className="cg-content" data-testid="gallery-separator">
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Between a Block's Parts</TugLabel>
        <div style={blockStyle}>
          <TugLabel size="sm">Input: grep -n "TODO" src/</TugLabel>
          <TugSeparator />
          <TugLabel size="sm" volume="calm">Output: 3 matches</TugLabel>
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">A Section Title</TugLabel>
        <TugLabel size="2xs" volume="calm">
          Capped and labelled, and not decorative: the label names the section
          below it, so assistive technology reads it.
        </TugLabel>
        <div style={blockStyle}>
          <TugSeparator label="Session" capped decorative={false} />
          <TugLabel size="sm" volume="calm">id 048e4155 · 214 turns</TugLabel>
          <TugSeparator label="Transport" capped decorative={false} />
          <TugLabel size="sm" volume="calm">connected · 3 ms</TugLabel>
        </div>
      </div>
    </div>
  );
}
