/**
 * at0925-cycle-atom-pickup.test.ts — a cycle's name is where its atom is
 * picked up, and the atom reaches the model as a marker and a reference line.
 *
 * The fixture is two cycles in a scratch project: one open (an entry nobody
 * started) and one closed with nothing landed (`cycle drop --all`), so the
 * Cycles & Arcs card draws the first as an open cycle and the second as a row
 * of its Dropped fold.
 *
 * What only the running app can say, and so what is asserted here:
 *
 *   1. Both names carry the `cycle` annotation: the open cycle's head and the
 *      fold row's name each name their cycle's id and checkout.
 *   2. A right-click on the fold row's name opens the cycle's menu, with
 *      `Copy as Atom` and `Copy Cycle Id`, and does not open the row.
 *   3. `Copy as Atom` puts a one-atom sidecar on the real pasteboard: a
 *      `cycle` atom wearing the cycle's name, its id as the value.
 *   4. A paste into a composer rebuilds it as a cycle chip.
 *   5. Submitted, the text carries `` `@cycle:<id>` `` and the message ends
 *      with a `tug:cycle-refs` block whose line names the cycle, its project,
 *      how much landed, that it is closed, and `tugtool cycle show <id>`,
 *      with a verdict the server's real `resolve_cycles` answer settled.
 *
 * Two session cards: A is spawned on the scratch project, which registers it
 * as a workspace so its cycles reach the card; S is bound to the same project
 * without a live session, so its submission is captured and sent to no model.
 *
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-name-atom.tsx
 * @covers tugdeck/src/components/arcs/arcs-card.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-rail.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-mapped.tsx
 * @covers tugdeck/src/lib/cycle-atom.ts
 * @covers tugdeck/src/lib/cycle-ref-block.ts
 * @covers tugdeck/src/lib/cycle-citation-store.ts
 * @covers tugdeck/src/lib/annotator/registry.ts
 * @covers tugdeck/src/lib/annotator/payloads.ts
 * @covers tugrust/crates/tugcast/src/feeds/agent_supervisor/control/records.rs
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note, type App } from "./_harness";
import { kindBody } from "./_harness/card-reach";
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

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const CODE_OUTPUT_FEED = 0x40; // FeedId.CODE_OUTPUT
const SID = "a7c0d1ea-0000-4000-8000-000000000925";
const SENDER_SID = "a7c0d1ea-0000-4000-8000-00000000f925";
const OPEN_NAME = "at0925-open";
const DROPPED_NAME = "at0925-dropped";

const RAIL = ".arcs-section";
const SENDER = '[data-card-id="S"]';
const COMPOSER = `${SENDER} [data-slot="tug-text-editor"] .cm-content`;
const CYCLE_CHIP = `${COMPOSER} img[data-atom-type="cycle"]`;

/** This checkout — the build under test. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
let openId = "";
let droppedId = "";
const projectDir = (): string => scratch?.repo ?? "";

/** Run one `tugtool` verb in the scratch project. */
const run = (args: string[], stdin?: string): string =>
  tugtool(args, {
    cwd: projectDir(),
    binaryRoot: scratch?.cli.binaryRoot,
    env: scratch?.cli.env,
    stdin,
  }).trim();

/** A cycle of one entry from its own sketch; returns its id. */
const cycleOfOne = (name: string, brief: string): string => {
  const id = run(["cycle", "create", "--name", name]);
  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = run(["sketch", "record"], `# Sketch\n\n${name}.\n`);
  run(["cycle", "add-sketch", id, recorded.split(/\s+/)[1] ?? ""]);
  run(["cycle", "add-entry", id, "--brief", brief, "--from", "A"]);
  return id;
};

/** Two session cards side by side: A spawned, S bound only. */
function deckShape() {
  const pane = (id: string, card: string, x: number) => ({
    id,
    position: { x, y: 40 },
    size: { width: 560, height: 640 },
    cardIds: [card],
    activeCardId: card,
    title: "",
    acceptsFamilies: ["maker"],
  });
  return {
    cards: [
      { id: "A", componentId: "session", title: "Session", closable: true },
      { id: "S", componentId: "session", title: "Sender", closable: true },
    ],
    panes: [pane("pA", "A", 40), pane("pS", "S", 620)],
    activePaneId: "pS",
    hasFocus: true,
  };
}

/** The viewport point of a menu item, or `null` when it is not open. */
const menuItemPointJS = (action: string) =>
  `(function(){
    var item = document.querySelector('[data-item-action=${action}]');
    if (item === null) return null;
    var r = item.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  })()`;

/** Read the atom sidecar back off the REAL pasteboard, through the parser. */
async function readSidecar(
  app: App,
): Promise<{ text: string; atoms: Array<{ type: string; label: string; value: string }> } | null> {
  // card-dom: shell — `readClipboardAtoms` is the shell's surface verb; the
  // pasteboard it reads is the app's.
  await app.evalJS<null>(
    `(window.__at0925sidecar = undefined,
      window.__tug.readClipboardAtoms().then(function (r) {
        window.__at0925sidecar = JSON.stringify(r);
      }),
      null)`,
  );
  await app.waitForCondition<boolean>(`window.__at0925sidecar !== undefined`, {
    timeoutMs: 8_000,
  });
  return JSON.parse(await app.evalJS<string>(`window.__at0925sidecar`)) as {
    text: string;
    atoms: Array<{ type: string; label: string; value: string }>;
  } | null;
}

/** The annotation a cycle name carries, read off its element. */
const stampJS = (selector: string) =>
  `JSON.stringify((function(){
    var el = document.querySelector(${JSON.stringify(selector)});
    if (el === null) return null;
    return {
      kind: el.getAttribute("data-tug-annotation"),
      id: el.getAttribute("data-cycle-id"),
      name: el.getAttribute("data-cycle-name"),
      root: el.getAttribute("data-cycle-root"),
    };
  })())`;

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at0925",
    checkout: CHECKOUT,
    files: {
      "briefs/open.md": "# Open brief\n\nThe entry still ahead.\n",
      "briefs/dropped.md": "# Dropped brief\n\nThe entry nobody started.\n",
    },
  });
  fixtureDir = seedScratchSession(projectDir(), SID);
  openId = cycleOfOne(OPEN_NAME, "briefs/open.md");
  droppedId = cycleOfOne(DROPPED_NAME, "briefs/dropped.md");
  run(["cycle", "drop", droppedId, "--all"]);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

describe.skipIf(!SHOULD_RUN)("AT0925: a cycle's name is where its atom is picked up", () => {
  test(
    "the name copies as a cycle atom, pastes as a chip, and sends its marker and reference line",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0925-cycle-atom-pickup",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: deckShape(), focusCardId: "S" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A") && window.__tug.assertHostRootRegistered("S")`,
          { timeoutMs: 30_000 },
        );
        // Spawning registers the scratch repo as a workspace, so its cycles
        // reach the aggregate.
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        // S is the composer: bound to the same project, with no live session
        // behind it, its submission is captured and goes to no model.
        await app.bindSession("S", { tugSessionId: SENDER_SID, projectDir: projectDir() });
        const ingest = (decoded: unknown) =>
          app.driveSession("S", { op: "ingestFrame", feedId: CODE_OUTPUT_FEED, decoded });
        await ingest({ type: "replay_started", tug_session_id: SENDER_SID });
        await ingest({
          type: "replay_complete",
          tug_session_id: SENDER_SID,
          count: 0,
          firstLoadedTurnIndex: 0,
          totalTurns: 0,
          hasOlder: false,
        });

        await app.dispatchControlAction("toggle-arcs");
        const rail = kindBody(app, "dashes");
        const OPEN_NAME_SEL = `${RAIL} [data-slot="cycle-surface"][data-cycle="${openId}"] [data-slot="cycle-surface-name"]`;
        const ROW_NAME_SEL = `${RAIL} [data-slot="arcs-dropped"] [data-cycle="${droppedId}"] [data-slot="arcs-closed-name"]`;
        const ROW_SEL = `${RAIL} [data-slot="arcs-dropped"] [data-cycle="${droppedId}"] [data-slot="arcs-closed-row"]`;

        // ── 1. Both names carry the cycle annotation ─────────────────────
        await rail.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(OPEN_NAME_SEL)}) !== null && document.querySelector('${RAIL} [data-slot="arcs-dropped-head"]') !== null`,
          { timeoutMs: 30_000 },
        );
        await rail.click(`${RAIL} [data-slot="arcs-dropped-head"]`);
        // The section opens at the press and animates to its height; a native
        // press waits for it to stand, so the name is where it will stay.
        await rail.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(ROW_NAME_SEL)}) !== null &&
           !document.querySelector('${RAIL} [data-slot="arcs-dropped"]').getAnimations({ subtree: true }).some((a) => a.playState === "running")`,
          { timeoutMs: 15_000 },
        );
        const openStamp = JSON.parse(await rail.evalJS<string>(stampJS(OPEN_NAME_SEL)));
        const rowStamp = JSON.parse(await rail.evalJS<string>(stampJS(ROW_NAME_SEL)));
        note("at0925 stamps", JSON.stringify({ openStamp, rowStamp }));
        expect(openStamp, "the open cycle's head is its atom's source").toEqual({
          kind: "cycle",
          id: openId,
          name: OPEN_NAME,
          root: expect.any(String),
        });
        expect(rowStamp, "and so is the fold row's name").toEqual({
          kind: "cycle",
          id: droppedId,
          name: DROPPED_NAME,
          root: expect.any(String),
        });

        // ── 2. Its menu offers the atom, and the row stays shut ──────────
        await rail.nativeRightClickAtElement(ROW_NAME_SEL);
        await rail.waitForCondition<boolean>(
          `document.querySelector('[data-item-action="copy-annotation-atom"]') !== null`,
          { timeoutMs: 5_000 },
        );
        const labels = JSON.parse(
          await rail.evalJS<string>(
            `JSON.stringify(Array.prototype.map.call(
               document.querySelectorAll('[data-item-action]'),
               function (el) { return (el.textContent || "").trim(); }))`,
          ),
        ) as string[];
        note("at0925 menu", labels.join(" / "));
        expect(labels).toContain("Copy as Atom");
        expect(labels).toContain("Copy Cycle Id");
        expect(
          await rail.evalJS<string | null>(
            `document.querySelector(${JSON.stringify(ROW_SEL)}).closest(".tug-accordion-item").getAttribute("data-state")`,
          ),
          "a right-click on the name does not open the row",
        ).toBe("closed");

        // ── 3. Copy as Atom puts the cycle atom on the pasteboard ────────
        const point = await rail.evalJS<{ x: number; y: number } | null>(
          menuItemPointJS("copy-annotation-atom"),
        );
        expect(point).not.toBeNull();
        await rail.nativeClick(point as { x: number; y: number });
        const sidecar = await readSidecar(app);
        note("at0925 sidecar", JSON.stringify(sidecar));
        expect(sidecar?.atoms.length).toBe(1);
        expect(sidecar?.atoms[0]).toMatchObject({
          type: "cycle",
          label: DROPPED_NAME,
          value: droppedId,
        });

        // ── 4. A paste into the composer rebuilds the chip ───────────────
        //
        // An EMPTY `clipboardData` is the real gesture's shape inside Tug.app:
        // the sidecar is on the pasteboard, and WebKit hides it from the event.
        const sender = app.body("S");
        await sender.focusElement(COMPOSER);
        await sender.evalJS<null>(`(function(){
          var cm = document.querySelector(${JSON.stringify(COMPOSER)});
          cm.dispatchEvent(new ClipboardEvent("paste", {
            bubbles: true, cancelable: true, clipboardData: new DataTransfer(),
          }));
          return null;
        })()`);
        await sender.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(CYCLE_CHIP)}) !== null`,
          { timeoutMs: 8_000 },
        );
        expect(
          await sender.evalJS<string | null>(
            `document.querySelector(${JSON.stringify(CYCLE_CHIP)}).getAttribute("data-atom-value")`,
          ),
        ).toBe(droppedId);

        // ── 5. Submitted, the marker and its reference line ride out ─────
        //
        // The chip asked the server on mounting; send once the real answer
        // has settled, so the line carries a verdict and not `unverified`.
        await sender.waitForCondition<boolean>(
          `window.__tug.cycleCitationStatus(${JSON.stringify(droppedId)}) === "found"`,
          { timeoutMs: 15_000 },
        );
        await sender.evalJS<null>(
          `(function () {
            (document.activeElement || document.body).dispatchEvent(new KeyboardEvent("keydown", {
              key: "Enter", code: "Enter", shiftKey: true, bubbles: true, cancelable: true,
            }));
            return null;
          })()`,
        );
        await sender.waitForCondition<boolean>(
          `window.__tug.lastSentUserMessage("S") !== null`,
          { timeoutMs: 10_000 },
        );
        const wire = JSON.parse(
          (await sender.evalJS<string>(`window.__tug.lastSentUserMessage("S")`))!,
        ) as { type: string; content: Array<{ type: string; text?: string }> };
        const texts = wire.content.map((block) => block.text ?? "");
        note("at0925 wire", JSON.stringify(texts).slice(0, 900));
        expect(texts.slice(0, -1).join("")).toContain(`\`@cycle:${droppedId}\``);
        const block = texts[texts.length - 1] ?? "";
        expect(block.startsWith("<!-- tug:cycle-refs -->")).toBe(true);
        expect(block).toContain(`- @cycle:${droppedId} — name "${DROPPED_NAME}", project `);
        expect(block).toContain(", 0 of 1 landed, closed, verdict: ");
        expect(block).toContain(`— read: tugtool cycle show ${droppedId}`);
        expect(block).not.toContain("unverified");
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
