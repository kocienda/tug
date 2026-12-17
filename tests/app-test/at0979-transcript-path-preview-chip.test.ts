/**
 * at0979-transcript-path-preview-chip.test.ts — an image path in transcript
 * prose carries a thumbnail chip, and a plain click on it opens the app-wide
 * preview.
 *
 * A confirmed path to an image or a PDF in the text gets a small picture of
 * the file beside its words, inside the path's mark, so a click on the chip
 * is a click on the path. A plain click on such a path opens the preview the
 * overlay page draws over the whole window, on that file; opening it as a
 * card of its own stays in the path's menu (Open in Editor).
 *
 * Asserts, on a replayed transcript whose assistant text names two real PNGs,
 * one in backticks and one bare in the sentence:
 *  - **each path carries its chip**, keyed by the file's canonical path within
 *    its message, and the path's words are unchanged;
 *  - **the chip paints the file**: the picture arrives (QuickLook in the
 *    host) and replaces the glyph;
 *  - **a click on the backticked path's chip opens the preview** on that
 *    image, painted, in the transcript's walk: both paths in the text are
 *    items, so there is a pager, it opens on the first, and Right Arrow
 *    walks to the second; Escape closes it;
 *  - **a click on the bare path's words opens it too**, on the second item.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugdeck/src/components/tugways/cards/file-tip-portals.tsx
 * @covers tugdeck/src/components/tugways/cards/file-preview-sheet.tsx
 * @covers tugdeck/src/components/tugways/cards/file-preview-sheet.css
 * @covers tugdeck/src/components/tugways/cards/open-app-preview.ts
 * @covers tugdeck/src/lib/path-preview-open.ts
 * @covers tugdeck/src/components/tugways/use-annotation-clicks.ts
 * @covers tugdeck/src/lib/os-thumbnail-store.ts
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

/** A 1×1 PNG, small enough to carry inline. */
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
  "base64",
);

/** The chip the card shows for `file` (a canonical path), whatever message names it. */
function chipOf(file: string): string {
  return `${CARD} [data-slot="path-preview-chip"][data-preview-key$=${JSON.stringify(`:path:${file}`)}]`;
}

/** The walk the open preview shows: its pager, which dot is current, and its kind. */
const WALK_JS = `JSON.stringify({
  pager: document.querySelector('${LIGHTBOX} .preview-lightbox__dot') !== null,
  dots: document.querySelectorAll('${LIGHTBOX} .preview-lightbox__dot').length,
  active: Array.from(document.querySelectorAll('${LIGHTBOX} .preview-lightbox__dot')).findIndex(function (d) { return d.hasAttribute('data-active'); }),
  kind: (document.querySelector('${LIGHTBOX} [data-slot="preview-lightbox__image-area"]') || { getAttribute: function () { return null; } }).getAttribute('data-kind'),
})`;

interface WalkReading {
  pager: boolean;
  dots: number;
  active: number;
  kind: string | null;
}

interface ChipReading {
  /** Where the chip sits: inside the backticked code, or the bare run. */
  inCode: boolean;
  /** The words of the mark the chip sits in. */
  words: string;
  /** The picture has painted. */
  painted: boolean;
}

describe.skipIf(!SHOULD_RUN)("AT0979: an image path in prose carries a chip that opens the preview", () => {
  test(
    "the chip shows the file, and a click on the path opens the preview",
    async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "at0979-"));
      const coded = path.join(dir, "swatch.png");
      const bare = path.join(dir, "shot.png");
      fs.writeFileSync(coded, PNG_1X1);
      fs.writeFileSync(bare, PNG_1X1);
      // The resolver stamps the canonical path (the temp dir is a symlink).
      const codedReal = fs.realpathSync(coded);
      const bareReal = fs.realpathSync(bare);

      const app = await launchTugApp({ testName: "at0979-transcript-path-preview-chip" });
      const ingest = (decoded: unknown) =>
        app.driveSession("A", { op: "ingestFrame", feedId: CODE_OUTPUT_FEED, decoded });
      const readChip = async (file: string): Promise<ChipReading> =>
        JSON.parse(
          await app.body("A").evalJS<string>(
            `(function () {
              var chip = document.querySelector(${JSON.stringify(chipOf(file))});
              var mark = chip.closest('[data-tug-annotation="file-path"]');
              var img = chip.querySelector("img");
              return JSON.stringify({
                inCode: mark !== null && mark.tagName === "CODE",
                words: mark === null ? "" : (mark.textContent || ""),
                painted: img !== null && img.complete && img.naturalWidth > 0,
              });
            })()`,
          ),
        ) as ChipReading;

      try {
        await app.seedDeckState({ state: sessionCardShape(SESSION_CARD_SIZE_SHORT), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        await app.bindSession("A", { tugSessionId: SID, sessionMode: "resume" });
        await ingest(replayStarted());
        await ingest(userMsg("show me the pictures"));
        await ingest(asstText("m1", `The swatch is \`${coded}\`, and the shot is ${bare} here.`, 1));
        await ingest(turnDone("m1"));
        await ingest(replayComplete());

        // Each confirmed path carries its chip, and paints the file.
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(chipOf(codedReal))}) !== null &&
           document.querySelector(${JSON.stringify(chipOf(bareReal))}) !== null`,
          { timeoutMs: 12_000 },
        );
        await app.body("A").waitForCondition<boolean>(
          `(function () {
            var img = document.querySelector(${JSON.stringify(`${chipOf(codedReal)} img`)});
            return img !== null && img.complete && img.naturalWidth > 0;
          })()`,
          { timeoutMs: 12_000 },
        );
        const codedChip = await readChip(codedReal);
        const bareChip = await readChip(bareReal);
        note(`at0979 chips: ${JSON.stringify({ codedChip, bareChip })}`);
        expect(codedChip.inCode, "the backticked path's chip is inside its code").toBe(true);
        expect(codedChip.words, "the code's words are unchanged").toBe(coded);
        expect(codedChip.painted, "the chip paints the file").toBe(true);
        expect(bareChip.inCode, "the bare path's chip is inside its run").toBe(false);
        expect(bareChip.words, "the run's words are unchanged").toBe(bare);

        // A native press made before the restore gate is down lands on it.
        await restoreSettled(app, "A");
        const overlay = await overlayReady(app);

        // The backticked path's chip opens the preview on that image alone.
        await app.body("A").nativeClickAtElement(chipOf(codedReal));
        await overlay.waitForCondition<boolean>(
          `(function () {
            var img = document.querySelector('${LIGHTBOX} [data-slot="preview-lightbox__image"]');
            return img !== null && img.complete && img.naturalWidth > 0;
          })()`,
          { timeoutMs: 15_000 },
        );
        const opened = JSON.parse(await overlay.evalJS<string>(WALK_JS)) as WalkReading;
        note(`at0979 opened: ${JSON.stringify(opened)}`);
        expect(opened.kind, "the preview shows the image").toBe("image");
        expect(opened.pager, "the text's two paths are the transcript's walk").toBe(true);
        expect(opened.dots, "two items").toBe(2);
        expect(opened.active, "it opens on the path clicked").toBe(0);

        // Right Arrow walks to the other path in the text.
        await app.nativeKey("ArrowRight");
        await overlay.waitForCondition<boolean>(`JSON.parse(${WALK_JS}).active === 1`, { timeoutMs: 10_000 });

        await app.nativeKey("Escape");
        await overlay.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(LIGHTBOX)}) === null && document.documentElement.getAttribute("data-overlay-claim-state") !== "all"`,
          { timeoutMs: 10_000 },
        );

        // A click on the bare path's words opens it as well.
        await app.body("A").nativeClickAtElement(
          `${CARD} [data-tugx-wrapped][data-tug-annotation="file-path"][data-path=${JSON.stringify(bareReal)}] [data-slot="tug-tooltip-trigger"], ${CARD} [data-tugx-wrapped][data-tug-annotation="file-path"][data-path=${JSON.stringify(bareReal)}] > span:first-child`,
        );
        await overlay.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(LIGHTBOX)}) !== null`,
          { timeoutMs: 10_000 },
        );
        await overlay.waitForCondition<boolean>(`JSON.parse(${WALK_JS}).active === 1`, { timeoutMs: 10_000 });
        await app.nativeKey("Escape");

        process.stdout.write("VERDICT: PASS\n");
      } catch (err) {
        process.stdout.write("VERDICT: FAIL\n");
        const tail = app.tailLog(200);
        if (tail !== "") process.stderr.write(`\n[at0979] log tail:\n${tail}\n`);
        throw err;
      } finally {
        await app.close();
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
    TEST_TIMEOUT_MS,
  );
});
