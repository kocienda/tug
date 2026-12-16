/**
 * at0560-run-brief-new-session.test.ts — `Open in New Session` on a
 * transcript `/arc` line opens a second card holding the command unsent in
 * its focused composer, caret at the end, and leaves the originating card
 * alone ([B06]). Running it is the user's act: no turn is sent.
 *
 * The composer's focus on an unsent insert is `prompt-entry.tsx`'s, but this
 * names the runner that parks the draft instead: `prompt-entry.tsx` already
 * fans out to the count `ACCEPTED_FANOUT` records, and that ratchet only
 * pays down.
 *
 * One piece of the at0560-run-brief split (formerly
 * at0560-run-brief-command), a test to a file so each launch fits its own
 * budget. The three ways to run a command, and the seeded line they act on,
 * are `run-brief-fixture.ts`.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugdeck/src/lib/annotator/registry.ts
 * @covers tugdeck/src/lib/command-atom.ts
 * @covers tugdeck/src/components/tugways/use-annotation-menu.tsx
 * @covers tugdeck/src/components/tugways/cards/transcript-host-helpers.ts
 * @covers tugdeck/src/components/tugways/prompt-insert-target.ts
 * @covers tugdeck/src/lib/session-restore.ts
 * @covers tugdeck/src/lib/card-services-store.ts
 * @covers tugdeck/src/lib/opening-command-runner.ts
 * @covers tugdeck/src/action-dispatch.ts
 * @family at0560-run-brief
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { waitForBodyReady } from "./_harness/card-reach";
import {
  BRIEF,
  PROMPT_INPUT,
  SHOULD_RUN,
  TEST_TIMEOUT_MS,
  openCommandMenu,
  pickMenuItem,
  seedCardWithCommandLine,
} from "./run-brief-fixture";

let projectDir = "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  projectDir = mkdtempSync(join(tmpdir(), "at0560-run-brief-"));
  // The args name a real file.
  mkdirSync(join(projectDir, "briefs"), { recursive: true });
  writeFileSync(join(projectDir, BRIEF), "# A thing\n");
});
afterAll(() => {
  if (projectDir !== "" && existsSync(projectDir)) {
    rmSync(projectDir, { recursive: true, force: true });
  }
});

describe.skipIf(!SHOULD_RUN)("AT0560: the three ways to run a command", () => {
  test(
    "Open in New Session opens a second card holding the command unsent, ready to type in, and leaves this one alone",
    async () => {
      const app = await seedCardWithCommandLine(projectDir, "at0560-run-brief-new-session");
      try {
        await openCommandMenu(app);
        await pickMenuItem(app, "open-in-new-session");

        // A second Session card appears — the answer to the gesture is a card
        // somewhere else, never a rotation on the one being read ([B06]).
        // card-dom: shell — the deck's cards: one placeholder per card in the shell.
        await app.waitForCondition<boolean>(
          `document.querySelectorAll('[data-card-id]').length > 1`,
          { timeoutMs: 15_000 },
        );
        const cards = JSON.parse(
          // card-dom: shell — the deck's cards, by their placeholders' ids.
          await app.evalJS<string>(
            `JSON.stringify(Array.from(document.querySelectorAll('[data-card-id]')).map(function(el){
              return el.getAttribute('data-card-id');
            }))`,
          ),
        ) as string[];
        expect(cards).toContain("A");
        expect(cards.length).toBeGreaterThan(1);

        const newCard = `[data-card-id]:not([data-card-id="A"])`;
        // The new card's DOM is in its own body.
        const newCardId = cards.find((id) => id !== "A") as string;
        const theirPage = await waitForBodyReady(app, newCardId);
        // The new card's composer holds the command as a typed one would be:
        // the command atom, the argument text, and the brief's file atom. It
        // is the focused element, with the caret collapsed at the end of the
        // draft, so Return is the only key between the user and the run.
        const composer = `${newCard} [data-slot="tug-text-editor"] .cm-content`;
        const readComposer = `(function(){
          var cm = document.querySelector(${JSON.stringify(composer)});
          if (!cm) return null;
          var atoms = Array.from(cm.querySelectorAll('[data-atom-type]')).map(function(a){
            return a.getAttribute('data-atom-type');
          });
          var focused = document.hasFocus() && cm.contains(document.activeElement);
          var sel = window.getSelection();
          var atEnd = false;
          if (sel && sel.rangeCount > 0 && sel.isCollapsed && cm.contains(sel.focusNode)) {
            var rest = document.createRange();
            rest.setStart(sel.focusNode, sel.focusOffset);
            rest.setEnd(cm, cm.childNodes.length);
            atEnd = rest.toString().trim() === '' && rest.cloneContents().querySelector('[data-atom-type]') === null;
          }
          return { atoms: atoms, text: cm.textContent || '', focused: focused, atEnd: atEnd };
        })()`;
        await theirPage.waitForCondition<boolean>(
          `(function(){ var r = ${readComposer}; return r !== null && r.text.indexOf('a-thing') !== -1; })()`,
          { timeoutMs: 30_000 },
        );
        const theirs = await theirPage.evalJS<{
          atoms: string[];
          text: string;
          focused: boolean;
          atEnd: boolean;
        } | null>(readComposer);
        expect(theirs?.atoms).toEqual(["command", "file"]);
        expect(theirs?.focused, "the new card's composer holds focus").toBe(true);
        expect(theirs?.atEnd, "the caret sits at the end of the draft").toBe(true);

        // Nothing was sent: the new card's transcript has no row of the
        // reader's, and the runner parked the draft once.
        const userRows = await theirPage.evalJS<number>(
          `document.querySelectorAll(${JSON.stringify(
            `${newCard} [data-testid="session-card-transcript-user-body"]`,
          )}).length`,
        );
        expect(userRows).toBe(0);
        // Each page keeps its own trace, so the parks are counted in every one.
        const traces = [await app.getDeckTrace({})];
        for (const b of await app.bodies()) {
          if (b.cardId !== null) traces.push(await app.body(b.cardId).getDeckTrace({}));
        }
        const seeded = traces.flat().filter(
          (e) => e.kind === "session-lifecycle" && e.event === "opening_command.seeded",
        );
        expect(seeded.length).toBe(1);

        // The originating card's own composer is untouched: the command did
        // not run here, and the transcript the reader was reading still says
        // what it said.
        const here = await app.body("A").evalJS<string>(
          `(function(){
            var cm = document.querySelector(${JSON.stringify(PROMPT_INPUT)});
            return cm ? (cm.textContent || '') : '';
          })()`,
        );
        expect(here.indexOf(BRIEF)).toBe(-1);
        process.stdout.write("VERDICT: PASS\n");
      } catch (err) {
        process.stdout.write("VERDICT: FAIL\n");
        const tail = app.tailLog(200);
        if (tail !== "") process.stderr.write(`\n[at0560] log tail:\n${tail}\n`);
        throw err;
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
