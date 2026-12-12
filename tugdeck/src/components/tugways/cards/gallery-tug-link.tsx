/**
 * gallery-tug-link.tsx — `TugLink` demo tab for the Component Gallery.
 *
 * Shows an internal link, an external link with and without its icon, a
 * link inside running prose, and `TugPressable` — the bare press, in its
 * `link` look set in a sentence and its `bare` look as a hit target.
 *
 * @module components/tugways/cards/gallery-tug-link
 */

import React from "react";

import { TugLink } from "@/components/tugways/tug-link";
import { TugPressable } from "@/components/tugways/tug-pressable";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

export function GalleryTugLink() {
  return (
    <div className="cg-content" data-testid="gallery-tug-link">
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Kinds</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          <TugLink href="#gallery">Internal link</TugLink>
          <TugLink href="https://example.com" external>External link</TugLink>
          <TugLink href="https://example.com" external hideExternalIcon>External, icon hidden</TugLink>
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">In prose</TugLabel>
        <TugLabel>
          A link sits in a sentence and takes the sentence&apos;s size: read the{" "}
          <TugLink href="https://example.com" external>release notes</TugLink> before updating.
        </TugLabel>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel className="cg-section-title">Presses</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          <TugLabel>
            A press that acts rather than navigates reads as text:{" "}
            <TugPressable look="link" style={{ textDecoration: "underline" }} onClick={() => {}}>
              open the folder
            </TugPressable>{" "}
            in the Finder.
          </TugLabel>
          <TugPressable style={{ display: "inline-flex", alignSelf: "flex-start", padding: "2px 4px" }} onClick={() => {}}>
            <TugLabel>A bare hit target that draws its own face</TugLabel>
          </TugPressable>
        </div>
      </div>
    </div>
  );
}
