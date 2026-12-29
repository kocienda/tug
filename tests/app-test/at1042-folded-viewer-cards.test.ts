/**
 * at1042-folded-viewer-cards.test.ts — a folded viewer card shows a thumbnail
 * of its file and one fact about it, or one line saying why it cannot.
 *
 * Seven viewer cards stand in one deck: an image, two PDFs, a video, a kind the
 * card cannot display, a picture whose bytes are not one, and a PDF that is
 * not there. Asserted, with every card folded:
 *
 *   1. Each face fills its band, stands inside it, and holds no control.
 *   2. The image is whole and in proportion, beside its pixel dimensions.
 *   3. Each PDF was left on page 3 of 12 and says so, over that page's own ink.
 *      One was scrolled there; the other was turned there, a page at a time,
 *      in Fit Page. Both keep their size and their place while folded, and
 *      have them on the unfold.
 *   4. The video was playing. The fold pauses it, the face draws its frame
 *      with the clip's length and no play glyph, and the unfold leaves it
 *      paused.
 *   5. The other three say what is wrong in one line and draw no picture.
 *
 * @covers tugdeck/src/components/tugways/cards/file-view-folded-face.tsx
 * @covers tugdeck/src/components/tugways/cards/file-view-folded-face.css
 * @covers tugdeck/src/components/tugways/cards/file-view-card.tsx
 * @covers tugdeck/src/components/tugways/cards/pdf-view.tsx
 * @covers tugdeck/src/components/tugways/cards/video-player.tsx
 * @covers tugdeck/src/components/chrome/card-folded-face.css
 * @covers tugdeck/src/lib/media-failure.ts
 */

import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { launchTugApp, note } from "./_harness";
import { encodePdf } from "./fixtures/pdf";
import { greyPng } from "./fixtures/png";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const IMAGE = { width: 640, height: 400 };
const PAGES = 12;
const CARDS = ["image", "pdf", "turned", "video", "unknown", "broken", "gone"] as const;
const PDFS = ["pdf", "turned"] as const;
type Card = (typeof CARDS)[number];

function makeFiles(dir: string): Record<Card, string> {
  const at = (name: string): string => path.join(dir, name);
  const files: Record<Card, string> = {
    image: at("picture.png"),
    pdf: at("pages.pdf"),
    turned: at("turned.pdf"),
    video: at("clip.mp4"),
    unknown: at("archive.zip"),
    broken: at("broken.png"),
    gone: at("gone.pdf"),
  };
  fs.writeFileSync(files.image, Buffer.from(greyPng(IMAGE.width, IMAGE.height).split(",")[1]!, "base64"));
  for (const id of PDFS) fs.writeFileSync(files[id], encodePdf(PAGES));
  fs.copyFileSync(path.join(import.meta.dir, "fixtures", "media", "clip.mp4"), files.video);
  fs.writeFileSync(files.unknown, "PK");
  fs.writeFileSync(files.broken, "not a picture");
  return files;
}

/** The cards in two columns, one of the PDFs a page at a time in Fit Page. */
function deck(files: Record<Card, string>) {
  return {
    state: {
      cards: CARDS.map((id) => ({ id, componentId: "file-view", title: "File", closable: true })),
      panes: CARDS.map((id, i) => ({
        id: `p-${id}`,
        position: { x: 20 + (i % 2) * 700, y: 20 + Math.floor(i / 2) * 160 },
        size: { width: 508, height: 520 },
        cardIds: [id],
        activeCardId: id,
        title: "",
        acceptsFamilies: ["standard"],
      })),
      activePaneId: "p-turned",
      hasFocus: true,
    },
    cardStates: Object.fromEntries(
      CARDS.map((id) => [
        id,
        { content: { path: files[id], ...(id === "turned" ? { view: { pageMode: "single", zoom: "fit-page" } } : {}) } },
      ]),
    ),
    focusCardId: "turned",
  };
}

interface Face {
  fills: boolean;
  outside: string[];
  controls: number;
  caption: string | null;
  words: string | null;
  /** The picture's box, `null` when it is not drawn. */
  picture: { width: number; height: number } | null;
  /** How many of a canvas's pixels are dark, and how many are not. */
  ink: { dark: number; other: number } | null;
}

const READ_FACE = `(() => {
  const face = document.querySelector('[data-slot="card-folded-face"]');
  const band = document.querySelector(".tug-pane-content").getBoundingClientRect();
  const f = face.getBoundingClientRect();
  const picture = face.querySelector('[data-slot="file-view-folded-picture"]');
  const shown = picture !== null && getComputedStyle(picture).display !== "none";
  const parts = Array.from(face.querySelectorAll('[data-slot="file-view-folded"] > *')).filter((el) => el !== picture || shown);
  let ink = null;
  if (shown && picture.tagName === "CANVAS") {
    const data = picture.getContext("2d").getImageData(0, 0, picture.width, picture.height).data;
    ink = { dark: 0, other: 0 };
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 200 && data[i] + data[i + 1] + data[i + 2] < 380) ink.dark += 1; else ink.other += 1;
    }
  }
  const box = shown ? picture.getBoundingClientRect() : null;
  return {
    fills: getComputedStyle(face).display === "flex" && Math.abs(f.width - band.width) < 1.5 && Math.abs(f.height - band.height) < 1.5,
    outside: parts.filter((el) => { const r = el.getBoundingClientRect();
      return r.left < band.left - 0.6 || r.right > band.right + 0.6 || r.top < band.top - 0.6 || r.bottom > band.bottom + 0.6;
    }).map((el) => el.outerHTML.slice(0, 80)),
    controls: face.querySelectorAll("button, input, select, textarea, a, video, svg, [tabindex]").length,
    caption: face.querySelector('[data-slot="file-view-folded-caption"]')?.textContent ?? null,
    words: face.querySelector('[data-slot="tug-state-line"]')?.textContent ?? null,
    picture: box === null ? null : { width: box.width, height: box.height },
    ink,
  };
})()`;

const SCROLLER = `document.querySelector('[data-slot="file-view-pdf"]')`;
/** Where the PDF's reader is, and how large the document is laid out. */
const READ_PDF = `({ top: ${SCROLLER}.scrollTop, tall: document.querySelector(".pdf-view-content").offsetHeight })`;
interface Place {
  top: number;
  tall: number;
}
const PAGE_3 = `document.querySelector('[data-pdf-page="3"][data-pdf-page-status="rendered"]') !== null`;
const VIDEO = `document.querySelector("video")`;

describe.skipIf(!SHOULD_RUN)("AT1042: a folded viewer card", () => {
  test(
    "a thumbnail and a fact for what it can show, a line for what it cannot",
    async () => {
      const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "at1042-")));
      const app = await launchTugApp({ testName: "at1042-folded-viewer-cards" });
      try {
        await app.seedDeckState(deck(makeFiles(dir)) as unknown as Parameters<typeof app.seedDeckState>[0]);
        const ready: Record<Card, string> = {
          image: `document.querySelector('[data-slot="image-body"][data-tugx-image-status="loaded"]') !== null`,
          pdf: `document.querySelector('[data-pdf-page-status="rendered"]') !== null`,
          turned: `document.querySelector('[data-pdf-page-status="rendered"]') !== null`,
          video: `${VIDEO} !== null && ${VIDEO}.readyState >= 2`,
          unknown: `document.querySelector('[data-file-view-kind]') !== null`,
          broken: `document.querySelector('[data-tugx-image-status="error"]') !== null`,
          gone: `document.querySelector('[data-pdf-view-status="error"]') !== null`,
        };
        await Promise.all(
          CARDS.map((id) => app.body(id).waitForCondition<boolean>(ready[id], { timeoutMs: 12_000 })),
        );
        const setFolded = async (id: Card, folded: boolean): Promise<void> => {
          await app.evalJS(
            `(window.__tug.dispatchControlAction("set-card-folded",{cardId:${JSON.stringify(id)},folded:${folded}}), null)`,
          );
          await app.body(id).waitForCondition<boolean>(
            `document.querySelector("[data-card-host]").getAttribute("data-card-fold") === ${folded ? '"settled"' : "null"} &&
             (document.querySelector(".tug-pane-content").clientHeight < 100) === ${folded}`,
            { timeoutMs: 6000 },
          );
        };

        // Page 3's top edge a little above the viewport's.
        await app.body("pdf").evalJS(
          `(${SCROLLER}.scrollTop = document.querySelector(".pdf-view-content").offsetHeight * 2.05 / ${PAGES}, null)`,
        );
        await app.body("pdf").waitForCondition<boolean>(PAGE_3, { timeoutMs: 6000 });
        await app.body("turned").nativeClickAtElement('[data-slot="file-view-pdf"]');
        for (const page of [2, 3]) {
          await app.nativeKey("PageDown");
          await app.body("turned").waitForCondition<boolean>(
            `document.querySelector('[data-pdf-page="${page}"][data-pdf-page-status="rendered"]') !== null`,
            { timeoutMs: 6000 },
          );
        }
        const places = {} as Record<(typeof PDFS)[number], Place>;
        for (const id of PDFS) places[id] = await app.body(id).evalJS<Place>(READ_PDF);
        note("at1042 places", JSON.stringify(places));
        expect(places.pdf.top, "one PDF is scrolled").toBeGreaterThan(400);
        expect(places.turned.tall, "the other fits its card").toBeGreaterThan(300);
        await app.body("video").evalJS(`((${VIDEO}.muted = true), (${VIDEO}.loop = true), void ${VIDEO}.play(), null)`);
        await app.body("video").waitForCondition<boolean>(`!${VIDEO}.paused && ${VIDEO}.currentTime > 0.05`, { timeoutMs: 6000 });

        for (const id of CARDS) await setFolded(id, true);
        await app.body("broken").waitForCondition<boolean>(
          `!document.querySelector('[data-slot="file-view-folded"]').textContent.startsWith("Loading")`,
          { timeoutMs: 6000 },
        );
        const faces = {} as Record<Card, Face>;
        for (const id of CARDS) faces[id] = await app.body(id).evalJS<Face>(READ_FACE);
        note("at1042 faces", JSON.stringify(faces));

        for (const id of CARDS) {
          expect(faces[id].fills, `${id}: the face fills the band`).toBe(true);
          expect(faces[id].outside, `${id}: all of it stands in the band`).toEqual([]);
          expect(faces[id].controls, `${id}: nothing in it takes a press`).toBe(0);
        }

        const { image, video } = faces;
        expect([image.caption, image.words]).toEqual([`${IMAGE.width} × ${IMAGE.height}`, null]);
        expect(image.picture!.height, "the image is a thumbnail that can be seen").toBeGreaterThan(40);
        expect(image.picture!.width / image.picture!.height, "in proportion").toBeCloseTo(IMAGE.width / IMAGE.height, 1);

        for (const id of PDFS) {
          const { caption, words, picture, ink } = faces[id];
          expect([caption, words], id).toEqual([`Page 3 of ${PAGES}`, null]);
          expect(picture!.width / picture!.height, `${id}: a whole page`).toBeCloseTo(612 / 792, 1);
          expect(ink!.dark, `${id}: the page's words are drawn`).toBeGreaterThan(0);
          expect(ink!.other, `${id}: on its paper`).toBeGreaterThan(ink!.dark);
          expect(await app.body(id).evalJS<Place>(READ_PDF), `${id}: the document stands as it was`).toEqual(places[id]);
        }

        expect(video.caption, "the clip's length").toMatch(/^\d+:\d\d$/);
        expect(video.words).toBeNull();
        expect(video.picture!.height, "a frame that can be seen").toBeGreaterThan(40);
        expect(await app.body("video").evalJS<boolean>(`${VIDEO}.paused`), "the fold paused the video").toBe(true);

        const lines: [Card, string][] = [
          ["unknown", "This file can’t be displayed yet."],
          ["broken", "This image couldn’t be loaded."],
          ["gone", "This file is no longer on disk."],
        ];
        for (const [id, words] of lines) {
          expect([faces[id].words, faces[id].caption, faces[id].picture], id).toEqual([words, null, null]);
        }

        for (const id of [...PDFS, "video"] as const) await setFolded(id, false);
        for (const id of PDFS) {
          expect(await app.body(id).evalJS<Place>(READ_PDF), `${id}: where it was left`).toEqual(places[id]);
          expect(await app.body(id).evalJS<boolean>(PAGE_3), `${id}: on the page it was left on`).toBe(true);
        }
        expect(await app.body("video").evalJS<boolean>(`${VIDEO}.paused`), "the video waits for a press").toBe(true);
      } finally {
        await app.close();
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
    TEST_TIMEOUT_MS,
  );
});
