/**
 * at0560-run-brief-other-project.test.ts — `Open in New Session` on a
 * transcript `/arc` line whose brief lies in another project's checkout
 * names that project and opens the new card on it, not on the project of the
 * card the line was read in.
 *
 * The report it answers: a Meerkat session writes a brief into Arthur and
 * prints `/arc fix-sync @<arthur>/briefs/fix-sync-brief.md`; Open in New
 * Session used to open the card on Meerkat, where the arc was refused. The
 * command's `@` argument is the evidence: the menu reads its checkout and
 * offers the session in each project by name, Arthur's first.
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
  SHOULD_RUN,
  SPAN,
  TEST_TIMEOUT_MS,
  pickMenuItem,
  seedCardWithCommandLine,
} from "./run-brief-fixture";

let root = "";
let meerkat = "";
let arthur = "";
let brief = "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  root = realpathSync(mkdtempSync(join(tmpdir(), "at0560-other-project-")));
  meerkat = join(root, "meerkat");
  arthur = join(root, "arthur");
  mkdirSync(join(meerkat, ".git"), { recursive: true });
  mkdirSync(join(arthur, ".git"), { recursive: true });
  mkdirSync(join(arthur, "briefs"), { recursive: true });
  brief = join(arthur, "briefs", "fix-sync-brief.md");
  writeFileSync(brief, "# Fix the sync drift\n");
});
afterAll(() => {
  if (root !== "") rmSync(root, { recursive: true, force: true });
});

const ROWS = `JSON.stringify(Array.from(document.querySelectorAll('[data-item-action="open-in-new-session"]')).map((el) => (el.textContent || '').trim()))`;

describe.skipIf(!SHOULD_RUN)("AT0560: a brief in another project opens there", () => {
  test(
    "the menu names both projects, Arthur's first, and the new card opens on Arthur",
    async () => {
      const line = `/${CMD} fix-sync @${brief}`;
      const app = await seedCardWithCommandLine(meerkat, "at0560-run-brief-other-project", line);
      try {
        // The path inside the line is a file reference of its own, and it
        // fills the middle of the line, so the right-click lands on the
        // command's name at the line's start.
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
        const rows = JSON.parse(await app.body("A").evalJS<string>(ROWS)) as string[];
        expect(rows).toEqual(["Open in New Session in arthur", "Open in New Session in meerkat"]);

        // The first row is the command's own project.
        await pickMenuItem(app, "open-in-new-session");

        // card-dom: shell — the deck's cards, by their placeholders' ids.
        const CARD_IDS = `JSON.stringify(Array.from(document.querySelectorAll('[data-card-id]')).map((el) => el.getAttribute('data-card-id')))`;
        await app.waitForCondition<boolean>(`JSON.parse(${CARD_IDS}).length > 1`, { timeoutMs: 15_000 });
        const fresh = (JSON.parse(await app.evalJS<string>(CARD_IDS)) as string[]).find(
          (id) => id !== "A",
        ) as string;
        const theirs = await waitForBodyReady(app, fresh);

        // The new card is bound on Arthur. The binding is the shell's to
        // read; the composer holding the command is the sign it has landed.
        const composer = `[data-card-id=${JSON.stringify(fresh)}] [data-slot="tug-text-editor"] .cm-content`;
        await theirs.waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(composer)})?.textContent || '').indexOf('fix-sync') !== -1`,
          { timeoutMs: 15_000 },
        );
        const projectDir = await app.evalJS<string>(
          `window.__tug.cardLineFacts(${JSON.stringify(fresh)}).projectDir`,
        );
        expect(projectDir.endsWith("/arthur"), `bound on ${projectDir}`).toBe(true);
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
