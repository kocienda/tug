/**
 * at1059-changed-row-names-open-files.test.ts — a file named in the line of a
 * Changed row is a reference to it.
 *
 * Two files are edited, one by an Edit and one by a `tugtool file edit`, so the
 * place of each change is read from a different record: the call's patch, and
 * the diff the command printed. On each name:
 *
 *   1. **Under the pointer** it takes the link's own ink and underline. The
 *      hover is `:hover`, which only a trusted mouse event reaches, so it is
 *      read through a held press whose release is the click.
 *   2. **The click** opens the file with the caret on the first changed line,
 *      and leaves the row as it was.
 *
 * @covers tugdeck/src/components/tugways/cards/transcript-row-words.tsx
 * @covers tugdeck/src/components/tugways/cards/transcript-row-head.tsx
 * @covers tugdeck/src/lib/transcript-rows/file-mentions.ts
 * @covers tugdeck/src/lib/transcript-rows/head-text.ts
 * @covers tugdeck/src/lib/diff/edit-diff.ts
 * @covers tugdeck/src/components/tugways/tug-atom-ref.tsx
 * @covers tugdeck/styles/tug-annotation.css
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { launchTugApp, note } from "./_harness";
import { waitForBodyReady } from "./_harness/card-reach";
import { sessionDeckShape, standUpSession } from "./find-probes";
import { GROUPING, HEAD, setSwitches, Teller, type Turn } from "./grouped-turn-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

/** Far enough down that neither line is on screen in a file opened at its top. */
const PARSER_LINE = 140;
const LEXER_LINE = 90;
const textOf = (name: string): string =>
  `${Array.from({ length: 200 }, (_, at) => `// ${name} line ${at + 1}`).join("\n")}\n`;

let dir = "";
beforeAll(() => {
  if (!SHOULD_RUN) return;
  dir = realpathSync(mkdtempSync(join(tmpdir(), "at1059-")));
  writeFileSync(join(dir, "parser.ts"), textOf("parser"));
  writeFileSync(join(dir, "lexer.ts"), textOf("lexer"));
});
afterAll(() => {
  if (dir !== "") rmSync(dir, { recursive: true, force: true });
});

function turn(): Turn {
  const parser = join(dir, "parser.ts");
  const receipt = { ops: [{ op: "modified", path: join(dir, "lexer.ts") }] };
  return {
    id: "t1",
    prompt: "Fix the comma",
    steps: [
      {
        id: "t1-edit",
        tool: "Edit",
        input: { file_path: parser, old_string: "was", new_string: `// parser line ${PARSER_LINE}` },
        output: `The file ${parser} has been updated.`,
        structured: {
          filePath: parser,
          structuredPatch: [
            {
              oldStart: PARSER_LINE - 1,
              oldLines: 2,
              newStart: PARSER_LINE - 1,
              newLines: 2,
              lines: [` // parser line ${PARSER_LINE - 1}`, "-was", `+// parser line ${PARSER_LINE}`],
            },
          ],
        },
      },
      {
        id: "t1-shell",
        tool: "Bash",
        input: { command: "tugtool file edit fix.edit" },
        output: [
          "--- a/lexer.ts",
          "+++ b/lexer.ts",
          `@@ -${LEXER_LINE - 1},2 +${LEXER_LINE - 1},2 @@`,
          ` // lexer line ${LEXER_LINE - 1}`,
          "-was",
          `+// lexer line ${LEXER_LINE}`,
          `TUG-FILE-RECEIPT: ${JSON.stringify(receipt)}`,
        ].join("\n"),
      },
      { say: "The comma is kept." },
    ],
  };
}

/** The deck's Text cards, oldest first. */
const TEXT_CARDS = `window.tugdeck.diag.getDeckState().cards.filter((card) => card.componentId === "text").map((card) => card.id)`;

const mentionOf = (name: string): string => `${HEAD} [data-slot="transcript-row-file-mention"][data-path$="/${name}"]`;

describe.skipIf(!SHOULD_RUN)("AT1059: the files a Changed row names", () => {
  test(
    "light under the pointer, and open where they were changed",
    async () => {
      const app = await launchTugApp({ testName: "at1059-changed-row-names" });
      try {
        await standUpSession(app, "A", "at1059-A", sessionDeckShape(["A"], { width: 900, height: 700 }));
        const card = app.body("A");
        await setSwitches(card, GROUPING, true);
        await new Teller(app, "A", "at1059-A").live(turn());
        const line = `document.querySelector(${JSON.stringify(`${HEAD} [data-slot="transcript-row-line"]`)})`;
        await card.waitForCondition<boolean>(`${line}?.textContent === "parser.ts and lexer.ts"`, { timeoutMs: 10_000 });

        for (const [name, changed] of [["parser.ts", PARSER_LINE], ["lexer.ts", LEXER_LINE]] as const) {
          const mention = mentionOf(name);
          const face = `(function () {
            const style = getComputedStyle(document.querySelector(${JSON.stringify(mention)}));
            return { ink: style.color, line: style.textDecorationLine, rule: style.textDecorationColor };
          })()`;
          const rest = await card.evalJS<Record<string, string>>(face);
          const center = await card.evalJS<{ x: number; y: number }>(`(function () {
            const box = document.querySelector(${JSON.stringify(mention)}).getBoundingClientRect();
            return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
          })()`);
          await card.nativeDragElementWithoutRelease(mention, { selector: mention });
          const hover = await card.evalJS<Record<string, string>>(face);
          note(`at1059 ${name}`, JSON.stringify({ rest, hover }));
          expect(hover.line, `${name}: underlined under the pointer`).toContain("underline");
          expect(hover.rule, `${name}: by more than the resting rule`).not.toBe(rest.rule);
          expect(hover.ink, `${name}: in the link's ink`).not.toBe(rest.ink);

          const before = await app.evalJS<string[]>(TEXT_CARDS);
          await card.nativeMouseUp(center);
          await app.waitForCondition<boolean>(`${TEXT_CARDS}.length === ${before.length + 1}`, { timeoutMs: 10_000 });
          const opened = (await app.evalJS<string[]>(TEXT_CARDS)).find((id) => !before.includes(id))!;
          const wanted = `// ${name.replace(".ts", "")} line ${changed}`;
          await (await waitForBodyReady(app, opened)).waitForCondition<boolean>(
            `(function () {
              const node = window.getSelection()?.anchorNode;
              const at = (node instanceof Element ? node : node?.parentElement)?.closest(".cm-line");
              return at?.textContent === ${JSON.stringify(wanted)};
            })()`,
            { timeoutMs: 12_000 },
          );
          expect(await card.evalJS<number>(`document.querySelectorAll(".transcript-row-files").length`), "the row stays closed").toBe(0);
        }
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
