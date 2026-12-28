/**
 * AT1031: a checklist opened and worked, on the full-size Cycles & Arcs card,
 * the sidebar card and the Session card's shade.
 *
 * The fixture is a real cycle written through `tugtool`: an ordered list that
 * waits on an arc, and a second arc that waits on the list.
 *
 *   1. On the full-size card the list opens to its two items while it waits.
 *      Only the first checkbox is live, and there is no Start.
 *   2. Words typed in the field are added with Return, which empties it and
 *      keeps the keyboard.
 *   3. Checking the first item makes the second live, and unchecking it puts
 *      it back.
 *   4. An item is dropped and put back, and in any order every open item is
 *      live.
 *   5. The sidebar card and the shade open it to the same body. The card's
 *      line says the list's name; the shade's line has no title, so its body
 *      says it. An item checked on the shade is checked on every surface.
 *   6. A sketch recorded for an item settles it and is named on it.
 *   7. Make a sketch opens a new Session card with the item's words in its
 *      composer, unsent, and settles nothing.
 *
 * @covers tugdeck/src/components/tugways/cycle-surface/checklist-body.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/checklist-body.css
 * @covers tugdeck/src/components/tugways/cycle-surface/checklist-read.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/work-refusal.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-arc-line.tsx
 * @covers tugdeck/src/components/arcs/cycles-card-detail.tsx
 * @covers tugdeck/src/lib/work-press.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { launchTugApp, note, type BodyApp } from "./_harness";
import { kindBody, waitForBodyReady } from "./_harness/card-reach";
import { sessionCardShape } from "./_harness/shapes";
import { mkTempTugbank, rmTempTugbank, seedTugbankForLaunch } from "./_harness/tugbank-helpers";
import {
  makeArcScratchRepo,
  rmArcScratchRepo,
  rmScratchSession,
  seedScratchSession,
  tugtool,
  type ArcScratchRepo,
} from "./arc-fixture";
import { seedShadePage } from "./cycle-shade-page-fixture";
import { restoreSettled } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000001031";
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
const NAME = "Before the beta";

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
let list = "";

const run = (args: string[], stdin?: string): string =>
  // As the card's session, which is how a session bound to no arc finds its
  // cycle on its shade.
  tugtool(args, {
    cwd: scratch?.repo ?? "",
    binaryRoot: scratch?.cli.binaryRoot,
    env: { ...scratch?.cli.env, TUG_SESSION_ID: SID },
    stdin,
  }).trim();

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at1031",
    checkout: CHECKOUT,
    files: {
      "briefs/one.md": "# A cache\n\nComes first.\n",
      "briefs/three.md": "# The beta\n\nWaits on the list.\n",
    },
  });
  fixtureDir = seedScratchSession(scratch.repo, SID);
  const sketch = run(["sketch", "record"], "# Sketch\n\nWhat the beta needs.\n").split(/\s+/)[1] ?? "";
  const cycle = run(["cycle", "create", "--name", "at1031"]);
  run(["cycle", "add-sketch", cycle, sketch]);
  run(["cycle", "add-entry", cycle, "--brief", "briefs/one.md", "--from", "A"]);
  const said = run(["checklist", "record", NAME, "--item", "Name the app", "--item", "Read offline", "--ordered", "--cycle", cycle, "--wait", "1", "--from", "A", "--json"]);
  list = /"id":\s*"([0-9a-f]{8})"/.exec(said)?.[1] ?? "";
  if (list === "") throw new Error(`no id in ${said}`);
  run(["cycle", "add-entry", cycle, "--brief", "briefs/three.md", "--wait", "2", "--from", "A"]);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

/** A Session card, whose session opens the project, and the cycles card beside it. */
function deck() {
  const base = sessionCardShape({ width: 460, height: 700 });
  return {
    ...base,
    cards: [...base.cards, { id: "B", componentId: "cycles", title: "Cycles & Arcs", closable: true }],
    panes: [
      ...base.panes,
      {
        id: "p2",
        position: { x: 740, y: 40 },
        size: { width: 700, height: 680 },
        cardIds: ["B"],
        activeCardId: "B",
        title: "",
        acceptsFamilies: ["standard"],
      },
    ],
  };
}

/** Where a surface draws the opened list. */
const ON_CARD = '[data-slot="cycles-card"] [data-slot="cycles-card-mark"]';
const ON_RAIL = '.arcs-section [data-slot="cycle-surface-asset"][data-asset="e2"]';
const ON_SHADE = '[data-card-id="A"] [data-slot="session-cycle-shade"]';

interface Item {
  words: string;
  state: string;
  checked: boolean;
  live: boolean;
  buttons: string[];
}

interface Opened {
  name: string | null;
  items: Item[];
  /** What the add field holds, and whether it has the keyboard. */
  draft: string | null;
  typing: boolean;
  order: string | null;
  verbs: string[];
  fits: boolean;
}

const readOf = (surface: string): string => `(() => {
  const root = document.querySelector('${surface}');
  const body = root?.querySelector('[data-slot="checklist-body"]');
  if (!body) return null;
  const right = body.getBoundingClientRect().right;
  const field = body.querySelector('[data-slot="checklist-add"] input');
  return {
    name: body.querySelector('[data-slot="checklist-name"]')?.textContent ?? null,
    items: Array.from(body.querySelectorAll('[data-slot="checklist-item"]')).map((el) => {
      const box = el.querySelector('[data-slot="tug-checkbox"]');
      return {
        words: el.querySelector(".checklist-body-words").textContent,
        state: el.dataset.state,
        checked: box.getAttribute("aria-checked") === "true",
        live: !box.disabled,
        buttons: Array.from(el.querySelectorAll("button[aria-label]"))
          .filter((b) => b !== box)
          .map((b) => b.getAttribute("aria-label")),
      };
    }),
    draft: field?.value ?? null,
    typing: field !== null && document.activeElement === field,
    order: body.querySelector('[data-slot="checklist-order"] [aria-checked="true"]')?.textContent ?? null,
    verbs: Array.from(root.querySelectorAll('[data-slot="cycle-arc-verbs"] button')).map((b) => b.textContent.trim()).filter((t) => t !== ""),
    fits: Array.from(body.querySelectorAll("*")).every((el) => el.getBoundingClientRect().right <= right + 1),
  };
})()`;

/** The opened list on `surface`, once `holds` is true of it as `s`. */
async function openedWhen(page: BodyApp, surface: string, holds: string): Promise<Opened> {
  await page.waitForCondition<boolean>(`(() => { const s = ${readOf(surface)}; return s !== null && (${holds}); })()`, {
    timeoutMs: 15_000,
  });
  return page.evalJS<Opened>(readOf(surface));
}

/** Wait until `selector` has stood in one place, wholly in view, for 200 ms: an opening slides into place. */
async function stillAt(page: BodyApp, selector: string): Promise<void> {
  await page.waitForCondition<boolean>(
    `(() => {
      const r = document.querySelector('${selector}')?.getBoundingClientRect();
      if (!r) return false;
      const at = r.left + "," + r.top;
      const was = window.__at1031Still;
      if (!was || was.at !== at) { window.__at1031Still = { at, since: performance.now() }; return false; }
      return performance.now() - was.since > 200 && r.top >= 0 && r.bottom <= innerHeight;
    })()`,
    { timeoutMs: 5_000 },
  );
}

const tileState = (n: number): string =>
  `document.querySelector('[data-slot="cycles-card"] .cycle-map-tile[data-key="e${n}"]')?.dataset.state`;

const boxOf = (surface: string, n: number): string =>
  `${surface} [data-item="${n}"] [data-slot="tug-checkbox"]`;

const open = (words: string, live: boolean): Item => ({
  words,
  state: "open",
  checked: false,
  live,
  buttons: [`Make a sketch of ${words}`, `Drop ${words}`],
});

/** Keep a picture of the page where the run's note says. */
async function picture(page: BodyApp, name: string): Promise<void> {
  const kept = join(tmpdir(), `at1031-${name}.png`);
  copyFileSync((await page.screenshot()).path, kept);
  note(`at1031 ${name}`, kept);
}

describe.skipIf(!SHOULD_RUN)("AT1031: an opened checklist", () => {
  test(
    "takes items, checks them, puts them back and hands one to a new session, the same on every surface",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      seedShadePage(tugbankPath, "cycle");
      const app = await launchTugApp({
        testName: "at1031-cycle-checklist-opened",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: deck(), focusCardId: "A" } as Parameters<typeof app.seedDeckState>[0]);
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: scratch?.repo ?? "" });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        await restoreSettled(app, "A");

        // ── 1. The full-size card ──────────────────────────────────────────
        const card = app.body("B");
        await card.waitForCondition<boolean>(`${tileState(2)} === "waiting"`, { timeoutMs: 15_000 });
        await card.nativeClickAtElement('[data-slot="cycles-card"] button[data-key="e2"]');
        const first = await openedWhen(card, ON_CARD, "s.items.length === 2");
        note("at1031 open", JSON.stringify(first));
        expect(first.name, "the title says it").toBeNull();
        expect(first.items).toEqual([open("Name the app", true), open("Read offline", false)]);
        expect(first.order).toBe("In order");
        expect(first.verbs, "given up with Drop, and never started").toEqual(["Drop"]);
        expect(first.fits).toBe(true);

        // ── 2. Add ─────────────────────────────────────────────────────────
        const FIELD = `${ON_CARD} [data-slot="checklist-add"] input`;
        await stillAt(card, FIELD);
        await card.nativeClickAtElement(FIELD);
        await openedWhen(card, ON_CARD, "s.typing");
        await card.nativeType("Write the notes");
        await openedWhen(card, ON_CARD, `s.draft === "Write the notes"`);
        await app.nativeKey("Return");
        const added = await openedWhen(card, ON_CARD, "s.items.length === 3");
        expect(added.items[2]).toEqual(open("Write the notes", false));
        expect(added.draft).toBe("");
        expect(added.typing, "another can be typed at once").toBe(true);

        // ── 3. Check, and put back by unchecking ───────────────────────────
        await card.click(boxOf(ON_CARD, 1));
        const checked = await openedWhen(card, ON_CARD, "s.items[0].checked");
        expect(checked.items[0]).toEqual({ words: "Name the app", state: "done", checked: true, live: true, buttons: [] });
        expect(checked.items.map((i) => i.live), "the next one is live").toEqual([true, true, false]);
        expect(await card.evalJS<string>(tileState(2)), "checked while the list waits").toBe("waiting");
        await card.click(boxOf(ON_CARD, 1));
        const back = await openedWhen(card, ON_CARD, `s.items[0].state === "open"`);
        expect(back.items.map((i) => i.live)).toEqual([true, false, false]);

        // ── 4. Drop, put back, and any order ───────────────────────────────
        await card.click(`${ON_CARD} button[aria-label="Drop Read offline"]`);
        const dropped = await openedWhen(card, ON_CARD, `s.items[1].state === "dropped"`);
        expect(dropped.items[1]).toEqual({
          words: "Read offlineDropped",
          state: "dropped",
          checked: false,
          live: false,
          buttons: ["Put back Read offline"],
        });
        await picture(card, "card");
        await card.click(`${ON_CARD} button[aria-label="Put back Read offline"]`);
        await openedWhen(card, ON_CARD, `s.items[1].state === "open"`);
        await card.click(`${ON_CARD} [data-slot="checklist-order"] [data-segment-value="any"]`);
        const any = await openedWhen(card, ON_CARD, `s.order === "Any order"`);
        expect(any.items.map((i) => i.live)).toEqual([true, true, true]);

        // ── 5. The sidebar card and the shade ──────────────────────────────
        await app.dispatchControlAction("toggle-arcs");
        const rail = kindBody(app, "dashes");
        const RAIL_TILE = '.arcs-section .cycle-map-tile[data-key="e2"]';
        await rail.waitForCondition<boolean>(`document.querySelector('${RAIL_TILE}') !== null`, { timeoutMs: 30_000 });
        await rail.click(RAIL_TILE);
        const onRail = await openedWhen(rail, ON_RAIL, "s.items.length === 3");
        note("at1031 rail", JSON.stringify(onRail));
        expect(onRail.name, "the line says it").toBeNull();
        expect(onRail.items).toEqual(any.items);
        expect(onRail.verbs).toEqual(["Drop"]);
        expect(onRail.fits).toBe(true);
        await stillAt(rail, `${ON_RAIL} [data-slot="checklist-add"] input`);
        await picture(rail, "rail");

        const shade = app.body("A");
        // The shade is mounted while it is down, so it is raised from the
        // card's own cell and seen to be up and still before anything in it
        // is pressed.
        await shade.click('[data-card-id="A"] [data-slot="status-cell"][data-priority="arc"]');
        const RAISED = `(() => {
          const el = document.querySelector('[data-card-id="A"] [data-slot="session-arc-shade"]');
          return el?.dataset.raised === "true" && el.getAnimations().length === 0 && getComputedStyle(el).transform === "none";
        })()`;
        await shade.waitForCondition<boolean>(RAISED, { timeoutMs: 15_000 });
        const SHADE_TILE = `${ON_SHADE} .cycle-map-tile[data-key="e2"]`;
        await shade.waitForCondition<boolean>(`document.querySelector('${SHADE_TILE}') !== null`, { timeoutMs: 15_000 });
        await shade.click(SHADE_TILE);
        const onShade = await openedWhen(shade, ON_SHADE, "s.items.length === 3");
        note("at1031 shade", JSON.stringify(onShade));
        expect(onShade.name).toBe(NAME);
        expect(onShade.items).toEqual(any.items);
        expect(onShade.verbs).toEqual(["Drop"]);
        expect(onShade.fits).toBe(true);
        await shade.click(boxOf(ON_SHADE, 3));
        for (const [page, surface] of [[shade, ON_SHADE], [rail, ON_RAIL], [card, ON_CARD]] as const) {
          await openedWhen(page, surface, "s.items[2].checked");
        }
        expect(await shade.evalJS<boolean>(RAISED), "the press leaves the shade up").toBe(true);
        await picture(shade, "shade");

        // ── 6. A sketch recorded for an item ───────────────────────────────
        const sketch = run(["sketch", "record", "--item", `${list}/2`], "# Reading offline\n\nToo big for a list.\n").split(/\s+/)[1] ?? "";
        const sketched = await openedWhen(card, ON_CARD, `s.items[1].state === "sketched"`);
        expect(sketched.items[1]).toEqual({
          words: `Read offlineNow sketch ${sketch}`,
          state: "sketched",
          checked: false,
          live: false,
          buttons: ["Put back Read offline"],
        });

        // ── 7. Make a sketch, in a new session ─────────────────────────────
        const before = (await app.bodies()).map((b) => b.cardId);
        await card.click(`${ON_CARD} button[aria-label="Make a sketch of Name the app"]`);
        let fresh: string | null = null;
        for (const until = Date.now() + 15_000; fresh === null && Date.now() < until; await Bun.sleep(50)) {
          fresh = (await app.bodies()).find((b) => b.componentId === "session" && !before.includes(b.cardId))?.cardId ?? null;
        }
        if (fresh === null) throw new Error("no new Session card opened");
        const theirs = await waitForBodyReady(app, fresh);
        const COMPOSER = `(document.querySelector('[data-card-id="${fresh}"] [data-slot="tug-text-editor"] .cm-content')?.textContent ?? "")`;
        await theirs.waitForCondition<boolean>(`${COMPOSER}.includes("Name the app")`, { timeoutMs: 30_000 });
        const prompt = await theirs.evalJS<string>(COMPOSER);
        note("at1031 prompt", prompt);
        expect(prompt.startsWith("Name the app")).toBe(true);
        expect(prompt).toContain(`${list}/1`);
        expect(
          await theirs.evalJS<number>(`document.querySelectorAll('[data-testid="session-card-transcript-user-body"]').length`),
          "nothing was sent",
        ).toBe(0);
        expect((await card.evalJS<Opened>(readOf(ON_CARD))).items[0]!.state, "the press settles nothing").toBe("open");
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
