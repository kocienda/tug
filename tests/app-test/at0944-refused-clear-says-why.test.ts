/**
 * at0944-refused-clear-says-why.test.ts — a `/clear` tugcast refuses says why
 * on the card, and the card stays on the session it had.
 *
 * ## Why this exists
 *
 * A swap on a bound card is one spawn, and tugcast can refuse it: the
 * directory is gone, every session slot is in use, sessions are starting too
 * fast. A refusal used to be written to the store only an unbound card's
 * picker reads, so on a bound card nothing was shown and nothing happened —
 * the gesture met silence. The refusal now reaches the card's own bulletin,
 * in the wording every spawn refusal uses.
 *
 * ## What it reads
 *
 * The gesture is the real one: `/clear` typed into the card's entry and sent.
 * Between the typing and the send the card's project directory is removed,
 * so tugcast refuses the spawn as `does_not_exist` before anything is spawned
 * or closed. The directory goes that late because a card whose directory
 * has been gone a while stops taking keys, which is not what is read here.
 * Then three readings:
 *
 *   - the card's bulletin says the directory no longer exists;
 *   - the card is still bound to the session it had, watched for a second
 *     after the bulletin, since a re-bind that is coming rides the same frame
 *     the refusal did;
 *   - that session's ledger row still reads `live`: the refused spawn closed
 *     nothing.
 *
 * No prompt is sent, so the file needs no credentials the harness lacks.
 *
 * @covers tugdeck/src/lib/session-control-actions.ts
 * @covers tugdeck/src/lib/card-notifier.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { launchTugApp, note, type App } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
import { claudeProjectDir } from "./_harness/claude-home";
import { settleFor } from "./body-grounding/_bodies";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";

const TEST_TIMEOUT_MS = 120_000;

/** How long the binding is watched after the refusal shows. */
const REBIND_WATCH_MS = 1_000;
/** The refusal's wording, `spawnErrorMessage("does_not_exist")`. */
const REFUSAL = "The project directory no longer exists.";

const CARD = '[data-card-id="A"]';
const EDITOR = `${CARD} [data-slot="tug-text-editor"] .cm-content`;
const BULLETIN = ".tug-pane-bulletin";

let projectDir = "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  projectDir = realpathSync(mkdtempSync(join(tmpdir(), "at0944-")));
});

afterAll(() => {
  if (projectDir === "") return;
  rmSync(projectDir, { recursive: true, force: true });
  rmSync(claudeProjectDir(projectDir), { recursive: true, force: true });
});

/** The tug session the deck has card A bound to, or `""` while it has none. */
const BOUND_SID = `(() => { try { return window.__tug.cardLineFacts("A").tugSessionId; } catch { return ""; } })()`;

/** `sid`'s ledger row state as this page's store holds it, or `""` with no row. */
const rowState = (sid: string): string =>
  `(() => { const r = window.__tug.sessionRowFacts(${JSON.stringify(sid)}); return r === null ? "" : r.state; })()`;

/** Whether a pane bulletin in the card's page carries the refusal's wording. */
const SAYS_WHY = `Array.from(document.querySelectorAll(${JSON.stringify(BULLETIN)}))
  .some((b) => (b.textContent ?? "").includes(${JSON.stringify(REFUSAL)}))`;

/** The text of every pane bulletin in the card's page, for the report. */
const BULLETINS = `Array.from(document.querySelectorAll(${JSON.stringify(BULLETIN)})).map((b) => b.textContent ?? "")`;

/** A page's recent spawn and notice lifecycle lines, for the report. */
const LIFECYCLE = `(window.__deckTrace ? window.__deckTrace.dump() : [])
  .filter(function (e) { return e.kind === "session-lifecycle" && /^(spawn|card_notice|restore)\\./.test(e.event); })
  .map(function (e) { return e.event + " " + JSON.stringify(e.fields); })
  .slice(-12)`;

/** Type a line into the card's entry and dismiss any completion popup; it is not sent. */
async function typeLine(app: App, text: string): Promise<void> {
  await app.body("A").nativeClickAtElement(EDITOR);
  await app.nativeType(text);
  await new Promise((r) => setTimeout(r, 200));
  await app.nativeKey("Escape");
  await new Promise((r) => setTimeout(r, 200));
}

describe.skipIf(!SHOULD_RUN)("AT0944: a refused /clear says why on the card", () => {
  test(
    "the bulletin names the reason and the card keeps its session",
    async () => {
      const app = await launchTugApp({ testName: "at0944-refused-clear-says-why" });
      try {
        await app.seedDeckState({ state: sessionCardShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        const sid = randomUUID();
        await app.spawnSessionNew("A", { tugSessionId: sid, projectDir });
        await app.waitForCondition<boolean>(`${BOUND_SID} === ${JSON.stringify(sid)}`, {
          timeoutMs: 30_000,
        });
        await app.waitForCondition<boolean>(`${rowState(sid)} === "live"`, { timeoutMs: 30_000 });
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(EDITOR)}) !== null`,
          { timeoutMs: 30_000 },
        );
        expect(await app.body("A").evalJS<boolean>(SAYS_WHY), "no refusal shows before the gesture").toBe(false);

        // ---- The directory goes, and the clear is refused ----
        await typeLine(app, "/clear");
        rmSync(projectDir, { recursive: true, force: true });
        await app.nativeKey("Return", ["cmd"]);
        const saidWhy = await settleFor(
          () => app.body("A").evalJS<boolean>(SAYS_WHY),
          (said) => said,
          15_000,
        );

        // ---- The card is where it was ----
        const rebound = await settleFor(
          () => app.evalJS<string>(BOUND_SID),
          (bound) => bound !== sid,
          REBIND_WATCH_MS,
        );
        const row = await app.evalJS<string>(rowState(sid));
        note(
          "at0944 after the refused clear",
          JSON.stringify({ saidWhy, bulletins: await app.body("A").evalJS<string[]>(BULLETINS), sid, rebound, row }),
        );
        if (!saidWhy) {
          note("at0944 shell lifecycle", (await app.evalJS<string[]>(LIFECYCLE)).join(" | "));
          note("at0944 body lifecycle", (await app.body("A").evalJS<string[]>(LIFECYCLE)).join(" | "));
        }
        expect(saidWhy, "the card's bulletin says why the clear was refused").toBe(true);
        expect(rebound, "the refused clear left the card on its session").toBe(sid);
        expect(row, "the refused spawn closed nothing").toBe("live");
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
