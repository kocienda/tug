/**
 * at1065-every-text-wears-a-role.test.ts — every piece of text a transcript
 * draws is drawn as one of the ten type roles.
 *
 * One transcript holds every kind of block there is
 * (`transcript-type-fixture.ts`). It is walked from top to bottom, each block
 * read as it stands, then opened wherever it opens and read again; then the
 * whole is drawn condensed and walked once more. What is read is the face,
 * size, weight, slant, tracking and case the page computed for every text node
 * (`transcript-type-probe.ts`), and text that matches no role fails with the
 * element that holds it.
 *
 * It is the half of the law's guard that reads the page. The other half,
 * `audit:transcript-type`, reads the stylesheets, and cannot see an `em`, a
 * size inherited from outside, or text with no role.
 *
 * @covers tugdeck/styles/tug-type.css
 * @covers tugdeck/styles/tugx-md.css
 * @covers tugdeck/src/components/tugways/blocks/block-bits/block-disclosure.tsx
 * @covers tugdeck/src/components/tugways/blocks/block-bits/block-pre.tsx
 * @covers tugdeck/src/components/tugways/blocks/block-chrome.tsx
 * @covers tugdeck/src/components/tugways/blocks/block-header.tsx
 * @covers tugdeck/src/components/tugways/blocks/block-notice.tsx
 * @covers tugdeck/src/components/tugways/blocks/block-strip.tsx
 * @covers tugdeck/src/components/tugways/blocks/header-measure.tsx
 * @covers tugdeck/src/components/tugways/blocks/middle-ellipsis-path.tsx
 * @covers tugdeck/src/components/tugways/blocks/tool-header-detail.tsx
 * @covers tugdeck/src/components/tugways/blocks/tool-live-output.tsx
 * @covers tugdeck/src/components/tugways/body-kinds/affordances/body-kind-strip.tsx
 * @covers tugdeck/src/components/tugways/body-kinds/agent-transcript-block.tsx
 * @covers tugdeck/src/components/tugways/body-kinds/commit-block.tsx
 * @covers tugdeck/src/components/tugways/body-kinds/cue.tsx
 * @covers tugdeck/src/components/tugways/body-kinds/diff-block.tsx
 * @covers tugdeck/src/components/tugways/body-kinds/file-block.tsx
 * @covers tugdeck/src/components/tugways/body-kinds/image-block.tsx
 * @covers tugdeck/src/components/tugways/body-kinds/json-tree-block.tsx
 * @covers tugdeck/src/components/tugways/body-kinds/path-list-block.tsx
 * @covers tugdeck/src/components/tugways/body-kinds/search-result-block.tsx
 * @covers tugdeck/src/components/tugways/body-kinds/terminal-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/ask-user-question-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/bash-command-well.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/bash-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/cron-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/design-sync-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/monitor-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/remote-trigger-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/report-figures.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/report-findings-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/save-plugin-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/send-message-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/share-onboarding-guide-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/skill-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/task-mgmt-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/task-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/web-search-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/workflow-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/worktree-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/session-assistant-renderer-registrations.ts
 * @covers tugdeck/src/components/tugways/cards/session-transcript-type.css
 * @covers tugdeck/src/components/tugways/cards/transcript-row-head.css
 * @covers tugdeck/src/components/tugways/cards/transcript-turn-strip.tsx
 * @covers tugdeck/src/components/tugways/cards/attachment-preview.tsx
 * @covers tugdeck/src/components/tugways/cards/attachment-preview.css
 * @covers tugdeck/src/components/tugways/cards/session-boundary.tsx
 * @covers tugdeck/src/components/tugways/cards/session-wheel-turn.tsx
 * @covers tugdeck/src/components/tugways/cards/session-usage-limit-notice.tsx
 * @covers tugdeck/src/components/tugways/cards/receipt-header.tsx
 * @covers tugdeck/src/components/tugways/cards/z1b-words.tsx
 * @covers tugdeck/src/components/tugways/chrome/session-thinking-block.tsx
 * @covers tugdeck/src/components/tugways/tug-progress-table.tsx
 * @covers tugdeck/src/components/tugways/tug-quiet-line.tsx
 * @covers tugdeck/src/components/tugways/tug-transcript-entry.tsx
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note } from "./_harness";
import { setTranscriptView } from "./_harness/transcript-view";
import { SCROLLER, sessionDeckShape, standUpSession, waitFrames } from "./find-probes";
import { CALL_TURNS, RUNNING_CALL, SILENT_CALL, callId, runningTurn, typeFixtureBatches } from "./transcript-type-fixture";
import { ROLES, kindOf, readDrawnText, rolesOf, wrongWith, type DrawnText } from "./transcript-type-probe";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const SID = "a7c0d1ea-0000-4000-8000-000000001065";
const TRANSCRIPT = `[data-card-id="A"] ${SCROLLER}`;
const REGISTRATIONS = resolve(
  import.meta.dir,
  "../../tugdeck/src/components/tugways/cards/session-assistant-renderer-registrations.ts",
);

/** Text inside a transcript whose type is not the transcript's, by the law's own list. */
const EXEMPT: readonly string[] = [
  // The words in a figure, which the engine lays out in the faces it measures.
  ".tugx-chart-body svg",
  // Controls the whole app shares, drawn alike wherever they stand.
  ".tug-button-rest-content",
  '[data-slot="tug-badge"]',
  '[data-slot="session-caution-badge"]',
  '[data-slot="tug-segmented-control"]',
  ".tug-segmented-control-item",
  // The changed-files list, which is the Changes shade's: its N / M / D mark,
  // and the line that stands for a diff there is not.
  '[data-slot="tug-status-mark"]',
  '[data-slot="tug-state-line"]',
];

/** Open everything mounted that opens and has not been opened; whether any was. */
const OPEN_ALL = `(function () {
  const opened = (window.__at1065 = window.__at1065 || new WeakSet());
  let any = false;
  const root = document.querySelector(${JSON.stringify(TRANSCRIPT)});
  root.querySelectorAll('[aria-expanded="false"]:not([aria-haspopup]):not([disabled]), details:not([open])').forEach((el) => {
    if (opened.has(el)) return;
    opened.add(el);
    any = true;
    if (el.localName === "details") el.open = true;
    else el.click();
  });
  return any;
})()`;

/** At the top, and there a moment later: a transcript still laying itself out goes back to its foot. */
const AT_TOP = `(function () {
  const el = document.querySelector(${JSON.stringify(TRANSCRIPT)});
  const held = el.scrollTop === 0 && el.scrollHeight === window.__at1065Height;
  window.__at1065Height = el.scrollHeight;
  el.scrollTop = 0;
  return held;
})()`;

/** At the foot, with the call that runs there. */
const AT_FOOT = `(function () {
  const el = document.querySelector(${JSON.stringify(TRANSCRIPT)});
  el.scrollTop = el.scrollHeight;
  return el.querySelector('[data-tool-use-id="${callId(SID, RUNNING_CALL)}"]') !== null;
})()`;

/** Whether the transcript stands as it stood a moment ago: rows mount, and a figure's engine loads, after a scroll. */
const AT_REST = `(function () {
  const el = document.querySelector(${JSON.stringify(TRANSCRIPT)});
  const now = [el.scrollTop, el.scrollHeight, el.querySelectorAll("*").length].join();
  const rested = now === window.__at1065Stood;
  window.__at1065Stood = now;
  return rested;
})()`;

/** Scroll on by most of a screen; whether there was more. */
const ONWARD = `(function () {
  const el = document.querySelector(${JSON.stringify(TRANSCRIPT)});
  const before = el.scrollTop;
  el.scrollTop = before + Math.round(el.clientHeight * 0.8);
  return el.scrollTop > before + 1;
})()`;

const CALLS = CALL_TURNS.flat().filter((call) => !/^Task(Create|Update)$/.test(call.tool));

const THOUGHT = '[data-slot="session-thinking-block"]';

/** Every kind of thing the walk has to have read, so that green means read. */
const KINDS: readonly string[] = [
  ...[...CALLS.map((call) => call.id), RUNNING_CALL].map((id) => `[data-tool-use-id="${callId(SID, id)}"]`),
  `[data-tool-use-id="${callId(SID, SILENT_CALL)}"] .tool-block-chrome-no-output`,
  '[data-slot="task-inline-tool-block"]',
  `${THOUGHT}[data-collapsed="true"]`,
  `${THOUGHT}[data-collapsed="false"]`,
  '[data-slot="report-figure"]',
  '[data-slot="report-figure-red-preview"]',
  '[data-slot="session-transcript-shell-row"]',
  '[data-slot="commit-receipt-block"]',
  '[data-slot="push-receipt-block"]',
  '[data-slot="join-receipt-block"]',
  '[data-slot="discard-receipt-block"]',
  '[data-slot="arc-receipt-block"]',
  '[data-slot="arc-receipt-ask"]',
  '[data-slot="base-motion-receipt-replayed"]',
  ".reaudit-row",
  '[data-slot="session-arc-note-line"]',
  '[data-slot="arc-note"]',
  '[data-slot="session-card-transcript-notice"]',
  '[data-slot="wake-trigger-chip"]',
  '[data-slot="session-wheel-turn"]',
  ...["join", "compaction", "stage", "relocation"].map((kind) => `[data-boundary="${kind}"]`),
  ".session-usage-limit-notice",
  ".attachment-preview__caption",
  '[data-slot="transcript-turn-strip-more"]',
  ".tugx-md-fenced-code",
  ".tugx-md-run",
  ".tugx-md-prompt",
  ".tugx-md-block table",
  ".tugx-chart",
  '[data-slot="transcript-row-head"]',
  '[data-slot="transcript-worked-head"]',
];

const KINDS_MOUNTED = `(function () {
  const root = document.querySelector(${JSON.stringify(TRANSCRIPT)});
  return ${JSON.stringify(KINDS)}.filter((kind) => root.querySelector(kind) !== null);
})()`;

describe.skipIf(!SHOULD_RUN)("at1065 — every text wears a role", () => {
  test("the fixture holds every tool that has a block of its own", () => {
    const registered = [...readFileSync(REGISTRATIONS, "utf8").matchAll(/^ {2}\["([a-z]+)", \w+\],$/gm)].map((m) => m[1]!);
    expect(registered.length, "the registrations were read").toBeGreaterThan(20);
    // The names three blocks register under stand for several tools each.
    const families: Record<string, RegExp> = { worktree: /worktree$/, taskmgmt: /^task(list|get|output|stop)$/, cron: /^cron/ };
    const told = CALL_TURNS.flat().map((call) => call.tool.toLowerCase());
    expect(registered.filter((name) => !told.some((tool) => families[name]?.test(tool) ?? tool === name))).toEqual([]);
  });

  test(
    "shut, open and condensed",
    async () => {
      const app = await launchTugApp({ testName: "at1065-every-text-wears-a-role" });
      try {
        await standUpSession(app, "A", SID, sessionDeckShape(["A"], { width: 900, height: 1000 }));
        for (const batch of typeFixtureBatches(SID)) await app.driveSessionBatch("A", batch);
        const card = app.body("A");

        const read = new Map<string, DrawnText & { view: string }>();
        const met = new Set<string>();
        const take = async (view: string): Promise<void> => {
          await waitFrames(card, 2);
          await card.waitForCondition<boolean>(AT_REST, { timeoutMs: 5_000 });
          for (const drawn of await readDrawnText(card, TRANSCRIPT, EXEMPT)) {
            const key = kindOf(drawn);
            if (!read.has(key)) read.set(key, { ...drawn, view });
          }
          for (const kind of await card.evalJS<string[]>(KINDS_MOUNTED)) met.add(kind);
        };
        const walk = async (view: string, opening: boolean): Promise<number> => {
          await card.waitForCondition<boolean>(AT_TOP, { timeoutMs: 5_000 });
          for (let stop = 1; ; stop += 1) {
            await take(view);
            // What opens may hold more that opens.
            for (let depth = 0; opening && depth < 4 && (await card.evalJS<boolean>(OPEN_ALL)); depth += 1) {
              await take(`${view}, open`);
            }
            if (!(await card.evalJS<boolean>(ONWARD)) || stop === 80) return stop;
          }
        };

        // A thought opens by itself; shut, it says its first line in the header.
        const fold = `${TRANSCRIPT} ${THOUGHT} .session-thinking-block-toggle`;
        await card.waitForCondition<boolean>(
          `${AT_TOP} && document.querySelector(${JSON.stringify(fold)}) !== null`,
          { timeoutMs: 5_000 },
        );
        await card.click(fold);

        // The speaker's glyph stands on the speaker's baseline: its box's foot
        // is below it by the one declared glyph offset, which is how far a
        // glyph's ink stops short of its box, and its box is larger than the
        // name's type, so its ink is not smaller than the capitals beside it.
        const seats = await card.evalJS<{ who: string; under: number; offset: number; side: number; line: number }[]>(`(() => {
          const px = (value) => Number.parseFloat(value);
          return Array.from(document.querySelectorAll(${JSON.stringify(`${TRANSCRIPT} .tug-transcript-entry__pin`)})).map((pin) => {
            const name = pin.querySelector(".tug-transcript-entry__identifier");
            const glyph = pin.querySelector(".tug-transcript-entry__icon > svg");
            const strut = document.createElement("span");
            strut.style.cssText = "display:inline-block;width:0;height:0";
            name.appendChild(strut);
            const baseline = strut.getBoundingClientRect().bottom;
            strut.remove();
            const box = glyph.getBoundingClientRect();
            return {
              who: name.textContent.trim(),
              under: box.bottom - baseline,
              offset: -px(getComputedStyle(glyph).verticalAlign),
              side: box.height,
              line: px(getComputedStyle(name).fontSize),
            };
          });
        })()`);
        note("at1065 seats", JSON.stringify(seats.slice(0, 2)));
        expect(seats.length, "the transcript has speakers").toBeGreaterThan(0);
        for (const seat of seats) {
          expect(seat.offset, `${seat.who}: the glyph rides the declared offset`).toBeGreaterThan(0);
          expect(Math.abs(seat.under - seat.offset), `${seat.who}: the glyph stands on the name's baseline`).toBeLessThan(0.75);
          expect(seat.side, `${seat.who}: the glyph is larger than the name's type`).toBeGreaterThan(seat.line);
        }
        const stops = await walk("verbose", true);
        await setTranscriptView(card, "condensed");
        const condensed = await walk("condensed", false);
        // Last, since a turn that runs holds the transcript at its foot.
        await app.driveSessionBatch("A", runningTurn(SID));
        for (const view of ["condensed", "verbose"] as const) {
          await setTranscriptView(card, view);
          await card.waitForCondition<boolean>(AT_FOOT, { timeoutMs: 5_000 });
          await take(`${view}, running`);
        }
        // Opened, a command that has printed nothing says so.
        await card.evalJS(OPEN_ALL);
        await take("verbose, running, open");

        const drawn = [...read.values()];
        const wrong = drawn.flatMap((text) => {
          const why = wrongWith(text);
          return why === null ? [] : [`[${text.view}] ${why}`];
        });
        const unmet = KINDS.filter((kind) => !met.has(kind));
        note("at1065 read", JSON.stringify({ kinds: drawn.length, unmet, stops, condensed }));
        for (const line of wrong) note(line);

        expect(unmet, "every kind was on screen").toEqual([]);
        const named = new Set(drawn.flatMap((text) => (text.role === null ? rolesOf(text) : [text.role])));
        expect(Object.keys(ROLES).filter((role) => !named.has(role)), "every role was read").toEqual([]);
        expect(wrong, "every text is drawn as a role").toEqual([]);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
