/**
 * at0919-cycle-close-by-hand.test.ts — Drop All on a cycle opened on the
 * Cycles & Arcs card: two presses drop what has not started, and the cycle
 * leaves the card.
 *
 * The control was named Close when this file was written, and stood in the
 * cycle's header, folded or open. Its name is now Drop All, and on the card
 * it stands in one quiet row at the cycle's foot, opened by the count's
 * chevron, which stands only when Drop All or Shelve applies: with the row
 * closed the cycle shows neither. What its two presses do, and the three
 * ways the first is taken back, are the same guarantee. Shelve stands beside
 * it and is read here only for where it stands. How each entry stands is
 * read from its tile on the cycle's map, which draws every entry.
 *
 * The fixture is a real cycle of two entries in a scratch project. The first
 * is carried by an open arc with one round on it; the second has no arc and
 * reads ready. The arc is landed through `tugtool arc join`, the verb the
 * join press runs, which leaves one entry joined and one ready: a cycle that
 * is done as far as its user is concerned and that nothing would close.
 *
 * What only the rendered card can say, and so what is asserted here:
 *
 *   1. While the arc is open the cycle has no chevron, so no Drop All and no
 *      Shelve: a cycle is not closed over running work.
 *   2. Once it lands the chevron stands, and opens a row with Drop All. One
 *      press names what will be dropped, "Drop entry 2", beside Drop All and
 *      Cancel, in place of Shelve; nothing is dropped yet, and the count
 *      stays on the cycle's line.
 *   3. Cancel, Escape and a press elsewhere on the cycle each put the row
 *      back, with the entry still ready.
 *   4. A cycle whose row is closed again shows neither control; opened
 *      again, the two presses take the cycle off the card.
 *
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-surface.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-surface.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-rail.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-rail.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-read.ts
 * @covers tugdeck/src/components/arcs/arcs-card.tsx
 * @covers tugdeck/src/lib/cycle-drop.ts
 * @covers tugrust/crates/tugcast/src/feeds/agent_supervisor/control/records.rs
 * @covers tugrust/crates/tugarc-core/src/cycle.rs
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync, writeFileSync } from "node:fs";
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
  commitRound,
  createArc,
  makeArcScratchRepo,
  rmArcScratchRepo,
  rmScratchSession,
  seedScratchSession,
  tugtool,
  type ArcScratchRepo,
} from "./arc-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000919";
const ARC_NAME = "at0919-first";
const CYCLE_NAME = "at0919-cycle";

const RAIL = ".arcs-section";
const SURFACE = `${RAIL} [data-slot="cycle-surface"]`;
const PIN = `${RAIL} [data-slot="cycle-surface-pin"]`;
const NAME = `${PIN} [data-slot="cycle-surface-name"]`;
const CHEVRON = `${SURFACE} [data-slot="cycle-rail-more"]`;
const CLOSE_SLOT = `${SURFACE} [data-slot="cycle-surface-drop-all"]`;
const SHELVE = `${SURFACE} [data-slot="cycle-surface-shelve"] button`;
const CLOSE = `${CLOSE_SLOT} button:first-child`;
const CANCEL = `${CLOSE_SLOT} button:nth-child(2)`;

/** This checkout — the build under test. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

/** Run one `tugtool` verb in the scratch project. */
const run = (args: string[], stdin?: string): string =>
  tugtool(args, {
    cwd: projectDir(),
    binaryRoot: scratch?.cli.binaryRoot,
    env: scratch?.cli.env,
    stdin,
  }).trim();

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at0919",
    checkout: CHECKOUT,
    files: {
      "briefs/first.md": "# First brief\n\nThe entry that lands.\n",
      "briefs/second.md": "# Second brief\n\nThe entry that never starts.\n",
    },
  });
  fixtureDir = seedScratchSession(projectDir(), SID);
  const arc = createArc(projectDir(), ARC_NAME, "at0919 fixture", scratch.cli);
  // One round, so the join has something to land.
  writeFileSync(join(arc.worktree, "at0919.txt"), "the arc's one change\n");
  commitRound(projectDir(), ARC_NAME, "at0919(round): add a file", scratch.cli);
  const id = run(["cycle", "create", "--name", CYCLE_NAME]);
  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = run(["sketch", "record"], "# Sketch\n\nA cycle of two.\n");
  run(["cycle", "add-sketch", id, recorded.split(/\s+/)[1] ?? ""]);
  run(["cycle", "add-entry", id, "--brief", "briefs/first.md", "--from", "A"]);
  run(["cycle", "add-entry", id, "--brief", "briefs/second.md", "--from", "A"]);
  run(["cycle", "attach", id, "1", ARC_NAME]);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

interface HeaderReading {
  pins: number;
  states: string[];
  close: string[];
  confirming: boolean;
  shelve: number;
  words: string | null;
  landed: string | null;
  lines: number;
  refused: string | null;
  more: number;
  foot: boolean;
}

const readHeader = `(() => {
  const text = (el) => (el ? (el.textContent ?? "").replace(/\\s+/g, " ").trim() : null);
  const slot = document.querySelector(${JSON.stringify(CLOSE_SLOT)});
  return {
    pins: document.querySelectorAll(${JSON.stringify(PIN)}).length,
    states: Array.from(document.querySelectorAll(${JSON.stringify(`${SURFACE} .tug-cycle-map-tile`)})).map((el) => el.getAttribute("data-state") ?? ""),
    close: slot ? Array.from(slot.querySelectorAll("button")).map((b) => (b.textContent ?? "").trim()) : [],
    confirming: slot?.getAttribute("data-confirming") === "true",
    shelve: document.querySelectorAll(${JSON.stringify(SHELVE)}).length,
    words: text(document.querySelector(${JSON.stringify(`${SURFACE} [data-slot="cycle-surface-drop-all-words"]`)})),
    landed: text(document.querySelector(${JSON.stringify(`${PIN} [data-slot="cycle-surface-landed"]`)})),
    lines: document.querySelectorAll(${JSON.stringify(`${SURFACE} [data-slot="cycle-arc-line"]`)}).length,
    refused: text(document.querySelector(${JSON.stringify(`${SURFACE} [data-slot="cycle-surface-refused"]`)})),
    more: document.querySelectorAll(${JSON.stringify(CHEVRON)}).length,
    foot: document.querySelector(${JSON.stringify(`${SURFACE} [data-slot="cycle-rail-foot"]`)}) !== null,
  };
})()`;

describe.skipIf(!SHOULD_RUN)("AT0919: Drop All on an opened cycle drops what has not started", () => {
  test(
    "no Drop All over a running arc; then one press names the drop, three ways put it back, a two-line cycle shows no Drop All, and two presses on the opened cycle take it off the card",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0919-cycle-close-by-hand",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: sessionCardShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        // A spawned session: spawning is what registers the scratch repo as
        // a workspace, so its cycles reach the aggregate.
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        await app.dispatchControlAction("toggle-arcs");
        const rail = kindBody(app, "dashes");
        const header = (): Promise<HeaderReading> => rail.evalJS<HeaderReading>(readHeader);
        const until = (condition: string): Promise<unknown> =>
          rail
            .waitForCondition<boolean>(`(() => { const r = ${readHeader}; return ${condition}; })()`, { timeoutMs: 15_000 })
            .catch(() => undefined);

        // ── An arc is running: no Drop All, no Shelve ─────────────────────
        await rail.waitForCondition<boolean>(`(${readHeader}).pins === 1`, { timeoutMs: 30_000 });
        const atGlance = await header();
        note("at0919 at a glance", JSON.stringify(atGlance));
        expect(atGlance.states, "the map shows the first entry running and the second ready").toEqual(["running", "ready"]);
        expect(atGlance.more, "a cycle with an arc running has no chevron to open").toBe(0);
        expect(atGlance.close, "so no Drop All").toEqual([]);
        expect(atGlance.shelve, "and no Shelve").toBe(0);

        // ── The arc lands: Drop All stands ────────────────────────────────
        const joined = run(["arc", "join", ARC_NAME, "--json"]);
        note("at0919 join", joined.slice(0, 200));
        await until(`r.more === 1`);
        await rail.click(CHEVRON);
        await until(`r.close.length === 1`);
        const landed = await header();
        note("at0919 landed", JSON.stringify(landed));
        expect(landed.states, "one entry landed, one never started").toEqual(["joined", "ready"]);
        expect(landed.close, "the opened cycle has Drop All").toEqual(["Drop All"]);
        expect(landed.shelve, "with Shelve beside it").toBe(1);
        expect(landed.confirming, "and no confirm is up").toBe(false);
        expect(landed.landed, "the cycle's line counts what landed").toBe("1/2");

        // ── First press: the confirm, and nothing dropped ─────────────────
        await rail.click(CLOSE);
        await until(`r.confirming`);
        const asked = await header();
        note("at0919 asked", JSON.stringify(asked));
        expect(asked.words, "the confirm names what will be dropped").toBe("Drop entry 2");
        expect(asked.close, "beside Drop All and Cancel").toEqual(["Drop All", "Cancel"]);
        expect(asked.shelve, "and Shelve steps aside").toBe(0);
        expect(asked.landed, "the count stays on the cycle's line").toBe("1/2");
        expect(asked.states, "nothing is dropped by the first press").toEqual(["joined", "ready"]);

        // ── Cancel, Escape, and a press elsewhere on the cycle ────────────
        const restored = async (how: string): Promise<void> => {
          await until(`!r.confirming && r.close.length === 1`);
          const back = await header();
          note(`at0919 after ${how}`, JSON.stringify(back));
          expect(back.confirming, `${how} takes the confirm down`).toBe(false);
          expect(back.close, `${how} leaves Drop All`).toEqual(["Drop All"]);
          expect(back.words, `${how} takes the line away`).toBeNull();
          expect(back.shelve, `${how} brings Shelve back`).toBe(1);
          expect(back.states, `${how} drops nothing`).toEqual(["joined", "ready"]);
        };
        await rail.click(CANCEL);
        await restored("Cancel");

        await rail.click(CLOSE);
        await until(`r.confirming`);
        // The real key, so the press walks the engine's Escape ladder: the
        // confirm is taken down by its place on the focus mode stack.
        await app.nativeKey("Escape");
        await restored("Escape");

        await rail.click(CLOSE);
        await until(`r.confirming`);
        await rail.click(NAME);
        await restored("a press on the cycle's name");

        // ── With the row closed, neither; opened, two presses close it ────
        await rail.click(CHEVRON);
        await until(`!r.foot`);
        const folded = await header();
        note("at0919 row closed", JSON.stringify(folded));
        expect(folded.foot, "the row is closed").toBe(false);
        expect(folded.states, "the map still draws both entries").toEqual(["joined", "ready"]);
        expect(folded.close, "a cycle with its row closed has no Drop All").toEqual([]);
        expect(folded.shelve, "and no Shelve").toBe(0);

        await rail.click(CHEVRON);
        await until(`r.foot && r.close.length === 1`);
        await rail.click(CLOSE);
        await until(`r.confirming`);
        expect((await header()).words, "the confirm names the same drop").toBe("Drop entry 2");
        await rail.click(CLOSE);
        await until(`r.pins === 0`);
        const closed = await header();
        note("at0919 closed", JSON.stringify(closed));
        expect(closed.refused, "the writer refused nothing").toBeNull();
        expect(closed.pins, "the cycle has left the card").toBe(0);
        const railText = await rail.evalJS<string>(
          `(document.querySelector(${JSON.stringify(RAIL)})?.textContent ?? "").replace(/\\s+/g, " ").trim()`,
        );
        expect(railText, "and the card names it nowhere").not.toContain(CYCLE_NAME);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
