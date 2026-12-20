/**
 * at1000-lookout-hand-to-session.test.ts — a failed check's Hand to Session
 * leaves a prompt naming the check and the command that reads its log in the
 * linked session's composer, and does not send it; a PR with no linked
 * session gets a new Session card in its project holding the same prompt,
 * unsent.
 *
 * Card A is a Session card bound to a session on a known line. The Lookout
 * card is handed a fixture frame in the wire's own shape: PR 12 is tied to
 * card A's line and has a failed `build`, PR 3 is tied to nothing, lives in a
 * scratch project, and has a failed `deploy`. The mode is kept Manual, so
 * nothing reads over the fixture. What is read:
 *
 *   1. Only the failed checks carry Hand to Session: a failed check is a row
 *      of its own on its PR's tile, and a passed one is only counted.
 *   2. PR 12's press leaves the prompt in card A's composer, and nothing was
 *      sent: no turn is in flight and none is queued.
 *   3. PR 3's press opens a new card whose composer holds PR 3's prompt, and
 *      card A's composer still holds only PR 12's.
 *
 * @covers tugdeck/src/components/lookout/lookout-card.tsx
 * @covers tugdeck/src/components/lookout/lookout-model.ts
 * @covers tugdeck/src/components/tugways/seed-command-in-card.ts
 * @covers tugdeck/src/body/body-verbs.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { launchTugApp, note } from "./_harness";
import { kindBody, waitForBodyReady } from "./_harness/card-reach";
import { sessionCardShape } from "./_harness/shapes";
import {
  mkTempTugbank,
  rmTempTugbank,
  seedTugbankForLaunch,
  tugbankWrite,
} from "./_harness/tugbank-helpers";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "a7c0d1ea-0000-4000-8000-000000001000";
const LINE = "line-at1000";

/** The composer's content in `card`. */
function promptOf(card: string): string {
  return `[data-card-id="${card}"] [data-slot="tug-text-editor"] .cm-content`;
}

/** The script that reads `card`'s composer text, whitespace folded. */
function readPrompt(card: string): string {
  return `(document.querySelector(${JSON.stringify(promptOf(card))})?.textContent ?? "").replace(/\\s+/g, " ").trim()`;
}

/** Press the Hand to Session of the failed check on `pr`. */
function pressHand(pr: string): string {
  return `(() => {
    const row = document.querySelector('[data-lookout-row="check"][data-pr=${JSON.stringify(pr)}][data-outcome="failed"]');
    const button = row?.querySelector('.lookout-hand');
    button?.click();
    return button != null;
  })()`;
}

let projectDir = "";

beforeAll(() => {
  projectDir = realpathSync(mkdtempSync(join(tmpdir(), "at1000-proj-")));
});

afterAll(() => {
  if (projectDir !== "") rmSync(projectDir, { recursive: true, force: true });
});

function fixture(): Record<string, unknown> {
  const base = {
    isDraft: false,
    headOid: "1111111",
    baseRef: "main",
    mergeable: "MERGEABLE",
    reviewDecision: null,
    updatedAt: "2026-12-19T14:00:00Z",
    checksState: "FAILURE",
    checksHidden: 0,
  };
  return {
    reading: false,
    readAtMs: Date.UTC(2026, 11, 19, 14, 5),
    gh: { state: "signedIn", path: "/opt/homebrew/bin/gh", account: "octo", offer: null },
    repos: [
      { nameWithOwner: "acme/rocket", projects: [projectDir] },
      { nameWithOwner: "acme/site", projects: [projectDir] },
    ],
    prs: [
      {
        ...base,
        repo: "acme/rocket",
        number: 12,
        title: "Throttle the second stage",
        url: "https://github.com/acme/rocket/pull/12",
        headRef: "throttle",
        checks: [
          { name: "lint", workflow: "CI", outcome: "passed", jobId: 1, runId: 9, url: null },
          { name: "build", workflow: "CI", outcome: "failed", jobId: 2, runId: 9, url: null },
        ],
        projects: [projectDir],
        session: { sessionId: SID, lineId: LINE, callsign: "mighty-cabin", name: null, via: "created" },
      },
      {
        ...base,
        repo: "acme/site",
        number: 3,
        title: "Move the docs",
        url: "https://github.com/acme/site/pull/3",
        headRef: "docs",
        checks: [{ name: "deploy", workflow: "Pages", outcome: "failed", jobId: 3, runId: 8, url: null }],
        projects: [projectDir],
        session: null,
      },
    ],
    error: null,
    rateLimit: { cost: 1, remaining: 4999 },
    mode: "manual",
    timer: null,
    eventsOff: null,
  };
}

describe.skipIf(!SHOULD_RUN)("at1000 — Lookout's Hand to Session", () => {
  test(
    "leaves the prompt unsent in the linked session's composer, or in a new session's",
    async () => {
      const tugbankPath = mkTempTugbank();
      try {
        seedTugbankForLaunch(tugbankPath);
        tugbankWrite(tugbankPath, "dev.tugapp.lookout", "update_mode", "string", "manual");
        const app = await launchTugApp({
          testName: "at1000-lookout-hand-to-session",
          env: { TUGBANK_PATH: tugbankPath },
        });
        try {
          await app.seedDeckState({ state: sessionCardShape({ width: 760, height: 700 }), focusCardId: "A" });
          await app.waitForCondition<boolean>(
            `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
            { timeoutMs: 30_000 },
          );
          await app.bindSession("A", { tugSessionId: SID, lineId: LINE, projectDir });
          await app.awaitEngineReady("A");
          await app.body("A").waitForCondition<boolean>(
            `document.querySelector(${JSON.stringify(promptOf("A"))}) !== null`,
            { timeoutMs: 10_000 },
          );

          await app.dispatchControlAction("toggle-lookout");
          const lookout = kindBody(app, "lookout");
          await lookout.waitForCondition<boolean>(
            `(() => { const s = window.__tug.lookoutSnapshot(); return s.received && !s.reading && s.readAtMs !== null; })()`,
            { timeoutMs: 20_000 },
          );
          await lookout.evalJS<null>(`(window.__tug.ingestLookout(${JSON.stringify(fixture())}), null)`);
          await lookout.waitForCondition<boolean>(
            `document.querySelectorAll('[data-lookout-row="pr"]').length === 2`,
            { timeoutMs: 5_000 },
          );

          // ── Only failures carry the verb ──────────────────────────────────
          const hands = await lookout.evalJS<string[]>(
            `Array.from(document.querySelectorAll('[data-lookout-row="check"]')).map((row) => row.getAttribute("data-outcome") + ":" + (row.querySelector(".lookout-hand") !== null))`,
          );
          note("at1000 check rows", JSON.stringify(hands));
          expect(hands).toEqual(["failed:true", "failed:true"]);
          // The passed lint is counted on its tile, and carries no verb.
          expect(await lookout.evalJS<number>(`document.querySelectorAll('.lookout-hand').length`)).toBe(2);
          expect(
            await lookout.evalJS<string>(
              `document.querySelector('[data-lookout-row="pr"][data-pr="acme/rocket#12"] [data-slot="lookout-tally"]').textContent.trim()`,
            ),
          ).toBe("1 passed");

          // ── The linked session's composer takes the prompt, unsent ────────
          expect(await lookout.evalJS<boolean>(pressHand("acme/rocket#12"))).toBe(true);
          await app.body("A").waitForCondition<boolean>(
            `${readPrompt("A")}.includes("gh run view --job 2 --log-failed")`,
            { timeoutMs: 10_000 },
          );
          const seeded = await app.body("A").evalJS<string>(readPrompt("A"));
          note("at1000 card A's prompt", seeded);
          expect(seeded).toBe(
            'The check "build" failed on acme/rocket#12, "Throttle the second stage" ' +
              "(https://github.com/acme/rocket/pull/12). " +
              "Read its log with: gh run view --job 2 --log-failed --repo acme/rocket",
          );
          const facts = await app.body("A").evalJS<{ activeTurnKey: string | null; queuedTurnKeys: string[] }>(
            `window.__tug.turnFacts("A")`,
          );
          expect(facts.activeTurnKey, "no turn is in flight").toBeNull();
          expect(facts.queuedTurnKeys, "and none is queued").toEqual([]);

          // ── No linked session: a new card in the PR's project holds it ────
          // card-dom: shell — the deck's cards, by their placeholders' ids.
          const CARD_IDS = `JSON.stringify(Array.from(document.querySelectorAll('[data-card-id]')).map((el) => el.getAttribute('data-card-id')))`;
          const idsBefore = JSON.parse(await app.evalJS<string>(CARD_IDS)) as string[];
          expect(await lookout.evalJS<boolean>(pressHand("acme/site#3"))).toBe(true);
          await app.waitForCondition<boolean>(
            `JSON.parse(${CARD_IDS}).some((id) => !${JSON.stringify(idsBefore)}.includes(id))`,
            { timeoutMs: 15_000 },
          );
          const idsAfter = JSON.parse(await app.evalJS<string>(CARD_IDS)) as string[];
          const fresh = idsAfter.find((id) => !idsBefore.includes(id)) as string;
          note("at1000 the new card", fresh);
          const theirs = await waitForBodyReady(app, fresh);
          await theirs.waitForCondition<boolean>(
            `${readPrompt(fresh)}.includes("gh run view --job 3 --log-failed")`,
            { timeoutMs: 30_000 },
          );
          expect(await theirs.evalJS<string>(readPrompt(fresh))).toContain('The check "deploy" failed on acme/site#3');
          const theirFacts = await theirs.evalJS<{ activeTurnKey: string | null; queuedTurnKeys: string[] }>(
            `window.__tug.turnFacts(${JSON.stringify(fresh)})`,
          );
          expect(theirFacts.activeTurnKey, "the new session sent nothing").toBeNull();
          expect(theirFacts.queuedTurnKeys).toEqual([]);

          // Card A still holds only its own check's prompt.
          expect(await app.body("A").evalJS<string>(readPrompt("A"))).toBe(seeded);
        } finally {
          await app.close();
        }
      } finally {
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
