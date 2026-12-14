/**
 * at0961-list-inset-and-picker-band.test.ts — `inset="none"` keeps a list's
 * end scroll padding, the transcript's flush lists still zero it with
 * `scrollPaddingEnd="none"`,
 * and the picker's project band stands at its own 3.25rem floor.
 *
 * Every value is read from the running app's cascade, in a Session card's
 * page with the Choose Session sheet up:
 *
 * | Reading                                   | Expected                          |
 * |-------------------------------------------|-----------------------------------|
 * | the picker list's `scroll-padding-block-end` | `--tug-space-lg`, not 0         |
 * | a bare `inset="none"` list's               | `--tug-space-lg`, not 0          |
 * | the path and search lists'                 | 0, by `scrollPaddingEnd="none"`  |
 * | the project band's `min-height`            | 3.25rem                          |
 * | the list host's `min-height`               | 3.25rem + 2 × 3.5rem             |
 *
 * The bare list and the two transcript lists are elements built in the page
 * with the classes and attributes their components write, so the reading is the shipped
 * stylesheets' answer for exactly that markup; the picker readings are the
 * mounted sheet's own.
 *
 * What would break without it: `inset="none"` zeroing the end padding again,
 * so a keyboard-scrolled last row in the picker, the rewind sheet, the
 * question dialog or the AI config list sits flush on the list's edge; the
 * transcript lists growing a scroll padding they never had; or the band
 * drifting back to the session rows' 3.5rem.
 *
 * @covers tugdeck/src/components/tugways/tug-list-view.css
 * @covers tugdeck/src/components/tugways/body-kinds/path-list-block.css
 * @covers tugdeck/src/components/tugways/body-kinds/search-result-block.css
 * @covers tugdeck/src/components/tugways/body-kinds/path-list-block.tsx
 * @covers tugdeck/src/components/tugways/body-kinds/search-result-block.tsx
 * @covers tugdeck/src/components/tugways/cards/session-card.css
 * @covers tugdeck/src/components/tugways/cards/session-picker-cells.tsx
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note } from "./_harness";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 90_000;

const BAND = '[data-testid="session-card-picker-group"]';

interface Readings {
  rem: number;
  spaceLg: number;
  picker: number;
  bare: number;
  paths: number;
  search: number;
  band: number;
  host: number;
}

const READ = `(function () {
  function px(el, prop) { return parseFloat(getComputedStyle(el)[prop]) || 0; }
  function built(outer, inner, scrollPaddingEnd) {
    var host = document.createElement("div");
    if (outer) host.className = outer;
    var list = document.createElement("div");
    list.className = inner;
    list.setAttribute("data-inset", "none");
    if (scrollPaddingEnd) list.setAttribute("data-scroll-padding-end", scrollPaddingEnd);
    host.appendChild(list);
    document.body.appendChild(host);
    var v = px(list, "scrollPaddingBlockEnd");
    host.remove();
    return v;
  }
  var probe = document.createElement("div");
  probe.style.paddingTop = "var(--tug-space-lg)";
  document.body.appendChild(probe);
  var spaceLg = px(probe, "paddingTop");
  probe.remove();
  return {
    rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
    spaceLg: spaceLg,
    picker: px(document.querySelector(".session-card-picker-sessions-list"), "scrollPaddingBlockEnd"),
    bare: built("", "tug-list-view"),
    paths: built("tugx-paths", "tug-list-view tugx-paths-list", "none"),
    search: built("tugx-search", "tug-list-view tugx-search-list", "none"),
    band: px(document.querySelector(${JSON.stringify(BAND)}), "minHeight"),
    host: px(document.querySelector(".session-card-picker-sessions-host"), "minHeight"),
  };
})()`;

describe.skipIf(!SHOULD_RUN)("at0961 list inset and picker band", () => {
  test(
    "inset none keeps the end padding; the path and search lists zero it; the band is 3.25rem",
    async () => {
      const app = await launchTugApp({ testName: "at0961-list-inset-and-picker-band" });
      try {
        await app.seedDeckState({
          state: {
            cards: [{ id: "A", componentId: "session", title: "Session", closable: true }],
            panes: [
              {
                id: "p1",
                position: { x: 40, y: 40 },
                size: { width: 860, height: 640 },
                cardIds: ["A"],
                activeCardId: "A",
                title: "",
                acceptsFamilies: ["maker"],
              },
            ],
            activePaneId: "p1",
            hasFocus: true,
          },
          focusCardId: "A",
        });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        const body = app.body("A");
        await body.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(BAND)}) !== null`, {
          timeoutMs: 8_000,
        });

        const r = await body.evalJS<Readings>(READ);
        note(`at0961 readings: ${JSON.stringify(r)}`);

        expect(r.spaceLg).toBeGreaterThan(0);
        expect(r.picker, "the picker list keeps its end scroll padding").toBeCloseTo(r.spaceLg, 1);
        expect(r.bare, "inset none leaves the end scroll padding alone").toBeCloseTo(r.spaceLg, 1);
        expect(r.paths, "the path list zeroes its own").toBe(0);
        expect(r.search, "the search list zeroes its own").toBe(0);
        expect(r.band, "the project band's floor").toBeCloseTo(3.25 * r.rem, 1);
        expect(r.host, "the list host's floor").toBeCloseTo((3.25 + 2 * 3.5) * r.rem, 1);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
