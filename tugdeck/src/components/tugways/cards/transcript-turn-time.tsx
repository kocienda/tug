/**
 * TranscriptTurnTime — where a finished turn's time went, at the turn's foot.
 *
 * It arrives when the turn ends and stands below the answer, so it moves
 * nothing the reader has reached. It is no part of the turn's work, so a
 * folded turn keeps it. Find leaves it out, as it does a header's counts.
 *
 * Laws: [L02] the checks through `useSyncExternalStore`; [L43] composed from
 * library parts; [L44] once drawn it stays, and a check that ends late only
 * recolours it.
 *
 * @module components/tugways/cards/transcript-turn-time
 */

import React from "react";

import { ChartBlock } from "@/components/tugways/body-kinds/chart-block";
import type { CodeSessionStore, TurnEntry } from "@/lib/code-session-store";
import type { PropertyStore } from "@/lib/property-store";
import { turnTimeSpec } from "@/lib/transcript-rows/figures";

import { type CheckRecords, checkOutcomes, useCheckReading } from "./reds-made-good";
import { finishedRows } from "./transcript-turn-rows";

export interface TranscriptTurnTimeProps {
  turn: TurnEntry;
  streamingStore: PropertyStore;
  session: CodeSessionStore;
}

export function TranscriptTurnTime({
  turn,
  streamingStore,
  session,
}: TranscriptTurnTimeProps): React.ReactElement | null {
  const read = React.useMemo(() => {
    const rows = finishedRows(turn.messages, turn.turnKey, streamingStore);
    return (records: CheckRecords): string =>
      turnTimeSpec(turn, rows, checkOutcomes(turn.messages, records, turn.turnEndReason !== "complete")) ?? "";
  }, [turn, streamingStore]);
  const source = useCheckReading(session, read);
  if (source === null || source === "") return null;
  return (
    <div data-slot="transcript-turn-time">
      <ChartBlock source={source} />
    </div>
  );
}
