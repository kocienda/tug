/**
 * gallery-tug-commit-sha-text.tsx — `TugCommitShaText` page for the Component
 * Gallery.
 *
 * A commit's short sha as text, copied whole: with its own Copy menu, without
 * it where a host row claims the right-click, and with a host's activation.
 *
 * @shows tug-commit-sha-text
 * @module components/tugways/cards/gallery-tug-commit-sha-text
 */

import React, { useState } from "react";

import { TugCommitShaText } from "@/components/tugways/tug-commit-sha-text";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

const SHA = "1f122dbd0a7c4e6b9d2f3a1c5e8b7d6f4a3c2b1e";
const ROW: React.CSSProperties = { display: "flex", gap: "8px", alignItems: "baseline" };

export function GalleryTugCommitShaText() {
  const [activated, setActivated] = useState(0);

  return (
    <div className="cg-content" data-testid="gallery-tug-commit-sha-text">
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">With its own Copy menu</TugLabel>
        <div style={ROW}>
          <TugCommitShaText sha={SHA} />
          <TugLabel size="xs" volume="calm">Sort the gallery&rsquo;s demos under one heading</TugLabel>
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">In a host row that owns the right-click</TugLabel>
        <div style={ROW}>
          <TugCommitShaText sha={SHA} menu={false} />
          <TugLabel size="xs" volume="calm">The row&rsquo;s menu offers the full hash</TugLabel>
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">With a host&rsquo;s activation</TugLabel>
        <div style={ROW}>
          <TugCommitShaText sha={SHA} onActivate={() => setActivated((n) => n + 1)} />
          <TugLabel size="xs" volume="calm">{`Activated ${activated} time${activated === 1 ? "" : "s"}`}</TugLabel>
        </div>
      </div>
    </div>
  );
}
