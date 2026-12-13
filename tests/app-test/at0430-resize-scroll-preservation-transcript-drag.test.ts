/**
 * at0430-resize-scroll-preservation-transcript-drag.test.ts — the Session
 * card's west-edge drag raises its resize episode at the press, and a
 * transcript riding its tail is still riding it after a width change.
 *
 * One piece of the at0430 split; the four popup and bullseye doors are
 * `at0430-resize-scroll-preservation-transcript.test.ts`, and the decks and
 * instruments are `resize-scroll-preservation-fixture.ts`.
 *
 *  1. **The west-edge drag.** The episode is raised at pointer-down and lives
 *     across the whole drag, so it is the one door whose lifetime is bounded
 *     by the user's hand rather than by an animation. The drag applies its
 *     width from a rAF loop, and a background app-test window suspends rAF,
 *     so this door asserts its raise, and that a gesture that moved no
 *     geometry left the reader alone.
 *  2. **Follow-bottom is not an anchor.** A transcript pinned to the bottom
 *     must still be pinned after the width change.
 *  3. **The displacement guard.** `data-scroll-displacements` counts
 *     `scrollTop` moves the list view could not account for, read before and
 *     after and asserted equal.
 *
 * Every measurement is taken after the episode's stamp has cleared; an
 * assertion hung on mid-flight motion is banned by the harness doctrine.
 *
 * @covers tugdeck/src/lib/resize-episode.ts
 * @covers tugdeck/src/lib/smart-scroll.ts
 * @covers tugdeck/src/components/tugways/tug-list-view.tsx
 * @covers tugdeck/src/components/tugways/tug-list-view/
 * @covers tugdeck/src/components/chrome/deck-canvas.tsx
 * @covers tugdeck/src/components/chrome/tug-pane.tsx
 * @family at0430-resize-scroll-preservation
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note } from "./_harness";
import { chooseWidth } from "./fixtures/card-width";
import {
  mkTempTugbank,
  rmTempTugbank,
  seedTugbankForLaunch,
  tugbankWrite,
} from "./_harness/tugbank-helpers";
import { seedFixtureSession } from "./fixtures/resolve";
import {
  openFixtureSession,
  SCROLLER,
  waitForTranscriptSettled,
} from "./fixtures/runner";
import {
  ANCHOR_TOLERANCE_PX,
  FRAME,
  SHOULD_RUN,
  TEST_TIMEOUT_MS,
  armEpisodeWatch,
  claimSubject,
  displacements,
  episodeCount,
  isAtBottom,
  readSubject,
  wait,
  waitForEpisodesClosed,
} from "./resize-scroll-preservation-fixture";

/** The card's page's deck root, where its own episodes are stamped. */
const PAGE_ROOT = "#deck-container";

describe.skipIf(!SHOULD_RUN)(
  "at0430 — a width change never moves what the reader is looking at",
  () => {
    test(
      "the west-edge drag raises at the press, and follow-bottom holds the tail",
      async () => {
        const tugbankPath = mkTempTugbank();
        seedTugbankForLaunch(tugbankPath);
        const seeded = await seedFixtureSession(
          "session-transcript-basic",
          "at0430",
        );
        tugbankWrite(
          tugbankPath,
          "dev.tugapp.dev",
          "recent-projects",
          "json",
          JSON.stringify({ paths: [seeded.projectDir] }),
        );

        const app = await launchTugApp({
          testName: "at0430-transcript-drag",
          env: { TUGBANK_PATH: tugbankPath },
          skipAccessibilityPreflight: true,
        });
        try {
          await openFixtureSession(app, seeded);
          await waitForTranscriptSettled(app);
          await armEpisodeWatch(app, FRAME);

          const displacementsBefore = await displacements(app.body("A"), SCROLLER);

          // Wheel-up disengages follow-bottom, then land at ~40% of the range:
          // a mid anchor with document above and below it.
          await app.body("A").evalJS<number>(
            `(function () {
              var el = document.querySelector(${JSON.stringify(SCROLLER)});
              el.dispatchEvent(new WheelEvent("wheel", { deltaY: -600, bubbles: true, cancelable: true }));
              el.scrollTop = Math.max(0, Math.floor((el.scrollHeight - el.clientHeight) * 0.4));
              el.dispatchEvent(new Event("scroll", { bubbles: true }));
              return el.scrollTop;
            })()`,
          );
          await wait(400);

          // ── The west-edge drag — the gesture the settle never sees. ──────
          // Only the raise is asserted: the drag applies its geometry from a
          // rAF loop and a background app-test window suspends rAF entirely,
          // so the width cannot move here. What this door contributes is the
          // pointer-down raise — the episode must open while the pre-gesture
          // layout is still on screen, not at the move latch — and that is
          // what fails if the call is removed.
          const beforeDrag = await claimSubject(app.body("A"), SCROLLER);
          // The Session card draws its own grips, and its page holds the
          // reader's place across their resize: the episode is raised there,
          // on its deck root, at the press.
          const page = app.body("A");
          await armEpisodeWatch(page, PAGE_ROOT);
          const episodesBeforeDrag = await episodeCount(page);
          const view = (await app.bodies()).find((b) => b.cardId === "A")!.frame;
          const grip = await page.evalJS<{ x: number; y: number }>(
            `(function () {
              var h = document.querySelector(".tug-pane-resize-w");
              if (h === null) throw new Error("west resize handle not found");
              var r = h.getBoundingClientRect();
              return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
            })()`,
          );
          const handle = { x: view.x + grip.x, y: view.y + grip.y };
          // Rightward narrows the pane from its west edge, which keeps the
          // drag inside the canvas wherever the pane happens to sit.
          await app.nativeDrag(handle, { x: handle.x + 180, y: handle.y });
          await waitForEpisodesClosed(page, PAGE_ROOT, episodesBeforeDrag);
          expect(await episodeCount(page)).toBeGreaterThan(episodesBeforeDrag);
          // And a gesture that changed no geometry left the reader alone.
          const afterDrag = await readSubject(app.body("A"), SCROLLER);
          expect(afterDrag).not.toBeNull();
          note(`west-edge drag: subject delta ${beforeDrag.delta}→${afterDrag!.delta}`);
          expect(
            Math.abs(afterDrag!.delta - beforeDrag.delta),
          ).toBeLessThanOrEqual(ANCHOR_TOLERANCE_PX);

          // ── Follow-bottom is not an anchor. ──────────────────────────────
          // A transcript riding the tail must still be riding it afterwards.
          await app.body("A").evalJS<null>(
            `(function () {
              var el = document.querySelector(${JSON.stringify(SCROLLER)});
              el.scrollTop = el.scrollHeight;
              el.dispatchEvent(new Event("scroll", { bubbles: true }));
              return null;
            })()`,
          );
          await wait(600);
          expect(await isAtBottom(app.body("A"), SCROLLER)).toBe(true);

          const episodesBeforeTail = await episodeCount(app);
          await chooseWidth(app, "p1", "wide", "A");
          await waitForEpisodesClosed(app, FRAME, episodesBeforeTail);
          expect(await episodeCount(app)).toBeGreaterThan(episodesBeforeTail);
          expect(await isAtBottom(app.body("A"), SCROLLER)).toBe(true);

          // ── The guard. ───────────────────────────────────────────────────
          // Every `scrollTop` the episode wrote was attributed; nothing in
          // this run looked to the list view like an unexplained move.
          const displacementsAfter = await displacements(app.body("A"), SCROLLER);
          note(`displacements ${displacementsBefore} → ${displacementsAfter}`);
          expect(displacementsAfter).toBe(displacementsBefore);
        } finally {
          await app.close();
          seeded.cleanup();
          rmTempTugbank(tugbankPath);
        }
      },
      TEST_TIMEOUT_MS,
    );
  },
);
