/**
 * at1061-transcript-view-setting.test.ts — the transcript view in Settings:
 * one control of two segments, each over the line that says what it gives.
 *
 * The launch is told Verbose, so that segment is the one on. A press on
 * Condensed is drawn by every page, and a press on Verbose takes it back.
 *
 * @covers tugdeck/src/components/tugways/cards/settings-session-card-body.tsx
 * @covers tugdeck/src/components/tugways/cards/settings-session-card-body.css
 * @covers tugdeck/src/lib/transcript-view-store.ts
 */

import { describe, expect, test } from "bun:test";
import { copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { launchTugApp, note } from "./_harness";
import { kindBody } from "./_harness/card-reach";
import { TRANSCRIPT_CONDENSED } from "./_harness/transcript-view";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 60_000;

const CONTROL = '[data-testid="settings-transcript-view"]';
const SEGMENT = (view: string): string => `${CONTROL} [data-segment-value="${view}"]`;

interface Reading {
  on: string[];
  /** Each segment's line, and how far its middle is from its segment's. */
  lines: { text: string; off: number; cut: boolean }[];
}

const READ = `(function () {
  const control = document.querySelector(${JSON.stringify(CONTROL)});
  const segments = Array.from(control.querySelectorAll("[data-segment-value]"));
  const lines = Array.from(control.parentElement.children).filter((el) => el !== control);
  const middle = (el) => { const r = el.getBoundingClientRect(); return r.left + r.width / 2; };
  return {
    on: segments.filter((el) => el.getAttribute("data-state") === "on").map((el) => el.getAttribute("data-segment-value")),
    lines: lines.map((el, at) => ({
      text: el.textContent,
      off: Math.abs(middle(el) - middle(segments[at])),
      cut: el.scrollWidth > el.clientWidth + 1,
    })),
  };
})()`;

describe.skipIf(!SHOULD_RUN)("AT1061: the transcript view in Settings", () => {
  test(
    "each segment says what it gives, and a press is drawn at once",
    async () => {
      const app = await launchTugApp({ testName: "at1061-transcript-view-setting" });
      try {
        await app.evalJS(`window.__tug.dispatchControlAction("show-card", { component: "settings" })`);
        const settings = kindBody(app, "settings");
        await settings.click('[data-testid="tug-tab-view-list"] [data-tab-value="sessionCard"]');
        await settings.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(CONTROL)}) !== null`, {
          timeoutMs: 10_000,
        });
        const first = await settings.evalJS<Reading>(READ);
        const kept = join(tmpdir(), "at1061-setting.png");
        copyFileSync((await settings.screenshot()).path, kept);
        note(`at1061 screenshot: ${kept}`, JSON.stringify(first));

        const press = async (view: "condensed" | "verbose"): Promise<string[]> => {
          await settings.click(SEGMENT(view));
          await settings.waitForCondition<boolean>(`${TRANSCRIPT_CONDENSED} === ${view === "condensed"}`, {
            timeoutMs: 10_000,
          });
          await app.waitForCondition<boolean>(`${TRANSCRIPT_CONDENSED} === ${view === "condensed"}`, {
            timeoutMs: 10_000,
          });
          return (await settings.evalJS<Reading>(READ)).on;
        };

        expect(first.on).toEqual(["verbose"]);
        expect(first.lines.map((line) => line.text)).toEqual([
          "Groups a turn's work into a few rows, with the answer under them.",
          "Shows every call as its own block, in the order it ran.",
        ]);
        for (const line of first.lines) {
          expect(line.off, "the line is under its own segment").toBeLessThan(12);
          expect(line.cut, "and is shown whole").toBe(false);
        }
        expect(await press("condensed")).toEqual(["condensed"]);
        expect(await press("verbose")).toEqual(["verbose"]);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
