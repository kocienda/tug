/**
 * at0917-share-turns-steps.test.ts — the Share Turns shade's two steps, and
 * the SHARE button on a turn that starts at the second.
 *
 * ## What this gates
 *
 *   A. SHARE in an answer's footer, beside COPY, opens the shade at step 2
 *      with that one entry selected: the description names it by the address
 *      the card shows, the checks are hidden, and Include, Format and the
 *      action button are in view, the action button the default.
 *   B. Change Turns goes back to step 1 with that entry checked; the count
 *      says so, Next is the default and open, and the shade is as tall as it
 *      was at step 2, so stepping never moves the transcript.
 *   C. Next goes forward again, the selection kept.
 *   D. On a shade too narrow for its bottom row in one line, Action, its
 *      menu and the action button drop under Done together, on one line of
 *      their own, and nothing overlaps.
 *
 * @covers tugdeck/src/components/tugways/cards/session-card-z1b.tsx
 * @covers tugdeck/src/components/tugways/cards/session-share-view.css
 * @covers tugdeck/src/components/tugways/cards/share-parts.tsx
 * @covers tugdeck/src/components/tugways/cards/share-parts.css
 */

import { describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";

import { launchTugApp, note } from "./_harness";
import {
  ACTION_TRIGGER,
  CARD,
  CHANGE_TURNS,
  COUNT,
  DONE,
  GO,
  MARK,
  NEXT,
  PICK_STEP,
  SELECTION,
  SEND_STEP,
  SHADE,
  TURN_SHARE,
  enabledJs,
  markFor,
  openSeededCard,
} from "./share-probes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "at0917-session";
const ANSWER_SHARE = `${CARD} [data-participant="assistant"] [data-slot="session-z1b-share"]`;
const PANEL = `${CARD} .session-view-pane[data-view="share"] .tug-sheet-shade`;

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

describe.skipIf(!SHOULD_RUN)("AT0917: the Share Turns shade's two steps", () => {
  test(
    "SHARE on a turn opens step 2 for it; Change Turns and Next step between; the bottom row wraps as a group",
    async () => {
      const app = await launchTugApp({ testName: "at0917-share-turns-steps" });
      let projectDir = "";
      try {
        projectDir = await openSeededCard(app, SID);
        const card = app.body("A");

        // ── A. SHARE on the last answer ────────────────────────────────────
        await card.waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(TURN_SHARE)}).length > 0`,
          { timeoutMs: 6_000 },
        );
        // The last answer's SHARE, by the entry key it carries.
        const selectedKey = await card.evalJS<string>(`(function(){
          var buttons = document.querySelectorAll(${JSON.stringify(ANSWER_SHARE)});
          var last = buttons[buttons.length - 1];
          if (last === undefined) return "";
          last.scrollIntoView({ block: "center" });
          return last.getAttribute("data-entry-key") || "";
        })()`);
        note("at0917 target entry", selectedKey);
        expect(selectedKey, "the answer's SHARE carries its entry key").not.toBe("");
        await card.nativeClickAtElement(`${ANSWER_SHARE}[data-entry-key="${selectedKey}"]`);
        await card.waitForCondition<boolean>(`!!document.querySelector(${JSON.stringify(SEND_STEP)})`, {
          timeoutMs: 6_000,
        });
        const line = await card.evalJS<string>(`document.querySelector(${JSON.stringify(SELECTION)}).textContent || ""`);
        note("at0917 selection line", line);
        expect(line, "the description names one selected entry, an answer").toMatch(/^1 turn · #a\d+$/);
        expect(await card.evalJS<number>(`document.querySelectorAll(${JSON.stringify(MARK)}).length`), "step 2 hides the checks").toBe(0);
        expect(await card.evalJS<boolean>(enabledJs(GO)), "the action button is open").toBe(true);
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(GO)}).hasAttribute("data-default-ring")`,
          { timeoutMs: 4_000 },
        );
        expect(
          await card.evalJS<boolean>(`document.querySelector(${JSON.stringify(NEXT)}).hasAttribute("data-default-ring")`),
          "the hidden step's Next does not wear the default ring",
        ).toBe(false);
        const sendHeight = await card.evalJS<number>(`Math.round(document.querySelector(${JSON.stringify(PANEL)}).getBoundingClientRect().height)`);

        // ── B. Change Turns: step 1, the entry checked ─────────────────────
        await card.nativeClickAtElement(CHANGE_TURNS);
        await card.waitForCondition<boolean>(`!!document.querySelector(${JSON.stringify(PICK_STEP)})`, {
          timeoutMs: 4_000,
        });
        expect(await card.evalJS<string>(`document.querySelector(${JSON.stringify(COUNT)}).textContent || ""`)).toBe(
          "1 turn selected",
        );
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(markFor(selectedKey))})?.getAttribute("aria-checked") === "true"`,
          { timeoutMs: 4_000 },
        );
        expect(await card.evalJS<boolean>(enabledJs(NEXT)), "Next is open").toBe(true);
        // Step 1 holds only buttons, so Return's home is the key view: it
        // rests on Next, with the entry already selected.
        await card.waitForCondition<boolean>(
          `(function(){ var kv = document.querySelector('${CARD} [data-key-view], ${CARD} [data-key-view-kbd]'); var next = document.querySelector(${JSON.stringify(NEXT)}); return kv !== null && next !== null && (kv === next || next.contains(kv) || kv.contains(next)); })()`,
          { timeoutMs: 4_000 },
        );
        const pickHeight = await card.evalJS<number>(`Math.round(document.querySelector(${JSON.stringify(PANEL)}).getBoundingClientRect().height)`);
        expect(pickHeight, "both steps stand at one height").toBe(sendHeight);

        // ── C. Next: step 2 again, the selection kept ──────────────────────
        await card.nativeClickAtElement(NEXT);
        await card.waitForCondition<boolean>(`!!document.querySelector(${JSON.stringify(SEND_STEP)})`, {
          timeoutMs: 4_000,
        });
        expect(await card.evalJS<string>(`document.querySelector(${JSON.stringify(SELECTION)}).textContent || ""`)).toBe(line);

        // ── D. Narrow: the bottom row wraps by group ───────────────────────
        await card.evalJS<null>(`(document.querySelector(${JSON.stringify(SHADE)}).style.width = "320px", null)`);
        const label = `${SEND_STEP} .share-parts__go .share-parts__label`;
        // The form stacks once the narrower width has been laid out.
        await card.waitForCondition<boolean>(
          `document.querySelector('${CARD} [data-testid="session-share-form"]').getAttribute("data-layout") === "stack"`,
          { timeoutMs: 4_000 },
        );
        const done = await card.evalJS<Rect>(rectJs(DONE));
        const go = await card.evalJS<Rect>(rectJs(GO));
        const menu = await card.evalJS<Rect>(rectJs(ACTION_TRIGGER));
        const actionLabel = await card.evalJS<Rect>(rectJs(label));
        const view = await card.evalJS<Rect>(rectJs(SHADE));
        const row = await card.evalJS<Rect>(rectJs(`${SEND_STEP} .share-parts__actions`));
        const step = await card.evalJS<Rect>(rectJs(SEND_STEP));
        note("at0917 narrow row", JSON.stringify({ done, go, menu, actionLabel, view, row, step }));
        expect(go.mid, "the group drops under Done").toBeGreaterThan(done.bottom);
        expect(Math.abs(go.mid - menu.mid), "the menu and the button share a line").toBeLessThanOrEqual(2);
        expect(Math.abs(go.mid - actionLabel.mid), "the Action label shares their line").toBeLessThanOrEqual(2);
        expect(actionLabel.right, "the label ends before its menu").toBeLessThanOrEqual(menu.left);
        expect(menu.right, "the menu ends before the button").toBeLessThanOrEqual(go.left);
        expect(go.right, "the group stays inside the shade").toBeLessThanOrEqual(view.right);
      } finally {
        await app.close();
        if (projectDir !== "") rmSync(projectDir, { recursive: true, force: true });
      }
    },
    TEST_TIMEOUT_MS,
  );
});
