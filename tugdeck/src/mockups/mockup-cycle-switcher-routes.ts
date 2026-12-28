/**
 * mockup-cycle-switcher-routes.ts: what the Cycle Switcher mockup's two layouts
 * share: how far a panel stands from its rows, and how a wire is tidied or
 * taken around a panel.
 *
 * @module mockups/mockup-cycle-switcher-routes
 */

import type { CycleMapPoint } from "@/components/tugways/cycle-surface/cycle-map-layout";

/** From one wire to the next where several run side by side. */
export const LANE = 3.5;
/** Between a row's wires and the panel under it, and the panel and the next row. */
export const PANEL_ABOVE = 6;
export const PANEL_BELOW = 10;

/** Repeated points and the middles of straight runs, taken out. */
export function tidy(points: readonly CycleMapPoint[]): CycleMapPoint[] {
  const out: CycleMapPoint[] = [];
  for (const p of points) {
    const a = out[out.length - 1];
    if (a !== undefined && a[0] === p[0] && a[1] === p[1]) continue;
    const b = out[out.length - 2];
    if (a !== undefined && b !== undefined && ((b[0] === a[0] && a[0] === p[0]) || (b[1] === a[1] && a[1] === p[1]))) out.pop();
    out.push(p);
  }
  return out;
}

/** A wire's vertical run through a panel, taken out to the gutter at `x` and back. */
export function roundPanel(
  points: readonly CycleMapPoint[],
  panel: { top: number; foot: number },
  x: number,
  k: number,
): CycleMapPoint[] {
  const over = panel.top - 2 - k * 1.5;
  const under = panel.foot + 3 + k * 1.5;
  const out: CycleMapPoint[] = [];
  points.forEach((p, i) => {
    out.push(p);
    const q = points[i + 1];
    if (q === undefined || p[0] !== q[0]) return;
    const down = q[1] > p[1];
    if (Math.min(p[1], q[1]) >= panel.top || Math.max(p[1], q[1]) <= panel.foot) return;
    const [near, far] = down ? [over, under] : [under, over];
    out.push([p[0], near], [x, near], [x, far], [p[0], far]);
  });
  return tidy(out);
}

