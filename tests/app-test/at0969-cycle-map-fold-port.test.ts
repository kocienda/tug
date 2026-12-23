/**
 * at0969-cycle-map-fold-port.test.ts — a map too deep for its host folds
 * into bands, and a port on a later band acts for its entry's tile without
 * being a mark of its own. A reference to a sketch on an earlier band acts for
 * its seal the same way.
 *
 * The fixture is a real cycle written through `tugtool` under the card's
 * session: a sketch and sixty entries, each waiting on the one before, one of
 * them half way down from a second sketch that follows the first. So the
 * graph is sixty-one columns deep, folds on the Cycles &
 * Arcs card and on the Session card's shade alike, and on the card stands
 * taller than its map's cap, so the map, limited to its cap, scrolls. A
 * cycle's map shows whole until its height is limited (2026-12-20), so the
 * test limits it first, with the toggle on the map's grip.
 *
 * What only the rendered map can say, and so what is asserted here:
 *
 *   1. On the card the map is folded: more than one band, every entry one
 *      tile, a port on each later band, and an exit mark on each tile a
 *      later band waits on.
 *   2. Hovering a port lights the wire out of it, and leaving it puts the
 *      wire out.
 *   3. A press on a port, scrolled to the top of the map so its entry's tile
 *      is out of view, chooses that entry, as a press on the tile would, and
 *      brings the tile back into view.
 *   4. The band that seals the second sketch holds one reference to the first,
 *      a disc with its letter that is no stop; the first's one seal wears an
 *      exit mark; and a press on the reference raises that sketch's reading
 *      and brings its seal into view.
 *   5. On the shade, where every tile is a stop in the Cycle page's Tab walk,
 *      a port is none: Tab from the last tile of the first band goes
 *      straight to the first tile of the second, past the port that stands
 *      between them.
 *
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-layout.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-well.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-rail.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-mapped.tsx
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { launchTugApp, note } from "./_harness";
import { kindBody } from "./_harness/card-reach";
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

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000969";
const CYCLE_NAME = "at0969-cycle";
const COUNT = 60;
/** The one entry from the second sketch, bands below the first sketch's seal. */
const FROM_B = 30;
/** A port's number in the map's layout: its entry's, past this. */
const PORT = 100_000;

const SURFACE = `.arcs-section [data-slot="cycle-surface"]`;
const CARD_MAP = `${SURFACE} [data-slot="cycle-map"]`;
const SHADE_BODY = '[data-card-id="A"] [data-slot="session-cycle-shade"]';
const SHADE_MAP = `${SHADE_BODY} [data-slot="cycle-map"]`;
const SHADE_SEAL = `${SHADE_MAP} .cycle-map-seal[aria-label="Sketch A"]`;
const READING = '[data-slot="cycle-sketch-reading"]';
const portChip = (map: string, n: number): string =>
  `${map} [data-slot="cycle-map-port"][data-port="${n}"] .cycle-map-port-chip`;
const tileOf = (map: string, n: number): string => `${map} .cycle-map-tile[aria-label^="${n},"]`;

/** This checkout — the build under test, and never the tree a cycle is cut in. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({ prefix: "at0969", checkout: CHECKOUT });
  const cli = scratch.cli;
  const run = (args: string[], stdin?: string): string =>
    // As the card's session, so its shade finds the cycle.
    tugtool(args, { cwd: projectDir(), binaryRoot: cli.binaryRoot, env: { ...cli.env, TUG_SESSION_ID: SID }, stdin }).trim();

  mkdirSync(join(projectDir(), "briefs"), { recursive: true });
  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = run(["sketch", "record"], "Walk the chain.\n\nEach brief after the one before.\n");
  const second = run(["sketch", "record"], "Mend a link.\n\nOne brief half way down.\n");
  const cycleId = run(["cycle", "create", "--name", CYCLE_NAME]);
  run(["cycle", "add-sketch", cycleId, recorded.split(/\s+/)[1] ?? ""]);
  // A sketch added to a cycle that has one follows it.
  run(["cycle", "add-sketch", cycleId, second.split(/\s+/)[1] ?? ""]);
  for (let i = 1; i <= COUNT; i += 1) {
    writeFileSync(join(projectDir(), "briefs", `at0969-${i}.md`), `# Link ${i}\n\nOne link of the chain.\n`);
    run([
      "cycle",
      "add-entry",
      cycleId,
      "--brief",
      `briefs/at0969-${i}.md`,
      ...(i > 1 ? ["--wait", String(i - 1)] : []),
      "--from",
      i === FROM_B ? "B" : "A",
    ]);
  }
  fixtureDir = seedScratchSession(projectDir(), SID);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

/** The map's fold as drawn: its bands' tiles, its ports, its references to a sketch, and its exit marks. */
const foldOf = (map: string): string =>
  `(() => {
     const map = document.querySelector(${JSON.stringify(map)});
     const planes = Array.from(map.querySelectorAll(".cycle-map-plane:not(.cycle-map-shelf)"));
     const held = (p) => Array.from(p.querySelectorAll('[data-slot="cycle-map-port"]')).map((el) => el.getAttribute("data-port"));
     const exits = Array.from(map.querySelectorAll('[data-slot="cycle-map-exit"]'));
     return {
       bands: planes.map((p) => Array.from(p.querySelectorAll(".cycle-map-tile")).map((t) => parseInt(t.getAttribute("aria-label"), 10))),
       ports: planes.map((p) => held(p).filter((s) => /^\\d+$/.test(s)).map(Number)),
       refs: planes.map((p) => held(p).filter((s) => !/^\\d+$/.test(s))),
       seals: planes.map((p) => Array.from(p.querySelectorAll(".cycle-map-seal")).map((el) => el.getAttribute("aria-label"))),
       exits: exits.filter((el) => el.closest(".cycle-map-tile") !== null).map((el) => parseInt(el.closest(".cycle-map-tile").getAttribute("aria-label"), 10)),
       sketchExits: exits.filter((el) => el.closest(".cycle-map-seal") !== null).map((el) => el.closest(".cycle-map-seal").getAttribute("aria-label")),
       chips: Array.from(map.querySelectorAll('[data-slot="cycle-map-port"]')).filter((port) => /^\\d+$/.test(port.getAttribute("data-port"))).map((port) => {
         const el = port.querySelector(".cycle-map-port-chip");
         const tile = map.querySelector('.cycle-map-tile[data-key="e' + port.getAttribute("data-port") + '"]');
         return {
           tab: el.tabIndex,
           seated: el.hasAttribute("data-tug-focusable"),
           label: el.getAttribute("aria-label") ?? "",
           tile: tile?.getAttribute("aria-label") ?? "",
         };
       }),
     };
   })()`;

interface Fold {
  bands: number[][];
  ports: number[][];
  /** The letters each band refers to. */
  refs: string[][];
  seals: string[][];
  exits: number[];
  sketchExits: string[];
  chips: { tab: number; seated: boolean; label: string; tile: string }[];
}

describe.skipIf(!SHOULD_RUN)("AT0969: a folded map's port acts for its entry's tile and is no stop of its own", () => {
  test(
    "a port chooses its entry and brings the tile into view, lights its wire, and is passed over by Tab",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      // The Cycle page is the one that draws the shade's map.
      seedShadePage(tugbankPath, "cycle");
      const app = await launchTugApp({
        testName: "at0969-cycle-map-fold-port",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: sessionCardShape({ width: 700, height: 1000 }), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        // Spawning registers the scratch repo as a workspace, so its cycle reaches the card.
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 15000 });

        // ── 1. The card's map is folded, one tile per entry ───────────────
        await app.dispatchControlAction("toggle-arcs");
        const card = kindBody(app, "dashes");
        await card.waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(`${CARD_MAP} .cycle-map-tile`)}).length === ${COUNT}
             && document.querySelector(${JSON.stringify(`${CARD_MAP} .cycle-map-wire`)}) !== null`,
          { timeoutMs: 30000 },
        );
        const fold = await card.evalJS<Fold>(foldOf(CARD_MAP));
        note(`card fold: ${JSON.stringify(fold)}`);
        expect(fold.bands.length, "the chain folds into more than one band").toBeGreaterThan(1);
        expect(fold.bands.flat().sort((a, b) => a - b), "every entry is one tile").toEqual(
          Array.from({ length: COUNT }, (_, i) => i + 1),
        );
        expect(fold.ports[0], "the first band has no port").toEqual([]);
        fold.ports.slice(1).forEach((ports, i) => {
          // Each later band waits on the last link of the band above it.
          const above = fold.bands[i]!;
          expect(ports, `band ${i + 2}'s port stands for the last tile above it`).toEqual([above[above.length - 1]!]);
        });
        expect(fold.exits.sort((a, b) => a - b), "an exit mark under each tile a later band waits on").toEqual(
          fold.ports.flat().sort((a, b) => a - b),
        );
        expect(fold.chips.every((c) => c.tab === -1 && !c.seated), "no port takes a stop").toBe(true);
        expect(fold.chips.map((c) => c.label), "each port names its entry as its tile does").toEqual(fold.chips.map((c) => `Waits on ${c.tile}`));

        // ── 2. Hovering a port lights its wire ────────────────────────────
        // The second band's port: a port that far up can be scrolled to the map's top.
        const k = fold.ports[1]![0]!;
        const hot = (over: boolean): string =>
          `(() => {
             const chip = document.querySelector(${JSON.stringify(portChip(CARD_MAP, k))});
             chip.dispatchEvent(new PointerEvent(${JSON.stringify(over ? "pointerover" : "pointerout")}, { bubbles: true, relatedTarget: ${over ? "null" : "document.body"} }));
             const wires = Array.from(document.querySelectorAll(${JSON.stringify(`${CARD_MAP} .cycle-map-wire`)}));
             return wires.filter((w) => w.hasAttribute("data-hot")).map((w) => w.getAttribute("data-from") ?? "");
           })()`;
        const lit = await card.evalJS<string[]>(hot(true));
        note(`lit by port ${k}: ${JSON.stringify(lit)}`);
        expect(lit, "hovering the port lights the wire out of it alone").toEqual([String(PORT + k)]);
        expect(await card.evalJS<string[]>(hot(false)), "leaving it puts the wire out").toEqual([]);

        // ── 3. A press on the port chooses its entry and shows its tile ────
        // The map shows whole by default; limited to its cap it scrolls.
        const WELL = `${SURFACE} [data-slot="cycle-map-well"]`;
        await card.click(`${WELL} [data-slot="cycle-map-well-whole"]`);
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(WELL)})?.dataset.height === undefined`,
          { timeoutMs: 10000 },
        );
        const placed = await card.evalJS<{ scrolled: boolean; hidden: boolean; tall: number }>(
          `(() => {
             const chip = document.querySelector(${JSON.stringify(portChip(CARD_MAP, k))});
             let scroller = null;
             for (let p = chip.parentElement; p !== null; p = p.parentElement) {
               const s = getComputedStyle(p).overflowY;
               if ((s === "auto" || s === "scroll") && p.scrollHeight > p.clientHeight + 1) { scroller = p; break; }
             }
             const tall = document.querySelector(${JSON.stringify(CARD_MAP)}).scrollHeight;
             if (scroller === null) return { scrolled: false, hidden: false, tall };
             scroller.scrollTop += chip.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 2;
             window.__at0969Scroller = scroller;
             const tile = document.querySelector(${JSON.stringify(tileOf(CARD_MAP, k))}).getBoundingClientRect();
             return { scrolled: true, hidden: tile.bottom <= scroller.getBoundingClientRect().top + 0.5, tall };
           })()`,
        );
        note(`placed: ${JSON.stringify(placed)}`);
        expect(placed.scrolled, "the folded map scrolls in its host").toBe(true);
        expect(placed.hidden, "with the port at the top, its entry's tile is out of view").toBe(true);
        await card.click(portChip(CARD_MAP, k));
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(`${tileOf(CARD_MAP, k)}[data-chosen]`)}) !== null`,
          { timeoutMs: 8000 },
        );
        const shown = await card.evalJS<{ inside: boolean; chosen: string[] }>(
          `(() => {
             const box = window.__at0969Scroller.getBoundingClientRect();
             const tile = document.querySelector(${JSON.stringify(tileOf(CARD_MAP, k))}).getBoundingClientRect();
             return {
               inside: tile.top >= box.top - 0.5 && tile.bottom <= box.bottom + 0.5,
               chosen: Array.from(document.querySelectorAll(${JSON.stringify(`${CARD_MAP} .cycle-map-tile[data-chosen]`)})).map((t) => t.getAttribute("data-key") ?? ""),
             };
           })()`,
        );
        note(`after the press: ${JSON.stringify(shown)}`);
        expect(shown.chosen, "the press chose the port's entry").toContain(`e${k}`);
        expect(shown.inside, "and brought its tile into view").toBe(true);

        // ── 4. The second sketch's band refers to the first, once ─────────
        const at = fold.bands.findIndex((band) => band.includes(FROM_B));
        expect(at, "the second sketch is sealed bands below the first").toBeGreaterThan(1);
        expect(fold.refs, "its band alone holds one reference, to the sketch it follows").toEqual(
          fold.bands.map((_, i) => (i === at ? ["A"] : [])),
        );
        expect(fold.seals, "each sketch is sealed once").toEqual(
          fold.bands.map((_, i) => (i === 0 ? ["Sketch A"] : i === at ? ["Sketch B"] : [])),
        );
        expect(fold.sketchExits, "the followed sketch's seal wears an exit mark").toEqual(["Sketch A"]);
        const REF = `${CARD_MAP} [data-slot="cycle-map-port"][data-port="A"] .cycle-map-port-chip`;
        const ref = await card.evalJS<{ tab: number; seated: boolean; label: string; width: number; height: number; away: boolean }>(
          `(() => {
             const chip = document.querySelector(${JSON.stringify(REF)});
             const scroller = window.__at0969Scroller;
             scroller.scrollTop += chip.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 2;
             const seal = document.querySelector(${JSON.stringify(`${CARD_MAP} .cycle-map-seal[aria-label="Sketch A"]`)}).getBoundingClientRect();
             return {
               tab: chip.tabIndex,
               seated: chip.hasAttribute("data-tug-focusable"),
               label: chip.getAttribute("aria-label") ?? "",
               width: chip.offsetWidth,
               height: chip.offsetHeight,
               away: seal.bottom <= scroller.getBoundingClientRect().top + 0.5,
             };
           })()`,
        );
        note(`reference: ${JSON.stringify(ref)}`);
        expect(ref, "a disc naming its sketch, no stop, its seal out of view").toEqual({
          tab: -1,
          seated: false,
          label: "Sketch A, Walk the chain.",
          width: 28,
          height: 28,
          away: true,
        });
        await card.click(REF);
        await card.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(READING)}) !== null`, { timeoutMs: 8000 });
        const sealShown = await card.evalJS<boolean>(
          `(() => {
             const box = window.__at0969Scroller.getBoundingClientRect();
             const seal = document.querySelector(${JSON.stringify(`${CARD_MAP} .cycle-map-seal[aria-label="Sketch A"]`)}).getBoundingClientRect();
             return seal.top >= box.top - 0.5 && seal.bottom <= box.bottom + 0.5;
           })()`,
        );
        expect(sealShown, "the press brought the sketch's seal into view").toBe(true);

        // ── 5. On the shade, Tab passes over the port ─────────────────────
        // The sidebar card goes away, so the Session card holds the key focus.
        await app.dispatchControlAction("toggle-arcs");
        const shade = app.body("A");
        await shade.waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(`${SHADE_BODY} [data-slot="cycle-surface-name"]`)})?.textContent ?? "").includes(${JSON.stringify(CYCLE_NAME)})`,
          { timeoutMs: 30000 },
        );
        await app.dispatchControlAction("toggle-arc-shade");
        await shade.waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(`${SHADE_MAP} .cycle-map-tile[data-tug-focusable]`)}).length === ${COUNT}
             && document.querySelector(${JSON.stringify(`${SHADE_MAP} [data-slot="cycle-map-port"]`)}) !== null`,
          { timeoutMs: 10000 },
        );
        const shadeFold = await shade.evalJS<Fold>(foldOf(SHADE_MAP));
        note(`shade fold: ${JSON.stringify(shadeFold)}`);
        expect(shadeFold.chips.every((c) => c.tab === -1 && !c.seated), "no port on the shade takes a stop").toBe(true);
        const last = shadeFold.bands[0]![shadeFold.bands[0]!.length - 1]!;
        const first = shadeFold.bands[1]![0]!;
        expect(shadeFold.ports[1], "the second band opens on the port for the first band's last tile").toEqual([last]);
        const keyView = (): Promise<string> =>
          shade.evalJS<string>(`document.querySelector("[data-key-view]")?.getAttribute("aria-label") ?? ""`);
        // Seat the key view in the map's walk: a press on the seal places it
        // there and raises the sketch's reading, which Escape takes down.
        await shade.click(SHADE_SEAL);
        await shade.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(READING)}) !== null`, {
          timeoutMs: 8000,
        });
        await app.nativeKey("Escape");
        await shade.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(READING)}) === null`, {
          timeoutMs: 8000,
        });
        expect(await keyView(), "the key view is on the seal").toBe("Sketch A");
        // Each press is read once the key view has left the stop it was on: no
        // two neighbours share a name.
        const tab = async (): Promise<string> => {
          const was = await keyView();
          await app.nativeKey("Tab");
          await shade.waitForCondition<boolean>(
            `(document.querySelector("[data-key-view]")?.getAttribute("aria-label") ?? "") !== ${JSON.stringify(was)}`,
            { timeoutMs: 4_000 },
          );
          return keyView();
        };
        const seen: string[] = [];
        for (let i = 0; i < COUNT + 8 && !seen.some((s) => s.startsWith(`${last},`)); i += 1) {
          seen.push(await tab());
        }
        note(`Tab to tile ${last}: ${JSON.stringify(seen)}`);
        expect(seen[seen.length - 1], `Tab reaches tile ${last}`).toMatch(new RegExp(`^${last},`));
        const next = await tab();
        note(`then: ${next}`);
        expect(next, "the next stop is the second band's first tile, not the port").toMatch(new RegExp(`^${first},`));
        expect(seen.some((s) => s.startsWith("Waits on")), "no port was ever the key view").toBe(false);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
