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

export interface CompactingMarkProps
  extends Omit<React.ComponentPropsWithoutRef<"span">, "children"> {
  layout?: TugStateMarkLayout;
}

export function CompactingMark({ layout, ...rest }: CompactingMarkProps): React.ReactElement {
  return (
    <TugStateMark
      {...rest}
      tone="active"
      layout={layout}
      icon={
        <TugProgressIndicator variant="wave" state="running" tone="inherit" size={14} />
      }
      label={COMPACTING_WORDS.label}
      description={COMPACTING_WORDS.description}
    />
  );
}
