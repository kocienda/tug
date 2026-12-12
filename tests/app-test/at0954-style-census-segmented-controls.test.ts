/**
 * at0954-style-census-segmented-controls.test.ts — the single- and
 * multiple-select segment controls look exactly as they did before their two
 * components became one.
 *
 * The choice group (one value) and the option group (a set of values) were
 * near-copies with their own stylesheets. They are now one segmented control
 * with a selection mode, and the claim worth pinning is that nothing a user
 * can see moved. This file reads a fixed property list off four groups — the
 * composer's Route group, the Settings card's Tooltip delay and Card masthead
 * paths groups, and the text card find bar's options toolbar — each as its
 * root, its selected segment and its first unselected one, and compares it
 * with the baseline recorded before the components merged
 * (`style-census/segmented-controls.json`; `TUG_STYLE_CENSUS_RECORD=1`
 * rewrites it).
 *
 * Every selector names the group by its ARIA role and label and a segment by
 * its checked or pressed state, never by a class or data attribute the merge
 * renames, so one selector reads the same element before and after.
 *
 * @covers tests/app-test/_harness/style-census.ts
 * @covers tugdeck/src/components/tugways/tug-segmented-control.tsx
 * @covers tugdeck/src/components/tugways/tug-segmented-control.css
 * @covers tugdeck/src/components/tugways/internal/tug-group-utils.tsx
 * @covers tugdeck/src/components/tugways/internal/tug-group-utils.css
 * @covers tugdeck/src/components/tugways/internal/tug-find-cluster.tsx
 * @covers tugdeck/src/components/tugways/internal/tug-find-cluster.css
 * @covers tugdeck/src/components/tugways/cards/settings-general-body.tsx
 * @covers tugdeck/src/components/tugways/cards/prompt-entry.tsx
 * @covers tugdeck/src/components/tugways/cards/prompt-entry.css
 */

import { afterAll, beforeAll, describe, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { launchTugApp, type BodyApp } from "./_harness";
import { kindBody, waitForBodyReady } from "./_harness/card-reach";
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
const SID = "a7c0d1ea-0000-4000-8000-000000000954";

const exists = (sel: string): string =>
  `document.querySelector(${JSON.stringify(sel)}) !== null`;

/** A group's root plus the properties only a group root's stacking needs. */
const ROOT_PROPERTIES = ["position", "z-index"];

/** One single-select group: its root, its checked segment, its first unchecked one. */
function single(root: string): CensusEntry[] {
  return [
    { selector: root },
    { selector: root, properties: ROOT_PROPERTIES },
    { selector: `${root} [role="radio"][aria-checked="true"]` },
    { selector: `${root} [role="radio"][aria-checked="true"]`, properties: ["z-index"] },
    { selector: `${root} :nth-child(1 of [role="radio"][aria-checked="false"])` },
  ];
}

/** One multiple-select group: its root, its pressed item, its first unpressed one. */
function multiple(root: string): CensusEntry[] {
  return [
    { selector: root },
    { selector: root, properties: ROOT_PROPERTIES },
    { selector: `${root} [aria-pressed="true"]` },
    { selector: `${root} :nth-child(1 of [aria-pressed="false"])` },
  ];
}

/**
 * censusRead keys its reading by selector, so the two entries that read one
 * element under two property lists would collide; read each list apart and
 * key the extra one with a suffix.
 */
async function read(caller: BodyApp, entries: CensusEntry[]): Promise<CensusReading> {
  const out: CensusReading = {};
  for (const entry of entries) {
    const got = await censusRead(caller, [entry]);
    const value = got[entry.selector];
    const key = entry.properties !== undefined ? `${entry.selector} {${entry.properties.join(",")}}` : entry.selector;
    out[key] = value;
  }
  return out;
}

const ROUTE = '[data-card-id="A"] [role="radiogroup"][aria-label="Route"]';
const TOOLTIP_DELAY = '[role="radiogroup"][aria-label="Tooltip delay"]';
const MASTHEAD_PATHS = '[role="radiogroup"][aria-label="Card masthead paths"]';

const TEXT_CARD = '[data-card-id="T"]';
const TEXT_EDITOR = `${TEXT_CARD} [data-slot="tug-text-card-editor"] .cm-content`;
const FIND_BAR = `${TEXT_CARD} [data-slot="text-card-find-bar"]`;
const FIND_OPTIONS = `${FIND_BAR} [role="toolbar"][aria-label="Find options"]`;

let scratch: LandingDraftScratch | null = null;
let fileDir = "";
let filePath = "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeLandingDraftScratch("at0954-census", SID);
  fileDir = mkdtempSync(join(tmpdir(), "at0954-"));
  filePath = join(fileDir, "fixture.txt");
  writeFileSync(filePath, "alpha meridian line one\nbeta line two\n");
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmLandingDraftScratch(scratch);
  if (fileDir !== "" && existsSync(fileDir)) rmSync(fileDir, { recursive: true, force: true });
});

function textDeck() {
  return {
    cards: [{ id: "T", componentId: "text", title: "File", closable: true }],
    panes: [
      {
        id: "p1",
        position: { x: 30, y: 30 },
        size: { width: 780, height: 560 },
        cardIds: ["T"],
        activeCardId: "T",
        title: "",
        acceptsFamilies: ["maker"],
      },
    ],
    activePaneId: "p1",
    hasFocus: true,
  };
}

describe.skipIf(!SHOULD_RUN)("at0954 — style census: segmented controls", () => {
  test(
    "four segmented controls match their recording",
    async () => {
      if (scratch === null) throw new Error("at0954: no scratch repository");
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0954-style-census-segmented-controls",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch.scratch.dataRoot },
      });
      try {
        const reading: CensusReading = {};

        // The composer's Route group, on a session resumed in a real repository.
        await standUpCard(app, scratch);
        const session = app.body("A");
        await session.waitForCondition<boolean>(exists(ROUTE), { timeoutMs: 20_000 });
        Object.assign(reading, await read(session, single(ROUTE)));

        // The Settings card's General section: two single-select groups.
        await app.evalJS(
          `window.__tug.dispatchControlAction("show-card", { component: "settings" })`,
        );
        const settings = kindBody(app, "settings");
        await settings.waitForCondition<boolean>(exists(TOOLTIP_DELAY), { timeoutMs: 10_000 });
        Object.assign(reading, await read(settings, single(TOOLTIP_DELAY)));
        Object.assign(reading, await read(settings, single(MASTHEAD_PATHS)));

        // The text card's find bar: one multiple-select toolbar, Match case on.
        await app.seedDeckState({
          state: textDeck(),
          cardStates: { T: { content: { path: filePath, anchor: { line: 1, ch: 0 }, scrollTop: 0 } } },
          focusCardId: "T",
        });
        const text = await waitForBodyReady(app, "T");
        await text.waitForCondition<boolean>(exists(TEXT_EDITOR), { timeoutMs: 15_000 });
        await text.nativeClickAtElement(TEXT_EDITOR);
        await text.evalJS<boolean>(
          `(function(){
            var target = document.activeElement || document;
            return target.dispatchEvent(new KeyboardEvent("keydown", {
              code: "KeyF", key: "f", metaKey: true,
              bubbles: true, cancelable: true, composed: true,
            }));
          })()`,
        );
        await text.waitForCondition<boolean>(exists(FIND_OPTIONS), { timeoutMs: 4_000 });
        const casePressed = await text.evalJS<boolean>(
          `document.querySelector(${JSON.stringify(`${FIND_OPTIONS} button[aria-label="Match case"]`)})?.getAttribute("aria-pressed") === "true"`,
        );
        if (!casePressed) {
          await text.click(`${FIND_OPTIONS} button[aria-label="Match case"]`);
          await text.waitForCondition<boolean>(
            exists(`${FIND_OPTIONS} button[aria-label="Match case"][aria-pressed="true"]`),
            { timeoutMs: 4_000 },
          );
        }
        Object.assign(reading, await read(text, multiple(FIND_OPTIONS)));

        expectCensus("segmented-controls", reading);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
