/**
 * cycle-lines — the rules of a cycle's arc lines and its sketches' seals:
 * which arcs a glance shows, what one line says, where a dot goes, and what a
 * sketch's reading holds.
 *
 * A cycle surface draws an arc as one line: its number, its title, and how it
 * stands. Both surfaces draw a cycle's map; under it the card shows the arc
 * picked on the map and a line for each running arc, or, with the map put
 * away, the arcs in hand and every arc pressed open; and the shade shows one
 * line. Both read these rules, so the two surfaces cannot disagree about which
 * arc is in hand or what its line says.
 *
 * Pure: no React, no DOM, no store.
 *
 * @module components/tugways/cycle-surface/cycle-lines
 */

import type { CycleMapDot, CycleMapShelf } from "@/components/tugways/cycle-surface/cycle-map";
import { CYCLE_BRIEFING, cycleEntryBriefing, cycleEntryElsewhere, cycleProjectName, cycleReadyWords } from "@/components/tugways/cycle-surface/cycle-read";
import type {
  CycleRead,
  CycleReadEntry,
  CycleStartedFrom,
  CycleWorkedBy,
  CycleReadKeeper,
  CycleReadShelf,
  CycleReadSketch,
} from "@/components/tugways/cycle-surface/cycle-read";
import { cycleDotOf } from "@/components/tugways/cycle-surface/cycle-surface-view";
import { cycleWaitsRuns, cycleWaitsRunText } from "@/components/tugways/cycle-surface/cycle-waits-runs";
import type { ArcRecord } from "@/lib/arc-read-store";
import {
  ARC_COMMAND,
  arcCommandArgs,
  BRIEF_COMMAND,
  briefCommandArgs,
  briefCommandText,
  briefPromptArgs,
  entryStatedArc,
  SPIKE_COMMAND,
  spikePromptArgs,
} from "@/lib/arc-statement";
import type { SpikeWire } from "@/lib/changeset-types";
import type { ArcTrackModel } from "@/lib/arc-track-model";
import { stubCountWords } from "@/lib/cycle-count-words";

// ---------------------------------------------------------------------------
// Which arcs are in hand
// ---------------------------------------------------------------------------

/** The host a cycle is drawn on: the sidebar card, or the Session card's shade. */
export type CycleLinesHost = "rail" | "shade";

/**
 * How many running arcs get a line of their own on the card. `every` gives
 * each running arc a line, so a cycle with two arcs running is three lines.
 * `first` gives only the first a line; the others are tiles on the map, and
 * a press opens a line for one.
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
 * first, then the same order. A stub is never in hand: it is not
 * the next thing to run, and the lowest-numbered one is no more next than any
 * other. Empty when no briefed entry is left to land; see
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
 * Whether the order among these stubs is open: none of them waits
 * on another of them that has not joined. Only then may a surface say they
 * can be briefed in any order.
 */
export function cycleStubOrderOpen(entries: readonly Pick<CycleReadEntry, "n" | "openWaits">[]): boolean {
  const held = new Set(entries.map((e) => e.n));
  return entries.every((e) => e.openWaits.every((n) => !held.has(n)));
}

/**
 * The one quiet sentence a cycle shows in place of an arc line when no
 * briefed entry is left to land. With stubs, it says how many
 * need a brief, and that any may be picked when their order is open; without
 * them, the cycle is kept open only by a sketch no arc has come from yet.
 */
export function cycleNoArcWords(read: Pick<CycleRead, "total" | "entries">): string {
  const stubs = read.entries.filter((e) => e.state === "stub");
  if (stubs.length > 0) {
    const need = `${stubCountWords(stubs.length)} ${stubs.length === 1 ? "needs" : "need"} a brief`;
    const any = stubs.length > 1 && cycleStubOrderOpen(stubs) ? "; pick any" : "";
    return `Nothing is ready. ${need}${any}.`;
  }
  return read.total === 0 ? "No arc yet" : "Nothing left to land. A sketch has no arc yet.";
}

// ---------------------------------------------------------------------------
// The shelves
// ---------------------------------------------------------------------------

/**
 * The heading of the shelf of spikes and checklists, which says what puts
 * them there: `2 beside the work · nothing waits on them`.
 */
export function cycleShelfHeading(shelf: Pick<CycleReadShelf, "members">): string {
  return `${shelf.members.length} beside the work · nothing waits on ${shelf.members.length === 1 ? "it" : "them"}`;
}

/**
 * The heading over the stubs' plane: how many stubs the cycle holds, and how
 * many of them can be briefed now: `17 stubs · 3 can be briefed`. A lone
 * stub says `1 stub · can be briefed`, and with none ready the heading says
 * so: `4 stubs · none can be briefed yet`, or, while a session is writing one
 * of their briefs, that instead: `4 stubs · 1 being briefed`.
 */
export function cycleStubsHeading(
  read: Pick<CycleRead, "stubs" | "briefable"> & { entries: readonly Pick<CycleReadEntry, "state" | "stub">[] },
): string {
  const count = stubCountWords(read.stubs);
  const ready = read.briefable.length;
  if (ready === 0) {
    const briefing = read.entries.filter(cycleEntryBriefing).length;
    if (briefing > 0) return `${count} · ${read.stubs === 1 ? "" : `${briefing} `}being briefed`;
    return `${count} · ${read.stubs === 1 ? "cannot" : "none can"} be briefed yet`;
  }
  return read.stubs === 1 ? `${count} · can be briefed` : `${count} · ${ready} can be briefed`;
}

/** The shelves as the map draws them: each one's key, heading and marks. */
export const cycleMapShelvesOf = (read: Pick<CycleRead, "shelves">): CycleMapShelf[] =>
  read.shelves.map((shelf) => ({ key: shelf.key, heading: cycleShelfHeading(shelf), members: shelf.members }));

// ---------------------------------------------------------------------------
// What one line says
// ---------------------------------------------------------------------------

/**
 * A line's title: a stub's promised work; else the entry's own
 * name where it has one, else its brief's title.
 */
export const cycleLineTitle = (entry: Pick<CycleReadEntry, "label" | "title" | "stub">): string =>
  entry.stub?.text ?? entry.label ?? entry.title;

/**
 * The line's title cut to its short name: what stands before its first
 * colon, which is where a brief's title sets its subtitle. A title with no
 * colon, or nothing before one, is its own short name, and so is a spike's or
 * a checklist's.
 */
export const cycleLineShortTitle = (entry: Pick<CycleReadEntry, "label" | "title" | "stub" | "kind">): string => {
  const title = cycleLineTitle(entry);
  // A question or a list's name has no subtitle, so a colon in one cuts nothing.
  if (entry.kind !== undefined) return title;
  const colon = title.indexOf(":");
  const short = colon > 0 ? title.slice(0, colon).trim() : "";
  return short.length > 0 ? short : title;
};

/**
 * How an arc stands, at the trailing edge of its line.
 *
 *   - `track`: a running arc with a track. The line draws the complete track,
 *     the phase's glyph, and the phase's word and fraction.
 *   - `state`: a state said as a word, with its glyph where it has one:
 *     Running (no track yet), Ready, Joined, or Dropped.
 *   - `words`: a waiting arc: `after` and the numbers it still waits on, or,
 *     with no wait open, its note, else `Not ready`; a stub,
 *     `Stub`, or `Briefing…` while a live session writes it, on a
 *     row of its own under the name ({@link cycleLineStacked}); a finished
 *     spike or checklist, `Answered` or `All settled`; an open one with
 *     nothing to wait on, `Waiting for an answer` or `Open`. A bare
 *     "Waiting" is drawn for no entry: it never said what was waited on.
 */
export type CycleLineMark =
  | { kind: "track"; track: ArcTrackModel }
  | { kind: "state"; state: "running" | "ready" | "joined" | "dropped" }
  | { kind: "words"; text: string };

/** The mark an entry's line ends in. */
export function cycleLineMark(
  entry: Pick<CycleReadEntry, "state" | "track" | "openWaits" | "note"> &
    Partial<Pick<CycleReadEntry, "stub" | "sentence" | "kind" | "spike">>,
): CycleLineMark {
  if (entry.state === "stub") {
    return { kind: "words", text: entry.stub?.takenBy !== undefined ? CYCLE_BRIEFING : "Stub" };
  }
  if (entry.state === "waiting") {
    if (entry.openWaits.length === 0) return { kind: "words", text: entry.note ?? "Not ready" };
    const runs = cycleWaitsRuns(entry.openWaits.map((n) => ({ n })));
    return { kind: "words", text: `after ${runs.map(cycleWaitsRunText).join(", ")}` };
  }
  if (entry.state === "done") return { kind: "words", text: entry.sentence ?? "Settled" };
  // Nothing is started on a spike or a checklist, so neither is Ready.
  if (entry.state === "ready" && entry.kind !== undefined) {
    return { kind: "words", text: entry.note ?? cycleReadyWords(entry) };
  }
  if (entry.state === "running" && entry.track !== null) return { kind: "track", track: entry.track };
  return { kind: "state", state: entry.state };
}

/**
 * Whether a line's mark takes a row of its own under the name: a running
 * arc's track, and a stub's `Stub`, which is the one
 * place the line says it (its opened reading says nothing more).
 */
export const cycleLineStacked = (entry: Pick<CycleReadEntry, "state" | "track" | "openWaits" | "note">): boolean =>
  entry.state === "stub" || cycleLineMark(entry).kind === "track";

/** Whether a line is drawn muted: a dropped entry's is. */
export const cycleLineMuted = (entry: Pick<CycleReadEntry, "state">): boolean => entry.state === "dropped";

// ---------------------------------------------------------------------------
// The card: a cycle's own line, and what a press opens under its map
// ---------------------------------------------------------------------------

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
 * The arcs that stay open when the lines change: those still among `lines`.
 * An arc with no line of its own cannot be open. Nothing closed gives back
 * the same array.
 */
export function cycleLedgerKeeps(
  lines: readonly Pick<CycleReadEntry, "key">[],
  open: readonly string[],
): readonly string[] {
  const kept = open.filter((key) => lines.some((e) => e.key === key));
  return kept.length === open.length ? open : kept;
}

/**
 * What a press on an arc's line leaves open in its cycle: that arc toggled,
 * and nothing else. Nothing closes because something else opened, and no
 * modifier changes the rule; closing every arc at once is the cycle menu's
 * Close All Arcs.
 */
export function cycleLedgerPress(open: readonly string[], key: string): readonly string[] {
  return open.includes(key) ? open.filter((k) => k !== key) : [...open, key];
}

// ---------------------------------------------------------------------------
// The card's map: the arcs in hand, and the arcs pressed open
// ---------------------------------------------------------------------------

/**
 * The arcs with a line under a cycle's map on the card: the running ones, in
 * number order, and above them the arc picked on the map when it is not one of
 * them. A line is its arc's page, folded: a running arc's is always there, and
 * any other's only while it is open.
 */
export function cycleCardUnder(
  read: Pick<CycleRead, "entries">,
  open: readonly string[],
  running: CycleRunningLines = CYCLE_RUNNING_LINES,
): readonly CycleReadEntry[] {
  const runs = read.entries.filter((e) => e.state === "running").sort((a, b) => a.n - b.n);
  const lines = running === "every" ? runs : runs.slice(0, 1);
  return [...read.entries.filter((e) => open.includes(e.key) && !lines.includes(e)), ...lines];
}

/**
 * The arcs with a line on the card while a cycle's map is put away, in number
 * order: the arcs in hand, and every arc pressed open, since there is no tile
 * to open under. An arc not in hand has a line only while it is open, so
 * closing it takes its line away; an arc in hand keeps its line, closed. A key
 * the cycle no longer holds draws nothing.
 */
export function cycleCardLines(
  read: Pick<CycleRead, "entries" | "now" | "next">,
  open: readonly string[],
  running: CycleRunningLines = CYCLE_RUNNING_LINES,
): readonly CycleReadEntry[] {
  const hand = cycleArcsInHand(read, "rail", running);
  return read.entries
    .filter((e) => hand.includes(e) || open.includes(e.key))
    .sort((a, b) => a.n - b.n);
}

/**
 * What a press on a tile of the card's map leaves open in its cycle: that arc
 * alone, or nothing when it was open. The map picks, and what is picked opens
 * in the one place under it. A key that is not one of the cycle's entries (a
 * seal's) leaves the open arcs as they are.
 */
export function pressCycleCardTile(
  read: Pick<CycleRead, "entries">,
  open: readonly string[],
  key: string,
): readonly string[] {
  if (!read.entries.some((e) => e.key === key)) return open;
  return open.includes(key) ? [] : [key];
}

/** What a press on an arc's line leaves open while the map is put away: that arc toggled, beside any others. */
export const pressCycleCardLine = (open: readonly string[], key: string): readonly string[] =>
  cycleLedgerPress(open, key);

/**
 * The open arcs the read still holds: an arc that left the cycle is closed.
 * Every open arc has a line of its own on the card, so nothing else closes
 * one. Nothing closed gives back the same array.
 */
export const cycleCardKeeps = (read: Pick<CycleRead, "entries">, open: readonly string[]): readonly string[] =>
  cycleLedgerKeeps(read.entries, open);

/**
 * The arcs open on the card: every one still held while the map is put away,
 * and the last opened alone while it is shown, since one place under the map
 * holds what is open.
 */
export function cycleCardOpen(
  read: Pick<CycleRead, "entries">,
  open: readonly string[],
  mapHidden: boolean,
): readonly string[] {
  const kept = cycleCardKeeps(read, open);
  return mapHidden || kept.length < 2 ? kept : kept.slice(-1);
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
  entry: Pick<CycleReadEntry, "state" | "openWaits" | "arc" | "name" | "note" | "project" | "arcProject">,
  steps: number,
  record: Pick<ArcRecord, "status" | "documents"> | undefined,
): string | null {
  if (steps > 0) return null;
  switch (entry.state) {
    case "running":
      return "Devising its plan. Its steps appear once the plan is written.";
    case "ready": {
      const project = cycleEntryElsewhere(entry);
      const where = project !== undefined ? ` in ${cycleProjectName(project)}` : "";
      return `Ready to start${where}: everything it waits on has landed.`;
    }
    case "waiting":
      if (entry.openWaits.length > 0) return `Blocked by ${entry.openWaits.join(", ")}.`;
      return entry.note !== undefined ? `Not ready: ${entry.note}.` : "Not ready.";
    case "stub":
      // The line already says `Stub`, and the rows and the verbs
      // under it say how: a sentence here would say it a second time.
      return null;
    case "dropped":
      return "Dropped. Starting its brief again brings it back.";
    case "done":
      // The line already says `Answered` or `All settled`.
      return null;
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
 * The atoms at the leading edge of an opened arc's foot: the arc that carries
 * the entry, the session running it, and its brief. The brief is a file to
 * open while it is on disk, and a name when it is not. A landed arc has no
 * session running it: `workedBy` names the ones that did the work, and
 * `startedFrom` the one that queued it.
 */
export interface CycleArcFootAtoms {
  arc?: string;
  session?: string;
  workedBy?: readonly CycleWorkedBy[];
  startedFrom?: CycleStartedFrom;
  brief: { path: string } | { name: string };
}

export function cycleArcFootAtoms(
  entry: Pick<CycleReadEntry, "state" | "arc" | "session" | "workedBy" | "startedFrom" | "brief" | "briefPath">,
): CycleArcFootAtoms {
  const carried = entry.arc !== undefined && (entry.state === "running" || entry.state === "joined");
  return {
    ...(carried ? { arc: entry.arc } : {}),
    ...(entry.state === "running" && entry.session !== undefined ? { session: entry.session } : {}),
    ...(entry.state === "joined" && entry.workedBy !== undefined ? { workedBy: entry.workedBy } : {}),
    ...(entry.startedFrom !== undefined ? { startedFrom: entry.startedFrom } : {}),
    brief: entry.briefPath !== undefined ? { path: entry.briefPath } : { name: entry.brief },
  };
}

// ---------------------------------------------------------------------------
// What a stub opens to
// ---------------------------------------------------------------------------

/**
 * What a stub's opening names in place of its brief, one named
 * row each: `Promised by`, the brief that promised the work (a file to open
 * while it is on disk, a name when it is not); `Group`, when a person gave
 * one; and `after`, every entry it waits on, by number. Empty on any entry
 * that is not a stub.
 */
export type CycleArcStubRow =
  | { name: "Promised by"; brief: { path: string } | { name: string } }
  | { name: "Group"; text: string }
  | { name: "after"; text: string };

export function cycleArcStubRows(
  entry: Pick<CycleReadEntry, "state" | "stub" | "group" | "waits">,
): CycleArcStubRow[] {
  if (entry.state !== "stub" || entry.stub === undefined) return [];
  const { stub } = entry;
  const rows: CycleArcStubRow[] = [
    {
      name: "Promised by",
      brief: stub.briefPath !== undefined ? { path: stub.briefPath } : { name: stub.brief },
    },
  ];
  if (entry.group !== undefined && entry.group !== "") rows.push({ name: "Group", text: entry.group });
  if (entry.waits.length > 0) rows.push({ name: "after", text: entry.waits.join(", ") });
  return rows;
}

/**
 * The command that starts an entry, and the project it runs in: the entry's
 * own, else the cycle's. The brief is named by its path in that project, so
 * the command opens the arc there and nowhere else. No project is named for a
 * cycle whose checkout is not known.
 */
export function cycleStartCommand(
  read: Pick<CycleRead, "projectDir">,
  entry: Pick<CycleReadEntry, "name" | "brief" | "project">,
): { name: string; args: string; projectDir?: string } {
  const projectDir = entry.project ?? read.projectDir;
  return {
    name: ARC_COMMAND,
    args: arcCommandArgs(entryStatedArc(entry)),
    ...(projectDir !== "" ? { projectDir } : {}),
  };
}

/**
 * Whether a session in the project `dir` can take an entry's Start in its own
 * prompt. It can for an entry of its own project, and for one of the cycle's
 * unless the cycle says `dir` is another: a session running an entry
 * elsewhere shows the cycle too, and the command would not resolve there.
 */
export function cycleStartsIn(
  read: Pick<CycleRead, "entries">,
  entry: Pick<CycleReadEntry, "project">,
  dir: string | undefined,
): boolean {
  if (entry.project !== undefined) return entry.project === dir;
  return !read.entries.some((e) => dir !== undefined && (e.project === dir || e.arcProject === dir));
}

/**
 * The command that briefs a stub: its name, its bare address
 * (`args`), the text the opened row prints (`text`, the form a person types),
 * and the sentence Brief leaves in a new session's prompt after the name
 * (`prompt`, which ends on the same address). All are composed here, so the
 * address cannot differ between them.
 */
export function cycleBriefCommand(
  read: Pick<CycleRead, "id"> & Partial<Pick<CycleRead, "name">>,
  entry: Pick<CycleReadEntry, "n"> & Partial<Pick<CycleReadEntry, "stub">>,
): { name: string; args: string; text: string; prompt: string } {
  const at = { cycle: read.id, n: entry.n };
  const prompt = briefPromptArgs({
    ...at,
    ...(entry.stub !== undefined ? { text: entry.stub.text } : {}),
    ...(read.name !== undefined ? { cycleName: read.name } : {}),
  });
  return { name: BRIEF_COMMAND, args: briefCommandArgs(at), text: briefCommandText(at), prompt };
}

/** The command the Spike button leaves in a new session's prompt. `at` is the spike's place, when it is on a cycle. */
export function cycleSpikeCommand(
  spike: Pick<SpikeWire, "id" | "title">,
  at?: { read: Pick<CycleRead, "id" | "name">; entry: Pick<CycleReadEntry, "n"> },
): { name: string; args: string } {
  const place = at !== undefined ? { cycle: at.read.id, n: at.entry.n, cycleName: at.read.name } : {};
  return { name: SPIKE_COMMAND, args: spikePromptArgs({ id: spike.id, title: spike.title, ...place }) };
}
