/**
 * ArcStopMark — a stopped arc's state, drawn by {@link TugStateMark}.
 *
 * The one place a kind of stop becomes a glyph and a tone. The words are
 * `lib/arc-stop-reading.ts`'s.
 *
 * Laws: [L19] component authoring guide, [L20] composes `TugStateMark` and
 *       sets none of its tokens
 *
 * @module components/arcs/arc-stop-mark
 */

import React from "react";
import { CirclePause, MessageCircleQuestion, TriangleAlert, type LucideIcon } from "lucide-react";

import { TugStateMark, type TugStateMarkTone } from "@/components/tugways/tug-state-mark";
import type { ArcStopKind, ArcStopReading } from "@/lib/arc-stop-reading";

/** One outline per kind of stop. */
export const ARC_STOP_ICONS: Record<ArcStopKind, LucideIcon> = {
  yours: CirclePause,
  failed: TriangleAlert,
  asked: MessageCircleQuestion,
};

const ARC_STOP_TONES: Record<ArcStopKind, TugStateMarkTone> = {
  yours: "default",
  failed: "danger",
  asked: "caution",
};

export interface ArcStopMarkProps {
  stop: ArcStopReading;
  /** Stands in the glyph's place, for a host whose glyph says more. */
  icon?: React.ReactNode;
  /** Stands in the word's place, for a host that marks the word. */
  label?: React.ReactNode;
  /** Stands in the why's place, for the same reason. */
  description?: React.ReactNode;
  /** A band, with what can be done at its trailing edge. */
  band?: { trailing: React.ReactNode };
}

export function ArcStopMark({
  stop,
  icon,
  label,
  description,
  band,
}: ArcStopMarkProps): React.ReactElement {
  const Glyph = ARC_STOP_ICONS[stop.kind];
  return (
    <TugStateMark
      data-stop={stop.kind}
      tone={ARC_STOP_TONES[stop.kind]}
      layout={band !== undefined ? "band" : "line"}
      icon={icon ?? <Glyph />}
      label={label ?? stop.word}
      description={description ?? stop.why}
      trailing={band?.trailing}
    />
  );
}
