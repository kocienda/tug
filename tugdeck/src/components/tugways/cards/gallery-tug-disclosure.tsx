/**
 * gallery-tug-disclosure.tsx — `TugDisclosure` page for the Component Gallery.
 *
 * The chevron that says whether a row is open, at each size, closed and open.
 * The app puts it on a row or a header that owns the press; the chevron itself
 * is not a control.
 *
 * @shows tug-disclosure
 * @module components/tugways/cards/gallery-tug-disclosure
 */

import React from "react";

import { TugDisclosure, type TugDisclosureSize } from "@/components/tugways/tug-disclosure";
import { TugLabel } from "@/components/tugways/tug-label";

const SIZES: TugDisclosureSize[] = ["2xs", "xs", "sm", "md"];
const ROW: React.CSSProperties = { display: "flex", gap: "12px", alignItems: "center" };

export function GalleryTugDisclosure() {
  return (
    <div className="cg-content" data-testid="gallery-tug-disclosure">
      {SIZES.map((size) => (
        <div className="cg-section" key={size}>
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">{size}</TugLabel>
          <div style={ROW}>
            <TugDisclosure open={false} size={size} />
            <TugDisclosure open size={size} />
          </div>
        </div>
      ))}
    </div>
  );
}
