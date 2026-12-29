/**
 * AT1032: the project's own open questions and checklists on the sidebar
 * Cycles & Arcs card.
 *
 * The fixture is a project with no cycle, written through `tugtool`: a spike
 * with two options, a standing list and a list that finishes.
 *
 *   1. The card draws Open Questions, then Checklists, each with its count,
 *      and a row for each record naming its project and how it stands.
 *   2. A list opens to the body a cycle's map opens. A standing one has no
 *      order control. An item added is counted on its row, and checking every
 *      item leaves the list where it is.
 *   3. A list that finishes leaves the card with its last item.
 *   4. The question opens to its options, with no Blocks or Informs, and
 *      leaves the card once it is answered, its section with it.
 *   5. Drop… asks first. Cancel drops nothing; Drop takes the list off the
 *      card, and the card then has nothing to draw.
 *
 * @covers tugdeck/src/components/arcs/own-work.tsx
 * @covers tugdeck/src/components/arcs/arcs-card.css
 * @covers tugdeck/src/components/arcs/arcs-projection.ts
 * @covers tugdeck/src/components/arcs/arcs-open.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/spike-body.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/checklist-body.tsx
 * @covers tugdeck/src/lib/work-press.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

import { launchTugApp, note, type BodyApp } from "./_harness";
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
import { chooseCycleOption } from "./cycle-rail-options-fixture";
import { restoreSettled } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "a7c0d1ea-0000-4000-8000-000000001032";
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
const QUESTION = "Is the new page parser worth a cycle of its own?";

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
let spike = "";
let bugs = "";
let tidy = "";

/** Record one, and its id. */
function record(args: string[]): string {
  const said = tugtool([...args, "--json"], {
    cwd: scratch?.repo ?? "",
    binaryRoot: scratch?.cli.binaryRoot,
    env: { ...scratch?.cli.env, TUG_SESSION_ID: SID },
  });
  const id = /"id":\s*"([0-9a-f]{8})"/.exec(said)?.[1];
  if (id === undefined) throw new Error(`no id in ${said}`);
  return id;
}

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({ prefix: "at1032", checkout: CHECKOUT, files: {} });
  fixtureDir = seedScratchSession(scratch.repo, SID);
  spike = record(["spike", "record", QUESTION, "--code", "Parse a day of pages", "--option", "Yes", "--option", "No"]);
  bugs = record(["checklist", "record", "Bugs", "--item", "The title is cut", "--standing"]);
  tidy = record(["checklist", "record", "Tidy up", "--item", "Name the files"]);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

const CARD = ".arcs-section";
const rowOf = (id: string): string => `${CARD} [data-slot="arcs-own-item"][data-work="${id}"]`;

interface Row {
  id: string;
  title: string;
  note: string;
  open: boolean;
}

interface Drawn {
  sections: { section: string; title: string; rows: Row[] }[];
  empty: boolean;
}

const READ = `(() => ({
  sections: Array.from(document.querySelectorAll('${CARD} .arcs-section-item')).map((el) => ({
    section: el.dataset.section,
    title: el.querySelector(".arcs-section-title").textContent,
    rows: Array.from(el.querySelectorAll('[data-slot="arcs-own-item"]')).map((row) => ({
      id: row.dataset.work,
      title: row.querySelector('[data-slot="arcs-own-title"]').textContent,
      note: row.querySelector('[data-slot="arcs-own-note"]').textContent,
      open: row.dataset.open === "true",
    })),
  })),
  empty: document.querySelector('${CARD} [data-slot="arcs-empty"]') !== null,
}))()`;

/** What the card draws, once `holds` is true of it as `s`, with `row(id)` finding a row. */
async function drawnWhen(page: BodyApp, holds: string): Promise<Drawn> {
  await page.waitForCondition<boolean>(
    `(() => {
      const s = ${READ};
      const row = (id) => s.sections.flatMap((one) => one.rows).find((one) => one.id === id);
      return (${holds});
    })()`,
    { timeoutMs: 15_000 },
  );
  return page.evalJS<Drawn>(READ);
}

/** Press a row's header, and wait for its body to stand still. */
async function openRow(page: BodyApp, id: string): Promise<void> {
  await page.click(`${rowOf(id)} [data-slot="arcs-own-note"]`);
  await page.waitForCondition<boolean>(
    `(() => {
      const r = document.querySelector('${rowOf(id)} .arcs-own-body')?.getBoundingClientRect();
      if (!r) return false;
      const at = [r.left, r.top, r.height].join();
      const was = window.__at1032Still;
      if (!was || was.at !== at) { window.__at1032Still = { at, since: performance.now() }; return false; }
      return r.height > 0 && performance.now() - was.since > 200;
    })()`,
    { timeoutMs: 5_000 },
  );
}

describe.skipIf(!SHOULD_RUN)("AT1032: the project's own questions and lists", () => {
  test(
    "stand on the sidebar card, are worked there, and leave it when they are finished or dropped",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at1032-project-questions-and-lists",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: sessionCardShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: scratch?.repo ?? "" });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        await restoreSettled(app, "A");
        await app.dispatchControlAction("toggle-arcs");
        const card = kindBody(app, "dashes");
        const project = basename(scratch?.repo ?? "");

        // ── 1. The sections and their rows ─────────────────────────────────
        const first = await drawnWhen(card, "s.sections.length === 2");
        note("at1032 first", JSON.stringify(first));
        const [questions, lists] = first.sections;
        expect(questions).toEqual({
          section: "questions",
          title: "Open Questions1",
          rows: [{ id: spike, title: QUESTION, note: `${project} · 2 options`, open: false }],
        });
        expect([lists!.section, lists!.title]).toEqual(["lists", "Checklists2"]);
        // Both were recorded in one breath, so their order is not asked.
        expect([...lists!.rows].sort((a, b) => a.title.localeCompare(b.title))).toEqual([
          { id: bugs, title: "Bugs", note: `${project} · standing · 1 open`, open: false },
          { id: tidy, title: "Tidy up", note: `${project} · 1 open`, open: false },
        ]);

        expect(
          await card.evalJS<boolean>(`Array.from(document.querySelectorAll('${CARD} [data-slot="arcs-own-item"]')).every((el) => {
            const menu = el.querySelector('[data-slot="cycle-rail-options"]').getBoundingClientRect();
            const row = el.querySelector(".arcs-own-row").getBoundingClientRect();
            const item = el.getBoundingClientRect();
            return Math.abs(menu.right - row.right) <= 1 && item.right - row.right < 60;
          })`),
          "each row fills the card, its menu at the far end",
        ).toBe(true);

        // ── 2. The standing list ───────────────────────────────────────────
        await openRow(card, bugs);
        expect(
          await card.evalJS<unknown>(`(() => {
            const body = document.querySelector('${rowOf(bugs)} [data-slot="checklist-body"]');
            return {
              name: body.querySelector('[data-slot="checklist-name"]') !== null,
              order: body.querySelector('[data-slot="checklist-order"]') !== null,
              add: body.querySelector('[data-slot="checklist-add"]') !== null,
            };
          })()`),
          "the row says its name, and it is asked for no order",
        ).toEqual({ name: false, order: false, add: true });
        const FIELD = `${rowOf(bugs)} [data-slot="checklist-add"] input`;
        await card.nativeClickAtElement(FIELD);
        await card.waitForCondition<boolean>(`document.activeElement === document.querySelector('${FIELD}')`, { timeoutMs: 5_000 });
        await card.nativeType("The caret jumps");
        await card.waitForCondition<boolean>(`document.querySelector('${FIELD}').value === "The caret jumps"`, { timeoutMs: 5_000 });
        await app.nativeKey("Return");
        await drawnWhen(card, `row("${bugs}")?.note.endsWith("standing · 2 open")`);
        for (const n of [1, 2]) await card.click(`${rowOf(bugs)} [data-item="${n}"] [data-slot="tug-checkbox"]`);
        const done = await drawnWhen(card, `row("${bugs}")?.note.endsWith("standing · nothing open")`);
        expect(done.sections[1]!.rows.find((row) => row.id === bugs)?.open, "it stays, and stays open").toBe(true);

        // ── 3. A list that finishes ────────────────────────────────────────
        await openRow(card, tidy);
        await openRow(card, spike);
        const kept = join(tmpdir(), "at1032-rail.png");
        copyFileSync((await card.screenshot()).path, kept);
        note("at1032 rail", kept);
        await card.click(`${rowOf(tidy)} [data-item="1"] [data-slot="tug-checkbox"]`);
        const finished = await drawnWhen(card, `row("${tidy}") === undefined`);
        expect(finished.sections.map((s) => s.title)).toEqual(["Open Questions1", "Checklists1"]);

        // ── 4. The question ────────────────────────────────────────────────
        expect(
          await card.evalJS<unknown>(`(() => {
            const body = document.querySelector('${rowOf(spike)} [data-slot="spike-body"]');
            return {
              options: Array.from(body.querySelectorAll(".spike-body-label")).map((el) => el.textContent),
              effect: body.querySelector('[data-slot="spike-effect"]') !== null,
            };
          })()`),
          "nothing can wait on it, so it neither blocks nor informs",
        ).toEqual({ options: ["Yes", "No"], effect: false });
        await card.click(`${rowOf(spike)} [data-radio-value="1"]`);
        await card.click(`${rowOf(spike)} [data-slot="spike-acts"] button:not([disabled])`);
        const answered = await drawnWhen(card, "s.sections.length === 1");
        expect(answered.sections[0]!.title).toBe("Checklists1");

        // ── 5. Drop ────────────────────────────────────────────────────────
        const CONFIRM = `${rowOf(bugs)} [data-slot="arcs-own-confirm"]`;
        const press = (label: string): Promise<unknown> =>
          card.evalJS(
            `Array.from(document.querySelectorAll('${CONFIRM} button')).find((b) => b.textContent.trim() === "${label}").click()`,
          );
        const asked = `document.querySelector('${CONFIRM}')`;
        await chooseCycleOption(card, rowOf(bugs), "drop");
        await card.waitForCondition<boolean>(`${asked} !== null`, { timeoutMs: 5_000 });
        expect(await card.evalJS<string>(`${asked}.querySelector('[role="status"]').textContent`)).toBe(
          "Drop this list? Nothing undrops.",
        );
        await press("Cancel");
        await card.waitForCondition<boolean>(`${asked} === null`, { timeoutMs: 5_000 });
        expect((await card.evalJS<Drawn>(READ)).sections[0]!.rows.map((row) => row.id), "Cancel drops nothing").toEqual([bugs]);
        await chooseCycleOption(card, rowOf(bugs), "drop");
        await card.waitForCondition<boolean>(`${asked} !== null`, { timeoutMs: 5_000 });
        await press("Drop");
        expect(await drawnWhen(card, "s.empty")).toEqual({ sections: [], empty: true });
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
