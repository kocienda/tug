/**
 * at0819-share-turns-markdown.test.ts — share mode on a Session card: pick
 * entries, each on its own, and copy them as scrubbed Markdown.
 *
 * ## What this gates
 *
 * The pure pieces — the selection edits, the slice, the walk, the held
 * artifact's comparison — have unit tests. What only the running app has is the whole
 * path: the door entering the mode, the marks drawn in the real transcript,
 * the native shift-click reaching the gesture record, the scrub round trip
 * through tugcast, and the pasteboard.
 *
 *   A. File ▸ Share Turns… enters share mode: the Share shade rises from the
 *      bottom of the transcript and rests on the Z2 status bar, and the
 *      composer stays where it is, with the draft typed into it still there.
 *      It is one step: the call to action shares the title's left edge and,
 *      with nothing checked, says the turns are checked in the transcript
 *      above, with select all turns as a word of its sentence; Format sits
 *      under Include, the two choice groups on one left edge, each label
 *      just before its own group; Done sits at the bottom row's left, at the
 *      form's left edge; and Action sits on that row, right beside the
 *      action button, at the row's right. The shade holds the keyboard: the
 *      key view starts on Include, and Tab walks it to Format and then to
 *      Done, and back.
 *   B. Every entry carries a check of its own — the prompt and the answer of
 *      each of the four turns, and a shell exchange seeded after them: nine.
 *      Clicking turn 1's prompt selects it and leaves turn 1's answer
 *      unselected; clicking turn 3's prompt and shift-clicking turn 4's
 *      answer extends across the four entries between; a click selects the
 *      shell exchange. The call to action names what is checked by kind and
 *      turn as each click lands. Each check is labelled Share and sits at the
 *      right of its entry's header, after the address; the participant icon
 *      still draws in its seat; and a checked entry wears its rail.
 *   C. The shade has one action button, which wears what the Action menu names (Copy, on
 *      a machine that has never shared) and holds its width and place as the
 *      menu's choice changes. With Markdown chosen (a share starts as a PDF),
 *      Summaries chosen and Copy in the menu, Return — the action button is
 *      the shade's default — copies at once: no preview sheet takes the
 *      keyboard.
 *   D. Copy writes Markdown that carries `[secret]` where the key was and
 *      `~/` where the home was — in the shell's output too — holds neither
 *      the key nor the raw home, holds the shell exchange as a fenced block,
 *      holds turn 1's prompt without turn 1's answer, and holds nothing of
 *      the unselected turn 2.
 *   E. A copy that completes lowers the shade and leaves the mode.
 *   E2. Entered again, select all turns selects all nine entries; clear all
 *      turns deselects them, leaving the mode on.
 *   F. Escape leaves share mode, and the composer's draft is intact.
 *
 * @covers tugdeck/src/components/tugways/cards/session-card.tsx
 * @covers tugdeck/src/components/tugways/cards/session-share-view.tsx
 * @covers tugdeck/src/components/tugways/cards/session-share-view.css
 * @covers tugdeck/src/components/tugways/cards/share-turn-mark.css
 * @covers tugdeck/src/components/tugways/tug-sheet/sheet-content.tsx
 * @covers tugdeck/src/components/tugways/cards/share-turn-mark.tsx
 * @covers tugdeck/src/lib/share-turns-store.ts
 * @covers tugdeck/src/lib/share-actions.ts
 * @covers tugdeck/src/lib/share-turns.ts
 * @covers tugdeck/src/lib/share-scrub.ts
 * @covers tugdeck/src/lib/os-share.ts
 * @covers tugapp/Sources/SharePreviewSheet.swift
 * @covers tugrust/crates/tugcast/src/feeds/agent_supervisor/control/share.rs
 */

import { describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";

import { launchTugApp, note } from "./_harness";
import {
  ACTION_TRIGGER,
  CLEAR,
  ENTRY_REGION,
  GO,
  HOME,
  INSTRUCTION,
  MARK,
  MARK_ALL,
  PROMPT_INPUT,
  SECRET,
  SELECTION,
  SHADE,
  UNMARKED_WORD,
  chooseFormat,
  chooseInclude,
  includeChoice,
  clickMark,
  enabledJs,
  markRowsJs,
  marksJs,
  openSeededCard,
  chooseAction,
  readPasteboard,
  setPasteboard,
} from "./share-probes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "at0819-session";
const DRAFT = "unsent words";
const SENTINEL = "at0819-sentinel";
/** The seeded shell exchange: its command, and output naming a home path. */
const SHELL_COMMAND = "ls at0819-demo";
const SHELL_OUTPUT = `${HOME}/src/demo/notes.txt\n`;
const SHELL_ROW = '[data-card-id="A"] [data-slot="session-transcript-shell-row"]';

interface Mark {
  key: string;
  checked: boolean;
}

const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!SHOULD_RUN)("AT0819: share turns as Markdown", () => {
  test(
    "select entries one by one and copy scrubbed Markdown directly; Escape leaves with the draft intact",
    async () => {
      const app = await launchTugApp({ testName: "at0819-share-turns-markdown" });
      let projectDir = "";
      try {
        // The tallest card the harness window holds: the census below reads
        // every entry's mark with the shade up, and the shade pushes the
        // transcript up by its height, so the windowed list needs the room.
        projectDir = await openSeededCard(app, SID, undefined, true, 1000);
        const card = app.body("A");
        // A shell exchange after the four turns: ink, and shareable too.
        await app.driveSession("A", {
          op: "shellExchange",
          exchangeId: "at0819-x1",
          command: SHELL_COMMAND,
          output: SHELL_OUTPUT,
          cwd: projectDir,
          exitCode: 0,
        });
        await card.waitForCondition<boolean>(`!!document.querySelector(${JSON.stringify(SHELL_ROW)})`, {
          timeoutMs: 6_000,
        });

        // A draft in the composer, which share mode must not lose.
        await card.nativeClickAtElement(PROMPT_INPUT);
        await app.nativeType(DRAFT);
        // The keystrokes land after `nativeType` returns: wait for the last.
        await card.waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(PROMPT_INPUT)})?.textContent || "").endsWith(${JSON.stringify(DRAFT.slice(-3))})`,
          { timeoutMs: 4_000 },
        );
        // What the composer holds going in is what it must hold coming out.
        const draftBefore = await card.evalJS<string>(
          `(document.querySelector(${JSON.stringify(PROMPT_INPUT)})?.textContent || "")`,
        );
        expect(draftBefore.length, "the composer holds a draft").toBeGreaterThan(0);

        // ── A. File ▸ Share Turns… enters the mode ─────────────────────────
        await app.performMenuItem("file.shareTurns");
        await card.waitForCondition<boolean>(`!!document.querySelector(${JSON.stringify(SHADE)})`, {
          timeoutMs: 6_000,
        });
        expect(
          await card.evalJS<string>(
            `getComputedStyle(document.querySelector(${JSON.stringify(ENTRY_REGION)})).display`,
          ),
          "the composer stays",
        ).not.toBe("none");
        // The shade rests on Z2: its panel's bottom edge meets the status
        // bar's top, once its rise has landed.
        const restJs = `(function(){
          var panel = document.querySelector(${JSON.stringify(SHADE)}).closest(".tug-sheet-shade");
          var z2 = document.querySelector('[data-card-id="A"] [data-slot="session-card-status-bar"]');
          if (panel === null || z2 === null) return null;
          return Math.abs(panel.getBoundingClientRect().bottom - z2.getBoundingClientRect().top);
        })()`;
        await card.waitForCondition<boolean>(`(${restJs}) !== null && (${restJs}) <= 2`, { timeoutMs: 4_000 });
        // One step: the call to action shares the title's left edge; Format
        // sits under Include, the two choice groups on one left edge, each
        // label just before its group, the form on the title's left edge; Done
        // sits at the bottom row's left, on that edge too; Action sits right
        // beside the action button,
        // at the bottom row's right. With nothing selected the action button
        // has nothing to act on.
        const layoutJs = `(function(){
          function r(s) { return document.querySelector(s).getBoundingClientRect(); }
          var labels = Array.from(document.querySelectorAll('[data-card-id="A"] [data-testid="session-share-form"] .share-parts__label'))
            .map(function (l) { return l.getBoundingClientRect(); });
          var tools = r('[data-card-id="A"] [data-testid="session-share-tool-mode"]');
          var format = r('[data-card-id="A"] [data-testid="session-share-format"]');
          var action = r(${JSON.stringify(ACTION_TRIGGER)});
          var go = r(${JSON.stringify(GO)});
          var done = r('[data-card-id="A"] [data-testid="session-share-done"]');
          return {
            titleLeft: Math.round(r('[data-card-id="A"] [data-slot="session-share-view"] .tug-sheet-title').left),
            ctaLeft: Math.round(r(${JSON.stringify(`${INSTRUCTION} p`)}).left),
            toolsMid: Math.round(tools.top + tools.height / 2),
            formatMid: Math.round(format.top + format.height / 2),
            toolsLeft: Math.round(tools.left),
            formatLeft: Math.round(format.left),
            labelGaps: labels.map(function (l, i) { return Math.round((i === 0 ? tools : format).left - l.right); }),
            labelMids: labels.map(function (l) { return Math.round(l.top + l.height / 2); }),
            labelsLeft: Math.round(Math.min.apply(null, labels.map(function (l) { return l.left; }))),
            actionMid: Math.round(action.top + action.height / 2),
            actionLeft: Math.round(action.left),
            actionRight: Math.round(action.right),
            actionWidth: Math.round(action.width),
            actionLabelRight: Math.round(r('[data-card-id="A"] .share-parts__actions .share-parts__label').right),
            doneLeft: Math.round(done.left),
            doneMid: Math.round(done.top + done.height / 2),
            cancels: document.querySelectorAll('[data-card-id="A"] [data-testid="session-share-cancel"]').length,
            goMid: Math.round(go.top + go.height / 2),
            goLeft: Math.round(go.left),
            goWidth: Math.round(go.width),
          };
        })()`;
        type Layout = {
          titleLeft: number; ctaLeft: number; toolsMid: number; formatMid: number; toolsLeft: number; formatLeft: number;
          labelGaps: number[]; labelMids: number[]; labelsLeft: number;
          actionMid: number; actionLeft: number; actionRight: number; actionWidth: number;
          actionLabelRight: number; doneLeft: number; doneMid: number; cancels: number;
          goMid: number; goLeft: number; goWidth: number;
        };
        const layout = await card.evalJS<Layout>(layoutJs);
        note(`at0819 layout: ${JSON.stringify(layout)}`);
        expect(Math.abs(layout.ctaLeft - layout.titleLeft), "the call to action shares the title's left edge").toBeLessThanOrEqual(1);
        expect(
          await card.evalJS<string>(`(document.querySelector(${JSON.stringify(INSTRUCTION)})?.textContent || "")`),
          "with nothing checked, the shade says where the turns are chosen",
        ).toContain("Check the turns you want to share in the transcript above, or select all turns.");
        expect(await card.evalJS<boolean>(`!!document.querySelector(${JSON.stringify(CLEAR)})`), "nothing to clear").toBe(false);
        expect(layout.formatMid, "Format sits under Include").toBeGreaterThan(layout.toolsMid + 4);
        expect(Math.abs(layout.formatLeft - layout.toolsLeft), "the two choice groups share a left edge").toBeLessThanOrEqual(1);
        expect(layout.labelGaps.length, "Include and Format each have a label").toBe(2);
        for (const gap of layout.labelGaps) {
          expect(gap, `each label sits just before its choices: ${JSON.stringify(layout.labelGaps)}`).toBeGreaterThanOrEqual(0);
          expect(gap, `each label sits just before its choices: ${JSON.stringify(layout.labelGaps)}`).toBeLessThanOrEqual(12);
        }
        expect(Math.abs(layout.labelMids[0] - layout.toolsMid), "Include's label is on its choices' line").toBeLessThanOrEqual(2);
        expect(Math.abs(layout.labelMids[1] - layout.formatMid), "Format's label is on its choices' line").toBeLessThanOrEqual(2);
        expect(Math.abs(layout.actionMid - layout.goMid), "Action sits on the action button's row").toBeLessThanOrEqual(2);
        expect(layout.goLeft - layout.actionRight, "Action sits right beside the action button").toBeGreaterThanOrEqual(0);
        expect(layout.goLeft - layout.actionRight, "Action sits right beside the action button").toBeLessThanOrEqual(16);
        expect(layout.actionLeft - layout.actionLabelRight, "the Action label is right before its menu").toBeLessThanOrEqual(16);
        expect(layout.cancels, "there is no Cancel button").toBe(0);
        expect(Math.abs(layout.doneMid - layout.goMid), "Done sits on the action button's row").toBeLessThanOrEqual(2);
        expect(Math.abs(layout.labelsLeft - layout.titleLeft), "the form stands on the title's left edge").toBeLessThanOrEqual(1);
        expect(Math.abs(layout.doneLeft - layout.titleLeft), "Done sits at the row's left, on the title's left edge").toBeLessThanOrEqual(1);
        // The shade holds the keyboard: the key view starts on Include, and
        // Tab walks it to Format and then to Done, and back.
        const keyViewJs = `(function(){
          var shade = document.querySelector(${JSON.stringify(SHADE)});
          var kv = shade.querySelector("[data-key-view], [data-key-view-kbd]");
          if (kv === null) return "none";
          var names = ["session-share-mark-all", "session-share-clear", "session-share-tool-mode", "session-share-format", "session-share-done", "session-share-action", "session-share-go"];
          for (var i = 0; i < names.length; i += 1) {
            var el = shade.querySelector('[data-testid="' + names[i] + '"]');
            if (el !== null && (el === kv || el.contains(kv) || kv.contains(el))) return names[i];
          }
          return "other:" + kv.tagName + "." + kv.className;
        })()`;
        await card.waitForCondition<boolean>(`(${keyViewJs}) === "session-share-tool-mode"`, { timeoutMs: 4_000 });
        await app.nativeKey("Tab");
        await card.waitForCondition<boolean>(`(${keyViewJs}) === "session-share-format"`, { timeoutMs: 4_000 });
        await app.nativeKey("Tab");
        await card.waitForCondition<boolean>(`(${keyViewJs}) === "session-share-done"`, { timeoutMs: 4_000 });
        await app.nativeKey("Tab", ["shift"]);
        await card.waitForCondition<boolean>(`(${keyViewJs}) === "session-share-format"`, { timeoutMs: 4_000 });
        expect(await card.evalJS<boolean>(enabledJs(GO)), "nothing marked, nothing to do").toBe(false);
        expect(
          await card.evalJS<string>(`document.querySelector(${JSON.stringify(GO)}).textContent || ""`),
          "the action button wears the menu's choice",
        ).toBe("Copy");

        const marks = await card.evalJS<Mark[]>(marksJs());
        note(`at0819 marks: ${JSON.stringify(marks)}`);
        expect(marks.length, "every entry has a check of its own, the shell's too").toBe(9);
        const [u1, a1, , , u3, , , a4, shell] = marks.map((m) => m.key);
        const rows = await card.evalJS<Record<string, number>>(markRowsJs());
        note(`at0819 marks by entry: ${JSON.stringify(rows)}`);
        expect(rows, "every entry carries a check").toEqual({ user: 4, assistant: 4, shell: 1, other: 0 });

        // ── B. One entry at a time; a shift-click extends ──────────────────
        // Each click is answered before the next is made, so no two clicks
        // land close enough to read as one gesture.
        // The call to action names what is checked, by kind and by turn; with
        // nothing checked it names nothing.
        const selectionIs = (text: string) =>
          card.waitForCondition<boolean>(
            `(document.querySelector(${JSON.stringify(SELECTION)})?.textContent || "") === ${JSON.stringify(text)}`,
            { timeoutMs: 4_000 },
          );
        await clickMark(app, u1);
        await selectionIs("1 prompt from turn 1");
        // Checking a prompt selects the prompt: its answer stays unchecked.
        expect(
          await card.evalJS<string | null>(
            `document.querySelector(${JSON.stringify(`${MARK}[data-entry-key="${a1}"]`)}).getAttribute("aria-checked")`,
          ),
          "turn 1's answer is not selected by its prompt's check",
        ).toBe("false");
        await clickMark(app, u3);
        await selectionIs("2 prompts from turns 1, 3");
        await clickMark(app, a4, true);
        await selectionIs("3 prompts and 2 answers from turns 1, 3–4");
        await clickMark(app, shell);
        await selectionIs("3 prompts, 2 answers and 1 shell command from turns 1, 3–4");
        const checked = (await card.evalJS<Mark[]>(marksJs())).map((m) => m.checked);
        expect(checked, "turn 1's prompt, turns 3 and 4 whole, and the shell").toEqual([
          true, false, false, false, true, true, true, true, true,
        ]);
        const seat = await card.evalJS<{
          icons: number; marks: number; rightOfAddress: boolean; labelled: number; railMatches: boolean;
        }>(`(function(){
          var marks = Array.from(document.querySelectorAll(${JSON.stringify(MARK)}));
          var right = marks.every(function (m) {
            var pin = m.closest(".tug-transcript-entry__pin");
            var seq = pin && pin.querySelector(".tug-transcript-entry__sequence");
            return seq !== null && m.getBoundingClientRect().left >= seq.getBoundingClientRect().right;
          });
          var icons = marks.filter(function (m) {
            var pin = m.closest(".tug-transcript-entry__pin");
            return pin !== null && pin.querySelector(".tug-transcript-entry__icon svg") !== null;
          }).length;
          var labelled = marks.filter(function (m) { return (m.textContent || "").trim() === "Share"; }).length;
          var railed = marks.map(function (m) {
            var entry = m.closest(".tug-transcript-entry");
            return entry !== null && getComputedStyle(entry, "::before").content !== "none";
          });
          var checked = marks.map(function (m) { return m.getAttribute("aria-checked") === "true"; });
          var railMatches = railed.every(function (r, i) { return r === checked[i]; });
          return { icons: icons, marks: marks.length, rightOfAddress: right, labelled: labelled, railMatches: railMatches };
        })()`);
        note(`at0819 mark seat: ${JSON.stringify(seat)}`);
        expect(seat.icons, "every marked row keeps its participant icon").toBe(seat.marks);
        expect(seat.rightOfAddress, "each check sits right of its turn address").toBe(true);
        expect(seat.labelled, "every check is labelled Share").toBe(seat.marks);
        expect(seat.railMatches, "a checked entry wears its rail, and only a checked one").toBe(true);

        // ── C. Copy copies, with no preview between ────────────────────────
        // The key view still rests on Format, where A left it: the checks
        // refuse focus, so a click in the transcript never takes the keyboard.
        await card.waitForCondition<boolean>(`(${keyViewJs}) === "session-share-format"`, { timeoutMs: 4_000 });
        expect(await card.evalJS<boolean>(enabledJs(GO)), "the action button is open once a turn is marked").toBe(true);
        // It is the shade's default button, and wears the default ring.
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(GO)}).hasAttribute("data-default-ring")`,
          { timeoutMs: 4_000 },
        );
        await chooseFormat(app, "markdown");
        // Include starts on the response only; Summaries keeps turn 4's tool
        // call, whose path under $HOME is what the scrub is read on.
        expect(
          await card.evalJS<string | null>(
            `document.querySelector(${JSON.stringify(includeChoice("response"))})?.getAttribute("aria-checked") ?? null`,
          ),
          "Include starts on Response only",
        ).toBe("true");
        await chooseInclude(app, "summaries");
        setPasteboard(SENTINEL);
        // Return presses the shade's default, the action button.
        await chooseAction(app, "copy");
        await app.nativeKey("Return");
        expect(
          await card.evalJS<string>(`document.querySelector(${JSON.stringify(GO)}).textContent || ""`),
          "the action button wears Copy",
        ).toBe("Copy");
        // The button and the menu hold their width and place under a
        // shorter name.
        const underCopy = await card.evalJS<Layout>(layoutJs);
        expect(underCopy.goWidth, "the action button holds its width").toBe(layout.goWidth);
        expect(underCopy.goLeft, "the action button holds its place").toBe(layout.goLeft);
        expect(underCopy.actionWidth, "the Action menu holds its width").toBe(layout.actionWidth);
        expect(underCopy.actionLeft, "the Action menu holds its place").toBe(layout.actionLeft);

        // ── D. Copy writes the scrubbed Markdown ───────────────────────────
        const deadline = Date.now() + 5_000;
        let copied = readPasteboard();
        while (copied === SENTINEL && Date.now() < deadline) {
          await settle(50);
          copied = readPasteboard();
        }
        note(`at0819 copied:\n${copied}`);
        expect(copied, "something was copied").not.toBe(SENTINEL);
        expect((await app.windowState()).isKeyWindow, "no preview sheet stood before the copy").toBe(true);
        expect(copied, "turn 1's prompt is there").toContain("first question");
        expect(copied, "turn 1's answer, never selected, is not").not.toContain("about apples");
        expect(copied, "the key is scrubbed").toContain("[secret]");
        expect(copied, "the home is shortened").toContain("~/src/demo/config.ts");
        expect(copied, "the key never leaves").not.toContain(SECRET);
        expect(copied, "the raw home never leaves").not.toContain(HOME);
        expect(copied, "the unmarked turn stays out").not.toContain(UNMARKED_WORD);
        expect(copied, "the shell exchange is a fenced block").toContain(`## Shell\n\n\`\`\`\n$ ${SHELL_COMMAND}\n`);
        expect(copied, "the shell's home is shortened").toContain("~/src/demo/notes.txt");

        // ── E. The completed copy lowered the shade ────────────────────────
        await card.waitForCondition<boolean>(`!document.querySelector(${JSON.stringify(SHADE)})`, {
          timeoutMs: 4_000,
        });

        // ── E2. Entered again: select all turns, then clear all turns ───────
        await app.performMenuItem("file.shareTurns");
        await card.waitForCondition<boolean>(`!!document.querySelector(${JSON.stringify(MARK_ALL)})`, {
          timeoutMs: 6_000,
        });
        await card.nativeClickAtElement(MARK_ALL);
        await selectionIs("4 prompts, 4 answers and 1 shell command from turns 1–4");
        expect((await card.evalJS<Mark[]>(marksJs())).every((m) => m.checked), "every turn is marked").toBe(true);
        await card.nativeClickAtElement(CLEAR);
        await card.waitForCondition<boolean>(`!document.querySelector(${JSON.stringify(SELECTION)})`, { timeoutMs: 4_000 });
        expect((await card.evalJS<Mark[]>(marksJs())).some((m) => m.checked), "no turn is marked").toBe(false);
        expect(await card.evalJS<boolean>(`!!document.querySelector(${JSON.stringify(SHADE)})`), "the mode stays on").toBe(true);

        // ── F. Escape leaves, and the draft is there ───────────────────────
        await app.nativeKey("Escape");
        await card.waitForCondition<boolean>(`!document.querySelector(${JSON.stringify(SHADE)})`, {
          timeoutMs: 4_000,
        });
        const draft = await card.evalJS<string>(
          `(document.querySelector(${JSON.stringify(PROMPT_INPUT)})?.textContent || "")`,
        );
        expect(draft, "the composer's draft survives share mode").toBe(draftBefore);
      } finally {
        await app.close();
        if (projectDir !== "") rmSync(projectDir, { recursive: true, force: true });
      }
    },
    TEST_TIMEOUT_MS,
  );
});
