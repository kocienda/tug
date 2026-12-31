/**
 * The lane rows a running report panel drew last, kept so the run's settled
 * strip can draw the same rows where they stood.
 *
 * A running panel keeps its in-flight rows with {@link laneSlots}: a row is
 * never emptied while the run goes, and each holds the last unit that ran in
 * it. The running panel and the settled strip are different mounts (the live
 * band unmounts when the call returns), so the rows the panel ended on are
 * remembered here, by the call and the run, for the strip to read. It is a
 * view the page keeps, as the settled run itself is: nothing here is saved,
 * and a strip with nothing remembered falls back to the last units that
 * landed, one per job.
 *
 * The mockup's own, with `mockup-progress-reports-today.tsx`.
 */

import type { ReportPanelModel } from "./mockup-progress-reports-panel";

/** How many runs' rows are kept; the oldest go first. */
const KEPT = 256;

const lanes = new Map<string, readonly string[]>();

/** Remember the rows a running panel drew for `key` (the call and the run). */
export function rememberLanes(key: string, names: readonly string[]): void {
  const held = lanes.get(key);
  if (held !== undefined && held.length === names.length && held.every((n, i) => n === names[i])) return;
  lanes.delete(key);
  lanes.set(key, [...names]);
  while (lanes.size > KEPT) {
    const oldest = lanes.keys().next().value;
    if (oldest === undefined) break;
    lanes.delete(oldest);
  }
}

/**
 * The rows a settled run draws: the ones its running panel ended on, each
 * still a unit of the run, or, when none were remembered, the last units that
 * landed in run order, one per job.
 */
export function settledLanes(m: ReportPanelModel, key: string | undefined): string[] {
  const names = new Set(m.units.map((u) => u.name));
  const held = key !== undefined ? lanes.get(key) : undefined;
  if (held !== undefined) {
    const kept = held.filter((n) => names.has(n));
    if (kept.length > 0) return kept;
  }
  const landed = m.units.filter((u) => u.status !== "pending" && u.status !== "running");
  const jobs = Math.max(1, m.jobs ?? 1);
  return landed.slice(-jobs).map((u) => u.name);
}

/**
 * The in-flight rows as slots: a row whose unit still runs keeps it, a newly
 * started unit takes the first row whose unit has landed, else a new row at
 * the end. A row is never emptied and never removed.
 */
export function laneSlots(prev: readonly string[], running: readonly string[]): string[] {
  const live = new Set(running);
  const slots = [...prev];
  for (const name of running) {
    if (slots.includes(name)) continue;
    const free = slots.findIndex((s) => !live.has(s));
    if (free >= 0) slots[free] = name;
    else slots.push(name);
  }
  return slots;
}

// ---------------------------------------------------------------------------
// Whether a run's finished children are open
// ---------------------------------------------------------------------------

/*
 * The "Finished runs" header is the user's choice for one run of one call,
 * and that run is drawn by three mounts in turn or at once: the running
 * panel, the settled strip and the expanded panel. So the choice is kept
 * here, by the call and the run, and every mount reads it, so a fold made
 * while the call ran is still folded when it returns.
 */
const childrenOpen = new Map<string, boolean>();
const openListeners = new Set<() => void>();

/** The user's choice for `key` (the call and the run), or `undefined` when they made none. */
export function childrenOpenFor(key: string): boolean | undefined {
  return childrenOpen.get(key);
}

/** Record the user's choice for `key`, and tell every mount that reads it. */
export function setChildrenOpen(key: string, open: boolean): void {
  if (childrenOpen.get(key) === open) return;
  childrenOpen.delete(key);
  childrenOpen.set(key, open);
  while (childrenOpen.size > KEPT) {
    const oldest = childrenOpen.keys().next().value;
    if (oldest === undefined) break;
    childrenOpen.delete(oldest);
  }
  for (const fn of openListeners) fn();
}

/** Subscribe to changes in any run's choice, for `useSyncExternalStore`. */
export function subscribeChildrenOpen(fn: () => void): () => void {
  openListeners.add(fn);
  return () => {
    openListeners.delete(fn);
  };
}
