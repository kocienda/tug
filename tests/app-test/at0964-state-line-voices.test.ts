/**
 * at0964-state-line-voices.test.ts — TugStateLine's align, mono and whisper
 * ([AT0964]).
 *
 * ## Why this exists
 *
 * Three surfaces chose their empty line's look on purpose before the line
 * became a library component, and their old stylesheets said so: the changes
 * shade's all-clear is mono, as the file row it stands in for is; the session
 * picker's empty section is an italic hint; the agents sheet's empty line sits
 * flush under its section header. The line now says each through a prop, and
 * this reads what the props paint, on the gallery's TugStateLine page, beside
 * a plain line that keeps the defaults.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugdeck/src/components/tugways/tug-state-line.tsx
 * @covers tugdeck/src/components/tugways/tug-state-line.css
 * @covers tugdeck/src/components/tugways/cards/gallery-tug-state-line.tsx
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note } from "./_harness";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 60_000;

const CARD_ID = "lines";
const PAGE = '[data-testid="gallery-tug-state-line"]';

function deckShape(): Record<string, unknown> {
  return {
    cards: [{ id: CARD_ID, componentId: "gallery-tug-state-line", title: "Lines", closable: true }],
    panes: [
      {
        id: "p1",
        position: { x: 40, y: 40 },
        size: { width: 640, height: 560 },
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

interface LineStyle {
  family: string;
  style: string;
  justify: string;
  paddingLeft: string;
}

const READ_LINES = `(function () {
  function read(sel) {
    var el = document.querySelector(${JSON.stringify(PAGE)} + " " + sel);
    if (el === null) return null;
    var cs = getComputedStyle(el);
    return {
      family: cs.fontFamily,
      style: cs.fontStyle,
      justify: cs.justifyContent,
      paddingLeft: cs.paddingLeft,
    };
  }
  return {
    plain: read('.tug-state-line[data-align="center"][data-volume="normal"]:not([data-mono])'),
    mono: read('.tug-state-line[data-mono="true"]'),
    whisper: read('.tug-state-line[data-volume="whisper"]'),
    start: read('.tug-state-line[data-align="start"]'),
  };
})()`;

describe.skipIf(!SHOULD_RUN)("at0964 TugStateLine voices", () => {
  test(
    "mono sets the code face, whisper sets italic, start sits flush",
    async () => {
      const app = await launchTugApp({ testName: "at0964-state-line-voices" });
      try {
        await app.seedDeckState({ state: deckShape(), cardStates: {}, focusCardId: CARD_ID });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered(${JSON.stringify(CARD_ID)})`,
        );
        const body = app.body(CARD_ID);
        await body.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(PAGE + ' .tug-state-line[data-align="start"]')}) !== null`,
          { timeoutMs: 5_000 },
        );
        const lines = await body.evalJS<Record<string, LineStyle | null>>(READ_LINES);
        note(`at0964 lines: ${JSON.stringify(lines)}`);

        expect(lines.plain, "a plain line is on the page").not.toBeNull();
        expect(lines.plain!.family).not.toContain("Mono");
        expect(lines.plain!.style).toBe("normal");
        expect(lines.plain!.justify).toBe("center");

        expect(lines.mono!.family, "mono is the code face").toContain("Mono");
        expect(lines.whisper!.style, "a whisper is italic").toBe("italic");
        expect(lines.start!.justify, "start sits at the content edge").toBe("flex-start");
        expect(lines.start!.paddingLeft, "with no inset of its own").toBe("0px");
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
