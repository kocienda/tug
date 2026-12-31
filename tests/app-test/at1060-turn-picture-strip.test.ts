/**
 * at1060-turn-picture-strip.test.ts — a turn's pictures stand as thumbnails
 * above its answer, whether its work is closed or open.
 *
 * One turn, told live, reads a PNG and then runs a Bash command that names a
 * video by a relative path in the directory it moved to. Each file joins the
 * strip when its call ends. The turn ends, and the next prompt condenses its work:
 * both thumbnails stand through each, in the strip they had while it ran, and
 * then between the "Worked" line and the answer. Opening the work leaves them
 * where they are, below it. A press opens the preview on the file pressed: the
 * video from the condensed turn, the PNG from the open one.
 *
 * The second turn's command lists ten pictures: eight are shown, and the "+2"
 * opens the preview at the ninth.
 *
 * The third turn read a file that is no longer there: it is drawn as a broken
 * picture and a press on it opens nothing. A picture deleted after it was drawn,
 * where nothing watches, becomes one when it is pressed.
 *
 * @covers tugdeck/src/components/tugways/cards/transcript-turn-strip.tsx
 * @covers tugdeck/src/components/tugways/cards/transcript-turn-strip.css
 * @covers tugdeck/src/components/tugways/cards/transcript-previews.ts
 * @covers tugdeck/src/components/tugways/cards/transcript-worked.ts
 */

import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { launchTugApp, note } from "./_harness";
import { sessionDeckShape, standUpSession } from "./find-probes";
import { blockOf, Teller, type Turn, WORKED, WORKED_FOLD } from "./grouped-turn-fixture";
import { overlayReady } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const SID = "at1060-A";
const CLIP_FIXTURE = path.join(import.meta.dir, "fixtures", "media", "clip.mp4");
const PNG_FIXTURE = path.join(import.meta.dir, "..", "..", "resources", "AppIcon-1024b.png");
const STRIP = '[data-slot="transcript-turn-strip"]';
const THUMB = `${STRIP} [data-slot="file-preview-thumbnail"]`;
const MORE = '[data-slot="transcript-turn-strip-more"]';
const LIGHTBOX = '[data-slot="preview-lightbox"]';
const ANSWER = "The clip opens on that frame.";
const SHEETS = Array.from({ length: 10 }, (_, at) => `sheet-${at + 1}.png`);

interface Reading {
  kinds: string[];
  /** The strip is the element the running turn showed. */
  same: boolean;
  sized: boolean;
  belowWorked: boolean;
  aboveAnswer: boolean;
  belowCall: boolean;
  callShown: boolean;
}

describe.skipIf(!SHOULD_RUN)("AT1060: a turn's pictures", () => {
  test(
    "stand above the answer with the work closed and open, and open on the one pressed",
    async () => {
      // The resolver answers with canonical paths, and the temp dir is a symlink.
      const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "at1060-")));
      const frame = path.join(dir, "frame.png");
      fs.copyFileSync(PNG_FIXTURE, frame);
      fs.copyFileSync(CLIP_FIXTURE, path.join(dir, "clip.mp4"));
      for (const sheet of SHEETS) fs.copyFileSync(PNG_FIXTURE, path.join(dir, sheet));
      const turn: Turn = {
        id: "t1",
        prompt: "Make the clip open on that frame",
        steps: [
          { id: "t1-read", tool: "Read", input: { file_path: frame }, output: "read\n" },
          { id: "t1-cut", tool: "Bash", input: { command: `cd ${dir} && ./render-clip frame.png -o clip.mp4` }, output: "done\n" },
          { say: ANSWER },
        ],
      };
      const sheets: Turn = {
        id: "t2",
        prompt: "Render the sheets",
        steps: [
          { id: "t2-render", tool: "Bash", input: { command: "./render-sheets" }, output: SHEETS.map((name) => `wrote ${dir}/${name}\n`).join("") },
          { say: "Ten sheets are drawn." },
        ],
      };

      const lost: Turn = {
        id: "t3",
        prompt: "Look at the old one",
        steps: [
          { id: "t3-lost", tool: "Read", input: { file_path: path.join(dir, "lost.png") }, output: "read\n" },
          { id: "t3-late", tool: "Read", input: { file_path: path.join(dir, "late.png") }, output: "read\n" },
          { say: "That is the old one." },
        ],
      };
      fs.copyFileSync(PNG_FIXTURE, path.join(dir, "late.png"));

      const app = await launchTugApp({ testName: "at1060-turn-picture-strip", transcriptView: "condensed" });
      try {
        await standUpSession(app, "A", SID, sessionDeckShape(["A"], { width: 900, height: 900 }));
        const card = app.body("A");
        const overlay = await overlayReady(app);
        const until = (probe: string): Promise<unknown> => card.waitForCondition<boolean>(probe, { timeoutMs: 12_000 });
        const thumbs = (count: number): Promise<unknown> =>
          until(`document.querySelectorAll(${JSON.stringify(THUMB)}).length === ${count}`);
        const read = (): Promise<Reading> =>
          card.evalJS<Reading>(`(function () {
            const strip = document.querySelector(${JSON.stringify(STRIP)});
            const tiles = Array.from(strip.querySelectorAll('[data-slot="file-preview-thumbnail"]'));
            const box = strip.getBoundingClientRect();
            const worked = document.querySelector(${JSON.stringify(WORKED)});
            const call = document.querySelector(${JSON.stringify(blockOf("t1-cut"))});
            const answer = Array.from(document.querySelectorAll(".tug-markdown-block")).find((el) => el.textContent.includes(${JSON.stringify(ANSWER)}));
            const shown = call !== null && call.checkVisibility();
            return {
              kinds: tiles.map((tile) => tile.getAttribute("data-kind")),
              same: strip === window.__at1060,
              sized: tiles.every((tile) => tile.getBoundingClientRect().width > 40 && tile.getBoundingClientRect().height > 40),
              belowWorked: worked !== null && worked.getBoundingClientRect().bottom <= box.top,
              aboveAnswer: answer !== undefined && box.bottom <= answer.getBoundingClientRect().top,
              belowCall: shown && call.getBoundingClientRect().bottom <= box.top,
              callShown: shown,
            };
          })()`);
        /** Press `selector` and say what the preview opened on. */
        const opens = async (selector: string): Promise<{ title: string; kind: string }> => {
          await card.evalJS(`(document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: "center" }), true)`);
          await Bun.sleep(300);
          await card.nativeClickAtElement(selector);
          await overlay.waitForCondition<boolean>(`document.querySelector('${LIGHTBOX}') !== null`, { timeoutMs: 15_000 });
          const opened = await overlay.evalJS<{ title: string; kind: string }>(`({
            title: document.querySelector('${LIGHTBOX} .preview-lightbox__title').textContent,
            kind: document.querySelector('${LIGHTBOX} [data-slot="preview-lightbox__image-area"]').getAttribute("data-kind"),
          })`);
          await app.nativeKey("Escape");
          await overlay.waitForCondition<boolean>(
            `document.querySelector('${LIGHTBOX}') === null && document.documentElement.getAttribute("data-overlay-claim-state") !== "all"`,
            { timeoutMs: 10_000 },
          );
          return opened;
        };

        // ── The turn runs: each file joins as its call ends ────────────────
        const teller = new Teller(app, "A", SID);
        await teller.open(turn);
        await teller.steps(turn, 0, 1);
        await thumbs(1);
        await card.evalJS(`(window.__at1060 = document.querySelector(${JSON.stringify(STRIP)}), true)`);
        await teller.steps(turn, 1, 2);
        await thumbs(2);
        const running = await read();

        // ── It ends, and the next prompt condenses its work ───────────────────
        await teller.steps(turn, 2);
        await teller.end(turn);
        await until(
          `document.querySelector('[data-slot="session-z1b-end-state"]') !== null && document.body.textContent.includes(${JSON.stringify(ANSWER)})`,
        );
        const ended = await read();
        await teller.open(sheets);
        await until(`document.querySelector(${JSON.stringify(WORKED)}) !== null`);
        await Bun.sleep(500);
        const condensed = await read();
        note("at1060 condensed shot", (await card.screenshot()).path);
        const fromCondensed = await opens(`${THUMB}[data-kind="video"]`);

        // ── The work is opened ────────────────────────────────────────────
        await card.nativeClickAtElement(`${WORKED} ${WORKED_FOLD}`);
        await until(`document.querySelector(${JSON.stringify(blockOf("t1-cut"))}).checkVisibility()`);
        await Bun.sleep(500);
        const open = await read();
        note("at1060 open shot", (await card.screenshot()).path);
        const fromOpen = await opens(`${THUMB}[data-kind="image"]`);

        // ── Ten pictures, eight shown ─────────────────────────────────────
        await teller.steps(sheets);
        await teller.end(sheets);
        await until(`document.querySelector(${JSON.stringify(MORE)}) !== null`);
        await Bun.sleep(700);
        const more = await card.evalJS<{ text: string; shown: number }>(`(function () {
          const more = document.querySelector(${JSON.stringify(MORE)});
          return { text: more.textContent, shown: more.parentElement.querySelectorAll('[data-slot="file-preview-thumbnail"]').length };
        })()`);
        note("at1060 ten shot", (await card.screenshot()).path);
        const fromMore = await opens(MORE);

        // ── A file that is gone, and one that goes ────────────────────────
        await teller.open(lost);
        await teller.steps(lost);
        await teller.end(lost);
        const tileOf = (id: string): string => `${STRIP} [data-preview-key="${id}"]`;
        const broken = (id: string): string => `${tileOf(id)}[data-status="gone"]`;
        await until(
          `document.querySelector(${JSON.stringify(broken("t3-lost"))}) !== null && document.querySelector(${JSON.stringify(`${tileOf("t3-late")} img`)}) !== null`,
        );
        const lostTile = await card.evalJS<{ img: boolean; title: string; disabled: string }>(`(function () {
          const tile = document.querySelector(${JSON.stringify(broken("t3-lost"))});
          tile.scrollIntoView({ block: "center" });
          return { img: tile.querySelector("img") !== null, title: tile.title, disabled: tile.getAttribute("aria-disabled") };
        })()`);
        await Bun.sleep(300);
        note("at1060 gone shot", (await card.screenshot()).path);
        await card.nativeClickAtElement(broken("t3-lost"));
        await Bun.sleep(700);
        const lostOpened = await overlay.evalJS<boolean>(`document.querySelector('${LIGHTBOX}') !== null`);
        fs.rmSync(path.join(dir, "late.png"));
        await opens(tileOf("t3-late"));
        await until(`document.querySelector(${JSON.stringify(broken("t3-late"))}) !== null`);
        note("at1060 readings", JSON.stringify({ running, ended, condensed, open, fromCondensed, fromOpen, more, fromMore }));

        expect(running.kinds, "both files join while the turn runs").toEqual(["image", "video"]);
        expect(running.belowCall, "the running strip stands under the work so far").toBe(true);
        const stands = { kinds: ["image", "video"], same: true, sized: true, belowWorked: true, aboveAnswer: true };
        expect(ended, "both stand when the turn has ended").toEqual({ ...stands, belowWorked: false, callShown: true, belowCall: true });
        expect(condensed, "both stand while the work is condensed").toEqual({ ...stands, callShown: false, belowCall: false });
        expect(open, "and while it is open").toEqual({ ...stands, callShown: true, belowCall: true });
        expect(fromCondensed, "the video's press opens the video").toEqual({ title: "clip.mp4", kind: "video" });
        expect(fromOpen, "the picture's press opens the picture").toEqual({ title: "frame.png", kind: "image" });
        expect(more, "past eight the rest are a count").toEqual({ text: "+2", shown: 8 });
        expect(fromMore, "which opens at the ninth").toEqual({ title: "sheet-9.png", kind: "image" });
        expect(lostTile, "a file that is gone is a broken picture").toEqual({
          img: false,
          title: "lost.png is no longer on disk",
          disabled: "true",
        });
        expect(lostOpened, "and a press on it opens nothing").toBe(false);
      } finally {
        await app.close();
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
    TEST_TIMEOUT_MS,
  );
});
