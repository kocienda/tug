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
 *      callsign: hue 2 and the number `2`. The pill's one border is the lane's,
 *      in the same colour, round the dot and the name alike. The pill has its
 *      row to itself, so it is 26px tall.
 *   3. The same session pasted into the composer is a baked chip, and it is
 *      drawn as the live pill is in a line of text: 22px tall, one border in
 *      the lane's colour that runs unbroken over the mark and the name, no
 *      edge between the number and the name, and its dot in the same place.
 *
 * Before the bind neither carries a lane. The emblem is the cycle's when
 * tugcast has given it one; the assertions hold either way, because a cycle
 * with no emblem yet draws the bare number in the same stadium.
 *
 * @covers tugdeck/src/lib/callsign.ts
 * @covers tugdeck/src/lib/emblems.ts
 * @covers tugdeck/src/lib/tug-atom-img.ts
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

const COMPOSER = '[data-card-id="A"] [data-slot="tug-text-editor"] .cm-content';
const CHIP = `${COMPOSER} img[data-atom-well-x]`;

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

/** One callsign as read: its hue, its number, and the border round it. */
interface CallsignReading {
  hue: string | null;
  number: string;
  /** The border's colour, on the element that draws it. */
  stadium: string;
  stadiumHeight: number;
  /** Whether the phase dot, and the name when there is one, stand inside it. */
  dotInside: boolean;
  nameInside: boolean;
  /** The border the callsign draws of its own, inside a pill. */
  ownBorder: string;
}

/** Read the callsign at `selector`, whose border is drawn by the box at `edge`. */
const readCallsign = (selector: string, edge: string): string =>
  `(() => {
     const el = document.querySelector(${JSON.stringify(selector)});
     const edgeEl = document.querySelector(${JSON.stringify(edge)});
     if (el === null || edgeEl === null) return null;
     const box = edgeEl.getBoundingClientRect();
     const within = (part) => {
       if (part === null) return false;
       const r = part.getBoundingClientRect();
       return r.left > box.left && r.right < box.right;
     };
     return {
       hue: el.getAttribute("data-hue"),
       number: (el.querySelector(".tug-callsign-number")?.textContent ?? "").trim(),
       stadium: getComputedStyle(edgeEl).borderTopColor,
       // The laid-out height: the popover the pill stands in opens by scaling.
       stadiumHeight: edgeEl.offsetHeight,
       dotInside: within(el.querySelector(".tug-callsign-dot")),
       nameInside: within(edgeEl.querySelector(".session-identity-run")),
       ownBorder: getComputedStyle(el).borderTopWidth,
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

/** The live pill as it stands in a line of text, and where its parts are. */
interface InlinePillReading {
  text: string;
  width: number;
  height: number;
  dotX: number;
  numberRight: number;
  nameLeft: number;
  nameWeight: string;
}

/**
 * Read the pill at the inline size. The panel publishes the taller register, so
 * a copy is stood outside it, where an atom draws at the size it has in text.
 */
const READ_INLINE_PILL = `(() => {
  const copy = document.querySelector(${JSON.stringify(PILL)}).cloneNode(true);
  copy.style.position = "fixed";
  copy.style.left = "0px";
  copy.style.top = "0px";
  document.body.appendChild(copy);
  const box = copy.getBoundingClientRect();
  const dot = copy.querySelector(".tug-callsign-dot").getBoundingClientRect();
  const reading = {
    text: copy.querySelector(".session-identity-run").textContent.trim(),
    width: box.width,
    height: box.height,
    dotX: dot.left + dot.width / 2 - box.left,
    numberRight: copy.querySelector(".tug-callsign-number").getBoundingClientRect().right - box.left,
    nameLeft: copy.querySelector(".session-identity-run").getBoundingClientRect().left - box.left,
    nameWeight: getComputedStyle(copy.querySelector(".session-identity-name")).fontWeight,
  };
  copy.remove();
  return reading;
})()`;

/** Paste one session atom into the composer, as a Tug-to-Tug paste arrives. */
const pasteSession = (value: string): string => {
  const sidecar = JSON.stringify({
    version: 1,
    text: "\uFFFC",
    atoms: [
      {
        position: 0,
        segment: {
          kind: "atom",
          type: "session",
          label: value,
          value,
          session: { id: SID, projectDir: projectDir() },
        },
      },
    ],
  });
  return `(() => {
    const dt = new DataTransfer();
    dt.setData("text/plain", ${JSON.stringify(value)});
    dt.setData("application/x-tug-atoms", ${JSON.stringify(sidecar)});
    document.querySelector(${JSON.stringify(COMPOSER)}).dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt }),
    );
    return null;
  })()`;
};

/** The baked chip, read out of its own bitmap in CSS px. */
interface BakedChipReading {
  alt: string;
  width: number;
  height: number;
  wellX: number;
  wellY: number;
  left: boolean;
  right: boolean;
  /** Whether the top edge is the lane's colour all the way between the caps. */
  topUnbroken: boolean;
  /** Pixels of the lane's colour on the middle row, from `gapFrom` to `gapTo`. */
  edgeInGap: number;
}

/** Read the composer's chip, looking for the lane's colour where a border is. */
const readChip = (gapFrom: number, gapTo: number): string =>
  `(() => {
     const img = document.querySelector(${JSON.stringify(CHIP)});
     const c = document.createElement("canvas");
     c.width = img.naturalWidth;
     c.height = img.naturalHeight;
     const g = c.getContext("2d", { willReadFrequently: true });
     g.fillStyle = ${HUE2};
     g.fillRect(0, 0, 1, 1);
     const hue = g.getImageData(0, 0, 1, 1).data;
     g.clearRect(0, 0, 1, 1);
     g.drawImage(img, 0, 0);
     const k = img.naturalWidth / img.width;
     const laned = (x, y) => {
       const p = g.getImageData(Math.floor(x * k), Math.floor(y * k), 1, 1).data;
       return p[3] > 200 && [0, 1, 2].every((i) => Math.abs(p[i] - hue[i]) < 24);
     };
     const w = img.width, h = img.height;
     let topUnbroken = true;
     for (let x = h / 2; x <= w - h / 2; x += 0.5) topUnbroken = topUnbroken && laned(x, 0.75);
     let edgeInGap = 0;
     for (let x = ${gapFrom}; x < ${gapTo}; x += 0.25) if (laned(x, h / 2)) edgeInGap += 1;
     return {
       alt: img.alt,
       width: w,
       height: h,
       wellX: Number(img.getAttribute("data-atom-well-x")),
       wellY: Number(img.getAttribute("data-atom-well-y")),
       left: laned(0.75, h / 2),
       right: laned(w - 0.75, h / 2),
       topUnbroken,
       edgeInGap,
     };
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
        expect(capsule!.dotInside, "holding the phase dot").toBe(true);
        expect(capsule!.stadiumHeight, "at the masthead's 32px").toBeCloseTo(32, 1);

        // The masthead's other lines hang beside the capsule, so its height is
        // no part of the row's: the row stands as tall with the capsule gone.
        const row = await app.body("A").evalJS<{ withCapsule: number; without: number; inBar: boolean; drop: number }>(
          `(() => {
             const capsule = document.querySelector(${JSON.stringify(CAPSULE)});
             const row = capsule.closest(".tug-session-row");
             const bar = capsule.closest('[data-slot="tug-pane-title-bar"]').getBoundingClientRect();
             const c = capsule.getBoundingClientRect();
             const t = row.querySelector(".tug-session-row-title").getBoundingClientRect();
             const drop = c.top + c.height / 2 - (t.top + t.height / 2);
             const withCapsule = row.getBoundingClientRect().height;
             capsule.style.display = "none";
             const without = row.getBoundingClientRect().height;
             capsule.style.display = "";
             return { withCapsule, without, drop, inBar: c.top >= bar.top && c.bottom <= bar.bottom };
           })()`,
        );
        note("at0986 masthead row", JSON.stringify(row));
        expect(row.withCapsule, "the capsule does not grow the masthead's row").toBeCloseTo(row.without, 1);
        expect(row.inBar, "and stands whole inside the title bar").toBe(true);
        expect(Math.abs(row.drop - 3), "3px below the title's middle, clear of the pane's top edge").toBeLessThan(0.6);

        // ── The session pill wears the same callsign ──────────────────────
        await openPanel(app);
        const pill = await app.body("A").evalJS<CallsignReading | null>(readCallsign(PILL_CALLSIGN, PILL));
        note("at0986 bound pill", JSON.stringify(pill));
        expect(pill, "the session pill leads with its callsign").not.toBeNull();
        expect(pill!.hue, "carrying the lane's hue").toBe("2");
        expect(pill!.number, "and the entry's number").toBe("2");
        expect(pill!.stadium, "the pill's border is the lane's colour").toBe(hue2);
        expect(pill!.ownBorder, "and the only one").toBe("0px");
        expect(pill!.dotInside, "round the phase dot").toBe(true);
        expect(pill!.nameInside, "and round the name").toBe(true);
        expect(pill!.stadiumHeight, "26px tall, alone in its row").toBeCloseTo(26, 1);
        note("at0986 the pill", (await app.body("A").screenshot()).path);
        const inline = await app.body("A").evalJS<InlinePillReading>(READ_INLINE_PILL);
        note("at0986 the pill in text", JSON.stringify(inline));
        await app.nativeKey("Escape");
        await app.body("A").waitForCondition<boolean>(`document.querySelector(${JSON.stringify(PANEL)}) === null`, {
          timeoutMs: 10_000,
        });

        // ── And so does the composer's baked chip ─────────────────────────
        const value = inline.text.replace(/\^.*$/, "");
        await app.body("A").focusElement(COMPOSER);
        await app.body("A").evalJS<null>(pasteSession(value));
        // The dot's host stands once the ledger has answered for the session.
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(CHIP)})?.dataset.chipVariant !== "missing" &&
             document.querySelector(".cm-tug-session-dot-host:not([data-missing])") !== null`,
          { timeoutMs: 15_000 },
        );
        const chip = await app.body("A").evalJS<BakedChipReading>(readChip(inline.numberRight + 1, inline.nameLeft - 1));
        note("at0986 the baked chip", JSON.stringify(chip));
        note("at0986 the composer", (await app.body("A").screenshot()).path);
        expect(chip.height, "22px tall, as the live pill is in text").toBe(22);
        expect(inline.height).toBeCloseTo(22, 1);
        expect(chip.wellX, "the dot stands where the live pill's does").toBeCloseTo(inline.dotX, 1);
        expect(chip.wellY).toBe(11);
        expect(chip.left, "the lane's colour at the left end").toBe(true);
        expect(chip.right, "and at the right end, past the name").toBe(true);
        expect(chip.topUnbroken, "with no break between them").toBe(true);
        expect(chip.edgeInGap, "and no edge between the number and the name").toBe(0);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
