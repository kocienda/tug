/**
 * at0955-style-census-tab-strips.test.ts — every tab strip looks exactly as it
 * did before the strips shared one look.
 *
 * The pane's tab bar, the help and permission sheets' fixed tab sets and the
 * Settings card's vertical list each drew their tabs from their own rules.
 * They now share one tab look and one selection hook, and the claim worth
 * pinning is that nothing a user can see moved. This file reads a fixed
 * property list off four strips — the pane bar over two text cards, the
 * permission rules sheet's tabs, the help sheet's tabs and the Settings
 * card's section list — each as its strip, its active tab and an inactive
 * one (and, on the horizontal strips, each tab's icon and label), and
 * compares it with the baseline recorded before the change
 * (`style-census/tab-strips.json`; `TUG_STYLE_CENSUS_RECORD=1` rewrites it).
 *
 * Every selector names a strip by a test id or its host's own class and a tab
 * by its ARIA role and selected state, never by a class the change renames,
 * so one selector reads the same element before and after.
 *
 * @covers tests/app-test/_harness/style-census.ts
 * @covers tugdeck/src/components/tugways/tug-tabs.tsx
 * @covers tugdeck/src/components/tugways/tug-tabs.css
 * @covers tugdeck/src/components/tugways/use-tab-selection.ts
 * @covers tugdeck/src/components/chrome/pane-tab-bar.tsx
 * @covers tugdeck/src/components/chrome/pane-tab-bar.css
 * @covers tugdeck/src/components/tugways/tug-tab-view.tsx
 * @covers tugdeck/src/components/tugways/tug-tab-view.css
 * @covers tugdeck/src/components/tugways/cards/help-sheet.tsx
 * @covers tugdeck/src/components/tugways/cards/permission-rules-editor.tsx
 */

import { afterAll, beforeAll, describe, test } from "bun:test";

import { launchTugApp, note, type BodyApp } from "./_harness";
import { kindBody, waitForBodyPainted, waitForBodyReady } from "./_harness/card-reach";
import { censusRead, expectCensus, type CensusEntry, type CensusReading } from "./_harness/style-census";
import { mkTempTugbank, seedTugbankForLaunch } from "./_harness/tugbank-helpers";
import {
  CHECKOUT,
  makeLandingDraftScratch,
  rmLandingDraftScratch,
  standUpCard,
  type LandingDraftScratch,
} from "./landing-draft-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;
const SID = "a7c0d1ea-0000-4000-8000-000000000955";

const exists = (sel: string): string =>
  `document.querySelector(${JSON.stringify(sel)}) !== null`;
const gone = (sel: string): string =>
  `document.querySelector(${JSON.stringify(sel)}) === null`;

const ACTIVE = '[role="tab"][aria-selected="true"]';
const INACTIVE = ':nth-child(1 of [role="tab"][aria-selected="false"])';

/** A strip, its active tab and its first inactive one. */
function strip(root: string): CensusEntry[] {
  return [
    { selector: root },
    { selector: `${root} ${ACTIVE}` },
    { selector: `${root} ${INACTIVE}` },
  ];
}

/** A horizontal strip, plus each of its two tabs' icon and label. */
function horizontal(root: string): CensusEntry[] {
  const out = strip(root);
  for (const tab of [ACTIVE, INACTIVE]) {
    out.push({ selector: `${root} ${tab} > span:nth-child(1)` });
    out.push({ selector: `${root} ${tab} > span:nth-child(2)` });
  }
  return out;
}

const COMPOSER = '[data-card-id="A"] [data-slot="tug-text-editor"] .cm-content';
const PERMISSION_TABS = ".permission-rules-tabs";
const PERMISSION_DONE = ".permission-rules-sheet .tug-sheet-actions button";
const HELP_TABS = ".help-sheet-tabs";
const HELP_DONE = '[data-testid="help-done"]';
const SETTINGS_LIST = '[data-testid="tug-tab-view-list"]';
const PANE_BAR = '[data-testid="tug-tab-bar"]';

/**
 * Read a strip at rest: no transition or animation still running inside it,
 * so a colour is its resting value and never one caught mid-change, and its
 * box the same on two polls running. The Settings card's list is a column
 * the tab view stretches down the card, and in a batch a read taken as the
 * card arrived caught it one row tall, so a strip inside a tab view also
 * waits until it fills most of the view.
 */
async function readAtRest(page: BodyApp, root: string, entries: CensusEntry[]): Promise<CensusReading> {
  await page.waitForCondition<boolean>(
    `(function(){var el=document.querySelector(${JSON.stringify(root)});if(el===null)return false;` +
      `if(el.getAnimations({subtree:true}).length!==0)return false;` +
      `var tv=el.closest(".tug-tab-view");if(tv!==null&&el.getBoundingClientRect().height<tv.getBoundingClientRect().height/2)return false;` +
      `var r=el.getBoundingClientRect();var box=[r.left,r.top,r.width,r.height].join(",");` +
      `var key="__at0955Rest:"+${JSON.stringify(root)};var same=window[key]===box;window[key]=box;return same;})()`,
    { timeoutMs: 4_000 },
  );
  note(
    `${root}: ` +
      (await page.evalJS<string>(
        `(function(){var el=document.querySelector(${JSON.stringify(root)});var pane=el&&el.closest(".tug-pane");` +
          `var tabs=el?Array.prototype.map.call(el.querySelectorAll('[role="tab"]'),function(t){return (t.getAttribute("aria-selected")==="true"?"*":"")+t.textContent.trim();}):[];` +
          `return JSON.stringify({pane:pane?pane.getAttribute("data-focused"):null,keyView:el&&el.hasAttribute("data-key-view-kbd"),within:el&&el.hasAttribute("data-key-within"),tabs:tabs});})()`,
      )),
  );
  return censusRead(page, entries);
}

let scratch: LandingDraftScratch | null = null;

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeLandingDraftScratch("at0955-census", SID);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmLandingDraftScratch(scratch);
});

/** Two text cards stacked in one pane, so the pane draws its tab bar. */
function twoTabDeck() {
  return {
    cards: [
      { id: "T", componentId: "text", title: "File", closable: true },
      { id: "U", componentId: "text", title: "File", closable: true },
    ],
    panes: [
      {
        id: "p1",
        position: { x: 30, y: 30 },
        size: { width: 780, height: 560 },
        cardIds: ["T", "U"],
        activeCardId: "T",
        title: "",
        acceptsFamilies: ["maker"],
      },
    ],
    activePaneId: "p1",
    hasFocus: true,
  };
}

describe.skipIf(!SHOULD_RUN)("at0955 — style census: tab strips", () => {
  test(
    "four tab strips match their recording",
    async () => {
      if (scratch === null) throw new Error("at0955: no scratch repository");
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0955-style-census-tab-strips",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch.scratch.dataRoot },
      });
      try {
        const reading: CensusReading = {};

        // A session card in a real repository: its composer opens the two
        // sheets by their slash commands, as a user does.
        await standUpCard(app, scratch);
        const session: BodyApp = app.body("A");
        await session.waitForCondition<boolean>(exists(COMPOSER), { timeoutMs: 20_000 });

        const runCommand = async (command: string): Promise<void> => {
          await session.nativeClickAtElement(COMPOSER);
          await app.nativeType(command);
          await Bun.sleep(200);
          await app.nativeKey("Escape");
          await Bun.sleep(200);
          await app.nativeKey("Return", ["cmd"]);
        };

        // The permission rules sheet: five fixed tabs, Allow selected.
        await runCommand("/permissions");
        await session.waitForCondition<boolean>(exists(`${PERMISSION_TABS} ${ACTIVE}`), { timeoutMs: 8_000 });
        Object.assign(reading, await readAtRest(session, PERMISSION_TABS, horizontal(PERMISSION_TABS)));
        await session.click(PERMISSION_DONE);
        await session.waitForCondition<boolean>(gone(PERMISSION_TABS), { timeoutMs: 8_000 });

        // The help sheet: its fixed tabs.
        await runCommand("/help");
        await session.waitForCondition<boolean>(exists(`${HELP_TABS} ${ACTIVE}`), { timeoutMs: 8_000 });
        Object.assign(reading, await readAtRest(session, HELP_TABS, horizontal(HELP_TABS)));
        await session.click(HELP_DONE);
        await session.waitForCondition<boolean>(gone(HELP_TABS), { timeoutMs: 8_000 });

        // The Settings card's vertical section list.
        await app.evalJS(
          `window.__tug.dispatchControlAction("show-card", { component: "settings" })`,
        );
        const settings = kindBody(app, "settings");
        await settings.waitForCondition<boolean>(exists(`${SETTINGS_LIST} ${ACTIVE}`), { timeoutMs: 10_000 });
        // A ready body may not yet be placed: until the host gives it its
        // frame the list lays out in a viewport one row tall, which is what a
        // read taken in a batch caught.
        await waitForBodyPainted(app, "settings");
        // The card settles as the key card with its list the key view; a sheet
        // closing in the session card can hold the focus a moment longer, so
        // read once the Settings card has it.
        await settings.waitForCondition<boolean>(
          `(function(){var el=document.querySelector(${JSON.stringify(SETTINGS_LIST)});var pane=el&&el.closest(".tug-pane");` +
            `return pane!==null && pane.getAttribute("data-focused")==="true" && el.hasAttribute("data-key-view-kbd");})()`,
          { timeoutMs: 8_000 },
        );
        Object.assign(reading, await readAtRest(settings, SETTINGS_LIST, strip(SETTINGS_LIST)));

        // The pane's tab bar over two text cards.
        await app.seedDeckState({ state: twoTabDeck(), focusCardId: "T" });
        const text = await waitForBodyReady(app, "T");
        await text.waitForCondition<boolean>(exists(`${PANE_BAR} ${ACTIVE}`), { timeoutMs: 15_000 });
        Object.assign(reading, await readAtRest(text, PANE_BAR, horizontal(PANE_BAR)));

        expectCensus("tab-strips", reading);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
