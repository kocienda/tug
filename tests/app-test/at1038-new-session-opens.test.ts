/**
 * at1038-new-session-opens.test.ts — New Session Card opens in the project last
 * worked in when the user told setup so, and on Choose Session otherwise.
 *
 * One launch over a tugbank holding `new-session-opens: last` and one recent
 * repository:
 *
 *   1. `last`: the frame New Session Card sends opens a session in that
 *      repository, and its card never shows Choose Session.
 *   2. `/resume` in that session shows its earlier sessions under either answer.
 *   3. `ask`: New Session Card opens Choose Session.
 *   4. `last`, with `choose: true`, what the Choose Session button of a folder
 *      that holds projects sends: Choose Session opens all the same.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugdeck/src/lib/new-session-opens.ts
 * @covers tugdeck/src/lib/shell-gate-deck.ts
 */

import { describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";

import { launchTugApp, type App } from "./_harness";
import { waitForBodyReady } from "./_harness/card-reach";
import { testTmpDir } from "./_harness/test-cleanup";
import { mkSeededTugbank, rmTempTugbank } from "./_harness/tugbank-helpers";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const PICKER_OPEN = '[data-testid="session-card-picker-open"]';
const PROMPT_INPUT = '[data-slot="tug-text-editor"] .cm-content';
const RESUME_CANCEL = '[data-slot="tug-sheet"] [data-testid="resume-cancel"]';

const present = (selector: string): string => `document.querySelector(${JSON.stringify(selector)}) !== null`;

async function sessionCards(app: App): Promise<string[]> {
  const bodies = await app.bodies();
  return bodies.filter((b) => b.componentId === "session" && b.cardId !== null).map((b) => b.cardId as string);
}

/** Send `show-card` for a session and resolve with the one card it adds. */
async function newSession(app: App, extra: Record<string, unknown> = {}): Promise<string> {
  const before = await sessionCards(app);
  const payload = JSON.stringify({ component: "session", ...extra });
  await app.evalJS(`window.__tug.dispatchControlAction("show-card", ${payload})`);
  const deadline = Date.now() + 20_000;
  for (;;) {
    const added = (await sessionCards(app)).filter((id) => !before.includes(id));
    if (added.length > 0) {
      expect(added.length, "one card is added").toBe(1);
      return added[0]!;
    }
    if (Date.now() > deadline) throw new Error("no session card was added");
    await Bun.sleep(100);
  }
}

async function answer(app: App, opens: "ask" | "last"): Promise<void> {
  const value = JSON.stringify({ kind: "string", value: opens });
  await app.evalJS(`(window.__tug.setTugbankValue("dev.tugapp.app", "new-session-opens", ${value}), null)`);
}

async function showsPicker(app: App, cardId: string): Promise<void> {
  await app.body(cardId).waitForCondition<boolean>(present(PICKER_OPEN), { timeoutMs: 20_000 });
}

/** Submit `/resume` once the composer has the keyboard, see its sessions, and cancel. */
async function resumeOffersSessions(app: App, cardId: string): Promise<void> {
  const body = app.body(cardId);
  await body.nativeClickAtElement(PROMPT_INPUT);
  await body.waitForCondition<boolean>(
    `document.hasFocus() && document.activeElement === document.querySelector(${JSON.stringify(PROMPT_INPUT)})`,
    { timeoutMs: 8000 },
  );
  await app.nativeType("/resume");
  await Bun.sleep(200);
  await app.nativeKey("Escape");
  await Bun.sleep(200);
  await app.nativeKey("Return", ["cmd"]);
  await body.waitForCondition<boolean>(present(RESUME_CANCEL), { timeoutMs: 8000 });
  await body.nativeClickAtElement(RESUME_CANCEL);
  await body.waitForCondition<boolean>(`!(${present(RESUME_CANCEL)})`, { timeoutMs: 5000 });
}

describe.skipIf(!SHOULD_RUN)("at1038 — what a new session opens with", () => {
  test("the last project when told so, and Choose Session otherwise", async () => {
    const repo = realpathSync(testTmpDir("at1038-repo-"));
    mkdirSync(join(repo, ".git"));
    const tugbank = mkSeededTugbank([
      { domain: "dev.tugapp.app", key: "new-session-opens", type: "string", value: "last" },
      { domain: "dev.tugapp.dev", key: "recent-projects", type: "json", value: JSON.stringify({ paths: [repo] }) },
    ]);
    const app = await launchTugApp({ testName: "at1038-new-session-opens", env: { TUGBANK_PATH: tugbank } });
    try {
      const opened = await newSession(app);
      const body = await waitForBodyReady(app, opened);
      await body.waitForCondition<boolean>(present(PROMPT_INPUT), { timeoutMs: 30_000 });
      await app.awaitEngineReady(opened);
      expect(await body.evalJS<boolean>(present(PICKER_OPEN)), "no Choose Session").toBe(false);
      expect(
        // card-dom: shell — a card's project is the deck's record.
        await app.evalJS<string>(`window.__tug.cardLineFacts(${JSON.stringify(opened)}).projectDir`),
        "the session is in the recent project",
      ).toBe(repo);
      await resumeOffersSessions(app, opened);

      await answer(app, "ask");
      await resumeOffersSessions(app, opened);
      await showsPicker(app, await newSession(app));

      await answer(app, "last");
      await showsPicker(app, await newSession(app, { choose: true }));
    } catch (err) {
      const tail = app.tailLog(200);
      if (tail !== "") process.stderr.write(`\n[at1038] log tail:\n${tail}\n`);
      throw err;
    } finally {
      await app.close();
      rmTempTugbank(tugbank);
    }
  }, 120_000);
});
