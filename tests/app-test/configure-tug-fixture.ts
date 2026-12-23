/**
 * configure-tug-fixture.ts — how much room Configure Tug's rows keep.
 *
 * A row is as tall as what it holds plus its padding (`configure-tug.css`), so
 * the thing to measure is not a row's height but the distance from what it
 * holds to its edge. Every test that judges a row's fit reads it from here.
 * The wizard is drawn in the overlay page (`overlay-fixture.ts`).
 */

import { expect } from "bun:test";

import type { BodyApp } from "./_harness";

/** Every row of the wizard. */
export const CONFIGURE_ROWS = '[data-slot="configure-tug"] .configure-tug-step';

/** The least a row keeps between what it holds and its edge, in layout px. */
export const ROW_ROOM_PX = 10;

/** One row, measured in layout px. */
export interface RowRoom {
  key: string;
  height: number;
  /** From the row's edge to the nearest thing it holds; negative when it spills. */
  above: number;
  below: number;
}

/**
 * Every row's room, top to bottom. What a row holds is every element of its
 * content column and its trailing slot; the progress strip is chrome on the
 * plinth's bottom edge and is not counted. Rects are divided by the row's own
 * scale, so a zoomed deck reads the same numbers.
 */
export async function rowRooms(overlay: BodyApp): Promise<RowRoom[]> {
  return overlay.evalJS<RowRoom[]>(`(function () {
    return Array.prototype.map.call(document.querySelectorAll(${JSON.stringify(CONFIGURE_ROWS)}), function (row) {
      var box = row.getBoundingClientRect();
      var scale = box.height / row.offsetHeight;
      var top = Infinity, bottom = -Infinity;
      row.querySelectorAll(".tug-step-row-main, .tug-step-row-main *, .tug-step-row-trailing *").forEach(function (el) {
        var r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return;
        top = Math.min(top, r.top);
        bottom = Math.max(bottom, r.bottom);
      });
      return {
        key: row.getAttribute("data-step-key"),
        height: row.offsetHeight,
        above: Math.round(((top - box.top) / scale) * 10) / 10,
        below: Math.round(((box.bottom - bottom) / scale) * 10) / 10,
      };
    });
  })()`);
}

/** Assert every row keeps its room, naming the row and the state it was in. */
export function expectRoom(rows: readonly RowRoom[], state: string): void {
  expect(rows.length, `${state}: the wizard has rows`).toBeGreaterThan(0);
  for (const row of rows) {
    const why = `${state}: row "${row.key}" (${row.height}px)`;
    // Half a pixel is layout's own rounding.
    expect(row.above, `${why} keeps its room above`).toBeGreaterThan(ROW_ROOM_PX - 0.5);
    expect(row.below, `${why} keeps its room below`).toBeGreaterThan(ROW_ROOM_PX - 0.5);
  }
}
