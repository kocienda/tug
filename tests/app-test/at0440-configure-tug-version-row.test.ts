/**
 * at0440-configure-tug-version-row.test.ts — Configure Tug's Claude Code
 * section reports a real version, and offers the update only when it is
 * genuinely behind.
 *
 * The version comes off the wire: `check_claude_version` →
 * `claude_version_result`, `claude --version` locally plus the release
 * channel. So the first test drives the real probe against the `claude` on the
 * machine running it.
 *
 * What is pinned:
 *   1. The version line settles on a real version. Update is there exactly when
 *      the line says a newer one is available; the machine is in one of those
 *      states, so both are then given, each with a pair that reads one way.
 *      Being a version behind leaves the section settled, and Done ready.
 *   2. A version below Tug's floor is what the panel waits on: the floor is
 *      named, Update is the one button that wears the ring, and Done waits.
 *      The claim on the app is suppressed under the harness, and is pinned in
 *      `configure-tug-sections.test.ts`.
 *   3. The section keeps one height from the offer through a whole download:
 *      started, counting with and without a time left, started over and paused.
 *      A section that grew would move everything under the pointer as the work
 *      began.
 *   4. A login probe that could not answer (`loggedIn: null`,
 *      `reason: "probe_failed"`, what tugcast sends past its deadline) is said
 *      as that and never as "Logged out". It offers another try, Escape still
 *      closes the panel, and the deck behind it takes a click.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`. Needs a logged-in machine.
 *
 * @covers tugdeck/src/components/chrome/configure-tug.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-claude.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-fact.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-copy.ts
 * @covers tugdeck/src/lib/claude-version-store.ts
 * @covers tugrust/crates/tugcast/src/feeds/claude_auth.rs
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { note } from "./_harness";
import { waitForKeyboardInCard } from "./_harness/card-reach";
import { sessionCardShape } from "./_harness/shapes";
import { answer, inPanel, PANEL_GONE, panelReads, present, pressDone, section } from "./configure-tug-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

/** The oldest Claude Code Tug runs on, from the file the panel reads it from. */
const FLOOR = readFileSync(resolve(import.meta.dir, "../../capabilities/FLOOR"), "utf8").trim();

const VERSION_LINE = /^\d+\.\d+\.\d+( · (Up to date|\d+\.\d+\.\d+ is available))?$/;

describe.skipIf(!SHOULD_RUN)("AT0440: the Claude Code section reports its version", () => {
  test(
    "settles on a real version, and offers Update only when behind",
    async () => {
      await inPanel("at0440-version", {}, async (_app, overlay) => {
        const real = await panelReads(
          overlay,
          { sections: { claude: { facts: { "claude-version": { detail: expect.stringMatching(VERSION_LINE) } } } } },
          "the real probe names a version",
          20_000,
        );
        const line = real.sections.claude!.facts["claude-version"]!;
        note(`at0440 real version: ${JSON.stringify(line)}`);
        expect(line.buttons, "Update is there when a newer version is, and only then").toEqual(
          line.detail.includes("is available") ? ["Update"] : [],
        );

        for (const { installed, latest, detail, buttons } of [
          { installed: "2.1.900", latest: "2.1.901", detail: "2.1.900 · 2.1.901 is available", buttons: ["Update"] },
          { installed: "2.1.901", latest: "2.1.901", detail: "2.1.901 · Up to date", buttons: [] },
        ]) {
          await answer(overlay, "claude_version_result", { installed, latest });
          await panelReads(
            overlay,
            {
              badges: { claude: "Claude Code ready" },
              sections: { claude: { state: "done", facts: { "claude-version": { detail, buttons } } } },
              leave: { disabled: false },
            },
            `${installed} against ${latest}`,
          );
        }
        await pressDone(overlay);
      });
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "a Claude Code below the floor makes the update what the panel waits on",
    async () => {
      await inPanel("at0440-too-old", {}, async (_app, overlay) => {
        await answer(overlay, "claude_version_result", { installed: "2.1.200", latest: "2.1.901" });
        const read = await panelReads(
          overlay,
          {
            badges: { claude: "Set up Claude Code" },
            sections: {
              claude: {
                state: "needs",
                facts: {
                  "claude-version": { detail: `2.1.200 · Tug needs ${FLOOR} or later`, buttons: ["Update"] },
                },
              },
            },
            needed: "Still needed: Claude Code.",
            leave: { disabled: true },
            rings: ["install-cta"],
          },
          "a too-old Claude Code",
        );
        note(`at0440 too old: ${JSON.stringify(read.sections.claude!.facts["claude-version"])}`);
      });
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "the section keeps its height through a download",
    async () => {
      await inPanel("at0440-download-height", {}, async (_app, overlay) => {
        const height = (): Promise<number> =>
          overlay.evalJS<number>(`document.querySelector(${JSON.stringify(section("claude"))}).offsetHeight`);
        // Each frame is given through the real action table, the path a tugcast
        // frame takes. Zero after bytes is a transfer that started over.
        const frames: [string, string, Record<string, unknown>, unknown][] = [
          ["offered", "claude_version_result", { installed: "2.1.900", latest: "2.1.901" }, expect.stringContaining("is available")],
          ["started", "claude_install_progress", { received: 0, expected: 0, version: "9.9.9" }, expect.not.stringContaining("is available")],
          ["timed", "claude_install_progress", { received: 500_000, expected: 210_000_000, version: "9.9.9" }, expect.stringMatching(/^500 kB of 210 MB · \d+ (s|min) left$/)],
          ["counting", "claude_install_progress", { received: 84_000_000, expected: 210_000_000, version: "9.9.9" }, expect.stringMatching(/^84\.0 of 210 MB/)],
          ["restarted", "claude_install_progress", { received: 0, expected: 210_000_000, version: "9.9.9" }, "Starting over with a newer version"],
          ["paused", "claude_download_stopped", { reason: "paused", received: 84_000_000, expected: 210_000_000, version: "9.9.9" }, "Paused at 40%"],
        ];
        const heights: Record<string, number> = {};
        for (const [name, action, payload, detail] of frames) {
          // Half a megabyte in this long is a rate with minutes to go, so the time left is said.
          if (name === "timed") await Bun.sleep(400);
          await answer(overlay, action, payload);
          await panelReads(overlay, { sections: { claude: { facts: { "claude-version": { detail } } } } }, name);
          heights[name] = await height();
        }
        note(`at0440 download heights: ${JSON.stringify(heights)}`);
        for (const [name, h] of Object.entries(heights)) {
          expect(h, `${name} is as tall as the offer`).toBe(heights.offered!);
        }
      });
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "a probe that could not answer reads as unknown, and the panel lets go",
    async () => {
      const sid = "at0440-probe-failed";
      const deck = {
        state: sessionCardShape(),
        ready: async (app: Parameters<Parameters<typeof inPanel>[2]>[0]) => {
          await app.bindSession("A", { tugSessionId: sid });
        },
      };
      await inPanel(sid, { deck }, async (app, overlay) => {
        await answer(overlay, "claude_auth_result", { loggedIn: null, reason: "probe_failed" });
        // Promptly: a probe that failed is an answer, so the section does not
        // go back to looking for one.
        const read = await panelReads(
          overlay,
          {
            sections: {
              claude: {
                state: "needs",
                facts: {
                  "claude-account": { detail: "Couldn’t check. Claude Code didn’t answer.", buttons: ["Retry"] },
                },
              },
            },
            leave: { disabled: true },
          },
          "an unanswered login probe",
          5_000,
        );
        expect(JSON.stringify(read.sections.claude).toLowerCase(), "it never says logged out").not.toContain("logged out");

        await app.nativeKey("Escape");
        await overlay.waitForCondition<boolean>(PANEL_GONE, { timeoutMs: 8_000 });

        // The composer, since a click has to land on something that takes it.
        const composer = '[data-card-id="A"] [data-slot="tug-text-editor"] .cm-content';
        await app.body("A").waitForCondition<boolean>(present(composer), { timeoutMs: 8_000 });
        await app.body("A").nativeClickAtElement(composer);
        await waitForKeyboardInCard(app, "A", { timeoutMs: 8_000 });
      });
    },
    TEST_TIMEOUT_MS,
  );
});
