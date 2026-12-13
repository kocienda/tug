/**
 * gallery-tug-sheet-actions.tsx — `TugSheetActions` demo tab for the
 * Component Gallery.
 *
 * Shows the footer row with trailing buttons only (the default last), with a
 * leading control, and with a leading control and a status line.
 *
 * @shows tug-sheet-actions
 *
 * @module components/tugways/cards/gallery-tug-sheet-actions
 */

import React from "react";

import { TugSheetActions } from "@/components/tugways/tug-sheet-actions";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

const rowStyle: React.CSSProperties = { maxWidth: "460px" };

export function GalleryTugSheetActions() {
  return (
    <div className="cg-content" data-testid="gallery-tug-sheet-actions">
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Trailing buttons</TugLabel>
        <div style={rowStyle}>
          <TugSheetActions>
            <TugPushButton size="sm" emphasis="outlined">Cancel</TugPushButton>
            <TugPushButton size="sm" emphasis="primary">Save</TugPushButton>
          </TugSheetActions>
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Leading control</TugLabel>
        <div style={rowStyle}>
          <TugSheetActions leading={<TugPushButton size="sm" emphasis="outlined">Refresh</TugPushButton>}>
            <TugPushButton size="sm" emphasis="primary">Done</TugPushButton>
          </TugSheetActions>
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Leading control and status</TugLabel>
        <div style={rowStyle}>
          <TugSheetActions
            leading={<TugPushButton size="sm" emphasis="outlined">Done</TugPushButton>}
            status={<TugLabel size="2xs">Rendering…</TugLabel>}
          >
            <TugPushButton size="sm" emphasis="primary">Copy</TugPushButton>
          </TugSheetActions>
        </div>
      </div>
    </div>
  );
}
