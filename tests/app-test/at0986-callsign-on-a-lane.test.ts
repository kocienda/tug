/**
 * at0986-callsign-on-a-lane.test.ts — a session bound to an arc on a cycle
 * wears its arc's lane in its callsign, on the masthead's capsule and on the
 * session pill alike.
 *
 * The arc here is attached to the cycle's SECOND entry, so a callsign that
 * resolved the wrong entry, or none, shows a different number and a different
 * colour. What is read, after a real `tugtool arc bind`:
 *
 *   1. The masthead's capsule carries lane 2: hue 2 and the number `2`, its
 *      stadium in the second series colour, as tall as the capsule, and
 *      holding the phase dot as well as the mark.
 *   2. The session pill in the masthead's telemetry panel leads with the same
 *      callsign: hue 2 and the number `2`, its stadium in the same colour,
 *      lying on the pill's own edge (as tall as the pill), round the dot.
 *
 * Before the bind neither carries a lane. The emblem is the cycle's when
 * tugcast has given it one; the assertions hold either way, because a cycle
 * with no emblem yet draws the bare number in the same stadium.
 *
 * @covers tugdeck/src/lib/callsign.ts
 * @covers tugdeck/src/lib/emblems.ts
 * @covers tugdeck/src/components/tugways/cards/session-identity.css
 * @covers tugdeck/src/components/tugways/cards/session-identity-row.tsx
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note, type App } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
import { overlayReady, restoreSettled } from "./overlay-fixture";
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

const SID = "a7c0d1ea-0000-4000-8000-000000000986";
const ARC_NAME = "at0986-lane";
const CYCLE_NAME = "at0986 cycle";

const MASTHEAD = '[data-slot="session-masthead"]';
const CAPSULE = `${MASTHEAD} [data-slot="tug-callsign"][data-form="capsule"]`;
const WIDGET = '[data-slot="session-masthead-widget"]';
const PANEL = '[data-slot="session-masthead-telemetry"]';
const PILL = `${PANEL} .session-masthead-telemetry-atom`;
const PILL_CALLSIGN = `${PILL} .session-identity-callsign`;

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
    prefix: "at0986",
    checkout: CHECKOUT,
    files: {
      "briefs/first.md": "# First brief\n\nAnother lane.\n",
      "briefs/second.md": "# Second brief\n\nThe lane this card is bound to.\n",
    },
  });
  fixtureDir = seedScratchSession(projectDir(), SID);
  createArc(projectDir(), ARC_NAME, "at0986 fixture", scratch.cli);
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

/** One callsign as read: its hue, its number, and its stadium against its host. */
interface CallsignReading {
  hue: string | null;
  number: string;
  stadium: string;
  stadiumHeight: number;
  hostHeight: number;
  /** Whether the phase dot stands inside the stadium. */
  dotInside: boolean;
}

/** Read the callsign at `selector`, measured against the box at `host`. */
const readCallsign = (selector: string, host: string): string =>
  `(() => {
     const el = document.querySelector(${JSON.stringify(selector)});
     const hostEl = document.querySelector(${JSON.stringify(host)});
     if (el === null || hostEl === null) return null;
     // With a lane the stadium is the callsign's own box, round the dot too.
     const stadium = el.hasAttribute("data-hue") ? el : null;
     const dot = el.querySelector(".tug-callsign-dot");
     const box = stadium?.getBoundingClientRect();
     const d = dot?.getBoundingClientRect();
     return {
       hue: el.getAttribute("data-hue"),
       number: (el.querySelector(".tug-callsign-number")?.textContent ?? "").trim(),
       stadium: stadium !== null ? getComputedStyle(stadium).borderTopColor : "",
       stadiumHeight: box !== undefined ? box.height : 0,
       hostHeight: hostEl.getBoundingClientRect().height,
       dotInside: box !== undefined && d !== undefined && d.left > box.left && d.right < box.right,
     };
   })()`;

/** The second series colour, resolved in the card's page. */
const HUE2 = `(() => {
  const probe = document.createElement("span");
  probe.style.color = "var(--tug7-element-chart-fill-normal-series2-rest)";
  document.body.appendChild(probe);
  const c = getComputedStyle(probe).color;
  probe.remove();
  return c;
})()`;

/** Press the telemetry widget, once the restore gate has let go. */
async function openPanel(app: App): Promise<void> {
  await (await overlayReady(app)).waitForCondition<boolean>(
    `document.querySelector('[data-slot="restore-gate"]') === null`,
    { timeoutMs: 15_000 },
  );
  await app.body("A").revealPaneControls(".body-chrome-frame");
  await app.body("A").nativeClickAtElement(WIDGET);
  await app.body("A").waitForCondition<boolean>(`document.querySelector(${JSON.stringify(PILL)}) !== null`, {
    timeoutMs: 10_000,
  });
}

describe.skipIf(!SHOULD_RUN)("AT0986: the callsign carries the lane", () => {
  test(
    "bound to entry 2 of a cycle, the capsule and the session pill both wear lane 2",
    async () => {
      const app = await launchTugApp({
        testName: "at0986-callsign-on-a-lane",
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
        await app.body("A").waitForCondition<boolean>(`document.querySelector(${JSON.stringify(CAPSULE)}) !== null`, {
          timeoutMs: 10_000,
        });

        // ── Unbound: the capsule carries no lane ──────────────────────────
        const before = await app.body("A").evalJS<CallsignReading | null>(readCallsign(CAPSULE, CAPSULE));
        note("at0986 unbound capsule", JSON.stringify(before));
        expect(before, "the masthead leads with its capsule").not.toBeNull();
        expect(before!.hue, "an unbound session's capsule carries no lane").toBeNull();
        expect(before!.number).toBe("");

        // ── Bound to the arc on entry 2 ───────────────────────────────────
        bindArc(projectDir(), ARC_NAME, SID, { binaryRoot: CHECKOUT, env: scratch?.cli.env });
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(CAPSULE)})?.getAttribute("data-hue") === "2"`,
          { timeoutMs: 30_000 },
        );
        const hue2 = await app.body("A").evalJS<string>(HUE2);
        const capsule = await app.body("A").evalJS<CallsignReading | null>(readCallsign(CAPSULE, CAPSULE));
        note("at0986 bound capsule", JSON.stringify(capsule));
        expect(capsule!.number, "the capsule reads the entry's number").toBe("2");
        expect(capsule!.stadium, "in a stadium of the lane's colour").toBe(hue2);
        expect(Math.abs(capsule!.stadiumHeight - capsule!.hostHeight), "as tall as the capsule").toBeLessThanOrEqual(1);
        expect(capsule!.dotInside, "holding the phase dot").toBe(true);

        // ── The session pill wears the same callsign ──────────────────────
        await openPanel(app);
        const pill = await app.body("A").evalJS<CallsignReading | null>(readCallsign(PILL_CALLSIGN, PILL));
        note("at0986 bound pill", JSON.stringify(pill));
        expect(pill, "the session pill leads with its callsign").not.toBeNull();
        expect(pill!.hue, "carrying the lane's hue").toBe("2");
        expect(pill!.number, "and the entry's number").toBe("2");
        expect(pill!.stadium, "in a stadium of the lane's colour").toBe(hue2);
        expect(Math.abs(pill!.stadiumHeight - pill!.hostHeight), "lying on the pill's own edge").toBeLessThanOrEqual(1);
        expect(pill!.dotInside, "round the phase dot").toBe(true);
        await app.nativeKey("Escape");
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
