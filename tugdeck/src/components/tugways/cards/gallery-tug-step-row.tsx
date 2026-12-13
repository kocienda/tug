/**
 * gallery-tug-step-row.tsx — `TugStepRow` demo tab for the Component Gallery.
 *
 * Shows every status, both densities, both detail placements and the
 * optional body slot.
 *
 * @shows tug-step-row
 *
 * @module components/tugways/cards/gallery-tug-step-row
 */

import React from "react";

import {
  TugStepRow,
  type TugStepRowDensity,
  type TugStepRowState,
} from "@/components/tugways/tug-step-row";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

const STATES: TugStepRowState[] = ["pending", "active", "busy", "paused", "error", "done"];
const DENSITIES: TugStepRowDensity[] = ["regular", "compact"];

const listStyle: React.CSSProperties = { listStyle: "none", margin: 0, padding: 0 };

export function GalleryTugStepRow() {
  return (
    <div className="cg-content" data-testid="gallery-tug-step-row">
      {DENSITIES.map((density) => (
        <React.Fragment key={density}>
          <div className="cg-section">
            <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">{`States — density="${density}"`}</TugLabel>
            <ul style={listStyle}>
              {STATES.map((state) => (
                <TugStepRow
                  key={state}
                  stepKey={state}
                  state={state}
                  density={density}
                  label={`Step in state "${state}"`}
                  detail={state === "error" ? "the checkpoint failed" : undefined}
                />
              ))}
            </ul>
          </div>
          <TugSeparator />
        </React.Fragment>
      ))}

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Detail placement and body</TugLabel>
        <ul style={listStyle}>
          <TugStepRow state="done" label="Detail below" detail="0c503efdb" detailPlacement="below" />
          <TugStepRow state="done" label="Detail trailing" detail="0c503efdb" detailPlacement="trailing" />
          <TugStepRow
            state="busy"
            label="With a body"
            body={<TugLabel size="2xs" volume="calm">Body content sits under the label.</TugLabel>}
          />
        </ul>
      </div>
    </div>
  );
}
