/**
 * at1047-described-command-header.test.ts — with Describe Commands on, a
 * Bash header says what the call is for, whole and in the prose face, and the
 * switch restyles the blocks already on screen.
 *
 * A Bash call's header holds its command and, when the call has one, its
 * description. `<html>` carries `data-describe-commands` while the switch is
 * on and a stylesheet shows one of the two by it. Find reads what is on
 * screen, so it counts the description while that shows and the command
 * while that shows, and never both.
 *
 * The drive: two finished calls with the same long command, one described.
 * Off, both show the command, clamped to a few lines. The bank value flips
 * on: the described call shows its description and the other keeps its
 * command, both one line tall, and the header's two elements are the ones
 * that were there before. The tool's name and its count of lines are gone,
 * the description is in the sans face, and a third call's long description
 * wraps with none of it cut. A word that is in the command and in the
 * description is then found once, in whichever of the two shows, across a
 * flip back.
 *
 * A call is on screen under its tool's name before its input arrives. Its
 * header is already the height it has once the description lands, so nothing
 * below it moves.
 *
 * The third call's command is one line of several statements. Its well sets
 * them out a line each, coloured and numbered, and a match in it stays
 * painted when the colour arrives.
 *
 * @covers tugdeck/src/lib/describe-commands-store.ts
 * @covers tugdeck/src/components/tugways/cards/blocks/bash-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/bash-tool-block.css
 * @covers tugdeck/src/components/tugways/cards/blocks/bash-command-well.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/bash-command-well.css
 * @covers tugdeck/src/lib/shell-statements.ts
 * @covers tugdeck/src/components/tugways/cards/blocks/bash-description.ts
 * @covers tugdeck/src/components/tugways/cards/blocks/tool-header-projection.ts
 * @covers tugdeck/src/components/tugways/blocks/tool-header-detail.tsx
 * @covers tugdeck/src/components/tugways/transcript-find-highlighter.ts
 * @covers tugdeck/src/components/tugways/cards/transcript-search-index.ts
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, type App, type BodyApp } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
import { openFindBar, readChip } from "./find-probes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const FEED_CODE_OUTPUT = 0x40;
const SID = "at1047-A";

/** Eight lines, well past the clamp; the searched word is on the first. */
const COMMAND = [
  "for page in marmot install usage; do",
  '  curl -sf "https://docs.example/$page" -o "out/$page.html"',
  "done",
  "ls -la out",
  "wc -l out/*.html",
  "du -sh out",
  "tar -czf out.tgz out",
  "echo done",
].join("\n");
const DESCRIPTION = "Fetch the marmot pages and pack them";
/** Too long for one line of the card. */
const LONG_DESCRIPTION =
  "Fetch every page of the published manual, check that each one arrived with something in it, " +
  "and pack the lot into an archive that the release script can attach to the announcement";
const ONE_LINER = 'cd out; for page in quokka install; do test -s "$page.html" || echo "$page"; done; ls -la';
const SET_OUT = [
  "cd out",
  "for page in quokka install; do",
  '  test -s "$page.html" || echo "$page"',
  "done",
  "ls -la",
].join("\n");

interface Reading {
  on: boolean;
  commandShown: boolean;
  /** `null` when the call has no description element. */
  descriptionShown: boolean | null;
  /** Both header elements are the ones that were marked. */
  sameNodes: boolean;
  header: number;
  nameShown: boolean;
  countShown: boolean;
  /** The description's face is the body's, and no line of it is cut. */
  descriptionSans: boolean;
  descriptionCut: boolean;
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
    const description = block.querySelector('[data-slot="bash-tool-block-description"]');
    const shown = (el) => getComputedStyle(el).display !== "none";
    return {
      on: document.documentElement.hasAttribute("data-describe-commands"),
      commandShown: shown(command),
      descriptionShown: description === null ? null : shown(description),
      sameNodes: command.__at1047 === true && (description === null || description.__at1047 === true),
      header: block.querySelector(".tool-call-header").getBoundingClientRect().height,
      nameShown: shown(block.querySelector(".tool-call-header-name")),
      countShown: Array.from(block.querySelectorAll('.tool-call-header-summary[data-counts="line"]')).some(shown),
      descriptionSans: description !== null && !/mono/i.test(getComputedStyle(description).fontFamily),
      descriptionCut: description !== null && description.scrollHeight > description.clientHeight + 1,
    };
  })()`);
}

function mark(card: BodyApp, id: string): Promise<unknown> {
  return card.evalJS(`(function () {
    const block = document.querySelector(${JSON.stringify(blockOf(id))});
    for (const slot of ["bash-tool-block-command", "bash-tool-block-description"]) {
      const el = block.querySelector('[data-slot="' + slot + '"]');
      if (el !== null) el.__at1047 = true;
    }
    return true;
  })()`);
}

/** The header slots Find has painted a match in, in highlight order. */
const PAINTED = `(function () {
  const slots = [];
  for (const name of ["transcript-find-match", "transcript-find-active"]) {
    const hl = CSS.highlights.get(name);
    if (!hl) continue;
    for (const range of hl) {
      const el = range.startContainer.parentElement;
      const slot = el === null ? null : el.closest('[data-slot^="bash-tool-block-"]');
      slots.push(slot === null ? "elsewhere" : slot.getAttribute("data-slot"));
    }
  }
  return slots.join(",");
})()`;

async function flip(card: BodyApp, on: boolean): Promise<void> {
  // The page answers with a plain value; the wait below is what reads the result.
  await card.evalJS(`(function () {
    fetch("/api/defaults/dev.tugapp.transcript/describe_commands", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "bool", value: ${on} }),
    });
    return true;
  })()`);
  await card.waitForCondition<boolean>(
    `document.documentElement.hasAttribute("data-describe-commands") === ${on}`,
    { timeoutMs: 10_000 },
  );
}

describe.skipIf(!SHOULD_RUN)("AT1047: a described Bash call's header says it in plain words", () => {
  test(
    "the switch shows the description whole in the command's place, and Find reads what shows",
    async () => {
      const app = await launchTugApp({ testName: "at1047-described-command-header" });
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
        const described = await run({ command: COMMAND, description: DESCRIPTION });
        const bare = await run({ command: COMMAND.replace("marmot", "intro") });
        const long = await run({ command: ONE_LINER, description: LONG_DESCRIPTION });

        // ── Off: both headers show the command, a few lines of it ────────
        const offDescribed = await read(card, described);
        const offBare = await read(card, bare);
        expect(offDescribed.on).toBe(false);
        expect(offDescribed.commandShown).toBe(true);
        expect(offDescribed.descriptionShown, "off, the description is not shown").toBe(false);
        expect(offBare.descriptionShown).toBeNull();
        expect(offDescribed.nameShown, "off, the header names its tool").toBe(true);
        expect(offDescribed.countShown, "off, the header counts what was printed").toBe(true);
        expect(offDescribed.header).toBe(offBare.header);
        await mark(card, described);
        await mark(card, bare);

        // ── On: the description stands in the command's place, one line ──
        await flip(card, true);
        const onDescribed = await read(card, described);
        const onBare = await read(card, bare);
        expect(onDescribed.descriptionShown, "on, the header says what the call is for").toBe(true);
        expect(onDescribed.commandShown, "on, a described call's command is in its well").toBe(false);
        expect(onBare.commandShown, "a call with no description keeps its command").toBe(true);
        expect(onDescribed.header, "one line is shorter than the clamped command").toBeLessThan(offDescribed.header);
        expect(onBare.header, "described or not, the header is the same one line").toBe(onDescribed.header);
        expect(onDescribed.sameNodes, "the switch remounted nothing").toBe(true);
        expect(onBare.sameNodes).toBe(true);
        for (const reading of [onDescribed, onBare]) {
          expect(reading.nameShown, "on, no name stands before the line").toBe(false);
          expect(reading.countShown, "on, no count of lines stands after it").toBe(false);
        }
        expect(onDescribed.descriptionSans, "a description is prose, in the prose face").toBe(true);
        const onLong = await read(card, long);
        expect(onLong.header, "a long description wraps").toBeGreaterThan(onDescribed.header + 10);
        expect(onLong.descriptionCut, "and none of it is cut").toBe(false);

        // ── A call named before its input arrives does not change height ──
        const pending = `${SID}-pending`;
        const pendingUse = (input: Record<string, unknown>): Promise<unknown> =>
          frame(app, {
            type: "tool_use",
            msg_id: `${SID}-mp`,
            tool_use_id: pending,
            tool_name: "Bash",
            input,
            seq: 90,
          });
        const inPending = (selector: string): string =>
          `document.querySelector(${JSON.stringify(`${blockOf(pending)} ${selector}`)})`;
        const headerHeight = `${inPending(".tool-call-header")}.getBoundingClientRect().height`;
        await pendingUse({});
        await card.waitForCondition<boolean>(`${inPending(".tool-call-header")} !== null`, { timeoutMs: 10_000 });
        expect(
          await card.evalJS<boolean>(`${inPending('[data-slot="bash-tool-block-command"]')} === null`),
          "the call has only its name",
        ).toBe(true);
        const named = await card.evalJS<number>(headerHeight);
        await pendingUse({ command: "ls", description: "List the files" });
        await card.waitForCondition<boolean>(
          `${inPending('[data-slot="bash-tool-block-description"]')} !== null`,
          { timeoutMs: 10_000 },
        );
        expect(await card.evalJS<number>(headerHeight), "the description arrives without a hop").toBe(named);
        await frame(app, { type: "tool_result", tool_use_id: pending, is_error: false, output: "ok\n" });

        // ── Find counts the text that shows, and never both ──────────────
        await openFindBar(app);
        await app.nativeType("marmot");
        await card.waitForCondition<boolean>(`${PAINTED} === "bash-tool-block-description"`, {
          timeoutMs: 15_000,
        });
        expect(await readChip(app)).toBe("1 of 1");

        await flip(card, false);
        await card.waitForCondition<boolean>(`${PAINTED} === "bash-tool-block-command"`, {
          timeoutMs: 15_000,
        });
        expect(await readChip(app)).toBe("1 of 1");
        const back = await read(card, described);
        expect(back.commandShown).toBe(true);
        expect(back.descriptionShown).toBe(false);
        expect(back.sameNodes).toBe(true);

        // ── The well sets a one-line script out, and Find keeps its place ─
        await app.nativeKey("a", ["cmd"]);
        await app.nativeType("quokka");
        await flip(card, true);
        await card.click(`${blockOf(long)} [data-slot="tool-block-well-toggle"]`);
        const well = `document.querySelector(${JSON.stringify(`${blockOf(long)} [data-slot="bash-tool-block-command-well"]`)})`;
        await card.waitForCondition<boolean>(`${well} !== null && ${well}.querySelector('[class*="tug-syn-"]') !== null`, {
          timeoutMs: 10_000,
        });
        expect(await card.evalJS<string>(`${well}.textContent`), "a statement a line").toBe(SET_OUT);
        expect(await card.evalJS<number>(`${well}.querySelectorAll(".bash-command-well-number").length`)).toBe(5);
        await card.waitForCondition<boolean>(`${PAINTED} === "bash-tool-block-command-well"`, {
          timeoutMs: 15_000,
        });
        expect(await readChip(app)).toBe("1 of 1");
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
