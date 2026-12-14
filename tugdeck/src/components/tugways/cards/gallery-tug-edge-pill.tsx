/**
 * gallery-tug-edge-pill.tsx — `TugEdgePill` demo tab for the Component Gallery.
 *
 * Each tone, pinned to the top edge of its own frame: a status with a
 * trailing button, a success, a danger, and an accent offer that opens and
 * dismisses.
 *
 * @shows tug-edge-pill
 *
 * @module components/tugways/cards/gallery-tug-edge-pill
 */

import { ArrowDownToLine, Check, CircleAlert } from "lucide-react";
import React from "react";

import { TugEdgePill } from "@/components/tugways/tug-edge-pill";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";

const FRAME: React.CSSProperties = {
  position: "relative",
  height: "44px",
  borderTop: "1px solid var(--tug7-element-global-border-normal-default-rest)",
};

function Frame({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="cg-section">
      <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">{title}</TugLabel>
      <div style={FRAME}>{children}</div>
    </div>
  );
}

const noop = () => {};

export function GalleryTugEdgePill() {
  return (
    <div className="cg-content" data-testid="gallery-tug-edge-pill">
      <Frame title="Neutral, with a button">
        <TugEdgePill
          icon={<TugProgressIndicator variant="spinner" state="running" tone="caution" size={12} />}
          label="Reconnecting · next try in 4s"
          tooltip="Why the line could not say"
          button={{ label: "Try Now", onPress: noop }}
        />
      </Frame>
      <Frame title="Success">
        <TugEdgePill tone="success" icon={<Check size={13} />} label="Reconnected" />
      </Frame>
      <Frame title="Danger">
        <TugEdgePill
          tone="danger"
          icon={<CircleAlert size={13} />}
          label="The server isn't answering"
          button={{ label: "Try Now", onPress: noop }}
        />
      </Frame>
      <Frame title="Accent, opens and dismisses">
        <TugEdgePill
          tone="accent"
          icon={<ArrowDownToLine size={12} />}
          label="An update is available"
          onPress={noop}
          onDismissPress={noop}
        />
      </Frame>
      <Frame title="fading — out over 400ms (drawn at its end: gone)">
        <TugEdgePill tone="success" icon={<Check size={13} />} label="Reconnected" fading />
      </Frame>
    </div>
  );
}
