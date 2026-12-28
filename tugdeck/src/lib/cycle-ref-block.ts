/**
 * cycle-ref-block.ts — the trailing block that tells the model what each
 * cycle reference in a message actually names.
 *
 * A cycle atom reaches the model as `` `@cycle:<id>` ``. The id is unique on
 * the machine, but the store that holds it lives in one checkout's state
 * directory, and an id says nothing a reader can take in, so the block says
 * the cycle's name, which checkout owns it, how much of it has landed, whether
 * it is open, finished, closed or shelved, and whether it can be read from here. How
 * much has landed counts the arcs alone; the open questions, the items
 * checked and the stubs are counted beside it, as `cycle show` heads them.
 *
 * ```text
 * <!-- tug:cycle-refs -->
 * Cycle references in this message (read one with the command shown; do not guess at what a reference means):
 * - @cycle:3f9a1c2e — name "Finished work", project /Users/k/src/tug, 2 of 3 landed, closed, verdict: here — read: tugtool cycle show 3f9a1c2e
 * - @cycle:bbf92d4d — name "Library", project /Users/k/src/tug, 3 of 3 landed, 1 open question, 3/7 checked, 14 stubs, open, verdict: here — read: tugtool cycle show bbf92d4d
 * - @cycle:00ff00ff — verdict: absent — this cycle is not on this machine
 * - @cycle:12ab34cd — name "Search", verdict: unverified — check: tugtool cycle show 12ab34cd
 * ```
 *
 * The name is written as a JSON string so a name holding a comma or a quote
 * still parses back. The sketch block's shape (`sketch-ref-block.ts`):
 * stripped on the way back in, `null` for no entries, every verdict said out
 * loud, and a forgiving line-based parse. Pure, with no imports.
 *
 * @module lib/cycle-ref-block
 */

import { cycleBesideWords } from "@/lib/cycle-count-words";

/** The HTML comment that opens the block — the marker every reader keys on. */
export const CYCLE_REFS_MARKER = "<!-- tug:cycle-refs -->";

/** The instruction line, directly under the marker. */
const CYCLE_REFS_HEADING =
  "Cycle references in this message (read one with the command shown; do not guess at what a reference means):";

/** What the client knows about one reference at the moment it is sent. */
export type CycleRefVerdict = "here" | "elsewhere" | "absent" | "unverified";

/** Where a cycle stands, as its reference line says it. */
export type CycleRefStateWord = "open" | "finished" | "closed" | "shelved";

/** One reference's row in the block. */
export interface CycleRefEntry {
  /** The cycle id — the atom's value and the marker's spelling. */
  value: string;
  verdict: CycleRefVerdict;
  /** The cycle's name, what a reader knows it by. */
  name?: string;
  /** The checkout whose store holds the cycle. */
  projectDir?: string;
  /** How many of its entries have joined. */
  landed?: number;
  /** How many arcs it has: its entries, less the stubs, spikes and checklists. */
  entries?: number;
  /** How many of its spikes are still to be answered. */
  questions?: number;
  /** How many items of its checklists are settled, of `items`. */
  checked?: number;
  items?: number;
  /** How many entries are stubs, said beside the landed count. */
  stubs?: number;
  state?: CycleRefStateWord;
}

/** The identity a parsed line recovers, for a replay to put back on the atom. */
export interface ParsedCycleRef {
  value: string;
  name?: string;
  projectDir?: string;
  verdict: CycleRefVerdict;
}

/** Whether a text block IS the cycle reference block. */
export function isCycleRefBlock(text: string): boolean {
  return text.startsWith(CYCLE_REFS_MARKER);
}

/**
 * One entry's line. `tugtool cycle show` finds an id under any checkout, so
 * the read is the same command whichever project owns it.
 */
function refLine(entry: CycleRefEntry): string {
  const head = `- @cycle:${entry.value}`;
  if (entry.verdict === "absent") {
    return `${head} — verdict: absent — this cycle is not on this machine`;
  }
  const read = `tugtool cycle show ${entry.value}`;
  const facts: string[] = [];
  if (entry.name !== undefined && entry.name !== "") {
    facts.push(`name ${JSON.stringify(entry.name)}`);
  }
  if (entry.verdict === "unverified" || entry.projectDir === undefined) {
    facts.push(`verdict: ${entry.verdict}`);
    return `${head} — ${facts.join(", ")} — check: ${read}`;
  }
  facts.push(`project ${entry.projectDir}`);
  if (entry.landed !== undefined && entry.entries !== undefined) {
    facts.push(`${entry.landed} of ${entry.entries} landed`);
  }
  facts.push(
    ...cycleBesideWords({
      questions: entry.questions ?? 0,
      checked: entry.checked ?? 0,
      items: entry.items ?? 0,
      stubs: entry.stubs ?? 0,
    }),
  );
  if (entry.state !== undefined) facts.push(entry.state);
  facts.push(`verdict: ${entry.verdict}`);
  return `${head} — ${facts.join(", ")} — read: ${read}`;
}

/**
 * Build the block for a message's cycle references, or `null` when there are
 * none, so a message with no cycle atom is byte-identical to before.
 */
export function buildCycleRefBlock(
  entries: readonly CycleRefEntry[],
): string | null {
  if (entries.length === 0) return null;
  return [CYCLE_REFS_MARKER, CYCLE_REFS_HEADING, ...entries.map(refLine)].join(
    "\n",
  );
}

/**
 * A line that carried an identity. The name is a JSON string; the lazy
 * directory stops at the first tail the line can carry. A message sent
 * before stubs had their name says `14 to brief`, and is still read.
 */
const REF_LINE_RE =
  /^- @cycle:(\S+) — (?:name ("(?:[^"\\]|\\.)*"), )?(?:project (.+?)(?:, \d+ of \d+ landed)?(?:, \d+ open questions?)?(?:, \d+\/\d+ checked)?(?:, \d+ (?:stubs?|to brief))?(?:, (?:open|finished|closed|shelved))?, )?verdict: (here|elsewhere|absent|unverified)\b/;

/**
 * Parse the identities out of a block. Line-based and forgiving: a line this
 * reader does not recognise is skipped, never a reason to refuse the message.
 */
export function parseCycleRefBlock(text: string): ParsedCycleRef[] {
  if (!isCycleRefBlock(text)) return [];
  const out: ParsedCycleRef[] = [];
  for (const line of text.split("\n")) {
    const m = REF_LINE_RE.exec(line);
    if (m === null) continue;
    let name: string | undefined;
    if (m[2] !== undefined) {
      try {
        const parsed: unknown = JSON.parse(m[2]);
        if (typeof parsed === "string" && parsed !== "") name = parsed;
      } catch {
        // A name that does not parse is left off; the id still identifies.
      }
    }
    out.push({
      value: m[1],
      ...(name !== undefined ? { name } : {}),
      ...(m[3] !== undefined ? { projectDir: m[3] } : {}),
      verdict: m[4] as CycleRefVerdict,
    });
  }
  return out;
}
