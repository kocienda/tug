/**
 * at0952-cycles-card-parked-workspace.test.ts — the Cycles & Arcs card shows
 * a cycle that lives in a project only a parked workspace names, at launch,
 * without that workspace ever being visited.
 *
 * The card's cross-project data is the account-global changeset feed, which
 * enumerates the projects tugcast has registered. A project used to be
 * registered only when a Session card bound to it, so a relaunch showed
 * nothing from a workspace nobody had visited. The shell now states every
 * project its saved workspaces name (`deck_projects`), read through
 * `cardIdentity`, and tugcast holds each for reading only.
 *
 * The fixture is the shape of that report: two workspaces, the active one
 * holding no Session card, the parked one holding Session card `P`, and a
 * scratch repo with an open cycle written through the verbs that write one in
 * life. Nothing spawns a session, and the parked workspace is never activated.
 * The bindings ledger's answer for `P` is stated through
 * `window.__tug.publishCardBindings`, the same publish `action-dispatch`
 * performs on the server's `list_card_bindings_ok` frame, because this harness
 * carries no card bindings across a launch (at0579 says why). Everything
 * downstream of that frame is the real path: `cardIdentity`'s parked answer,
 * the report, the read hold, the aggregate, and the card.
 *
 * Asserted:
 *
 *   - the parked workspace is still parked, and no card in the active one is
 *     a Session card, so no session could have registered the repo;
 *   - the card draws the scratch repo's cycle by name.
 *
 * @covers tugdeck/src/lib/deck-projects-reporter.ts
 * @covers tugrust/crates/tugcast/src/feeds/workspace_registry.rs
 * @covers tugrust/crates/tugcast/src/feeds/agent_supervisor/control/deck.rs
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { launchTugApp, note } from "./_harness";
import { kindBody } from "./_harness/card-reach";
import {
  mkTempTugbank,
  rmTempTugbank,
  seedTugbankForLaunch,
  tugbankWrite,
} from "./_harness/tugbank-helpers";
import {
  makeArcScratchRepo,
  rmArcScratchRepo,
  tugtool,
  type ArcScratchRepo,
} from "./arc-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const CYCLE_NAME = "at0952-parked-cycle";
const ACTIVE_SPACE = "space-active";
const PARKED_SPACE = "space-parked";
const PARKED_SESSION_ID = "a7c0d1ea-0000-4000-8000-000000000952";

const SURFACE = `.arcs-section [data-slot="cycle-surface"]`;
const NAME = `${SURFACE} > .tug-accordion-header [data-slot="cycle-surface-name"]`;

/** This checkout — the build under test, and never the tree a cycle is cut in. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
let scratch: ArcScratchRepo | null = null;
const projectDir = (): string => scratch?.repo ?? "";

/**
 * Two workspaces. The active one holds a Text card, so it renders something
 * and holds no session. The parked one holds Session card `P` and is never
 * activated: the only way its project reaches tugcast is the report.
 */
const TWO_SPACE_BLOB = {
  version: 5,
  activeSpaceId: ACTIVE_SPACE,
  spaces: [
    {
      id: ACTIVE_SPACE,
      name: "Active",
      deck: {
        cards: [{ id: "T", componentId: "text", title: "File", closable: true }],
        panes: [
          {
            id: "p-t",
            position: { x: 60, y: 60 },
            size: { width: 700, height: 500 },
            cardIds: ["T"],
            activeCardId: "T",
            title: "",
            acceptsFamilies: ["standard"],
          },
        ],
        activePaneId: "p-t",
        imposition: { kind: "one-up", sidebars: {} },
      },
    },
    {
      id: PARKED_SPACE,
      name: "Parked",
      deck: {
        cards: [{ id: "P", componentId: "session", title: "Parked", closable: true }],
        panes: [
          {
            id: "p-p",
            position: { x: 80, y: 80 },
            size: { width: 700, height: 500 },
            cardIds: ["P"],
            activeCardId: "P",
            title: "",
            acceptsFamilies: ["standard"],
          },
        ],
        activePaneId: "p-p",
        imposition: { kind: "one-up", sidebars: {} },
      },
    },
  ],
};

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({ prefix: "at0952", checkout: CHECKOUT });
  const cli = scratch.cli;
  const run = (args: string[], stdin?: string): string =>
    tugtool(args, {
      cwd: projectDir(),
      binaryRoot: cli.binaryRoot,
      env: cli.env,
      stdin,
    }).trim();

  mkdirSync(join(projectDir(), "briefs"), { recursive: true });
  writeFileSync(
    join(projectDir(), "briefs", "at0952-one.md"),
    "# at0952 brief\n\nA brief the cycle carries.\n",
  );
  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = run(["sketch", "record"], "Show a parked project's cycle.\n");
  const sketchId = recorded.split(/\s+/)[1] ?? "";
  const cycleId = run(["cycle", "create", "--name", CYCLE_NAME]);
  run(["cycle", "add-sketch", cycleId, sketchId]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/at0952-one.md", "--from", "A"]);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
});

describe.skipIf(!SHOULD_RUN)("AT0952: a parked workspace's cycle is on the Cycles & Arcs card at launch", () => {
  test(
    "the card draws a cycle whose project only a never-visited workspace names",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      tugbankWrite(
        tugbankPath,
        "dev.tugapp.deck.layout",
        "layout",
        "json",
        JSON.stringify(TWO_SPACE_BLOB),
      );
      const app = await launchTugApp({
        testName: "at0952-cycles-card-parked-workspace",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
        skipAccessibilityPreflight: true,
        persistInTestMode: true,
        restoreInTestMode: true,
      });
      try {
        await app.waitForCondition<boolean>(
          `typeof window.tugdeck !== "undefined" && window.tugdeck.diag.getSpaces().spaces.length === 2`,
          { timeoutMs: 10_000 },
        );

        // The bindings ledger's answer for the parked card, as the server's
        // frame would state it at boot.
        await app.evalJS<null>(
          `(window.__tug.publishCardBindings([{
            card_id: "P",
            session_id: ${JSON.stringify(PARKED_SESSION_ID)},
            project_dir: ${JSON.stringify(projectDir())},
            state: "closed",
            turn_count: 1,
            is_alive: false,
            has_jsonl: true
          }]), null)`,
        );

        await app.dispatchControlAction("toggle-arcs");
        const card = kindBody(app, "dashes");
        await card.waitForCondition<boolean>(
          `Array.from(document.querySelectorAll(${JSON.stringify(NAME)})).some((el) => (el.textContent ?? "").trim() === ${JSON.stringify(CYCLE_NAME)})`,
          { timeoutMs: 30_000 },
        );

        // Nothing but the report could have registered the repo: the parked
        // workspace was never activated and the active one holds no session.
        const where = await app.evalJS<{ active: string; ids: string[] }>(
          `({ active: window.tugdeck.diag.getSpaces().activeSpaceId, ids: window.tugdeck.diag.listCardIds() })`,
        );
        note("at0952 deck", where);
        expect(where.active).toBe(ACTIVE_SPACE);
        expect(where.ids).not.toContain("P");

        const names = await card.evalJS<string[]>(
          `Array.from(document.querySelectorAll(${JSON.stringify(NAME)})).map((el) => (el.textContent ?? "").trim())`,
        );
        expect(names).toContain(CYCLE_NAME);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
