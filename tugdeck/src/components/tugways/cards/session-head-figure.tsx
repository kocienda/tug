/**
 * SessionHeadFigure — the session's turns by how long each worked, at the
 * head of its transcript.
 *
 * It first shows when a second turn settles, which is when a prompt is sent
 * or the session is reopened, and never when a turn ends. From then on its
 * height is fixed, so a turn that ends changes the bars and moves nothing.
 *
 * Laws: [L02] the turns through `useSyncExternalStore`, as one string that a
 * streaming turn does not change; [L06] its height is the stylesheet's; [L23]
 * a reader who put it in its table view keeps it there as turns land; [L43]
 * composed from library parts; [L44] nothing but a press makes it appear.
 *
 * @module components/tugways/cards/session-head-figure
 */

import "./session-head-figure.css";

import React from "react";

import { ChartBlock } from "@/components/tugways/body-kinds/chart-block";
import { recallChartView, rememberChartView } from "@/lib/chart/chart-view-memory";
import type { CodeSessionStore } from "@/lib/code-session-store";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { textHash } from "@/lib/ingest/text-hash";
import { type SessionTranscriptDataSource, turnNumberAt } from "@/lib/session-transcript-data-source";
import { sessionHeadSpec } from "@/lib/transcript-rows/figures";

export interface SessionHeadFigureProps {
  session: CodeSessionStore;
  dataSource: SessionTranscriptDataSource;
}

/** Reads the chart's spec, worked out again only when it could have changed. */
function specReader(session: CodeSessionStore, dataSource: SessionTranscriptDataSource): () => string | null {
  let from: { transcript: unknown; first: number } | null = null;
  let spec: string | null = null;
  return () => {
    const snap = session.getSnapshot();
    const { transcript } = snap;
    const first = turnNumberAt(snap, 0);
    // Before it shows, a prompt alone can settle a turn. After, only a turn that lands changes it.
    if (spec !== null && from !== null && from.transcript === transcript && from.first === first) return spec;
    from = { transcript, first };
    const next = sessionHeadSpec(dataSource.sessionTurns(), first);
    // The view is remembered by the chart's text, which each landing turn changes.
    if (spec !== null && next !== null && next !== spec) {
      rememberChartView(textHash(next), recallChartView(textHash(spec)));
    }
    spec = next;
    return spec;
  };
}

export function SessionHeadFigure({ session, dataSource }: SessionHeadFigureProps): React.ReactElement | null {
  const read = React.useMemo(() => specReader(session, dataSource), [session, dataSource]);
  const source = useSyncExternalStore(session.subscribe, read);
  if (source === null) return null;
  return (
    <div className="session-head-figure" data-slot="session-head-figure">
      <ChartBlock source={source} />
    </div>
  );
}
