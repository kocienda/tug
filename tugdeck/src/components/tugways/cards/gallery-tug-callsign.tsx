/**
 * gallery-tug-callsign.tsx — `TugCallsign` demo tab for the Component Gallery.
 *
 * Shows the capsule at both heights for a loose session and across the eight
 * lane hues, a cycle with no emblem yet, the atom form inside a pill, the
 * compact form at both heights with its badges, standings, selection and
 * label, and the emblem's eight tints in every form; then the emblem picker
 * beside a callsign that wears what it picks.
 *
 * @shows tug-callsign
 * @shows tug-emblem-picker
 *
 * @module components/tugways/cards/gallery-tug-callsign
 */

import React from "react";

import { Check, Play } from "lucide-react";

import { TugCallsign } from "@/components/tugways/tug-callsign";
import { TugEmblemPicker } from "@/components/tugways/tug-emblem-picker";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";
import { TugSeparator } from "@/components/tugways/tug-separator";
import type { Callsign } from "@/lib/callsign";
import { laneHue } from "@/lib/arc-lane";
import { atomPillMarkVars } from "@/lib/atom-register";
import { emblemById } from "@/lib/emblems";
import { sessionSessionPhaseVisual } from "@/lib/code-session-store/session-phase-visual";

const ROW: React.CSSProperties = { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" };

/** A stand-in for the session atom's pill, which the atom form sits inside.
 *  Like the real pill it caps the dot's pulse, so the ring stays inside it. */
const PILL: React.CSSProperties = {
  ...atomPillMarkVars(),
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

/** A laned atom holds its dot in its stadium, so the host pulls it back over
 *  its 6px padding and 1px edge to its own left end, and sets the name 4px
 *  after it, as the session atom does. */
const LANED_ATOM: React.CSSProperties = {
  marginInlineStart: "-7px",
  marginInlineEnd: "3px",
};

function callsign(emblem: string | null, lane?: number | null): Callsign {
  return {
    emblem: emblemById(emblem) ?? null,
    tint: null,
    lane: lane == null ? null : { n: lane, hue: laneHue(lane) },
    cycleId: lane == null ? null : "gallery",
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

const TINTS = [1, 2, 3, 4, 5, 6, 7, 8];

/** The compact form's badges: a running arc's dot, a joined arc's ✓, a ready arc's ▷. */
function badges(size: 20 | 26): { running: React.ReactNode; joined: React.ReactNode; ready: React.ReactNode } {
  const mark = size === 26 ? 12 : 10;
  return {
    running: <Dot phase="tool_work" size={mark} />,
    joined: <Check size={mark} strokeWidth={2.5} aria-hidden="true" />,
    ready: <Play size={mark} strokeWidth={2.5} aria-hidden="true" />,
  };
}

/**
 * The emblem picker beside the compact callsign it changes: a pick or a tint
 * applies to the callsign at once. Anchor is marked used this round, and Boat as worn
 * by another owner, so both marks are on the page.
 */
function GalleryEmblemPicker(): React.ReactElement {
  const [look, setLook] = React.useState<{ emblem: string; tint: number | null }>({ emblem: "crane", tint: null });
  return (
    <div className="cg-section" data-testid="gallery-tug-callsign-picker">
      <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">
        Emblem picker
      </TugLabel>
      <div style={ROW}>
        <TugCallsign
          data-testid="gallery-tug-callsign-picked"
          form="compact"
          tint={look.tint}
          callsign={callsign(look.emblem, 1)}
        />
      </div>
      <TugEmblemPicker
        title="Pine’s emblem"
        emblem={look.emblem}
        tint={look.tint}
        used={new Set(["anchor"])}
        worn={new Map([["boat", "Sheet split"]])}
        onPick={(emblem, tint) => setLook({ emblem, tint })}
      />
    </div>
  );
}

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
            <TugCallsign form="atom" style={LANED_ATOM} callsign={callsign("anchor", 2)} dot={<Dot phase="idle" size={12} />} />
            <span>tug:wide-delta</span>
          </span>
          <span style={PILL}>
            <TugCallsign form="atom" style={LANED_ATOM} callsign={callsign("anchor", 12)} dot={<Dot phase="idle" size={12} />} />
            <span>tug:odd-kiln</span>
          </span>
          <span style={PILL}>
            <TugCallsign form="atom" style={LANED_ATOM} callsign={callsign(null, 5)} dot={<Dot phase="idle" size={12} />} />
            <span>tug:new-cycle</span>
          </span>
        </div>
      </div>
      <TugSeparator />

      {([20, 26] as const).map((size) => {
        const badge = badges(size);
        return (
          <React.Fragment key={`compact-${size}`}>
            <div className="cg-section">
              <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">
                Compact · {size}px
              </TugLabel>
              <div style={{ ...ROW, gap: "14px", paddingBlockStart: "8px" }}>
                <TugCallsign form="compact" size={size} callsign={callsign("anchor", 1)} badge={badge.running} />
                <TugCallsign form="compact" size={size} callsign={callsign("anchor", 2)} badge={badge.joined} />
                <TugCallsign form="compact" size={size} callsign={callsign("anchor", 3)} badge={badge.ready} />
                <TugCallsign form="compact" size={size} callsign={callsign("anchor", 4)} standing="waiting" />
                <TugCallsign form="compact" size={size} callsign={callsign("anchor", 5)} standing="dropped" />
                <TugCallsign form="compact" size={size} callsign={callsign("anchor", null)} standing="unbriefed" />
                <TugCallsign form="compact" size={size} callsign={callsign("anchor", 6)} selected />
                <TugCallsign form="compact" size={size} callsign={callsign("anchor", 12)} badge={badge.joined} />
                <TugCallsign form="compact" size={size} callsign={callsign(null, 7)} />
                <TugCallsign
                  form="compact"
                  size={size}
                  callsign={callsign("anchor", 1)}
                  badge={badge.running}
                  label={<span>tug:rapid-moss^sheet-split</span>}
                />
              </div>
            </div>
            <TugSeparator />
          </React.Fragment>
        );
      })}

      <div className="cg-section" data-testid="gallery-tug-callsign-tints">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">
          Tints
        </TugLabel>
        <div style={ROW}>
          {TINTS.map((tint) => (
            <TugCallsign
              key={tint}
              tint={tint}
              callsign={callsign("wind")}
              dot={<Dot phase="idle" size={16} />}
            />
          ))}
        </div>
        <div style={ROW}>
          {TINTS.map((tint) => (
            <TugCallsign
              key={tint}
              tint={tint}
              callsign={callsign("anchor", 2)}
              dot={<Dot phase="idle" size={16} />}
            />
          ))}
        </div>
        <div style={ROW}>
          {TINTS.map((tint) => (
            <span key={tint} style={PILL}>
              <TugCallsign form="atom" tint={tint} callsign={callsign("rose")} dot={<Dot phase="idle" size={12} />} />
              <span>tug:wide-delta</span>
            </span>
          ))}
        </div>
        <div style={ROW}>
          {TINTS.map((tint) => (
            <TugCallsign key={tint} form="compact" tint={tint} callsign={callsign("anchor", 3)} />
          ))}
        </div>
      </div>

      <TugSeparator />
      <GalleryEmblemPicker />
    </div>
  );
}
