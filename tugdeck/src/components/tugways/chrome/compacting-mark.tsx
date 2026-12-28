/**
 * CompactingMark — a session folding its context down, drawn by
 * {@link TugStateMark}.
 *
 * The glyph is the wave a running turn wears: a compaction is work under way,
 * and the same work wears the same motion. The wave takes the mark's tone.
 *
 * Laws: [L06] the motion is CSS, [L13] the indicator stills it out of view,
 *       [L19] component authoring guide, [L20] composes `TugStateMark` and
 *       `TugProgressIndicator`
 *
 * @module components/tugways/chrome/compacting-mark
 */

import React from "react";

import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";
import { TugStateMark, type TugStateMarkLayout } from "@/components/tugways/tug-state-mark";
import { COMPACTING_WORDS } from "@/lib/compaction-progress-store";
import { useLiveTick } from "@/lib/live-tick";
import { formatElapsed } from "@/lib/run-liveness";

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
      icon={
        <TugProgressIndicator variant="wave" state="running" tone="inherit" size={14} />
      }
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
