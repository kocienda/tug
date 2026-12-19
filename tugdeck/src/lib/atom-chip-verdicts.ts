/**
 * The verdict an atom chip bakes — whether the session, arc, sketch or cycle
 * it names is still findable — answered from the four citation stores.
 *
 * The editor kit's atom widget bakes a chip's face from whatever verdicts its
 * host hands it, and binds no store itself. The editor that hosts atoms hands
 * it this object, which is where the four stores are bound. Each ask is
 * idempotent and batched, so mounting a composer full of chips costs one
 * request per store; an answer arriving from any of the four is a reason for
 * every chip to rebake, because a baked bitmap can neither subscribe nor
 * cascade. So is a change to the look a session chip bakes in: a line's own
 * emblem or tint, or a cycle's.
 *
 * Laws:
 *  - [L02] the stores are external state; nothing here renders.
 *  - [L19] file structure / docstring discipline.
 *
 * @module lib/atom-chip-verdicts
 */

import { arcCitationStore } from "./arc-citation-store";
import { arcChipVerdict, requestArcChipVerdict } from "./arc-atom";
import { cycleCitationStore } from "./cycle-citation-store";
import { subscribeCycleLooks } from "./cycle-store";
import { sessionEmblemStore } from "./session-emblem-store";
import { cycleChipVerdict, requestCycleChipVerdict } from "./cycle-atom";
import { isArcAtomType, isCycleAtomType, isSketchAtomType } from "./record-atom-shape";
import { isSessionAtomType, sessionVerdictAskKey } from "./session-atom-shape";
import { sessionChipVerdict } from "./session-chip-verdict";
import { sessionCitationStore } from "./session-citation-store";
import { sketchCitationStore } from "./sketch-citation-store";
import { requestSketchChipVerdict, sketchChipVerdict } from "./sketch-atom";
import type { AtomSegment } from "./tug-atom-img";

/** The chip verdicts the editor kit's atom widget reads. */
export const atomChipVerdicts = {
  /**
   * Ask after an atom's verdict, under the one key every reader of that
   * answer uses. An atom that names no reference asks nothing.
   */
  request(atom: AtomSegment): void {
    if (isSessionAtomType(atom.type)) sessionCitationStore.request(sessionVerdictAskKey(atom));
    requestArcChipVerdict(atom);
    requestSketchChipVerdict(atom);
    requestCycleChipVerdict(atom);
  },

  /** The face to bake now: `missing` once the reference is known gone. */
  verdict(atom: AtomSegment): "default" | "missing" {
    if (isArcAtomType(atom.type)) return arcChipVerdict(atom);
    if (isSketchAtomType(atom.type)) return sketchChipVerdict(atom);
    if (isCycleAtomType(atom.type)) return cycleChipVerdict(atom);
    return sessionChipVerdict(atom);
  },

  /**
   * Called whenever any of the four stores answers, or a look a chip bakes
   * in changes; returns the unsubscribe.
   */
  subscribe(listener: () => void): () => void {
    const offs = [
      sessionCitationStore.subscribe(listener),
      arcCitationStore.subscribe(listener),
      sketchCitationStore.subscribe(listener),
      cycleCitationStore.subscribe(listener),
      sessionEmblemStore.subscribe(listener),
      subscribeCycleLooks(listener),
    ];
    return () => {
      for (const off of offs) off();
    };
  },
};
