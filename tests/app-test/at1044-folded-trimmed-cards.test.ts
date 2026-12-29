/**
 * at1044-folded-trimmed-cards.test.ts — folded, Diff, About and Help keep
 * their own body and drop the parts of it the band has no room for.
 *
 * Asserted with each folded:
 *
 *   1. Diff's toolbar is out of layout, and the band's first line is a file
 *      row, standing whole inside it.
 *   2. About shows its name and its version, both whole, and nothing else.
 *   3. Help's open find bar is out of layout and the document's heading leads
 *      the band. ⌘F opens the card, and the same bar comes back with its query
 *      and the caret in its field. With no bar up, ⌘F opens the card and
 *      raises one.
 *   4. The unfold brings back what the fold took away.
 *
 * The Diff card is held at its narrowest width.
 *
 * @covers tugdeck/src/components/tugways/cards/diff-card.css
 * @covers tugdeck/src/components/tugways/cards/about-card.css
 * @covers tugdeck/src/components/tugways/cards/help-card.css
 * @covers tugdeck/src/components/tugways/cards/help-card.tsx
 * @covers tugdeck/src/lib/card-fold.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

import { launchTugApp, note } from "./_harness";
import { makeArcScratchRepo, rmArcScratchRepo, type ArcScratchRepo } from "./arc-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const READ_MS = 6000;

const CARDS = [
  { id: "diff", title: "Diff", width: 480, height: 600 },
  { id: "about", title: "", width: 320, height: 360 },
  { id: "help", title: "Help", width: 800, height: 600 },
] as const;
type Card = (typeof CARDS)[number]["id"];

const BAR = '[data-slot="help-card-find-bar"]';
const INPUT = `${BAR} [data-testid="help-card-find-input"] .cm-content`;

let scratch: ArcScratchRepo | null = null;
let sha = "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    checkout: resolve(import.meta.dir, "..", ".."),
    prefix: "at1044",
    files: { "alpha.txt": "one\n", "beta.txt": "two\n" },
  });
  sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: scratch.repo }).toString().trim();
});
afterAll(() => rmArcScratchRepo(scratch));

function deck() {
  return {
    cards: CARDS.map(({ id, title }) => ({ id, componentId: id, title, closable: true })),
    panes: CARDS.map(({ id, width, height }, i) => ({
      id: `p-${id}`,
      position: { x: 20 + i * 40, y: 20 + i * 160 },
      size: { width, height },
      cardIds: [id],
      activeCardId: id,
      title: "",
      acceptsFamilies: ["standard"],
    })),
    activePaneId: "p-help",
    hasFocus: true,
  };
}

/** What of `selectors` has a box, and which of those stand whole in the band. */
function readBoxes(selectors: Record<string, string>): string {
  return `(() => {
    const band = document.querySelector(".tug-pane-content").getBoundingClientRect();
    const out = {};
    for (const [name, selector] of Object.entries(${JSON.stringify(selectors)})) {
      const el = document.querySelector(selector);
      const r = el === null ? null : el.getBoundingClientRect();
      out[name] = r === null || r.height === 0 ? "gone"
        : r.top >= band.top - 0.6 && r.bottom <= band.bottom + 0.6 && r.left >= band.left - 0.6 && r.right <= band.right + 0.6
        ? "whole" : "cut";
    }
    return out;
  })()`;
}

describe.skipIf(!SHOULD_RUN)("AT1044: folded Diff, About and Help", () => {
  test(
    "each drops what the band has no room for, and Find opens a folded Help card",
    async () => {
      const app = await launchTugApp({ testName: "at1044-folded-trimmed-cards" });
      try {
        await app.seedDeckState({
          state: deck(),
          cardStates: {
            diff: { content: { descriptor: { kind: "commit", root: scratch!.repo, sha } } },
            help: { content: { doc: "features" } },
          },
          focusCardId: "help",
        } as Parameters<typeof app.seedDeckState>[0]);

        const landed = (id: Card, folded: boolean): Promise<unknown> =>
          app.body(id).waitForCondition<boolean>(
            `document.querySelector("[data-card-host]")?.getAttribute("data-card-fold") === ${folded ? '"settled"' : "null"} &&
             (document.querySelector(".tug-pane-content").clientHeight < 120) === ${folded}`,
            { timeoutMs: READ_MS },
          );
        const setFolded = async (id: Card, folded: boolean): Promise<void> => {
          await app.evalJS(
            `(window.__tug.dispatchControlAction("set-card-folded",{cardId:${JSON.stringify(id)},folded:${folded}}), null)`,
          );
          await landed(id, folded);
        };
        const boxes = async (id: Card, selectors: Record<string, string>): Promise<Record<string, string>> => {
          const read = await app.body(id).evalJS<Record<string, string>>(readBoxes(selectors));
          note(`at1044 ${id}`, JSON.stringify(read));
          return read;
        };

        // ── Diff ──
        const diff = { toolbar: ".diff-document-header", row: ".diff-document-file-trigger" };
        await app.body("diff").waitForCondition<boolean>(
          `document.querySelectorAll('[data-testid="diff-file"]').length >= 2`,
          { timeoutMs: 15_000 },
        );
        await setFolded("diff", true);
        expect(await boxes("diff", diff), "folded: file rows, no toolbar").toEqual({ toolbar: "gone", row: "whole" });
        await setFolded("diff", false);
        expect((await boxes("diff", diff)).toolbar, "unfolded: the toolbar is back").toBe("whole");

        // ── About ──
        const about = {
          icon: ".about-card-icon, .about-card-icon-image",
          name: ".about-card-name",
          version: ".about-card-version",
          detail: ".about-card-detail",
          copyright: ".about-card-copyright",
        };
        const all = (state: string) => ({ icon: state, name: "whole", version: "whole", detail: state, copyright: state });
        await app.body("about").waitForCondition<boolean>(`document.querySelector(".about-card") !== null`, { timeoutMs: READ_MS });
        await setFolded("about", true);
        expect(await boxes("about", about), "folded: the name and the version").toEqual(all("gone"));
        await setFolded("about", false);
        expect(await boxes("about", about), "unfolded: all of it").toEqual(all("whole"));

        // ── Help ──
        const help = { bar: BAR, heading: '[data-slot="help-card"] h1' };
        const caretInBar = (query: string): Promise<unknown> =>
          app.body("help").waitForCondition<boolean>(
            `(() => { const i = document.querySelector(${JSON.stringify(INPUT)});
              return i !== null && i.contains(document.activeElement) && i.getBoundingClientRect().height > 0 &&
                (${JSON.stringify(query)} === "" || i.textContent === ${JSON.stringify(query)}); })()`,
            { timeoutMs: READ_MS },
          );
        await app.body("help").waitForCondition<boolean>(`document.querySelector('[data-slot="help-card"] h1') !== null`, {
          timeoutMs: 10_000,
        });
        await app.body("help").nativeClickAtElement('[data-slot="help-card"] h1');

        await setFolded("help", true);
        await app.nativeKey("f", ["cmd"]);
        await landed("help", false);
        await caretInBar("");
        await app.nativeType("Tug");
        await caretInBar("Tug");

        await setFolded("help", true);
        expect(await boxes("help", help), "folded: the document, no find bar").toEqual({ bar: "gone", heading: "whole" });
        await app.nativeKey("f", ["cmd"]);
        await landed("help", false);
        await caretInBar("Tug");
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
