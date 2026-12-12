/**
 * cycle-waits-runs — a run of entry numbers written as ranges.
 *
 * Pure: no React, no DOM.
 *
 * @module components/tugways/cycle-surface/cycle-waits-runs
 */

/** One chip of a run: a single number, or a range of consecutive ones. */
export interface CycleWaitsRun {
  from: number;
  to: number;
  met: boolean;
}

/** The fewest consecutive numbers written as one range. Two stay two chips. */
const RANGE_MIN = 3;

/**
 * The chips a run of numbers draws, in the order given. Three or more
 * numbers that follow one another by one, all met or all not, are one
 * range, so a met range says every number in it is met. Anything shorter
 * stays a chip per number.
 */
export function cycleWaitsRuns(items: readonly { n: number; met?: boolean }[]): CycleWaitsRun[] {
  const groups: CycleWaitsRun[] = [];
  for (const item of items) {
    const met = item.met === true;
    const last = groups[groups.length - 1];
    if (last !== undefined && last.met === met && item.n === last.to + 1) last.to = item.n;
    else groups.push({ from: item.n, to: item.n, met });
  }
  return groups.flatMap((g) =>
    g.to - g.from + 1 >= RANGE_MIN
      ? [g]
      : Array.from({ length: g.to - g.from + 1 }, (_, i) => ({ from: g.from + i, to: g.from + i, met: g.met })),
  );
}

/** What a chip says: its number, or its range with an en dash. */
export const cycleWaitsRunText = (run: CycleWaitsRun): string =>
  run.from === run.to ? String(run.from) : `${run.from}–${run.to}`;
