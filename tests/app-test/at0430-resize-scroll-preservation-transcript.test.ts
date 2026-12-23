/**
 * at0430-resize-scroll-preservation-transcript.test.ts — changing a Session
 * card's width never moves the transcript row the reader is looking at.
 *
 * One piece of the at0430 split; the decks and instruments are
 * `resize-scroll-preservation-fixture.ts`. The four doors that move the
 * width through the settle are here; the west-edge drag and follow-bottom are
 * `at0430-resize-scroll-preservation-transcript-drag.test.ts`.
 *
 * The scroller survives a width change intact, and that is the whole problem:
 * `scrollTop` is faithfully preserved while the content it names re-wraps out
 * from under it. WebKit implements no CSS scroll anchoring, so before the
 * resize episode a bullseye toggle on a scrolled-up transcript left the reader
 * somewhere else in the document with nothing in the DOM to show for it.
 *
 *  1. **The episode actually ran.** A `MutationObserver` on the frame's
 *     `data-resize-episode` stamp records every episode raised during the run,
 *     and each gesture is asserted to have raised one.
 *  2. **Both settle doors, both ways.** The width popup and bullseye come in
 *     through the FLIP settle, each widening and narrowing.
 *  3. **The displacement guard.** `data-scroll-displacements` counts
 *     `scrollTop` moves the list view could not account for. The episode
 *     writes `scrollTop` deliberately and repeatedly; if those writes are not
 *     attributed through SmartScroll the counter climbs. Read before and
 *     after, asserted equal.
 *
 * Every measurement is taken after the episode's stamp has cleared; an
 * assertion hung on mid-flight motion is banned by the harness doctrine.
 *
 * @covers tugdeck/src/lib/resize-episode.ts
 * @covers tugdeck/src/lib/cm6-scroll-anchor.ts
 * @covers tugdeck/src/components/tugways/tug-text-card-editor.tsx
 * @covers tugdeck/src/lib/smart-scroll.ts
 * @covers tugdeck/src/components/tugways/tug-list-view.tsx
 * @covers tugdeck/src/components/tugways/tug-list-view/
 * @covers tugdeck/src/components/chrome/deck-canvas.tsx
 * @covers tugdeck/src/components/chrome/tug-pane.tsx
 * @covers tugdeck/src/components/tugways/cards/pdf-view.tsx
 * @covers tugdeck/src/lib/pdf-layout.ts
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
  paneWidth,
  readSubject,
  wait,
  waitForEpisodesClosed,
} from "./resize-scroll-preservation-fixture";

describe.skipIf(!SHOULD_RUN)(
  "at0430 — a width change never moves what the reader is looking at",
  () => {
    test(
      "a virtualized transcript holds its anchored row through the popup and bullseye",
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
          testName: "at0430-transcript",
          env: { TUGBANK_PATH: tugbankPath },
          skipAccessibilityPreflight: true,
        });
        try {
          await openFixtureSession(app, seeded);
          await waitForTranscriptSettled(app);
          await armEpisodeWatch(app, FRAME);

          const displacementsBefore = await displacements(app.body("A"), SCROLLER);

          // Wheel-up disengages follow-bottom, then land at ~40% of the range:
          // a mid anchor with document above and below it, so a width change
          // can move the position in either direction.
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

          /**
           * Run one width gesture and assert the anchored row did not move.
           * The anchor is re-read before each gesture rather than carried
           * across all of them: each door is a separate claim, and a chain
           * that drifted a pixel per door would otherwise read as one failure
           * at the end instead of at the door that caused it.
           */
          const holdsThrough = async (
            label: string,
            gesture: () => Promise<void>,
          ): Promise<void> => {
            const before = await claimSubject(app.body("A"), SCROLLER);
            const widthBefore = await paneWidth(app, FRAME);
            const episodesBefore = await episodeCount(app);

            await gesture();
            await waitForEpisodesClosed(app, FRAME, episodesBefore);

            const widthAfter = await paneWidth(app, FRAME);
            expect(widthAfter).not.toBe(widthBefore);
            // The mechanism ran. Without this the position assertion below is
            // satisfied by content that simply did not reflow.
            expect(await episodeCount(app)).toBeGreaterThan(episodesBefore);

            const after = await readSubject(app.body("A"), SCROLLER);
            expect(after).not.toBeNull();
            note(
              `${label}: width ${widthBefore}→${widthAfter}, subject in row ${before.index}` +
                ` delta ${before.delta}→${after!.delta},` +
                ` scrollTop ${before.scrollTop}→${after!.scrollTop}`,
            );
            expect(Math.abs(after!.delta - before.delta)).toBeLessThanOrEqual(
              ANCHOR_TOLERANCE_PX,
            );
          };

          // ── Door 1: the width popup, through the FLIP settle. ────────────
          await holdsThrough("wide", async () => {
            await chooseWidth(app, "p1", "wide", "A");
          });

          // ── Door 2: the popup again, the other way. ──────────────────────
          await holdsThrough("slim", async () => {
            await chooseWidth(app, "p1", "slim", "A");
          });

          // ── Door 3: bullseye in. From Slim, because that is the card whose
          //    text bullseye re-wraps: a Session card's text there is at Comfy
          //    or its own width, so a Wide card would not change at all and a
          //    Comfy one would keep every line. ─────────────────────────────
          await holdsThrough("bullseye on", async () => {
            await app.nativeKey("b", ["ctrl", "cmd"]);
          });

          // ── Door 4: bullseye out, the same distance back. ────────────────
          await holdsThrough("bullseye off", async () => {
            await app.nativeKey("b", ["ctrl", "cmd"]);
          });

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
