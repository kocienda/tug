/**
 * commit-ref-block.ts — the trailing block that tells the model which
 * repository a commit of another project belongs to.
 *
 * A commit atom reaches the model as `` `@<sha>` ``, which is enough for a
 * commit of the session's own project: `git show` there finds it. One of
 * another project is a hash that repository does not have, so the message
 * carries one trailing block naming the directory to read it in.
 *
 * ```text
 * <!-- tug:commit-refs -->
 * Commits in this message that belong to another project than this session's (read one with the command shown):
 * - @63de5762a1b2 — project /Users/k/src/arthur — read: git -C /Users/k/src/arthur show 63de5762a1b2
 * ```
 *
 * The other reference blocks' shape (`arc-ref-block.ts`) without their
 * verdicts: an atom records its repository only when the commit was found
 * there, so there is nothing left to settle. Stripped on the way back in,
 * `null` for no entries, and a forgiving line-based parse. Pure, with no
 * imports.
 *
 * @module lib/commit-ref-block
 */

/** The HTML comment that opens the block — the marker every reader keys on. */
export const COMMIT_REFS_MARKER = "<!-- tug:commit-refs -->";

/** The instruction line, directly under the marker. */
const COMMIT_REFS_HEADING =
  "Commits in this message that belong to another project than this session's (read one with the command shown):";

/** One commit's row in the block, and what a parsed line recovers. */
export interface CommitRefEntry {
  /** The sha as the atom carries it, short or full — the marker's spelling. */
  value: string;
  /** The repository the commit belongs to. */
  projectDir: string;
}

/** Whether a text block IS the commit reference block. */
export function isCommitRefBlock(text: string): boolean {
  return text.startsWith(COMMIT_REFS_MARKER);
}

/** A directory as one shell word, quoted only when it needs to be. */
function shellWord(dir: string): string {
  return /^[\w@%+=:,./~-]+$/.test(dir) ? dir : `'${dir.replace(/'/g, "'\\''")}'`;
}

/**
 * Build the block for a message's commits of other projects, or `null` when
 * there are none, so a message that names only its own project's commits is
 * the message it always was.
 */
export function buildCommitRefBlock(entries: readonly CommitRefEntry[]): string | null {
  if (entries.length === 0) return null;
  const lines = entries.map(
    ({ value, projectDir }) =>
      `- @${value} — project ${projectDir} — read: git -C ${shellWord(projectDir)} show ${value}`,
  );
  return [COMMIT_REFS_MARKER, COMMIT_REFS_HEADING, ...lines].join("\n");
}

const REF_LINE_RE = /^- @(\S+) — project (.+?) — read: git /;

/**
 * Parse the repositories out of a block. Line-based and forgiving: a line this
 * reader does not recognise is skipped, never a reason to refuse the message.
 */
export function parseCommitRefBlock(text: string): CommitRefEntry[] {
  if (!isCommitRefBlock(text)) return [];
  const out: CommitRefEntry[] = [];
  for (const line of text.split("\n")) {
    const m = REF_LINE_RE.exec(line);
    if (m !== null) out.push({ value: m[1], projectDir: m[2] });
  }
  return out;
}
