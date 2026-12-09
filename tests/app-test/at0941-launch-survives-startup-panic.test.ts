/**
 * at0941-launch-survives-startup-panic.test.ts — a panic in a startup step
 * tugcast can serve without costs that step, and the user is told; a panic
 * startup cannot absorb stalls the launch with its cause on screen.
 *
 * ## What this pins
 *
 * tugcast's startup runs on the thread `main` blocks on, so a panic anywhere
 * in it used to exit 101; Tug.app respawned tugcast into the same panic and
 * the launch never left "starting tugcast" (issue #178). The steps startup
 * can do without now run under `boot::guard`, which catches the panic, keeps
 * the step, and sends the list on the `ready` message, which Tug.app logs.
 * The deck reads the same list from tugcast (`GET /api/launch-health`) and
 * tells the user in the app's own alert, which the overlay page draws.
 *
 * ## Shape
 *
 *   1. Launch with `TUG_FORCE_BOOT_PANIC` naming one guarded step. A debug
 *      tugcast panics inside that step; under the harness nothing else is
 *      ever caught, so every other app-test still fails on a startup panic.
 *   2. The deck comes up: the launch finished.
 *   3. The app's alert stands on the overlay page, naming the step, with
 *      "OK" as its confirm, the default at the bottom right, and "Show Log"
 *      beside it.
 *   4. The app's log holds tugcast's own stderr line for the skip (stderr is
 *      read by the app now, and used to go nowhere) and the step as the
 *      `ready` message carried it.
 *   5. tugcast never respawned.
 *
 * The second test forces a panic outside every guard (`fatal`). tugcast
 * exits 101 each time it is respawned, and at the third exit the splash says
 * so. What it says now carries the panic, read from tugcast's stderr: the
 * launch in issue #178 showed an exit code and nothing else.
 *
 * The third test is issue #178's own cause: the saved source tree is a
 * directory that has since moved. The app launches as one with no source
 * tree chosen, says so in its log, and tugcast never sees the missing path.
 *
 * @covers tugrust/crates/tugcast/src/boot/guard.rs
 * @covers tugrust/crates/tugcast/src/boot/serve.rs
 * @covers tugrust/crates/tugcast/src/main.rs
 * @covers tugapp/Sources/TugcastCauseLine.swift
 * @covers tugapp/Sources/AppDelegate.swift
 * @covers tugdeck/src/components/tugways/launch-health-notice.tsx
 * @covers tugdeck/src/lib/launch-health-store.ts
 */

import { describe, expect, test } from "bun:test";
import { launchTugApp } from "./_harness";
import { mkSeededTugbank, rmTempTugbank } from "./_harness/tugbank-helpers";
import { overlayReady } from "./overlay-fixture";

const ALERT = '[data-slot="tug-alert"]';
const text = (selector: string): string => `(document.querySelector(${JSON.stringify(selector)})?.textContent ?? "").trim()`;

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";

const TEST_TIMEOUT_MS = 60_000;

/** The guarded step the launch forces to panic. */
const STEP = "moving snippets to jots";

describe.skipIf(!SHOULD_RUN)("at0941: a launch survives a panic in an optional startup step", () => {
  test(
    "the deck comes up, and the skipped step reaches the log and the user",
    async () => {
      const app = await launchTugApp({
        skipAccessibilityPreflight: true,
        // The alert holds the keyboard, so the shell never reads focused.
        skipInterfaceSettle: true,
        testName: "at0941-launch-survives-startup-panic",
        env: { TUG_FORCE_BOOT_PANIC: STEP },
      });
      try {
        await app.waitForCondition<boolean>(`typeof window.__tug !== "undefined"`, { timeoutMs: 15_000 });

        const overlay = await overlayReady(app);
        await overlay.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(ALERT)}) !== null`, {
          timeoutMs: 10_000,
        });
        expect(await overlay.evalJS<string>(text(`${ALERT} .tug-alert-title`)), "the user was told").toBe(
          "Tug Started Without Some of Its Parts",
        );
        expect(await overlay.evalJS<string>(text(`${ALERT} .tug-alert-message`))).toContain(
          `skipped ${STEP} and carried on`,
        );
        const buttons = await overlay.evalJS<string[]>(
          `Array.from(document.querySelectorAll(${JSON.stringify(`${ALERT} .tug-alert-actions [data-slot="tug-push-button"]`)})).map(function (b) { return (b.textContent || "").trim(); })`,
        );
        expect(buttons, "OK is the default at the right; Show Log sits beside it").toEqual(["Show Log", "OK"]);
        const ringed = await overlay.evalJS<string[]>(
          `Array.from(document.querySelectorAll(${JSON.stringify(`${ALERT} .tug-alert-actions [data-slot="tug-push-button"]`)})).filter(function (b) { return b.hasAttribute("data-key-view-kbd"); }).map(function (b) { return (b.textContent || "").trim(); })`,
        );
        expect(ringed, "the default OK holds the key view's ring").toEqual(["OK"]);
        expect(
          await overlay.evalJS<string | null>(`document.documentElement.getAttribute("data-app-active")`),
          "the page knows the app is frontmost, so the ring is painted",
        ).toBe("true");
        expect(
          await overlay.evalJS<boolean>(`document.querySelector(${JSON.stringify(`${ALERT} .tug-alert-icon svg`)}) !== null`),
          "the alert wears its icon",
        ).toBe(true);

        const log = app.tugappLog();
        const lines = log.split("\n");
        const stderrLine = lines.find((line) => line.includes("stderr: tugcast: error: startup step"));
        expect(stderrLine, "tugcast's stderr reached the app's log").toBeDefined();
        expect(stderrLine).toContain(`"${STEP}" panicked at`);
        expect(stderrLine).toContain("tugcast starts without it");

        const readyLine = lines.find((line) => line.includes("started without a step"));
        expect(readyLine, "the ready message carried the skipped step").toBeDefined();
        expect(readyLine).toContain(STEP);
        expect(readyLine).toContain("TUG_FORCE_BOOT_PANIC");

        expect(log, "tugcast was never respawned").not.toContain("respawning after unexpected exit");

        process.stdout.write("VERDICT: PASS\n");
      } catch (err) {
        process.stdout.write("VERDICT: FAIL\n");
        const tail = app.tailLog(200);
        if (tail !== "") process.stderr.write(`\n[at0941] log tail:\n${tail}\n`);
        throw err;
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "a panic no guard absorbs stalls the launch and names its cause",
    async () => {
      const app = await launchTugApp({
        skipAccessibilityPreflight: true,
        // The interface never loads, so no page ever reads focused.
        skipInterfaceSettle: true,
        testName: "at0941-launch-stall-names-cause",
        env: { TUG_FORCE_BOOT_PANIC: "fatal" },
      });
      try {
        // The third exit in a row is what mounts the stall; the backoff
        // before it is 1 s then 2 s.
        const deadline = Date.now() + 20_000;
        let log = app.tugappLog();
        while (!log.includes("tugcast has exited 3 times in a row") && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 100));
          log = app.tugappLog();
        }

        const stalled = log.slice(log.indexOf("tugcast has exited 3 times in a row"));
        expect(stalled, "the launch stalled at the third exit").toContain("last exit code 101");
        expect(stalled, "and the stall names the panic").toContain(
          "TUG_FORCE_BOOT_PANIC forced a fatal panic in startup",
        );

        const respawn = log.split("\n").find((line) => line.includes("respawning after unexpected exit"));
        expect(respawn, "each respawn records the reason that run gave").toContain(
          "TUG_FORCE_BOOT_PANIC forced a fatal panic in startup",
        );

        process.stdout.write("VERDICT: PASS\n");
      } catch (err) {
        process.stdout.write("VERDICT: FAIL\n");
        const tail = app.tailLog(200);
        if (tail !== "") process.stderr.write(`\n[at0941] log tail:\n${tail}\n`);
        throw err;
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "a saved source tree that has moved is left out of the launch",
    async () => {
      const moved = `/tmp/at0941-moved-source-tree-${process.pid}`;
      const tugbank = mkSeededTugbank([
        { domain: "dev.tugapp.app", key: "source-tree-path", type: "string", value: moved },
      ]);
      const app = await launchTugApp({
        skipAccessibilityPreflight: true,
        testName: "at0941-moved-source-tree",
        env: { TUGBANK_PATH: tugbank },
      });
      try {
        await app.waitForCondition<boolean>(`typeof window.__tug !== "undefined"`, { timeoutMs: 15_000 });

        const log = app.tugappLog();
        const line = log.split("\n").find((l) => l.includes("source tree is not a directory"));
        expect(line, "the app said it left the moved tree out").toBeDefined();
        expect(line).toContain(moved);
        expect(log, "tugcast was never respawned").not.toContain("respawning after unexpected exit");
        expect(log, "tugcast skipped no step").not.toContain("started without a step");

        process.stdout.write("VERDICT: PASS\n");
      } catch (err) {
        process.stdout.write("VERDICT: FAIL\n");
        const tail = app.tailLog(200);
        if (tail !== "") process.stderr.write(`\n[at0941] log tail:\n${tail}\n`);
        throw err;
      } finally {
        await app.close();
        rmTempTugbank(tugbank);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
