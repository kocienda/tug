/**
 * at0960-tug-tabs-overflow.test.ts — a horizontal `TugTabs` too narrow for its
 * tabs collapses them to their icons, then moves the ones that still do not
 * fit into a "+N" menu that reaches them.
 *
 * The strip is the gallery's own `TugTabs` (One, Two, Three, Disabled, each
 * with an icon; One selected), mounted for real in a card of its own. The
 * test narrows the strip by its width and reads the marks the shared overflow
 * hook writes:
 *
 * | Width                         | Expected                                   |
 * |-------------------------------|--------------------------------------------|
 * | selected tab + three icons    | others collapsed to icons, no menu         |
 * | selected tab + a little       | others hidden, a "+3" menu                 |
 * | menu → "Three"                | Three selected and shown, One hidden       |
 *
 * The pick is two native clicks, on the trigger and on the item, so it runs
 * the menu's own selection and the strip's `selectTab` dispatch to the
 * gallery's responder.
 *
 * What would break without it: the permission rules sheet, the help sheet and
 * the DevTools card clipping tabs at their right edge with no way to reach
 * them, as `TugTabs` did before it shared the pane tab bar's overflow.
 *
 * @covers tugdeck/src/components/tugways/tug-tabs.tsx
 * @covers tugdeck/src/components/tugways/use-tab-overflow.ts
 * @covers tugdeck/src/components/tugways/tug-tabs.css
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note, type BodyApp } from "./_harness";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 90_000;

const CARD_ID = "tabs";
const STRIP = '[data-testid="gallery-tugtabs"]';

function deckShape(): Record<string, unknown> {
  return {
    cards: [{ id: CARD_ID, componentId: "gallery-tug-tabs", title: "Tabs", closable: true }],
    panes: [
      {
        id: "p1",
        position: { x: 40, y: 40 },
        size: { width: 760, height: 560 },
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

interface StripReading {
  marks: Record<string, string>;
  active: string;
  badge: string | null;
  selected: string;
}

/** Each tab's overflow mark, the selected tab, the menu badge and the gallery's label. */
const READ_STRIP = `(function () {
  var strip = document.querySelector(${JSON.stringify(STRIP)});
  var marks = {};
  var active = "";
  strip.querySelectorAll("[data-tab-value]").forEach(function (el) {
    var v = el.getAttribute("data-tab-value");
    marks[v] = el.getAttribute("data-overflow") || "full";
    if (el.getAttribute("data-active") === "true") active = v;
  });
  var badge = strip.querySelector(".tug-tabs-overflow-badge");
  var label = Array.from(document.querySelectorAll("*")).find(function (x) {
    return x.childElementCount === 0 && /^Selected: /.test(x.textContent || "");
  });
  return {
    marks: marks,
    active: active,
    badge: badge ? badge.textContent.trim() : null,
    selected: label ? label.textContent.trim() : "",
  };
})()`;

/** Narrow the strip to the selected tab's full width plus `extra` px. */
async function narrowTo(body: BodyApp, extra: number): Promise<number> {
  return body.evalJS<number>(`(function () {
    var strip = document.querySelector(${JSON.stringify(STRIP)});
    var active = strip.querySelector('[data-active="true"]');
    var w = Math.ceil(active.getBoundingClientRect().width) + ${extra};
    strip.style.width = w + "px";
    return w;
  })()`);
}

describe.skipIf(!SHOULD_RUN)("at0960 TugTabs overflow", () => {
  test(
    "a narrow strip collapses its tabs, then reaches the rest through a +N menu",
    async () => {
      const app = await launchTugApp({ testName: "at0960-tug-tabs-overflow" });
      try {
        await app.seedDeckState({ state: deckShape(), cardStates: {}, focusCardId: CARD_ID });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered(${JSON.stringify(CARD_ID)})`,
        );
        const body = app.body(CARD_ID);
        await body.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(STRIP)}) !== null`, {
          timeoutMs: 5_000,
        });

        // Room for the selected tab and three icon-only tabs (30 px each).
        const collapseWidth = await narrowTo(body, 3 * 30 + 4);
        await body.waitForCondition<boolean>(
          `(function () { var r = ${READ_STRIP}; return Object.values(r.marks).indexOf("collapsed") >= 0; })()`,
          { timeoutMs: 3_000 },
        );
        const collapsed = await body.evalJS<StripReading>(READ_STRIP);
        note(`at0960 collapse at ${collapseWidth}px: ${JSON.stringify(collapsed)}`);
        expect(collapsed.marks.one).toBe("full");
        expect(Object.values(collapsed.marks)).not.toContain("hidden");
        expect(collapsed.badge).toBeNull();

        // Room for the selected tab and the menu's trigger, and no icon beside them.
        const overflowWidth = await narrowTo(body, 44);
        await body.waitForCondition<boolean>(`(function () { var r = ${READ_STRIP}; return r.badge === "+3"; })()`, {
          timeoutMs: 3_000,
        });
        const hidden = await body.evalJS<StripReading>(READ_STRIP);
        note(`at0960 overflow at ${overflowWidth}px: ${JSON.stringify(hidden)}`);
        expect(hidden.marks).toEqual({ one: "full", two: "hidden", three: "hidden", four: "hidden" });

        // The menu reaches a hidden tab, and picking it selects it.
        await body.nativeClickAtElement(`${STRIP} .tug-tabs-overflow-btn`);
        const item = '[data-slot="tug-popup-menu"] [data-item-id="three"]';
        await body.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(item)}) !== null`, {
          timeoutMs: 3_000,
        });
        await body.nativeClickAtElement(item);
        await body.waitForCondition<boolean>(
          `(function () { var r = ${READ_STRIP}; return r.active === "three" && r.marks.three === "full" && r.marks.one === "hidden"; })()`,
          { timeoutMs: 3_000 },
        );
        const picked = await body.evalJS<StripReading>(READ_STRIP);
        note(`at0960 after pick: ${JSON.stringify(picked)}`);
        expect(picked.selected).toBe("Selected: three");
        expect(picked.marks.three).toBe("full");
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
