/**
 * gallery-tug-session-row.tsx — the session row family page for the Component
 * Gallery: `TugSessionRow` and the `TugSessionPhaseDot` it carries as its
 * indicator.
 *
 * The row the Cards card, the masthead and the new-session picker wear: a
 * phase dot, a name line, a description, and the selected and disabled
 * states, and the row seated in a pane's title bar (`presentation="masthead"`)
 * on the bar's own ground. The dots here are keyed to sessions no card holds, so each reads
 * the quiet `idle` a closed session reads, which is the dot's answer for a
 * session whose live state cannot be reached.
 *
 * @shows tug-session-row
 * @shows tug-session-phase-dot
 * @module components/tugways/cards/gallery-tug-session-row
 */

import "./gallery-tug-session-row.css";

import React from "react";

import {
  TugSessionRow,
  TUG_SESSION_ROW_INDICATOR_SIZE,
  TUG_SESSION_ROW_STACK_DOT_SIZE,
} from "@/components/tugways/tug-session-row";
import { TugSessionPhaseDot } from "@/components/tugways/tug-session-phase-dot";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

const SESSIONS = [
  { id: "5d2e9b10-0000-4000-8000-00000000d45c", name: "tug/mighty-cabin", description: "Rebuild the Component Gallery as the library's conformance surface" },
  { id: "5d2e9b10-0000-4000-8000-00000000b0ce", name: "tug/odd-kiln", description: "Split the sheet into modules" },
];

function Dot({ sessionId, size }: { sessionId: string; size: number }) {
  return <TugSessionPhaseDot sessionId={sessionId} size={size} />;
}

export function GalleryTugSessionRow() {
  return (
    <div className="cg-content" data-testid="gallery-tug-session-row">
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Rows</TugLabel>
        <div style={{ maxWidth: "420px" }}>
          {SESSIONS.map((s) => (
            <TugSessionRow
              key={s.id}
              indicator={<Dot sessionId={s.id} size={TUG_SESSION_ROW_INDICATOR_SIZE} />}
              name={s.name}
              description={s.description}
            />
          ))}
          <TugSessionRow
            indicator={<Dot sessionId={SESSIONS[0]!.id} size={TUG_SESSION_ROW_INDICATOR_SIZE} />}
            name={SESSIONS[0]!.name}
            description={SESSIONS[0]!.description}
            selected
          />
          <TugSessionRow
            indicator={<Dot sessionId={SESSIONS[1]!.id} size={TUG_SESSION_ROW_INDICATOR_SIZE} />}
            name={SESSIONS[1]!.name}
            description="Disabled"
            disabled
          />
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">In a title bar — presentation="masthead"</TugLabel>
        <div className="gsr-masthead-ground" style={{ maxWidth: "420px" }}>
          <TugSessionRow
            presentation="masthead"
            indicator={<Dot sessionId={SESSIONS[0]!.id} size={TUG_SESSION_ROW_STACK_DOT_SIZE} />}
            indicatorSize={TUG_SESSION_ROW_STACK_DOT_SIZE}
            name={SESSIONS[0]!.name}
            description={SESSIONS[0]!.description}
            activity="Reading tug-session-row.css"
          />
          <TugSessionRow
            presentation="masthead"
            indicator={<Dot sessionId={SESSIONS[1]!.id} size={TUG_SESSION_ROW_STACK_DOT_SIZE} />}
            indicatorSize={TUG_SESSION_ROW_STACK_DOT_SIZE}
            name={SESSIONS[1]!.name}
            description="Created Dec 13, 10:42"
            descriptionStandIn
          />
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">TugSessionPhaseDot — sizes</TugLabel>
        <div style={{ display: "flex", gap: "12px", alignItems: "center" }}>
          {[8, 12, 16, TUG_SESSION_ROW_INDICATOR_SIZE].map((size) => (
            <Dot key={size} sessionId={SESSIONS[0]!.id} size={size} />
          ))}
        </div>
      </div>
    </div>
  );
}
