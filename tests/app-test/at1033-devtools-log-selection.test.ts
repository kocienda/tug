/**
 * at1033-devtools-log-selection.test.ts — the DevTools Log tab's copy takes
 * the selected rows, or every row shown when none is selected.
 *
 * Four entries logged in the shell are filtered to in the DevTools body, and
 * selected with real clicks: a click picks a row, a ⇧-click ranges from it, a
 * ⌘-click takes one out. Copy text is read before and after.
 *
 * @covers tugdeck/src/components/devtools/log-inspector.tsx
 * @covers tugdeck/src/components/devtools/log-inspector.css
 * @covers tugdeck/src/components/devtools/log-row.tsx
 * @covers tugdeck/src/components/devtools/log-selection.ts
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp } from "./_harness";
import { bodyOfKind } from "./_harness/card-reach";
import { holdModifier } from "./_harness/client";
import { mkTempTugbank, rmTempTugbank, seedTugbankForLaunch } from "./_harness/tugbank-helpers";
import { settleFor } from "./body-grounding/_bodies";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const READ_MS = 8_000;

const MESSAGES = ".devlog-row-message";
const SELECTED = '.devlog-row[data-selected="true"] .devlog-row-message';
const FILTER_INPUT = ".devlog-text input";
const COPY_TEXT = ".devlog-toolbar-actions button:last-of-type";
const PICKS = ["log pick one", "log pick two", "log pick three", "log pick four"];

const textsOf = (selector: string): string =>
  `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).map(function (el) { return el.textContent || ""; })`;

/** The centre of the row whose message is `message`. */
const rowPoint = (message: string): string =>
  `(function () {
    var el = Array.from(document.querySelectorAll(${JSON.stringify(MESSAGES)})).find(function (m) { return m.textContent === ${JSON.stringify(message)}; });
    var r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`;

/** Keep what the page copies as text on `window.__copied`, off the pasteboard. */
const CAPTURE_COPIED_TEXT = `(function () {
  window.__copied = null;
  Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: function (t) { window.__copied = t; return Promise.resolve(); } });
  return true;
})()`;

describe.skipIf(!SHOULD_RUN)("at1033: the DevTools log copies its selection", () => {
  test(
    "copy takes every row, then only the rows a click, a ⇧-click and a ⌘-click select",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath);
      const app = await launchTugApp({
        testName: "at1033-devtools-log-selection",
        env: { TUGBANK_PATH: tugbankPath },
      });
      try {
        await app.dispatchControlAction("show-devtools");
        const body = await bodyOfKind(app, "devtools");
        await body.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(FILTER_INPUT)}) !== null`, { timeoutMs: READ_MS });
        // card-dom: shell
        await app.evalJS<null>(`(${JSON.stringify(PICKS)}.forEach(function (m) { window.tugDevLog.info("at1033", m); }), null)`);
        await body.nativeClickAtElement(FILTER_INPUT);
        await app.nativeType("log pick");
        const shown = await settleFor(() => body.evalJS<string[]>(textsOf(MESSAGES)), (m) => m.length === PICKS.length, READ_MS);
        expect(shown, "the filter leaves the four entries").toEqual(PICKS);
        expect(await body.evalJS<boolean>(CAPTURE_COPIED_TEXT)).toBe(true);

        const click = async (message: string, modifier?: "shift" | "cmd"): Promise<void> => {
          const viewportPoint = await body.evalJS<{ x: number; y: number }>(rowPoint(message));
          if (modifier === undefined) {
            await body.rpcCall<void>("nativeClick", { viewportPoint });
            return;
          }
          await holdModifier(body, [modifier], async (inner) => {
            await inner.rpcCall<void>("nativeClick", { viewportPoint });
          });
        };
        const expectSelected = async (messages: string[], why: string): Promise<void> => {
          const got = await settleFor(() => body.evalJS<string[]>(textsOf(SELECTED)), (m) => m.join() === messages.join(), READ_MS);
          expect(got, why).toEqual(messages);
        };
        const expectCopied = async (messages: string[], why: string): Promise<void> => {
          // The button takes no press while it still reads "Copied".
          await body.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(COPY_TEXT)}).dataset.tugConfirming === undefined`, { timeoutMs: READ_MS });
          await body.evalJS<null>("(window.__copied = null)");
          await body.nativeClickAtElement(COPY_TEXT);
          const copied = await settleFor(() => body.evalJS<string | null>("window.__copied"), (t) => t !== null, READ_MS);
          const lines = (copied ?? "").split("\n");
          expect(lines.map((line) => PICKS.find((m) => line.endsWith(m)) ?? line), why).toEqual(messages);
        };

        await expectCopied(PICKS, "with nothing selected the copy holds every row shown");
        await click(PICKS[0]);
        await expectSelected([PICKS[0]], "a click selects its row");
        await click(PICKS[2], "shift");
        await expectSelected(PICKS.slice(0, 3), "a ⇧-click selects the range");
        await click(PICKS[1], "cmd");
        await expectSelected([PICKS[0], PICKS[2]], "a ⌘-click takes one row out");
        await expectCopied([PICKS[0], PICKS[2]], "the copy holds the selected rows alone");
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
  );
});
