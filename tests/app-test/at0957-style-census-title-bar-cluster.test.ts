/**
 * at0957-style-census-title-bar-cluster.test.ts — the title bar's controls
 * look exactly as they did when the bar wrapped each one in a tooltip span of
 * its own.
 *
 * The title bar used to put its tooltip-bearing controls inside a hand-made
 * anchor span so a disabled control could still raise its tooltip. The
 * controls now carry their tooltips and draw that anchor themselves, and the
 * claim worth pinning is that nothing a user can see moved. This file reads
 * each control and the element holding it — a title-bar item button, Move to
 * workspace, the width menu, the stack badge and Close — on a Text card's
 * title bar, and compares them with the baseline recorded
 * before the change (`style-census/title-bar-cluster.json`;
 * `TUG_STYLE_CENSUS_RECORD=1` rewrites it).
 *
 * The `…` verb menu is not read: a Text card publishes no menu items, so it
 * draws no `…`, and its composition (a tooltip over a popup menu whose
 * trigger is an icon button) is Move to workspace's, which is read.
 *
 * Every control is named by its test id and its holder as `:has(> <it>)`, so
 * one selector reads the same element whether the holder is the old span or
 * the control's own anchor.
 *
 * @covers tests/app-test/_harness/style-census.ts
 * @covers tugdeck/src/components/chrome/card-title-bar.tsx
 * @covers tugdeck/src/components/tugways/tug-icon-button.tsx
 * @covers tugdeck/src/components/tugways/tug-popup-menu.tsx
 * @covers tugdeck/src/components/tugways/tug-tooltip.tsx
 */

import { describe, test } from "bun:test";

import { launchTugApp, note } from "./_harness";
import { mkTextFixture } from "./_harness/fixtures";
import { censusRead, expectCensus, type CensusEntry } from "./_harness/style-census";
import {
  AFTER_LAND_MS,
  BADGE,
  CLOSE_BUTTON,
  FIXTURE_CONTENT,
  MOVE_SPACE_BUTTON,
  OPTIONS_BUTTON,
  SHOULD_RUN,
  TEST_TIMEOUT_MS,
  WIDTH_BUTTON,
  cardChrome,
  deckShape,
  wait,
} from "./title-bar-tooltips-fixture";

const BAR = '[data-testid="tug-pane-title-bar"]';

const CONTROLS = [OPTIONS_BUTTON, MOVE_SPACE_BUTTON, WIDTH_BUTTON, BADGE, CLOSE_BUTTON];

/** Each control, and the element that holds it. */
const ENTRIES: CensusEntry[] = CONTROLS.flatMap((sel) => [
  { selector: sel },
  { selector: `:has(> ${sel})` },
]);

describe.skipIf(!SHOULD_RUN)("at0957 — style census: the title bar's controls", () => {
  test(
    "each control and its holder match their recording",
    async () => {
      const app = await launchTugApp({ testName: "at0957-style-census-title-bar-cluster" });
      try {
        await app.seedDeckState({
          state: deckShape(),
          cardStates: {
            A: { content: { path: mkTextFixture("at0957-", FIXTURE_CONTENT).file, anchor: { line: 1, ch: 0 }, scrollTop: 0 } },
          },
          focusCardId: "A",
        });
        await app.waitForCondition<boolean>(
          `document.querySelectorAll('.tug-pane[data-pane-id]').length === 2`,
          { timeoutMs: 5000 },
        );
        const chrome = await cardChrome(app);
        await wait(AFTER_LAND_MS);
        await chrome.waitForCondition<boolean>(
          `(function(){var b=document.querySelector(${JSON.stringify(BAR)});return b!==null && b.getAnimations({subtree:true}).length===0;})()`,
          { timeoutMs: 4_000 },
        );
        note(
          "holders: " +
            (await chrome.evalJS<string>(
              `JSON.stringify(${JSON.stringify(CONTROLS)}.map(function(s){var el=document.querySelector(s);return el===null?null:el.parentElement.className;}))`,
            )),
        );
        expectCensus("title-bar-cluster", await censusRead(chrome, ENTRIES));
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
