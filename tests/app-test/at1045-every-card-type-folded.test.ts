/**
 * at1045-every-card-type-folded.test.ts — every content card type, folded,
 * says something about what it holds and offers nothing to press.
 *
 * The types are the running app's registry, so a card type added later is in
 * this test the day it is registered: with no fixture here it fails by name.
 * Each is folded and read at the slim content width and again at the wide one.
 * About has one size and keeps it.
 *
 *   1. No control is painted in the band and nothing in it takes the keyboard.
 *      A Diff's file rows and hunk headings are buttons, and are what the
 *      diff holds, so they stand.
 *   2. No scrollbar thumb is painted.
 *   3. The band holds words that stand whole in it, or a picture.
 *
 * Out of the reading: rails, which do not fold; a type that owns its folded
 * form, which is the Session card, with tests of its own; and the types only a
 * maker sees, by family and by the names `isMakerOnly` holds.
 *
 * @covers tugdeck/src/card-kinds.ts
 * @covers tugdeck/src/lib/folded-body.ts
 * @covers tugdeck/src/components/chrome/card-folded-face.tsx
 * @covers tugdeck/src/components/chrome/card-folded-face.css
 * @covers tugdeck/src/components/tugways/cards/commit-card.css
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { launchTugApp, note } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
import { mkTempTugbank, rmTempTugbank, seedTugbankForLaunch } from "./_harness/tugbank-helpers";
import {
  gitRetry,
  makeArcScratchRepo,
  rmArcScratchRepo,
  rmScratchSession,
  seedScratchSession,
  tugtool,
  type ArcScratchRepo,
} from "./arc-fixture";
import { greyPng } from "./fixtures/png";
import { restoreSettled } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const READY_MS = 15_000;
const READ_MS = 6000;

const SID = "a7c0d1ea-0000-4000-8000-000000001045";
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

/** The families only a maker's app registers. */
const MAKER_FAMILIES = ["maker", "mockup"];
/** Card types of the standard family that are a maker's all the same: the sample card, and the harness's own. */
const isMakerOnly = (componentId: string): boolean => componentId === "hello" || componentId.startsWith("fixture-");

interface Fixture {
  /** The card type, when the fixture's own name is not it. */
  type?: string;
  /** The card's saved content. `sha` is a commit with a subject alone, `told` one with a message under it. */
  content?: (repo: string, sha: string, told: string) => unknown;
  /** True once the card shows what it holds, not that it is reading it. */
  ready: string;
  /** The one size of a card that has only one. */
  size?: { width: number; height: number };
}

const present = (selector: string): string => `document.querySelector(${JSON.stringify(selector)}) !== null`;

const FIXTURES: Record<string, Fixture> = {
  about: { ready: present(".about-card-name"), size: { width: 320, height: 360 } },
  settings: { ready: present('[data-slot="card-folded-line-title"]') },
  keyboard: { ready: present('[data-slot="card-folded-line-title"]') },
  devtools: { ready: present('[data-slot="devlog-folded-message"]') },
  text: {
    content: (repo) => ({ path: join(repo, "notes.md"), anchor: { line: 1, ch: 0 }, scrollTop: 0 }),
    ready: `(document.querySelector(".cm-content")?.textContent ?? "").includes("line 1")`,
  },
  "file-view": {
    content: (repo) => ({ path: join(repo, "picture.png") }),
    ready: present('[data-tugx-image-status="loaded"]'),
  },
  diff: {
    content: (root, sha) => ({ descriptor: { kind: "commit", root, sha } }),
    ready: present('[data-testid="diff-file"]'),
  },
  commit: {
    content: (root, _, told) => ({ target: { root, sha: told.slice(0, 8) } }),
    ready: present('[data-slot="commit-card-message"]'),
  },
  "commit-no-message": {
    type: "commit",
    content: (root, sha) => ({ target: { root, sha: sha.slice(0, 8) } }),
    ready: `(document.querySelector(".commit-card-body")?.textContent ?? "").includes("notes.md")`,
  },
  help: { content: () => ({ doc: "features" }), ready: present('[data-slot="help-card"] h1') },
  cycles: { ready: present('[data-slot="cycles-card-cycle"] button.cycle-map-tile') },
};
const CARDS = Object.keys(FIXTURES);
const typeOf = (id: string): string => FIXTURES[id]!.type ?? id;

let scratch: ArcScratchRepo | null = null;
let sha = "";
let told = "";
let sessionDir = "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  const lines = Array.from({ length: 80 }, (_, i) => `line ${i + 1}\n`).join("");
  scratch = makeArcScratchRepo({
    prefix: "at1045",
    checkout: CHECKOUT,
    files: { "notes.md": lines, "briefs/one.md": "# One\n\nWork.\n", "briefs/two.md": "# Two\n\nWork.\n" },
  });
  const { repo, cli } = scratch;
  sha = gitRetry(repo, "rev-parse", "HEAD").trim();
  gitRetry(repo, "commit", "--allow-empty", "-m", "Say why", "-m", "The reason runs to a line of its own.");
  told = gitRetry(repo, "rev-parse", "HEAD").trim();
  writeFileSync(join(repo, "picture.png"), Buffer.from(greyPng(640, 400).split(",")[1]!, "base64"));
  sessionDir = seedScratchSession(repo, SID);
  const run = (args: string[], stdin?: string): string =>
    tugtool(args, { cwd: repo, binaryRoot: cli.binaryRoot, env: cli.env, stdin }).trim();
  const sketch = run(["sketch", "record"], "# Sketch\n\nTwo pieces of work.\n").split(/\s+/)[1] ?? "";
  const cycle = run(["cycle", "create", "--name", "Folded"]);
  run(["cycle", "add-sketch", cycle, sketch]);
  run(["cycle", "add-entry", cycle, "--brief", "briefs/one.md", "--from", "A"]);
  run(["cycle", "add-entry", cycle, "--brief", "briefs/two.md", "--from", "A", "--wait", "1"]);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(sessionDir);
});

/** A Session card, whose session opens the project, and the cards under test, in two columns. */
function deck() {
  const base = sessionCardShape({ width: 675, height: 520 });
  const at = (i: number) => ({ x: 20 + (i % 2) * 700, y: 20 + Math.floor(i / 2) * 160 });
  return {
    ...base,
    cards: [...base.cards, ...CARDS.map((id) => ({ id, componentId: typeOf(id), title: id, closable: true }))],
    panes: [
      { ...base.panes[0]!, position: at(0) },
      ...CARDS.map((id, i) => ({
        id: `p-${id}`,
        position: at(i + 1),
        size: FIXTURES[id]!.size ?? { width: 675, height: 620 },
        cardIds: [id],
        activeCardId: id,
        title: "",
        acceptsFamilies: ["standard"],
      })),
    ],
  };
}

interface Reading {
  width: number;
  /** Controls painted in the band. */
  controls: string[];
  /** What in the band the keyboard could still reach. */
  live: string[];
  /** Scrollers in the band with a painted thumb. */
  bars: string[];
  /** The words that stand whole in the band. */
  words: string;
  pictures: number;
}

const READ = `(() => {
  const host = document.querySelector("[data-card-host]");
  const band = document.querySelector(".tug-pane-content").getBoundingClientRect();
  const meets = (r) => r.width > 0.5 && r.height > 0.5 &&
    r.left < band.right - 0.6 && r.right > band.left + 0.6 && r.top < band.bottom - 0.6 && r.bottom > band.top + 0.6;
  const whole = (r) => r.width > 0.5 && r.height > 0.5 &&
    r.left >= band.left - 0.6 && r.right <= band.right + 0.6 && r.top >= band.top - 0.6 && r.bottom <= band.bottom + 0.6;
  const seen = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  const painted = Array.from(host.querySelectorAll("*")).filter((el) => seen(el) && meets(el.getBoundingClientRect()));
  const name = (el) => (el.tagName.toLowerCase() + " " + (el.getAttribute("class") ?? "") + " " + (el.textContent ?? "").trim()).slice(0, 90);
  const CONTROL = 'button, input, select, textarea, video[controls], [role="button"], [role="tab"], [role="radio"], [role="switch"], [role="checkbox"], [role="combobox"], [role="slider"]';
  const words = [];
  const walk = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node !== null; node = walk.nextNode()) {
    if (node.textContent.trim() === "" || !seen(node.parentElement)) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    if (Array.from(range.getClientRects()).some(whole)) words.push(node.textContent.trim());
  }
  return {
    width: Math.round(band.width),
    controls: painted.filter((el) => el.matches(CONTROL) && !el.matches(".diff-document-files .tug-accordion-trigger, .tugx-diff-hunk-header")).map(name),
    live: painted.filter((el) => el.matches(CONTROL + ', a[href], [tabindex], [contenteditable="true"]') && el.closest("[inert]") === null).map(name),
    bars: painted.filter((el) => {
      const style = getComputedStyle(el);
      const scrolls = (overflow, inner, outer) => (overflow === "auto" || overflow === "scroll") && inner > outer + 1;
      return (scrolls(style.overflowY, el.scrollHeight, el.clientHeight) || scrolls(style.overflowX, el.scrollWidth, el.clientWidth)) &&
        getComputedStyle(el, "::-webkit-scrollbar-thumb").backgroundColor !== "rgba(0, 0, 0, 0)";
    }).map(name),
    words: words.join(" | ").slice(0, 200),
    pictures: painted.filter((el) => el.matches("img, canvas")).length,
  };
})()`;

/** What is wrong with a folded card, in words, or nothing. */
function faults(id: string, at: string, read: Reading): string[] {
  const who = `${id} at ${at}`;
  return [
    ...read.controls.map((el) => `${who} shows a control: ${el}`),
    ...read.live.map((el) => `${who} leaves a live element: ${el}`),
    ...read.bars.map((el) => `${who} draws a scrollbar: ${el}`),
    ...(read.words === "" && read.pictures === 0 ? [`${who} has an empty band`] : []),
  ];
}

describe.skipIf(!SHOULD_RUN)("AT1045: every content card type, folded", () => {
  test(
    "each says something, shows no control and draws no scrollbar, slim and wide",
    async () => {
      const { repo, dataRoot } = scratch!;
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at1045-every-card-type-folded",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: dataRoot },
      });
      try {
        // card-dom: shell — the registry is the page's own, and every page's is the same.
        const types = await app.evalJS<
          { componentId: string; family: string; layoutRole: string; ownsFoldedForm: boolean }[]
        >(`window.__tug.getCardTypes()`);
        const shipped = types
          .filter((one) => one.layoutRole === "content" && !one.ownsFoldedForm)
          .filter((one) => !MAKER_FAMILIES.includes(one.family) && !isMakerOnly(one.componentId))
          .map((one) => one.componentId);
        expect(shipped.filter((type) => !CARDS.some((id) => typeOf(id) === type)), "card types with no fixture in this test").toEqual([]);
        expect(CARDS.filter((id) => !shipped.includes(typeOf(id))), "fixtures for card types that are gone").toEqual([]);

        await app.seedDeckState({
          state: deck(),
          cardStates: Object.fromEntries(
            CARDS.flatMap((id) => {
              const content = FIXTURES[id]!.content?.(repo, sha, told);
              return content === undefined ? [] : [[id, { content }]];
            }),
          ),
          focusCardId: "A",
        } as Parameters<typeof app.seedDeckState>[0]);
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: READY_MS },
        );
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: repo });
        await app.awaitEngineReady("A", { timeoutMs: READY_MS });
        await restoreSettled(app, "A");
        // card-dom: shell
        await app.evalJS<null>(`(window.tugDevLog.warn("at1045", "a line for the log"), null)`);
        await Promise.all(CARDS.map((id) => app.body(id).waitForCondition<boolean>(FIXTURES[id]!.ready, { timeoutMs: READY_MS })));

        for (const cardId of ["A", ...CARDS]) {
          await app.evalJS(`(window.__tug.dispatchControlAction("set-card-folded",${JSON.stringify({ cardId, folded: true })}), null)`);
        }
        const wrong: string[] = [];
        const readAll = async (at: string, stands: (width: number) => boolean): Promise<void> => {
          for (const id of CARDS) {
            const body = app.body(id);
            const fixed = FIXTURES[id]!.size !== undefined;
            await body.waitForCondition<boolean>(
              `document.querySelector("[data-card-host]").getAttribute("data-card-fold") === "settled" &&
               document.querySelector(".tug-pane-content").clientHeight < 120`,
              { timeoutMs: READ_MS },
            );
            if (!fixed) {
              await body.waitForCondition<boolean>(
                `(${stands.toString()})(document.querySelector(".tug-pane-content").clientWidth)`,
                { timeoutMs: READ_MS },
              );
            }
            const read = await body.evalJS<Reading>(READ);
            note(`at1045 ${id} ${at}`, JSON.stringify(read));
            wrong.push(...faults(id, at, read));
          }
        };
        await readAll("slim", (width) => width < 700);
        const cardIds = CARDS.filter((id) => FIXTURES[id]!.size === undefined);
        // card-dom: shell — a card's width is the deck's to set.
        await app.evalJS(
          `(window.__tug.dispatchControlAction("set-card-width",${JSON.stringify({ cardIds, preset: "wide" })}), null)`,
        );
        await readAll("wide", (width) => width > 1100);
        expect(wrong).toEqual([]);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
