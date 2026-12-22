/**
 * at1003-transcript-thumb-drag-zoom.test.ts — dragging the session
 * transcript's scrollbar thumb keeps it under the pointer, at 100 % and
 * under View › Zoom.
 *
 * WebKit's native thumb drag ignores the deck root's zoom transform: at 80 %
 * a drag scrolled 0.79× the distance the pointer asked for, so on a long
 * transcript the thumb slid away from the hand. The transcript's list now
 * draws its own bar (`scrollbar="drawn"`) and maps the pointer through the
 * zoom itself.
 *
 * | Test                 | What would break without it                          |
 * |----------------------|------------------------------------------------------|
 * | thumb under pointer  | the drag mapped without the zoom: the thumb ends     |
 * |                      | `(1 - f)` × the drag away from the pointer           |
 *
 * @covers tugdeck/src/components/tugways/tug-list-view/use-scroll-thumb.ts
 * @covers tugdeck/src/components/tugways/tug-list-view/list-view-scroll-thumb.ts
 * @covers tugdeck/src/lib/page-zoom-store.ts
 */

import { describe, expect, test } from "bun:test";

import { note } from "./_harness";
import {
  SCROLLER,
  SHOULD_RUN,
  TEST_TIMEOUT_MS,
  TURNS,
  scrollTo,
  seedTurns,
  standUp,
  transcriptPage,
} from "./eviction-fixture";

/** Enough turns that the thumb is at its minimum length, as on a whale transcript. */
const EXTRA_TURNS = 140;

interface Reading {
  thumbTop: number;
  thumbBottom: number;
  thumbX: number;
  railTop: number;
  railBottom: number;
  scrollTop: number;
  maxScroll: number;
  lane: number;
  dragging: boolean;
}

describe.skipIf(!SHOULD_RUN)("AT1003: transcript thumb drag under zoom", () => {
  test(
    "the drawn thumb stays under the pointer at 100 % and at 80 %",
    async () => {
      const app = await standUp("at1003-thumb");
      try {
        await seedTurns(app, EXTRA_TURNS, TURNS);
        const page = await transcriptPage(app);
        const read = (): Promise<Reading> =>
          page.evalJS(`(function () {
  var el = document.querySelector('${SCROLLER}');
  var rail = el.querySelector('.tug-list-view-scroll-rail');
  var t = rail.querySelector('.tug-list-view-scroll-thumb').getBoundingClientRect();
  var r = rail.getBoundingClientRect();
  return { thumbTop: t.top, thumbBottom: t.bottom, thumbX: t.left + t.width / 2,
    railTop: r.top, railBottom: r.bottom, scrollTop: el.scrollTop,
    maxScroll: el.scrollHeight - el.clientHeight,
    lane: el.offsetWidth - el.clientWidth, dragging: rail.hasAttribute('data-dragging') };
})()`);

        const drag = async (label: string): Promise<void> => {
          // A zoom step holds the reader's line until its tail runs out, so
          // the scroll to the top is asked again until it stays.
          let before = await read();
          for (let i = 0; i < 8 && (i === 0 || before.scrollTop !== 0); i += 1) {
            await scrollTo(app, 0);
            before = await read();
          }
          // WebKit's bar is gone: its lane is the list's padding now.
          expect(before.lane, `${label}: no native bar`).toBe(0);
          expect(before.scrollTop).toBe(0);
          const x = before.thumbX;
          const y0 = (before.thumbTop + before.thumbBottom) / 2;
          const y1 = y0 + (before.railBottom - before.railTop) * 0.6;
          await page.nativeDrag({ x, y: y0 }, { x, y: y1 }, {
            interpolationSteps: 30,
            interpolationDelayMs: 25,
            mouseUpDelayMs: 150,
          });
          await Bun.sleep(200);
          const after = await read();
          const centre = (after.thumbTop + after.thumbBottom) / 2;
          note(
            `${label}: pointer ${y0.toFixed(1)} → ${y1.toFixed(1)}, thumb centre ${centre.toFixed(1)}, ` +
              `scrollTop ${after.scrollTop} of ${after.maxScroll}`,
          );
          expect(after.dragging, `${label}: the drag ended`).toBe(false);
          expect(after.scrollTop, `${label}: the drag scrolled`).toBeGreaterThan(after.maxScroll * 0.3);
          expect(Math.abs(centre - y1), `${label}: thumb under the pointer`).toBeLessThan(2);
        };

        await drag("zoom 1.0");
        expect(await app.setPageZoom(0.8)).toBeCloseTo(0.8, 5);
        await Bun.sleep(1200);
        await drag("zoom 0.8");
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
