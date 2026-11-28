/**
 * spike-cycle-progression.tsx — the Cycle Progression spike: one cycle, drawn
 * on both of the surfaces that show one.
 *
 * The spike is `CycleSurfaces` (`spike-cycle-surfaces.tsx`): the Session
 * card's cycle shade and the Cycles & Arcs sidebar card, drawn by one
 * component from one read of the cycle. It is where the design for both is
 * settled before it reaches the shipped components.
 *
 * An earlier section here drew the shade alone on a long run a session had
 * listed. What the one design needed of it was moved into `CycleSurfaces`:
 * each arc's own name ahead of its brief's title, and a map that wraps a long
 * run into rows.
 *
 * @module spikes/spike-cycle-progression
 */

import "./spike.css";

import React from "react";

import { CycleSurfaces } from "./spike-cycle-surfaces";
import type { SpikeDef } from "./spike-registry";

function SpikeCycleProgression(): React.ReactElement {
  return (
    <div className="sp-content">
      <section className="sp-section">
        <h2 className="sp-section-title">One cycle, both surfaces: the shade and the Cycles &amp; Arcs card</h2>
        <CycleSurfaces />
      </section>
    </div>
  );
}

export const spike: SpikeDef = {
  name: "cycle-progression",
  title: "Cycle Progression",
  blurb: "One design for a cycle on the Session card's shade and on the Cycles & Arcs sidebar card.",
  icon: "ListOrdered",
  size: {
    min: { width: 480, height: 420 },
    preferred: { width: 1100, height: 1200 },
  },
  component: () => <SpikeCycleProgression />,
};
