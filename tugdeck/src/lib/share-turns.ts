/**
 * share-turns.ts — the pure core of sharing turns from a Session card.
 *
 * The user selects entries, and an output is made from exactly those: a
 * Markdown document, or a rendering through the card's own transcript cells.
 * Everything here is a data transform with no store, no DOM and no React:
 *
 *  - the **selection edits** — a click toggles an entry, a shift-click
 *    extends from the anchor across the entries in transcript order;
 *  - the **slice** — the selected entries' messages, deep-copied in their
 *    turns, with thinking removed and tool calls kept or dropped by the tool
 *    mode;
 *  - the **strings walk** — every string an output will show, collected for
 *    the one scrub request and put back from its answer;
 *  - the **header** — title, project name, dates, and the turn numbers the
 *    turns have in the card;
 *  - the **signature** of a selection, which says whether an artifact
 *    already made is of exactly what would leave;
 *  - the **Markdown**, which `/export` writes through too, and the decoder
 *    for the document the render page receives.
 *
 * The entry is the unit: one row of the transcript — a prompt (the user's or
 * the wheel's), an answer, a shell exchange, a refs run. Checking one selects
 * that one and nothing else: a prompt does not bring its answer, nor an
 * answer its prompt. An entry is named by its turn's key and the index of its
 * first message ({@link shareEntryKey}). An ink turn's command and
 * output ride the scrub like any other text, the Markdown writes it as a
 * fenced block, and the render page draws it through the card's own cell.
 *
 * @module lib/share-turns
 */

import type {
  CodeSessionSnapshot,
  Message,
  ToolUseMessage,
  TurnEntry,
} from "@/lib/code-session-store/types";
import { isInkOrigin } from "@/lib/code-session-store/types";
import type { SessionIdentity } from "@/lib/session-identity";
import { sessionDisplayTitle } from "@/lib/session-identity";
import { stripAnsi } from "@/lib/ansi/strip-ansi";
import { composeShellShareText } from "@/lib/shell-share";
import { turnNumberAt, walkTurnGroups } from "@/lib/session-transcript-data-source";
import { deriveContextWindows } from "@/lib/code-session-store/end-state";
import { agentTokensForTurn } from "@/lib/code-session-store/select-jobs";
import { turnEntryToMarkdown } from "@/lib/turn-entry-markdown";
import type { ToolCallMode } from "@/lib/turn-entry-markdown";
import { readChartShareState, type ChartShareState } from "@/lib/chart/chart-share-state";
import { parseRunOfferKey, runOfferKey, type RunOfferRun } from "@/lib/run-offer-store";
import type { ChartLayers } from "@/lib/lazy/load-tuggraphics";

export { toolCallSummaryLine } from "@/lib/turn-entry-markdown";

/**
 * How much of an answer a share includes: `response` (the default) is the
 * answer's final response alone — its text after its last tool call, or its
 * last run of text when it ends on a call — and `summaries` and `full` keep
 * the whole answer, its tool calls written as one line each or in full.
 */
export type ShareToolMode = "response" | "summaries" | "full";

/** The four outputs a share makes. */
export type ShareFormat = "markdown" | "rtf" | "pdf" | "png";

const TOOL_MODES: ReadonlySet<string> = new Set(["response", "summaries", "full"]);

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------

/** The selected entries, by {@link shareEntryKey}, and the anchor a shift-click extends from. */
export interface ShareSelection {
  selected: ReadonlySet<string>;
  anchor: string | null;
}

/**
 * The key of one entry: the row of turn `turnKey` whose first message is at
 * `start` in the turn's `messages`. A prompt's row is one `user_message`; an
 * answer's is the run of messages up to the next prompt; an ink turn's is the
 * whole turn, at 0.
 */
export function shareEntryKey(turnKey: string, start: number): string {
  return `${turnKey}#${start}`;
}

/** The turn key an entry key names. */
export function shareEntryTurnKey(entryKey: string): string {
  const at = entryKey.lastIndexOf("#");
  return at === -1 ? entryKey : entryKey.slice(0, at);
}

/** One turn's entries as the card draws them: each row's key and message range. */
function turnEntries(turn: TurnEntry): Array<{ key: string; start: number; end: number }> {
  return walkTurnGroups(turn.messages, false, turn.origin).map((group) => ({
    key: shareEntryKey(turn.turnKey, group.start),
    start: group.start,
    end: group.end,
  }));
}

/** Every committed turn's entry keys, in transcript order: one per row that carries a check. */
export function selectableEntryKeys(transcript: ReadonlyArray<TurnEntry>): string[] {
  return transcript.flatMap((turn) => turnEntries(turn).map((entry) => entry.key));
}

/** Toggle `key`'s mark, and make it the anchor. */
export function toggleTurn(state: ShareSelection, key: string): ShareSelection {
  const selected = new Set(state.selected);
  if (selected.has(key)) selected.delete(key);
  else selected.add(key);
  return { selected, anchor: key };
}

/**
 * Select every key between the anchor and `key`, inclusive, in `order` (the
 * selectable turn keys in transcript order), adding to what is already
 * selected. The anchor does not move, so a second shift-click re-extends from
 * the same place. With no anchor — or one no longer in `order` — the click is
 * a toggle, which sets the anchor.
 */
export function extendTo(
  state: ShareSelection,
  key: string,
  order: ReadonlyArray<string>,
): ShareSelection {
  const from = state.anchor === null ? -1 : order.indexOf(state.anchor);
  const to = order.indexOf(key);
  if (from === -1 || to === -1) return toggleTurn(state, key);
  const selected = new Set(state.selected);
  const [lo, hi] = from <= to ? [from, to] : [to, from];
  for (let i = lo; i <= hi; i += 1) selected.add(order[i]);
  return { selected, anchor: state.anchor };
}

/**
 * The address each selected entry wears in the card, in transcript order: a
 * prompt `#u{turn}` (`#u{turn}.{n}` for a later prompt merged into the turn),
 * an answer `#a{turn}` (likewise), a shell exchange `#s{n}` and a refs run
 * `#r{n}`, each ink sequence counted over the transcript's own turns.
 */
export function shareEntryAddresses(
  transcript: ReadonlyArray<TurnEntry>,
  snapshot: Pick<CodeSessionSnapshot, "replayWindow">,
  selected: ReadonlySet<string>,
): string[] {
  const addresses: string[] = [];
  let shell = 0;
  let refs = 0;
  transcript.forEach((turn, index) => {
    if (turn.origin === "shell") shell += 1;
    else if (turn.origin === "refs") refs += 1;
    const ordinals = { user: 0, assistant: 0 };
    for (const group of walkTurnGroups(turn.messages, false, turn.origin)) {
      const key = shareEntryKey(turn.turnKey, group.start);
      if (group.kind === "shell" || group.kind === "refs") {
        if (selected.has(key)) addresses.push(group.kind === "shell" ? `#s${shell}` : `#r${refs}`);
        continue;
      }
      const kind = group.kind === "user" ? "user" : "assistant";
      const ordinal = ordinals[kind];
      ordinals[kind] += 1;
      if (!selected.has(key)) continue;
      const base = `#${kind === "user" ? "u" : "a"}${turnNumberAt(snapshot, index)}`;
      addresses.push(ordinal === 0 ? base : `${base}.${ordinal + 1}`);
    }
  });
  return addresses;
}

/**
 * The shade's words for a selection, from its entries' addresses
 * ({@link shareEntryAddresses}): what kinds of entry it holds and which turns
 * they come from — "1 answer from turn 17", "3 prompts and 3 answers from
 * turns 6–8", "2 prompts, 1 answer and 1 shell command from turns 4, 9".
 * An entry is counted by its kind, never called a turn, because a turn is a
 * prompt and its answer and the two are checked apart. A shell exchange or a
 * reference list is counted but names no turn: its address is its own
 * sequence. An empty selection is `""`.
 */
export function shareSelectionLine(addresses: ReadonlyArray<string>): string {
  const counts = { u: 0, a: 0, s: 0, r: 0 };
  const turns: number[] = [];
  for (const address of addresses) {
    const match = /^#([uasr])(\d+)/.exec(address);
    if (match === null) continue;
    const kind = match[1] as keyof typeof counts;
    counts[kind] += 1;
    if (kind === "u" || kind === "a") turns.push(Number(match[2]));
  }
  const counted = (n: number, noun: string): string | null =>
    n === 0 ? null : n === 1 ? `1 ${noun}` : `${n} ${noun}s`;
  const parts = [
    counted(counts.u, "prompt"),
    counted(counts.a, "answer"),
    counted(counts.s, "shell command"),
    counted(counts.r, "reference list"),
  ].filter((part): part is string => part !== null);
  if (parts.length === 0) return "";
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  if (turns.length === 0) return list;
  const distinct = new Set(turns).size;
  return `${list} from ${distinct === 1 ? "turn" : "turns"} ${compressTurnNumbers(turns).replace(/#/g, "")}`;
}

// ---------------------------------------------------------------------------
// The slice
// ---------------------------------------------------------------------------

/**
 * The turns holding a selected entry, in transcript order — whatever order
 * the set was built in — each carrying only its selected entries' messages,
 * deep-copied so the live transcript is never touched, with every
 * `assistant_thinking` message removed. Under `response` a selected answer
 * keeps only its final response ({@link responseIndices}); a prompt is kept
 * whole. `summaries` and `full` keep the whole answer and its tool calls: the
 * render page shows them collapsed or open ({@link shareExpansionOverrides}),
 * and the Markdown writes them as lines or sections. An ink turn's one
 * message is kept whole under every mode.
 */
export function buildShareSlice(
  transcript: ReadonlyArray<TurnEntry>,
  selected: ReadonlySet<string>,
  toolMode: ShareToolMode,
): TurnEntry[] {
  const slice: TurnEntry[] = [];
  for (const turn of transcript) {
    const kept = new Set<number>();
    for (const entry of walkTurnGroups(turn.messages, false, turn.origin)) {
      if (!selected.has(shareEntryKey(turn.turnKey, entry.start))) continue;
      if (toolMode === "response" && entry.kind === "assistant") {
        for (const i of responseIndices(turn.messages, entry.start, entry.end)) kept.add(i);
        continue;
      }
      for (let i = entry.start; i < entry.end; i += 1) kept.add(i);
    }
    if (kept.size === 0) continue;
    const copy = structuredClone(turn) as TurnEntry;
    const messages = copy.messages.filter((m, i) => kept.has(i) && m.kind !== "assistant_thinking");
    slice.push({ ...copy, messages });
  }
  return slice;
}

/**
 * The indices of an answer's final response, among `messages[start, end)`:
 * every `assistant_text` after the answer's last `tool_use` (all of them when
 * it made no call). An answer that ends on a call has no text after it, so
 * its last run of text is the response instead — the `assistant_text`
 * messages before that call with no call between them, thinking passed over.
 * Empty for an answer with no text at all.
 */
export function responseIndices(
  messages: ReadonlyArray<Message>,
  start: number,
  end: number,
): number[] {
  let lastTool = start - 1;
  for (let i = start; i < end; i += 1) {
    if (messages[i].kind === "tool_use") lastTool = i;
  }
  const after: number[] = [];
  for (let i = lastTool + 1; i < end; i += 1) {
    if (messages[i].kind === "assistant_text") after.push(i);
  }
  if (after.length > 0) return after;
  let i = end - 1;
  while (i >= start && messages[i].kind !== "assistant_text") i -= 1;
  const run: number[] = [];
  for (; i >= start && messages[i].kind !== "tool_use"; i -= 1) {
    if (messages[i].kind === "assistant_text") run.unshift(i);
  }
  return run;
}

/**
 * How the Markdown writer writes a share's tool calls. A `response` slice
 * holds no calls, so it is written as prose alone.
 */
function markdownToolMode(toolMode: ShareToolMode): ToolCallMode {
  return toolMode === "response" ? "none" : toolMode;
}

/**
 * The tool blocks' collapsed state on the render page, by `toolUseId`, in the
 * shape a `ToolBlockExpansionState` restores: `true` (collapsed, header only)
 * for every top-level call under `summaries`, `false` (open) under `full`, and
 * nothing under `response`, whose slice holds no calls. A subagent's child calls
 * draw inside their parent's block and take no override.
 */
export function shareExpansionOverrides(
  turns: ReadonlyArray<TurnEntry>,
  toolMode: ShareToolMode,
): Record<string, boolean> {
  const overrides: Record<string, boolean> = {};
  if (toolMode === "response") return overrides;
  for (const turn of turns) {
    for (const m of turn.messages) {
      if (m.kind === "tool_use" && m.parentToolUseId === undefined) {
        overrides[m.toolUseId] = toolMode === "summaries";
      }
    }
  }
  return overrides;
}

// ---------------------------------------------------------------------------
// The header
// ---------------------------------------------------------------------------

/** The facts that open every share output ([B10]). */
export interface ShareHeader {
  title: string;
  /** The project's leaf name, never its path. */
  project: string;
  /** One local date, or `first – last`. */
  dates: string;
  /** The selected turns' numbers, as ranges: `#3–5, #9`. */
  turns: string;
}

/** `[3, 4, 5, 9]` → `#3–5, #9`; sorted and de-duplicated first. */
export function compressTurnNumbers(numbers: ReadonlyArray<number>): string {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const runs: string[] = [];
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j += 1;
    runs.push(i === j ? `#${sorted[i]}` : `#${sorted[i]}–${sorted[j]}`);
    i = j + 1;
  }
  return runs.join(", ");
}

/** A wall-clock ms as a local `YYYY-MM-DD`. */
function localDate(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * The header for the selected entries (`selected`, by {@link shareEntryKey})
 * of `transcript`: the session's display title and project leaf from
 * `identity`, the local date of the first selected entry's turn's end (or
 * `first – last` when the last differs), and those conversation turns' numbers as the card shows them ({@link turnNumberAt}
 * over `snapshot`), compressed to ranges. An ink turn is dated but not
 * numbered there: its `#s`/`#r` address is its own sequence, not a turn's.
 */
export function shareHeader(input: {
  identity: SessionIdentity;
  transcript: ReadonlyArray<TurnEntry>;
  selected: ReadonlySet<string>;
  snapshot: CodeSessionSnapshot;
}): ShareHeader {
  const { identity, transcript, selected, snapshot } = input;
  const turnKeys = new Set([...selected].map(shareEntryTurnKey));
  const numbers: number[] = [];
  const ends: number[] = [];
  transcript.forEach((turn, index) => {
    if (!turnKeys.has(turn.turnKey)) return;
    if (!isInkOrigin(turn.origin)) numbers.push(turnNumberAt(snapshot, index));
    ends.push(turn.endedAt);
  });
  let dates = "";
  if (ends.length > 0) {
    const first = localDate(ends[0]);
    const last = localDate(ends[ends.length - 1]);
    dates = first === last ? first : `${first} – ${last}`;
  }
  return {
    title: sessionDisplayTitle(identity),
    project: identity.project,
    dates,
    turns: compressTurnNumbers(numbers),
  };
}

// ---------------------------------------------------------------------------
// The strings walk
// ---------------------------------------------------------------------------

/** `value` with every string inside it, at any depth, passed through `f`. */
function mapStrings(value: unknown, f: (s: string) => string): unknown {
  if (typeof value === "string") return f(value);
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, f));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) out[key] = mapStrings(item, f);
    return out;
  }
  return value;
}

/**
 * One message with every string an output shows passed through `f`, in a
 * fixed order: a user message's text and its attachments' labels, values
 * and session references; prose and note text; a tool call's input, result
 * and structured result, recursively. Identity strings — keys, kinds, ids —
 * are left alone.
 */
function mapMessageStrings(m: Message, f: (s: string) => string): Message {
  switch (m.kind) {
    case "user_message":
      return {
        ...m,
        text: f(m.text),
        attachments: m.attachments.map((atom) => ({
          ...atom,
          label: f(atom.label),
          value: f(atom.value),
          ...(atom.session !== undefined
            ? { session: mapStrings(atom.session, f) as typeof atom.session }
            : {}),
          ...(atom.arc !== undefined
            ? { arc: mapStrings(atom.arc, f) as typeof atom.arc }
            : {}),
          ...(atom.sketch !== undefined
            ? { sketch: mapStrings(atom.sketch, f) as typeof atom.sketch }
            : {}),
          ...(atom.cycle !== undefined
            ? { cycle: mapStrings(atom.cycle, f) as typeof atom.cycle }
            : {}),
          ...(atom.commit !== undefined
            ? { commit: mapStrings(atom.commit, f) as typeof atom.commit }
            : {}),
        })),
      };
    case "assistant_text":
    case "assistant_thinking":
      return { ...m, text: f(m.text) };
    case "system_note":
      // A boundary draws its facts, not its text: a relocation's two
      // directories, a stage's document, a replay's paths and worktree. They
      // reach the rendered page as written, so they ride the walk too.
      return {
        ...m,
        text: f(m.text),
        ...(m.relocation !== undefined
          ? { relocation: mapStrings(m.relocation, f) as typeof m.relocation }
          : {}),
        ...(m.stageFacts !== undefined
          ? { stageFacts: mapStrings(m.stageFacts, f) as typeof m.stageFacts }
          : {}),
        ...(m.noticeFacts !== undefined
          ? { noticeFacts: mapStrings(m.noticeFacts, f) as typeof m.noticeFacts }
          : {}),
        ...(m.command !== undefined ? { command: f(m.command) } : {}),
      };
    case "tool_use":
      return {
        ...m,
        input: mapStrings(m.input, f),
        result: mapStrings(m.result, f),
        structuredResult: mapStrings(m.structuredResult, f),
      } as ToolUseMessage;
    case "shell_exchange":
      // What the row shows: the command, its output and the directory it ran
      // in, before and after.
      return {
        ...m,
        command: f(m.command),
        output: f(m.output),
        cwd: f(m.cwd),
        ...(m.cwdAfter !== null ? { cwdAfter: f(m.cwdAfter) } : {}),
      };
    case "refs_result":
      // The command, the root every path is relative to, each ref's path and
      // matched-line windows, and any notice.
      return {
        ...m,
        command: f(m.command),
        root: f(m.root),
        refs: mapStrings(m.refs, f) as typeof m.refs,
        ...(m.notice !== null ? { notice: f(m.notice) } : {}),
      };
    default:
      return m;
  }
}

/** The one walk both halves of the round trip ride, so their order agrees. */
function walkShare(
  slice: ReadonlyArray<TurnEntry>,
  header: ShareHeader | null,
  f: (s: string) => string,
): { slice: TurnEntry[]; header: ShareHeader | null } {
  const nextHeader = header === null ? null : { ...header, title: f(header.title) };
  const nextSlice = slice.map((turn) => ({
    ...turn,
    messages: turn.messages.map((m) => mapMessageStrings(m, f)),
  }));
  return { slice: nextSlice, header: nextHeader };
}

/** Every string the outputs will show, in walk order: the header's title first. */
export function collectShareStrings(
  slice: ReadonlyArray<TurnEntry>,
  header: ShareHeader | null,
): string[] {
  const texts: string[] = [];
  walkShare(slice, header, (s) => {
    texts.push(s);
    return s;
  });
  return texts;
}

/**
 * `slice` and `header` with their strings replaced, in walk order, by
 * `texts` — the scrub answer to {@link collectShareStrings}. Returns `null`
 * when `texts` is not exactly as long as the walk, so a short answer can
 * never leave a string unscrubbed.
 */
export function applyShareStrings(
  slice: ReadonlyArray<TurnEntry>,
  header: ShareHeader | null,
  texts: ReadonlyArray<string>,
): { slice: TurnEntry[]; header: ShareHeader | null } | null {
  if (texts.length !== collectShareStrings(slice, header).length) return null;
  let i = 0;
  return walkShare(slice, header, () => texts[i++]);
}

// ---------------------------------------------------------------------------
// The signature
// ---------------------------------------------------------------------------

/**
 * What an artifact is of: the selected entry keys (sorted, so the order a set
 * was built in does not matter), the tool mode and the format. An artifact
 * already made is sent as it is exactly when its signature equals the current
 * one; otherwise a new one is made.
 */
export function shareSignature(state: {
  selected: ReadonlySet<string>;
  toolMode: ShareToolMode;
  format: ShareFormat;
}): string {
  return JSON.stringify([[...state.selected].sort(), state.toolMode, state.format]);
}

// ---------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------

/** The first `user_message` text in a turn, or `null` if it opens otherwise. */
function turnPrompt(turn: TurnEntry): string | null {
  for (const m of turn.messages) {
    if (m.kind === "user_message") return m.text;
  }
  return null;
}

/** The header's facts line: `<project> · <dates> · turns <turns>`, empties left out. */
function factsLine(header: ShareHeader): string {
  const parts: string[] = [];
  if (header.project.length > 0) parts.push(header.project);
  if (header.dates.length > 0) parts.push(header.dates);
  if (header.turns.length > 0) parts.push(`turns ${header.turns}`);
  return parts.join(" · ");
}

/**
 * `turns` as one Markdown document: each turn's prompt under `## You` and
 * the assistant's tool calls and prose under `## Claude`, a side with nothing
 * leaving its heading out, tool calls written by `toolMode`.
 *
 * With `header: null` the document opens `# Session transcript` — the
 * `/export` archive, whose bytes this must keep. With a header it opens
 * `# <title>` and one line of facts, a wheel's prompt is headed `## Wheel`,
 * and an ink turn is written too, as the fenced block its row shows: a shell
 * exchange under `## Shell`, ANSI stripped and nothing capped, and a refs run
 * under `## Refs`.
 */
export function shareDocumentMarkdown(input: {
  turns: ReadonlyArray<TurnEntry>;
  toolMode: ShareToolMode;
  header: ShareHeader | null;
}): string {
  const { turns, toolMode, header } = input;
  const sections: string[] = [];
  if (header === null) {
    sections.push("# Session transcript");
  } else {
    sections.push(`# ${header.title}`);
    const facts = factsLine(header);
    if (facts.length > 0) sections.push(facts);
  }
  for (const turn of turns) {
    if (header !== null && isInkOrigin(turn.origin)) {
      const ink = inkTurnMarkdown(turn);
      if (ink !== null) sections.push(ink);
      continue;
    }
    const prompt = turnPrompt(turn);
    if (prompt !== null && prompt.trim().length > 0) {
      const speaker = header !== null && turn.origin === "wheel" ? "Wheel" : "You";
      sections.push(`## ${speaker}\n\n${prompt.trim()}`);
    }
    const assistant = turnEntryToMarkdown(turn, { toolMode: markdownToolMode(toolMode) });
    if (assistant.length > 0) {
      sections.push(`## Claude\n\n${assistant}`);
    }
  }
  return `${sections.join("\n\n")}\n`;
}

/** A fence longer than any backtick run in `body`, around it. */
function fenced(body: string): string {
  const longestRun = body.match(/`+/g)?.reduce((max, run) => Math.max(max, run.length), 0) ?? 0;
  const fence = "`".repeat(Math.max(3, longestRun + 1));
  return `${fence}\n${body}\n${fence}`;
}

/**
 * An ink turn's section: a shell exchange as `$ command`, its whole output
 * and its exit, the text Add to Context composes uncapped; a refs run as its
 * command and one line per ref. `null` for a turn whose message is neither.
 */
function inkTurnMarkdown(turn: TurnEntry): string | null {
  const m = turn.messages[0];
  if (m?.kind === "shell_exchange") {
    const text = composeShellShareText({ ...m, output: stripAnsi(m.output) }, Number.POSITIVE_INFINITY);
    return `## Shell\n\n${text.trimEnd()}`;
  }
  if (m?.kind === "refs_result") {
    const lines = [m.command];
    for (const ref of m.refs) {
      const at = ref.line === null ? ref.path : `${ref.path}:${ref.line}`;
      const preview = ref.preview?.segments.map((s) => s.text).join("…").trim() ?? "";
      lines.push(preview === "" ? at : `${at}: ${preview}`);
    }
    if (m.notice !== null && m.notice !== "") lines.push(m.notice);
    return `## Refs\n\n${fenced(lines.join("\n"))}`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// The render document
// ---------------------------------------------------------------------------

/** The width, in CSS pixels, a share renders at. */
export const SHARE_RENDER_WIDTH = 720;

/** What the render page receives: everything it draws, and nothing else. */
export interface ShareRenderDocument {
  version: 1;
  /** The theme the requesting page was showing. */
  theme: string;
  width: typeof SHARE_RENDER_WIDTH;
  header: ShareHeader;
  toolMode: ShareToolMode;
  modelName: string | null;
  /** The scrubbed slice. */
  turns: TurnEntry[];
  /** Each turn's number in the card, parallel to `turns`. */
  turnNumbers: number[];
  /** Each turn's token figures in the card, parallel to `turns`. */
  turnTokens: ShareTurnTokens[];
  /** The settled runs of the offers in the slice's messages, scrubbed, so the
   *  render shows each result under its offer as the card does. */
  offerRuns: RunOfferRun[];
  /** What the reader did to the card's charts: each one's view, its open mark
   *  and the report under it, scrubbed, so the render shows them as the card does. */
  charts: ChartShareState;
}

/**
 * The number each slice turn wears in the card, parallel to `slice`: for a
 * conversation turn, the number {@link turnNumberAt} gives its place in
 * `transcript` over `snapshot`, so a pick of #3 and #9 renders as #3 and #9;
 * for an ink turn, its place in its own `#s` or `#r` sequence — the count of
 * its origin's turns up to it, as the card's row layout counts them. A slice
 * turn the transcript does not hold (never, for a slice built from it) reads
 * `0`.
 */
export function shareTurnNumbers(
  slice: ReadonlyArray<TurnEntry>,
  transcript: ReadonlyArray<TurnEntry>,
  snapshot: CodeSessionSnapshot,
): number[] {
  const indexByKey = new Map<string, number>();
  const inkOrdinalByKey = new Map<string, number>();
  let shell = 0;
  let refs = 0;
  transcript.forEach((turn, index) => {
    indexByKey.set(turn.turnKey, index);
    if (turn.origin === "shell") inkOrdinalByKey.set(turn.turnKey, (shell += 1));
    else if (turn.origin === "refs") inkOrdinalByKey.set(turn.turnKey, (refs += 1));
  });
  return slice.map((turn) => {
    const ink = inkOrdinalByKey.get(turn.turnKey);
    if (ink !== undefined) return ink;
    const index = indexByKey.get(turn.turnKey);
    return index === undefined ? 0 : turnNumberAt(snapshot, index);
  });
}

/** The token figures a turn's footer shows in the card it came from. */
export interface ShareTurnTokens {
  /** The signed change the turn made to the context window. */
  tokens: number;
  /** What the turn's subagents spent, in contexts of their own. */
  agentTokens: number;
}

/**
 * The token figures each slice turn wears in the card, parallel to `slice`:
 * the per-turn delta `window(N) − window(N−1)` walked over the whole of
 * `transcript`, and the agent spend read from the turn's messages in
 * `transcript` against `snapshot`'s jobs. A share page holds only the picked
 * turns, so walking its own snapshot would difference each turn against the
 * previous *picked* turn, and the first against nothing, showing the whole
 * context window as one turn's spend. A slice turn the transcript does not
 * hold reads zeros.
 */
export function shareTurnTokens(
  slice: ReadonlyArray<TurnEntry>,
  transcript: ReadonlyArray<TurnEntry>,
  snapshot: CodeSessionSnapshot,
): ShareTurnTokens[] {
  const windows = deriveContextWindows(
    transcript.map((t) => t.cost),
    snapshot.sessionInitTokens ?? 0,
    transcript.map((t) => t.compactionPostTotal ?? null),
  );
  const indexByKey = new Map<string, number>();
  transcript.forEach((turn, index) => indexByKey.set(turn.turnKey, index));
  return slice.map((turn) => {
    const index = indexByKey.get(turn.turnKey);
    if (index === undefined) return { tokens: 0, agentTokens: 0 };
    return {
      tokens: windows[index]?.perTurn ?? 0,
      agentTokens: agentTokensForTurn(transcript[index]!.messages, snapshot.jobs),
    };
  });
}

/** The render document for a (scrubbed) slice and its header. */
export function buildShareRenderDocument(input: {
  theme: string;
  header: ShareHeader;
  toolMode: ShareToolMode;
  modelName: string | null;
  slice: TurnEntry[];
  turnNumbers: number[];
  turnTokens: ShareTurnTokens[];
  offerRuns: RunOfferRun[];
  charts: ChartShareState;
}): ShareRenderDocument {
  return {
    version: 1,
    theme: input.theme,
    width: SHARE_RENDER_WIDTH,
    header: input.header,
    toolMode: input.toolMode,
    modelName: input.modelName,
    turns: input.slice,
    turnNumbers: input.turnNumbers,
    turnTokens: input.turnTokens,
    offerRuns: input.offerRuns,
    charts: input.charts,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Decode a render document from its JSON. A wrong version or any shape
 * mismatch is `null`: the page then posts nothing, and the host's deadline
 * answers the render as failed.
 */
export function decodeShareRenderDocument(json: string): ShareRenderDocument | null {
  const value = parseRecord(json);
  return value === null ? null : readTurnsDocument(value);
}

function parseRecord(json: string): Record<string, unknown> | null {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  return isRecord(value) ? value : null;
}

function readTurnsDocument(value: Record<string, unknown>): ShareRenderDocument | null {
  if (value.version !== 1) return null;
  if (typeof value.theme !== "string") return null;
  if (value.width !== SHARE_RENDER_WIDTH) return null;
  const header = value.header;
  if (
    !isRecord(header) ||
    typeof header.title !== "string" ||
    typeof header.project !== "string" ||
    typeof header.dates !== "string" ||
    typeof header.turns !== "string"
  ) {
    return null;
  }
  if (typeof value.toolMode !== "string" || !TOOL_MODES.has(value.toolMode)) return null;
  if (value.modelName !== null && typeof value.modelName !== "string") return null;
  if (!Array.isArray(value.turns) || !Array.isArray(value.turnNumbers)) return null;
  if (value.turns.length !== value.turnNumbers.length) return null;
  for (const turn of value.turns) {
    if (
      !isRecord(turn) ||
      typeof turn.turnKey !== "string" ||
      typeof turn.origin !== "string" ||
      !Array.isArray(turn.messages)
    ) {
      return null;
    }
  }
  if (!value.turnNumbers.every((n) => typeof n === "number" && Number.isInteger(n))) return null;
  if (!Array.isArray(value.turnTokens) || value.turnTokens.length !== value.turns.length) return null;
  for (const t of value.turnTokens) {
    if (!isRecord(t) || typeof t.tokens !== "number" || typeof t.agentTokens !== "number") return null;
  }
  if (!Array.isArray(value.offerRuns)) return null;
  for (const run of value.offerRuns) {
    if (
      !isRecord(run) ||
      typeof run.key !== "string" ||
      typeof run.exchangeId !== "string" ||
      typeof run.command !== "string" ||
      typeof run.output !== "string" ||
      typeof run.cwd !== "string" ||
      run.status !== "settled"
    ) {
      return null;
    }
  }
  const charts = readChartShareState(value.charts);
  if (charts === null) return null;
  return { ...(value as unknown as ShareRenderDocument), charts };
}

// ---------------------------------------------------------------------------
// The figure document
// ---------------------------------------------------------------------------

/** The layers a figure's door may have taken its source through. */
const FIGURE_LAYERS: ReadonlySet<string> = new Set<ChartLayers>(["chart", "diagram", "any"]);

/**
 * What the render page receives for one figure: a chart or a diagram drawn
 * alone, as a picture that leaves the card. It names no width, since the
 * figure is drawn at its own and the page reports what that came to.
 */
export interface ShareFigureDocument {
  version: 1;
  /** What tells this document from a turns document, which has no `kind`. */
  kind: "figure";
  /** The theme the requesting page was showing. */
  theme: string;
  /** The figure's spec, as its door received it. */
  source: string;
  /** The layers that door takes, which decide how the spec is read. */
  layers: ChartLayers;
}

/** The figure document for one spec. */
export function buildShareFigureDocument(input: {
  theme: string;
  source: string;
  layers: ChartLayers;
}): ShareFigureDocument {
  return { version: 1, kind: "figure", theme: input.theme, source: input.source, layers: input.layers };
}

function readFigureDocument(value: Record<string, unknown>): ShareFigureDocument | null {
  if (value.version !== 1) return null;
  if (typeof value.theme !== "string") return null;
  if (typeof value.source !== "string" || value.source === "") return null;
  if (typeof value.layers !== "string" || !FIGURE_LAYERS.has(value.layers)) return null;
  return {
    version: 1,
    kind: "figure",
    theme: value.theme,
    source: value.source,
    layers: value.layers as ChartLayers,
  };
}

/** Either document the render page draws, told apart. */
export type ShareDocument =
  | { kind: "turns"; document: ShareRenderDocument }
  | { kind: "figure"; document: ShareFigureDocument };

/**
 * Decode whichever document the render page was handed. One carrying a
 * `kind` is read as that kind and as nothing else, so a malformed figure
 * document is never retried as turns; one carrying none is a turns document.
 * `null` for a kind nobody draws or a shape mismatch of either.
 */
export function decodeShareDocument(json: string): ShareDocument | null {
  const value = parseRecord(json);
  if (value === null) return null;
  if (value.kind === undefined) {
    const document = readTurnsDocument(value);
    return document === null ? null : { kind: "turns", document };
  }
  if (value.kind !== "figure") return null;
  const document = readFigureDocument(value);
  return document === null ? null : { kind: "figure", document };
}

/**
 * The settled runs among `runs` whose offers are in the slice: an offer's key
 * opens with the message it was written in, so a run belongs when that
 * message is one of the slice's.
 */
export function shareOfferRuns(
  slice: ReadonlyArray<TurnEntry>,
  runs: ReadonlyArray<RunOfferRun>,
): RunOfferRun[] {
  const scopes = new Set<string>();
  for (const turn of slice) {
    for (const m of turn.messages) if (m.kind === "assistant_text") scopes.add(m.messageKey);
  }
  return runs.filter((run) => {
    if (run.status !== "settled") return false;
    const parsed = parseRunOfferKey(run.key);
    return parsed !== null && scopes.has(parsed.scope);
  });
}

/** The strings of `runs` a share shows, in the order {@link applyOfferRunStrings} takes them back. */
export function collectOfferRunStrings(runs: ReadonlyArray<RunOfferRun>): string[] {
  return runs.flatMap((run) => [run.command, run.output, run.cwd]);
}

/**
 * `runs` with their strings replaced by `texts`, the scrub's answer to
 * {@link collectOfferRunStrings}; `null` when the answer is the wrong length.
 *
 * Each run is keyed again from its scrubbed command. The render page keys an
 * offer from the fence it draws, whose text was scrubbed with the prose, so a
 * command the scrub changed (a home directory turned to `~`) must carry the
 * hash of what the page will read.
 */
export function applyOfferRunStrings(
  runs: ReadonlyArray<RunOfferRun>,
  texts: ReadonlyArray<string>,
): RunOfferRun[] | null {
  if (texts.length !== runs.length * 3) return null;
  return runs.map((run, i) => {
    const command = texts[i * 3]!;
    const parsed = parseRunOfferKey(run.key);
    return {
      ...run,
      key: parsed === null ? run.key : runOfferKey(parsed.scope, parsed.index, command),
      command,
      output: texts[i * 3 + 1]!,
      cwd: texts[i * 3 + 2]!,
    };
  });
}
