/**
 * gallery-tug-disclosure.tsx — `TugDisclosure` page for the Component Gallery.
 *
 * The chevron that says whether a row is open, at each size, closed and open,
 * and on a row that owns the press, as the app seats it: pressing the row
 * moves the fold, and the chevron follows the row's `open`. The chevron itself
 * is not a control.
 *
 * @shows tug-disclosure
 * @module components/tugways/cards/gallery-tug-disclosure
 */

import React, { useState } from "react";

import { TugDisclosure, type TugDisclosureSize } from "@/components/tugways/tug-disclosure";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugPressable } from "@/components/tugways/tug-pressable";
import { TugSeparator } from "@/components/tugways/tug-separator";

const SIZES: TugDisclosureSize[] = ["2xs", "xs", "sm", "md"];
const ROW: React.CSSProperties = { display: "flex", gap: "12px", alignItems: "center" };

export function GalleryTugDisclosure() {
  // Which way the owned fold stands — the row's own data, read back by the
  // chevron as its `open` prop.
  const [open, setOpen] = useState(false);

  return (
    <div className="cg-content" data-testid="gallery-tug-disclosure">
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">On a row that owns the press</TugLabel>
        <TugPressable
          style={ROW}
          aria-expanded={open}
          onClick={() => setOpen((was) => !was)}
          data-testid="gallery-disclosure-owner"
        >
          <TugDisclosure open={open} size="sm" />
          <TugLabel size="sm">{open ? "Details shown" : "Details hidden"}</TugLabel>
        </TugPressable>
      </div>

      <TugSeparator />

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
