/**
 * at0479-arc-documents-strip.test.ts — the Changes shade shows an arc's own
 * documents, and opens them.
 *
 * An arc's brief and its plan were readable because they were files in the
 * working tree the reader could open. They are still files — at
 * `.tug/arcs/<name>/`, untracked — and the card must not have made them
 * harder to reach by moving them. This drives the whole of that claim through
 * the real app: a real arc whose documents the real CLI addresses by name,
 * bound to a real session, with the strip read out of the shade's DOM and one
 * of its rows clicked to prove the open lands on the absolute path the server
 * handed over.
 *
 * Both shapes of arc are driven, because they are different renders:
 *
 *  - A **branchless** arc — documents written, no `arc create` yet — is the
 *    planning phase in flight. It fronts the lane on its own row, with the
 *    strip and no diff, join, or discard affordances: there is no branch for
 *    any of them to act on.
 *  - A **live** arc carries the same strip inside its fold, above the rounds.
 *
 * The strip reads as a commit receipt's file list: a row is a role badge and a
 * checkout-relative path, and the arc's title stands once, as the section
 * label's qualifier, rather than on every row.
 *
 * The plan row's facts come from the server's own reading of the document, so
 * an unreviewed plan two steps long says exactly that — which is the fact a
 * reader would otherwise have opened the file to learn.
 *
 * The project is a scratch repository this file owns, registered as a
 * workspace by spawning a real session on it: no fixture ever writes an arc
 * document into the checkout under test.
 *
 * @covers tugdeck/src/components/tugways/cards/session-changes/session-changes-arc-documents.tsx
 * @covers tugdeck/src/components/tugways/cards/session-changes/session-changes-arc-fold-row.tsx
 * @covers tugdeck/src/components/tugways/cards/session-changes/session-changes-arc-fold.css
 * @covers tugdeck/src/components/tugways/cards/session-changes/session-changes-arc-lane.tsx
 * @covers tugdeck/src/components/tugways/cards/session-changes/session-changes-view.tsx
 * @covers tugdeck/src/components/arcs/arc-lifecycle-block.tsx
 * @covers tugdeck/src/lib/document-arc-entry.ts
 * @covers tugdeck/src/lib/arc-join-fold.ts
 * @covers tugdeck/src/lib/changes-route-controller.ts
 * @covers tugrust/crates/tugcast/src/feeds/changeset.rs
 * @covers tugrust/crates/tugcast-core/src/types.rs
 * @covers tugrust/crates/tugarc-core/src/ops/show.rs
 * @covers tugrust/crates/tugarc-core/src/ops/documents.rs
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
  bindArc,
  createArc,
  arcBriefPath,
  arcPlanPath,
  fixturePlanDocument,
  makeArcScratchRepo,
  rmArcScratchRepo,
  rmScratchSession,
  seedScratchSession,
  type ArcScratchRepo,
} from "./arc-fixture";
import { kindBody } from "./_harness/card-reach";
import { restoreSettled } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000479";
const CARD = '[data-card-id="A"]';
const PROMPT_INPUT = `${CARD} [data-slot="tug-text-editor"] .cm-content`;
const USER_ROWS = `${CARD} [data-testid="session-card-transcript-user-body"]`;
const SHEET = `${CARD} .session-view-pane[data-view="changes"] [data-slot="tug-sheet"]`;
const LANE = `${SHEET} [data-slot="session-changes-arc-lane"]`;

/** The arc under test — branchless first, then given a branch. */
const ARC_NAME = "at0479-strip";
const ROW = `${LANE} [data-slot="session-changes-arc-row"][data-arc="${ARC_NAME}"]`;
const DOCUMENTS = `${ROW} [data-slot="session-arc-document"]`;
const QUALIFIER = `${ROW} [data-slot="session-changes-arc-documents-label"] .tug-section-label-qualifier`;

/** This checkout — the build under test, and never the tree an arc is cut in. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

const BRIEF_TITLE = "The strip brief";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({ prefix: "at0479", checkout: CHECKOUT });
  // Written straight to the arc's own address, and never through the scratch
  // repo's `files` map: a document is not a tracked file, and a fixture that
  // committed one would be testing a world this plan deleted.
  writeFileSync(
    arcBriefPath(projectDir(), ARC_NAME),
    `# ${BRIEF_TITLE}\n\nProse the arc would open on.\n`,
  );
  fixtureDir = seedScratchSession(projectDir(), SID);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

const settle = (ms = 200) => new Promise((r) => setTimeout(r, ms));

interface DocumentReading {
  role: string | null;
  review: string | null;
  path: string;
  facts: string;
  /** Whether the row says the arc's title — it must not; the label does. */
  hasTitle: boolean;
}

const readDocuments = (
  app: Awaited<ReturnType<typeof launchTugApp>>,
): Promise<DocumentReading[]> =>
  app.body("A").evalJS<DocumentReading[]>(
    `Array.from(document.querySelectorAll(${JSON.stringify(DOCUMENTS)})).map((row) => ({
       role: row.getAttribute("data-role"),
       review: row.getAttribute("data-review"),
       path: (row.querySelector('[data-slot="session-arc-document-path"]')?.textContent ?? "").trim(),
       facts: (row.querySelector('[data-slot="session-arc-document-facts"]')?.textContent ?? "").trim(),
       hasTitle: (row.textContent ?? "").includes(${JSON.stringify(BRIEF_TITLE)}),
     }))`,
  );

const readQualifier = (
  app: Awaited<ReturnType<typeof launchTugApp>>,
): Promise<string> =>
  app.body("A").evalJS<string>(
    `(document.querySelector(${JSON.stringify(QUALIFIER)})?.textContent ?? "").trim()`,
  );

/** One row's measured box and the type sizes inside it. */
interface DocumentMetric {
  height: number;
  roleSize: string;
  pathSize: string;
  /** Empty on a row with no facts — the brief has none to state. */
  factsSize: string;
}

/**
 * The fold's rows are one row — the compact mono `TugListRow` — so every one
 * reports the same height, and the role, the path and the facts on a row are
 * set at one size. An earlier strip set the title `sm` over `xs` facts, which
 * is what made a row's subordinate fact read against its own title; a role
 * badge at the badge's own smaller size would be the same defect again.
 */
const readDocumentMetrics = (
  app: Awaited<ReturnType<typeof launchTugApp>>,
): Promise<DocumentMetric[]> =>
  app.body("A").evalJS<DocumentMetric[]>(
    `Array.from(document.querySelectorAll(${JSON.stringify(DOCUMENTS)})).map((row) => {
       const role = row.querySelector('[data-slot="session-arc-document-role"]');
       const path = row.querySelector('[data-slot="session-arc-document-path"]');
       const facts = row.querySelector('[data-slot="session-arc-document-facts"]');
       return {
         height: Math.round(row.getBoundingClientRect().height * 100) / 100,
         roleSize: role === null ? "" : getComputedStyle(role).fontSize,
         pathSize: path === null ? "" : getComputedStyle(path).fontSize,
         factsSize: facts === null ? "" : getComputedStyle(facts).fontSize,
       };
     })`,
  );

describe.skipIf(!SHOULD_RUN)("AT0479: the arc's documents on the shade", () => {
  test(
    "a bound arc shows its brief and plan, and a row opens the file",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0479-arc-documents-strip",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.enableDeckTrace(true);
        await app.seedDeckState({ state: sessionCardShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.spawnSessionResume("A", {
          tugSessionId: SID,
          projectDir: projectDir(),
        });
        await app.awaitEngineReady("A", { timeoutMs: 15000 });
        await app.body("A").waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(USER_ROWS)}).length === 1`,
          { timeoutMs: 8000 },
        );

        // Bound before any branch exists — the whole point of the branchless
        // shape. The binding is the real verb, so the owner key the lane
        // fronts on is the one the engine composes.
        bindArc(projectDir(), ARC_NAME, SID, {
          binaryRoot: CHECKOUT,
          env: scratch!.cli.env,
        });

        // ── Raise the changes shade ────────────────────────────────────────
        // A resume raises the restore gate, whose overlay claims the window
        // until the replay settles; a native press or key before then reaches
        // no card or responder, and the slash command never runs.
        await restoreSettled(app, "A");
        await app.body("A").nativeClickAtElement(PROMPT_INPUT);
        await app.nativeType("/commit");
        await settle();
        await app.nativeKey("Escape");
        await settle();
        await app.nativeKey("Return", ["cmd"]);
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(SHEET)}) !== null`,
          { timeoutMs: 8000 },
        );

        // ── An arc that is only a brief is still an arc, and it fronts ─────
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(`${ROW}[data-branchless="true"]`)}) !== null`,
          { timeoutMs: 40000 },
        );
        const briefOnly = await readDocuments(app);
        note("at0479 brief only", JSON.stringify(briefOnly));
        expect(briefOnly).toHaveLength(1);
        expect(briefOnly[0]!.role).toBe("brief");
        // The row names the document by where it lives in the checkout, and
        // says nothing of the title — that stands once, on the label.
        expect(briefOnly[0]!.path).toBe(`.tug/arcs/${ARC_NAME}/brief.md`);
        expect(briefOnly[0]!.hasTitle).toBe(false);
        // The title is the document's own first heading, read on the server —
        // the card has no filesystem to read it with.
        expect(await readQualifier(app)).toBe(BRIEF_TITLE);

        // None of the branch-shaped affordances stand: there is no branch.
        expect(
          await app.body("A").evalJS<number>(
            `document.querySelectorAll(${JSON.stringify(`${ROW} [data-slot="session-changes-arc-fold"]`)}).length`,
          ),
        ).toBe(0);
        note("at0479 branchless", (await app.screenshot()).path);

        // ── The plan arrives, unstamped and two steps long ─────────────────
        writeFileSync(
          arcPlanPath(projectDir(), ARC_NAME),
          fixturePlanDocument(2),
        );
        await app.body("A").waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(DOCUMENTS)}).length === 2`,
          { timeoutMs: 40000 },
        );
        const withPlan = await readDocuments(app);
        note("at0479 with plan", JSON.stringify(withPlan));
        const plan = withPlan.find((row) => row.role === "plan")!;
        expect(plan.review).toBe("never-reviewed");
        // The facts are what a reader would otherwise open the file to learn.
        expect(plan.facts).toBe("never-reviewed · 2 steps");

        // ── Clicking a row opens that document in a Text card ──────────────
        // The proof is the document's own bytes on screen: a Text card
        // carrying the brief's heading is the file, opened, and nothing else
        // in the deck could be showing it.
        const briefPath = arcBriefPath(projectDir(), ARC_NAME);
        await app.body("A").nativeClickAtElement(
          `${ROW} [data-slot="session-arc-document"][data-role="brief"]`,
        );
        await kindBody(app, "text").waitForCondition<boolean>(
          `Array.from(document.querySelectorAll('[data-slot="text-card"]'))
             .some((card) => (card.textContent ?? "").includes(${JSON.stringify(BRIEF_TITLE)}))`,
          { timeoutMs: 20000 },
        );
        note("at0479 opened brief", briefPath);

        // ── The same strip rides a live arc's fold ───────────────────────
        // Cutting the branch moves the arc to an arc row; the documents do
        // not move, because they were never inside the worktree.
        createArc(projectDir(), ARC_NAME, "at0479 strip", scratch!.cli);
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(`${ROW} [data-slot="session-changes-arc-fold"]`)}) !== null`,
          { timeoutMs: 40000 },
        );
        await app.body("A").waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(DOCUMENTS)}).length === 2`,
          { timeoutMs: 40000 },
        );
        const live = await readDocuments(app);
        note("at0479 live arc", JSON.stringify(live));
        expect(live.map((row) => row.role)).toEqual(["brief", "plan"]);
        expect(live.map((row) => row.path)).toEqual([
          `.tug/arcs/${ARC_NAME}/brief.md`,
          `.tug/arcs/${ARC_NAME}/plan.md`,
        ]);
        expect(live.every((row) => !row.hasTitle)).toBe(true);
        expect(await readQualifier(app)).toBe(BRIEF_TITLE);
        expect(live.find((row) => row.role === "plan")!.facts).toBe(
          "never-reviewed · 2 steps",
        );

        // ── One row height, one size per row ──────────────────────────────
        const metrics = await readDocumentMetrics(app);
        note("at0479 metrics", JSON.stringify(metrics));
        expect(metrics).toHaveLength(2);
        expect(metrics[1]!.height).toBe(metrics[0]!.height);
        for (const metric of metrics) {
          expect(metric.pathSize).not.toBe("");
          expect(metric.roleSize).toBe(metric.pathSize);
        }
        // The plan states facts; they read at the path's size, not a step under.
        expect(metrics[1]!.factsSize).toBe(metrics[1]!.pathSize);
        note("at0479 live", (await app.screenshot()).path);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
