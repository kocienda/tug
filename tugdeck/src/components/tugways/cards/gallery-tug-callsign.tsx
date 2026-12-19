/**
 * gallery-tug-callsign.tsx — `TugCallsign` demo tab for the Component Gallery.
 *
 * Shows the capsule at both heights for a loose session and across the eight
 * lane hues, a cycle with no emblem yet, and the atom form inside a pill.
 *
 * @shows tug-callsign
 *
 * @module components/tugways/cards/gallery-tug-callsign
 */

import React from "react";

import { TugCallsign } from "@/components/tugways/tug-callsign";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";
import { TugSeparator } from "@/components/tugways/tug-separator";
import type { Callsign } from "@/lib/callsign";
import { laneHue } from "@/lib/arc-lane";
import { emblemById } from "@/lib/emblems";
import { sessionSessionPhaseVisual } from "@/lib/code-session-store/session-phase-visual";

const ROW: React.CSSProperties = { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" };

/** A stand-in for the session atom's pill, which the atom form sits inside. */
const PILL: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  boxSizing: "border-box",
  blockSize: "22px",
  gap: "1px",
  paddingInline: "6px 9px",
  border: "1px solid color-mix(in oklab, currentcolor 30%, transparent)",
  borderRadius: "999px",
  fontSize: "13px",
};

function callsign(emblem: string | null, lane?: number): Callsign {
  return {
    emblem: emblemById(emblem) ?? null,
    lane: lane === undefined ? null : { n: lane, hue: laneHue(lane) },
    cycleId: lane === undefined ? null : "gallery",
  };
}

function Dot({ phase, size }: { phase: string; size: number }): React.ReactElement {
  return (
    <TugProgressIndicator
      variant="pulsing-dot"
      size={size}
      phase={phase}
      phaseVisual={sessionSessionPhaseVisual}
      aria-hidden
    />
  );
}

const LANES = [1, 2, 3, 4, 5, 6, 7, 8, 12];

export function GalleryTugCallsign() {
  return (
    <div className="cg-content" data-testid="gallery-tug-callsign">
      {([22, 26] as const).map((size) => (
        <React.Fragment key={size}>
          <div className="cg-section">
            <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">
              Capsule · {size}px
            </TugLabel>
            <div style={ROW}>
              <TugCallsign size={size} callsign={callsign("wind")} dot={<Dot phase="streaming" size={16} />} />
              <TugCallsign size={size} callsign={callsign("rose")} dot={<Dot phase="idle" size={16} />} />
              {LANES.map((lane) => (
                <TugCallsign
                  key={lane}
                  size={size}
                  callsign={callsign("anchor", lane)}
                  dot={<Dot phase={lane === 1 ? "tool_work" : "idle"} size={16} />}
                />
              ))}
              <TugCallsign size={size} callsign={callsign(null, 3)} dot={<Dot phase="idle" size={16} />} />
            </div>
          </div>
          <TugSeparator />
        </React.Fragment>
      ))}

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">
          Atom
        </TugLabel>
        <div style={ROW}>
          <span style={PILL}>
            <TugCallsign form="atom" callsign={callsign("wind")} dot={<Dot phase="streaming" size={12} />} />
            <span>tug:rapid-moss</span>
          </span>
          <span style={PILL}>
            <TugCallsign form="atom" callsign={callsign("anchor", 2)} dot={<Dot phase="idle" size={12} />} />
            <span>tug:wide-delta</span>
          </span>
          <span style={PILL}>
            <TugCallsign form="atom" callsign={callsign("anchor", 12)} dot={<Dot phase="idle" size={12} />} />
            <span>tug:odd-kiln</span>
          </span>
          <span style={PILL}>
            <TugCallsign form="atom" callsign={callsign(null, 5)} dot={<Dot phase="idle" size={12} />} />
            <span>tug:new-cycle</span>
          </span>
        </div>
      </div>
    </div>
  );
}
