/**
 * gallery-tug-sheet-header.tsx — `TugSheetHeader` demo tab for the Component
 * Gallery.
 *
 * Shows the header as a sheet draws it: a title alone, with an icon and a
 * description, at the large size, with a trailing node in the title row, and
 * without its rule.
 *
 * @shows tug-sheet-header
 *
 * @module components/tugways/cards/gallery-tug-sheet-header
 */

import React from "react";
import { FileText, Share } from "lucide-react";

import { TugSheetHeader } from "@/components/tugways/tug-sheet-header";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

const boxStyle: React.CSSProperties = { maxWidth: "460px" };

export function GalleryTugSheetHeader() {
  return (
    <div className="cg-content" data-testid="gallery-tug-sheet-header">
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Title</TugLabel>
        <div style={boxStyle}>
          <TugSheetHeader title="Memory" />
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Icon and description</TugLabel>
        <div style={boxStyle}>
          <TugSheetHeader
            title="Save Changes"
            icon={<FileText />}
            iconTone="accent"
            description="The file was changed on disk since it was opened."
          />
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Large</TugLabel>
        <div style={boxStyle} data-testid="gallery-sheet-header-large">
          <TugSheetHeader
            size="lg"
            title="Where do your projects live?"
            icon={<FileText />}
            iconTone="active"
            description="For a panel that is all headers."
          />
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Trailing node</TugLabel>
        <div style={boxStyle}>
          <TugSheetHeader
            title="Share Session"
            icon={<Share />}
            trailing={<TugPushButton size="sm" emphasis="outlined">Select All</TugPushButton>}
          />
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">No rule</TugLabel>
        <div style={boxStyle}>
          <TugSheetHeader title="Usage" showRule={false} />
        </div>
      </div>
    </div>
  );
}
