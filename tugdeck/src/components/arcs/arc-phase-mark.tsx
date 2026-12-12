/**
 * ArcPhaseMark — where an arc is, as one glyph.
 *
 * One glyph per phase the track draws — brief · devise · review · implement ·
 * audit · join — and one more for a stop, which outranks all of them.
 *
 * It is keyed on the **lifecycle phase**, not on the git stage. An earlier
 * mark of this kind read `stage`, and an arc has no stage until `arc create`
 * cuts a branch — so the glyph was blank for exactly the half of an arc's life
 * that happens in documents, which is the half a reader most needs a word for.
 * The phase comes off {@link ArcTrackModel}, which is derived from what the
 * feed already carries, so the mark and the track beside it cannot disagree.
 *
 * **No tooltip.** The word is beside the glyph on every surface that draws
 * one, and a bubble repeating it is the second copy the line's own doc
 * forbids ([B10]). The word is not lost: it rides the `aria-label`, and the
 * compact mark keeps its one tooltip over all three of its marks.
 *
 * Laws: [L06] phase and stop are `data-*` the CSS paints; [L19] `.tsx`/`.css`
 * pair, `data-slot`.
 *
 * @module components/arcs/arc-phase-mark
 */

import "./arc-phase-mark.css";

import React from "react";
import {
  Compass,
  FileText,
  FlaskConical,
  GitMerge,
  Hammer,
  MessageCircleQuestion,
  OctagonX,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";

import {
  ARC_ASKED_WORD,
  arcAsked,
  arcReading,
  type ArcPhase,
  type ArcTrackModel,
} from "../tugways/tug-arc-track";

/** One glyph per phase, in lifecycle order. */
export const ARC_PHASE_ICONS: Record<ArcPhase, LucideIcon> = {
  brief: FileText,
  devise: Compass,
  review: ShieldCheck,
  implement: Hammer,
  audit: FlaskConical,
  join: GitMerge,
};

/**
 * The sentence the mark carries — what the arc is doing, or why it stopped.
 *
 * The line's own word, from {@link arcReading}, so the compact register and
 * the full one cannot say two different things about one arc. A stop names
 * its phase, which the line never has to: the line's track lights the cell it
 * stopped in, and here the glyph has become the stop's own octagon, so the
 * phase would otherwise be lost. An ask names its phase the same way, in
 * its own word: it is a question waiting, not a fault.
 */
export function arcPhaseWord(model: ArcTrackModel): string {
  if (arcAsked(model)) return `${ARC_ASKED_WORD} in ${model.phase}`;
  if (model.stopped !== null) {
    return `Stopped in ${model.phase} · ${model.stopped}`;
  }
  return arcReading(model).word;
}

export interface ArcPhaseMarkProps {
  model: ArcTrackModel;
  /** The glyph's box, in px. */
  size?: number;
}

export function ArcPhaseMark({
  model,
  size = 12,
}: ArcPhaseMarkProps): React.ReactElement {
  const stopped = model.stopped !== null;
  const asked = arcAsked(model);
  const Glyph: LucideIcon = asked
    ? MessageCircleQuestion
    : stopped
      ? OctagonX
      : ARC_PHASE_ICONS[model.phase];
  const word = arcPhaseWord(model);
  return (
    <span
      className="tug-arc-phase-mark"
      data-slot="tug-arc-phase-mark"
      data-phase={model.phase}
      data-stopped={stopped ? "true" : undefined}
      data-asked={asked ? "true" : undefined}
      aria-label={word}
    >
      <Glyph size={size} />
    </span>
  );
}
