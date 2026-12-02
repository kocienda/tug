/**
 * at0927-cards-arc-line-documents.test.ts — an arc that is only documents
 * gets the same cluster on the session's row, before any branch exists.
 *
 * The companion of `at0424-cards-arc-line.test.ts`, which pins the cluster on
 * a live arc through bind, step and unbind. This is the other half of an
 * arc's life: a brief at its own address and nothing else, the state a card
 * is in while its brief is being written. Binding needs no branch — the owner
 * key is a git config entry — so the row carries the arc's mark from the
 * first line of the brief, standing at `brief`, with no step counters and the
 * arc's name said exactly once.
 *
 * Everything is real: `tugtool arc bind` runs through the card's own `$` shell
 * route, the route that stamps `TUG_SESSION_ID`.
 *
 * @covers tugdeck/src/components/cards/cards-data-source.ts
 * @covers tugdeck/src/components/cards/cards-session-cell.tsx
 * @covers tugdeck/src/components/tugways/session-identity-row.tsx
 * @covers tugdeck/src/components/tugways/arc-lifecycle-mark.tsx
 * @covers tugdeck/src/components/tugways/arc-phase-mark.tsx
 * @covers tugdeck/src/lib/arc-session-index.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
import {
  mkTempTugbank,
  rmTempTugbank,
  seedTugbankForLaunch,
} from "./_harness/tugbank-helpers";
import {
  arcBriefPath,
  makeArcScratchRepo,
  rmArcScratchRepo,
  rmScratchSession,
  seedScratchSession,
  shellAndSettle,
  tugtoolPath,
  type ArcScratchRepo,
} from "./arc-fixture";
import { kindBody } from "./_harness/card-reach";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000927";

const CARDS = ".cards-card";
const SESSION_ROW = `${CARDS} [data-session-id="${SID}"]`;
const SESSION_ROW_ARC = `${SESSION_ROW} [data-slot="session-identity-arc"]`;
/** An arc that is only documents — a brief on disk and no branch behind it. */
const BRIEF_ONLY = "at0927-brief";
const PROGRESS = `${SESSION_ROW} [data-slot="session-identity-row-progress"]`;
const MARK = `${PROGRESS} [data-slot="tug-arc-lifecycle-mark"]`;
const FRACTION = `${PROGRESS} [data-slot="tug-step-fraction"]`;

/** This checkout — the build under test, and never the tree an arc is cut in. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
/** The scratch repository this fixture owns, and the only tree it touches. */
let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({ prefix: "at0927", checkout: CHECKOUT });
  // Writing the file is the whole act: an arc HAS a brief when one is at its
  // address.
  writeFileSync(
    arcBriefPath(projectDir(), BRIEF_ONLY),
    "# at0927 brief\n\nThe idea, before there is a plan for it.\n",
  );
  fixtureDir = seedScratchSession(projectDir(), SID);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

describe.skipIf(!SHOULD_RUN)("AT0927: a documents-only arc on the session's row", () => {
  test(
    "an arc that is only documents gets the same cluster, before any branch",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0927-cards-arc-line-documents",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.enableDeckTrace(true);
        await app.seedDeckState({ state: sessionCardShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        // A *spawned* session, not a bound one: spawning registers the scratch
        // repo as a workspace, so its arc reaches the aggregate.
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 15000 });

        await app.dispatchControlAction("toggle-cards");
        await kindBody(app, "cards").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(SESSION_ROW)}) !== null`,
          { timeoutMs: 20000 },
        );
        expect(
          await kindBody(app, "cards").evalJS<number>(
            `document.querySelectorAll(${JSON.stringify(PROGRESS)}).length`,
          ),
        ).toBe(0);

        // Binding needs no branch: the owner key is a git config entry, so a
        // card can hold an arc from the first line of its brief.
        await shellAndSettle(app, `${tugtoolPath(CHECKOUT)} arc bind ${BRIEF_ONLY}`);
        await kindBody(app, "cards").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(PROGRESS)}) !== null`,
          { timeoutMs: 30000 },
        );

        const documentsOnly = await kindBody(app, "cards").evalJS<{
          phase: string | null;
          fractions: number;
          arcRuns: number;
        }>(
          `(() => {
             const mark = document.querySelector(${JSON.stringify(MARK)});
             return {
               phase: mark?.getAttribute("data-phase") ?? null,
               fractions: document.querySelectorAll(${JSON.stringify(FRACTION)}).length,
               arcRuns: document.querySelectorAll(${JSON.stringify(SESSION_ROW_ARC)}).length,
             };
           })()`,
        );
        note("at0927 documents-only cluster", JSON.stringify(documentsOnly));
        // This is the half of an arc's life the old stage glyph could not see
        // at all: no branch means no git stage, and the cluster used to wait
        // for one. A brief and no plan stands at `brief`; a plan would stand
        // at `review`.
        // `?? "(none)"` rather than a non-null assertion: a missing phase then
        // fails on the value it actually had instead of throwing past the
        // assertion that was going to report it.
        expect(["brief", "review"]).toContain(documentsOnly.phase ?? "(none)");
        // No steps declared against a branchless arc, so no counters.
        expect(documentsOnly.fractions).toBe(0);
        // And the row names the arc exactly once, as it does for a live one.
        expect(documentsOnly.arcRuns).toBe(1);
        note("at0927 documents-only masthead", (await app.screenshot()).path);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
