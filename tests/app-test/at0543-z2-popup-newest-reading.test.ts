/**
 * at0543-z2-popup-newest-reading.test.ts — a Z2 popup opens on the
 * newest thing it displays, never on the top of a stale list.
 *
 * ## Why this exists
 *
 * A Z2 cell is a live number, so the popup behind it is opened to see what
 * that number is saying *now*. A scroller left at its top is the one place a
 * long list does not say it: on a twenty-turn session the TIME log's visible
 * rows are all turns the session has long since finished, and the one whose
 * duration the cell is showing is below the fold.
 *
 * The two chronological logs (STATE, TIME) take `TugPopupListScroller`'s
 * `stickToBottom`, whose newest row is always its last. This pins TIME, the
 * one that runs through the shared `TugPopupListGrid` — the grid owns the
 * scroller its rows live in, so until it could forward `stickToBottom` there
 * was no way for a grid-shaped log to open anywhere but the top.
 *
 * The item lists (JOBS, ARC) take `useRevealRow` instead, which centres
 * the row under way and falls back to the last row; `at0473-arc-cockpit` pins
 * that mechanism over the ARC shade's sixteen-step ledger.
 *
 * The TIME log opens on its five newest turns, with the earlier ones folded
 * above them, so the log that overflows is the one paged back to every turn:
 * the newest row stays in view as the earlier rows arrive above it.
 *
 * The vehicle is `driveSession`, which commits deterministic turns straight
 * into the store — no live claude, and no committed fixture is long enough to
 * overflow a ten-row cap. Twenty turns is comfortably over it.
 *
 * @covers tugdeck/src/components/tugways/tug-popup-list.tsx
 * @covers tugdeck/src/components/tugways/cards/session-card-telemetry-popovers.tsx
 * @covers tugdeck/src/components/tugways/cards/session-reading-shade.tsx
 */

import { describe, expect, test } from "bun:test";
import { launchTugApp, note, type App } from "./_harness";
import { sessionCardShape, SESSION_CARD_SIZE_COMPACT } from "./_harness/shapes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "at0543-session";
const FEED_CODE_OUTPUT = 0x40;

/** Turns to commit — over the log's `--tugx-popup-list-visible-rows: 10`. */
const TURNS = 20;

const CARD = '[data-card-id="A"]';
const USER_ROWS = `${CARD} [data-testid="session-card-transcript-user-body"]`;
const Z2_TIME = `${CARD} [data-priority="time"]`;
const SHADE = `${CARD} [data-slot="session-reading-shade"][data-kind="time"]`;
const LOG_SCROLLER = `${SHADE} .tug-popup-list-grid-scroller`;
const LOG_ROW = '[data-slot="tug-popup-list-row"]';
const FOLD_MORE = `${SHADE} [data-slot="session-time-fold"] button`;
/** The turns the TIME log opens on, under one fold row for the rest. */
const OPEN_TURNS = 5;

// The same 8 as `SCROLL_TOL_PX` in `_harness/tolerances.ts`, but not that
// tolerance: it mirrors the scroller's own stick threshold, so it follows the product.
/** Distance from the bottom the scroller's own stick threshold allows. */
const STICK_TOLERANCE_PX = 8;

/** Commit one turn: a sent prompt, a text reply, and its `turn_complete`. */
async function buildTurn(app: App, i: number): Promise<void> {
  const msgId = `m-${i}`;
  const frame = (decoded: Record<string, unknown>): Promise<unknown> =>
    app.driveSession("A", {
      op: "ingestFrame",
      feedId: FEED_CODE_OUTPUT,
      decoded: { tug_session_id: SID, ...decoded },
    });
  await app.driveSession("A", { op: "send", text: `prompt ${i}` });
  await frame({
    type: "content_block_start",
    msg_id: msgId,
    block_index: 0,
    kind: "text",
  });
  await frame({
    type: "assistant_text",
    seq: 0,
    rev: 0,
    status: "complete",
    msg_id: msgId,
    block_index: 0,
    text: `reply ${i}`,
    is_partial: false,
  });
  await frame({ type: "turn_complete", seq: 0, msg_id: msgId, result: "success" });
}

describe.skipIf(!SHOULD_RUN)(
  "at0543: a Z2 popup opens on its newest row",
  () => {
    test(
      "the TIME log opens at the latest turn, not the first",
      async () => {
        const app = await launchTugApp({ testName: "at0543-z2-popup-newest" });
        try {
          // `isEngineReady` reads the deck trace, so the trace has to be on
          // before the card mounts its engine.
          await app.enableDeckTrace(true);
          await app.seedDeckState({ state: sessionCardShape(SESSION_CARD_SIZE_COMPACT), focusCardId: "A" });
          await app.waitForCondition<boolean>(
            `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          );
          await app.bindSession("A", { tugSessionId: SID });
          await app.awaitEngineReady("A");

          for (let i = 1; i <= TURNS; i += 1) await buildTurn(app, i);
          // The transcript is windowed, so its DOM row count is not the turn
          // count; the wait that matters is the popup's own, below. This one
          // only says the drive is landing turns at all.
          await app.body("A").waitForCondition<boolean>(
            `document.querySelectorAll(${JSON.stringify(USER_ROWS)}).length > 0`,
            { timeoutMs: 15000 },
          );

          // Raise the TIME cell's shade by clicking the cell itself — the
          // same gesture the reader makes, and the one that mounts the
          // reading fresh (the shade holds a body only while it is raised).
          expect(
            await app.body("A").evalJS<boolean>(
              `(function(){
                var el = document.querySelector(${JSON.stringify(Z2_TIME)});
                if (el === null) return false;
                el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
                return true;
              })()`,
            ),
          ).toBe(true);
          // The shade stands in the card's own page, over the transcript, so
          // the log read is the body's.
          const ui = app.body("A");
          await ui.waitForCondition<boolean>(
            `(function(){
              var el = document.querySelector(${JSON.stringify(LOG_SCROLLER)});
              return el !== null &&
                el.querySelectorAll(${JSON.stringify(LOG_ROW)}).length === ${OPEN_TURNS + 1};
            })()`,
            { timeoutMs: 8000 },
          );
          // It opens on the newest turn.
          const newest = await ui.evalJS<string>(
            `(function(){
              var rows = document.querySelectorAll(${JSON.stringify(`${LOG_SCROLLER} > ${LOG_ROW}`)});
              return (rows[rows.length - 1].textContent || "").trim();
            })()`,
          );
          expect(newest, "the log opens on the latest turn").toContain(`prompt ${TURNS}`);

          // Page back to every turn: the log now overflows, and the newest
          // row is still the one in view.
          for (let shown = OPEN_TURNS; shown < TURNS; ) {
            await ui.evalJS<null>(`document.querySelector(${JSON.stringify(FOLD_MORE)}).click(), null`);
            shown = Math.min(TURNS, shown + OPEN_TURNS);
            await ui.waitForCondition<boolean>(
              `document.querySelectorAll(${JSON.stringify(`${LOG_SCROLLER} > ${LOG_ROW}`)}).length === ${shown + (shown < TURNS ? 1 : 0)}`,
              { timeoutMs: 4000 },
            );
          }

          const opened = await ui.evalJS<{
            rows: number;
            scrollable: boolean;
            scrollTop: number;
            distanceFromBottom: number;
            firstVisibleIndex: number;
            lastRow: string;
            lastVisible: boolean;
          }>(
            `(function(){
              var el = document.querySelector(${JSON.stringify(LOG_SCROLLER)});
              var rows = Array.from(el.querySelectorAll(${JSON.stringify(LOG_ROW)}));
              var box = el.getBoundingClientRect();
              var shadeBody = el.closest('[data-slot="session-reading-shade-body"]').getBoundingClientRect();
              var last = rows[rows.length - 1];
              var lastBox = last.getBoundingClientRect();
              return {
                rows: rows.length,
                scrollable: el.scrollHeight > el.clientHeight,
                scrollTop: el.scrollTop,
                distanceFromBottom: el.scrollHeight - (el.scrollTop + el.clientHeight),
                firstVisibleIndex: rows.findIndex(function(r){
                  return r.getBoundingClientRect().bottom > box.top + 1;
                }),
                lastRow: (last.textContent || "").trim(),
                lastVisible:
                  lastBox.bottom <= box.bottom + 1 && lastBox.top >= box.top - 1 &&
                  lastBox.bottom <= shadeBody.bottom + 1 && lastBox.top >= shadeBody.top - 1,
              };
            })()`,
          );
          note("at0543 TIME log paged back", JSON.stringify(opened));

          // The premise: this log really does overflow its scroller. Without
          // it every assertion below would pass on a list that never had a
          // top to be stuck at, and the behaviour would be untested.
          expect(
            opened.scrollable,
            "a twenty-turn log, paged back whole, overflows its scroller",
          ).toBe(true);
          expect(opened.scrollTop).toBeGreaterThan(0);
          expect(
            opened.distanceFromBottom,
            "the log holds its newest row",
          ).toBeLessThanOrEqual(STICK_TOLERANCE_PX);
          expect(opened.lastVisible, "the latest turn is in view").toBe(true);
          // And it is the log's tail that is showing, not merely some row of
          // it: the topmost row still in view is not the session's first turn.
          expect(opened.firstVisibleIndex).toBeGreaterThan(0);
          note("at0543 TIME shade", (await app.screenshot()).path);
        } finally {
          await app.quitGracefully();
        }
      },
      TEST_TIMEOUT_MS,
    );
  },
);
