/**
 * at1024-commit-from-another-repo.test.ts — a commit of another project,
 * named in a transcript, opens in the project that holds it.
 *
 * The session is bound to this repository. The commit its answer names is in a
 * scratch repository that no card has open and the app was not started on; all
 * Tug knows of it is that the session once wrote a file there, which is one
 * seeded `file_events` row. From that:
 *
 *   1. The hash becomes a commit atom, and its click opens a Commit card
 *      holding that commit's own subject and file, rooted where it was found.
 *   2. Open Diff in its menu shows the change itself. A diff query used to be
 *      answered from the app's starting project whenever its root had no
 *      workspace open, which is exactly this case.
 *   3. The label names the project, in the answer and in the Thinking block,
 *      with the word "commit" or without it where the sentence said it; the
 *      hover gives the subject and the project's directory; and a copy of the
 *      sentence and Find both read the label the reader sees.
 *
 * @covers tugdeck/src/lib/annotator/annotate-content.ts
 * @covers tugdeck/src/lib/annotator/commit-resolution.ts
 * @covers tugdeck/src/lib/annotator/payloads.ts
 * @covers tugdeck/src/lib/commit-format.ts
 * @covers tugdeck/src/lib/atom-plain-text.ts
 * @covers tugdeck/src/components/tugways/tug-commit-atom.tsx
 * @covers tugdeck/src/components/tugways/cards/commit-tip-portals.tsx
 * @covers tugdeck/src/components/tugways/cards/entity-tips.tsx
 * @covers tugdeck/src/components/tugways/chrome/session-thinking-block.tsx
 * @covers tugrust/crates/tugcast/src/feeds/git/commit_search.rs
 * @covers tugrust/crates/tugcast/src/feeds/git.rs
 * @covers tugrust/crates/tugcast/src/boot/feeds.rs
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { basename, join } from "node:path";

import { launchTugApp, note, type App } from "./_harness";
import { kindBody } from "./_harness/card-reach";
import {
  CODE_OUTPUT_FEED,
  REPO_ROOT,
  SHOULD_RUN,
  SID,
  TEST_TIMEOUT_MS,
  asstText,
  menuItemPointJS,
  replayComplete,
  replayStarted,
  revealJS,
  rightClickPastGate,
  turnDone,
  userMsg,
} from "./annotation-atom-fixture";
import { makeArcScratchRepo, rmArcScratchRepo, type ArcScratchRepo } from "./arc-fixture";
import { openFindBar, sessionSelectors } from "./find-probes";
import { SESSION_CARD_SIZE_SHORT, sessionCardShape } from "./_harness/shapes";

const FILE = "tides.txt";
const LINE = "high water at four";
const PREFIX = "at1024";
/** The subject `makeArcScratchRepo` gives its one commit. */
const SUBJECT = `${PREFIX}: the scratch repository`;

const ANSWER = `[data-card-id="A"] .session-card-transcript-code-body`;
const THINKING = `[data-card-id="A"] [data-slot="session-thinking-block"]`;
const SPAN = `${ANSWER} [data-tug-annotation="commit-sha"]`;
const PILL = `${SPAN} [data-slot="tug-commit-atom"]`;

let other: ArcScratchRepo | null = null;
let sha = "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  other = makeArcScratchRepo({
    checkout: REPO_ROOT,
    prefix: PREFIX,
    files: { [FILE]: `${LINE}\n` },
  });
  sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: other.repo }).toString().trim();
});
afterAll(() => rmArcScratchRepo(other));

/** What the turn thinks, and what it answers: a bare hash, and one after the word. */
const thought = () => `The server predates \`${sha.slice(0, 10)}\`, so wait.`;
const answer = () =>
  `The tide table landed as \`${sha.slice(0, 10)}\`, and commit \`${sha.slice(0, 10)}\` is the one to read.`;

/** One Session card on this repository, whose session once wrote in the other. */
async function openSession(app: App): Promise<void> {
  const repo = other!.repo;
  const ingest = (decoded: unknown) =>
    app.driveSession("A", { op: "ingestFrame", feedId: CODE_OUTPUT_FEED, decoded });
  app.seedLedger({
    file_events: [
      {
        tug_session_id: SID,
        tool_use_id: "at1024-tu-1",
        file_path: join(repo, FILE),
        tool_name: "Write",
        op: "created",
        origin: "exact",
        ambiguous: false,
        project_dir: repo,
        at: Date.now(),
      },
    ],
  });
  await app.seedDeckState({ state: sessionCardShape(SESSION_CARD_SIZE_SHORT), focusCardId: "A" });
  await app.waitForCondition<boolean>(
    `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
    { timeoutMs: 10_000 },
  );
  await app.bindSession("A", { tugSessionId: SID, projectDir: REPO_ROOT, sessionMode: "resume" });
  await ingest(replayStarted());
  await ingest(userMsg("which commit"));
  const block = { tug_session_id: SID, msg_id: "m1" };
  await ingest({ ...block, type: "content_block_start", block_index: 0, kind: "thinking" });
  await ingest({
    ...block,
    type: "thinking_text",
    block_index: 0,
    seq: 1,
    rev: 0,
    text: thought(),
    is_partial: false,
    status: "complete",
  });
  await ingest({ ...block, type: "content_block_start", block_index: 1, kind: "text" });
  await ingest({ ...asstText("m1", answer(), 2), block_index: 1 });
  await ingest(turnDone("m1"));
  await ingest(replayComplete());
  await app.body("A").waitForCondition<boolean>(
    `document.querySelector(${JSON.stringify(PILL)}) !== null`,
    { timeoutMs: 10_000 },
  );
}

describe.skipIf(!SHOULD_RUN)("at1024 — a commit from another repository", () => {
  test(
    "its click opens its record and its menu opens its diff, both from the repository that holds it",
    async () => {
      const repo = other!.repo;
      const app = await launchTugApp({ testName: "at1024-commit-from-another-repo" });
      const textOf = (slot: string) =>
        `(document.querySelector('[data-slot="${slot}"]')?.textContent || "")`;
      try {
        await openSession(app);

        // ---- 1. The click opens the commit, from the repository it is in.
        const session = app.body("A");
        const root = await session.evalJS<string | null>(
          `document.querySelector(${JSON.stringify(SPAN)}).dataset.root ?? null`,
        );
        expect(root).toBe(repo);
        await session.click(PILL);
        const record = await kindBody(app, "commit").waitForCondition<string>(
          `(() => {
             const text = ${textOf("commit-card")};
             return text.includes(${JSON.stringify(FILE)}) ? text : false;
           })()`,
          { timeoutMs: 8_000 },
        );
        note("at1024 record", record.slice(0, 200));
        const masthead = await kindBody(app, "commit").waitForCondition<string>(
          `(() => {
             const text = document.querySelector('[data-testid="commit-masthead"]')?.textContent || "";
             return text.includes(${JSON.stringify(SUBJECT)}) ? text : false;
           })()`,
          { timeoutMs: 8_000 },
        );
        expect(masthead).toContain(sha.slice(0, 8));

        // ---- The menu puts it in the prompt, and the chip there keeps the
        // repository and names it.
        await app.evalJS<null>(`(window.__tug.activateCard("A"), null)`);
        await session.evalJS<boolean>(revealJS(SPAN));
        await rightClickPastGate(app, SPAN);
        const insert = await session.waitForCondition<{ x: number; y: number }>(
          menuItemPointJS("insert-into-prompt"),
          { timeoutMs: 4_000 },
        );
        await session.nativeClick(insert);
        const chip = await session.waitForCondition<{ label: string; root: string; opens: string }>(
          `(() => {
             const img = document.querySelector('img[data-atom-type="commit"]');
             return img === null ? false : {
               label: img.alt,
               root: img.getAttribute("data-atom-commit-project-dir"),
               opens: img.dataset.root,
             };
           })()`,
          { timeoutMs: 4_000 },
        );
        note("at1024 chip", JSON.stringify(chip));
        expect(chip).toEqual({
          label: `commit:${basename(repo)}/${sha.slice(0, 8)}`,
          root: repo,
          opens: repo,
        });

        // ---- 2. The menu opens the change.
        await app.evalJS<null>(`(window.__tug.activateCard("A"), null)`);
        await session.evalJS<boolean>(revealJS(SPAN));
        await rightClickPastGate(app, SPAN);
        const point = await session.waitForCondition<{ x: number; y: number }>(
          menuItemPointJS("open-diff"),
          { timeoutMs: 4_000 },
        );
        await session.nativeClick(point);
        const diff = await kindBody(app, "diff").waitForCondition<string>(
          `(() => {
             const text = ${textOf("diff-card")};
             return text.includes(${JSON.stringify(LINE)}) || text.includes("No changes") ? text : false;
           })()`,
          { timeoutMs: 8_000 },
        );
        note("at1024 diff", diff.slice(0, 200));
        expect(diff).toContain(LINE);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "its label names the project, and the hover, a copy and Find agree with it",
    async () => {
      const repo = other!.repo;
      const named = `${basename(repo)}/${sha.slice(0, 8)}`;
      const app = await launchTugApp({ testName: "at1024-commit-label" });
      const session = app.body("A");
      const labels = (within: string) =>
        session.evalJS<string[]>(
          `Array.from(document.querySelectorAll(${JSON.stringify(`${within} [data-slot="tug-commit-atom"]`)}))
             .map((el) => (el.textContent || "").trim())`,
        );
      try {
        await openSession(app);
        await session
          .waitForCondition<boolean>(
            `document.querySelector(${JSON.stringify(`${THINKING} [data-slot="tug-commit-atom"]`)}) !== null`,
            { timeoutMs: 6_000 },
          )
          .catch(async () => {
            const html = await session.evalJS<string>(
              `(document.querySelector(${JSON.stringify(THINKING)})?.outerHTML
                 || "no Thinking block in " + document.querySelector('[data-card-id="A"] .session-card-transcript-assistant-turn')?.outerHTML)`,
            );
            throw new Error(`no commit pill in the Thinking block: ${html.slice(0, 3000)}`);
          });

        // ---- The label.
        const shown = { answer: await labels(ANSWER), thinking: await labels(THINKING) };
        note("at1024 labels", JSON.stringify(shown));
        expect(shown.answer).toEqual([`commit:${named}`, named]);
        expect(shown.thinking).toEqual([`commit:${named}`]);

        // ---- The hover, over each.
        for (const within of [THINKING, ANSWER]) {
          const pill = `${within} [data-slot="tug-commit-atom"]`;
          await session.evalJS<null>(
            `(() => {
               const pill = document.querySelector(${JSON.stringify(pill)});
               pill.dispatchEvent(new PointerEvent("pointerenter", { bubbles: false }));
               pill.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
               return null;
             })()`,
          );
          const bubble = await session.waitForCondition<string>(
            `(() => {
               const id = document.querySelector(${JSON.stringify(pill)}).getAttribute("aria-describedby");
               const tip = id === null ? null : document.getElementById(id);
               return tip === null ? false : (tip.textContent || false);
             })()`,
            { timeoutMs: 4_000 },
          );
          note("at1024 hover", bubble);
          expect(bubble).toContain(SUBJECT);
          expect(bubble).toContain(repo);
          await session.evalJS<null>(
            `(document.querySelector(${JSON.stringify(pill)})
               .dispatchEvent(new PointerEvent("pointerout", { bubbles: true })), null)`,
          );
        }

        // ---- A plain copy of the sentence.
        Bun.spawnSync(["pbcopy"], { stdin: Buffer.from("at1024-nothing-copied") });
        await session.evalJS<null>(
          `(() => {
             const range = document.createRange();
             range.selectNodeContents(document.querySelector(${JSON.stringify(SPAN)}).closest("p"));
             const selection = window.getSelection();
             selection.removeAllRanges();
             selection.addRange(range);
             return null;
           })()`,
        );
        await app.nativeKey("c", ["cmd"]);
        await new Promise((r) => setTimeout(r, 600));
        const copied = Bun.spawnSync(["pbpaste"]).stdout.toString();
        note("at1024 copied", copied);
        expect(copied).toContain(`landed as commit:${named}, and`);

        // ---- Find, by the characters only the label has.
        await openFindBar(app, "A");
        await app.nativeType(named);
        const chip = sessionSelectors("A").chip;
        const count = await session
          .waitForCondition<string>(
            `(() => {
               const text = (document.querySelector(${JSON.stringify(chip)})?.textContent || "").trim();
               return text.endsWith("of 3") ? text : false;
             })()`,
            { timeoutMs: 5_000 },
          )
          .catch(() =>
            session.evalJS<string>(
              `(document.querySelector(${JSON.stringify(chip)})?.textContent || "").trim()`,
            ),
          );
        note("at1024 find", count);
        expect(count).toMatch(/of 3$/);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
