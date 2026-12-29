/**
 * at0985-tug-callsign-draws.test.ts — `TugCallsign`, mounted from its gallery
 * page in the running app, draws look P.
 *
 * Held to:
 *
 * - every capsule is as tall as its size, 28 or 32px, with a 16px emblem, a
 *   15px number, and the dot's box 4.5 or 6.5px from the emblem;
 * - a capsule never shortens its dot's pulse: the ring travels to 28px, the
 *   1.75 times its box it takes with nothing round it;
 * - no ring ends outside the outer edge of the border round it;
 * - a lane's capsule is a 1.5px stadium round its dot and its mark;
 * - a loose session's mark has no stadium;
 * - the hue follows the lane, wrapping past eight;
 * - an emblem draws, and a cycle with no emblem yet draws the bare number;
 * - an atom has ONE border, its pill's, round the dot, the mark and the name:
 *   the lane's hue at 1.5px, or the 1px edge with no lane. The callsign in it
 *   draws none. (It drew a stadium that closed after the number until
 *   2026-12-28, when that was reversed: one session read as two things).
 *   A lane's border keeps its hue under the pointer;
 * - an atom is 22px in text and 26px alone, with the dot, the splash and the
 *   gaps of its register, and the dot centred in its left cap;
 * - the tints section, read apart, draws each form in each of the eight tints.
 *
 * Read in one evaluation of the gallery card's own page.
 *
 * @covers tugdeck/src/components/tugways/tug-callsign.tsx
 * @covers tugdeck/src/components/tugways/tug-callsign.css
 * @covers tugdeck/src/components/tugways/cards/session-identity.css
 * @covers tugdeck/src/components/tugways/cards/gallery-tug-callsign.tsx
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note, type App, type BodyApp } from "./_harness";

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
  // The ring's furthest diameter: the glyph box times the reach a host
  // publishes, or the dot's own when none does.
  function ringOf(el) {
    var glyph = el.querySelector(".tug-callsign-dot").firstElementChild;
    var dot = glyph.matches(".tug-progress-pulsing-dot") ? glyph : glyph.querySelector(".tug-progress-pulsing-dot");
    var style = getComputedStyle(dot);
    var reach = parseFloat(style.getPropertyValue("--tugx-progress-pulsing-dot-emit-reach"))
      || parseFloat(style.getPropertyValue("--tugx-progress-pulsing-dot-emit-reach-auto"));
    return glyph.getBoundingClientRect().width * reach;
  }
  function seriesColor(hue) {
    var probe = document.createElement("span");
    probe.style.color = "var(--tug7-element-chart-fill-normal-series" + hue + "-rest)";
    root.appendChild(probe);
    var c = getComputedStyle(probe).color;
    probe.remove();
    return c;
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
    // With no lane the edge is as heavy, so the two read as one size in a list.
    looseEdge: Array.from(new Set(loose.map(function (c) { return band(c); }))),
    looseBand: Array.from(new Set(loose.map(function (c) { return band(c.querySelector(".tug-callsign-mark")); }))),
    // One border round the atom, the pill's, in the lane's hue when it has one.
    atomBorders: atoms.map(function (a) {
      var pill = a.parentElement;
      var box = pill.getBoundingClientRect();
      var name = pill.querySelector(".session-identity-run").getBoundingClientRect();
      var dot = a.querySelector(".tug-callsign-dot").getBoundingClientRect();
      var hue = a.getAttribute("data-hue");
      return {
        border: band(pill),
        inLaneHue: hue !== null && getComputedStyle(pill).borderTopColor === seriesColor(hue),
        inside: [band(a), band(a.querySelector(".tug-callsign-mark"))].join(" "),
        holdsAll: dot.left > box.left && name.right < box.right,
      };
    }),
    // The atom's inside, by register, each number in px: the pill's height, the
    // dot's box, the ring at its widest, dot box to emblem, emblem, number,
    // mark to name, name to the border's inner edge, and how far the dot's
    // centre stands from the centre of the left cap.
    atomInsides: Array.from(new Set(atoms.filter(emblemDraws).map(function (a) {
      var pill = a.parentElement;
      var box = pill.getBoundingClientRect();
      var glyph = a.querySelector(".tug-progress-pulsing-dot").getBoundingClientRect();

      var emblem = a.querySelector(".tug-callsign-emblem svg").getBoundingClientRect();
      var number = a.querySelector(".tug-callsign-number");
      var name = pill.querySelector(".session-identity-run").getBoundingClientRect();
      var cap = box.left + box.height / 2;
      return [
        "h" + box.height.toFixed(1),

        "box" + glyph.width.toFixed(1),
        "ring" + ringOf(a).toFixed(1),
        "gap" + (emblem.left - glyph.right).toFixed(1),
        "emblem" + emblem.width.toFixed(1),
        number === null ? "loose" : "number" + getComputedStyle(number).fontSize,
        "name" + (name.left - a.getBoundingClientRect().right).toFixed(1),
        "end" + (box.right - parseFloat(band(pill)) - name.right).toFixed(1),
        "off" + Math.abs(glyph.left + glyph.width / 2 - cap).toFixed(1),
      ].join(" ");
    }))),

    // The dot itself, before its breath scales it, on the atoms at work.
    atomDots: atoms.map(function (a) { return a.querySelector(".tug-progress-pulsing-dot:not([data-static]) .tug-progress-pulsing-dot-dot"); })
      .filter(function (d) { return d !== null; })
      .map(function (d) { return getComputedStyle(d).width; }),
    // The capsule's inside, by height: emblem, number, and dot box to emblem.
    insides: Array.from(new Set(hued.filter(emblemDraws).map(function (c) {
      var dot = c.querySelector(".tug-callsign-dot").getBoundingClientRect();
      var emblem = c.querySelector(".tug-callsign-emblem svg").getBoundingClientRect();
      var number = getComputedStyle(c.querySelector(".tug-callsign-number")).fontSize;
      return [c.getAttribute("data-size"), emblem.width.toFixed(1), number, (emblem.left - dot.right).toFixed(1)].join(" ");
    }))),
    // The border never shortens the pulse, so every capsule's ring is the one
    // a 16px dot throws by itself.
    capsuleRings: Array.from(new Set(capsules.map(function (c) { return ringOf(c).toFixed(1); }))),
    // And no ring ends outside its border's outer edge. This replaced a rule
    // that kept 2px of air inside the edge, at the cost of the pulse.
    ringContained: capsules.concat(atoms).every(function (c) {
      var ring = ringOf(c);
      var edge = c.getAttribute("data-form") === "atom" ? c.parentElement : c;
      return ring > 0 && ring <= edge.getBoundingClientRect().height + 0.01;
    }),
  };
})()`;

/** Whether a pressable atom's border changes colour under the pointer, by its
 *  hue: the rules that would do it, matched as if the pointer were there. */
const HOVER = `(function () {
  var started = performance.now();
  var borders = [];
  var seen = 0;
  Array.from(document.styleSheets).forEach(function (sheet) {
    var rules = sheet.cssRules;
    for (var i = 0; i < rules.length; i++) {
      var selector = rules[i].selectorText;
      seen++;
      if (selector === undefined || selector.indexOf(".tug-session-identity") === -1 || selector.indexOf(":hover") === -1) continue;
      if (rules[i].style.borderTopColor !== "") borders.push(selector.split(":hover").join(""));
    }
  });
  function repaints(hue) {
    var pill = document.createElement("span");
    pill.className = "tug-session-identity";
    pill.dataset.tier = "chip";
    pill.dataset.interactive = "true";
    if (hue !== null) pill.dataset.hue = hue;
    return borders.some(function (selector) { return pill.matches(selector); });
  }
  return { loose: repaints(null), laned: repaints("2"), seen: seen, ms: Math.round(performance.now() - started) };
})()`;

describe.skipIf(!SHOULD_RUN)("at0985 — the callsign draws look P", () => {
  test(
    "the gallery's capsules and atoms are sized, banded and hued as look P draws them",
    async () => {
      const app = await launchTugApp({ testName: "at0985-tug-callsign-draws" });
      try {
        const body = await seed(app);
        const hover = await body.evalJS<{ loose: boolean; laned: boolean; seen: number; ms: number }>(HOVER);
        note("at0985 hover rules", JSON.stringify(hover));
        expect(hover.loose, "hover strengthens the plain edge").toBe(true);
        expect(hover.laned, "and leaves a lane's colour alone").toBe(false);
        const reading = await body.evalJS<unknown>(READ);
        note("at0985 reading", JSON.stringify(reading));
        note("at0985 page", (await body.screenshot()).path);
        expect(reading).toEqual({
          capsules: 24,
          atoms: 8,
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
          looseEdge: ["1.5px"],
          looseBand: ["0px"],
          // A loose session, then three on lanes, in each register.
          atomBorders: ["inline", "alone"].flatMap(() => [
            { border: "1px", inLaneHue: false, inside: "0px 0px", holdsAll: true },
            ...[1, 2, 3].map(() => ({ border: "1.5px", inLaneHue: true, inside: "0px 0px", holdsAll: true })),
          ]),
          atomInsides: [
            "h22.0 box8.0 ring18.0 gap5.5 emblem14.0 loose name5.0 end10.0 off0.0",
            "h22.0 box8.0 ring18.0 gap5.5 emblem14.0 number13px name5.0 end10.0 off0.0",
            "h26.0 box12.0 ring21.0 gap5.5 emblem14.0 loose name5.0 end10.0 off0.0",
            "h26.0 box12.0 ring21.0 gap5.5 emblem14.0 number13px name5.0 end10.0 off0.0",
          ],

          atomDots: ["4px", "4px", "6px", "6px"],
          insides: ["28 16.0 15px 4.5", "32 16.0 15px 6.5"],
          capsuleRings: ["28.0"],
          ringContained: true,
        });
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
