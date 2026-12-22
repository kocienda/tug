/**
 * use-cycle-entry-steps — an opened entry's steps, for every surface that
 * opens one.
 *
 * A running arc has its steps on the frame, so they move as it does. Any
 * other arc is asked for its record, which for an ended arc is its archive.
 *
 * Laws: [L02] the record enters through `useArcRead`.
 *
 * @module components/tugways/cycle-surface/use-cycle-entry-steps
 */

import type { CycleRead, CycleReadEntry } from "@/components/tugways/cycle-surface/cycle-read";
import { useArcRead, type ArcRecord } from "@/lib/arc-read-store";
import type { ArcStep } from "@/lib/changeset-types";

export interface CycleEntrySteps {
  steps: readonly ArcStep[];
  /** The arc's record: undefined until it answers, and for a running arc, which asks for none. */
  record: ArcRecord | undefined;
  /** The record would be asked for by a name and has not answered. */
  awaiting: boolean;
}

/** The entry's steps, asking for its arc's record only while `wanted`. */
export function useCycleEntrySteps(entry: CycleReadEntry, read: CycleRead, wanted: boolean): CycleEntrySteps {
  const running = entry.state === "running";
  // The name an entry's arc is read by. Promised work with no brief has none.
  const name = entry.state === "unbriefed" ? undefined : (entry.arc ?? entry.name);
  const record = useArcRead(entry.arcProject ?? read.projectDir, name, entry.arcCreated, wanted && !running);
  return {
    steps: running ? entry.steps : (record?.steps ?? []),
    record,
    awaiting: !running && name !== undefined && record === undefined,
  };
}
