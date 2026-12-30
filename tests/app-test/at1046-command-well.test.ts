/**
 * at1046-command-well.test.ts — a Bash call's whole command opens under its
 * header by a control of its own, in every state of the call, and opens
 * nothing else.
 *
 * A collapsed Bash header clamps its command to a few lines. Reading past
 * them used to mean opening the block, which on a running call opens its
 * output with it. The block now has a disclosure of its own beside Copy: a
 * press opens a well directly under the header holding the command whole,
 * with its own Copy, and the output's fold stays where it was.
 *
 * The drive: a Bash call with a command longer than the clamp. While it runs,
 * the header's command is cut short and no well stands; the press opens the
 * well with every line of the command, the block still folded and no output
 * box mounted. Output streams and the call ends with the well the same
 * element. Opening the output then leaves the well alone, and closing the
 * well leaves the output alone. A call that has already returned opens its
 * well the same way.
 *
 * @covers tugdeck/src/components/tugways/blocks/block-chrome.tsx
 * @covers tugdeck/src/components/tugways/blocks/block-chrome.css
 * @covers tugdeck/src/components/tugways/blocks/block-header.css
 * @covers tugdeck/src/components/tugways/blocks/collapse-context.tsx
 * @covers tugdeck/src/components/tugways/blocks/expansion-state.ts
 * @covers tugdeck/src/components/tugways/tug-block-fold-cue.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/bash-tool-block.tsx
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, type App, type BodyApp } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const FEED_CODE_OUTPUT = 0x40;
const SID = "at1046-A";

/** Eight lines: well past the collapsed header's clamp. */
const COMMAND = [
  "for page in intro install usage; do",
  '  curl -sf "https://docs.example/$page" -o "out/$page.html"',
  "done",
  "ls -la out",
  "wc -l out/*.html",
  "du -sh out",
  "tar -czf out.tgz out",
  "echo lastlinemarker",
].join("\n");

interface Reading {
  collapsed: boolean;
  /** The header's command is cut short of its whole height. */
  headerClamped: boolean;
  wellOpen: boolean;
  /** The well is the element it was when it was marked. */
  sameWell: boolean;
  wellText: string | null;
  wellHasCopy: boolean;
  hasBody: boolean;
  toggleExpanded: string | null;
  block: number;
}

function frame(app: App, decoded: Record<string, unknown>): Promise<unknown> {
  return app.driveSession("A", {
    op: "ingestFrame",
    feedId: FEED_CODE_OUTPUT,
    decoded: { tug_session_id: SID, ...decoded },
  });
}

const blockOf = (id: string): string => `[data-tool-use-id="${id}"].tool-block-chrome`;

function read(card: BodyApp, id: string): Promise<Reading> {
  return card.evalJS<Reading>(`(function () {
    const block = document.querySelector(${JSON.stringify(blockOf(id))});
    const command = block.querySelector('[data-slot="bash-tool-block-command"]');
    const well = block.querySelector('[data-slot="tool-block-well"]');
    const text = block.querySelector('[data-slot="bash-tool-block-command-well"]');
    const toggle = block.querySelector('[data-slot="tool-block-well-toggle"]');
    return {
      collapsed: block.getAttribute("data-block-collapsed") === "true",
      headerClamped: command !== null && command.scrollHeight > command.clientHeight + 1,
      wellOpen: block.getAttribute("data-well-open") === "true",
      sameWell: well !== null && well.__at1046 === true,
      wellText: text === null ? null : text.textContent,
      wellHasCopy: well !== null && well.querySelector('[data-slot="tool-block-well-copy"]') !== null,
      hasBody: block.querySelector('[data-slot="tool-block-body"]') !== null,
      toggleExpanded: toggle === null ? null : toggle.getAttribute("aria-expanded"),
      block: block.getBoundingClientRect().height,
    };
  })()`);
}

async function pressWell(card: BodyApp, id: string, open: boolean): Promise<void> {
  await card.click(`${blockOf(id)} [data-slot="tool-block-well-toggle"]`);
  await card.waitForCondition<boolean>(
    `(document.querySelector(${JSON.stringify(blockOf(id))}).querySelector('[data-slot="tool-block-well"]') !== null) === ${open}`,
    { timeoutMs: 10_000 },
  );
}

async function pressFold(card: BodyApp, id: string, open: boolean): Promise<void> {
  await card.click(`${blockOf(id)} [data-slot="tool-call-header-disclosure"]`);
  await card.waitForCondition<boolean>(
    `(document.querySelector(${JSON.stringify(blockOf(id))}).getAttribute("data-block-collapsed") !== "true") === ${open}`,
    { timeoutMs: 10_000 },
  );
}

function headerSays(card: BodyApp, id: string, words: string): Promise<unknown> {
  const summary = `${blockOf(id)} [data-slot="tool-call-header-summary"]`;
  return card.waitForCondition<boolean>(
    `(function () { const s = document.querySelector(${JSON.stringify(summary)}); return s !== null && s.textContent === ${JSON.stringify(words)}; })()`,
    { timeoutMs: 10_000 },
  );
}

describe.skipIf(!SHOULD_RUN)("AT1046: a Bash call's whole command opens in a well of its own", () => {
  test(
    "the well opens while the call runs, stays through its end, and is apart from the output's fold",
    async () => {
      const app = await launchTugApp({ testName: "at1046-command-well" });
      try {
        await app.seedDeckState({ state: sessionCardShape({ width: 900, height: 900 }), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { tugSessionId: SID });
        await app.awaitEngineReady("A", { timeoutMs: 20_000 });
        const card = app.body("A");
        await app.driveSession("A", { op: "send", text: "fetch the docs" });
        await frame(app, { type: "prompt_anchor", promptUuid: `${SID}-u1` });

        let seq = 0;
        const start = async (): Promise<string> => {
          seq += 1;
          const id = `${SID}-tc${seq}`;
          await frame(app, {
            type: "tool_use",
            msg_id: `${SID}-m${seq}`,
            tool_use_id: id,
            tool_name: "Bash",
            input: { command: COMMAND },
            seq,
          });
          await card.waitForCondition<boolean>(`!!document.querySelector(${JSON.stringify(blockOf(id))})`, {
            timeoutMs: 10_000,
          });
          return id;
        };
        const print = (id: string, delta: string) =>
          frame(app, { type: "tool_output_delta", tool_use_id: id, delta, ipc_version: 2 });
        const end = (id: string, output: string) =>
          frame(app, { type: "tool_result", tool_use_id: id, is_error: false, output });

        // ── Running and folded: the header cuts the command short ────────
        const id = await start();
        const quiet = await read(card, id);
        expect(quiet.collapsed).toBe(true);
        expect(quiet.headerClamped, "the collapsed header does not show the whole command").toBe(true);
        expect(quiet.wellOpen).toBe(false);
        expect(quiet.wellText, "a closed well holds no text").toBeNull();
        expect(quiet.toggleExpanded).toBe("false");

        // ── The press opens the command, and only the command ────────────
        await pressWell(card, id, true);
        const open = await read(card, id);
        expect(open.wellOpen).toBe(true);
        expect(open.toggleExpanded).toBe("true");
        expect(open.wellText, "the well holds the command whole").toBe(COMMAND);
        expect(open.wellHasCopy).toBe(true);
        expect(open.collapsed, "the block is still folded").toBe(true);
        expect(open.hasBody, "the running call's output stayed behind its fold").toBe(false);
        expect(open.block).toBeGreaterThan(quiet.block);
        await card.evalJS(
          `(function () { document.querySelector(${JSON.stringify(blockOf(id))}).querySelector('[data-slot="tool-block-well"]').__at1046 = true; return true; })()`,
        );

        // ── Output streams and the call ends: the well is the same one ───
        await print(id, "intro\ninstall\nusage\n");
        await headerSays(card, id, "3 lines");
        const printing = await read(card, id);
        expect(printing.sameWell).toBe(true);
        expect(printing.hasBody).toBe(false);
        expect(printing.block, "printing moved nothing").toBe(open.block);

        await end(id, "intro\ninstall\nusage\nlastlinemarker\n");
        await headerSays(card, id, "4 lines");
        const ended = await read(card, id);
        expect(ended.sameWell, "the call's end did not remount the well").toBe(true);
        expect(ended.wellText).toBe(COMMAND);
        expect(ended.collapsed).toBe(true);
        expect(ended.block, "the call's end took nothing away").toBeGreaterThanOrEqual(open.block);

        // ── The two folds are apart ──────────────────────────────────────
        await pressFold(card, id, true);
        const both = await read(card, id);
        expect(both.hasBody).toBe(true);
        expect(both.sameWell, "opening the output left the well alone").toBe(true);

        await pressWell(card, id, false);
        const outputOnly = await read(card, id);
        expect(outputOnly.wellOpen).toBe(false);
        expect(outputOnly.wellText).toBeNull();
        expect(outputOnly.hasBody, "closing the well left the output open").toBe(true);
        expect(outputOnly.collapsed).toBe(false);
        await pressFold(card, id, false);

        // ── A call that has already returned opens its well the same way ─
        const second = await start();
        await end(second, "done\n");
        await headerSays(card, second, "1 line");
        expect((await read(card, second)).wellOpen).toBe(false);
        await pressWell(card, second, true);
        const after = await read(card, second);
        expect(after.wellText).toBe(COMMAND);
        expect(after.collapsed).toBe(true);
        expect(after.hasBody).toBe(false);
        // The first call's well stayed closed: the state is per call.
        expect((await read(card, id)).wellOpen).toBe(false);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
