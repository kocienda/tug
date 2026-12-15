/**
 * library-docs-stamp — record that a showcase page's prose has been read
 * against its primitive's census entry.
 *
 *     bun run scripts/library-docs-stamp.ts <primitive>
 *
 * The run prints what changed in the primitive's census entry since the page
 * was last stamped, when it can read that back, then writes the entry's
 * current `censusEntryHash` as the stamp line of the page's `page.md` and
 * regenerates the page's document, since the stamp is part of the document's
 * inputs: a re-stamp never leaves the page stale. Running it is the recorded
 * act of review, so read the prose against the change it prints before you
 * run it, or run it, read, and edit the prose after.
 *
 * What changed is read from git: the newest commit whose `page.md` carries the
 * old stamp holds the census snapshot (`tugdeck/scripts/component-surface.md`)
 * the old stamp was taken beside, and its block for the primitive is compared
 * with the block the census writes now, caller counts aside. A stamp no commit
 * carries, or a checkout without git, prints that the change cannot be shown.
 *
 * `just library-docs-stamp <primitive>` runs it from the repo root.
 *
 * @module scripts/library-docs-stamp
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { gather } from "./component-audit-gather";
import { blocksOf, censusEntryHash, renderPrimitive, SURFACE_FILE, withoutCallerCounts } from "./component-census";
import { PAGES_DIR, primitiveFor, readStamp, stampPage } from "./library-docs";
import { pageIds, run as generate } from "./library-docs-generate";

/**
 * The lines that separate two snapshot blocks of one primitive: each line of
 * `before` that `after` does not hold, as `- <line>`, then each line of
 * `after` that `before` does not hold, as `+ <line>`. Empty when they hold the
 * same lines.
 */
export function blockChange(before: string, after: string): string[] {
  const a = before.split("\n").filter((l) => l.trim() !== "");
  const b = after.split("\n").filter((l) => l.trim() !== "");
  const inA = new Set(a);
  const inB = new Set(b);
  return [...a.filter((l) => !inB.has(l)).map((l) => `- ${l}`), ...b.filter((l) => !inA.has(l)).map((l) => `+ ${l}`)];
}

/** Run git in `repo`; its stdout, or `null` when it fails. */
function git(repo: string, args: string[]): string | null {
  const out = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  return out.status === 0 ? out.stdout : null;
}

/**
 * The census snapshot the stamp `hash` on `pageFile` was taken beside: the
 * snapshot at the newest commit whose `pageFile` carries the stamp, with that
 * commit. `null` when no commit carries it or git cannot be read.
 */
export function stampedSnapshot(repo: string, pageFile: string, hash: string): { commit: string; snapshot: string } | null {
  const commits = git(repo, ["log", "--format=%H", `-S${hash}`, "--", pageFile]);
  if (commits === null) return null;
  for (const commit of commits.split("\n").filter((c) => c !== "")) {
    const page = git(repo, ["show", `${commit}:${pageFile}`]);
    if (page === null || readStamp(page) !== hash) continue;
    const snapshot = git(repo, ["show", `${commit}:tugdeck/${SURFACE_FILE}`]);
    return snapshot === null ? null : { commit, snapshot };
  }
  return null;
}

/** Re-stamp the page of the one primitive in `argv`: the exit code and the lines to print. */
export function stamp(repo: string, argv: string[]): { code: number; lines: string[] } {
  if (argv.length !== 1) {
    return { code: 1, lines: [`library-docs-stamp: takes one primitive id, not ${argv.length}`] };
  }
  const id = argv[0];
  if (!pageIds(repo).includes(id)) {
    return { code: 1, lines: [`library-docs-stamp: no page source for ${id} (expected ${PAGES_DIR}/${id}/)`] };
  }
  const entry = primitiveFor(id, gather(repo, new Set()).primitives);
  if (entry === null) {
    return { code: 1, lines: [`library-docs-stamp: no primitive in the census is named \`${id}\``] };
  }
  const pageFile = `${PAGES_DIR}/${id}/page.md`;
  const full = path.join(repo, pageFile);
  if (!fs.existsSync(full)) return { code: 1, lines: [`library-docs-stamp: ${pageFile} is missing`] };

  const text = fs.readFileSync(full, "utf8");
  const old = readStamp(text);
  const current = censusEntryHash(entry);
  const lines: string[] = [];
  if (old === current) {
    lines.push(`current ${pageFile}: already stamped with ${id}'s census entry`);
  } else {
    if (old === null) {
      lines.push(`${pageFile} was never stamped; read the whole of its prose against ${id}'s census entry`);
    } else {
      const was = stampedSnapshot(repo, pageFile, old);
      const before = was === null ? undefined : blocksOf(withoutCallerCounts(was.snapshot)).get(id);
      if (was === null || before === undefined) {
        lines.push(`${id}'s census entry changed since ${old}; the stamped entry cannot be read back, so read the prose against the whole entry`);
      } else {
        const change = blockChange(before, withoutCallerCounts(renderPrimitive(entry)).trimEnd());
        lines.push(`${id}'s census entry since the stamp (census snapshot at ${was.commit.slice(0, 9)}):`);
        if (change.length === 0) lines.push("  (no change the snapshot shows: the entry's path or a type's declaring file moved)");
        else lines.push(...change.map((l) => `  ${l}`));
      }
    }
    fs.writeFileSync(full, stampPage(text, current));
    lines.push(`stamped ${pageFile} with ${current}`);
  }

  const out = generate(repo, [id]);
  return { code: out.code, lines: [...lines, ...out.lines] };
}

if (import.meta.main) {
  const repo = path.resolve(import.meta.dir, "../..");
  const { code, lines } = stamp(repo, process.argv.slice(2));
  // Synchronous, so every line reaches a pipe before the exit.
  fs.writeSync(code === 0 ? 1 : 2, lines.join("\n") + "\n");
  process.exit(code);
}
