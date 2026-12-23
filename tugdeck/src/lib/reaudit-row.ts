/**
 * The engine's re-audit row — parse it, and read it against the live wire.
 *
 * When a landing on the base makes a finished arc's audit stale, tugcast
 * re-audits it without spending a turn, and tells the card holding the arc
 * through one `/arc-reaudit <arc>` shell-ledger row that it rewrites at every
 * transition: waiting, running, and the ending. The row's output is a
 * line-oriented record — `key: value` lines, then one tab-separated `surface:`
 * line per surface at the terminal write — formatted once, on the server.
 *
 * The row is the durable half and the arc's `restamp` fact on the changeset
 * wire is the live half. {@link reauditView} decides which one a block draws
 * from: the wire while it still knows the row's run, the row once it does not.
 * Every sentence the block and the ARC popover show is composed here, as data
 * on the model, so neither face composes one twice.
 *
 * Pure: no store, no clock but the one passed in.
 *
 * @module lib/reaudit-row
 */

import type { ArcRestampSurfaceWire, ArcRestampWire } from "./changeset-types";

/** The states a row records. */
export type ReauditRowState =
  | "waiting"
  | "running"
  | "verified"
  | "seated"
  | "released"
  | "answered"
  | "interrupted";

const ROW_STATES: ReadonlySet<string> = new Set<ReauditRowState>([
  "waiting",
  "running",
  "verified",
  "seated",
  "released",
  "answered",
  "interrupted",
]);

/** One surface as a row or the wire carries it. */
export interface ReauditSurface {
  name: string;
  /** `pending` | `running` | `pass` | `fail` | `skipped`. */
  status: string;
  passed: number | null;
  total: number | null;
  /** What the counts count, `test` or `check`; null on a row that never said. */
  unit: string | null;
  /** Every check stood on an earlier green record, so nothing ran. */
  reused: boolean;
  /** Wall time in whole milliseconds, once it lands. */
  ms: number | null;
  /** When it started, RFC 3339 — the wire's only; a row records none. */
  startedAt: string | null;
  title: string | null;
  message: string | null;
}

/** One `/arc-reaudit` row, parsed. */
export interface ReauditRow {
  arc: string;
  runId: string;
  baseBranch: string;
  /** The base tip the re-audit is of, full. */
  baseSha: string;
  subject: string;
  /** The arc the tip joined, when the tip is a join's squash. */
  joined: string | null;
  state: ReauditRowState;
  why: string | null;
  started: string;
  ended: string | null;
  surfaces: ReauditSurface[];
}

/** Whether a shell row's command is a re-audit row. */
export function matchesReauditRow(command: string): boolean {
  return /^\/arc-reaudit\s+\S+/.test(command.trim());
}

function field(text: string): string | null {
  return text.length === 0 ? null : text;
}

function count(text: string): number | null {
  if (text.length === 0) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

/**
 * Parse a row's output, or `null` when it is not one — a missing `arc`,
 * `run`, `base`, `state` or `started` line, or a state the row never writes.
 * A miss renders as a plain shell exchange, as the other receipts do.
 */
export function parseReauditRow(output: string): ReauditRow | null {
  const facts = new Map<string, string>();
  const surfaces: ReauditSurface[] = [];
  for (const line of output.split("\n")) {
    if (line.length === 0) continue;
    const colon = line.indexOf(": ");
    if (colon === -1) return null;
    const key = line.slice(0, colon);
    const value = line.slice(colon + 2);
    if (key === "surface") {
      const cells = value.split("\t");
      // Seven columns before the unit and the reused mark were written, nine since.
      if ((cells.length !== 7 && cells.length !== 9) || cells[0].length === 0) return null;
      surfaces.push({
        name: cells[0],
        status: cells[1],
        passed: count(cells[2]),
        total: count(cells[3]),
        unit: field(cells[7] ?? ""),
        reused: cells[8] === "reused",
        ms: count(cells[4]),
        startedAt: null,
        title: field(cells[5]),
        message: field(cells[6]),
      });
    } else {
      facts.set(key, value);
    }
  }
  const arc = facts.get("arc");
  const runId = facts.get("run");
  const base = facts.get("base");
  const state = facts.get("state");
  const started = facts.get("started");
  if (
    arc === undefined ||
    runId === undefined ||
    base === undefined ||
    state === undefined ||
    started === undefined ||
    !ROW_STATES.has(state)
  ) {
    return null;
  }
  const space = base.indexOf(" ");
  return {
    arc,
    runId,
    baseBranch: space === -1 ? base : base.slice(0, space),
    baseSha: space === -1 ? "" : base.slice(space + 1),
    subject: facts.get("subject") ?? "",
    joined: field(facts.get("joined") ?? ""),
    state: state as ReauditRowState,
    why: field(facts.get("why") ?? ""),
    started,
    ended: field(facts.get("ended") ?? ""),
    surfaces,
  };
}

/** Where a re-audit's model stands. `finishing` and `interrupted` are the
 *  view's own readings; every other state is a row's or the wire's. */
export type ReauditViewState = ReauditRowState | "finishing";

/** What a re-audit block draws, top to bottom. */
export interface ReauditModel {
  arc: string;
  runId: string;
  state: ReauditViewState;
  /** The wire is drawing it, so its clock ticks. */
  live: boolean;
  /** The header's status word. */
  statusWord: string;
  /** What moved the base: `<base> moved to <sha>`, and why when it is known. */
  headline: ReauditHeadlineFacts;
  /** Where the run is, or the wait's sentence; null once it has ended. */
  phaseLine: string | null;
  surfaces: ReauditSurface[];
  /** The live clock's start (RFC 3339): the run's, or the wait's. */
  since: string | null;
  /** When the live run's horizon falls (RFC 3339). */
  deadline: string | null;
  /** From start to ending in milliseconds; null until the row records both. */
  tookMs: number | null;
  /** The ending's sentence; null while live or finishing, and for a verified
   *  run, whose header says it. */
  verdict: string | null;
}

/** What moved the base, as parts: the sha is drawn as the commit's own atom. */
export interface ReauditHeadlineFacts {
  base: string;
  /** The new tip, full; empty when the row carries none. */
  sha: string;
  /** `<arc> joined`, or the tip's subject; null when neither is known. */
  cause: string | null;
}

const STATUS_WORDS: Readonly<Record<ReauditViewState, string>> = {
  waiting: "Waiting",
  running: "Re-auditing",
  finishing: "Finishing",
  verified: "Verified",
  seated: "Handed to audit",
  released: "Released",
  answered: "Answered",
  interrupted: "Interrupted",
};

/** The sentence a row left running reads once nothing knows its run. */
export const INTERRUPTED_VERDICT = "interrupted — Tug restarted before it finished";

function headlineOf(
  base: string,
  sha: string,
  joined: string | null,
  subject: string,
): ReauditHeadlineFacts {
  const cause = joined !== null ? `${joined} joined` : subject.length > 0 ? subject : null;
  return { base, sha, cause };
}

/** From one RFC 3339 stamp to another, or null when either does not read. */
function spanMs(started: string, ended: string | null): number | null {
  if (ended === null) return null;
  const ms = Date.parse(ended) - Date.parse(started);
  return Number.isNaN(ms) ? null : Math.max(0, ms);
}

function phaseLineOf(phase: string | undefined, wire: ArcRestampWire): string | null {
  switch (phase) {
    case "replaying":
      return "replaying its rounds";
    case "verifying":
      // The rows and the header's fraction say it once there are surfaces.
      return (wire.surfaces?.length ?? 0) === 0 ? "verifying" : null;
    case "marking":
      return "writing the audit mark";
    case "seating":
      return "handing it to the audit stage";
    case "waiting":
      return wire.waiting ?? "waiting";
    default:
      return null;
  }
}

function verdictOf(row: ReauditRow, state: ReauditViewState): string | null {
  const why = row.why ?? "";
  switch (state) {
    case "seated":
      return `handed to the audit stage: ${why}`;
    case "released":
      return `released: ${why}`;
    case "answered":
      return `answered: ${why}`;
    case "interrupted":
      return INTERRUPTED_VERDICT;
    default:
      return null;
  }
}

function surfaceOfWire(row: ArcRestampSurfaceWire): ReauditSurface {
  return {
    name: row.name,
    status: row.status,
    passed: row.passed ?? null,
    total: row.total ?? null,
    unit: row.unit ?? null,
    reused: row.reused ?? false,
    ms: row.ms ?? null,
    startedAt: row.started_at ?? null,
    title: row.title ?? null,
    message: row.message ?? null,
  };
}

/**
 * The model a re-audit block draws for `row`, given the bound arc's live
 * `restamp` fact and name.
 *
 * - The arc is the row's and the wire's run is the row's: **live**, read
 *   from the wire — phase, trigger, surfaces, clocks, the wait.
 * - Otherwise a `waiting`/`running` row whose run the wire names as the one
 *   that last ended: **finishing**. The row's ending frame and the wire's
 *   beat travel apart, and the beat arrived first.
 * - Otherwise a `waiting`/`running` row: **interrupted** — nothing on the
 *   board knows its run, which after a restart is the truth.
 * - Otherwise the row's own record.
 */
export function reauditView(
  row: ReauditRow,
  restamp: ArcRestampWire | null,
  arcName: string | null,
): ReauditModel {
  const ours = arcName === row.arc ? restamp : null;
  const open = row.state === "waiting" || row.state === "running";
  if (ours !== null && ours.run_id === row.runId) {
    const waiting = ours.phase === "waiting";
    const state: ReauditViewState = waiting ? "waiting" : "running";
    const trigger = ours.trigger;
    return {
      arc: row.arc,
      runId: row.runId,
      state,
      live: true,
      statusWord: STATUS_WORDS[state],
      headline: headlineOf(
        row.baseBranch,
        trigger?.sha ?? row.baseSha,
        trigger === undefined ? row.joined : (trigger.arc ?? null),
        trigger?.subject ?? row.subject,
      ),
      phaseLine: phaseLineOf(ours.phase, ours),
      surfaces: (ours.surfaces ?? []).map(surfaceOfWire),
      since: (waiting ? ours.waiting_since : ours.running_since) ?? null,
      deadline: waiting ? null : (ours.deadline ?? null),
      tookMs: null,
      verdict: null,
    };
  }
  const state: ReauditViewState = !open
    ? row.state
    : ours !== null && ours.last_run_id === row.runId
      ? "finishing"
      : "interrupted";
  return {
    arc: row.arc,
    runId: row.runId,
    state,
    live: false,
    statusWord: STATUS_WORDS[state],
    headline: headlineOf(row.baseBranch, row.baseSha, row.joined, row.subject),
    phaseLine: state === "finishing" ? "finishing" : null,
    surfaces: row.surfaces,
    since: null,
    deadline: null,
    tookMs: spanMs(row.started, row.ended),
    verdict: verdictOf(row, state),
  };
}

/** `m:ss`, from whole seconds. */
export function clockText(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** A surface with no checks declared: nothing ran on it, and nothing was due
 *  to. One skipped because another check went red has checks, and counts. */
export function isUnchecked(surface: ReauditSurface): boolean {
  return surface.status === "skipped" && surface.total === null;
}

/**
 * The live header's reading: `4 of 7 · 1:49` once surfaces are planned, the
 * clock alone before that and for a wait. Surfaces with no checks are not
 * counted. Null for a model that is not live.
 */
export function reauditProgress(model: ReauditModel, nowMs: number): string | null {
  if (!model.live) return null;
  const parts: string[] = [];
  const checked = model.surfaces.filter((s) => !isUnchecked(s));
  if (checked.length > 0) {
    const landed = checked.filter((s) => s.status !== "pending" && s.status !== "running");
    parts.push(`${landed.length} of ${checked.length}`);
  }
  const since = model.since === null ? NaN : Date.parse(model.since);
  if (!Number.isNaN(since)) parts.push(clockText((nowMs - since) / 1000));
  return parts.length === 0 ? null : parts.join(" · ");
}

/** How long before the limit the block starts to mention it. */
const LIMIT_NOTICE_MS = 5 * 60 * 1000;

/** `stops at hh:mm`, in the last minutes before a live run is killed; null
 *  before that, since a limit far off reads as an estimate. */
export function reauditLimit(model: ReauditModel, nowMs: number): string | null {
  if (!model.live || model.deadline === null) return null;
  const deadline = Date.parse(model.deadline);
  if (Number.isNaN(deadline) || deadline - nowMs > LIMIT_NOTICE_MS) return null;
  const at = new Date(deadline);
  const hhmm = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  return `stops at ${hhmm}`;
}

/** A settled run in one line, `7 passed · 3 not checked · 4:12`; null while
 *  live and for a row that recorded none of it. */
export function reauditSummary(model: ReauditModel): string | null {
  if (model.live) return null;
  const unchecked = model.surfaces.filter(isUnchecked).length;
  const of = (status: string): number =>
    model.surfaces.filter((s) => s.status === status && !isUnchecked(s)).length;
  const parts = (
    [
      [of("pass"), "passed"],
      [of("fail"), "failed"],
      [of("skipped"), "stopped"],
      [unchecked, "not checked"],
    ] as const
  )
    .filter(([n]) => n > 0)
    .map(([n, word]) => `${n} ${word}`);
  if (model.tookMs !== null) parts.push(clockText(model.tookMs / 1000));
  return parts.length === 0 ? null : parts.join(" · ");
}

/** What a landed surface says beside its name: `7 tests`, `6 of 7 tests`, or
 *  why it was stopped; null when it has nothing to say. */
export function surfaceResult(surface: ReauditSurface): string | null {
  if (surface.status === "skipped") return surface.message;
  if (surface.passed === null || surface.total === null) return null;
  // A row written before the unit was: the bare fraction is all it knows.
  if (surface.unit === null) return `${surface.passed}/${surface.total}`;
  const noun = surface.total === 1 ? surface.unit : `${surface.unit}s`;
  const total = surface.total.toLocaleString();
  return surface.passed === surface.total
    ? `${total} ${noun}`
    : `${surface.passed.toLocaleString()} of ${total} ${noun}`;
}

/** A surface's trailing figure: `reused` when nothing ran, its wall time once
 *  it lands, its running elapsed while it runs, otherwise nothing. */
export function surfaceTime(surface: ReauditSurface, nowMs: number): string | null {
  if (surface.reused) return "reused";
  if (surface.ms !== null) return surface.ms < 1000 ? "<1s" : clockText(surface.ms / 1000);
  if (surface.status === "running" && surface.startedAt !== null) {
    const since = Date.parse(surface.startedAt);
    if (!Number.isNaN(since)) return clockText((nowMs - since) / 1000);
  }
  return null;
}

/** What the ARC cell reads while the engine re-audits the arc. */
export interface ReauditCellReading {
  word: "Re-auditing" | "Waiting";
  pose: "running";
}

/**
 * The ARC cell's reading of a `restamp` fact: `Waiting` for a wait,
 * `Re-auditing` for a run going on, and null for neither.
 *
 * `owed` is an arc that finished and whose audit no longer stands. The server
 * can say so a beat before it says what the engine is doing about it, and an
 * arc owed a re-audit is waiting for one, not finished.
 */
export function reauditCellReading(
  restamp: ArcRestampWire | null | undefined,
  owed = false,
): ReauditCellReading | null {
  if (restamp?.phase === "waiting") return { word: "Waiting", pose: "running" };
  if (restamp?.running_since !== undefined) return { word: "Re-auditing", pose: "running" };
  return owed ? { word: "Waiting", pose: "running" } : null;
}

/**
 * The ARC cell's word, by precedence: a standing join offer reads the
 * register's word; a re-audit reads its own unless the arc has stopped, since
 * a stop is the reading nobody should have to open the placard to find; then
 * the step fraction while steps are walked; then the lifecycle's word.
 */
export function arcCellReadingWord({
  stopped,
  joinReady,
  joinWord,
  reaudit,
  fraction,
  word,
}: {
  stopped: boolean;
  joinReady: boolean;
  joinWord: string;
  reaudit: ReauditCellReading | null;
  fraction: { current: number; total: number } | null;
  word: string;
}): string {
  if (joinReady) return joinWord;
  if (reaudit !== null && !stopped) return reaudit.word;
  if (fraction !== null) return `${fraction.current}/${fraction.total}`;
  return word;
}

/**
 * The re-audit's model from the wire alone, for a face that holds no row —
 * the ARC popover. A row is synthesized from the wire's run, so the model is
 * the one {@link reauditView} composes for the block while it is live. Null
 * when the wire carries no run.
 */
export function reauditViewFromWire(
  restamp: ArcRestampWire | null | undefined,
  arc: string,
  baseBranch: string,
): ReauditModel | null {
  if (restamp === null || restamp === undefined || restamp.run_id === undefined) return null;
  const waiting = restamp.phase === "waiting";
  const row: ReauditRow = {
    arc,
    runId: restamp.run_id,
    baseBranch,
    baseSha: restamp.trigger?.sha ?? "",
    subject: restamp.trigger?.subject ?? "",
    joined: restamp.trigger?.arc ?? null,
    state: waiting ? "waiting" : "running",
    why: null,
    started: (waiting ? restamp.waiting_since : restamp.running_since) ?? "",
    ended: null,
    surfaces: [],
  };
  return reauditView(row, restamp, arc);
}
