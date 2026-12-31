/**
 * at0966-library-drawn-primitives.test.ts — eight primitives whose whole job
 * is to draw, each mounted from its gallery page in the running app and held
 * to the one thing it draws.
 *
 * | Primitive              | Gallery card                  | Held to                                      |
 * |------------------------|-------------------------------|----------------------------------------------|
 * | TugIcons (`Operator`)  | gallery-tug-icons             | the operator glyph resolves to drawn geometry |
 * | TugSpriteIcon          | gallery-tug-sprite-icon       | each glyph draws, forty instances share one symbol |
 * | TugNamedIcon           | gallery-tug-named-icon        | a known name draws an svg, an unknown one nothing |
 * | TugChip                | gallery-tug-chip              | its label, and a remove button only when removable |
 * | TugKeyValueRow         | gallery-tug-key-value-row     | its key and value parts, per layout           |
 * | TugInlineMarkdown      | gallery-tug-inline-markdown   | code, strong and emphasis marks; unclosed stays literal |
 * | TugBlockDropCaret      | gallery-tug-rail-card-shell   | the caret placed in the gap is drawn there    |
 * | TugProgressTable       | gallery-tug-progress-table    | every row one height in every shape and state, every bar at one depth one length and seen only while its work runs, a count's column as wide as it will be, no count cut and the words before it cut by their middle, only running rows move and all in phase |
 *
 * Each card is seeded alone in one launch, and each check is read in one
 * evaluation of the card's own page.
 *
 * @covers tugdeck/src/components/tugways/tug-icons.tsx
 * @covers tugdeck/src/components/tugways/tug-sprite-icon.tsx
 * @covers tugdeck/src/components/tugways/tug-named-icon.tsx
 * @covers tugdeck/src/components/tugways/tug-chip.tsx
 * @covers tugdeck/src/components/tugways/tug-key-value-row.tsx
 * @covers tugdeck/src/components/tugways/tug-inline-markdown.tsx
 * @covers tugdeck/src/components/tugways/tug-block-drop-caret.tsx
 * @covers tugdeck/src/components/tugways/tug-progress-table.tsx
 * @covers tugdeck/src/components/tugways/tug-progress-table.css
 * @covers tugdeck/src/lib/page-clock.ts
 * @covers tugdeck/src/components/tugways/tug-middle-cut.tsx
 * @covers tugdeck/src/components/tugways/tug-middle-cut.css
 * @covers tugdeck/src/components/tugways/internal/middle-truncation.ts
 * @covers tugdeck/src/components/tugways/cards/gallery-tug-progress-table.tsx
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

/**
 * A page-side helper, prepended to every reading: whether a sprite `<use>`
 * resolves to geometry with a box, which is what "the icon draws" means.
 */
const DRAWS = `function draws(svg) {
  if (svg === null) return false;
  var use = svg.querySelector("use");
  if (use === null) return false;
  var id = (use.getAttribute("href") || "").replace(/^#/, "");
  var symbol = document.getElementById(id);
  if (symbol === null || symbol.children.length === 0) return false;
  var box = use.getBBox();
  var rect = svg.getBoundingClientRect();
  return box.width > 0 && box.height > 0 && rect.width > 0 && rect.height > 0;
}`;

interface Drawn {
  name: string;
  cardId: string;
  componentId: string;
  /** A page expression whose value is the reading. */
  read: string;
  /** A page expression to wait on first, for a primitive that settles after it mounts. */
  settled?: string;
  expected: unknown;
}

const ROOT = (componentId: string) => `document.querySelector('[data-testid="${componentId}"]')`;

const DRAWN: Drawn[] = [
  {
    name: "TugIcons",
    cardId: "icons",
    componentId: "gallery-tug-icons",
    read: `(function () {
      var root = ${ROOT("gallery-tug-icons")};
      var ops = Array.from(root.querySelectorAll('svg[data-slot="tug-sprite-icon"].lucide-operator'));
      return {
        // Four registry sizes plus the two drop-in components.
        count: ops.length,
        allDraw: ops.every(draws),
        dropInSizes: ops.slice(-2).map(function (s) { return s.getAttribute("width"); }),
      };
    })()`,
    expected: { count: 6, allDraw: true, dropInSizes: ["16", "24"] },
  },
  {
    name: "TugSpriteIcon",
    cardId: "sprite",
    componentId: "gallery-tug-sprite-icon",
    read: `(function () {
      var root = ${ROOT("gallery-tug-sprite-icon")};
      var names = ["check", "circle-stop", "cloud-upload"];
      return {
        drawn: names.map(function (n) {
          return Array.from(root.querySelectorAll('svg[data-slot="tug-sprite-icon"].lucide-' + n)).every(draws);
        }),
        checkInstances: root.querySelectorAll('svg.lucide-check use[href="#tug-i-check"]').length,
        checkSymbols: document.querySelectorAll('symbol[id="tug-i-check"]').length,
      };
    })()`,
    expected: { drawn: [true, true, true], checkInstances: 44, checkSymbols: 1 },
  },
  {
    name: "TugNamedIcon",
    cardId: "named",
    componentId: "gallery-tug-named-icon",
    read: `(function () {
      var root = ${ROOT("gallery-tug-named-icon")};
      var svgs = Array.from(root.querySelectorAll('svg[data-slot="tug-named-icon"]'));
      var unknownRow = Array.from(root.querySelectorAll(".cg-section")).pop();
      return {
        // Five names at three sizes; the unknown name adds none.
        count: svgs.length,
        allDrawn: svgs.every(function (s) {
          var r = s.getBoundingClientRect();
          return s.children.length > 0 && r.width > 0 && r.height > 0;
        }),
        unknownDrawsNothing: unknownRow.querySelector("svg") === null,
      };
    })()`,
    expected: { count: 15, allDrawn: true, unknownDrawsNothing: true },
  },
  {
    name: "TugChip",
    cardId: "chip",
    componentId: "gallery-tug-chip",
    read: `(function () {
      var root = ${ROOT("gallery-tug-chip")};
      return Array.from(root.querySelectorAll('[data-slot="tug-chip"]')).map(function (chip) {
        var label = chip.querySelector(".tug-chip-label");
        var remove = chip.querySelector("button");
        return {
          label: label === null ? null : label.textContent,
          remove: remove === null ? null : remove.getAttribute("aria-label"),
        };
      });
    })()`,
    expected: [
      { label: "notes.md", remove: null },
      { label: "src/app.ts", remove: null },
      { label: "staged shell output", remove: "Remove the staged shell output" },
      { label: "12 lines of app.ts", remove: "Remove the staged selection" },
    ],
  },
  {
    name: "TugKeyValueRow",
    cardId: "kv",
    componentId: "gallery-tug-key-value-row",
    read: `(function () {
      var root = ${ROOT("gallery-tug-key-value-row")};
      function text(row, sel) {
        var el = row.querySelector(sel);
        return el === null ? null : el.textContent;
      }
      return Array.from(root.querySelectorAll('[data-slot="tug-key-value-row"]')).map(function (row) {
        return {
          layout: row.getAttribute("data-layout"),
          label: text(row, ".tug-key-value-row-label"),
          value: text(row, ".tug-key-value-row-value"),
          middle: text(row, ".tug-key-value-row-middle"),
          trailing: text(row, ".tug-key-value-row-trailing"),
        };
      });
    })()`,
    expected: [
      { layout: "inline", label: "cron:", value: "*/5 * * * *", middle: null, trailing: null },
      { layout: "inline", label: "recurring:", value: "yes", middle: null, trailing: null },
      { layout: "inline", label: "path:", value: "/work/tug/.tug/worktrees/gallery-conformance", middle: null, trailing: null },
      {
        layout: "stacked",
        label: "prompt:",
        value: "Check whether the nightly build went green, and say which suite was red if it did not.",
        middle: null,
        trailing: null,
      },
      { layout: null, label: "Cost", value: "$1.24", middle: "62%", trailing: null },
      { layout: null, label: "Turns", value: "18", middle: "", trailing: null },
      { layout: null, label: "Cache", value: "4.1k", middle: "31%", trailing: "hit" },
    ],
  },
  {
    name: "TugInlineMarkdown",
    cardId: "md",
    componentId: "gallery-tug-inline-markdown",
    read: `(function () {
      var root = ${ROOT("gallery-tug-inline-markdown")};
      // Each run as a flat list of its marks, outermost first.
      function marks(node) {
        var out = [];
        node.childNodes.forEach(function (c) {
          if (c.nodeType === 3) { out.push("text:" + c.textContent); return; }
          var tag = c.tagName.toLowerCase();
          out.push(tag + "[" + marks(c).join("|") + "]");
        });
        return out;
      }
      return Array.from(root.querySelectorAll('[data-slot="tug-inline-markdown"]')).map(function (line) {
        return marks(line).join("|");
      });
    })()`,
    expected: [
      "text:Plain text passes through unchanged.",
      "text:Run |code[text:just ci]|text: before pushing.",
      "text:This is |strong[text:strong]|text: and this is |em[text:emphasis]|text:.",
      "text:Nesting: |strong[text:strong with |code[text:code]|text: inside]|text: and |em[text:emphasis with |strong[text:strong]]|text:.",
      "text:Unclosed markers stay literal: **not closed and `not code",
    ],
  },
  {
    name: "TugBlockDropCaret",
    cardId: "caret",
    componentId: "gallery-tug-rail-card-shell",
    read: `(function () {
      var root = ${ROOT("gallery-tug-rail-card-shell")};
      var carets = root.querySelectorAll('[data-slot="tug-block-drop-caret"]');
      var caret = carets[0];
      var r = caret.getBoundingClientRect();
      var parent = caret.offsetParent.getBoundingClientRect();
      return {
        count: carets.length,
        visible: caret.getAttribute("data-visible"),
        hidden: caret.getAttribute("aria-hidden"),
        drawn: r.width > 0 && r.height > 0 && getComputedStyle(caret).display !== "none",
        // The gallery writes the drag handler's top: the gap after row two.
        top: Math.round(r.top - parent.top),
      };
    })()`,
    expected: { count: 1, visible: "true", hidden: "true", drawn: true, top: 56 },
  },
  {
    name: "TugProgressTable",
    cardId: "table",
    componentId: "gallery-tug-progress-table",
    settled: `document.getAnimations().some(function (a) { var t = a.effect && a.effect.target; return a.startTime === 0 && t && t.closest('[data-slot="tug-progress-row"] [data-variant="pulsing-dot"]') !== null; }) && document.querySelectorAll('[data-specimen="narrow"] :is(.tug-progress-row-label, .tug-progress-row-description) .tug-middle-cut-run[data-truncated]').length === 2`,
    read: `(function () {
      var root = ${ROOT("gallery-tug-progress-table")};
      function distinct(values) { return Array.from(new Set(values)); }
      function all(within, selector) { return Array.from(within.querySelectorAll(selector)); }
      function lefts(within, selector) {
        return distinct(all(within, selector).map(function (el) { return Math.round(el.getBoundingClientRect().left * 2) / 2; })).length;
      }
      var call = root.querySelector('[data-specimen="call"]');
      var narrow = root.querySelector('[data-specimen="narrow"] [data-slot="tug-progress-table"]');
      var loops = document.getAnimations().filter(function (a) {
        var target = a.effect && a.effect.target;
        return a instanceof CSSAnimation && target && root.contains(target) &&
          target.closest('[data-variant="pulsing-dot"]') !== null;
      });
      function rowOf(el) { return el.closest('[data-slot="tug-progress-row"]').getAttribute("data-state"); }
      // Whether a long line keeps both its ends, evenly, and fits.
      function cutOf(part) {
        var run = narrow.querySelector(".tug-progress-row-" + part + " .tug-middle-cut-run[data-truncated]");
        var full = run.querySelector(".tug-middle-cut-full").textContent;
        var ends = run.querySelector(".tug-middle-cut-cut").textContent.split("…");
        return {
          ends: ends.length === 2 && full.startsWith(ends[0]) && full.endsWith(ends[1]),
          even: Math.abs(ends[0].length - ends[1].length) <= 1 && ends[1].length > 5,
          fits: run.scrollWidth <= run.clientWidth,
          short: run.closest(".tug-progress-row").querySelector(".tug-progress-row-count").getBoundingClientRect().left - run.getBoundingClientRect().right >= 12,
        };
      }
      var tracks = all(root, ".tug-progress-row-track");
      var states = function (seen) {
        return distinct(tracks.filter(function (t) { return (getComputedStyle(t).opacity !== "0") === seen; }).map(rowOf)).sort();
      };
      var heights = function () {
        return distinct(all(root, ".tug-progress-row").map(function (r) { return r.getBoundingClientRect().height; }));
      };
      // How many different bars each depth of the call has, by both its ends.
      var bars = function () {
        var ends = {};
        all(call, ".tug-progress-row-track").forEach(function (bar) {
          var depth = getComputedStyle(bar).getPropertyValue("--tugx-progress-table-depth").trim();
          var r = bar.getBoundingClientRect();
          (ends[depth] = ends[depth] || new Set()).add(Math.round(r.left * 2) + " " + Math.round(r.right * 2));
        });
        return Object.keys(ends).sort().map(function (depth) { return depth + ": " + ends[depth].size; });
      };
      // The runs' names and all the counts of the call that lose any of their words.
      var lost = function () {
        return all(call, ".tug-progress-row:not([data-mono]) .tug-progress-row-label .tug-middle-cut-run, .tug-progress-row-words")
          .filter(function (el) { return el.scrollWidth > el.clientWidth; })
          .map(function (el) { return el.textContent; });
      };
      root.style.width = "460px";
      var inNarrowCard = { lost: lost(), bars: bars() };
      root.style.width = "240px";
      var whenNarrow = {
        rowHeights: heights(),
        lostMarks: all(root, ".tug-progress-row-cell, .tug-progress-row-stage").filter(function (m) {
          return m.getBoundingClientRect().width < 0.5;
        }).length,
      };
      root.style.width = "";
      return {
        rowHeights: heights(),
        whenNarrow: whenNarrow,
        longName: cutOf("label"),
        longWords: cutOf("description"),
        // Running, passed, failed and stopped, a count with a total keeps the
        // room its longest will need.
        rooms: ["items", "band", "stages", "amount"].map(function (id) {
          return distinct(all(root, '[data-specimen="' + id + '"] .tug-progress-row-words').map(function (el) {
            return Math.round(el.getBoundingClientRect().width * 2) / 2;
          })).length;
        }),
        // Work in hand has its bar, and work that has ended keeps none.
        filled: states(true),
        unfilled: states(false),
        sliding: distinct(all(root, ".tug-progress-bar-indeterminate").map(rowOf)),
        trackHeights: distinct(tracks.map(function (t) { return t.getBoundingClientRect().height; })),
        // The counts end in one line and the times' rules stand in one, from a
        // run down through its results, the scrolled ones too, and the bars of
        // each depth are one.
        columns: {
          counts: distinct(all(call, ".tug-progress-row-count").map(function (el) { return Math.round(el.getBoundingClientRect().right * 2) / 2; })).length,
          times: lefts(call, ".tug-progress-row-time"),
        },
        bars: bars(),
        // A result's wall time starts where a bar of its depth does, and stays.
        walls: {
          starts: lefts(call, '.tug-progress-row-wall, [style*="depth: 1"] .tug-progress-row-track'),
          opacity: distinct(all(call, ".tug-progress-row-wall").map(function (w) { return getComputedStyle(w).opacity; })),
        },
        lost: lost(),
        inNarrowCard: inNarrowCard,
        // A row and the space under it.
        shown: call.querySelector("[data-max-rows]").getBoundingClientRect().height / 27,
        narrowFits: narrow.scrollWidth <= narrow.clientWidth,
        // The open run's mark points up, and no count of failures is cut.
        chevron: getComputedStyle(call.querySelector('[aria-expanded="true"] .tug-progress-row-chevron > svg')).transform,
        cutCounts: all(root, ".tug-progress-row-failed").filter(function (f) {
          var count = f.closest(".tug-progress-row-count");
          return f.getBoundingClientRect().right > count.getBoundingClientRect().right + 0.5 || count.scrollWidth > count.clientWidth;
        }).length,
        // From 6px before the name to the table's right, and the time ends as
        // much inside it, since nothing in this one opens.
        narrowBar: (function () {
          var bar = narrow.querySelector(".tug-progress-row-track").getBoundingClientRect();
          var edge = narrow.getBoundingClientRect().right - parseFloat(getComputedStyle(narrow).paddingRight);
          var near = function (a, b) { return Math.abs(a - b) < 0.5; };
          return near(bar.left + 6, narrow.querySelector(".tug-progress-row-label").getBoundingClientRect().left) &&
            near(bar.right, edge) && near(narrow.querySelector(".tug-progress-row-time").getBoundingClientRect().right, edge - 6);
        })(),
        phases: distinct(loops.map(function (a) { return a.startTime; })),
        noTime: (function () {
          var row = root.querySelector('[data-specimen="no-time"] .tug-progress-row');
          var end = row.querySelector(".tug-progress-row-count").getBoundingClientRect().right;
          return Math.round((row.getBoundingClientRect().right - end) * 2) / 2;
        })(),
      };
    })()`,
    expected: {
      rowHeights: [24],
      whenNarrow: { rowHeights: [24], lostMarks: 0 },
      longName: { ends: true, even: true, fits: true, short: true },
      longWords: { ends: true, even: true, fits: true, short: true },
      rooms: [1, 1, 1, 1],
      filled: ["running"],
      unfilled: ["failed", "passed", "stopped"],
      sliding: ["running"],
      trackHeights: [24],
      columns: { counts: 1, times: 1 },
      bars: ["0: 1", "1: 1"],
      walls: { starts: 1, opacity: ["1"] },
      lost: [],
      inNarrowCard: { lost: [], bars: ["0: 1", "1: 1"] },
      shown: 12,
      narrowFits: true,
      chevron: "matrix(-1, 0, 0, -1, 0, 0)",
      cutCounts: 0,
      narrowBar: true,
      phases: [0],
      noTime: 6,
    },
  },
];

describe.skipIf(!SHOULD_RUN)("at0966 — the drawn primitives draw what they exist for", () => {
  test(
    "each of the eight, mounted from its gallery page, draws its one thing",
    async () => {
      const app = await launchTugApp({ testName: "at0966-library-drawn-primitives" });
      try {
        const readings: Record<string, unknown> = {};
        const expected: Record<string, unknown> = {};
        for (const drawn of DRAWN) {
          const body = await seed(app, drawn.cardId, drawn.componentId);
          if (drawn.settled !== undefined) {
            await body.waitForCondition<boolean>(drawn.settled, { timeoutMs: 5_000 });
          }
          readings[drawn.name] = await body.evalJS<unknown>(`(function () {
            ${DRAWS}
            return ${drawn.read};
          })()`);
          expected[drawn.name] = drawn.expected;
        }
        expect(readings).toEqual(expected);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
