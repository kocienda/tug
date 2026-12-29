/**
 * cycle-relations — what an entry of a cycle does to the others, and what they
 * do to it, in two words and no others: one **blocks** another, or it
 * **informs** it.
 *
 * An entry that waits on another is blocked by it until the wait is met, and
 * then no longer is. A question set to inform holds nothing back, so what
 * waits on it is informed by it, answered or not. Which waits are met is the
 * server's to say (`openWaits`).
 *
 * Pure: no React, no DOM, and no store.
 *
 * @module components/tugways/cycle-surface/cycle-relations
 */

import type { CycleRead, CycleReadEntry } from "@/components/tugways/cycle-surface/cycle-read";

export type CycleRelationKind = "blocked-by" | "informed-by" | "was-blocked-by" | "blocking" | "informing" | "was-blocking";

/** Entries that stand one way to the opened one. Never empty. */
export interface CycleRelation {
  kind: CycleRelationKind;
  heading: string;
  entries: readonly CycleReadEntry[];
}

const HEADINGS: Readonly<Record<CycleRelationKind, string>> = {
  "blocked-by": "Blocked by:",
  "informed-by": "Informed by:",
  "was-blocked-by": "No longer blocked by:",
  blocking: "Blocking:",
  informing: "Informing:",
  "was-blocking": "No longer blocking:",
};

const informs = (entry: Pick<CycleReadEntry, "spike">): boolean => entry.spike?.effect === "informs";

function grouped(
  entries: readonly CycleReadEntry[],
  kindOf: (entry: CycleReadEntry) => CycleRelationKind,
  order: readonly CycleRelationKind[],
): CycleRelation[] {
  return order.flatMap((kind) => {
    const held = entries.filter((entry) => kindOf(entry) === kind);
    return held.length > 0 ? [{ kind, heading: HEADINGS[kind], entries: held }] : [];
  });
}

/** What holds `entry` back, or did. A wait on a number the cycle does not hold is nothing to wait for. */
export function cycleRelationsBefore(read: Pick<CycleRead, "entries">, entry: CycleReadEntry): CycleRelation[] {
  return grouped(
    read.entries.filter((other) => entry.waits.includes(other.n)),
    (other) => (informs(other) ? "informed-by" : entry.openWaits.includes(other.n) ? "blocked-by" : "was-blocked-by"),
    ["blocked-by", "informed-by", "was-blocked-by"],
  );
}

/** What `entry` holds back, or did. A dropped entry is waiting for nothing. */
export function cycleRelationsAfter(read: Pick<CycleRead, "entries">, entry: CycleReadEntry): CycleRelation[] {
  return grouped(
    read.entries.filter((other) => other.waits.includes(entry.n) && other.state !== "dropped"),
    (other) => (informs(entry) ? "informing" : other.openWaits.includes(entry.n) ? "blocking" : "was-blocking"),
    ["blocking", "informing", "was-blocking"],
  );
}

/** "Blocks 2", "Informs 1": how much waits on a question. Undefined when nothing does. */
export function cycleHoldsWords(read: Pick<CycleRead, "entries">, entry: CycleReadEntry): string | undefined {
  const [first] = cycleRelationsAfter(read, entry);
  if (first === undefined || first.kind === "was-blocking") return undefined;
  return `${first.kind === "informing" ? "Informs" : "Blocks"} ${first.entries.length}`;
}
