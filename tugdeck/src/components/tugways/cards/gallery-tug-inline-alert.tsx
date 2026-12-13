/**
 * gallery-tug-inline-alert.tsx — `TugInlineAlert` demo tab for the Component
 * Gallery.
 *
 * Shows every tone, the accent bar, a title-only alert, and an alert with
 * actions.
 *
 * @shows tug-inline-alert
 *
 * @module components/tugways/cards/gallery-tug-inline-alert
 */

import React from "react";

import { TugInlineAlert, type TugInlineAlertTone } from "@/components/tugways/tug-inline-alert";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

const TONES: TugInlineAlertTone[] = ["muted", "agent", "accent", "action", "caution", "danger"];

const stackStyle: React.CSSProperties = { display: "flex", flexDirection: "column", gap: "8px" };

export function GalleryTugInlineAlert() {
  return (
    <div className="cg-content" data-testid="gallery-tug-inline-alert">
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Tones</TugLabel>
        <div style={stackStyle}>
          {TONES.map((tone) => (
            <TugInlineAlert key={tone} tone={tone} title={`tone="${tone}"`} message="A sentence of detail under the title." />
          ))}
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Accent bar</TugLabel>
        <div style={stackStyle}>
          <TugInlineAlert tone="caution" accent title="With the accent bar" message="accent={true}" />
          <TugInlineAlert tone="caution" accent={false} title="Without it" message="accent={false}" />
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Title only, actions, and a detail line</TugLabel>
        <div style={stackStyle}>
          <TugInlineAlert tone="muted" title="Nothing to show yet" />
          <TugInlineAlert
            tone="danger"
            live="alert"
            title="The push was rejected"
            message="The remote has commits this branch does not."
            trailing={<TugPushButton size="sm" emphasis="outlined">Fetch</TugPushButton>}
          />
          <TugInlineAlert
            tone="danger"
            live="alert"
            title="Can't open this file"
            message="The file does not exist."
            description="/Users/someone/projects/notes/2026/a-long-directory-name/draft.md"
            trailing={<TugPushButton size="sm" emphasis="outlined">Try Again</TugPushButton>}
          />
        </div>
      </div>
    </div>
  );
}
