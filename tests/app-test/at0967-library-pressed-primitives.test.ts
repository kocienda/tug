/**
 * at0967-library-pressed-primitives.test.ts — five primitives that answer a
 * press, each mounted from its gallery page in the running app and driven by
 * a native click or key until the state it owns has moved.
 *
 * | Primitive        | Gallery card              | Gesture                    | Moves                              |
 * |------------------|---------------------------|----------------------------|------------------------------------|
 * | TugPressable     | gallery-tug-pressable     | click the thumbnail tile   | the page's "Pressed:" line         |
 * | TugSwitch        | gallery-switch            | click "Focus A"            | its `aria-checked`, false → true   |
 * | TugDisclosure    | gallery-tug-disclosure    | click the row that owns it | its `data-expanded`, false → true  |
 * | TugDialogButton  | gallery-tug-dialog-button | click a check choice       | its `aria-checked`, and the set    |
 * | TugValueInput    | gallery-value-input       | click, type 9, Return      | the committed tab width            |
 *
 * Each card is seeded alone in one launch; each reading waits on the state
 * the gesture should have moved.
 *
 * @covers tugdeck/src/components/tugways/tug-pressable.tsx
 * @covers tugdeck/src/components/tugways/tug-switch.tsx
 * @covers tugdeck/src/components/tugways/tug-disclosure.tsx
 * @covers tugdeck/src/components/tugways/tug-dialog-button.tsx
 * @covers tugdeck/src/components/tugways/tug-value-input.tsx
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, type App, type BodyApp } from "./_harness";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 60_000;

function deckShape(cardId: string, componentId: string): Record<string, unknown> {
  return {
    cards: [{ id: cardId, componentId, title: cardId, closable: true }],
    panes: [
      {
        id: "p1",
        position: { x: 40, y: 40 },
        size: { width: 760, height: 560 },
        cardIds: [cardId],
        activeCardId: cardId,
        title: "",
        acceptsFamilies: ["maker"],
      },
    ],
    activePaneId: "p1",
    hasFocus: true,
  };
}

// Kept local: every file's `seed` builds its own deck and waits on its own
// readiness, so the name is shared and the function is not.
async function seed(app: App, cardId: string, componentId: string): Promise<BodyApp> {
  await app.seedDeckState({ state: deckShape(cardId, componentId), cardStates: {}, focusCardId: cardId });
  await app.waitForCondition<boolean>(
    `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered(${JSON.stringify(cardId)})`,
  );
  const body = app.body(cardId);
  await body.waitForCondition<boolean>(
    `document.querySelector(${JSON.stringify(`[data-testid="${componentId}"]`)}) !== null`,
    { timeoutMs: 5_000 },
  );
  return body;
}

/** A page expression reading one attribute of the element `selector` names. */
function attr(selector: string, name: string): string {
  return `(function () {
    var el = document.querySelector(${JSON.stringify(selector)});
    return el === null ? null : el.getAttribute(${JSON.stringify(name)});
  })()`;
}

/** A page expression reading the text of the element `selector` names. */
function text(selector: string): string {
  return `(function () {
    var el = document.querySelector(${JSON.stringify(selector)});
    return el === null ? null : el.textContent;
  })()`;
}

/** Bring `selector` into the card's view, then press it natively. */
async function press(body: BodyApp, selector: string): Promise<void> {
  await body.evalJS<null>(`(function () {
    document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: "center" });
    return null;
  })()`);
  await body.nativeClickAtElement(selector);
}

/** Wait until `expr` reads `want`, then return what it read. */
async function settle(body: BodyApp, expr: string, want: unknown): Promise<unknown> {
  await body
    .waitForCondition<boolean>(`JSON.stringify(${expr}) === ${JSON.stringify(JSON.stringify(want))}`, {
      timeoutMs: 5_000,
    })
    .catch(() => undefined);
  return body.evalJS<unknown>(expr);
}

const PRESSABLE_TILE = '[data-testid="gallery-tug-pressable-tile"]';
const PRESSABLE_RESULT = '[data-testid="gallery-tug-pressable-result"]';
const SWITCH = '[data-testid="switch-focus-a"]';
const DISCLOSURE_OWNER = '[data-testid="gallery-disclosure-owner"]';
const DISCLOSURE_MARK = `${DISCLOSURE_OWNER} [data-slot="tug-disclosure"]`;
const CHECK_FIRST = '[data-testid="dialog-button-check-choices"] [data-slot="tug-dialog-button"]';
const CHECK_RESULT = '[data-testid="dialog-button-check-result"] strong';
const TAB_WIDTH = '[data-testid="value-input-tab-width"]';
const TAB_WIDTH_READOUT = '[data-testid="value-input-tab-width-readout"]';

describe.skipIf(!SHOULD_RUN)("at0967 — the pressed primitives move the state they own", () => {
  test(
    "a native click or key moves each of the five",
    async () => {
      const app = await launchTugApp({ testName: "at0967-library-pressed-primitives" });
      try {
        const before: Record<string, unknown> = {};
        const after: Record<string, unknown> = {};

        // TugPressable: the press runs the page's onClick.
        {
          const body = await seed(app, "pressable", "gallery-tug-pressable");
          before.pressable = await body.evalJS<unknown>(text(PRESSABLE_RESULT));
          await press(body, PRESSABLE_TILE);
          after.pressable = await settle(body, text(PRESSABLE_RESULT), "Pressed: the thumbnail");
        }

        // TugSwitch: the click dispatches toggle, the page's responder flips it.
        {
          const body = await seed(app, "switch", "gallery-switch");
          before.switch = await body.evalJS<unknown>(attr(SWITCH, "aria-checked"));
          await press(body, SWITCH);
          after.switch = await settle(body, attr(SWITCH, "aria-checked"), "true");
        }

        // TugDisclosure: the owning row's press turns the chevron down.
        {
          const body = await seed(app, "disclosure", "gallery-tug-disclosure");
          before.disclosure = await body.evalJS<unknown>(
            `[${attr(DISCLOSURE_OWNER, "aria-expanded")}, ${attr(DISCLOSURE_MARK, "data-expanded")}]`,
          );
          await press(body, DISCLOSURE_OWNER);
          after.disclosure = await settle(
            body,
            `[${attr(DISCLOSURE_OWNER, "aria-expanded")}, ${attr(DISCLOSURE_MARK, "data-expanded")}]`,
            ["true", "true"],
          );
        }

        // TugDialogButton: a check choice checks, and the page's set holds it.
        {
          const body = await seed(app, "dialog", "gallery-tug-dialog-button");
          const read = `[${attr(CHECK_FIRST, "aria-checked")}, ${text(CHECK_RESULT)}]`;
          before.dialogButton = await body.evalJS<unknown>(read);
          await press(body, CHECK_FIRST);
          after.dialogButton = await settle(body, read, ["true", "telemetry, logging"]);
        }

        // TugValueInput: typed text commits on Return as the field's number.
        {
          const body = await seed(app, "value", "gallery-value-input");
          before.valueInput = await body.evalJS<unknown>(text(TAB_WIDTH_READOUT));
          await press(body, TAB_WIDTH);
          await body.waitForCondition<boolean>(
            `document.activeElement === document.querySelector(${JSON.stringify(TAB_WIDTH)})`,
            { timeoutMs: 5_000 },
          );
          await app.nativeType("9");
          await app.nativeKey("Return");
          after.valueInput = await settle(body, text(TAB_WIDTH_READOUT), "Tab width: 9");
        }

        expect({ before, after }).toEqual({
          before: {
            pressable: "Pressed: nothing yet",
            switch: "false",
            disclosure: ["false", "false"],
            dialogButton: ["false", "telemetry"],
            valueInput: "Tab width: 4",
          },
          after: {
            pressable: "Pressed: the thumbnail",
            switch: "true",
            disclosure: ["true", "true"],
            dialogButton: ["true", "telemetry, logging"],
            valueInput: "Tab width: 9",
          },
        });
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
