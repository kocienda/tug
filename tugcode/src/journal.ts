// Session journals on disk: claude's JSONL transcripts (paths, reading,
// conversation-rewind truncation, background-agent transcripts), the
// location of tugcast's session ledger, and the content blocks rebuilt from
// its legacy `turns` journal columns.

import { join } from "node:path";
import { readdir } from "node:fs/promises";
import { homedir, platform } from "node:os";
import type { Attachment, ContentBlock } from "./types.ts";
import { type ClaudeHome, claudeHomeFromEnv, encodeProjectDir } from "./claude-home.ts";
import { codexRoot } from "./codex/home.ts";
import type { EngineName } from "./spawn-config.ts";
import {
  type JsonlEntry,
  type SubagentTranscript,
  type SubagentTranscriptMeta,
  parseJsonlEntry,
} from "./replay.ts";
import { isRecord } from "./claude-wire.ts";

// ---------------------------------------------------------------------------
// Image attachment validation constants (per PN-12)
// ---------------------------------------------------------------------------

const ALLOWED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // ~5MB decoded

/**
 * Where each engine keeps the histories a session is read back from: Claude's
 * home, and the root Tug's Codex journals live under. A reader is handed both
 * and picks by the engine that wrote the history, so no reader names one.
 */
export interface HistoryRoots {
  claude: ClaudeHome;
  codex: string;
}

/** The roots this process reads from: Claude's home from its environment, and Tug's Codex root. */
export function historyRootsFromEnv(claude: ClaudeHome = claudeHomeFromEnv()): HistoryRoots {
  return { claude, codex: codexRoot() };
}

/**
 * Where a session segment's history is, told the engine that wrote it — the
 * one door every tugcode reader resolves the file through, the twin of
 * `tugcore::transcript_source::history_path`.
 *
 * Claude's arm: `<projects>/<encodeProjectDir(projectDir)>/<id>.jsonl`.
 *
 * Codex's arm: `<codex root>/journals/<encodeProjectDir(projectDir)>/<id>.jsonl`.
 * Tug writes that journal itself, names a project's directory the way Claude
 * names its own, and names the file for the thread id.
 */
export function jsonlPathFor(
  engine: EngineName,
  roots: HistoryRoots,
  projectDir: string,
  sessionId: string,
): string {
  switch (engine) {
    case "claude":
      return join(roots.claude.projectDir(projectDir), `${sessionId}.jsonl`);
    case "codex":
      return join(roots.codex, "journals", encodeProjectDir(projectDir), `${sessionId}.jsonl`);
  }
}

/**
 * The directory holding a session's background-agent transcripts, or `null`
 * for an engine that writes none. Claude Code writes them beside the main
 * JSONL, under a directory named by the session id (no `.jsonl` suffix):
 *
 *   `<projects>/<encodeProjectDir(projectDir)>/<id>/subagents`
 *
 * Each async `Agent` launch persists `agent-<agentId>.jsonl` (the agent's
 * full transcript) + `agent-<agentId>.meta.json` (the launching
 * `tool_use.id` + display fields) here.
 */
export function subagentsDirFor(
  engine: EngineName,
  roots: HistoryRoots,
  projectDir: string,
  sessionId: string,
): string | null {
  switch (engine) {
    case "claude":
      return claudeSubagentsDir(roots.claude, projectDir, sessionId);
    case "codex":
      return null;
  }
}

/** Claude Code's background-agent transcript directory for a session (see {@link subagentsDirFor}). */
export function claudeSubagentsDir(home: ClaudeHome, projectDir: string, sessionId: string): string {
  return join(home.projectDir(projectDir), sessionId, "subagents");
}

/**
 * Default on-disk location of the tugcast SessionLedger database.
 *
 * `sessions.db` is **per-instance**, and the instance is tugcast's to know —
 * so the answer is the one tugcast puts on the spawn, and these paths are
 * only the pre-instances location a tugcode running without a tugcast falls
 * back to:
 *
 *   - macOS: `~/Library/Application Support/Tug/sessions.db`
 *   - Linux: `$XDG_DATA_HOME/tugcast/sessions.db` (falling back to
 *     `~/.local/share/tugcast/sessions.db`)
 *
 * Tests inject a different path via the `sessionsDbPath` constructor
 * option so they don't read the real user's database.
 */
export function defaultSessionsDbPath(): string {
  // What tugcast told us, which is the ledger tugcast itself opened. Set on
  // the spawn (`TUG_SESSIONS_DB`), and authoritative: `sessions.db` is
  // per-instance, so the paths below are the pre-instances location and are a
  // fallback for a tugcode run outside a tugcast — a test, or a bare launch.
  const told = process.env.TUG_SESSIONS_DB;
  if (told !== undefined && told.length > 0) return told;
  const home = homedir();
  if (platform() === "darwin") {
    return join(home, "Library", "Application Support", "Tug", "sessions.db");
  }
  const xdg = process.env.XDG_DATA_HOME;
  const base = xdg && xdg.length > 0 ? xdg : join(home, ".local", "share");
  return join(base, "tugcast", "sessions.db");
}

/**
 * Result of attempting to read a JSONL file from disk. A discriminated
 * union so the resume-spawn flow can pass the outcome straight to
 * {@link translateJsonlSession} without losing the error category.
 */
export type JsonlReadResult =
  | { kind: "ok"; jsonl: string }
  | { kind: "missing"; message: string }
  | { kind: "unreadable"; message: string };

/**
 * One row of the `turns` submission journal read by tugcode through
 * the cross-process bun:sqlite handle. Mirrors the Rust `JournalRow`
 * shape (mid-turn-replay Step 5.2).
 * Tugcode never writes to this table; tugcast's `dispatch_one`
 * intercept owns inserts (Step 4.3)
 * and the merger's `apply_outbound_turn_intercept` owns deletes: a
 * turn's end consumes every row delivered before it.
 */
export interface JournalRow {
  journal_id: string;
  session_id: string;
  user_text: string;
  user_attachments: Buffer | Uint8Array;
  created_at: number;
}

/**
 * Whether `value` can be handed to claude as an input message's `uuid` — a
 * submission id is one only when it is a UUID, which is what claude takes.
 */
export function isSubmissionId(value: unknown): value is string {
  return typeof value === "string" && SUBMISSION_ID_PATTERN.test(value);
}

const SUBMISSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The submission ids claude has written down in the JSONL bytes. Used by
 * `runReplay`'s pending-row injection to decide which journal rows still
 * need a synthetic `add_user_message`: a row whose `journal_id` — the
 * submission's id — is here reached claude, and the JSONL pass renders it.
 *
 * tugcode hands claude each submission's id as the input message's `uuid`,
 * and claude records it in one of two places: the `uuid` of the `user`
 * entry that opens a turn, or the `source_uuid` of the `queued_command`
 * attachment that records a message absorbed into a running turn. Both are
 * collected. Matching by text could never tell the second case from a
 * submission claude never saw, since an absorbed message has no `user` line
 * at all — so every catch-up during that turn rendered it twice.
 *
 * Every `queued_command` counts here, whatever its `commandMode`, while
 * `handleQueuedCommandEntry` in `replay.ts` renders only prompt-mode ones.
 * The asymmetry is deliberate: an id claude recorded is a submission claude
 * saw, so its pending row must not be re-emitted even when replay shows
 * nothing for it.
 *
 * Malformed JSON lines are skipped silently (matches the translator's
 * permissiveness).
 */
export function extractSubmissionIds(jsonl: string): Set<string> {
  const ids = new Set<string>();
  for (const rawLine of jsonl.split("\n")) {
    const line = rawLine.trim();
    if (line.length === 0) continue;
    const entry = parseJsonlEntry(line);
    if (entry === null) continue;
    if (entry.type === "user") {
      if (typeof entry.uuid === "string" && entry.uuid.length > 0) ids.add(entry.uuid);
    } else if (entry.type === "attachment" && entry.attachment?.type === "queued_command") {
      const source = entry.attachment.source_uuid;
      if (typeof source === "string" && source.length > 0) ids.add(source);
    }
  }
  return ids;
}

/**
 * Outcome of computing the conversation-rewind truncation boundary
 * ([#step-7-2]) for a `promptUuid` anchor against a session JSONL.
 *
 *   - `ok` — `boundary` is the line index of the anchor's user-prompt
 *     record; keeping `lines.slice(0, boundary)` drops that turn and
 *     everything after it (verified live: the resumed session forgets the
 *     dropped turns and nothing downstream references them).
 *   - `not_found` — no user-prompt record carries `promptUuid` (a stale
 *     anchor, or one pointing at a tool_result rather than a submission).
 *   - `compaction_blocked` — a `/compact` boundary (an on-disk
 *     `subtype:"compact_boundary"` system record or an `isCompactSummary`
 *     user record) sits between the anchor and the tip. Chopping across a
 *     compaction rewrites claude's resume pointers → "No conversation
 *     found", so the rewind is refused rather than silently corrupting the
 *     session ([#step-7a] constraint).
 */
export type ConversationTruncation =
  | { kind: "ok"; boundary: number }
  | { kind: "not_found" }
  | { kind: "compaction_blocked" }
  | { kind: "no_retained_turns" };

/**
 * The epoch-ms `timestamp` of one JSONL record, or `undefined` when the line
 * does not parse or carries none — so a rewind's cut is reported only when it
 * is known, never guessed.
 */
export function recordTimestampMs(line: string | undefined): number | undefined {
  if (line === undefined) return undefined;
  const timestamp = parseJsonlEntry(line)?.timestamp;
  if (typeof timestamp !== "string") return undefined;
  const ms = Date.parse(timestamp);
  return Number.isFinite(ms) ? ms : undefined;
}

/**
 * Compute where to truncate a session JSONL to rewind the conversation to
 * the turn anchored at `promptUuid` ([#step-7-2]). Pure (no I/O) so the
 * boundary + compaction-guard logic is unit-testable without disk or a live
 * claude.
 *
 * The anchor is claude's user-prompt-record `uuid` ([#step-7a]). The on-disk
 * JSONL interleaves the conversational `user`/`assistant` records with
 * metadata records (`queue-operation`, `attachment`, `file-history-snapshot`,
 * `ai-title`, `mode`, …) that carry no `uuid`; only a genuine user
 * *submission* (a `user` record whose `message.content` is a string or an
 * array with a non-`tool_result` block) is a valid anchor. We find that
 * record and return its index as the slice boundary — `slice(0, boundary)`
 * retains every record before the picked turn.
 *
 * The compaction guard is checked first: if any record from the tip back to
 * the anchor is a compaction marker, the chop would cross it, so we refuse.
 *
 * A uuid does NOT identify one record. Claude Code re-appends a compaction's
 * preserved messages verbatim — same `uuid`, later position — so an anchor
 * can name two lines, and this path chops bytes off the real file. Two
 * properties keep it safe. The scan latches on the FIRST matching submission
 * (`boundary === -1`), so a re-appended copy can never move the boundary
 * later than the original. And a duplicate exists only because a compaction
 * created it, which puts a compaction marker between the first occurrence and
 * the tip — so the guard refuses a duplicated anchor outright. In normal
 * operation the anchor is captured live from the current turn and post-dates
 * the last compaction, so it is unique and resolves cleanly.
 *
 * Finally, the retained prefix must contain at least one *earlier* user
 * submission. Rewinding to the very first turn would leave only leading
 * bookkeeping records — claude rejects that on `--resume` ("No conversation
 * found"), and for the destructive in-place variant we'd have already
 * truncated the original. We refuse (`no_retained_turns`) rather than produce
 * an unresumable session; clearing the whole conversation is a new-session
 * operation, not a rewind.
 */
export function computeConversationTruncation(
  jsonl: string,
  promptUuid: string,
): ConversationTruncation {
  const lines = jsonl.split("\n");
  let boundary = -1;
  let sawCompactionAfter = false;
  let priorSubmissions = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.length === 0) continue;
    const entry = parseJsonlEntry(line);
    if (entry === null) continue;
    // Compaction markers: a `compact_boundary` system record or an
    // `isCompactSummary` user record. Track whether one appears at or after
    // the anchor (the chop range).
    const isCompaction = isCompactionEntry(entry);
    const isUserSubmission =
      entry.type === "user" &&
      isUserSubmissionContent(entry.message?.content);
    if (boundary === -1) {
      if (
        isUserSubmission &&
        typeof entry.uuid === "string" &&
        entry.uuid === promptUuid
      ) {
        boundary = i;
      } else if (isUserSubmission) {
        // A user submission strictly before the anchor → the retained prefix
        // will hold at least one real turn.
        priorSubmissions += 1;
      }
    }
    // A compaction at or after the boundary is in the chop range. Until the
    // boundary is found we don't yet know if a compaction precedes it, so
    // record any compaction and resolve once the boundary is known.
    if (isCompaction && (boundary === -1 || i >= boundary)) {
      sawCompactionAfter = true;
    }
  }
  if (boundary === -1) return { kind: "not_found" };
  if (priorSubmissions === 0) return { kind: "no_retained_turns" };
  // Re-evaluate compaction strictly within [boundary, tip]: a compaction
  // BEFORE the boundary is fine (it stays in the retained prefix); only one
  // at/after the anchor blocks the chop.
  if (sawCompactionAfter) {
    for (let i = boundary; i < lines.length; i++) {
      const line = lines[i].trim();
      if (line.length === 0) continue;
      const entry = parseJsonlEntry(line);
      if (entry !== null && isCompactionEntry(entry)) {
        return { kind: "compaction_blocked" };
      }
    }
  }
  return { kind: "ok", boundary };
}

/**
 * True when a JSONL `user` record's `message.content` is a genuine user
 * submission (string content, or an array carrying at least one non-
 * `tool_result` block) rather than a tool-result echo. Mirrors the
 * submission test in {@link routeTopLevelEvent}'s `promptUuid` capture so a
 * tool_result `user` record is never mistaken for a rewind anchor.
 */
function isUserSubmissionContent(content: unknown): boolean {
  if (typeof content === "string") return true;
  if (!Array.isArray(content)) return false;
  return content.some((block) => {
    return isRecord(block) && block.type !== "tool_result";
  });
}

/** A `/compact` marker: a `compact_boundary` system record or an `isCompactSummary` user record. */
function isCompactionEntry(entry: JsonlEntry): boolean {
  return (
    (entry.type === "system" && entry.subtype === "compact_boundary") ||
    (entry.type === "user" && entry.isCompactSummary === true)
  );
}

/**
 * Default JSONL writer ([#step-7-2] conversation rewind). Writes the
 * truncated session bytes back to disk. Replaceable from tests via
 * {@link SessionManager}'s `jsonlWriter` option so unit tests never touch a
 * real `~/.claude/projects` file.
 */
export async function defaultJsonlWriter(
  path: string,
  content: string,
): Promise<void> {
  await Bun.write(path, content);
}

/**
 * Default JSONL reader. Uses `Bun.file(path)` and treats `ENOENT` as
 * `missing`, every other error as `unreadable`. Replaceable from
 * tests via {@link SessionManager}'s `jsonlReader` option.
 */
export async function defaultJsonlReader(
  path: string,
): Promise<JsonlReadResult> {
  try {
    const file = Bun.file(path);
    if (!(await file.exists())) {
      return { kind: "missing", message: `JSONL not found at ${path}` };
    }
    const jsonl = await file.text();
    return { kind: "ok", jsonl };
  } catch (err) {
    return {
      kind: "unreadable",
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Narrow the parsed `.meta.json` sidecar to a {@link SubagentTranscriptMeta}.
 * `toolUseId` is required (it is the splice linkage key); a sidecar without a
 * string `toolUseId` is unusable and yields `undefined` so the caller skips it.
 */
function narrowSubagentMeta(value: unknown): SubagentTranscriptMeta | undefined {
  if (!isRecord(value)) return undefined;
  const v = value;
  if (typeof v.toolUseId !== "string" || v.toolUseId.length === 0) {
    return undefined;
  }
  return {
    toolUseId: v.toolUseId,
    agentType: typeof v.agentType === "string" ? v.agentType : undefined,
    description: typeof v.description === "string" ? v.description : undefined,
    spawnDepth: typeof v.spawnDepth === "number" ? v.spawnDepth : undefined,
  };
}

/**
 * Parse a subagent JSONL body into entries, dropping blank/malformed lines.
 * Malformed lines are tolerated (skipped) rather than failing the whole
 * transcript — the same permissiveness the main-JSONL translator applies.
 */
function parseSubagentEntries(jsonl: string): JsonlEntry[] {
  const entries: JsonlEntry[] = [];
  for (const rawLine of jsonl.split("\n")) {
    const line = rawLine.trim();
    if (line.length === 0) continue;
    // A malformed line is skipped; a partial transcript still restores the
    // calls that did parse.
    const entry = parseJsonlEntry(line);
    if (entry !== null) entries.push(entry);
  }
  return entries;
}

/**
 * Discover and read every background-agent transcript in a session's
 * `subagents/` directory (see {@link subagentsDirFor}). Each pairs an
 * `agent-<agentId>.jsonl` body with its `agent-<agentId>.meta.json` sidecar.
 *
 * Best-effort and shape-guarded: a missing directory yields `[]`; a file
 * whose meta is missing / unparseable / lacks a `toolUseId`, or whose body
 * can't be read, is skipped (the caller may log). Reading never throws and
 * never blocks the resume — a session with no restorable subagent data
 * simply replays as it does today.
 *
 * `dir` defaults to the real filesystem; tests point it at a fixture
 * directory of real captured transcripts.
 */
export async function readSubagentTranscripts(
  dir: string,
): Promise<SubagentTranscript[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const transcripts: SubagentTranscript[] = [];
  for (const name of names) {
    if (!name.endsWith(".meta.json")) continue;
    const stem = name.slice(0, -".meta.json".length);
    const jsonlName = `${stem}.jsonl`;
    if (!names.includes(jsonlName)) continue;
    try {
      const metaText = await Bun.file(join(dir, name)).text();
      const meta = narrowSubagentMeta(JSON.parse(metaText));
      if (meta === undefined) continue;
      const bodyText = await Bun.file(join(dir, jsonlName)).text();
      const entries = parseSubagentEntries(bodyText);
      transcripts.push({ meta, entries });
    } catch {
      // Skip an unreadable pair; other transcripts still restore.
    }
  }
  return transcripts;
}

/**
 * Count newline characters without allocating a split array — the
 * `perf.replay_read` line count runs against whale-sized JSONLs where
 * a `split("\n")` just for counting would double the read cost.
 */
export function countNewlines(s: string): number {
  let n = 0;
  for (let i = s.indexOf("\n"); i !== -1; i = s.indexOf("\n", i + 1)) {
    n += 1;
  }
  return n;
}

/**
 * Every entry `uuid` in a JSONL — a relocation's parent, whose lines the fork
 * carried with their uuids intact. Unparseable lines are skipped.
 */
export function collectJsonlUuids(jsonl: string): Set<string> {
  const uuids = new Set<string>();
  for (const line of jsonl.split("\n")) {
    if (line.trim().length === 0) continue;
    // A torn or foreign line carries no uuid worth knowing.
    const uuid = parseJsonlEntry(line)?.uuid;
    if (typeof uuid === "string" && uuid.length > 0) uuids.add(uuid);
  }
  return uuids;
}

/**
 * The uuid of the first user prompt a relocated session's own JSONL holds that
 * its parent does not — the first thing said after the move. A prompt is a
 * non-meta `user` entry carrying text or an image rather than only tool
 * results. `null` when every prompt was carried.
 */
export function firstUncarriedPromptUuid(jsonl: string, carried: Set<string>): string | null {
  for (const line of jsonl.split("\n")) {
    if (line.trim().length === 0) continue;
    const entry = parseJsonlEntry(line);
    if (entry?.type !== "user" || entry.isMeta === true) continue;
    if (typeof entry.uuid !== "string" || carried.has(entry.uuid)) continue;
    const content = entry.message?.content;
    const isPrompt =
      typeof content === "string" ||
      (Array.isArray(content) &&
        content.some(
          (block) => block?.type === "text" || block?.type === "image",
        ));
    if (isPrompt) return entry.uuid;
  }
  return null;
}

/**
 * The `tug:landings` block's first two lines — copies of
 * `LANDINGS_MARKER` and `LANDINGS_HEADING` in
 * `tugrust/crates/tugcore/src/session_transcript.rs`, which is the
 * source. tugcast appends the block to a user message when the line
 * holds landings its model has not been told.
 */
const LANDINGS_MARKER = "<!-- tug:landings -->";
const LANDINGS_HEADING =
  "Since your last turn (the user's acts; your view of the tree may be stale):";

/**
 * The `tug:arc` block's first two lines — copies of `ARC_BLOCK_MARKER` and
 * `ARC_BLOCK_HEADING` in the same file, which is the source. tugcast
 * appends the block to an ordinary user message on a card bound to an arc,
 * before any landings block.
 */
const ARC_BLOCK_MARKER = "<!-- tug:arc -->";
const ARC_BLOCK_HEADING =
  "This card is bound to an arc (changes asked for here belong on its worktree):";

/**
 * The `tug:answer-figures` block's first two lines — copies of
 * `ANSWER_FIGURES_MARKER` and `ANSWER_FIGURES_HEADING` in the same file,
 * which is the source. tugcast appends the block to an ordinary user message
 * while the user wants answers to draw what they describe, before any arc
 * block. Exported for the test that holds the copies to the source.
 */
export const ANSWER_FIGURES_MARKER = "<!-- tug:answer-figures -->";
export const ANSWER_FIGURES_HEADING = "The user wants this answer to draw what it describes:";

/**
 * Build Anthropic-API content blocks from the tugcast journal's
 * legacy `(text, attachments)` shape — flat: `text` first (if
 * non-empty), then all attachments in order. Used on the never-drop
 * synthetic emit path (`injectPendingRowSynthetics`) where the
 * source of truth is the journal's legacy columns, not a live
 * `user_message` frame.
 *
 * Renamed from `buildContentBlocks` (Step 5c). The live
 * `handleUserMessage` path no longer constructs content blocks here
 * — the inbound `user_message` frame already carries `content`, and
 * the SDK forwarding is pass-through. This helper survives because
 * the never-drop synthetic must bridge from the journal's legacy
 * shape (tugcast's `session_ledger.rs` `turns.user_text` /
 * `turns.user_attachments`) to the wire's content-block shape.
 *
 * Interleaving is lost here — the original atom positions cannot be
 * recovered from the flat journal columns. The never-drop path is
 * the gap-bridge, not the primary restore path. The JSONL-replay
 * path preserves interleaving because Anthropic records `content`
 * arrays verbatim.
 *
 * Validates image types and sizes per PN-12 (#pn-image-limits).
 * Exported for unit testing.
 *
 * A journal text that ends in tugcast's `tug:landings` block is split
 * back into two text blocks — the user's words, then the block. The
 * journal stores one flat string (tugcast appends the block before it
 * writes the row, so the row's text matches the JSONL's), and without
 * the split the block would ride inside the user's own text block,
 * where the deck's `startsWith` strip cannot see it and the user would
 * read the model's fact sheet in their own row. The split keys on the
 * marker, a newline and the heading together, so a user who types the
 * bare marker in a sentence is never cut.
 *
 * A `tug:arc` block, which tugcast appends before any landings block, and a
 * `tug:answer-figures` block, which it appends before either, are split out
 * on the same terms, so a row may come back as the user's words, then up to
 * three blocks in that order.
 */
export function buildContentBlocksFromLegacyJournal(
  text: string,
  attachments: Array<Attachment>
): ContentBlock[] {
  const blocks: ContentBlock[] = [];

  // Text always comes first — the user's words, then the blocks tugcast
  // appended. They are cut from the end, so the last one written is the
  // first one found.
  let rest = text;
  const appended: string[] = [];
  for (const [marker, heading] of [
    [LANDINGS_MARKER, LANDINGS_HEADING],
    [ARC_BLOCK_MARKER, ARC_BLOCK_HEADING],
    [ANSWER_FIGURES_MARKER, ANSWER_FIGURES_HEADING],
  ]) {
    const at = rest.lastIndexOf(marker + "\n" + heading);
    if (at < 0) continue;
    appended.unshift(rest.slice(at));
    rest = rest.slice(0, at);
  }
  if (rest.length > 0) blocks.push({ type: "text", text: rest });
  for (const block of appended) blocks.push({ type: "text", text: block });

  for (const att of attachments) {
    // Inline attachments are images-only — the Claude Agent SDK's
    // user-message input pipeline accepts text + image content
    // blocks only. Any non-image attachment in a legacy journal row
    // is silently dropped (an artifact of an older drop pipeline
    // that briefly supported text-file attachments; no new
    // submissions write them).
    if (!att.media_type.startsWith("image/")) continue;
    // Validate media_type per PN-12.
    if (!ALLOWED_IMAGE_TYPES.has(att.media_type)) {
      throw new Error(
        `Unsupported image type: ${att.media_type}. Supported: image/png, image/jpeg, image/gif, image/webp`
      );
    }
    // Validate decoded size (~5MB limit). Base64 encodes 3 bytes as 4 chars.
    const sizeBytes = Math.ceil((att.content.length * 3) / 4);
    if (sizeBytes > MAX_IMAGE_SIZE_BYTES) {
      throw new Error(
        `Image exceeds ~5MB limit: ${att.filename} (${Math.round(sizeBytes / 1024 / 1024)}MB)`
      );
    }
    blocks.push({
      type: "image",
      source: {
        type: "base64",
        media_type: att.media_type,
        data: att.content,
      },
    });
  }

  // Ensure at least one block (fallback for empty text + no attachments).
  if (blocks.length === 0) {
    blocks.push({ type: "text", text: "" });
  }

  return blocks;
}
