/**
 * gallery-tug-key-value-row.tsx — `TugKeyValueRow` page for the Component
 * Gallery.
 *
 * The three layouts as tool blocks and legends use them: a field on one line,
 * a field whose value is a block, and grid rows that fall onto their parent's
 * tracks.
 *
 * @shows tug-key-value-row
 * @module components/tugways/cards/gallery-tug-key-value-row
 */

import React from "react";

import { TugKeyValueRow } from "@/components/tugways/tug-key-value-row";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

const LEGEND: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "max-content 1fr max-content",
  columnGap: "8px",
  maxWidth: "260px",
};

export function GalleryTugKeyValueRow() {
  return (
    <div className="cg-content" data-testid="gallery-tug-key-value-row">
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Inline — a tool block&rsquo;s fields</TugLabel>
        <div style={{ maxWidth: "360px" }}>
          <TugKeyValueRow label="cron"><code>*/5 * * * *</code></TugKeyValueRow>
          <TugKeyValueRow label="recurring">yes</TugKeyValueRow>
          <TugKeyValueRow label="path"><code>/work/tug/.tug/worktrees/gallery-conformance</code></TugKeyValueRow>
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Stacked — a value that is a block</TugLabel>
        <div style={{ maxWidth: "360px" }}>
          <TugKeyValueRow label="prompt" layout="stacked">
            Check whether the nightly build went green, and say which suite was red if it did not.
          </TugKeyValueRow>
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Grid — a usage legend</TugLabel>
        <div style={LEGEND}>
          <TugKeyValueRow layout="grid" label="Cost" detail="62%">$1.24</TugKeyValueRow>
          <TugKeyValueRow layout="grid" label="Turns" detail={null}>18</TugKeyValueRow>
          <TugKeyValueRow layout="grid" label="Cache" detail="31%" trailing="hit">4.1k</TugKeyValueRow>
        </div>
      </div>
    </div>
  );
}
