/**
 * at0965-cycle-stub.test.ts — a cycle whose work is all stubs, promised and
 * not yet briefed, on the Cycles & Arcs card and the Session card's shade.
 *
 * The fixture is a real cycle written through `tugtool`: a sketch, the
 * roadmap brief recorded from it as entry 1, three stubs the roadmap
 * promises (`brief stub`), two in the group `Rename stages` and one in
 * none, and entry 1 dropped, so nothing is running, ready or waiting and
 * every entry left is a stub.
 *
 * What only the rendered surfaces can say, and so what is asserted here:
 *
 *   1. The card's name line counts the scoped work and beside it the stubs,
 *      `0/1 +3` in its tally, and with nothing in hand the cycle says so in
 *      one sentence, `Nothing is ready. 3 stubs need a brief; pick any.`
 *   2. The card's map stands the three in the stubs' plane under the graph,
 *      under one heading, `3 stubs · 3 can be briefed`, on the map's one
 *      left edge, each tile's callsign standing on a dotted edge. Until
 *      2026-12-30 they stood on two shelves, one per group, headed
 *      `Rename stages · 2 stubs · any order` and `1 stub`: the shelf rule
 *      was reversed so the map can draw the order among stubs.
 *   3. A press on a stub's tile opens its line, which says `Stub` once, on a
 *      row of its own under the name, and adds no sentence saying it again:
 *      the `Promised by` and `Group` rows, the command
 *      `/brief <cycle>/2`, and Brief in its verb row, which opens a new
 *      session, at the trailing edge, with Drop alone at the leading edge.
 *   4. On the shade the same tile, pressed, puts the entry on the line, and
 *      the shade's foot holds Drop then Brief: one Brief, which opens a new
 *      session (the Brief that seeded the followed card was removed
 *      2026-12-19).
 *   5. Taken up by the card's own session, the entry's Stop stands in Brief's
 *      place on both, with no Drop. A press on it lets the entry go, and Drop
 *      and Brief are back.
 *   6. Given an order, the third stub put in a group of its own and made to
 *      wait on the second, the plane says which stubs go first: the two that
 *      wait on nothing wear the pencil badge and the one that waits wears
 *      none, a wire joins it to the stub it waits on, and the heading counts
 *      `3 stubs · 2 can be briefed`. The card's marks are discs, so each
 *      one's hover copy says its group; a titled tile saying it is
 *      `at1009-cycles-deck-card-fits`'s to show.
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
  run(["brief", "stub", BRIEF, "the motion pass", "the CSS pass", "--group", "Rename stages"]);
  run(["brief", "stub", BRIEF, "the docs pass"]);
  run(["cycle", "drop", cycleId, "1"]);
  fixtureDir = seedScratchSession(projectDir(), SID);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

describe.skipIf(!SHOULD_RUN)("AT0965: a stub stands in the stubs' plane and opens to how to brief it", () => {
  test(
    "the card counts the stubs and draws them as a plane of their own, and an opened stub names the brief it came from and its command; the shade's foot offers Brief",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      seedShadePage(tugbankPath, "cycle");
      const app = await launchTugApp({
        testName: "at0965-cycle-stub",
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
          `document.querySelectorAll(${JSON.stringify(`${CARD_MAP} .cycle-map-tile[data-state="stub"]`)}).length === 3`,
          { timeoutMs: 30000 },
        );

        // ── 1 and 2. The count, the sentence, and the stubs' plane ─────────
        const glance = await card.evalJS<{
          count: string;
          rest: string;
          heads: string[];
          dotted: string[];
          shelves: number;
          planed: number;
          offEdge: number;
          past: number;
        }>(
          `(() => {
             const surface = document.querySelector(${JSON.stringify(SURFACE)});
             const map = document.querySelector(${JSON.stringify(CARD_MAP)});
             const text = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
             return {
               count: text(surface.querySelector('[data-slot="cycle-surface-landed"]')),
               rest: text(surface.querySelector('[data-slot="cycle-rail-rest"]')),
               heads: Array.from(map.querySelectorAll('[data-slot="cycle-map-stubs-head"]')).map(text),
               dotted: Array.from(map.querySelectorAll('.cycle-map-tile[data-state="stub"] .tug-callsign')).map((t) => getComputedStyle(t).borderTopStyle),
               shelves: map.querySelectorAll('[data-slot="cycle-map-shelf"]').length,
               planed: map.querySelectorAll('.cycle-map-plane[data-stubs] .cycle-map-tile[data-state="stub"]').length,
               offEdge: (() => {
                 const words = map.querySelector('[data-slot="cycle-map-stubs-head"] .cycle-map-shelf-words');
                 const lefts = Array.from(map.querySelectorAll(".cycle-map-plane[data-stubs] .cycle-map-tile")).map((t) => t.getBoundingClientRect().left);
                 return words === null || lefts.length === 0 ? -1 : Math.abs(words.getBoundingClientRect().left - Math.min(...lefts));
               })(),
               past: map.scrollWidth - map.clientWidth,
             };
           })()`,
        );
        note(`card: ${JSON.stringify(glance)}`);
        expect(glance.count, "the scoped work, and beside it the stubs").toBe("0/1 +3");
        expect(glance.rest, "nothing in hand, said in one sentence").toBe("Nothing is ready. 3 stubs need a brief; pick any.");
        expect(glance.shelves, "no stub stands on a shelf").toBe(0);
        expect(glance.planed, "every stub stands in the stubs' plane").toBe(3);
        expect(glance.heads, "the plane has one heading: the stubs, and those that can be briefed").toEqual([
          "3 stubs · 3 can be briefed",
        ]);
        expect(glance.offEdge, "the heading and the first stub share the map's one left edge").toBeLessThanOrEqual(1);
        expect(glance.past, "nothing scrolls sideways").toBeLessThanOrEqual(0);
        expect(glance.dotted, "every stub's callsign stands on a dotted edge").toEqual(["dotted", "dotted", "dotted"]);

        // ── 3. An opened stub ─────────────────────────────────────────────
        await card.click(`${CARD_MAP} .cycle-map-tile[data-key="e2"]`);
        const STUB = `${SURFACE} [data-asset="e2"] [data-slot="cycle-arc-stub"]`;
        await card.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(STUB)}) !== null`, {
          timeoutMs: 10000,
        });
        const opened = await card.evalJS<{
          stands: string;
          says: number;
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
               says: (text(line).match(/stub|needs a brief|no brief/gi) ?? []).length,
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
                 const gap = brief.getBoundingClientRect().left - drop.getBoundingClientRect().right;
                 return gap > 0 && gap < 12 &&
                   Math.abs(brief.getBoundingClientRect().right - r.right) < 1;
               })(),
             };
           })()`,
        );
        note(`opened: ${JSON.stringify(opened)}`);
        expect(opened.stands, "no sentence says it a second time").toBe("");
        expect(opened.says, "the line says it is a stub once").toBe(1);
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

        // ── 6. An order among the stubs, across two groups ────────────────
        for (const args of [
          ["cycle", "group", cycleId, "4", "--label", "Docs"],
          ["cycle", "wait", cycleId, "4", "3"],
        ]) {
          tugtool(args, {
            cwd: projectDir(),
            binaryRoot: scratch?.cli.binaryRoot,
            env: { ...scratch?.cli.env, TUG_SESSION_ID: SID },
          });
        }
        const HEAD = `${CARD_MAP} [data-slot="cycle-map-stubs-head"]`;
        await card.waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(HEAD)})?.textContent ?? "").replace(/\\s+/g, " ").trim() === "3 stubs · 2 can be briefed"`,
          { timeoutMs: 15000 },
        );
        const ORDERED = (map: string): string => `(() => {
           const map = document.querySelector(${JSON.stringify(map)});
           const tiles = Array.from(map.querySelectorAll('.cycle-map-plane[data-stubs] .cycle-map-tile[data-state="stub"]'));
           const numbers = (s) => (s ?? "").split(" ").map((t) => t.replace(/\\D/g, "")).filter((t) => t !== "");
           return {
             size: map.dataset.size,
             marked: tiles.filter((t) => t.hasAttribute("data-briefable")).map((t) => t.dataset.key),
             badged: tiles.filter((t) => t.querySelector('[data-slot="cycle-map-badge"][data-state="briefable"]') !== null).map((t) => t.dataset.key),
             copies: Array.from(document.querySelectorAll('[data-slot="cycle-map-copies"] .cycle-map-copy[data-key]'))
               .filter((c) => c.querySelector('[data-slot="cycle-map-copy-group"]') !== null)
               .map((c) => c.dataset.key + ": " + c.querySelector('[data-slot="cycle-map-copy-group"]').textContent),
             wires: Array.from(map.querySelectorAll(".cycle-map-plane[data-stubs] .cycle-map-wire")).flatMap((w) =>
               numbers(w.dataset.from).flatMap((from) => numbers(w.dataset.to).map((to) => [from, to].sort().join("-")))),
             heights: [...new Set(tiles.map((t) => Math.round(t.getBoundingClientRect().height)))].length,
           };
         })()`;
        interface Ordered {
          size: string;
          marked: string[];
          badged: string[];
          copies: string[];
          wires: string[];
          heights: number;
        }
        const onCard = await card.evalJS<Ordered>(ORDERED(CARD_MAP));
        note(`ordered, card: ${JSON.stringify(onCard)}`);
        expect(onCard.size, "the card's marks are discs").toBe("compact");
        expect(onCard.marked.sort(), "the stubs that wait on nothing can be briefed").toEqual(["e2", "e3"]);
        expect(onCard.badged.sort(), "and wear the pencil; the one that waits wears none").toEqual(["e2", "e3"]);
        expect(onCard.wires, "a wire joins the stub that waits to the one it waits on").toEqual(["3-4"]);
        expect(onCard.copies.sort(), "a disc's hover copy says its group").toEqual([
          "e2: Rename stages",
          "e3: Rename stages",
          "e4: Docs",
        ]);
        expect(onCard.heights, "and the tiles keep one height").toBe(1);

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
