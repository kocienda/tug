/**
 * gallery-tug-fold-header.tsx — `TugFoldHeader` page for the Component
 * Gallery.
 *
 * The press that opens and closes a fold, as the app uses it: held by its
 * owner (`expanded` + `onToggle`, as the thinking block and the Changes
 * shade's arc rows hold it), held on the DOM (`defaultExpanded`, as a tool
 * block's disclosure does), the chevron leading, trailing or absent, and
 * disabled. Opening a fold is the view's own state, so the toggle is a
 * callback and not a chain action.
 *
 * @shows tug-fold-header
 * @module components/tugways/cards/gallery-tug-fold-header
 */

import React, { useState } from "react";

import { TugFoldHeader } from "@/components/tugways/tug-fold-header";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

const HEADER: React.CSSProperties = { display: "inline-flex", alignItems: "center", gap: "4px" };
const COLUMN: React.CSSProperties = { display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "8px" };

export function GalleryTugFoldHeader() {
  const [open, setOpen] = useState(false);

  return (
    <div className="cg-content" data-testid="gallery-tug-fold-header">
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Held by its owner</TugLabel>
        <div style={COLUMN}>
          <TugFoldHeader
            expanded={open}
            controls="gallery-fold-header-body"
            onToggle={(next) => setOpen(next)}
            style={HEADER}
          >
            <TugLabel>Thinking</TugLabel>
          </TugFoldHeader>
          {open && (
            <div id="gallery-fold-header-body" style={{ paddingLeft: "20px" }}>
              <TugLabel size="xs" volume="calm">The fold&rsquo;s body, shown while the owner holds it open.</TugLabel>
            </div>
          )}
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Held on the DOM — chevron leading, trailing, none</TugLabel>
        <div style={COLUMN}>
          <TugFoldHeader defaultExpanded style={HEADER}>
            <TugLabel>Leading chevron, open</TugLabel>
          </TugFoldHeader>
          <TugFoldHeader chevron="trailing" style={HEADER}>
            <TugLabel>Trailing chevron, closed</TugLabel>
          </TugFoldHeader>
          <TugFoldHeader chevron="none" style={HEADER}>
            <TugLabel>No chevron — the row draws its own state</TugLabel>
          </TugFoldHeader>
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Disabled</TugLabel>
        <TugFoldHeader disabled style={HEADER}>
          <TugLabel>Nothing to open</TugLabel>
        </TugFoldHeader>
      </div>
    </div>
  );
}
