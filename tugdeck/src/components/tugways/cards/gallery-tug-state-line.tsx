/**
 * gallery-tug-state-line.tsx — `TugStateLine` page for the Component Gallery.
 *
 * The line a list or a panel shows in place of its content: empty, busy, or
 * failed, each as a line inside a list and as the fill of an empty panel.
 *
 * @shows tug-state-line
 * @module components/tugways/cards/gallery-tug-state-line
 */

import React from "react";

import { TugStateLine } from "@/components/tugways/tug-state-line";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

const PANEL: React.CSSProperties = {
  height: "96px",
  maxWidth: "320px",
  display: "flex",
  border: "1px dashed var(--tug7-element-global-border-normal-default-rest)",
};

export function GalleryTugStateLine() {
  return (
    <div className="cg-content" data-testid="gallery-tug-state-line">
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Line — in a list</TugLabel>
        <div style={{ maxWidth: "320px" }}>
          <TugStateLine>None</TugStateLine>
          <TugStateLine>No matches</TugStateLine>
          <TugStateLine kind="busy">Loading…</TugStateLine>
          <TugStateLine kind="error">Couldn&rsquo;t read the list.</TugStateLine>
          <TugStateLine mono>None</TugStateLine>
          <TugStateLine volume="whisper">No sessions match</TugStateLine>
          <TugStateLine align="start">No agents running</TugStateLine>
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Fill — an empty panel</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          <div style={PANEL}>
            <TugStateLine layout="fill">No sessions yet</TugStateLine>
          </div>
          <div style={PANEL}>
            <TugStateLine layout="fill" kind="busy">Reading the commit…</TugStateLine>
          </div>
          <div style={PANEL}>
            <TugStateLine layout="fill" kind="error">The diff could not be read.</TugStateLine>
          </div>
        </div>
      </div>
    </div>
  );
}
