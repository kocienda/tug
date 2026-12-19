/**
 * at0950-arc-lane-stripe.test.ts — a panel bound to an arc on a cycle wears
 * the arc's lane: a stripe down its title bar's leading edge in the lane's
 * colour, and the masthead's capsule carrying the lane's number in a stadium
 * of the same colour. The lane is said once: `^name` follows bare.
 *
 * The lane is the arc's entry on its cycle: its number is the entry's, and its
 * colour is the chart series hue that number keys. The arc here is attached to
 * the cycle's SECOND entry, so a lane that read the wrong entry, or none,
 * shows a different number and a different colour. What is read:
 *
 *   1. Before the bind the card is on no arc: its title bar carries no lane
 *      and the masthead's capsule carries no lane number.
 *   2. After a real `tugtool arc bind`, the title bar carries lane 2, and its
 *      leading edge is a 4px inset stripe in the second series colour, read
 *      as the bar's computed `box-shadow` against that token resolved in the
 *      same page.
 *   3. The masthead's capsule carries the lane: its number reads `2`, its
 *      stadium in the same colour. Nothing repeats it before `^name`: the
 *      arc's run stands bare, and no arc callsign is drawn in the masthead.
 *      (Until 2026-12-19 the run was led by a second copy of the mark; the
 *      session's one mark is the capsule's now, `tuglaws/cycles.md`.)
 *
 * The loop is real throughout: the cycle is written by `tugtool cycle`, the
 * arc by `tugtool arc create`, and the bind by `tugtool arc bind`, against a
 * scratch repository this file owns. The stripe appears because the binding
 * and the cycle both arrive on the account-global changeset aggregate.
 *
 * @covers tugdeck/src/lib/arc-lane.ts
 * @covers tugdeck/src/components/arcs/arc-callsign.tsx
 * @covers tugdeck/src/components/arcs/arc-callsign.css
 * @covers tugdeck/src/components/chrome/card-title-bar.tsx
 * @covers tugdeck/src/components/tugways/tug-pane.css
 * @covers tugdeck/src/components/tugways/cards/session-identity.tsx
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note, type App } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
import { restoreSettled } from "./overlay-fixture";
import {
  bindArc,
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

const SID = "a7c0d1ea-0000-4000-8000-000000000950";
const ARC_NAME = "at0950-lane";
const CYCLE_NAME = "at0950 cycle";

const BAR = '.body-chrome-frame [data-slot="tug-pane-title-bar"]';
const MASTHEAD = '[data-slot="session-masthead"]';
const RUN = `${MASTHEAD} [data-slot="session-identity-arc"]`;
const SEAL = '[data-slot="arc-callsign"]';
const CAPSULE = `${MASTHEAD} .tug-callsign[data-form="capsule"]`;

/** This checkout — the build under test. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

/** Run one `tugtool cycle` verb in the scratch project. */
const cycle = (...args: string[]): string =>
  tugtool(["cycle", ...args], {
    cwd: projectDir(),
    binaryRoot: scratch?.cli.binaryRoot,
    env: scratch?.cli.env,
  }).trim();

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at0950",
    checkout: CHECKOUT,
    files: {
      "briefs/first.md": "# First brief\n\nAnother lane.\n",
      "briefs/second.md": "# Second brief\n\nThe lane this card is bound to.\n",
    },
  });
  fixtureDir = seedScratchSession(projectDir(), SID);
  createArc(projectDir(), ARC_NAME, "at0950 fixture", scratch.cli);
  const id = cycle("create", "--name", CYCLE_NAME);
  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = tugtool(["sketch", "record"], {
    cwd: projectDir(),
    binaryRoot: scratch.cli.binaryRoot,
    env: scratch.cli.env,
    stdin: "# Sketch\n\nTell the lanes of a cycle apart at a glance.\n",
  }).trim();
  cycle("add-sketch", id, recorded.split(/\s+/)[1] ?? "");
  cycle("add-entry", id, "--brief", "briefs/first.md", "--from", "A");
  cycle("add-entry", id, "--brief", "briefs/second.md", "--from", "A");
  cycle("attach", id, "2", ARC_NAME);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

interface LaneReading {
  lane: string | null;
  laneN: string | null;
  shadow: string;
  /** The second series colour, resolved in this page. */
  hue2: string;
  seals: number;
  /** Whether the arc's run is led by a mark of its own. */
  sealBeforeName: boolean;
  capsule: { number: string | null; hue: string | null; ring: string } | null;
}

const readLane = (app: App): Promise<LaneReading> =>
  app.body("A").evalJS<LaneReading>(
    `(() => {
       const bar = document.querySelector(${JSON.stringify(BAR)});
       const probe = document.createElement("span");
       probe.style.color = "var(--tug7-element-chart-fill-normal-series2-rest)";
       document.body.appendChild(probe);
       const hue2 = getComputedStyle(probe).color;
       probe.remove();
       const run = document.querySelector(${JSON.stringify(RUN)});
       const capsule = document.querySelector(${JSON.stringify(CAPSULE)});
       // With a lane the stadium is the capsule's own edge.
       const stadium = capsule?.hasAttribute("data-hue") ? capsule : null;
       return {
         lane: bar?.getAttribute("data-arc-lane") ?? null,
         laneN: bar?.getAttribute("data-arc-lane-n") ?? null,
         shadow: bar ? getComputedStyle(bar).boxShadow : "",
         hue2,
         seals: document.querySelectorAll(${JSON.stringify(`${MASTHEAD} ${SEAL}`)}).length,
         sealBeforeName: run?.previousElementSibling?.matches(${JSON.stringify(SEAL)}) === true,
         capsule: capsule !== null
           ? {
               number: capsule.querySelector(".tug-callsign-number")?.textContent?.trim() ?? null,
               hue: capsule.getAttribute("data-hue"),
               ring: stadium !== null ? getComputedStyle(stadium).borderLeftColor : "",
             }
           : null,
       };
     })()`,
  );

describe.skipIf(!SHOULD_RUN)("AT0950: a panel wears its arc's lane", () => {
  test(
    "an unbound card wears no lane; bound to entry 2 of a cycle, it wears stripe and capsule 2, said once",
    async () => {
      const app = await launchTugApp({
        testName: "at0950-arc-lane-stripe",
        env: { TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: sessionCardShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        await restoreSettled(app, "A");
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(MASTHEAD)}) !== null && document.querySelector(${JSON.stringify(BAR)}) !== null`,
          { timeoutMs: 10_000 },
        );

        // ── Unbound: no lane, no lane number ─────────────────────────────────
        const before = await readLane(app);
        note("at0950 unbound", JSON.stringify(before));
        expect(before.lane, "an unbound card's bar carries no lane").toBeNull();
        expect(before.laneN).toBeNull();
        expect(before.capsule?.number ?? null, "and its capsule carries no lane number").toBeNull();
        expect(before.shadow.includes(`${before.hue2} 4px`), "and no stripe is painted").toBe(false);

        // ── Bound to the arc on entry 2 ───────────────────────────────────
        bindArc(projectDir(), ARC_NAME, SID, { binaryRoot: CHECKOUT, env: scratch?.cli.env });
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(BAR)})?.getAttribute("data-arc-lane") === "2" &&
           document.querySelector(${JSON.stringify(`${CAPSULE} .tug-callsign-number`)})?.textContent?.trim() === "2" &&
           document.querySelector(${JSON.stringify(RUN)}) !== null`,
          { timeoutMs: 30_000 },
        );
        const after = await readLane(app);
        note("at0950 bound", JSON.stringify(after));
        expect(after.lane, "the bar carries the lane's hue").toBe("2");
        expect(after.laneN, "and its number").toBe("2");
        expect(after.shadow, "a 4px inset stripe in the second series colour").toContain(
          `${after.hue2} 4px 0px 0px 0px inset`,
        );
        expect(after.capsule, "the masthead leads with the session's capsule").not.toBeNull();
        expect(after.capsule!.number, "carrying the entry's number").toBe("2");
        expect(after.capsule!.hue).toBe("2");
        expect(after.capsule!.ring, "its stadium in the same colour as the stripe").toBe(after.hue2);
        expect(after.sealBeforeName, "the arc's run stands bare: the lane is said once").toBe(false);
        expect(after.seals, "and no arc callsign is drawn in the masthead").toBe(0);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
