/**
 * sc-cycle.test.ts — the site's cycle still: a run of related arcs drawn as
 * its map, on the Cycles & Arcs card and in the cycle shade of the Session
 * card working one of its arcs.
 *
 * A site tool, not a test of the app: it stages a scene and takes a still,
 * and its one assertion is that the still was written. Run by path, once per
 * mode (`_site-clips.ts` has the invocation); skips unless the runner and
 * both site variables are set.
 *
 * The cycle is real, written through the verbs that write one in life, in a
 * scratch repository named `harbor` (the card prints a project's last path
 * segment): `tugtool sketch record` keeps two sketches, the second following
 * the first; `tugtool cycle` opens the cycle and gives it six entries, each
 * its own brief, with their waits; the first two arcs are created, given a
 * round, attached and joined, so they read landed; the third is created,
 * walked two steps into a five-step task list through `arc step`, attached,
 * and bound to the Session card's session, so it reads running in this
 * session; the other three are left as the waits make them, one ready and
 * two waiting. Nothing is drawn by hand: every state on the map is the
 * cycle's own reading of the arc log.
 *
 * The scene: the Cycles & Arcs card on the left rail and the Session card
 * beside it, its cycle shade raised from the CYCLE:ARC cell and turned to the
 * Cycle page, so the map stands at full scale in the shade and compact on
 * the card. The session's transcript is a short seeded exchange about the
 * run. The still is the whole content area.
 *
 * @visible
 */

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { note } from "../_harness";
import { claudeProjectDir } from "../_harness/claude-home";
import { onTestRunEnd } from "../_harness/test-cleanup";
import {
  appendArcLogLine,
  arcBriefPath,
  arcLogPath,
  arcTasksPath,
  bindArc,
  commitRound,
  createArc,
  fixturePlanDocument,
  makeArcScratchRepo,
  rmArcScratchRepo,
  tugtool,
  type ArcScratchRepo,
} from "../arc-fixture";
import { pollFor } from "../body-grounding/_frames";
import { kindPane } from "../body-grounding/_kinds";
import { shadePageDrawn, shadePageSegment } from "../cycle-shade-page-fixture";
import { RUNS, launchForMode, outDirFor, stillTo } from "./_site-clips";

const TEST_TIMEOUT_MS = 180_000;
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", "..", ".."));

const CARD = "sc-cycle";
const RAIL = "sc-cycle-arcs";
const SID = "5c1c0000-0000-4000-8000-0000000000c1";
const CONTENT_SIZE = { width: 1320, height: 960 };

const CYCLE_NAME = "Offline tide tables";
const SKETCHES = [
  "# Make the tide tables work offline\n\nA harbor master on the water often has no signal. The tide tables should keep working from what was fetched last, and say how old it is.\n",
  "# Keep the cache small\n\nA year of predictions for every station is more than anyone needs. Keep what people open.\n",
];

interface Entry {
  brief: string;
  title: string;
  waits: number[];
  from: "A" | "B";
  /** The arc that carries it, and how far it got. */
  arc?: { name: string; landed: true } | { name: string; steps: string[]; done: number };
}

const ENTRIES: Entry[] = [
  { brief: "briefs/station-list.md", title: "Cache the station list", waits: [], from: "A", arc: { name: "station-list", landed: true } },
  { brief: "briefs/predictions.md", title: "Keep a year of predictions per station", waits: [1], from: "A", arc: { name: "predictions", landed: true } },
  {
    brief: "briefs/offline-read.md",
    title: "Read tides from the cache when offline",
    waits: [2],
    from: "A",
    arc: {
      name: "offline-read",
      steps: [
        "Read the cache before the network",
        "Fall back to the last good table",
        "Mark a stale table in the chart",
        "Cover the offline path with tests",
        "Note the cache in the README",
      ],
      done: 2,
    },
  },
  { brief: "briefs/cache-age.md", title: "Show the cache's age in the status line", waits: [2], from: "A" },
  { brief: "briefs/background-refresh.md", title: "Refresh the cache in the background", waits: [3, 4], from: "A" },
  { brief: "briefs/prune-stations.md", title: "Prune stations nobody opens", waits: [2], from: "B" },
];

const QUESTION = "Lay the offline work out as arcs, one brief each.";
const ANSWER =
  "Six arcs, each with its own brief. The station list and the predictions store have landed. " +
  "I'm on the offline read now; the cache-age line can start beside it, and the background refresh waits on both. " +
  "Pruning came from the second sketch and only needs the predictions store.";

const SECTION = ".arcs-section";
const RAIL_SURFACE = `${SECTION} [data-slot="cycle-surface"]`;
const SHADE = '[data-slot="session-arc-shade"]';
const SHADE_BODY = `${SHADE} [data-slot="session-cycle-shade"]`;
const SHADE_MAP = `${SHADE_BODY} [data-slot="tug-cycle-map"]`;
const CELL = '[data-slot="tug-status-cell"][data-priority="arc"]';

function deck(): Record<string, unknown> {
  return {
    cards: [
      { id: CARD, componentId: "session", title: "Session", closable: true },
      { id: RAIL, componentId: "dashes", title: "Cycles & Arcs", closable: true },
    ],
    panes: [kindPane("session", CARD, 0), kindPane("dashes", RAIL, 0)],
    activePaneId: `${CARD}-pane`,
    imposition: { kind: "one-up", layout: "fit", sidebars: { dashes: { side: "left" } }, rails: { left: { order: ["dashes"] } } },
    hasFocus: true,
  };
}

/** The scratch repository, moved under a parent so its last segment reads `harbor`. */
function harbor(parent: string): ArcScratchRepo {
  const files: Record<string, string> = { "README.md": "# harbor\n\nTide tables for the harbor.\n" };
  for (const e of ENTRIES) files[e.brief] = `# ${e.title}\n\nWhat was found and what was decided.\n`;
  const scratch = makeArcScratchRepo({ prefix: "sc-cycle", checkout: CHECKOUT, files });
  const repo = join(parent, "harbor");
  renameSync(scratch.repo, repo);
  return { ...scratch, repo };
}

/** A task list with `steps` as its titles, in the fixture's grammar. */
function tasks(steps: string[]): string {
  let doc = fixturePlanDocument(steps.length);
  const fixtureTitles = ["The only step", "The second step", "The third step", "The fourth step", "The fifth step"];
  steps.forEach((title, i) => {
    doc = doc.split(fixtureTitles[i]!).join(title);
  });
  return doc;
}

/** Write the cycle, land the first arcs, and walk the running one to where it stands. */
function stageCycle(scratch: ArcScratchRepo): void {
  const run = (args: string[], stdin?: string): string =>
    tugtool(args, { cwd: scratch.repo, binaryRoot: scratch.cli.binaryRoot, env: scratch.cli.env, stdin }).trim();
  const id = run(["cycle", "create", "--name", CYCLE_NAME]);
  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const sketchA = run(["sketch", "record"], SKETCHES[0]).split(/\s+/)[1] ?? "";
  run(["cycle", "add-sketch", id, sketchA]);
  ENTRIES.forEach((e, i) => {
    if (e.from === "B" && i === ENTRIES.findIndex((x) => x.from === "B")) {
      const sketchB = run(["sketch", "record"], SKETCHES[1]).split(/\s+/)[1] ?? "";
      run(["cycle", "add-sketch", id, sketchB]);
    }
    run(["cycle", "add-entry", id, "--brief", e.brief, "--from", e.from, ...e.waits.flatMap((w) => ["--wait", String(w)])]);
  });

  ENTRIES.forEach((e, i) => {
    const arc = e.arc;
    if (arc === undefined) return;
    const created = createArc(scratch.repo, arc.name, e.title, scratch.cli);
    writeFileSync(arcBriefPath(scratch.repo, arc.name), `# ${e.title}\n`);
    if ("landed" in arc) {
      writeFileSync(join(created.worktree, `${arc.name}.ts`), `// ${e.title}\n`);
      commitRound(scratch.repo, arc.name, `harbor(${arc.name}): ${e.title}`, scratch.cli);
      run(["cycle", "attach", id, String(i + 1), arc.name]);
      run(["arc", "join", arc.name, "--json"]);
      return;
    }
    writeFileSync(arcTasksPath(scratch.repo, arc.name), tasks(arc.steps));
    const through = String(arc.steps.length);
    for (let n = 1; n <= arc.done; n++) {
      run(["arc", "step", arc.name, "start", String(n), "--through", through]);
      run(["arc", "step", arc.name, "done", String(n)]);
    }
    run(["arc", "step", arc.name, "start", String(arc.done + 1), "--through", through]);
    // The arc log exists once an arc has been created, so it is found here.
    const log = arcLogPath(scratch.dataRoot);
    appendArcLogLine(log, arc.name, "arc-start", `.tug/arcs/${arc.name}/tasks.md`);
    appendArcLogLine(log, arc.name, "arc-kind", "plain");
    run(["cycle", "attach", id, String(i + 1), arc.name]);
  });
}

/** A resumable session on `repo`: one question about the run, and its answer. */
function seedSession(repo: string): void {
  const dir = claudeProjectDir(repo);
  mkdirSync(dir, { recursive: true });
  onTestRunEnd(() => rmSync(dir, { recursive: true, force: true }));
  const base = { isSidechain: false, userType: "external", cwd: repo, sessionId: SID, version: "2.1.105", gitBranch: "main" };
  const rows = [
    {
      ...base,
      parentUuid: null,
      type: "user",
      uuid: "00000000-0000-4000-8000-0000000000c1",
      timestamp: new Date(Date.now() - 60_000).toISOString(),
      message: { role: "user", content: [{ type: "text", text: QUESTION }] },
    },
    {
      ...base,
      parentUuid: "00000000-0000-4000-8000-0000000000c1",
      type: "assistant",
      uuid: "00000000-0000-4000-8000-0000000000c2",
      timestamp: new Date(Date.now() - 50_000).toISOString(),
      message: {
        id: `msg-${SID}`,
        type: "message",
        role: "assistant",
        model: "claude-opus-4-8",
        content: [{ type: "text", text: ANSWER }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 1200, output_tokens: 90, cache_creation_input_tokens: 100, cache_read_input_tokens: 8000 },
      },
    },
  ];
  writeFileSync(join(dir, `${SID}.jsonl`), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
}

describe.skipIf(!RUNS)("site still: a cycle", () => {
  test(
    "captures a cycle's map on the Cycles & Arcs card and in the cycle shade",
    async () => {
      const parent = realpathSync(mkdtempSync(join(tmpdir(), "tug-scratch-sc-cycle-")));
      onTestRunEnd(() => rmSync(parent, { recursive: true, force: true }));
      const scratch = harbor(parent);
      onTestRunEnd(() => rmArcScratchRepo(scratch));
      stageCycle(scratch);
      seedSession(scratch.repo);

      const app = await launchForMode("sc-cycle", { cards: [], panes: [], imposition: { sidebars: {} } }, undefined, {
        env: { TUG_DATA_DIR: scratch.dataRoot },
        contentSize: CONTENT_SIZE,
      });
      try {
        await app.seedDeckState({ state: deck(), focusCardId: CARD });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered(${JSON.stringify(CARD)})`,
          { timeoutMs: 30_000 },
        );
        await app.spawnSessionResume(CARD, { tugSessionId: SID, projectDir: scratch.repo });
        await app.awaitEngineReady(CARD, { timeoutMs: 60_000 });
        bindArc(scratch.repo, "offline-read", SID, scratch.cli);
        appendArcLogLine(arcLogPath(scratch.dataRoot), "offline-read", "arc-stage", `implement ${SID} opus`);

        // The rail's map, with every tile in its state.
        const rail = app.body(RAIL);
        const tiles = `Array.from(document.querySelectorAll(${JSON.stringify(`${RAIL_SURFACE} [data-slot="tug-cycle-map"] .tug-cycle-map-tile`)})).map((el) => el.getAttribute("data-state")).join(",")`;
        const settled = await pollFor(
          () => rail.evalJS<string>(tiles).catch(() => ""),
          (states) => states !== "" && states.split(",").length === ENTRIES.length,
          60_000,
        ).catch(() => null);
        note(`sc-cycle tile states: ${settled}`);
        if (settled === null) {
          const seen = await rail.evalJS<string>(`(${tiles}) + " | " + (document.querySelector(${JSON.stringify(SECTION)})?.textContent ?? "no section").replace(/\\s+/g, " ").slice(0, 600)`);
          await stillTo(app, undefined, join(outDirFor("cycle"), "unsettled.png"));
          throw new Error(`sc-cycle: the rail's map did not settle: ${seen}`);
        }

        // The shade, raised from the cell and turned to its Cycle page.
        const body = app.body(CARD);
        await body.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(CELL)}) !== null`, { timeoutMs: 30_000 });
        await body.click(CELL);
        await body.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(SHADE_BODY)}) !== null`, { timeoutMs: 15_000 });
        await body.click(shadePageSegment(SHADE_BODY, "cycle"));
        await body.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(shadePageDrawn(SHADE_BODY, "cycle"))}) !== null && document.querySelector(${JSON.stringify(SHADE_MAP)}) !== null`,
          { timeoutMs: 15_000 },
        );
        await Bun.sleep(2_000);

        const { scale } = await stillTo(app, undefined, join(outDirFor("cycle"), "still.png"));
        expect(scale, "the still was taken").toBeGreaterThan(0);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
