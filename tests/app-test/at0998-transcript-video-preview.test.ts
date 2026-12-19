/**
 * at0998-transcript-video-preview.test.ts — a video path in transcript prose
 * opens the app-wide preview on a paused player, and an image that is gone
 * says so in its well.
 *
 * A confirmed path to a video in assistant text carries its kind's chip like
 * any other previewable file, and a click on it opens the preview on that
 * video. The player never plays on its own: it opens paused on its first
 * frame, under the play HUD, with its metadata loaded; a press on the HUD
 * plays it and the HUD steps aside. A file that was confirmed and then
 * deleted leaves the preview nothing to draw, and the well names why rather
 * than standing empty.
 *
 * Asserts, on a replayed transcript holding a Read of a PNG that is deleted
 * once its thumbnail is up, and assistant text naming a real MP4 (the
 * committed fixture `fixtures/media/clip.mp4`):
 *  - **the deleted PNG's well says the file is gone**: a click on the Read's
 *    thumbnail opens the preview on it, and the well holds a line saying the
 *    file is no longer on disk rather than standing empty;
 *  - **the video path carries a chip**;
 *  - **a click on it opens the preview on the video**: the well's kind is
 *    `video`, the `<video>` is paused with its metadata loaded
 *    (`readyState >= 1`), the player reads `paused`, and the HUD shows;
 *  - **a press on the HUD plays it**: the `<video>` is no longer paused, the
 *    player reads `playing`, and the HUD has faded out.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugdeck/src/components/tugways/cards/video-player.tsx
 * @covers tugdeck/src/components/tugways/cards/video-player.css
 * @covers tugdeck/src/components/tugways/cards/preview-lightbox.tsx
 * @covers tugdeck/src/components/tugways/cards/preview-lightbox.css
 * @covers tugdeck/src/lib/media-failure.ts
 * @covers tugdeck/src/lib/file-kinds.ts
 * @covers tugdeck/src/lib/preview-request.ts
 * @covers tugdeck/src/components/chrome/preview-overlay.tsx
 * @covers tugrust/crates/tugcast/src/fs_blob.rs
 * @covers tugdeck/src/components/tugways/cards/transcript-previews.ts
 */

import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { launchTugApp, note } from "./_harness";
import { sessionCardShape, SESSION_CARD_SIZE_SHORT } from "./_harness/shapes";
import { overlayReady, restoreSettled } from "./overlay-fixture";
import {
  asstText,
  CODE_OUTPUT_FEED,
  replayComplete,
  replayStarted,
  SHOULD_RUN,
  SID,
  TEST_TIMEOUT_MS,
  turnDone,
  userMsg,
} from "./transcript-file-path-links-fixture";

const CARD = '[data-card-id="A"]';
const LIGHTBOX = '[data-slot="preview-lightbox"]';
const PLAYER = `${LIGHTBOX} [data-slot="video-player"]`;
const CLIP_FIXTURE = path.join(import.meta.dir, "fixtures", "media", "clip.mp4");

/** A 1×1 PNG, small enough to carry inline. */
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
  "base64",
);

/** The chip the card shows for `file` (a canonical path), whatever message names it. */
function chipOf(file: string): string {
  return `${CARD} [data-slot="path-preview-chip"][data-preview-key$=${JSON.stringify(`:path:${file}`)}]`;
}

/** The Read's header thumbnail. */
const READ_ID = "tc-gone";
const READ_THUMB = `${CARD} [data-tool-use-id="${READ_ID}"] .file-preview-thumbnail`;
const FAILURE = `${LIGHTBOX} [data-slot="preview-lightbox__failure"]`;

/** The player as the preview shows it. */
const PLAYER_JS = `JSON.stringify((function () {
  var root = document.querySelector('${PLAYER}');
  var video = root && root.querySelector('video');
  var hud = root && root.querySelector('[data-slot="video-player__hud"]');
  var area = document.querySelector('${LIGHTBOX} [data-slot="preview-lightbox__image-area"]');
  return {
    kind: area ? area.getAttribute('data-kind') : null,
    present: video !== null,
    paused: video ? video.paused : null,
    readyState: video ? video.readyState : -1,
    playback: root ? root.getAttribute('data-playback') : null,
    status: root ? root.getAttribute('data-status') : null,
    hudOpacity: hud ? getComputedStyle(hud).opacity : null,
  };
})())`;

interface PlayerReading {
  kind: string | null;
  present: boolean;
  paused: boolean | null;
  readyState: number;
  playback: string | null;
  status: string | null;
  hudOpacity: string | null;
}

describe.skipIf(!SHOULD_RUN)("AT0998: a video path in prose previews paused and plays on a press", () => {
  test(
    "the video opens paused under its HUD, plays on a press, and a gone image says so",
    async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "at0998-"));
      const clip = path.join(dir, "clip.mp4");
      const gone = path.join(dir, "gone.png");
      fs.copyFileSync(CLIP_FIXTURE, clip);
      fs.writeFileSync(gone, PNG_1X1);
      // The resolver stamps the canonical path (the temp dir is a symlink).
      const clipReal = fs.realpathSync(clip);

      const app = await launchTugApp({ testName: "at0998-transcript-video-preview" });
      const ingest = (decoded: unknown) =>
        app.driveSession("A", { op: "ingestFrame", feedId: CODE_OUTPUT_FEED, decoded });
      const readPlayer = async (overlay: Awaited<ReturnType<typeof overlayReady>>): Promise<PlayerReading> =>
        JSON.parse(await overlay.evalJS<string>(PLAYER_JS)) as PlayerReading;

      try {
        await app.seedDeckState({ state: sessionCardShape(SESSION_CARD_SIZE_SHORT), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        await app.bindSession("A", { tugSessionId: SID, sessionMode: "resume" });
        await ingest(replayStarted());
        await ingest(userMsg("show me the frame and the clip"));
        await ingest({
          type: "tool_use",
          tug_session_id: SID,
          msg_id: "m1",
          tool_use_id: READ_ID,
          tool_name: "Read",
          input: { file_path: gone },
          seq: 1,
        });
        await ingest({ type: "tool_result", is_error: false, tug_session_id: SID, tool_use_id: READ_ID, output: "read\n" });
        await ingest(asstText("m1", `The clip is \`${clip}\`.`, 2));
        await ingest(turnDone("m1"));
        await ingest(replayComplete());

        // The Read carries its thumbnail and the video path its chip.
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(chipOf(clipReal))}) !== null &&
           document.querySelector(${JSON.stringify(READ_THUMB)}) !== null`,
          { timeoutMs: 12_000 },
        );
        // The picture goes away after it was read, as a build output does.
        fs.rmSync(gone);

        await restoreSettled(app, "A");
        const overlay = await overlayReady(app);

        // The gone picture's well says why it is empty.
        await app.body("A").evalJS<void>(
          `document.querySelector(${JSON.stringify(READ_THUMB)}).scrollIntoView({ block: "center" })`,
        );
        await app.body("A").nativeClickAtElement(READ_THUMB);
        await overlay.waitForCondition<boolean>(
          `(function () {
            var line = document.querySelector('${FAILURE}');
            return line !== null && (line.textContent || "").length > 0;
          })()`,
          { timeoutMs: 15_000 },
        );
        const failure = await overlay.evalJS<string>(`document.querySelector('${FAILURE}').textContent`);
        note(`at0998 gone well: ${failure}`);
        expect(failure, "the empty well names why").toBe("This file is no longer on disk.");
        await app.nativeKey("Escape");
        await overlay.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(LIGHTBOX)}) === null && document.documentElement.getAttribute("data-overlay-claim-state") !== "all"`,
          { timeoutMs: 10_000 },
        );

        // The video's chip opens the preview on a paused player, metadata loaded.
        await app.body("A").nativeClickAtElement(chipOf(clipReal));
        await overlay.waitForCondition<boolean>(
          `(function () {
            var v = document.querySelector('${PLAYER} video');
            return v !== null && v.readyState >= 1;
          })()`,
          { timeoutMs: 15_000 },
        );
        const opened = await readPlayer(overlay);
        note(`at0998 opened: ${JSON.stringify(opened)}`);
        expect(opened.kind, "the preview's well holds a video").toBe("video");
        expect(opened.paused, "the video never plays on its own").toBe(true);
        expect(opened.readyState, "its metadata loaded").toBeGreaterThanOrEqual(1);
        expect(opened.status, "the player read its metadata").toBe("ready");
        expect(opened.playback, "the player reads paused").toBe("paused");
        expect(opened.hudOpacity, "the play HUD shows over the paused video").toBe("1");

        // A press on the HUD plays it, and the HUD steps aside.
        await overlay.nativeClickAtElement(`${PLAYER} [data-slot="video-player__hud"]`);
        await overlay.waitForCondition<boolean>(
          `(function () {
            var root = document.querySelector('${PLAYER}');
            var v = root && root.querySelector('video');
            var hud = root && root.querySelector('[data-slot="video-player__hud"]');
            return v !== null && !v.paused && root.getAttribute('data-playback') === 'playing' &&
              hud !== null && getComputedStyle(hud).opacity === '0';
          })()`,
          { timeoutMs: 10_000 },
        );
        const playing = await readPlayer(overlay);
        note(`at0998 playing: ${JSON.stringify(playing)}`);
        expect(playing.paused, "the press played it").toBe(false);

        await app.nativeKey("Escape");
        process.stdout.write("VERDICT: PASS\n");
      } catch (err) {
        process.stdout.write("VERDICT: FAIL\n");
        const tail = app.tailLog(200);
        if (tail !== "") process.stderr.write(`\n[at0998] log tail:\n${tail}\n`);
        throw err;
      } finally {
        await app.close();
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
    TEST_TIMEOUT_MS,
  );
});
