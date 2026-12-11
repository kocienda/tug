/**
 * at0948-prompt-offer.test.ts — a prompt offer's Run and Edit first each open
 * a new Session card with the prompt, reflowed.
 *
 * An assistant turn carrying two `tugprompt` fences is streamed into a
 * Session card. The first names another checkout as its project; the second
 * names none. Each prompt is hard-wrapped inside its fence, the way a model
 * writes one by mistake. What only the running app can show:
 *
 *   1. **The controls wait for the turn.** While the turn is open, Run and
 *      Edit first are on screen and disabled; once it finishes they are live.
 *   2. **Run sends.** A press on the first offer's Run opens a second card,
 *      spawned in the fence's project, whose first turn is the prompt with
 *      its paragraph joined onto one line.
 *   3. **Edit first seeds.** A press on the second offer's Edit first opens a
 *      third card, spawned in the originating card's project, with the prompt
 *      in its composer and nothing sent.
 *   4. **The originating card is left alone.** Its composer holds nothing.
 *   5. **Use here puts the prompt in this card.** A press on the first
 *      offer's Use here writes its prompt, reflowed, into the originating
 *      card's composer, unsent, though the fence names another project, and
 *      opens no card.
 *
 * @covers tugdeck/src/components/tugways/cards/use-prompt-offers.ts
 * @covers tugdeck/src/lib/markdown/enhance-prompt-offer.ts
 * @covers tugdeck/src/lib/markdown/block-transformers/tugprompt.ts
 * @covers tugdeck/src/lib/prompt-offer-text.ts
 * @covers tugdeck/src/lib/opening-command-runner.ts
 * @covers tugdeck/src/components/tugways/cards/prompt-entry.tsx
 * @covers tugdeck/src/body/body-intent.ts
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchTugApp, note } from "./_harness";
import { waitForBodyReady } from "./_harness/card-reach";
import { sessionCardShape, SESSION_CARD_SIZE_SHORT } from "./_harness/shapes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000948";
const FEED_CODE_OUTPUT = 0x40;

const CARD = '[data-card-id="A"]';
const RUN_OFFER = `${CARD} .tugx-md-prompt[data-project]`;
const EDIT_OFFER = `${CARD} .tugx-md-prompt:not([data-project])`;
const RUN = `${RUN_OFFER} .tugx-md-prompt-run`;
const EDIT = `${EDIT_OFFER} .tugx-md-prompt-edit`;
const HERE = `${RUN_OFFER} .tugx-md-prompt-here`;
const COMPOSER = '[data-slot="tug-text-editor"] .cm-content';
const USER_ROW = '[data-testid="session-card-transcript-user-body"]';

const RUN_PROMPT = "Say the word marmalade back to me, and nothing else.";
const EDIT_PROMPT = "Read the brief before you change anything.";

let projectDir = "";
let otherDir = "";

const reply = (): string =>
  [
    "Give a new session this:",
    "",
    "```tugprompt project=" + otherDir,
    "Say the word marmalade back to",
    "me, and nothing else.",
    "```",
    "",
    "Or edit this one first:",
    "",
    "```tugprompt",
    "Read the brief before you",
    "change anything.",
    "```",
    "",
  ].join("\n");

beforeAll(() => {
  if (!SHOULD_RUN) return;
  projectDir = realpathSync(mkdtempSync(join(tmpdir(), "at0948-proj-")));
  otherDir = realpathSync(mkdtempSync(join(tmpdir(), "at0948-other-")));
});

afterAll(() => {
  for (const dir of [projectDir, otherDir]) {
    if (dir !== "" && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
});

interface TraceEvent {
  kind: string;
  event?: string;
  fields?: Record<string, unknown>;
}

describe.skipIf(!SHOULD_RUN)("AT0948: a prompt offer opens a new session with its prompt", () => {
  test(
    "Run sends the reflowed prompt in the fence's project; Edit first seeds it in this card's",
    async () => {
      const app = await launchTugApp({ testName: "at0948-prompt-offer" });
      try {
        await app.seedDeckState({
          state: sessionCardShape(SESSION_CARD_SIZE_SHORT, { title: "Session A" }),
          focusCardId: "A",
        });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { tugSessionId: SID, projectDir });
        await app.awaitEngineReady("A");

        // --- A turn whose reply offers two prompts, left open. ---
        await app.driveSession("A", { op: "send", text: "write me a prompt" });
        const frame = (decoded: Record<string, unknown>) =>
          app.driveSession("A", {
            op: "ingestFrame",
            feedId: FEED_CODE_OUTPUT,
            decoded: { tug_session_id: SID, ...decoded },
          });
        await frame({ type: "prompt_anchor", promptUuid: "uuid-1" });
        await frame({ type: "content_block_start", msg_id: "m1", block_index: 0, kind: "text" });
        await frame({
          type: "assistant_text",
          seq: 0,
          rev: 0,
          status: "complete",
          msg_id: "m1",
          block_index: 0,
          text: reply(),
          is_partial: false,
        });
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(RUN)}) !== null && document.querySelector(${JSON.stringify(EDIT)}) !== null`,
          { timeoutMs: 8000 },
        );

        const controls = (): Promise<{ shown: boolean; disabled: boolean[]; project: string; body: string }> =>
          app.body("A").evalJS(
            `(function(){
              var run = document.querySelector(${JSON.stringify(RUN)});
              var edit = document.querySelector(${JSON.stringify(EDIT)});
              var offer = document.querySelector(${JSON.stringify(RUN_OFFER)});
              var body = offer ? offer.querySelector(".tugx-md-prompt-body") : null;
              return {
                shown: getComputedStyle(run).display !== "none" && getComputedStyle(edit).display !== "none",
                disabled: [run.disabled, edit.disabled],
                project: offer ? (offer.querySelector(".tugx-md-prompt-project") || {}).textContent || "" : "",
                body: body ? body.textContent.trim() : "",
              };
            })()`,
          );
        const open = await controls();
        note("at0948 open", JSON.stringify(open));
        expect(open.shown, "the transcript adopts the frames, so Run and Edit first show").toBe(true);
        expect(open.disabled, "both wait while the turn is open").toEqual([true, true]);
        expect(open.project, "the strip names the fence's project").toBe(otherDir);
        expect(open.body, "the prompt is drawn reflowed").toBe(RUN_PROMPT);

        // --- The turn finishes: the prompts are final, and the controls go live. ---
        await frame({ type: "turn_complete", seq: 0, msg_id: "m1", result: "success" });
        await app.body("A").waitForCondition<boolean>(
          `(function(){
            var run = document.querySelector(${JSON.stringify(RUN)});
            var edit = document.querySelector(${JSON.stringify(EDIT)});
            return run !== null && edit !== null && !run.disabled && !edit.disabled;
          })()`,
          { timeoutMs: 8000 },
        );

        // card-dom: shell — the deck's cards, by their placeholders' ids.
        const cardIds = async (): Promise<string[]> =>
          JSON.parse(
            await app.evalJS<string>(
              `JSON.stringify(Array.from(document.querySelectorAll('[data-card-id]')).map(function(el){
                return el.getAttribute('data-card-id');
              }))`,
            ),
          ) as string[];
        const newCard = async (known: string[]): Promise<string> => {
          await app.waitForCondition<boolean>(
            `document.querySelectorAll('[data-card-id]').length > ${known.length}`,
            { timeoutMs: 15_000 },
          );
          const id = (await cardIds()).find((c) => !known.includes(c));
          if (id === undefined) throw new Error("no new card");
          return id;
        };
        const traces = async (): Promise<TraceEvent[]> => {
          const all: TraceEvent[][] = [(await app.getDeckTrace({})) as unknown as TraceEvent[]];
          for (const b of await app.bodies()) {
            if (b.cardId !== null) all.push((await app.body(b.cardId).getDeckTrace({})) as unknown as TraceEvent[]);
          }
          return all.flat().filter((e) => e.kind === "session-lifecycle");
        };
        const spawnedIn = async (cardId: string): Promise<string[]> =>
          (await traces())
            .filter((e) => e.event === "spawn.frame_send" && e.fields?.card_id === cardId)
            .map((e) => String(e.fields?.project_dir ?? ""));

        // --- Run: a second card, in the fence's project, sends the prompt. ---
        await app.body("A").click(RUN);
        const runCard = await newCard(["A"]);
        const runPage = await waitForBodyReady(app, runCard);
        await runPage.waitForCondition<boolean>(
          `Array.from(document.querySelectorAll(${JSON.stringify(`[data-card-id="${runCard}"] ${USER_ROW}`)})).some(function(r){
            return (r.textContent || '').indexOf(${JSON.stringify(RUN_PROMPT)}) !== -1;
          })`,
          { timeoutMs: 30_000 },
        );
        expect(await spawnedIn(runCard), "Run spawns in the project the fence names").toContain(otherDir);

        // --- Edit first: a third card, in this card's project, holds the prompt unsent. ---
        await app.body("A").click(EDIT);
        const editCard = await newCard(["A", runCard]);
        const editPage = await waitForBodyReady(app, editCard);
        const editComposer = `[data-card-id="${editCard}"] ${COMPOSER}`;
        await editPage.waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(editComposer)})?.textContent ?? "").indexOf(${JSON.stringify(EDIT_PROMPT)}) !== -1`,
          { timeoutMs: 30_000 },
        );
        const edited = await editPage.evalJS<{ atoms: number; rows: number }>(
          `(function(){
            var cm = document.querySelector(${JSON.stringify(editComposer)});
            return {
              atoms: cm ? cm.querySelectorAll('[data-atom-type]').length : -1,
              rows: document.querySelectorAll(${JSON.stringify(`[data-card-id="${editCard}"] ${USER_ROW}`)}).length,
            };
          })()`,
        );
        expect(edited.atoms, "the prompt is seeded as plain text, with no command chip").toBe(0);
        expect(edited.rows, "Edit first sends nothing").toBe(0);
        expect(await spawnedIn(editCard), "a fence that names no project opens in this card's").toContain(projectDir);

        const events = await traces();
        expect(
          events.filter((e) => e.event === "opening_command.sent").length,
          "one prompt was sent, by Run",
        ).toBe(1);
        expect(events.filter((e) => e.event === "opening_command.seeded").length, "one was seeded").toBe(1);

        // --- The originating card's composer is untouched. ---
        const here = await app.body("A").evalJS<string>(
          `(document.querySelector(${JSON.stringify(`${CARD} ${COMPOSER}`)})?.textContent ?? "")`,
        );
        expect(here.indexOf(RUN_PROMPT)).toBe(-1);
        expect(here.indexOf(EDIT_PROMPT)).toBe(-1);

        // --- Use here: the first offer's prompt lands in this card's composer,
        // unsent, though its fence names another project; no card opens. ---
        const before = await cardIds();
        const userRowsBefore = await app.body("A").evalJS<number>(
          `document.querySelectorAll(${JSON.stringify(`${CARD} ${USER_ROW}`)}).length`,
        );
        await app.body("A").click(HERE);
        await app.body("A").waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(`${CARD} ${COMPOSER}`)})?.textContent ?? "").indexOf(${JSON.stringify(RUN_PROMPT)}) !== -1`,
          { timeoutMs: 8000 },
        );
        const usedHere = await app.body("A").evalJS<{ atoms: number; rows: number }>(
          `(function(){
            var cm = document.querySelector(${JSON.stringify(`${CARD} ${COMPOSER}`)});
            return {
              atoms: cm ? cm.querySelectorAll('[data-atom-type]').length : -1,
              rows: document.querySelectorAll(${JSON.stringify(`${CARD} ${USER_ROW}`)}).length,
            };
          })()`,
        );
        expect(usedHere.atoms, "Use here writes the prompt as plain text").toBe(0);
        expect(usedHere.rows, "Use here sends nothing").toBe(userRowsBefore);
        expect((await cardIds()).length, "Use here opens no card").toBe(before.length);
      } catch (err) {
        const tail = app.tailLog(200);
        if (tail !== "") process.stderr.write(`\n[at0948] log tail:\n${tail}\n`);
        throw err;
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
