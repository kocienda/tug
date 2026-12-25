/**
 * CompactingMark — a session folding its context down, drawn by
 * {@link TugStateMark}.
 *
 * The glyph is four bars, the outer pair closing on the inner: the one state
 * of its set that is work under way, so the one that moves.
 *
 * Laws: [L06] the motion is CSS, [L13] stilled out of view and under reduced
 *       motion, [L19] component authoring guide, [L20] composes `TugStateMark`
 *
 * @module components/tugways/chrome/compacting-mark
 */

import "./compacting-mark.css";

import React, { useRef } from "react";

import { TugStateMark, type TugStateMarkLayout } from "@/components/tugways/tug-state-mark";
import { COMPACTING_WORDS } from "@/lib/compaction-progress-store";
import { useLiveTick } from "@/lib/live-tick";
import { useOffscreenMotionHold } from "@/lib/motion-guard";
import { formatElapsed } from "@/lib/run-liveness";

function ClosingBars(): React.ReactElement {
  const ref = useRef<SVGSVGElement | null>(null);
  useOffscreenMotionHold(ref);
  return (
    <svg
      ref={ref}
      className="compacting-bars"
      width={16}
      height={16}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path data-end="top" d="M4 4h16" />
      <path d="M4 10h16" />
      <path d="M4 14h16" />
      <path data-end="bottom" d="M4 20h16" />
    </svg>
  );
}

/** The run's age, a leaf so the clock re-renders it and nothing around it. */
function Elapsed({ since }: { since: number }): React.ReactElement {
  useLiveTick();
  // Hidden from a screen reader: a live region would read every second out.
  return <span aria-hidden="true">{`, ${formatElapsed(Date.now() - since)}`}</span>;
}

export interface CompactingMarkProps
  extends Omit<React.ComponentPropsWithoutRef<"span">, "children"> {
  /** When the compaction started, for a host that shows its age. */
  since?: number | null;
  layout?: TugStateMarkLayout;
  trailing?: React.ReactNode;
}

export function CompactingMark({
  since = null,
  layout,
  trailing,
  ...rest
}: CompactingMarkProps): React.ReactElement {
  return (
    <TugStateMark
      {...rest}
      tone="active"
      layout={layout}
      icon={<ClosingBars />}
      label={COMPACTING_WORDS.label}
      description={
        <>
          {COMPACTING_WORDS.description}
          {since === null ? null : <Elapsed since={since} />}
        </>
      }
      trailing={trailing}
    />
  );
}
