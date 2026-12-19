/**
 * at0987-tug-emblem-picker.test.ts — `TugEmblemPicker`, mounted from the
 * callsign gallery's picker section in the running app, offers the whole set
 * and refuses nothing.
 *
 * Held to:
 *
 * - the ink and eight tints, then the hundred emblems ten across;
 * - no emblem is disabled: one worn by another owner is drawn quieter and
 *   names its wearer, and one used this round carries its dot;
 * - a press on a worn emblem takes it, and a tint re-tints it, and the
 *   callsign beside the picker wears both.
 *
 * @covers tugdeck/src/components/tugways/tug-emblem-picker.tsx
 * @covers tugdeck/src/components/tugways/tug-emblem-picker.css
 * @covers tugdeck/src/components/tugways/cards/gallery-tug-callsign.tsx
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, type App, type BodyApp } from "./_harness";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 60_000;

const CARD_ID = "picker";
const COMPONENT_ID = "gallery-tug-callsign";
const SECTION = '[data-testid="gallery-tug-callsign-picker"]';

function deckShape(): Record<string, unknown> {
  return {
    cards: [{ id: CARD_ID, componentId: COMPONENT_ID, title: CARD_ID, closable: true }],
    panes: [
      {
        id: "p1",
        position: { x: 40, y: 40 },
        size: { width: 900, height: 560 },
        cardIds: [CARD_ID],
        activeCardId: CARD_ID,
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
async function seed(app: App): Promise<BodyApp> {
  await app.seedDeckState({ state: deckShape(), cardStates: {}, focusCardId: CARD_ID });
  await app.waitForCondition<boolean>(
    `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered(${JSON.stringify(CARD_ID)})`,
  );
  const body = app.body(CARD_ID);
  await body.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(SECTION)}) !== null`, {
    timeoutMs: 5_000,
  });
  return body;
}

const READ = `(function () {
  var root = document.querySelector(${JSON.stringify(SECTION)});
  var picker = root.querySelector('[data-slot="tug-emblem-picker"]');
  var emblems = Array.from(picker.querySelectorAll(".tug-emblem-picker-emblem"));
  var first = emblems[0].getBoundingClientRect();
  var picked = root.querySelector('[data-testid="gallery-tug-callsign-picked"]');
  function at(id) { return picker.querySelector('[data-emblem="' + id + '"]'); }
  return {
    tints: picker.querySelectorAll(".tug-emblem-picker-tint").length,
    emblems: emblems.length,
    disabled: picker.querySelectorAll("button:disabled").length,
    // Ten across: the eleventh starts the second row, under the first.
    tenAcross: Math.abs(emblems[10].getBoundingClientRect().left - first.left) < 0.6 &&
      emblems[10].getBoundingClientRect().top > first.top,
    pressed: Array.from(picker.querySelectorAll('[aria-pressed="true"]')).map(function (b) {
      return b.getAttribute("data-emblem") || (b.hasAttribute("data-ink") ? "ink" : "hue" + b.getAttribute("data-hue"));
    }),
    usedDot: getComputedStyle(at("anchor"), "::after").content !== "none",
    wornQuiet: getComputedStyle(at("boat")).opacity,
    wornTip: at("boat").getAttribute("title"),
    pickedTint: picked.getAttribute("data-tint"),
  };
})()`;

describe.skipIf(!SHOULD_RUN)("at0987 — the emblem picker offers the whole set", () => {
  test(
    "the tints and the hundred, nothing disabled, and a worn emblem taken and tinted",
    async () => {
      const app = await launchTugApp({ testName: "at0987-tug-emblem-picker" });
      try {
        const body = await seed(app);
        const before = await body.evalJS<Record<string, unknown>>(READ);
        expect(before).toMatchObject({
          tints: 9,
          emblems: 100,
          disabled: 0,
          tenAcross: true,
          pressed: ["ink", "crane"],
          usedDot: true,
          wornQuiet: "0.5",
          wornTip: "Boat · worn by Sheet split",
          pickedTint: null,
        });

        await body.click(`${SECTION} [data-emblem="boat"]`);
        await body.click(`${SECTION} .tug-emblem-picker-tint[data-hue="5"]`);
        await body.waitForCondition<boolean>(
          `document.querySelector('${SECTION} [data-testid="gallery-tug-callsign-picked"]').getAttribute("data-tint") === "5"`,
          { timeoutMs: 5_000 },
        );
        const after = await body.evalJS<Record<string, unknown>>(READ);
        expect(after).toMatchObject({ pressed: ["hue5", "boat"], pickedTint: "5" });
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
