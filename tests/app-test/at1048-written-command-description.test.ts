/**
 * at1048-written-command-description.test.ts — a line written for a Bash
 * call after it began takes the command's place in the header without moving
 * anything, and the command well says who wrote it.
 *
 * A call that arrives with no description shows its command. tugcast may
 * then send one line for it in a `command_descriptions` frame. With Describe
 * Commands on, the collapsed header is one line whichever text it holds, so
 * the line's arrival changes the words and not the height, and the header's
 * command element is the one that was there before. The first line a call is
 * given stays, and a call that has a description of its own keeps it.
 *
 * The drive: three finished calls, one with its own description. A frame
 * names a line for two of them. The undescribed call's header now says the
 * line at the height it had; the described call still says its own. A second
 * frame offers the first call different words and the third call its first:
 * the third takes them and the first keeps what it had. Open, the well of a
 * call with a written line holds the command whole and a note saying a second
 * model wrote the heading; the well of a call that described itself has none.
 *
 * @covers tugdeck/src/components/tugways/cards/blocks/bash-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/bash-tool-block.css
 * @covers tugdeck/src/components/tugways/blocks/block-chrome.tsx
 * @covers tugdeck/src/components/tugways/blocks/block-chrome.css
 * @covers tugdeck/src/lib/code-session-store/hooks/use-command-description.ts
 * @covers tugdeck/src/lib/code-session-store/session-engine.ts
 * @covers tugproto/src/outbound-decoders.ts
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, type App, type BodyApp } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const FEED_CODE_OUTPUT = 0x40;
const SID = "at1048-A";

/** Eight lines, well past any clamp. */
const COMMAND = [
  "for page in intro install usage; do",
  '  curl -sf "https://docs.example/$page" -o "out/$page.html"',
  "done",
  "ls -la out",
  "wc -l out/*.html",
  "du -sh out",
  "tar -czf out.tgz out",
  "echo done",
].join("\n");
const OWN = "Fetch the pages and pack them";
const WRITTEN = "Download the docs and archive them";
const NOTE = "The heading above was written by a second model from this command, not by the model that ran it.";

interface Reading {
  commandShown: boolean;
  /** `null` when the call has no description element. */
  description: string | null;
  descriptionShown: boolean;
  /** The command element is the one that was marked. */
  sameCommand: boolean;
  header: number;
  block: number;
  wellText: string | null;
  note: string | null;
}

function frame(app: App, decoded: Record<string, unknown>): Promise<unknown> {
  return app.driveSession("A", {
    op: "ingestFrame",
    feedId: FEED_CODE_OUTPUT,
    decoded: { tug_session_id: SID, ...decoded },
  });
}

const blockOf = (id: string): string => `[data-tool-use-id="${id}"].tool-block-chrome`;
const DESCRIPTION_OF = (id: string): string =>
  `(function () { const d = document.querySelector(${JSON.stringify(blockOf(id))}).querySelector('[data-slot="bash-tool-block-description"]'); return d === null ? null : d.textContent; })()`;

function read(card: BodyApp, id: string): Promise<Reading> {
  return card.evalJS<Reading>(`(function () {
    const block = document.querySelector(${JSON.stringify(blockOf(id))});
    const command = block.querySelector('[data-slot="bash-tool-block-command"]');
    const description = block.querySelector('[data-slot="bash-tool-block-description"]');
    const text = block.querySelector('[data-slot="bash-tool-block-command-well"]');
    const note = block.querySelector('[data-slot="tool-block-well-note"]');
    const shown = (el) => getComputedStyle(el).display !== "none";
    return {
      commandShown: shown(command),
      description: description === null ? null : description.textContent,
      descriptionShown: description !== null && shown(description),
      sameCommand: command.__at1048 === true,
      header: block.querySelector(".tool-call-header").getBoundingClientRect().height,
      block: block.getBoundingClientRect().height,
      wellText: text === null ? null : text.textContent,
      note: note === null ? null : note.textContent,
    };
  })()`);
}

async function pressWell(card: BodyApp, id: string): Promise<void> {
  await card.click(`${blockOf(id)} [data-slot="tool-block-well-toggle"]`);
  await card.waitForCondition<boolean>(
    `document.querySelector(${JSON.stringify(blockOf(id))}).querySelector('[data-slot="tool-block-well"]') !== null`,
    { timeoutMs: 10_000 },
  );
}

describe.skipIf(!SHOULD_RUN)("AT1048: a line written for a call takes its header's one line", () => {
  test(
    "the late line changes the words and not the height, the first line stays, and the well says who wrote it",
    async () => {
      const app = await launchTugApp({ testName: "at1048-written-command-description" });
      try {
        await app.seedDeckState({ state: sessionCardShape({ width: 900, height: 900 }), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { tugSessionId: SID });
        await app.awaitEngineReady("A", { timeoutMs: 20_000 });
        const card = app.body("A");

        // Describe Commands on, before any call is drawn.
        await card.evalJS(`(function () {
          fetch("/api/defaults/dev.tugapp.transcript/describe_commands", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ kind: "bool", value: true }),
          });
          return true;
        })()`);
        await card.waitForCondition<boolean>(`document.documentElement.hasAttribute("data-describe-commands")`, {
          timeoutMs: 10_000,
        });

        await app.driveSession("A", { op: "send", text: "fetch the docs" });
        await frame(app, { type: "prompt_anchor", promptUuid: `${SID}-u1` });
        let seq = 0;
        const run = async (input: Record<string, unknown>): Promise<string> => {
          seq += 1;
          const id = `${SID}-tc${seq}`;
          await frame(app, {
            type: "tool_use",
            msg_id: `${SID}-m${seq}`,
            tool_use_id: id,
            tool_name: "Bash",
            input,
            seq,
          });
          await frame(app, { type: "tool_result", tool_use_id: id, is_error: false, output: "ok\n" });
          await card.waitForCondition<boolean>(`!!document.querySelector(${JSON.stringify(blockOf(id))})`, {
            timeoutMs: 10_000,
          });
          return id;
        };
        const bare = await run({ command: COMMAND });
        const described = await run({ command: COMMAND, description: OWN });
        const later = await run({ command: COMMAND });

        // ── Before any line: the command, on one line ────────────────────
        const before = await read(card, bare);
        const ownBefore = await read(card, described);
        expect(before.commandShown).toBe(true);
        expect(before.description, "no line has been written yet").toBeNull();
        expect(ownBefore.description).toBe(OWN);
        expect(before.header, "the command's one line is as tall as a description's").toBe(ownBefore.header);
        await card.evalJS(
          `(function () { document.querySelector(${JSON.stringify(blockOf(bare))}).querySelector('[data-slot="bash-tool-block-command"]').__at1048 = true; return true; })()`,
        );

        // ── The line arrives: new words, the same height ─────────────────
        await frame(app, {
          type: "command_descriptions",
          calls: [
            { tool_use_id: bare, text: WRITTEN },
            { tool_use_id: described, text: "Words the call did not ask for" },
          ],
        });
        await card.waitForCondition<boolean>(`${DESCRIPTION_OF(bare)} === ${JSON.stringify(WRITTEN)}`, {
          timeoutMs: 10_000,
        });
        const after = await read(card, bare);
        expect(after.descriptionShown, "the written line is the header's text").toBe(true);
        expect(after.commandShown, "the command is in the well now").toBe(false);
        expect(after.header, "the line's arrival did not change the header's height").toBe(before.header);
        expect(after.block, "nor the block's").toBe(before.block);
        expect(after.sameCommand, "the header was not remounted").toBe(true);
        expect((await read(card, described)).description, "a call's own description is kept").toBe(OWN);

        // ── The first line a call is given stays ─────────────────────────
        await frame(app, {
          type: "command_descriptions",
          calls: [
            { tool_use_id: bare, text: "Different words for the same call" },
            { tool_use_id: later, text: WRITTEN },
          ],
        });
        await card.waitForCondition<boolean>(`${DESCRIPTION_OF(later)} === ${JSON.stringify(WRITTEN)}`, {
          timeoutMs: 10_000,
        });
        expect((await read(card, bare)).description).toBe(WRITTEN);

        // ── The well says a second model wrote the heading ───────────────
        await pressWell(card, bare);
        const open = await read(card, bare);
        expect(open.wellText, "the well holds the command whole").toBe(COMMAND);
        expect(open.note).toBe(NOTE);
        await pressWell(card, described);
        const ownOpen = await read(card, described);
        expect(ownOpen.wellText).toBe(COMMAND);
        expect(ownOpen.note, "a call that described itself carries no note").toBeNull();
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
