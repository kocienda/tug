/**
 * at0985-tug-callsign-draws.test.ts — `TugCallsign`, mounted from its gallery
 * page in the running app, draws look P.
 *
 * Held to:
 *
 * - every capsule is as tall as its size, 22 or 26px;
 * - a lane's mark is a 1.5px stadium as tall as its host, its top and bottom
 *   on the host's own edge, and in the capsule its trailing cap the capsule's
 *   right end;
 * - a loose session's mark has no stadium;
 * - the hue follows the lane, wrapping past eight;
 * - an emblem draws, and a cycle with no emblem yet draws the bare number;
 * - the atom form's stadium lies on its pill's edge;
 * - the tints section, read apart, draws each form in each of the eight tints.
 *
 * Read in one evaluation of the gallery card's own page.
 *
 * @covers tugdeck/src/components/tugways/tug-callsign.tsx
 * @covers tugdeck/src/components/tugways/tug-callsign.css
 * @covers tugdeck/src/components/tugways/cards/gallery-tug-callsign.tsx
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, type App, type BodyApp } from "./_harness";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 60_000;

const CARD_ID = "callsign";
const COMPONENT_ID = "gallery-tug-callsign";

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
  await body.waitForCondition<boolean>(
    `document.querySelector(${JSON.stringify(`[data-testid="${COMPONENT_ID}"]`)}) !== null`,
    { timeoutMs: 5_000 },
  );
  return body;
}

const READ = `(function () {
  var root = document.querySelector('[data-testid="${COMPONENT_ID}"]');
  function near(a, b) { return Math.abs(a - b) < 0.6; }
  function band(mark) { return getComputedStyle(mark).borderTopWidth; }
  function emblemDraws(el) {
    var svg = el.querySelector(".tug-callsign-emblem svg");
    if (svg === null) return false;
    var r = svg.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }
  function numberOf(el) {
    var n = el.querySelector(".tug-callsign-number");
    return n === null ? null : n.textContent;
  }
  // Look P's own sections; the tints section is read apart.
  function untinted(el) { return el.closest('[data-testid="gallery-tug-callsign-tints"]') === null; }
  var capsules = Array.from(root.querySelectorAll('[data-slot="tug-callsign"][data-form="capsule"]')).filter(untinted);
  var atoms = Array.from(root.querySelectorAll('[data-slot="tug-callsign"][data-form="atom"]')).filter(untinted);
  var tints = Array.from(root.querySelectorAll('[data-testid="gallery-tug-callsign-tints"] [data-slot="tug-callsign"]'));
  var hued = capsules.filter(function (c) { return c.hasAttribute("data-hue"); });
  var loose = capsules.filter(function (c) { return !c.hasAttribute("data-hue"); });
  return {
    capsules: capsules.length,
    atoms: atoms.length,
    tinted: tints.map(function (c) { return c.getAttribute("data-form") + ":" + c.getAttribute("data-tint"); }),
    heights: capsules.every(function (c) {
      return near(c.getBoundingClientRect().height, Number(c.getAttribute("data-size")));
    }),
    hues: capsules.slice(0, 12).map(function (c) { return c.getAttribute("data-hue"); }),
    numbers: capsules.slice(0, 12).map(numberOf),
    emblems: capsules.slice(0, 12).map(emblemDraws),
    // With a lane the stadium is the capsule's own edge, so it holds the dot
    // as well as the mark, and the mark inside it draws no band of its own.
    stadiumFlush: hued.every(function (c) {
      var host = c.getBoundingClientRect();
      var dot = c.querySelector(".tug-callsign-dot").getBoundingClientRect();
      return dot.left > host.left && dot.right < host.right && band(c.querySelector(".tug-callsign-mark")) === "0px";
    }),
    stadiumBand: Array.from(new Set(hued.map(function (c) { return band(c); }))),
    looseBand: Array.from(new Set(loose.map(function (c) { return band(c.querySelector(".tug-callsign-mark")); }))),
    // A laned atom is itself the stadium: lying on its host's edge, round its dot.
    atomFlush: atoms.map(function (a) {
      var pill = a.parentElement.getBoundingClientRect();
      var box = a.getBoundingClientRect();
      var dot = a.querySelector(".tug-callsign-dot").getBoundingClientRect();
      return a.hasAttribute("data-hue")
        ? near(box.top, pill.top) && near(box.bottom, pill.bottom) && dot.left > box.left && band(a) === "1.5px"
        : band(a.querySelector(".tug-callsign-mark"));
    }),
    // The pulse stays inside: the ring's furthest diameter (the glyph box ×
    // the cap its enclosure publishes) leaves 2px inside the capsule's or the
    // laned atom's inner edge. Read off every dotted callsign drawn with an
    // edge of its own.
    ringContained: capsules.concat(atoms.filter(function (a) { return a.hasAttribute("data-hue"); })).every(function (c) {
      var wrap = c.querySelector(".tug-callsign-dot");
      if (wrap === null) return true;
      var glyph = wrap.firstElementChild;
      var reach = parseFloat(getComputedStyle(glyph).getPropertyValue("--tugx-progress-pulsing-dot-emit-reach"));
      var ring = glyph.getBoundingClientRect().width * reach;
      var opening = c.getBoundingClientRect().height - 2 * parseFloat(band(c));
      return reach > 0 && ring <= opening - 4 + 0.01;
    }),
  };
})()`;

describe.skipIf(!SHOULD_RUN)("at0985 — the callsign draws look P", () => {
  test(
    "the gallery's capsules and atoms are sized, banded and hued as look P draws them",
    async () => {
      const app = await launchTugApp({ testName: "at0985-tug-callsign-draws" });
      try {
        const body = await seed(app);
        const reading = await body.evalJS<unknown>(READ);
        expect(reading).toEqual({
          capsules: 24,
          atoms: 4,
          // The tints section: each form in each of the eight tints.
          tinted: ["capsule", "capsule", "atom", "compact"].flatMap((form) => [1, 2, 3, 4, 5, 6, 7, 8].map((t) => `${form}:${t}`)),
          heights: true,
          // Two loose sessions, lanes one to eight and twelve, and a cycle
          // with no emblem yet in lane three.
          hues: [null, null, "1", "2", "3", "4", "5", "6", "7", "8", "4", "3"],
          numbers: [null, null, "1", "2", "3", "4", "5", "6", "7", "8", "12", "3"],
          emblems: [true, true, true, true, true, true, true, true, true, true, true, false],
          stadiumFlush: true,
          stadiumBand: ["1.5px"],
          looseBand: ["0px"],
          atomFlush: ["0px", true, true, true],
          ringContained: true,
        });
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
