/**
 * at0917-share-turns-one-step.test.ts — the Share Turns shade is one step,
 * the turns are chosen in the transcript, and a checked entry scrolled out of
 * view is still counted.
 *
 * The shade was two steps: picking the turns, then formatting and sending
 * them, with Next and Change Turns between. A first-time user looked for the
 * turns in the first step's empty middle and never found the checks in the
 * transcript margin, so the steps became one shade (2026-12-20): the call to
 * action says where the turns are chosen, the checks stand for the whole
 * visit, a checked entry wears a rail, and edge counts say how many checked
 * entries lie out of view.
 *
 * ## What this gates
 *
 *   0. The `•` between COPY and SHARE is spaced as the `•` before COPY is:
 *      as far from the label before it, and as far from the icon after it.
 *      COPY was the row's last item, so its trailing padding and the room
 *      its label holds for "Copied" were never seen; with SHARE after it,
 *      both opened a wide gap before the `•`. Ink is read from visible text
 *      only: the hidden "Copied" sizer ends past "Copy", and measuring it
 *      once passed this gate over the very gap it exists to catch.
 *   A. SHARE in an answer's footer opens the one shade with that entry
 *      checked: the call to action names it by kind and turn, the checks
 *      stand in the transcript with that one checked, its entry wears the
 *      rail, and Include, Format and the action button are in view, the
 *      action button open and the default.
 *   B. Scrolled to the transcript's top, the checked answer is below the
 *      view, and the bottom edge count says "1 selected below"; nothing is
 *      counted above. A press on the count brings the answer back into view,
 *      and the count goes.
 *   C. On a shade too narrow for its bottom row in one line, Action, its
 *      menu and the action button drop under Done together, on one line of
 *      their own, and nothing overlaps.
 *
 * @covers tugdeck/src/components/tugways/cards/session-card-z1b.tsx
 * @covers tugdeck/src/components/tugways/cards/session-share-view.css
 * @covers tugdeck/src/components/tugways/cards/share-parts.tsx
 * @covers tugdeck/src/components/tugways/cards/share-parts.css
 * @covers tugdeck/src/components/tugways/cards/share-edge-counts.tsx
 * @covers tugdeck/src/components/tugways/cards/share-edge-counts.css
 * @covers tugdeck/src/components/tugways/tug-transcript-entry.css
 */

import { describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";

import { launchTugApp, note } from "./_harness";
import {
  ACTION_TRIGGER,
  CARD,
  DONE,
  EDGE_ABOVE,
  EDGE_BELOW,
  GO,
  INSTRUCTION,
  MARK,
  SELECTION,
  SHADE,
  TURN_SHARE,
  awaitShade,
  enabledJs,
  markFor,
  openSeededCard,
  type SeedTurn,
} from "./share-probes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "at0917-session";
const ANSWER_SHARE = `${CARD} [data-participant="assistant"] [data-slot="session-z1b-share"]`;
const SCROLLER = `${CARD} [data-slot="session-card-transcript"] [data-slot="tug-list-view"]`;

/** Ten turns: more than the transcript shows beside the shade, so it scrolls. */
const TURNS: SeedTurn[] = Array.from({ length: 10 }, (_, i) => ({
  prompt: `question ${i + 1}, asked at some length so the row takes a line or two`,
  reply: `Answer ${i + 1}. ${"A sentence that fills the row. ".repeat(4)}`,
}));

/** The rect of `selector`, rounded, or null. */
const rectJs = (selector: string): string =>
  `(function(){ var el = document.querySelector(${JSON.stringify(selector)}); if (el === null) return null; var r = el.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), mid: Math.round(r.top + r.height / 2) }; })()`;

interface Rect {
  left: number;
  right: number;
  top: number;
  bottom: number;
  mid: number;
}

/** An edge count's `data-count`, or null when the count is not there. */
const countJs = (selector: string): string =>
  `(document.querySelector(${JSON.stringify(selector)})?.getAttribute("data-count") ?? null)`;

describe.skipIf(!SHOULD_RUN)("AT0917: the Share Turns shade is one step", () => {
  test(
    "SHARE on a turn opens the one shade with it checked; edge counts find it out of view; the bottom row wraps as a group",
    async () => {
      const app = await launchTugApp({ testName: "at0917-share-turns-one-step" });
      let projectDir = "";
      try {
        projectDir = await openSeededCard(app, SID, TURNS, false);
        const card = app.body("A");

        // ── The last answer's SHARE ────────────────────────────────────────
        await card.waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(TURN_SHARE)}).length > 0`,
          { timeoutMs: 6_000 },
        );
        const selectedKey = await card.evalJS<string>(`(function(){
          var buttons = document.querySelectorAll(${JSON.stringify(ANSWER_SHARE)});
          var last = buttons[buttons.length - 1];
          if (last === undefined) return "";
          last.scrollIntoView({ block: "center" });
          return last.getAttribute("data-entry-key") || "";
        })()`);
        note("at0917 target entry", selectedKey);
        expect(selectedKey, "the answer's SHARE carries its entry key").not.toBe("");

        // ── 0. The footer reads evenly ─────────────────────────────────────
        // Ink to ink, against the `•` before COPY: the row snugs a button's
        // icon to the `•` ahead of it, so both `•`s must read the same.
        const spacing = await card.evalJS<{ before: number; after: number; refBefore: number; refAfter: number } | null>(`(function(){
          var share = document.querySelector(${JSON.stringify(`${ANSWER_SHARE}[data-entry-key="`)} + ${JSON.stringify(selectedKey)} + '"]');
          if (share === null) return null;
          var shareWrap = share.closest('.session-z1b-share');
          var dot = shareWrap.previousElementSibling;
          var copyWrap = dot.previousElementSibling;
          var refDot = copyWrap.previousElementSibling;
          var refText = refDot.previousElementSibling;
          var seen = function(n){
            return n.parentElement !== null && getComputedStyle(n.parentElement).visibility === 'visible';
          };
          var inkRight = function(el){
            var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            var right = null, n;
            while ((n = walker.nextNode())) {
              if (n.textContent.trim() === '' || !seen(n)) continue;
              var range = document.createRange();
              range.selectNodeContents(n);
              var rects = range.getClientRects();
              // A text node with no box (hidden, or generated for a sizer) has no ink.
              if (rects.length > 0) right = rects[rects.length - 1].right;
            }
            return right;
          };
          var inkLeft = function(el){
            var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            var n;
            while ((n = walker.nextNode())) {
              if (n.textContent.trim() === '' || !seen(n)) continue;
              var range = document.createRange();
              range.selectNodeContents(n);
              var rects = range.getClientRects();
              if (rects.length > 0) return rects[0].left;
            }
            return null;
          };
          var copyRight = inkRight(copyWrap);
          var dotLeft = inkLeft(dot), dotRight = inkRight(dot);
          var icon = shareWrap.querySelector('svg');
          var copyIcon = copyWrap.querySelector('[data-tug-stable="active"] svg') || copyWrap.querySelector('svg');
          var refRight = inkRight(refText);
          var refDotLeft = inkLeft(refDot), refDotRight = inkRight(refDot);
          if (copyRight === null || dotLeft === null || icon === null || copyIcon === null || refRight === null || refDotLeft === null) return null;
          return {
            before: Math.round(dotLeft - copyRight),
            after: Math.round(icon.getBoundingClientRect().left - dotRight),
            refBefore: Math.round(refDotLeft - refRight),
            refAfter: Math.round(copyIcon.getBoundingClientRect().left - refDotRight),
          };
        })()`);
        note("at0917 footer spacing", JSON.stringify(spacing));
        expect(spacing, "the footer's COPY, its `•` and SHARE are measurable").not.toBeNull();
        expect(
          Math.abs(spacing!.before - spacing!.refBefore),
          "the `•` after COPY stands as far from COPY's label as the `•` before COPY does from the text before it",
        ).toBeLessThanOrEqual(2);
        expect(
          Math.abs(spacing!.after - spacing!.refAfter),
          "SHARE's icon stands as close to its `•` as COPY's does",
        ).toBeLessThanOrEqual(2);

        // ── A. SHARE opens the one shade, the answer checked ───────────────
        await card.nativeClickAtElement(`${ANSWER_SHARE}[data-entry-key="${selectedKey}"]`);
        await card.waitForCondition<boolean>(`!!document.querySelector(${JSON.stringify(SHADE)})`, {
          timeoutMs: 6_000,
        });
        await awaitShade(app);
        const line = await card.evalJS<string>(`document.querySelector(${JSON.stringify(SELECTION)})?.textContent || ""`);
        note("at0917 selection line", line);
        expect(line, "the call to action names one answer and its turn").toMatch(/^1 answer from turn \d+$/);
        expect(
          await card.evalJS<string>(`document.querySelector(${JSON.stringify(INSTRUCTION)})?.textContent || ""`),
          "the call to action offers to clear the choice",
        ).toContain("clear all turns");
        expect(
          await card.evalJS<number>(`document.querySelectorAll(${JSON.stringify(MARK)}).length`),
          "the checks stand in the transcript",
        ).toBeGreaterThan(1);
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(markFor(selectedKey))})?.getAttribute("aria-checked") === "true"`,
          { timeoutMs: 4_000 },
        );
        expect(
          await card.evalJS<number>(`document.querySelectorAll(${JSON.stringify(`${MARK}[aria-checked="true"]`)}).length`),
          "only that answer is checked",
        ).toBe(1);
        expect(
          await card.evalJS<boolean>(`(function(){
            var entry = document.querySelector(${JSON.stringify(markFor(selectedKey))}).closest(".tug-transcript-entry");
            return entry !== null && getComputedStyle(entry, "::before").content !== "none";
          })()`),
          "the checked answer wears its rail",
        ).toBe(true);
        expect(await card.evalJS<boolean>(enabledJs(GO)), "the action button is open").toBe(true);
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(GO)}).hasAttribute("data-default-ring")`,
          { timeoutMs: 4_000 },
        );

        // ── B. Out of view, the answer is counted at the edge ──────────────
        await card.evalJS<null>(`(document.querySelector(${JSON.stringify(SCROLLER)}).scrollTop = 0, null)`);
        await card.waitForCondition<boolean>(`(${countJs(EDGE_BELOW)}) === "1"`, { timeoutMs: 4_000 });
        expect(
          await card.evalJS<string>(`document.querySelector(${JSON.stringify(EDGE_BELOW)})?.textContent || ""`),
          "the bottom count says how many are below",
        ).toContain("1 selected below");
        expect(await card.evalJS<string | null>(countJs(EDGE_ABOVE)), "nothing is counted above").toBe("0");
        const below = await card.evalJS<Rect>(rectJs(EDGE_BELOW));
        const scroller = await card.evalJS<Rect>(rectJs(SCROLLER));
        note("at0917 edge count", JSON.stringify({ below, scroller }));
        expect(below.bottom, "the count stands inside the transcript's view").toBeLessThanOrEqual(scroller.bottom);
        await card.nativeClickAtElement(EDGE_BELOW);
        await card.waitForCondition<boolean>(`(${countJs(EDGE_BELOW)}) === "0"`, { timeoutMs: 4_000 });
        // The count reaches 0 as soon as the answer's row crosses the view's
        // bottom edge, while the scroll that brings it in is still running.
        // Its check is read once that scroll has carried it into view.
        await card.waitForCondition<boolean>(
          `(function(){ var a = ${rectJs(markFor(selectedKey))}; var v = ${rectJs(SCROLLER)}; return a !== null && v !== null && a.top >= v.top && a.bottom <= v.bottom; })()`,
          { timeoutMs: 4_000 },
        ).catch(() => undefined);
        const answer = await card.evalJS<Rect>(rectJs(markFor(selectedKey)));
        const view = await card.evalJS<Rect>(rectJs(SCROLLER));
        expect(answer.top >= view.top && answer.bottom <= view.bottom, "the press brought the answer into view").toBe(true);

        // ── C. Narrow: the bottom row wraps by group ───────────────────────
        await card.evalJS<null>(`(document.querySelector(${JSON.stringify(SHADE)}).style.width = "320px", null)`);
        const label = `${SHADE} .share-parts__go .share-parts__label`;
        // The narrower width lays out before the next frame is read.
        await card.waitForCondition<boolean>(
          `(function(){ var g = document.querySelector(${JSON.stringify(GO)}).getBoundingClientRect(); var d = document.querySelector(${JSON.stringify(DONE)}).getBoundingClientRect(); return g.top > d.bottom; })()`,
          { timeoutMs: 4_000 },
        );
        const done = await card.evalJS<Rect>(rectJs(DONE));
        const go = await card.evalJS<Rect>(rectJs(GO));
        const menu = await card.evalJS<Rect>(rectJs(ACTION_TRIGGER));
        const actionLabel = await card.evalJS<Rect>(rectJs(label));
        const shade = await card.evalJS<Rect>(rectJs(SHADE));
        note("at0917 narrow row", JSON.stringify({ done, go, menu, actionLabel, shade }));
        expect(go.mid, "the group drops under Done").toBeGreaterThan(done.bottom);
        expect(Math.abs(go.mid - menu.mid), "the menu and the button share a line").toBeLessThanOrEqual(2);
        expect(Math.abs(go.mid - actionLabel.mid), "the Action label shares their line").toBeLessThanOrEqual(2);
        expect(actionLabel.right, "the label ends before its menu").toBeLessThanOrEqual(menu.left);
        expect(menu.right, "the menu ends before the button").toBeLessThanOrEqual(go.left);
        expect(go.right, "the group stays inside the shade").toBeLessThanOrEqual(shade.right);
      } finally {
        await app.close();
        if (projectDir !== "") rmSync(projectDir, { recursive: true, force: true });
      }
    },
    TEST_TIMEOUT_MS,
  );
});
