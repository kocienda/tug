/**
 * cycle-lines — the rules of a cycle's arc lines and its sketches' seals:
 * which arcs a glance shows, what one line says, where a dot goes, and what a
 * sketch's reading holds.
 *
 * A cycle surface draws an arc as one line: its number, its title, and how it
 * stands. The card shows the arcs in hand and keeps the rest behind its
 * chevron; the shade shows one line under its map. Both read these rules, so
 * the two surfaces cannot disagree about which arc is in hand or what its
 * line says.
 *
 * Pure: no React, no DOM, no store.
 *
 * @module components/tugways/cycle-surface/cycle-lines
 */

import type { CycleMapDot } from "@/components/tugways/cycle-map";
import type {
  CycleRead,
  CycleReadEntry,
  CycleReadKeeper,
  CycleReadSketch,
} from "@/components/tugways/cycle-surface/cycle-read";
import { cycleDotOf } from "@/components/tugways/cycle-surface/cycle-surface-view";
import { cycleWaitsRuns, cycleWaitsRunText } from "@/components/tugways/cycle-waits-runs";
import type { ArcRecord } from "@/lib/arc-read-store";
import type { ArcTrackModel } from "@/lib/arc-track-model";

// ---------------------------------------------------------------------------
// Which arcs are in hand
// ---------------------------------------------------------------------------

/** The host a cycle is drawn on: the sidebar card's ledger, or the Session card's shade. */
export type CycleLinesHost = "rail" | "shade";

/**
 * How many running arcs get a line of their own on the card. `every` gives
 * each running arc a line, so a cycle with two arcs running is three lines.
 * `first` gives only the first a line; the others stand behind the chevron,
 * which wears a dot for them.
 */
export type CycleRunningLines = "every" | "first";

/**
 * The setting the card ships with. This is the one switch: change the word
 * and nothing else. Which value stays is waiting on the user's eye.
 */
export const CYCLE_RUNNING_LINES: CycleRunningLines = "every";

/**
 * The arcs a glance at a cycle shows, in the order their lines are drawn.
 *
 * On the card: every running arc in number order (or the first alone, by
 * `running`); with none running, the first ready entry; with none ready, the
 * first waiting entry. On the shade there is one line: the session's own arc
 * first, then the same order. Empty when no entry is left to land; see
 * {@link cycleNoArcWords}.
 */
export function cycleArcsInHand(
  read: Pick<CycleRead, "entries" | "now" | "next">,
  host: CycleLinesHost,
  running: CycleRunningLines = CYCLE_RUNNING_LINES,
): readonly CycleReadEntry[] {
  const runs = read.entries.filter((e) => e.state === "running");
  if (host === "shade") {
    const own = read.now ?? runs[0] ?? null;
    if (own !== null) return [own];
  } else if (runs.length > 0) {
    return running === "every" ? runs : [runs[0]!];
  }
  const next = read.next ?? read.entries.find((e) => e.state === "waiting") ?? null;
  return next !== null ? [next] : [];
}

/**
 * The one quiet sentence a cycle shows in place of an arc line when no entry
 * is left to land: it is kept open only by a sketch no arc has come from yet.
 */
export function cycleNoArcWords(read: Pick<CycleRead, "total">): string {
  return read.total === 0 ? "No arc yet" : "Nothing left to land. A sketch has no arc yet.";
}

// ---------------------------------------------------------------------------
// What one line says
// ---------------------------------------------------------------------------

/** A line's title: the entry's own name where it has one, else its brief's title. */
export const cycleLineTitle = (entry: Pick<CycleReadEntry, "label" | "title">): string =>
  entry.label ?? entry.title;

/**
 * How an arc stands, at the trailing edge of its line.
 *
 *   - `track`: a running arc with a track. The line draws the complete track,
 *     the phase's glyph, and the phase's word and fraction.
 *   - `state`: a state said as a word, with its glyph where it has one:
 *     Running (no track yet), Ready, Joined, or Dropped.
 *   - `words`: a waiting arc: `after` and the numbers it still waits on, or
 *     `Waiting` when no wait is open.
 */
export type CycleLineMark =
  | { kind: "track"; track: ArcTrackModel }
  | { kind: "state"; state: "running" | "ready" | "joined" | "dropped" }
  | { kind: "words"; text: string };

/** The mark an entry's line ends in. */
export function cycleLineMark(entry: Pick<CycleReadEntry, "state" | "track" | "openWaits">): CycleLineMark {
  if (entry.state === "waiting") {
    if (entry.openWaits.length === 0) return { kind: "words", text: "Waiting" };
    const runs = cycleWaitsRuns(entry.openWaits.map((n) => ({ n })));
    return { kind: "words", text: `after ${runs.map(cycleWaitsRunText).join(", ")}` };
  }
  if (entry.state === "running" && entry.track !== null) return { kind: "track", track: entry.track };
  return { kind: "state", state: entry.state };
}

/**
 * Whether a line draws its title. On the card a line that ends in the
 * complete track has no room for one, so the title is the line's tooltip and
 * its accessible name instead. Every other line, and every line on the
 * shade, draws it.
 */
export function cycleLineShowsTitle(
  entry: Pick<CycleReadEntry, "state" | "track" | "openWaits">,
  host: CycleLinesHost,
): boolean {
  return host === "shade" || cycleLineMark(entry).kind !== "track";
}

/** Whether a line is drawn muted: a dropped entry's is. */
export const cycleLineMuted = (entry: Pick<CycleReadEntry, "state">): boolean => entry.state === "dropped";

// ---------------------------------------------------------------------------
// The card's ledger: a cycle's own line, and the lines under it
// ---------------------------------------------------------------------------

/**
 * The arcs with a line on the card. A cycle opened by its chevron shows a
 * line for every entry, in number order, landed and dropped ones included;
 * one that is not shows the arcs in hand.
 */
export function cycleLedgerLines(
  read: Pick<CycleRead, "entries" | "now" | "next">,
  all: boolean,
  running: CycleRunningLines = CYCLE_RUNNING_LINES,
): readonly CycleReadEntry[] {
  return all ? [...read.entries].sort((a, b) => a.n - b.n) : cycleArcsInHand(read, "rail", running);
}

/**
 * Whether opening the cycle to every arc shows an arc its arcs in hand do
 * not. The in-hand lines are always among the whole ledger's, so a whole
 * ledger no longer than them shows nothing new: a cycle whose one arc is
 * running has nothing for the chevron to open.
 */
export function cycleLedgerOpensMore(
  read: Pick<CycleRead, "entries" | "now" | "next">,
  running: CycleRunningLines = CYCLE_RUNNING_LINES,
): boolean {
  return cycleLedgerLines(read, true, running).length > cycleLedgerLines(read, false, running).length;
}

/** The count on the card's chevron: how many have landed of how many there are, as `3/4`. */
export const cycleCountWords = (read: Pick<CycleRead, "landed" | "total">): string => `${read.landed}/${read.total}`;

/** What the card's chevron does, said for a reader who cannot see it. */
export function cycleChevronName(read: Pick<CycleRead, "landed" | "total" | "name">, all: boolean): string {
  const landed = `${read.landed} of ${read.total} landed`;
  return all ? `${read.name}: ${landed}. Show only the arcs in hand` : `${read.name}: ${landed}. Show every arc`;
}

/**
 * The one caution line under a cycle's own line: the keeper's last run
 * failed, or it could not make a change. Undefined when the keeper has
 * nothing of the kind to say, and then no line is drawn.
 */
export function cycleKeeperTrouble(keeper: Pick<CycleReadKeeper, "run">): string | undefined {
  const run = keeper.run;
  if (run === undefined) return undefined;
  if (run.failed !== undefined) return `The keeper's last run failed: ${run.failed}`;
  const first = run.rejected[0];
  if (first === undefined) return undefined;
  const count = run.rejected.length === 1 ? "a change" : `${run.rejected.length} changes`;
  return `The keeper could not make ${count}. ${first.what}: ${first.reason}.`;
}

/**
 * The arcs that stay open when the lines change. An arc with no line of its
 * own cannot be open, so a cycle folded back to its arcs in hand closes those
 * not among them. Nothing closed gives back the same array.
 */
export function cycleLedgerKeeps(
  lines: readonly Pick<CycleReadEntry, "key">[],
  open: readonly string[],
): readonly string[] {
  const kept = open.filter((key) => lines.some((e) => e.key === key));
  return kept.length === open.length ? open : kept;
}

/**
 * What a press on an arc's line leaves open in its cycle. A plain press opens
 * that arc alone, closing the others, or closes it if it was open. A press
 * with Shift opens it beside the others, or, on an open arc, closes them all.
 */
export function cycleLedgerPress(open: readonly string[], key: string, extend: boolean): readonly string[] {
  const was = open.includes(key);
  if (extend) return was ? [] : [...open, key];
  return was ? open.filter((k) => k !== key) : [key];
}

// ---------------------------------------------------------------------------
// The shade: the map, and one line under it
// ---------------------------------------------------------------------------

/**
 * What the shade's one line shows. `shown` is the key of the arc a tile press
 * put on the line, or null for the arc in hand; `open` is whether the line's
 * steps are open.
 */
export interface CycleShadePick {
  shown: string | null;
  open: boolean;
}

/** The shade's rest with no arc of its session running: the arc in hand on the line, closed. */
export const CYCLE_SHADE_REST: CycleShadePick = { shown: null, open: false };

/** The shade's rest while its session's own arc runs: that arc on the line, open to its steps. */
export const CYCLE_SHADE_REST_OPEN: CycleShadePick = { shown: null, open: true };

/**
 * The shade as it rises, and what a press on the map's ground returns it to.
 * While the session's own arc is running it is the arc in hand, so the line
 * shows it open to its steps; otherwise the arc in hand stands closed.
 */
export const cycleShadeRest = (read: Pick<CycleRead, "now">): CycleShadePick =>
  read.now !== null ? CYCLE_SHADE_REST_OPEN : CYCLE_SHADE_REST;

/**
 * The arc on the shade's line: the one a tile press put there while the
 * cycle still holds it, and otherwise the arc in hand. Null when no entry is
 * left to land and none was picked; see {@link cycleNoArcWords}.
 */
export function cycleShadeLine(
  read: Pick<CycleRead, "entries" | "now" | "next">,
  shown: string | null,
): CycleReadEntry | null {
  const picked = shown !== null ? read.entries.find((e) => e.key === shown) : undefined;
  return picked ?? cycleArcsInHand(read, "shade")[0] ?? null;
}

/**
 * The pick after a press on a map tile. A press on the tile of the arc
 * already on the line opens and closes its steps; a press on any other tile
 * puts that arc on the line and opens it.
 */
export function pressCycleShadeTile(
  read: Pick<CycleRead, "entries" | "now" | "next">,
  pick: CycleShadePick,
  key: string,
): CycleShadePick {
  if (cycleShadeLine(read, pick.shown)?.key === key) return { shown: pick.shown, open: !pick.open };
  return read.entries.some((e) => e.key === key) ? { shown: key, open: true } : pick;
}

/** The pick after a press on the map's ground: the shade's rest, see {@link cycleShadeRest}. */
export const pressCycleShadeGround = (read: Pick<CycleRead, "now">): CycleShadePick => cycleShadeRest(read);

/** The pick after a press on the line itself: its steps open and close. */
export const pressCycleShadeLine = (pick: CycleShadePick): CycleShadePick => ({ shown: pick.shown, open: !pick.open });

/**
 * The one map tile drawn as selected: the arc on the line, once a press put
 * it there or opened it, or once the shade rose with it open. The arc in hand
 * closed marks no tile, and a seal is never selected: its press raises a
 * reading and leaves the line alone.
 */
export function cycleShadeChosen(
  read: Pick<CycleRead, "entries" | "now" | "next">,
  pick: CycleShadePick,
): string | null {
  if (pick.shown === null && !pick.open) return null;
  return cycleShadeLine(read, pick.shown)?.key ?? null;
}

/**
 * The pick the read still supports: an arc the cycle no longer holds leaves
 * the line to the shade's rest.
 */
export function cycleShadeKeeps(read: Pick<CycleRead, "entries" | "now">, pick: CycleShadePick): CycleShadePick {
  if (pick.shown === null || read.entries.some((e) => e.key === pick.shown)) return pick;
  return cycleShadeRest(read);
}

/**
 * How far a map's leading pad is taken up so its first mark starts on the
 * surface's gutter: the least `left` of the marks it draws, in px. A map
 * with no mark gives up nothing.
 */
export const cycleMapLead = (lefts: readonly number[]): number =>
  lefts.length === 0 ? 0 : Math.max(0, Math.min(...lefts));

// ---------------------------------------------------------------------------
// A sketch's seal, and its reading
// ---------------------------------------------------------------------------

/** A seal's accessible name and tooltip: its letter, and what the sketch wants. */
export const cycleSealName = (sketch: Pick<CycleReadSketch, "letter" | "want">): string =>
  sketch.want !== "" ? `Sketch ${sketch.letter}: ${sketch.want}` : `Sketch ${sketch.letter}`;

/** The corner dot a sketch's seal wears: the one its seal on the map wears. */
export const cycleSealDot = (
  read: CycleRead,
  seen: ReadonlySet<string>,
  sketch: Pick<CycleReadSketch, "key">,
): CycleMapDot | undefined => cycleDotOf(read, seen, sketch.key);

/** How many versions a sketch's text has had, the one that stands included. */
export function cycleSketchVersionsWords(sketch: Pick<CycleReadSketch, "versions">): string {
  const count = (sketch.versions?.length ?? 0) + 1;
  return count === 1 ? "1 version" : `${count} versions`;
}

/** The sketch a sketch follows, and the sketches that follow it, in the cycle's order. */
export function cycleSketchRelated(
  read: Pick<CycleRead, "sketches">,
  sketch: Pick<CycleReadSketch, "letter" | "follows">,
): { parent: CycleReadSketch | undefined; followers: readonly CycleReadSketch[] } {
  return {
    parent: sketch.follows !== undefined ? read.sketches.find((s) => s.letter === sketch.follows) : undefined,
    followers: read.sketches.filter((s) => s.follows === sketch.letter),
  };
}

/**
 * What a reading says about a sketch being a want of its own.
 *
 *   - `proposed`: the model proposed it and the user has not answered. The
 *     reading gives the reason and the two answers; `parent` is the letter it
 *     would keep following.
 *   - `confirmed`: the user confirmed the proposal. The reading gives the
 *     reason and who decided.
 */
export type CycleSketchOwnWant =
  | { kind: "proposed"; reason: string; parent: string }
  | { kind: "confirmed"; reason: string; words: string };

export function cycleSketchOwnWant(
  sketch: Pick<CycleReadSketch, "standing" | "follows" | "proposed" | "confirmed">,
  parent: Pick<CycleReadSketch, "letter"> | undefined,
): CycleSketchOwnWant | null {
  if (sketch.standing === "proposed" && parent !== undefined) {
    return { kind: "proposed", reason: sketch.proposed ?? "", parent: parent.letter };
  }
  if (sketch.confirmed !== undefined && sketch.proposed !== undefined) {
    return {
      kind: "confirmed",
      reason: sketch.proposed,
      words: `Proposed by the model. You confirmed it, ${sketch.confirmed}.`,
    };
  }
  return null;
}

/**
 * The keeper's changes to a sketch that nobody has opened: raising the
 * sketch's reading marks these seen.
 */
export function cycleSketchUnseen(
  read: Pick<CycleRead, "keeper">,
  seen: ReadonlySet<string>,
  sketch: Pick<CycleReadSketch, "key">,
): readonly string[] {
  return read.keeper.acts.filter((a) => a.on === sketch.key && !seen.has(a.id)).map((a) => a.id);
}

/** How wide a sketch's reading stands, in px, on either host. */
export const CYCLE_READING_WIDTH = 420;

/**
 * How tall a sketch's reading may stand before it scrolls: three fifths of
 * the box it is read within, the card on the shade and the visible canvas
 * beside the sidebar.
 */
export const cycleReadingMaxBlock = (within: number): number => Math.max(0, Math.floor((within * 3) / 5));

// ---------------------------------------------------------------------------
// What an arc opens to
// ---------------------------------------------------------------------------

/**
 * The one sentence an opened arc shows in place of its steps, saying where it
 * stands; null when it has steps, or while a joined or dropped arc's record
 * has not answered. `steps` is how many steps the arc has to show.
 */
export function cycleArcStandsWords(
  entry: Pick<CycleReadEntry, "state" | "openWaits" | "arc" | "name">,
  steps: number,
  record: Pick<ArcRecord, "status" | "documents"> | undefined,
): string | null {
  if (steps > 0) return null;
  switch (entry.state) {
    case "running":
      return "Devising its plan. Its steps appear once the plan is written.";
    case "ready":
      return "Ready to start: everything it waits on has landed.";
    case "waiting":
      return entry.openWaits.length > 0 ? `Waits on ${entry.openWaits.join(", ")}.` : "Waiting.";
    case "dropped":
      return "Dropped. Starting its brief again brings it back.";
    case "joined":
      // An entry with no arc to name asked for no record, and none will come.
      if (record === undefined) {
        return entry.arc === undefined && entry.name === undefined ? "This arc kept no step list." : null;
      }
      return record.status === "absent" || record.documents.length === 0
        ? "No documents were kept for this arc, so its steps cannot be shown."
        : "This arc kept no step list.";
  }
}

/**
 * The notes an opened arc shows between its steps and its foot, each present
 * only when there is one: the gate the user owes, the brief that may be
 * stale, and the arc no list named.
 */
export interface CycleArcNotes {
  gate?: string;
  stale?: string;
  unlisted?: string;
}

export function cycleArcNotes(
  keeper: Pick<CycleReadKeeper, "stale">,
  entry: Pick<CycleReadEntry, "n" | "note" | "unlisted">,
): CycleArcNotes {
  const stale = keeper.stale?.ahead.includes(entry.n) ? keeper.stale : undefined;
  return {
    ...(entry.note !== undefined ? { gate: entry.note } : {}),
    ...(stale !== undefined
      ? {
          stale: `${stale.landed.length === 1 ? "Arc" : "Arcs"} ${stale.landed.join(", ")} landed on no list after this brief was last changed. The brief may need another look.`,
        }
      : {}),
    ...(entry.unlisted === true ? { unlisted: "No list named this arc. It is not counted in the run." } : {}),
  };
}

/**
 * The atoms at the leading edge of an opened arc's foot: the arc that carries
 * the entry, the session running it, and its brief. The brief is a file to
 * open while it is on disk, and a name when it is not.
 */
export interface CycleArcFootAtoms {
  arc?: string;
  session?: string;
  brief: { path: string } | { name: string };
}

export function cycleArcFootAtoms(
  entry: Pick<CycleReadEntry, "state" | "arc" | "session" | "brief" | "briefPath">,
): CycleArcFootAtoms {
  const carried = entry.arc !== undefined && (entry.state === "running" || entry.state === "joined");
  return {
    ...(carried ? { arc: entry.arc } : {}),
    ...(entry.state === "running" && entry.session !== undefined ? { session: entry.session } : {}),
    brief: entry.briefPath !== undefined ? { path: entry.briefPath } : { name: entry.brief },
  };
}

// ---------------------------------------------------------------------------
// Where a dot goes
// ---------------------------------------------------------------------------

/** The dot an arc's line wears by its number: the one its map tile wears. */
export const cycleLineDot = (
  read: CycleRead,
  seen: ReadonlySet<string>,
  entry: Pick<CycleReadEntry, "key" | "n">,
): CycleMapDot | undefined => cycleDotOf(read, seen, entry.key, entry.n);

/**
 * The dot the card's chevron wears. Beside the kinds an arc's line wears, it
 * may be `running`: an arc that is running and has no line of its own.
 */
export type CycleChevronDot = CycleMapDot | "running";

/** Which dot is drawn when hidden arcs call for more than one, strongest first. */
const CHEVRON_DOT_ORDER: readonly CycleChevronDot[] = ["fresh", "proposed", "stale", "running"];

/**
 * The dot on the card's chevron: what the arcs with no line of their own
 * would have shown. `shown` is the entries that have a line now, so an
 * opened cycle, which shows them all, has no dot. A hidden arc's own dot is
 * carried up, and a hidden arc that is running is a dot by itself; something
 * that needs the user outranks one that is only running.
 */
export function cycleChevronDot(
  read: CycleRead,
  seen: ReadonlySet<string>,
  shown: readonly Pick<CycleReadEntry, "n">[],
): CycleChevronDot | undefined {
  const lines = new Set(shown.map((e) => e.n));
  const dots = new Set<CycleChevronDot>();
  for (const entry of read.entries) {
    if (lines.has(entry.n)) continue;
    const dot = cycleLineDot(read, seen, entry);
    if (dot !== undefined) dots.add(dot);
    if (entry.state === "running") dots.add("running");
  }
  return CHEVRON_DOT_ORDER.find((dot) => dots.has(dot));
}
