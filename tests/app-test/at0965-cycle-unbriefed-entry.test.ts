/**
 * at0965-cycle-unbriefed-entry.test.ts — a cycle whose work is promised and
 * not yet briefed, on the Cycles & Arcs card and the Session card's shade.
 *
 * The fixture is a real cycle written through `tugtool`: a sketch, the
 * roadmap brief recorded from it as entry 1, three pieces the roadmap
 * promises (`brief promise`), two in the group `Rename stages` and one in
 * none, and entry 1 dropped, so nothing is running, ready or waiting and
 * every entry left needs a brief.
 *
 * What only the rendered surfaces can say, and so what is asserted here:
 *
 *   1. The card's name line counts the scoped work and beside it what still
 *      needs a brief, `0/1 +3` in its tally, and with nothing in hand the
 *      cycle says so in one sentence, `Nothing is ready. 3 entries need a
 *      brief; pick any.`
 *   2. The card's map stands the three on two shelves under the graph,
 *      headed `Rename stages · 2 to brief · any order` and `To brief · 1`,
 *      each tile's callsign standing on a dotted edge.
 *   3. A press on an unbriefed tile opens its line, which says `Needs a
 *      brief` once, on a row of its own under the name, and adds no sentence
 *      saying it again: the `Promised by` and `Group` rows, the command
 *      `/brief <cycle>/2`, and Brief in its verb row, which opens a new
 *      session, at the trailing edge, with Drop alone at the leading edge.
 *   4. On the shade the same tile, pressed, puts the entry on the line, and
 *      the shade's foot holds Drop then Brief: one Brief, which opens a new
 *      session (the Brief that seeded the followed card was removed
 *      2026-12-19).
 *   5. Taken up by the card's own session, the entry's Stop stands in Brief's
 *      place on both, with no Drop. A press on it lets the entry go, and Drop
 *      and Brief are back.
 *
 * Each body's own paint is kept, the card at `$TMPDIR/at0965-card.png` and
 * the Session card with its shade at `$TMPDIR/at0965-shade.png`, for a
 * person to look at the first drawing of the mark. The window's snapshot
 * would be the shell page alone, which paints no card body.
 *
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-layout.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-well.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-read.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-lines.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-arc-line.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-arc-line.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-start-button.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-rail.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-mapped.tsx
 * @covers tugdeck/src/lib/arc-statement.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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
import { seedShadePage } from "./cycle-shade-page-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000965";
const CYCLE_NAME = "at0965-cycle";
const BRIEF = "briefs/at0965-roadmap-brief.md";

const CARD = ".arcs-section";
const SURFACE = `${CARD} [data-slot="cycle-surface"]`;
const CARD_MAP = `${SURFACE} [data-slot="cycle-map"]`;
/** The Session card's shade, and the map it draws. */
const SHADE_BODY = '[data-card-id="A"] [data-slot="session-cycle-shade"]';
const SHADE_MAP = `${SHADE_BODY} [data-slot="cycle-map"]`;

/** This checkout — the build under test, and never the tree a cycle is cut in. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
let cycleId = "";
const projectDir = (): string => scratch?.repo ?? "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({ prefix: "at0965", checkout: CHECKOUT });
  const cli = scratch.cli;
  const run = (args: string[], stdin?: string): string =>
    // As the card's session: a cycle is filed under the session that wrote it,
    // which is how a session bound to no arc finds its cycle on its shade.
    tugtool(args, { cwd: projectDir(), binaryRoot: cli.binaryRoot, env: { ...cli.env, TUG_SESSION_ID: SID }, stdin }).trim();

  mkdirSync(join(projectDir(), "briefs"), { recursive: true });
  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const sketch = run(["sketch", "record"], "Rename the stages.\n\nOne brief for each.\n").split(/\s+/)[1] ?? "";
  cycleId = run(["cycle", "create", "--name", CYCLE_NAME]);
  run(["cycle", "add-sketch", cycleId, sketch]);
  writeFileSync(join(projectDir(), BRIEF), "# The roadmap\n\nThree passes follow.\n");
  run(["brief", "record", BRIEF, "--sketch", sketch, "--cycle", cycleId]);
  run(["brief", "promise", BRIEF, "the motion pass", "the CSS pass", "--group", "Rename stages"]);
  run(["brief", "promise", BRIEF, "the docs pass"]);
  run(["cycle", "drop", cycleId, "1"]);
  fixtureDir = seedScratchSession(projectDir(), SID);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

describe.skipIf(!SHOULD_RUN)("AT0965: an unbriefed entry stands on a shelf and opens to how to brief it", () => {
  test(
    "the card counts what needs a brief, shelves the promises, and an opened promise names its brief and its command; the shade's foot offers Brief",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      seedShadePage(tugbankPath, "cycle");
      const app = await launchTugApp({
        testName: "at0965-cycle-unbriefed-entry",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: sessionCardShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 15000 });

        await app.dispatchControlAction("toggle-arcs");
        const card = kindBody(app, "dashes");
        await card.waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(`${CARD_MAP} .cycle-map-tile[data-state="unbriefed"]`)}).length === 3`,
          { timeoutMs: 30000 },
        );

        // ── 1 and 2. The count, the sentence, and the shelves ──────────────
        const glance = await card.evalJS<{
          count: string;
          rest: string;
          heads: string[];
          dotted: string[];
          shelves: number;
        }>(
          `(() => {
             const surface = document.querySelector(${JSON.stringify(SURFACE)});
             const map = document.querySelector(${JSON.stringify(CARD_MAP)});
             const text = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
             return {
               count: text(surface.querySelector('[data-slot="cycle-surface-landed"]')),
               rest: text(surface.querySelector('[data-slot="cycle-rail-rest"]')),
               heads: Array.from(map.querySelectorAll(".cycle-map-shelf-head")).map(text),
               dotted: Array.from(map.querySelectorAll('.cycle-map-tile[data-state="unbriefed"] .tug-callsign')).map((t) => getComputedStyle(t).borderTopStyle),
               shelves: map.querySelectorAll('[data-slot="cycle-map-shelf"]').length,
             };
           })()`,
        );
        note(`card: ${JSON.stringify(glance)}`);
        expect(glance.count, "the scoped work, and beside it what needs a brief").toBe("0/1 +3");
        expect(glance.rest, "nothing in hand, said in one sentence").toBe("Nothing is ready. 3 entries need a brief; pick any.");
        expect(glance.shelves, "one shelf per group, and one for none").toBe(2);
        expect(glance.heads, "each shelf headed by its group and count").toEqual([
          "Rename stages · 2 to brief · any order",
          "To brief · 1",
        ]);
        expect(glance.dotted, "every promise's callsign stands on a dotted edge").toEqual(["dotted", "dotted", "dotted"]);

        // ── 3. An opened promise ──────────────────────────────────────────
        await card.click(`${CARD_MAP} .cycle-map-tile[data-key="e2"]`);
        const PROMISE = `${SURFACE} [data-asset="e2"] [data-slot="cycle-arc-promise"]`;
        await card.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(PROMISE)}) !== null`, {
          timeoutMs: 10000,
        });
        const opened = await card.evalJS<{
          stands: string;
          needs: number;
          stacked: boolean;
          rows: string[];
          command: string;
          briefNew: boolean;
          dropLeads: boolean;
        }>(
          `(() => {
             const line = document.querySelector(${JSON.stringify(`${SURFACE} [data-asset="e2"]`)});
             const text = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
             return {
               stands: text(line.querySelector('[data-slot="cycle-arc-stands"]')),
               needs: (text(line).match(/needs a brief|no brief/gi) ?? []).length,
               stacked: line.querySelector('[data-slot="cycle-arc-head"]')?.hasAttribute("data-stacked") === true,
               rows: Array.from(line.querySelectorAll(".cycle-arc-named > dt")).map(text),
               command: text(line.querySelector('[data-slot="cycle-arc-brief-command"]')),
               briefNew: line.querySelector('[data-slot="cycle-arc-brief-new"] button') !== null,
               dropLeads: (() => {
                 const row = line.querySelector('[data-slot="cycle-arc-verbs"]');
                 const drop = row?.querySelector('[data-slot="cycle-surface-drop"]');
                 const brief = row?.querySelector('[data-slot="cycle-arc-brief-new"]');
                 if (!row || !drop || !brief) return false;
                 const r = row.getBoundingClientRect();
                 return Math.abs(drop.getBoundingClientRect().left - r.left) < 1 &&
                   Math.abs(brief.getBoundingClientRect().right - r.right) < 1;
               })(),
             };
           })()`,
        );
        note(`opened: ${JSON.stringify(opened)}`);
        expect(opened.stands, "no sentence says it a second time").toBe("");
        expect(opened.needs, "the line says it needs a brief once").toBe(1);
        expect(opened.stacked, "on a row of its own under the name").toBe(true);
        expect(opened.rows, "where it came from, as named rows").toEqual(["Promised by", "Group"]);
        expect(opened.command, "the command that briefs it").toBe(`/brief ${cycleId}/2`);
        expect(opened.briefNew, "Brief opens a new session, and needs no followed card").toBe(true);
        expect(opened.dropLeads, "Drop at the leading edge, Brief at the trailing").toBe(true);

        // ── 4. The shade's foot ───────────────────────────────────────────
        const shade = app.body("A");
        await shade.waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(`${SHADE_BODY} [data-slot="cycle-surface-name"]`)})?.textContent ?? "").includes(${JSON.stringify(CYCLE_NAME)})`,
          { timeoutMs: 30000 },
        );
        await app.dispatchControlAction("toggle-arc-shade");
        const SHADE_TILE = `${SHADE_MAP} .cycle-map-tile[data-key="e2"]`;
        await shade.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(SHADE_TILE)}) !== null`, {
          timeoutMs: 10000,
        });
        await shade.click(SHADE_TILE);
        const FOOT = `${SHADE_BODY} [data-slot="cycle-shade-foot"]`;
        await shade.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(`${FOOT} [data-slot="cycle-arc-brief-new"]`)}) !== null`,
          { timeoutMs: 10000 },
        );
        const foot = await shade.evalJS<string[]>(
          `Array.from(document.querySelectorAll(${JSON.stringify(`${FOOT} [data-slot="cycle-arc-verbs"] button`)})).map((b) => (b.textContent ?? "").trim())`,
        );
        note(`shade foot: ${JSON.stringify(foot)}`);
        expect(foot, "Drop leads, one Brief trails").toEqual(["Drop", "Brief"]);

        // ── 5. Being briefed: Stop, and only then Drop ────────────────────
        tugtool(["brief", "take", `${cycleId}/2`], {
          cwd: projectDir(),
          binaryRoot: scratch?.cli.binaryRoot,
          env: { ...scratch?.cli.env, TUG_SESSION_ID: SID },
        });
        const LINE_VERBS = `${SURFACE} [data-asset="e2"] [data-slot="cycle-arc-verbs"]`;
        const FOOT_VERBS = `${FOOT} [data-slot="cycle-arc-verbs"]`;
        const offers = (verbs: string, words: readonly string[]): string =>
          `JSON.stringify(Array.from(document.querySelectorAll(${JSON.stringify(`${verbs} button`)})).map((b) => (b.textContent ?? "").trim()).filter((t) => t !== "")) === ${JSON.stringify(JSON.stringify(words))}`;
        await card.waitForCondition<boolean>(offers(LINE_VERBS, ["Stop"]), { timeoutMs: 10000 });
        await shade.waitForCondition<boolean>(offers(FOOT_VERBS, ["Stop"]), { timeoutMs: 10000 });
        await card.click(`${LINE_VERBS} [data-slot="cycle-arc-brief-stop"] button`);
        await card.waitForCondition<boolean>(offers(LINE_VERBS, ["Drop", "Brief"]), { timeoutMs: 10000 });
        await shade.waitForCondition<boolean>(offers(FOOT_VERBS, ["Drop", "Brief"]), { timeoutMs: 10000 });

        for (const [name, body] of [["card", card], ["shade", shade]] as const) {
          const shot = await body.screenshot();
          const kept = join(tmpdir(), `at0965-${name}.png`);
          copyFileSync(shot.path, kept);
          note(`screenshot: ${kept}`);
        }
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
