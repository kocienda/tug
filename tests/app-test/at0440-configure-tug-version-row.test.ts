/**
 * at0440-configure-tug-version-row.test.ts — ConfigureTug's install row reports a
 * real Claude Code version, and offers the update only when it is genuinely
 * behind.
 *
 * The row used to say "Claude Code is ready." and stop there. It now carries
 * the whole life of the install: which version is on this machine, what the
 * `latest` channel is offering, and an Update button when the two differ. All of
 * that comes off the wire — `check_claude_version` → `claude_version_result`,
 * `claude --version` locally plus the release channel — so this drives the real
 * probe against the real `claude` on the machine running the test rather than
 * asserting a fixture.
 *
 * What is pinned:
 *   1. The row settles on a version line, not the version-less fallback: the
 *      probe answered and the deck rendered its answer.
 *   2. The row's two settled readings, told apart by their affordance: current
 *      shows the success check and NO Update button; behind shows the Update
 *      button and no check. The machine is in one of them, so both are then
 *      driven, each with a version pair that can only read one way.
 *   3. The rest of the wizard reads in the current vocabulary — the project
 *      directory and session rows, whose copy is the same edit.
 *   4. A `claude_auth_result` carrying `loggedIn: null, reason: "probe_failed"`
 *      — the frame tugcast sends when the auth probe ran out its deadline —
 *      reaches the login row as the offline reading rather than as "logged
 *      out", the wizard stays dismissible, and the deck behind it takes a
 *      click. Whether that reading *releases* the wizard's claim on the app
 *      is a pure derivation, pinned in `configure-tug-copy.test.ts`; what
 *      this adds is that the wire carries it and the row says it.
 *   5. A `claude_version_result` below `MIN_CLAUDE_CODE_VERSION` turns the
 *      install row into the step the wizard waits on: the floor named, an
 *      active dot, Update, and no check. The required claim itself is
 *      suppressed under the harness, so the claim is pinned in
 *      `configure-tug-copy.test.ts`; this pins that the row says it.
 *   6. The install row keeps one height through a whole download — counting,
 *      restarted, and paused. The bar rides the plinth's edge strip rather
 *      than stacking under the detail line, so a row that starts installing
 *      does not grow and push every step below it down.
 *
 * Reached through Tug ▸ Configure Tug… (`dispatchControlAction("configure-tug")`,
 * the exact action the menu item posts), because the blocking wizard is
 * suppressed under the harness — an on-demand open is the only way it appears.
 * The wizard is drawn in the overlay page (`overlay-fixture.ts`), so its rows
 * are read there, and a frame the test injects is dispatched there, where its
 * stores read tugcast's broadcast.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugdeck/src/components/chrome/configure-tug.tsx
 * @covers tugdeck/src/components/tugways/tug-step-row.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-copy.ts
 * @covers tugdeck/src/lib/claude-version-store.ts
 * @covers tugrust/crates/tugcast/src/feeds/claude_auth.rs
 */

import { describe, expect, test } from "bun:test";
import { launchTugApp, note } from "./_harness";
import { waitForKeyboardInCard } from "./_harness/card-reach";
import { overlayPage, overlayReady } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "at0440-configure-tug-version-row";
const SETUP = '[data-slot="configure-tug"]';
const INSTALL_ROW = `${SETUP} .configure-tug-step[data-step-key="install"]`;
const INSTALL_DETAIL = `${INSTALL_ROW} .tug-step-row-detail`;
const INSTALL_CTA = `${INSTALL_ROW} [data-slot="tug-push-button"]`;
const INSTALL_CHECK = `${INSTALL_ROW} .configure-tug-step-check`;
const STEP_LABEL = `${SETUP} .tug-step-row-label`;
const SETUP_DONE = `${SETUP} .tug-alert-actions [data-slot="tug-push-button"]`;
const SIGNIN_ROW = `${SETUP} .configure-tug-step[data-step-key="signin"]`;
const SIGNIN_LABEL = `${SIGNIN_ROW} .tug-step-row-label`;
const SIGNIN_DETAIL = `${SIGNIN_ROW} .tug-step-row-detail`;
const SIGNIN_CTA = `${SIGNIN_ROW} [data-slot="tug-push-button"]`;

/** `Version 2.1.222`, and no more: the button or the check says the rest. */
const VERSION_LINE = /^Version \d+\.\d+\.\d+$/;

function deckShape() {
  return {
    cards: [{ id: "A", componentId: "session", title: "Session", closable: true }],
    panes: [
      {
        id: "p1",
        position: { x: 40, y: 40 },
        size: { width: 900, height: 660 },
        cardIds: ["A"],
        activeCardId: "A",
        title: "",
        acceptsFamilies: ["work"],
      },
    ],
    activePaneId: "p1",
    hasFocus: true,
  };
}

function text(selector: string): string {
  return `(function () {
    var node = document.querySelector(${JSON.stringify(selector)});
    return node === null ? "" : node.textContent;
  })()`;
}

function present(selector: string): string {
  return `document.querySelector(${JSON.stringify(selector)}) !== null`;
}

describe.skipIf(!SHOULD_RUN)("AT0440: the install row reports its version", () => {
  test(
    "settles on a real version, and offers Update only when behind",
    async () => {
      const app = await launchTugApp({ testName: "at0440-configure-tug-version-row" });
      const overlay = overlayPage(app);
      try {
        await app.seedDeckState({ state: deckShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { tugSessionId: SID });
        await overlayReady(app);

        await app.evalJS<null>(
          `(window.__tug.dispatchControlAction("configure-tug", {}), null)`,
        );
        await overlay.waitForCondition<boolean>(present(SETUP), { timeoutMs: 8000 });

        // The version pair is a round trip — a local `claude --version` and a
        // network lookup — so the row starts on the version-less fallback and
        // settles when the frame lands. Waiting for the line IS the assertion
        // that the wire works end to end.
        await overlay.waitForCondition<boolean>(
          `/^Version \\d+\\.\\d+\\.\\d+/.test(${text(INSTALL_DETAIL)})`,
          { timeoutMs: 20_000 },
        );
        const detail = await overlay.evalJS<string>(text(INSTALL_DETAIL));
        note(`at0440 install row: ${JSON.stringify(detail)}`);
        expect(detail, "the install row names the installed version").toMatch(
          VERSION_LINE,
        );

        // As the machine has it: the offer or the check, never both or neither.
        const offers = (await overlay.evalJS<string>(text(INSTALL_CTA))).trim();
        const checked = await overlay.evalJS<boolean>(present(INSTALL_CHECK));
        expect(offers, "a settled row offers the update or nothing").toBe(checked ? "" : "Update");

        for (const { installed, latest, behind } of [
          { installed: "2.1.900", latest: "2.1.901", behind: true },
          { installed: "2.1.901", latest: "2.1.901", behind: false },
        ]) {
          await overlay.evalJS<null>(
            `(window.tugdeck.lab.dispatch("claude_version_result", ${JSON.stringify({ installed, latest })}), null)`,
          );
          await overlay.waitForCondition<boolean>(
            `${text(INSTALL_DETAIL)} === ${JSON.stringify(`Version ${installed}`)}`,
            { timeoutMs: 5000 },
          );
          const cta = (await overlay.evalJS<string>(text(INSTALL_CTA))).trim();
          const hasCheck = await overlay.evalJS<boolean>(present(INSTALL_CHECK));
          // Behind the channel, the offer takes the success check's slot.
          expect(cta, `${installed} against ${latest}: the offer`).toBe(behind ? "Update" : "");
          expect(hasCheck, `${installed} against ${latest}: the check`).toBe(!behind);
        }

        // The rest of the wizard speaks the same vocabulary as this edit.
        const labels = JSON.parse(
          await overlay.evalJS<string>(
            `JSON.stringify(Array.from(document.querySelectorAll(${JSON.stringify(
              STEP_LABEL,
            )})).map(function (n) { return n.textContent; }))`,
          ),
        ) as string[];
        note(`at0440 steps: ${JSON.stringify(labels)}`);
        expect(
          labels.filter((label) => /projects folder|Claude Code session/i.test(label)),
          "retired wording is still on screen",
        ).toEqual([]);

        await overlay.waitForCondition<boolean>(present(SETUP_DONE), { timeoutMs: 8000 });
        await overlay.nativeClickAtElement(SETUP_DONE);
        await overlay.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(SETUP)}) === null`,
          { timeoutMs: 8000 },
        );
      } catch (err) {
        const tail = app.tailLog(200);
        if (tail !== "") {
          process.stderr.write(`\n[at0440-configure-tug-version-row] log tail:\n${tail}\n`);
        }
        throw err;
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "a Claude Code below the floor makes the update the step to take",
    async () => {
      const app = await launchTugApp({ testName: "at0440-configure-tug-too-old" });
      const overlay = overlayPage(app);
      try {
        await app.seedDeckState({ state: deckShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { tugSessionId: `${SID}-too-old` });
        await overlayReady(app);

        await app.evalJS<null>(
          `(window.__tug.dispatchControlAction("configure-tug", {}), null)`,
        );
        await overlay.waitForCondition<boolean>(present(SETUP), { timeoutMs: 8000 });
        // Let the real probe land first, or it overwrites the injected frame.
        await overlay.waitForCondition<boolean>(
          `/^Version \\d+\\.\\d+\\.\\d+/.test(${text(INSTALL_DETAIL)})`,
          { timeoutMs: 20_000 },
        );

        await overlay.evalJS<null>(
          `(window.tugdeck.lab.dispatch("claude_version_result", { installed: "2.1.200", latest: "2.1.290" }), null)`,
        );
        await overlay.waitForCondition<boolean>(
          `${text(INSTALL_DETAIL)}.indexOf("Tug needs") !== -1`,
          { timeoutMs: 5000 },
        );
        const detail = await overlay.evalJS<string>(text(INSTALL_DETAIL));
        const cta = await overlay.evalJS<string>(text(INSTALL_CTA));
        const hasCheck = await overlay.evalJS<boolean>(present(INSTALL_CHECK));
        const status = await overlay.evalJS<string>(
          `document.querySelector(${JSON.stringify(INSTALL_ROW)}).getAttribute("data-state")`,
        );
        note(`at0440 too-old row: ${JSON.stringify({ detail, cta, status })}`);

        expect(detail, "the row names the floor and the installed version").toBe(
          "Version 2.1.200 · Tug needs 2.1.285 or later",
        );
        expect(cta.trim(), "the row offers the update").toBe("Update");
        expect(hasCheck, "a too-old install is not a settled step").toBe(false);
        expect(status, "the row is the step the wizard waits on").toBe("active");
      } catch (err) {
        const tail = app.tailLog(200);
        if (tail !== "") {
          process.stderr.write(`\n[at0440-configure-tug-too-old] log tail:\n${tail}\n`);
        }
        throw err;
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "the install row keeps its height through a download",
    async () => {
      const app = await launchTugApp({ testName: "at0440-configure-tug-download-height" });
      const overlay = overlayPage(app);
      try {
        await app.seedDeckState({ state: deckShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { tugSessionId: `${SID}-download-height` });
        await overlayReady(app);

        await app.evalJS<null>(
          `(window.__tug.dispatchControlAction("configure-tug", {}), null)`,
        );
        await overlay.waitForCondition<boolean>(present(SETUP), { timeoutMs: 8000 });
        await overlay.waitForCondition<boolean>(
          `/^Version \\d+\\.\\d+\\.\\d+/.test(${text(INSTALL_DETAIL)})`,
          { timeoutMs: 20_000 },
        );

        const height = `document.querySelector(${JSON.stringify(INSTALL_ROW)}).offsetHeight`;
        // What the plinth allocates is the floor plus the row's own padding:
        // the floor is a `min-height` on a content-box row, and the 4px of
        // edge room under it is padding (`tug-step-row.css`).
        const floor = await overlay.evalJS<number>(
          `(function () {
            var cs = getComputedStyle(document.querySelector(${JSON.stringify(INSTALL_ROW)}));
            var h = parseFloat(cs.getPropertyValue("--tugx-step-row-h"));
            return cs.boxSizing === "border-box" ? h : h + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
          })()`,
        );
        const settled = await overlay.evalJS<number>(height);

        // Each frame goes through the real action table, the path a tugcast
        // frame takes. Zero after bytes is a transfer that started over.
        const bar = `${INSTALL_ROW} [data-testid="configure-tug-bar"]`;
        const restarted = `${INSTALL_ROW} [data-testid="configure-tug-restarted"]`;
        const frames: Array<[string, string, Record<string, unknown>, string]> = [
          ["started", "claude_install_progress", { received: 0, expected: 0, version: "9.9.9" }, present(bar)],
          ["counting", "claude_install_progress", { received: 40_000_000, expected: 100_000_000, version: "9.9.9" }, `${text(INSTALL_DETAIL)}.indexOf("MB") !== -1`],
          ["restarted", "claude_install_progress", { received: 0, expected: 100_000_000, version: "9.9.9" }, present(restarted)],
          ["paused", "claude_download_stopped", { reason: "paused", received: 10_000_000, expected: 100_000_000, version: "9.9.9" }, `${text(INSTALL_DETAIL)}.indexOf("Paused") === 0`],
        ];
        const heights: Record<string, number> = { settled };
        for (const [name, action, payload, ready] of frames) {
          await overlay.evalJS<null>(
            `(window.tugdeck.lab.dispatch(${JSON.stringify(action)}, ${JSON.stringify(payload)}), null)`,
          );
          await overlay.waitForCondition<boolean>(ready, { timeoutMs: 5000 });
          heights[name] = await overlay.evalJS<number>(height);
        }
        note(`at0440 download heights: ${JSON.stringify({ floor, heights })}`);

        for (const [name, h] of Object.entries(heights)) {
          expect(h, `the ${name} row fits the row's allocated height`).toBeLessThanOrEqual(floor);
          expect(h, `the ${name} row is as tall as the settled row`).toBe(settled);
        }
      } catch (err) {
        const tail = app.tailLog(200);
        if (tail !== "") {
          process.stderr.write(`\n[at0440-configure-tug-download-height] log tail:\n${tail}\n`);
        }
        throw err;
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "a probe that could not answer reads as unknown, and the wizard lets go",
    async () => {
      const app = await launchTugApp({ testName: "at0440-configure-tug-probe-failed" });
      const overlay = overlayPage(app);
      try {
        await app.seedDeckState({ state: deckShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { tugSessionId: `${SID}-probe-failed` });
        await overlayReady(app);

        await app.evalJS<null>(
          `(window.__tug.dispatchControlAction("configure-tug", {}), null)`,
        );
        await overlay.waitForCondition<boolean>(present(SETUP), { timeoutMs: 8000 });
        // Wait for the REAL probe to answer before injecting, or the answer
        // lands afterwards and overwrites the injected frame — which is what
        // a first version of this waited into: any label satisfied it,
        // including the un-probed "Log in to Claude" the row starts on. The
        // settled logged-in label is the probe's own answer arriving, and
        // this machine's `claude` is logged in.
        await overlay.waitForCondition<boolean>(
          `/^Logged in/.test(${text(SIGNIN_LABEL)})`,
          { timeoutMs: 30_000 },
        );

        // The frame tugcast sends when `claude auth status` ran past
        // AUTH_PROBE_TIMEOUT, through the same dispatch a real frame takes.
        await overlay.evalJS<null>(
          `(window.tugdeck.lab.dispatch("claude_auth_result", { loggedIn: null, reason: "probe_failed" }), null)`,
        );

        // Promptly, not after the probing deadline: `probe_failed` is an
        // answer, so the wizard must not go back to "Looking for Claude
        // Code…" on it. An earlier revision did exactly that for twelve
        // seconds, which is what this tight budget holds the line on.
        await overlay.waitForCondition<boolean>(
          `${text(SIGNIN_LABEL)}.indexOf("Couldn’t check your login") !== -1`,
          { timeoutMs: 5000 },
        );
        const label = await overlay.evalJS<string>(text(SIGNIN_LABEL));
        const detail = await overlay.evalJS<string>(text(SIGNIN_DETAIL));
        const cta = await overlay.evalJS<string>(text(SIGNIN_CTA));
        note(`at0440 offline login row: ${JSON.stringify({ label, detail, cta })}`);

        // The claim Tug does not have must not be on screen.
        expect(label, "the row says what it does not know").toContain(
          "Couldn’t check your login",
        );
        expect(
          `${label} ${detail}`.toLowerCase(),
          "an unanswered probe never reads as a signed-out user",
        ).not.toContain("logged out");
        // The button stays: it is the user's only retry when the network
        // comes back.
        expect(cta.trim().length, "the row keeps a button to press").toBeGreaterThan(0);

        // And the wizard is still the user's to close — an unanswered probe
        // takes nothing away.
        await overlay.waitForCondition<boolean>(present(SETUP_DONE), { timeoutMs: 8000 });
        await overlay.nativeClickAtElement(SETUP_DONE);
        await overlay.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(SETUP)}) === null`,
          { timeoutMs: 8000 },
        );

        // The deck behind it is reachable, which is the whole point of
        // letting go: a user who cannot sign in can still read their work.
        //
        // The composer, not the bare card container: a click has to land on
        // something that takes it, and the card element is a region rather
        // than a control.
        const COMPOSER = '[data-card-id="A"] [data-slot="tug-text-editor"] .cm-content';
        await app.body("A").waitForCondition<boolean>(present(COMPOSER), { timeoutMs: 8000 });
        await app.body("A").nativeClickAtElement(COMPOSER);
        await waitForKeyboardInCard(app, "A", { timeoutMs: 8000 });
      } catch (err) {
        const tail = app.tailLog(200);
        if (tail !== "") {
          process.stderr.write(`\n[at0440-configure-tug-probe-failed] log tail:\n${tail}\n`);
        }
        throw err;
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
