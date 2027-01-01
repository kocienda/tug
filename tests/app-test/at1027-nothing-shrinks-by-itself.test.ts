/**
 * at1027-nothing-shrinks-by-itself.test.ts — the places outside a tool call's
 * own output where the transcript could get shorter with no press.
 *
 * Each is watched while it happens, by a recorder that reads its height at
 * every change to the page, so a dip that recovers is caught as well as a
 * loss that stays:
 *
 *   1. **A runnable offer and a `$` command that go quiet.** The app runs with
 *      a one-second quiet horizon. The question arrives, the command prints
 *      and ends by itself, and the row stays with words for each.
 *   2. **A `git commit`.** Its command takes several lines of the header, and
 *      the receipt is added under it.
 *   3. **A message sent mid-turn.** It is drawn once at every moment as it
 *      leaves the foot for its seat.
 *   4. **An answered question.** It gets shorter on the press, and by nothing
 *      after it: the turn's end moves nothing.
 *   5. **A question that ends by itself.** Its form stays, unusable, with the
 *      record under it.
 *
 * @covers tugdeck/src/components/tugways/cards/shell-live-band.tsx
 * @covers tugdeck/src/components/tugways/cards/shell-live-band.css
 * @covers tugdeck/src/components/tugways/cards/shell-exchange-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/bash-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/ask-user-question-tool-block.tsx
 * @covers tugdeck/src/lib/markdown/enhance-run-offer.ts
 * @covers tugdeck/src/lib/shell-session-store.ts
 * @covers tugdeck/src/lib/run-offer-store.ts
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { launchTugApp, note, type App } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const FEED_CODE_OUTPUT = 0x40;
const SID = "a7c0d1ea-0000-4000-8000-000000001027";
const HORIZON_MS = 1000;

const CARD = '[data-card-id="A"]';
const PROMPT = `${CARD} [data-slot="tug-text-editor"] .cm-content`;
const PLAY = `${CARD} .tugx-md-run .tugx-md-run-play`;
const OFFER = `${CARD} .tugx-md-run .tugx-md-run-result`;
const SHELL_BLOCK = `${CARD} [data-slot="session-transcript-shell-row"] [data-slot="shell-exchange-block"]`;
const TURN = `${CARD} .session-card-transcript-assistant-turn`;
const QUESTION = `${CARD} [data-slot="session-question-dialog"]`;
const GHOST = `${CARD} [data-slot="session-transcript-ghost-row"]`;

/** Quiet past the horizon, then one line, then an end before the next one. */
const QUIET_COMMAND = "sleep 1.6; echo woke; sleep 0.4";
const REPLY = "Run this:\n\n```tugrun\n" + QUIET_COMMAND + "\n```\n";
const SECOND = "also check the quartz marker";
const COMMIT_COMMAND = [
  "git add src/parser.ts src/lexer.ts src/tokens.ts",
  'git commit -m "Teach the parser about trailing commas',
  "",
  "The lexer already knew.",
  'The parser refused them."',
].join("\n");
const COMMIT_OUTPUT =
  "[main 450d6b2] Teach the parser about trailing commas\n 3 files changed, 12 insertions(+), 4 deletions(-)\n";

let projectDir = "";
beforeAll(() => {
  if (SHOULD_RUN) projectDir = realpathSync(mkdtempSync(join(tmpdir(), "at1027-")));
});
afterAll(() => {
  if (projectDir !== "") rmSync(projectDir, { recursive: true, force: true });
});

/** One change of height: when, how tall, and what the watched words were. */
interface Beat {
  at: number;
  height: number;
  words: string;
}

/**
 * Record the last match of `selector` at every change to the page, or with
 * `painted` only as each frame left it: what the page passes through between
 * two paints is on no screen.
 */
function record(app: App, selector: string, words: string, painted = false): Promise<unknown> {
  return app.body("A").evalJS(`(function () {
    if (window.__at1027) window.__at1027.stop();
    const beats = [];
    const read = () => {
      const all = document.querySelectorAll(${JSON.stringify(selector)});
      const el = all[all.length - 1];
      if (!el) return;
      const said = String((${words})(el));
      const height = Math.round(el.getBoundingClientRect().height * 100) / 100;
      const last = beats[beats.length - 1];
      if (last && last.height === height && last.words === said) return;
      beats.push({ at: Math.round(performance.now()), height, words: said });
    };
    const seen = new MutationObserver(read);
    let timer = 0;
    let on = true;
    if (${painted}) {
      const after = new MessageChannel();
      after.port1.onmessage = read;
      const tick = () => { if (on) { after.port2.postMessage(0); requestAnimationFrame(tick); } };
      requestAnimationFrame(tick);
    } else {
      seen.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
      timer = setInterval(read, 16);
    }
    window.__at1027 = { beats, stop: () => { on = false; seen.disconnect(); clearInterval(timer); } };
    read();
    return true;
  })()`);
}

function recorded(app: App): Promise<Beat[]> {
  return app.body("A").evalJS<Beat[]>(
    `(function () { const r = window.__at1027; r.stop(); window.__at1027 = null; return r.beats; })()`,
  );
}

/** Every beat shorter than the one before it. */
function shrinks(beats: Beat[]): string[] {
  return beats.flatMap((b, i) => {
    const before = beats[i - 1];
    return before !== undefined && b.height < before.height - 0.5
      ? [`${before.height} → ${b.height} (${before.words} → ${b.words})`]
      : [];
  });
}

const rest = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!SHOULD_RUN)("AT1027: nothing in the transcript gets shorter by itself", () => {
  test(
    "a quiet command, a commit, a queued message and an answered question",
    async () => {
      const app = await launchTugApp({
        testName: "at1027-nothing-shrinks",
        env: { TUG_SHELL_QUIET_HORIZON_MS: String(HORIZON_MS) },
      });
      try {
        await app.seedDeckState({ state: sessionCardShape({ width: 620, height: 860 }), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { tugSessionId: SID, projectDir });
        await app.awaitEngineReady("A", { timeoutMs: 20_000 });
        const card = app.body("A");
        const until = (probe: string): Promise<unknown> =>
          card.waitForCondition<boolean>(probe, { timeoutMs: 10_000 });
        const present = (selector: string): string => `document.querySelector(${JSON.stringify(selector)}) !== null`;
        const frame = (decoded: Record<string, unknown>): Promise<unknown> =>
          app.driveSession("A", {
            op: "ingestFrame",
            feedId: FEED_CODE_OUTPUT,
            decoded: { tug_session_id: SID, ...decoded },
          });
        const text = (msg: string, body: string): Promise<unknown> =>
          frame({
            type: "assistant_text",
            seq: 0,
            rev: 0,
            status: "complete",
            msg_id: msg,
            block_index: 0,
            text: body,
            is_partial: false,
          });

        // ── 1a. The offer ─────────────────────────────────────────────
        await app.driveSession("A", { op: "send", text: "show me" });
        await frame({ type: "prompt_anchor", promptUuid: "u1" });
        await frame({ type: "content_block_start", msg_id: "m1", block_index: 0, kind: "text" });
        await text("m1", REPLY);
        await frame({ type: "turn_complete", seq: 0, msg_id: "m1", result: "success" });
        await until(`(function(){var p=document.querySelector(${JSON.stringify(PLAY)});return p!==null&&!p.disabled;})()`);
        await record(
          app,
          OFFER,
          `(el) => (el.querySelector(".tugx-md-run-quiet-text:not([hidden])") || { textContent: "no row" }).textContent + " / " + el.dataset.tone`,
        );
        await card.nativeClickAtElement(PLAY);
        await until(`(function(){var r=document.querySelector(${JSON.stringify(OFFER)});return r!==null&&r.dataset.tone==="ok";})()`);
        await rest(100);
        const offer = await recorded(app);
        note("at1027 offer", JSON.stringify(offer));

        // ── 1b. The `$` command ───────────────────────────────────────
        await card.nativeClickAtElement(PROMPT);
        await app.nativeType(`/shell ${QUIET_COMMAND}`);
        await rest(150);
        await record(
          app,
          SHELL_BLOCK,
          `(el) => (el.querySelector(".shell-quiet-text") || { textContent: "no row" }).textContent + (el.querySelector('[data-slot="tool-block-body"]') ? " / ended" : " / running")`,
        );
        await app.nativeKey("Enter", ["cmd"]);
        await until(present(`${SHELL_BLOCK} [data-slot="tool-block-body"]`));
        await rest(100);
        const shell = await recorded(app);
        note("at1027 shell", JSON.stringify(shell));

        // ── 2. The commit ─────────────────────────────────────────────
        await app.driveSession("A", { op: "send", text: "commit it" });
        await frame({ type: "prompt_anchor", promptUuid: "u2" });
        await frame({
          type: "tool_use",
          msg_id: "m2",
          tool_use_id: "tc-commit",
          tool_name: "Bash",
          input: { command: COMMIT_COMMAND },
          seq: 1,
        });
        const commitBlock = `${CARD} [data-tool-use-id="tc-commit"].tool-block-chrome`;
        await until(present(commitBlock));
        await rest(100);
        await record(app, commitBlock, `(el) => el.textContent.indexOf("450d6b2") === -1 ? "running" : "receipt"`);
        await frame({ type: "tool_result", tool_use_id: "tc-commit", is_error: false, output: COMMIT_OUTPUT });
        await until(`document.querySelector(${JSON.stringify(commitBlock)}).textContent.indexOf("450d6b2") !== -1`);
        await rest(100);
        const commit = await recorded(app);
        note("at1027 commit", JSON.stringify(commit));

        // ── 3. The message sent mid-turn ──────────────────────────────
        await app.driveSession("A", { op: "send", text: SECOND });
        await until(present(GHOST));
        await rest(150);
        const [queued] = await card.evalJS<string[]>(`window.__tug.turnFacts("A").queuedTurnKeys`);
        // The rows themselves, so the count is of the message as it is drawn.
        await record(
          app,
          `${CARD} [data-tug-scroll-key="session-card-transcript"]`,
          `(el) => {
            const rows = Array.from(el.querySelectorAll('[data-testid="session-card-transcript-user-body"]')).filter((n) => n.textContent.indexOf(${JSON.stringify(SECOND)}) !== -1);
            const row = rows[0] && (rows[0].closest('[data-slot="session-transcript-ghost-row"]') ? "foot" : "seat");
            return rows.length + " " + row + " content=" + Math.round(el.scrollHeight);
          }`,
          true,
        );
        await frame({ type: "command_lifecycle", submissionId: queued, state: "started" });
        await until(`!(${present(GHOST)})`);
        await rest(150);
        const seated = await recorded(app);
        note("at1027 queued", JSON.stringify(seated));

        // ── 4. The question ───────────────────────────────────────────
        const questions = [
          {
            question: "Which cover hides the band?",
            header: "Cover",
            multiSelect: false,
            options: [
              { label: "a new one", description: "adds a cover of its own" },
              { label: "the neighbour", description: "widens the neighbour over the band" },
            ],
          },
        ];
        await frame({ type: "tool_use", msg_id: "m3", tool_use_id: "tc-q", tool_name: "AskUserQuestion", input: { questions }, seq: 2 });
        await frame({
          type: "control_request_forward",
          request_id: "rq-1",
          tool_use_id: "tc-q",
          is_question: true,
          tool_name: "AskUserQuestion",
          input: { questions },
        });
        await until(present(QUESTION));
        await rest(300);
        await record(app, TURN, `(el) => el.querySelector('[data-slot="session-question-dialog"]') ? "asking" : "answered"`);
        const submit = await card.evalJS<string>(`(function () {
          const b = Array.from(document.querySelectorAll(${JSON.stringify(`${QUESTION} button`)})).find((n) => n.textContent.trim() === "Submit");
          b.setAttribute("data-at1027", "submit");
          return '[data-at1027="submit"]';
        })()`);
        // The turn is taller than the transcript, which rests on its end, so the
        // form's top row stands under the block's pinned header. Scroll up to it,
        // as a person would, or the press lands on that header.
        await card.evalJS(`(document.querySelector('${CARD} .tug-list-view').scrollTop -= 80, true)`);
        await until(`(function () {
          const b = document.querySelector('[data-at1027="submit"]');
          const r = b.getBoundingClientRect();
          return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        })()`);
        await card.nativeClickAtElement(submit);
        await until(`!(${present(QUESTION)})`);
        await rest(150);
        const answered = await recorded(app);
        note("at1027 answered", JSON.stringify(answered));
        await record(app, TURN, `(el) => el.querySelector('[data-slot="session-z1b-end-state"]') ? "turn over" : "turn open"`);
        await frame({
          type: "tool_result",
          tool_use_id: "tc-q",
          is_error: false,
          output: "answered",
          structured_result: { answers: { "Which cover hides the band?": "a new one" } },
        });
        await rest(150);
        await frame({ type: "turn_complete", seq: 0, msg_id: "m3", result: "success" });
        await rest(300);
        const after = await recorded(app);
        note("at1027 after the answer", JSON.stringify(after));

        // ── 5. A question that ends by itself ─────────────────────────
        await app.driveSession("A", { op: "send", text: "ask me once more" });
        await frame({ type: "tool_use", msg_id: "m4", tool_use_id: "tc-q2", tool_name: "AskUserQuestion", input: { questions }, seq: 1 });
        await frame({
          type: "control_request_forward",
          request_id: "rq-2",
          tool_use_id: "tc-q2",
          is_question: true,
          tool_name: "AskUserQuestion",
          input: { questions },
        });
        await until(present(QUESTION));
        await rest(300);
        await record(app, `${CARD} [data-tool-use-id="tc-q2"].tool-block-chrome`, `(el) => {
          const form = el.querySelector('[data-slot="session-question-dialog"]');
          return form === null ? "gone" : form.inert ? "closed" : "asking";
        }`);
        await frame({ type: "tool_result", tool_use_id: "tc-q2", is_error: false, output: "The question timed out." });
        await rest(200);
        await frame({ type: "turn_complete", seq: 0, msg_id: "m4", result: "success" });
        await rest(200);
        const closed = await recorded(app);
        note("at1027 closed by itself", JSON.stringify(closed));

        // ── The verdicts, together, so one red hides no other ─────────
        const said = (beats: Beat[]): string => beats.map((b) => b.words).join(" | ");
        expect(said(offer)).toContain("might be stuck");
        expect(said(shell)).toContain("might be stuck");
        expect(
          {
            offer: shrinks(offer),
            shell: shrinks(shell),
            commit: shrinks(commit),
            queued: seated.filter((b) => !b.words.startsWith("1 ")).map((b) => b.words),
            afterTheAnswer: shrinks(after),
            closedByItself: shrinks(closed),
          },
          "nothing got shorter without a press, and the queued message was always drawn once",
        ).toEqual({ offer: [], shell: [], commit: [], queued: [], afterTheAnswer: [], closedByItself: [] });
        expect(offer.at(-1)?.words).toMatch(/^Output resumed after \d+ seconds?\. \/ ok$/);
        expect(shell.at(-1)?.words).toMatch(/^Output resumed after \d+ seconds?\. \/ ended$/);
        expect(closed.at(-1)?.words).toBe("closed");
        expect(shrinks(answered).length, "the press itself still shortens the form").toBeGreaterThan(0);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
