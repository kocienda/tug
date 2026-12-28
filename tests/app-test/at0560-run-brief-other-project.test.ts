/**
 * at0560-run-brief-other-project.test.ts — `Open in New Session` on a
 * transcript `/arc` line whose brief lies in another project's checkout
 * names that project, opens the new card on it, and is the only run offered.
 *
 * The report it answers: a Meerkat session writes a brief into Arthur and
 * prints `/arc fix-sync @<arthur>/briefs/fix-sync-brief.md`; Open in New
 * Session used to open the card on Meerkat, where the arc was refused. The
 * command's `@` argument is the evidence: the menu reads its checkout and
 * offers the session in Arthur, by name.
 *
 * It offers nothing in Meerkat, neither Run in This Session nor a new session
 * there, because an arc opened from Meerkat on Arthur's brief is made in
 * Meerkat's repository. The second test holds the checkout lookup back, so
 * the menu is built before the answer and still offers Run in This Session,
 * and proves that the pick opens the card on Arthur and sends nothing here.
 *
 * Two side-by-side projects, each a directory with a `.git` entry, which is
 * all the checkout lookup reads; no git runs.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugdeck/src/lib/command-project.ts
 * @covers tugdeck/src/lib/annotator/registry.ts
 * @covers tugdeck/src/lib/annotator/annotate-content.ts
 * @covers tugdeck/src/components/tugways/use-annotation-menu.tsx
 * @covers tugrust/crates/tugcast/src/fs_stat.rs
 * @family at0560-run-brief
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { waitForBodyReady } from "./_harness/card-reach";
import {
  CMD,
  PROMPT_INPUT,
  SHOULD_RUN,
  SPAN,
  TEST_TIMEOUT_MS,
  pickMenuItem,
  seedCardWithCommandLine,
} from "./run-brief-fixture";

let root = "";
let meerkat = "";
let arthur = "";
let line = "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  root = realpathSync(mkdtempSync(join(tmpdir(), "at0560-other-project-")));
  meerkat = join(root, "meerkat");
  arthur = join(root, "arthur");
  mkdirSync(join(meerkat, ".git"), { recursive: true });
  mkdirSync(join(arthur, ".git"), { recursive: true });
  mkdirSync(join(arthur, "briefs"), { recursive: true });
  const brief = join(arthur, "briefs", "fix-sync-brief.md");
  writeFileSync(brief, "# Fix the sync drift\n");
  line = `/${CMD} fix-sync @${brief}`;
});
afterAll(() => {
  if (root !== "") rmSync(root, { recursive: true, force: true });
});

type App = Awaited<ReturnType<typeof seedCardWithCommandLine>>;

/** The run rows the open menu holds, by label, in order. */
const ROWS = `JSON.stringify(Array.from(document.querySelectorAll('[data-item-action="run-command-here"], [data-item-action="open-in-new-session"]')).map((el) => (el.textContent || '').trim()))`;

/** Right-click the command and read the run rows its menu offers. */
async function openMenuRows(app: App): Promise<string[]> {
  // The path inside the line is a file reference of its own, and it fills the
  // middle of the line, so the right-click lands on the command's name at the
  // line's start.
  const point = await app.body("A").evalJS<{ x: number; y: number } | null>(
    `(() => {
      const el = document.querySelector(${JSON.stringify(SPAN)});
      if (el === null) return null;
      el.scrollIntoView({ block: "center" });
      const r = el.getClientRects()[0];
      return { x: Math.round(r.left + 8), y: Math.round(r.top + r.height / 2) };
    })()`,
  );
  expect(point).not.toBeNull();
  await app.body("A").nativeRightClick(point as { x: number; y: number });
  await app.body("A").waitForCondition<boolean>(
    `document.querySelector('[data-item-action="copy-command"]') !== null`,
    { timeoutMs: 6000 },
  );
  return JSON.parse(await app.body("A").evalJS<string>(ROWS)) as string[];
}

/** Wait for the second card, holding the command unsent, and read its project. */
async function newCardProject(app: App): Promise<string> {
  // card-dom: shell — the deck's cards, by their placeholders' ids.
  const CARD_IDS = `JSON.stringify(Array.from(document.querySelectorAll('[data-card-id]')).map((el) => el.getAttribute('data-card-id')))`;
  await app.waitForCondition<boolean>(`JSON.parse(${CARD_IDS}).length > 1`, { timeoutMs: 15_000 });
  const fresh = (JSON.parse(await app.evalJS<string>(CARD_IDS)) as string[]).find(
    (id) => id !== "A",
  ) as string;
  const theirs = await waitForBodyReady(app, fresh);
  // The binding is the shell's to read; the composer holding the command is
  // the sign it has landed.
  const composer = `[data-card-id=${JSON.stringify(fresh)}] [data-slot="tug-text-editor"] .cm-content`;
  await theirs.waitForCondition<boolean>(
    `(document.querySelector(${JSON.stringify(composer)})?.textContent || '').indexOf('fix-sync') !== -1`,
    { timeoutMs: 15_000 },
  );
  return app.evalJS<string>(`window.__tug.cardLineFacts(${JSON.stringify(fresh)}).projectDir`);
}

/** Run a case, saying its verdict and leaving the app's log on a failure. */
async function verdict(app: App, body: () => Promise<void>): Promise<void> {
  try {
    await body();
    process.stdout.write("VERDICT: PASS\n");
  } catch (err) {
    process.stdout.write("VERDICT: FAIL\n");
    const tail = app.tailLog(200);
    if (tail !== "") process.stderr.write(`\n[at0560] log tail:\n${tail}\n`);
    throw err;
  } finally {
    await app.close();
  }
}

/** Hold every path lookup card A makes until `window.__releaseStat()`. */
const HOLD_STAT = `(() => {
  const real = window.fetch.bind(window);
  const held = new Promise((resolve) => { window.__releaseStat = resolve; });
  window.fetch = (input, init) =>
    String(input).includes('/api/fs/stat')
      ? held.then(() => real(input, init))
      : real(input, init);
  return true;
})()`;

describe.skipIf(!SHOULD_RUN)("AT0560: a brief in another project opens there", () => {
  test(
    "the menu offers a new session in Arthur and no other run, and the new card opens on Arthur",
    async () => {
      const app = await seedCardWithCommandLine(meerkat, "at0560-run-brief-other-project", line);
      await verdict(app, async () => {
        expect(await openMenuRows(app)).toEqual(["Open in New Session in arthur"]);
        await pickMenuItem(app, "open-in-new-session");
        const projectDir = await newCardProject(app);
        expect(projectDir.endsWith("/arthur"), `bound on ${projectDir}`).toBe(true);
      });
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "Run in This Session, picked before the lookup answers, opens on Arthur and sends nothing here",
    async () => {
      const app = await seedCardWithCommandLine(
        meerkat,
        "at0560-run-brief-other-project-early",
        line,
        async (seeded) => {
          await seeded.body("A").evalJS<boolean>(HOLD_STAT);
        },
      );
      await verdict(app, async () => {
        // The rows of a menu that knows of no other project: the lookup is out.
        expect(await openMenuRows(app)).toEqual(["Run in This Session", "Open in New Session"]);
        await pickMenuItem(app, "run-command-here");
        await app.body("A").evalJS<boolean>(`(window.__releaseStat(), true)`);

        const projectDir = await newCardProject(app);
        expect(projectDir.endsWith("/arthur"), `bound on ${projectDir}`).toBe(true);
        // Card A holds the one turn it was seeded with, and no draft.
        const here = await app.body("A").evalJS<{ turns: number; draft: string }>(
          `({
            turns: document.querySelectorAll('[data-card-id="A"] [data-testid="session-card-transcript-user-body"]').length,
            draft: document.querySelector(${JSON.stringify(PROMPT_INPUT)})?.textContent || '',
          })`,
        );
        expect(here.turns).toBe(1);
        expect(here.draft).not.toContain("fix-sync");
      });
    },
    TEST_TIMEOUT_MS,
  );
});
