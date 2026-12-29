/**
 * devtools-card-folded.ts — what the folded DevTools card says: the last few
 * lines of the log, or one line on the card its telemetry follows.
 *
 * @module components/devtools/devtools-card-folded
 */

import { sessionSessionPhaseKey, SESSION_PHASE_LABELS } from "@/lib/code-session-store/session-phase-visual";
import { deriveSessionTotals } from "@/lib/code-session-store/telemetry";
import type { TelemetryInspection } from "@/lib/telemetry-inspection-store";
import type { TugDevLogEntry } from "@/lib/tug-dev-log-store/types";

import { costText } from "./telemetry-projection";

/** How many log lines the band holds. */
export const FOLDED_LOG_LINES = 4;

/** The newest of `visible` (oldest first), in the order the open card lists them. */
export function foldedLogLines(visible: readonly TugDevLogEntry[], newestFirst: boolean): readonly TugDevLogEntry[] {
  const last = visible.slice(-FOLDED_LOG_LINES);
  return newestFirst ? last.reverse() : last;
}

/** The followed card's name, and its state, its turns and their cost. `null` when none is followed. */
export function foldedTelemetry(inspection: TelemetryInspection | null): { title: string; detail: string } | null {
  if (inspection === null) return null;
  const { fields, state } = inspection;
  const phase = SESSION_PHASE_LABELS[
    sessionSessionPhaseKey({
      phase: fields.phase,
      transportState: fields.transportState,
      interruptInFlight: state.interruptInFlight,
    })
  ];
  const totals = deriveSessionTotals(fields.transcript);
  const turns = totals.turnCount;
  return {
    title: inspection.name,
    detail: [
      phase,
      turns === 0 ? "no turns yet" : `${turns} ${turns === 1 ? "turn" : "turns"}`,
      ...(turns === 0 ? [] : [`cost ${costText(totals.totalCostUsd, totals.totalInputTokens + totals.totalOutputTokens)}`]),
    ].join(" · "),
  };
}
