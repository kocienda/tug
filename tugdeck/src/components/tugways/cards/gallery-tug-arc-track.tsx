/**
 * gallery-tug-arc-track.tsx — the arc marks family page for the Component
 * Gallery: `TugArcAtom`, `TugArcTrack` and `TugArcSigil`.
 *
 * The atom names an arc in one skin; the sigil is the atom as a session's
 * identity row carries it; the track draws the arc's lifecycle — brief,
 * devise, review, implement with one tick per step, join — at a constant
 * width whatever the plan's length, with the step in hand outranking a step
 * closed out of order.
 *
 * @shows tug-arc-atom
 * @shows tug-arc-track
 * @shows tug-arc-sigil
 * @module components/tugways/cards/gallery-tug-arc-track
 */

import React from "react";

import { TugArcAtom } from "@/components/tugways/tug-arc-atom";
import { TugArcSigil } from "@/components/tugways/tug-arc-sigil";
import { TugArcTrack, arcTrackModel, type ArcTrackModel } from "@/components/tugways/tug-arc-track";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

const ROOT = "/Users/you/src/tug";
const DOCUMENTS = {
  brief: `${ROOT}/.tug/arcs/gallery-conformance/brief.md`,
  plan: `${ROOT}/.tug/arcs/gallery-conformance/plan.md`,
};

type StepStatus = "done" | "in progress" | "pending";

/** A plan of `total` steps with the first `done` closed and the next in hand. */
function planOf(total: number, done: number): ArcTrackModel {
  const statuses: StepStatus[] = Array.from({ length: total }, (_, i) =>
    i < done ? "done" : i === done ? "in progress" : "pending",
  );
  return implementing(statuses);
}

function implementing(statuses: readonly StepStatus[]): ArcTrackModel {
  return arcTrackModel({
    documents: DOCUMENTS,
    arc: { stage: "implement" },
    stage: "implementing",
    steps: statuses.map((status, i) => ({ title: `Step ${i + 1}`, status })),
  });
}

/** Steps 1–3 done, 4 in hand, 5 closed before it. */
const OUT_OF_ORDER = implementing(["done", "done", "done", "in progress", "done", "pending"]);

const ROW: React.CSSProperties = { display: "flex", gap: "12px", alignItems: "center", flexWrap: "wrap" };

export function GalleryTugArcTrack() {
  return (
    <div className="cg-content" data-testid="gallery-tug-arc-track">
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">TugArcAtom</TugLabel>
        <div style={ROW}>
          <TugArcAtom name="gallery-conformance" />
          <TugArcAtom name="rail-none-empty" />
          <TugArcAtom name="a-much-longer-arc-name-that-runs-on" />
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">TugArcSigil — as an identity row carries it</TugLabel>
        <div style={ROW}>
          <TugArcSigil name="gallery-conformance" data-slot="gallery-arc-sigil" aria-label="On arc gallery-conformance" />
          <TugArcSigil name="gallery-conformance" data-slot="gallery-arc-sigil" aria-label="On arc gallery-conformance" atom />
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">TugArcTrack — one width at every plan length</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          {[3, 8, 24].map((n) => (
            <div style={ROW} key={n}>
              <TugArcTrack model={planOf(n, Math.floor(n / 3))} />
              <TugLabel size="2xs" volume="calm">{`${n}-step plan`}</TugLabel>
            </div>
          ))}
          <div style={ROW}>
            <TugArcTrack model={OUT_OF_ORDER} />
            <TugLabel size="2xs" volume="calm">4/6 — the fourth tick is in hand, the fifth closed early</TugLabel>
          </div>
        </div>
      </div>
    </div>
  );
}
