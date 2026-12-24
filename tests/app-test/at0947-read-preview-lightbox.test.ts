/**
 * at0947-read-preview-lightbox.test.ts — a Read header's thumbnail opens the
 * app-wide preview, with the verbs its item earns; a Write header's opens it
 * too.
 *
 * A Read of an image or a PDF carries a thumbnail in its header, and a click
 * on it opens the file in the same preview the attachment strip opens, drawn
 * by the overlay page over the whole window: one
 * item per asset in the transcript, opened on the one clicked, so the arrows
 * walk to the assets before and after it. Every item has Open in Tug, Open in
 * Default App, Show in Finder and Copy, icon buttons in the footer before Done.
 *
 * Asserts, on a replayed transcript holding a completed Read of a `.png` and
 * one of a `.pdf`, both real files on disk:
 *  - **the image opens painted**: the lightbox's image has loaded from the
 *    path, and the footer offers Open in Tug, Open in Default App, Show in
 *    Finder, Copy and Done, all live, with no Delete, and a pager over the
 *    transcript's two assets with the image current;
 *  - **the host names the app**: Open in Default App's label turns from the
 *    generic words to the app the host says opens a PNG;
 *  - **each icon button names itself on hover**: its tooltip opens and is
 *    drawn over the preview's panel, not behind it;
 *  - **Right Arrow walks to the next asset**: the PDF Read later in the
 *    transcript, on the PDF surface;
 *  - **the counts follow the window**: past five assets the pager shows five
 *    dots with how many lie before and after them, and a step that slides
 *    the window changes those counts;
 *  - **Escape dismisses it**;
 *  - **the PDF opens on the PDF surface**: clicked itself, the lightbox opens
 *    on it, the image area is the PDF kind and holds the PDF view, and the
 *    footer offers the same five, all live.
 *  - **a Write of an image carries the same thumbnail**: the transcript's
 *    last asset is a Write of the picture, its header shows the thumbnail,
 *    and a click on it opens the walk on that Write, the last of the eight.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugdeck/src/components/tugways/cards/blocks/read-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/write-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/edit-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/notebook-edit-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/tool-header-thumbnail.tsx
 * @covers tugdeck/src/components/tugways/cards/transcript-previews.ts
 * @covers tugdeck/src/components/tugways/cards/preview-lightbox.tsx
 * @covers tugdeck/src/components/tugways/cards/preview-lightbox.css
 * @covers tugdeck/src/components/tugways/cards/file-preview-sheet.tsx
 * @covers tugdeck/src/components/tugways/cards/open-app-preview.ts
 * @covers tugdeck/src/components/tugways/tug-tooltip.css
 */

import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { launchTugApp, note } from "./_harness";
import { sessionCardShape, SESSION_CARD_SIZE_SHORT } from "./_harness/shapes";
import { encodePdf } from "./fixtures/pdf";
import { overlayReady, restoreSettled } from "./overlay-fixture";
import type { BodyApp } from "./_harness";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const CODE_OUTPUT_FEED = 0x40; // FeedId.CODE_OUTPUT
const SID = "test-session-A";

const CARD = '[data-card-id="A"]';
const LIGHTBOX = '[data-slot="preview-lightbox"]';

/** A 1×1 PNG, small enough to carry inline. */
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
  "base64",
);

type Harness = Awaited<ReturnType<typeof launchTugApp>>;

function thumbOf(toolUseId: string): string {
  return `${CARD} [data-tool-use-id="${toolUseId}"] .file-preview-thumbnail`;
}

/** Seed one Session card, bind it, and replay a Read of each file. */
async function mountReads(app: Harness, pngPath: string, pdfPath: string): Promise<void> {
  const ingest = (decoded: unknown) =>
    app.driveSession("A", { op: "ingestFrame", feedId: CODE_OUTPUT_FEED, decoded });

  await app.seedDeckState({ state: sessionCardShape(SESSION_CARD_SIZE_SHORT), focusCardId: "A" });
  await app.waitForCondition<boolean>(
    `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
    { timeoutMs: 30_000 },
  );
  await app.bindSession("A", { tugSessionId: SID, sessionMode: "resume" });

  await ingest({ type: "replay_started", tug_session_id: SID });
  await ingest({
    type: "add_user_message",
    tug_session_id: SID,
    content: [{ type: "text", text: "read the picture and the document" }],
  });
  const reads: Array<[string, string, number, string]> = [
    ["tc-png", pngPath, 1, "Read"],
    ["tc-pdf", pdfPath, 2, "Read"],
  ];
  // Five more Reads of the picture after those two, so the transcript holds
  // more assets than the pager shows dots, then a Write of it, the last.
  for (let i = 0; i < EXTRA_READS; i += 1) reads.push([`tc-more-${i}`, pngPath, 3 + i, "Read"]);
  reads.push([WRITE_ID, pngPath, 3 + EXTRA_READS, "Write"]);
  for (const [id, file, seq, toolName] of reads) {
    await ingest({
      type: "tool_use",
      tug_session_id: SID,
      msg_id: "m1",
      tool_use_id: id,
      tool_name: toolName,
      input: toolName === "Write" ? { file_path: file, content: "" } : { file_path: file },
      seq,
    });
    await ingest({
      type: "tool_result",
      is_error: false,
      tug_session_id: SID,
      tool_use_id: id,
      output: "read\n",
    });
  }
  await ingest({ type: "turn_complete", seq: 0, tug_session_id: SID, msg_id: "m1", result: "success" });
  await ingest({
    type: "replay_complete",
    tug_session_id: SID,
    count: 1,
    firstLoadedTurnIndex: 0,
    totalTurns: 1,
    hasOlder: false,
  });

  await app.body("A").waitForCondition<boolean>(
    `document.querySelector(${JSON.stringify(thumbOf("tc-png"))}) !== null &&
     document.querySelector(${JSON.stringify(thumbOf("tc-pdf"))}) !== null &&
     document.querySelector(${JSON.stringify(thumbOf(WRITE_ID))}) !== null`,
    { timeoutMs: 12_000 },
  );
}

/**
 * Click a Read's thumbnail. The transcript holds more Reads than the short
 * card shows, so the thumbnail is brought into view first: a native click
 * lands where the element is on screen.
 */
async function clickThumb(app: Harness, toolUseId: string): Promise<void> {
  await app.body("A").evalJS<void>(
    `document.querySelector(${JSON.stringify(thumbOf(toolUseId))}).scrollIntoView({ block: "center" })`,
  );
  await app.body("A").nativeClickAtElement(thumbOf(toolUseId));
}

interface LightboxReading {
  kind: string | null;
  copy: boolean;
  pager: boolean;
  active: number;
  /** Dots the pager draws (not `display: none`). */
  visibleDots: number;
  /** The counts either side of the dots, as drawn ("" for none). */
  before: string | null;
  after: string | null;
  /** The pager sits in the top bar, wholly above the image area. */
  pagerOnTop: boolean;
  /** No two footer buttons overlap. */
  footerClear: boolean;
  /** Every footer icon button is at least as wide as it is tall. */
  buttonsWhole: boolean;
  pdf: boolean;
  buttons: string[];
}

/** What the open lightbox shows: its kind, its verbs, its button labels. */
async function readLightbox(overlay: BodyApp): Promise<LightboxReading> {
  return JSON.parse(
    await overlay.evalJS<string>(
      `(function(){
         var box = document.querySelector(${JSON.stringify(LIGHTBOX)});
         var area = box.querySelector('[data-slot="preview-lightbox__image-area"]');
         return JSON.stringify({
           kind: area === null ? null : area.getAttribute("data-kind"),
           copy: box.querySelector('[data-slot="preview-lightbox__copy"]') !== null,
           pager: box.querySelector(".preview-lightbox__dot") !== null,
           active: Array.from(box.querySelectorAll(".preview-lightbox__dot"))
             .findIndex(function (d) { return d.hasAttribute("data-active"); }),
           visibleDots: Array.from(box.querySelectorAll(".preview-lightbox__dot"))
             .filter(function (d) { return getComputedStyle(d).display !== "none"; }).length,
           before: (function () {
             var c = box.querySelector('[data-slot="preview-lightbox__count-before"]');
             return c === null ? null : (c.textContent || "").trim();
           })(),
           after: (function () {
             var c = box.querySelector('[data-slot="preview-lightbox__count-after"]');
             return c === null ? null : (c.textContent || "").trim();
           })(),
           pagerOnTop: (function () {
             var p = box.querySelector('[data-slot="preview-lightbox__pager"]');
             var a = box.querySelector('[data-slot="preview-lightbox__image-area"]');
             if (p === null || a === null) return false;
             return p.closest('[data-slot="preview-lightbox__bar"]') !== null &&
               p.getBoundingClientRect().bottom <= a.getBoundingClientRect().top;
           })(),
           footerClear: (function () {
             var rs = Array.from(box.querySelectorAll(".preview-lightbox__footer button"))
               .map(function (b) { return b.getBoundingClientRect(); });
             for (var i = 1; i < rs.length; i += 1) {
               if (rs[i].left < rs[i - 1].right - 0.5) return false;
             }
             return true;
           })(),
           buttonsWhole: Array.from(box.querySelectorAll(".preview-lightbox__footer-end button"))
             .every(function (b) {
               var r = b.getBoundingClientRect();
               return r.width + 0.5 >= r.height;
             }),
           pdf: box.querySelector('[data-slot="preview-lightbox__pdf"]') !== null,
           buttons: Array.from(box.querySelectorAll(".preview-lightbox__footer button"))
             .map(function (b) {
               var slot = b.getAttribute("data-slot") || "";
               var name = slot.indexOf("preview-lightbox__") === 0
                 ? slot.slice("preview-lightbox__".length)
                 : (b.textContent || "").trim();
               return b.disabled ? name + " (disabled)" : name;
             })
             .filter(function (t) { return t.length > 0; }),
         });
       })()`,
    ),
  ) as LightboxReading;
}

/** The footer's buttons, in order, each named by its slot (Done by its text). */
const FOOTER = ["open", "open-in-app", "reveal", "copy", "Done"];

/** Reads past the first two, so the pager has more items than it shows. */
const EXTRA_READS = 5;

/** The Write of the picture that closes the transcript, its eighth asset. */
const WRITE_ID = "tc-write";

describe.skipIf(!SHOULD_RUN)("AT0947: a Read's preview is the lightbox", () => {
  test(
    "an image and a PDF each open with the same five footer buttons",
    async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "at0947-"));
      const pngPath = path.join(dir, "swatch.png");
      const pdfPath = path.join(dir, "notes.pdf");
      fs.writeFileSync(pngPath, PNG_1X1);
      fs.writeFileSync(pdfPath, encodePdf(2));

      const app = await launchTugApp({ testName: "at0947-read-preview-lightbox" });
      try {
        await mountReads(app, pngPath, pdfPath);

        // The image.
        // The replay raised the restore gate over the card; a native press
        // made before it is down lands on the gate's modal.
        await restoreSettled(app, "A");
        // The preview is the overlay page's, drawn over the whole window.
        const overlay = await overlayReady(app);
        await clickThumb(app, "tc-png");
        await overlay.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(LIGHTBOX)}) !== null`,
          { timeoutMs: 10_000 },
        );
        await overlay.waitForCondition<boolean>(
          `(function () {
            var img = document.querySelector('[data-slot="preview-lightbox__image"]');
            return img !== null && img.complete && img.naturalWidth > 0;
          })()`,
          { timeoutMs: 15_000 },
        );
        const image = await readLightbox(overlay);
        note(`at0947 image: ${JSON.stringify(image)}`);
        expect(image.kind, "the image area shows an image").toBe("image");
        expect(image.copy, "an image offers Copy").toBe(true);
        expect(image.pager, "the transcript's assets are paged").toBe(true);
        expect(image.active, "it opens on the image that was clicked").toBe(0);
        expect(image.visibleDots, "the pager shows five of the eight").toBe(5);
        expect(image.before, "nothing lies before the first").toBe("");
        expect(image.after, "three lie past the five shown").toBe("3");
        expect(image.pagerOnTop, "the pager is in the top bar, above the image").toBe(true);
        expect(image.footerClear, "no footer button overlaps another").toBe(true);
        expect(image.buttonsWhole, "the footer's buttons keep their size").toBe(true);
        expect(image.buttons, "the five, and no Delete").toEqual(FOOTER);

        // The host's answer names the app, which on any Mac is one that
        // claims a PNG; the generic words would mean it never answered.
        await overlay.waitForCondition<boolean>(
          `(function () {
            var b = document.querySelector('[data-slot="preview-lightbox__open-in-app"]');
            var label = b === null ? "" : (b.getAttribute("aria-label") || "");
            return label.indexOf("Open in ") === 0 && label !== "Open in Default App";
          })()`,
          { timeoutMs: 10_000 },
        );
        note(
          "at0947 open-in-app label",
          await overlay.evalJS<string>(
            `document.querySelector('[data-slot="preview-lightbox__open-in-app"]').getAttribute("aria-label")`,
          ),
        );

        // Each icon button's tooltip opens, and is what is drawn at its own
        // centre: at the ordinary tooltip tier the panel covers it.
        for (const slot of ["open", "open-in-app", "reveal", "copy"]) {
          const button = JSON.stringify(`[data-slot="preview-lightbox__${slot}"]`);
          await overlay.evalJS<void>(
            `(function () {
              var b = document.querySelector(${button});
              b.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" }));
            })()`,
          );
          await overlay.waitForCondition<boolean>(
            `(function () {
              var b = document.querySelector(${button});
              var tip = document.querySelector('[data-slot="tug-tooltip"]');
              if (tip === null) return false;
              if ((tip.textContent || "").toLowerCase().indexOf(b.getAttribute("aria-label").toLowerCase()) !== 0) return false;
              var r = tip.getBoundingClientRect();
              return tip.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
            })()`,
            { timeoutMs: 5_000 },
          );
          await overlay.evalJS<void>(
            `(function () {
              var b = document.querySelector(${button});
              b.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse", relatedTarget: document.body }));
            })()`,
          );
          await overlay.waitForCondition<boolean>(
            `document.querySelector('[data-slot="tug-tooltip"]') === null`,
            { timeoutMs: 5_000 },
          );
        }

        // The arrows walk the transcript: the next asset is the PDF Read.
        await app.nativeKey("ArrowRight");
        await overlay.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(`${LIGHTBOX} [data-slot="preview-lightbox__pdf"]`)}) !== null`,
          { timeoutMs: 15_000 },
        );
        const walked = await readLightbox(overlay);
        note(`at0947 walked: ${JSON.stringify(walked)}`);
        expect(walked.kind, "Right Arrow reaches the PDF").toBe("pdf");
        expect(walked.active, "the PDF is current").toBe(1);

        // Two steps on, the window slides past the first item, and the
        // counts say so: one before the dots, two after.
        await app.nativeKey("ArrowRight");
        await app.nativeKey("ArrowRight");
        await overlay.waitForCondition<boolean>(
          `(function () {
            var c = document.querySelector('[data-slot="preview-lightbox__count-before"]');
            return c !== null && (c.textContent || "").trim() === "1";
          })()`,
          { timeoutMs: 10_000 },
        );
        const slid = await readLightbox(overlay);
        note(`at0947 slid: ${JSON.stringify(slid)}`);
        expect(slid.active, "the fourth item is current").toBe(3);
        expect(slid.before, "one item lies before the window").toBe("1");
        expect(slid.after, "two lie after it").toBe("2");
        expect(slid.visibleDots, "still five dots").toBe(5);

        await app.nativeKey("Escape");
        await overlay.waitForCondition<boolean>(
          // Gone, and the overlay has given the window back, so the next
          // click reaches the card rather than the panel's scrim.
          `document.querySelector(${JSON.stringify(LIGHTBOX)}) === null && document.documentElement.getAttribute("data-overlay-claim-state") !== "all"`,
          { timeoutMs: 10_000 },
        );

        // The PDF.
        await clickThumb(app, "tc-pdf");
        await overlay.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(`${LIGHTBOX} [data-slot="preview-lightbox__pdf"]`)}) !== null`,
          { timeoutMs: 15_000 },
        );
        const pdf = await readLightbox(overlay);
        note(`at0947 pdf: ${JSON.stringify(pdf)}`);
        expect(pdf.kind, "the image area shows a PDF").toBe("pdf");
        expect(pdf.active, "it opens on the PDF that was clicked").toBe(1);
        expect(pdf.pdf, "the PDF view is mounted").toBe(true);
        expect(pdf.copy, "a PDF offers Copy").toBe(true);
        expect(pdf.buttons, "the five").toEqual(FOOTER);

        await app.nativeKey("Escape");
        await overlay.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(LIGHTBOX)}) === null && document.documentElement.getAttribute("data-overlay-claim-state") !== "all"`,
          { timeoutMs: 10_000 },
        );

        // The Write's header thumbnail opens the walk on the Write.
        await clickThumb(app, WRITE_ID);
        await overlay.waitForCondition<boolean>(
          `(function () {
            var img = document.querySelector('${LIGHTBOX} [data-slot="preview-lightbox__image"]');
            return img !== null && img.complete && img.naturalWidth > 0;
          })()`,
          { timeoutMs: 15_000 },
        );
        const written = await readLightbox(overlay);
        note(`at0947 write: ${JSON.stringify(written)}`);
        expect(written.kind, "the Write's preview shows the image").toBe("image");
        expect(written.active, "it opens on the Write, the last of the eight").toBe(7);

        process.stdout.write("VERDICT: PASS\n");
      } catch (err) {
        process.stdout.write("VERDICT: FAIL\n");
        const tail = app.tailLog(200);
        if (tail !== "") process.stderr.write(`\n[at0947] log tail:\n${tail}\n`);
        throw err;
      } finally {
        await app.close();
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
    TEST_TIMEOUT_MS,
  );
});
