/**
 * at0956-style-census-modal-input-field.test.ts — the Open Quickly dialog's
 * query field looks exactly as it did when the dialog stripped `TugInput`'s
 * chrome by hand.
 *
 * The dialog used to out-specify every state `TugInput` paints with its own
 * selector list, to draw a bare search line on its surface. `TugInput` now
 * draws that bare line itself, and the claim worth pinning is that nothing a
 * user can see moved. This file reads the field in three states — with the
 * caret in it and nothing typed, with text typed, and parked by the keyboard
 * ring (⌥⇥) — and compares them with the baseline recorded before the change
 * (`style-census/modal-input-field.json`; `TUG_STYLE_CENSUS_RECORD=1`
 * rewrites it). The placeholder is a pseudo-element the census cannot read;
 * its rule and token are kept by name.
 *
 * The field is named by the dialog's own class and its input type, never by a
 * class the change removes, so one selector reads the same element before and
 * after.
 *
 * @covers tests/app-test/_harness/style-census.ts
 * @covers tugdeck/src/components/tugways/tug-input.tsx
 * @covers tugdeck/src/components/tugways/tug-input.css
 * @covers tugdeck/src/components/chrome/modal-input-dialog.tsx
 * @covers tugdeck/src/components/chrome/modal-input-dialog.css
 */

import { describe, test } from "bun:test";

import { launchTugApp, note, type App, type BodyApp } from "./_harness";
import { overlayReady } from "./overlay-fixture";
import { censusRead, expectCensus, CENSUS_DEFAULT_PROPERTIES, type CensusReading } from "./_harness/style-census";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const PANEL = '[data-slot="tug-modal-input-dialog"]';
const FIELD = '.tug-modal-input-dialog input[type="text"]';
const OVERLAY_ROOT = '[data-slot="tug-canvas-overlay-root"]';

const PROPERTIES: readonly string[] = [
  ...CENSUS_DEFAULT_PROPERTIES,
  "outline-width",
  "outline-color",
  "outline-offset",
  "background-image",
];

/** Read the field once the panel has stopped moving, keyed by its state. */
async function readField(ui: BodyApp, state: string): Promise<CensusReading> {
  await ui.waitForCondition<boolean>(
    `(function(){var p=document.querySelector(${JSON.stringify(PANEL)});return p!==null && p.getAnimations({subtree:true}).length===0;})()`,
    { timeoutMs: 4_000 },
  );
  note(
    `${state}: ` +
      (await ui.evalJS<string>(
        `(function(){var f=document.querySelector(${JSON.stringify(FIELD)});` +
          `return JSON.stringify({caret:document.activeElement===f,kbd:f!==null&&f.hasAttribute("data-key-view-kbd"),value:f?f.value:null});})()`,
      )),
  );
  const raw = await censusRead(ui, [{ selector: FIELD, properties: PROPERTIES }]);
  return { [`${state} ${FIELD}`]: raw[FIELD] };
}

async function openDialog(app: App, ui: BodyApp): Promise<void> {
  await app.evalJS<null>(`(window.__tug.dispatchControlAction("open-quickly"), null)`);
  await ui.waitForCondition<boolean>(
    `document.querySelector(${JSON.stringify(PANEL)}) !== null`,
    { timeoutMs: 8_000 },
  );
}

describe.skipIf(!SHOULD_RUN)("at0956 — style census: the modal input dialog's field", () => {
  test(
    "the query field matches its recording at rest, typed and parked",
    async () => {
      const app = await launchTugApp({ testName: "at0956-style-census-modal-input-field" });
      try {
        const ui = await overlayReady(app);
        await ui.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(OVERLAY_ROOT)}) !== null`,
          { timeoutMs: 20_000 },
        );
        await openDialog(app, ui);
        await ui.waitForCondition<boolean>(
          `document.activeElement === document.querySelector(${JSON.stringify(FIELD)})`,
          { timeoutMs: 8_000 },
        );
        const reading: CensusReading = {};

        // The caret in the field, nothing typed.
        Object.assign(reading, await readField(ui, "rest"));

        // Text typed into it.
        await app.nativeType("zz");
        await ui.waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(FIELD)}) || {}).value === "zz"`,
          { timeoutMs: 8_000 },
        );
        Object.assign(reading, await readField(ui, "typed"));

        // ⌥⇥ engages the mode over the caret, which parks the ring on the field.
        await app.nativeKey("Tab", ["alt"]);
        await ui.waitForCondition<boolean>(
          `(function(){var f=document.querySelector(${JSON.stringify(FIELD)});return f!==null && f.hasAttribute("data-key-view-kbd");})()`,
          { timeoutMs: 8_000 },
        );
        Object.assign(reading, await readField(ui, "parked"));

        expectCensus("modal-input-field", reading);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
