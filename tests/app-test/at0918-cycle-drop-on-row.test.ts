/**
 * at0918-cycle-drop-on-row.test.ts — Drop stands with the thing it drops:
 * one press settles an entry that has not started, from its opened arc, or
 * a sketch no entry came from, from its reading, and each redraws as dropped
 * from the record.
 *
 * Drop was on a cycle's open row, an entry's and a sketch's alike. A sketch
 * has no row now: it is a seal on the cycle's map, read beside the sidebar,
 * and its Drop is in that reading. An entry opens on its line under the map
 * (from 2026-12-23 to 2026-12-29, in the map under its tile). What may be
 * dropped, and what one press does, are the same guarantee in either place.
 *
 * The fixture is a real cycle, written through the verbs that write one in
 * life: two sketches, and two entries from the first. No arc is opened, so
 * entry 1 reads ready and entry 2, which waits on it, reads waiting; the
 * second sketch has no entry and is pending.
 *
 * What only the rendered card can say, and so what is asserted here:
 *
 *   - a sketch is a seal on the cycle's map and has no row, and with nothing
 *     open or running there is no row at all, and so no Drop;
 *   - a sketch's reading stands beside the sidebar's pane at its full width,
 *     and the reading of a sketch an entry came from has no Drop;
 *   - a press on the tile of an entry that has not started opens it there,
 *     with Drop, a button in the tab order;
 *   - one press, with no confirm, and the opened entry reads `dropped` from
 *     the record and offers Drop no more, while the cycle stays on the card
 *     because another entry has not settled;
 *   - one press on Drop in the drawn reading of the pending sketch reaches
 *     the card, and the reading says Dropped and offers Drop no more.
 *
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-surface.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-read.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-rail.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-arc-line.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-sketch.tsx
 * @covers tugdeck/src/overlay/overlay-surface-drawer.ts
 * @covers tugdeck/src/components/arcs/arcs-card.tsx
 * @covers tugdeck/src/lib/cycle-drop.ts
 * @covers tugrust/crates/tugcast/src/feeds/agent_supervisor/control/records.rs
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { launchTugApp, note } from "./_harness";
import { kindBody } from "./_harness/card-reach";
import { sessionCardShape } from "./_harness/shapes";
import {
  mkTempTugbank,
  rmTempTugbank,
  seedTugbankForLaunch,
} from "./_harness/tugbank-helpers";
import {
  makeArcScratchRepo,
  rmArcScratchRepo,
  rmScratchSession,
  seedScratchSession,
  tugtool,
  type ArcScratchRepo,
} from "./arc-fixture";
import { overlayReady } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000918";
const CYCLE_NAME = "at0918-cycle";

const CARD = ".arcs-section";
const SURFACE = `${CARD} [data-slot="cycle-surface"]`;
const ASSETS = `${SURFACE} [data-slot="cycle-surface-asset"]`;
const row = (key: string): string => `${ASSETS}[data-asset="${key}"]`;
const drop = (key: string): string => `${row(key)} [data-slot="cycle-surface-drop"] button`;
/** The cycle's map: a seal per sketch and a tile per entry. */
const MAP = `${SURFACE} [data-slot="cycle-map"]`;
const SEALS = `${MAP} .cycle-map-seal`;
const seal = (letter: string): string => `${SEALS}[data-key="s${letter}"]`;
const tile = (key: string): string => `${MAP} .cycle-map-tile[data-key="${key}"]`;
/** The reading as the card's own page renders it, hidden: what the overlay draws from. */
const SOURCE = `${SURFACE} [data-slot="cycle-sketch-source"]`;
/** The reading as the overlay draws it, beside the sidebar. */
const PANEL = `[data-slot="overlay-side-panel"]`;
const PANEL_DROP = `${PANEL} [data-slot="cycle-surface-drop"] button`;
/** What an entry's Drop asks before it drops. */
const CONFIRM = '[data-slot="tug-confirm-popover"]';
/** How far the host's view of a card may reach past its pane's edge. */
const VIEW_BLEED_PX = 12;

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
}

const boxOf = (selector: string): string =>
  `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width }; })()`;

/** This checkout — the build under test, and never the tree a cycle is cut in. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({ prefix: "at0918", checkout: CHECKOUT });
  const cli = scratch.cli;
  const run = (args: string[], stdin?: string): string =>
    tugtool(args, {
      cwd: projectDir(),
      binaryRoot: cli.binaryRoot,
      env: cli.env,
      stdin,
    }).trim();

  mkdirSync(join(projectDir(), "briefs"), { recursive: true });
  for (const name of ["one", "two"]) {
    writeFileSync(
      join(projectDir(), "briefs", `at0918-${name}.md`),
      `# at0918 brief ${name}\n\nA brief the cycle carries.\n`,
    );
  }

  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const sketch = (text: string): string => run(["sketch", "record"], text).split(/\s+/)[1] ?? "";
  const first = sketch("Drop what will not run.\n\nOne press on the open row.\n");
  const second = sketch("A want nothing came of.\n\nNo entry names it.\n");
  const cycleId = run(["cycle", "create", "--name", CYCLE_NAME]);
  run(["cycle", "add-sketch", cycleId, first]);
  run(["cycle", "add-sketch", cycleId, second]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/at0918-one.md", "--from", "A"]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/at0918-two.md", "--wait", "1", "--from", "A"]);

  fixtureDir = seedScratchSession(projectDir(), SID);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

describe.skipIf(!SHOULD_RUN)("AT0918: Drop stands with what it drops, and settles what will not run", () => {
  test(
    "an entry that has not started drops from its line once Drop is confirmed, a sketch no entry came from drops from its reading, and a sketch with an entry has no Drop",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0918-cycle-drop-on-row",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: sessionCardShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        // A spawned session, not a bound one: spawning is what registers the
        // scratch repo as a workspace, so its cycles reach the aggregate.
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 15000 });

        await app.dispatchControlAction("toggle-arcs");
        const card = kindBody(app, "dashes");
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(SURFACE)}) !== null`,
          { timeoutMs: 30000 },
        );
        const ui = await overlayReady(app);
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(tile("e2"))}) !== null`,
          { timeoutMs: 10000 },
        );

        /** Every arc's line under the map: its key, its state, whether it is open, and what its Drop holds. */
        const readLines = `(() => Array.from(document.querySelectorAll(${JSON.stringify(ASSETS)})).map((el) => ({
          key: el.getAttribute("data-asset") ?? "",
          kind: el.getAttribute("data-kind"),
          // The entry's state; on the card data-state is its section's, open or closed.
          state: el.getAttribute("data-entry-state"),
          open: el.getAttribute("data-open") === "true",
          drop: el.querySelectorAll('[data-slot="cycle-surface-drop"] button').length,
          refused: (el.querySelector('[data-slot="cycle-surface-drop-refused"]')?.textContent ?? "").trim(),
        })))()`;
        type Line = { key: string; kind: string | null; state: string | null; open: boolean; drop: number; refused: string };
        const lineOf = (lines: Line[], key: string): Line => lines.find((r) => r.key === key)!;
        const sealsNow = (): Promise<string[]> =>
          card.evalJS<string[]>(
            `Array.from(document.querySelectorAll(${JSON.stringify(SEALS)})).map((el) => (el.getAttribute("data-key") ?? "").slice(1))`,
          );
        /** What the hidden reading in the card's page holds. */
        const readSource = `(() => {
          const el = document.querySelector(${JSON.stringify(SOURCE)});
          return {
            sketch: el?.querySelector('[data-slot="cycle-sketch-reading"]')?.getAttribute("data-sketch") ?? null,
            text: (el?.textContent ?? "").replace(/\\s+/g, " ").trim(),
            drop: el ? el.querySelectorAll('[data-slot="cycle-surface-drop"] button').length : 0,
            refused: (el?.querySelector('[data-slot="cycle-surface-drop-refused"]')?.textContent ?? "").trim(),
          };
        })()`;
        type Source = { sketch: string | null; text: string; drop: number; refused: string };

        const closed = await card.evalJS<Line[]>(readLines);
        note(`closed: ${JSON.stringify(closed)}`);
        expect(closed, "nothing is open and nothing runs, so there is no row and no Drop").toEqual([]);
        expect(await sealsNow(), "each sketch is a seal on the cycle's map").toEqual(["A", "B"]);

        // ── A sketch's reading stands beside the sidebar, and a sketch an
        //    entry came from has no Drop ─────────────────────────────────────
        await card.click(seal("A"));
        await ui.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(PANEL)}) !== null`, { timeoutMs: 10000 });
        const panel = (await ui.evalJS<Box | null>(boxOf(PANEL)))!;
        // Where the card's own page stands in the window: the overlay's
        // rects are in the same space. The host's view of a card reaches a
        // few px past its pane's edge on each side, which is the tolerance
        // the reading's edge is held to.
        const frame = (await app.bodies()).find((b) => b.componentId === "dashes" && b.state === "ready")?.frame ?? null;
        const pane = frame !== null ? { left: frame.x, right: frame.x + frame.width } : null;
        const drawn = await ui.evalJS<{ text: string; drop: number }>(
          `(() => { const el = document.querySelector(${JSON.stringify(PANEL)}); return { text: (el.textContent ?? "").replace(/\\s+/g, " ").trim(), drop: document.querySelectorAll(${JSON.stringify(PANEL_DROP)}).length }; })()`,
        );
        note(`reading A: ${JSON.stringify({ panel, pane, drawn })}`);
        expect(pane, "the host holds the sidebar card's page").not.toBeNull();
        expect(panel.width, "the reading stands at its full width, not the sidebar's").toBeGreaterThanOrEqual(419);
        expect(
          panel.left >= pane!.right - VIEW_BLEED_PX || panel.right <= pane!.left + VIEW_BLEED_PX,
          "the reading stands beside the sidebar card, not over it",
        ).toBe(true);
        expect(drawn.text, "the reading holds the sketch's text").toContain("Drop what will not run.");
        expect(drawn.drop, "sketch A has entries, so its reading has no Drop").toBe(0);
        // A second press on the seal takes the reading down.
        await card.click(seal("A"));
        await ui.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(PANEL)}) === null`, { timeoutMs: 10000 });

        // ── An entry that has not started: Drop asks, and Keep keeps it ─────
        await card.click(tile("e2"));
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(drop("e2"))}) !== null`,
          { timeoutMs: 5000 },
        );
        const stop = await card.evalJS<{ tag: string; tabIndex: number; disabled: boolean; text: string }>(
          `(() => { const b = document.querySelector(${JSON.stringify(drop("e2"))}); return { tag: b.tagName, tabIndex: b.tabIndex, disabled: b.disabled, text: (b.textContent ?? "").trim() }; })()`,
        );
        note(`drop button: ${JSON.stringify(stop)}`);
        expect(stop, "Drop is a button in the tab order").toEqual({
          tag: "BUTTON",
          tabIndex: 0,
          disabled: false,
          text: "Drop",
        });
        await card.click(drop("e2"));
        await card.waitForCondition<boolean>(`document.querySelector('${CONFIRM}') !== null`, { timeoutMs: 5000 });
        expect(await card.evalJS<string>(`document.querySelector('${CONFIRM} [data-slot="tug-confirm-message"]').textContent`)).toContain("Drop 2, ");
        await card.click(`${CONFIRM} [data-slot="tug-confirm-cancel"]`);
        await card.waitForCondition<boolean>(`document.querySelector('${CONFIRM}') === null`, { timeoutMs: 5000 });
        expect(lineOf(await card.evalJS<Line[]>(readLines), "e2").state, "Keep drops nothing").toBe("waiting");
        await card.click(drop("e2"));
        await card.waitForCondition<boolean>(`document.querySelector('${CONFIRM}') !== null`, { timeoutMs: 5000 });
        await card.click(`${CONFIRM} [data-slot="tug-confirm-confirm"]`);
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(row("e2"))})?.getAttribute("data-entry-state") === "dropped"`,
          { timeoutMs: 10000 },
        );
        const afterEntry = await card.evalJS<Line[]>(readLines);
        note(`after entry drop: ${JSON.stringify(afterEntry)}`);
        expect(lineOf(afterEntry, "e2").drop, "a dropped entry offers Drop no more").toBe(0);
        expect(lineOf(afterEntry, "e2").refused, "the writer refused nothing").toBe("");
        expect(
          await card.evalJS<string | null>(`document.querySelector(${JSON.stringify(tile("e1"))})?.getAttribute("data-state") ?? null`),
          "the other entry is as it was, so the cycle stays",
        ).toBe("ready");

        // ── A sketch no entry came from: Drop in its reading, one press ────
        await card.click(seal("B"));
        await ui.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(PANEL_DROP)}) !== null`, { timeoutMs: 10000 });
        const before = await card.evalJS<Source>(readSource);
        note(`reading B: ${JSON.stringify(before)}`);
        expect(before.sketch, "the reading raised is sketch B's").toBe("B");
        expect(before.drop, "a sketch no entry came from has Drop in its reading").toBe(1);
        // The press is made on the drawn copy, in the overlay, and reaches
        // the card's own button.
        const button = (await ui.evalJS<Box | null>(boxOf(PANEL_DROP)))!;
        await app.nativeClick({ x: (button.left + button.right) / 2, y: (button.top + button.bottom) / 2 });
        await card.waitForCondition<boolean>(
          `(${readSource}).text.includes("Dropped. No arc will come from it")`,
          { timeoutMs: 10000 },
        );
        const afterSketch = await card.evalJS<Source>(readSource);
        note(`after sketch drop: ${JSON.stringify(afterSketch)}`);
        expect(afterSketch.drop, "a dropped sketch offers Drop no more").toBe(0);
        expect(afterSketch.refused, "the writer refused nothing").toBe("");
        await ui.waitForCondition<boolean>(`document.querySelectorAll(${JSON.stringify(PANEL_DROP)}).length === 0`, { timeoutMs: 10000 });
        const left = await card.evalJS<Line[]>(readLines);
        expect(left.map((r) => r.key), "the dropped entry is still open").toEqual(["e2"]);
        expect(
          await card.evalJS<number>(`document.querySelectorAll(${JSON.stringify(`${MAP} .cycle-map-tile:not([data-standalone])`)}).length`),
          "nothing left the card: entry 1 has not settled",
        ).toBe(2);
        expect(await sealsNow(), "and both sketches keep their seals").toEqual(["A", "B"]);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
