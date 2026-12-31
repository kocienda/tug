/**
 * cycle-read — the one reading of a cycle that every cycle surface draws, and
 * the one function that makes it from a cycle on the wire.
 *
 * `CycleRead` is the seam between a cycle surface and whatever feeds it: the
 * product builds one from a `CycleWire` with {@link readCycle}, and a fixture
 * builds one by hand. A surface that took the wire type could not be fed a
 * fixture, and one fed a fixture-only type could not be mounted.
 *
 * Pure: no React, no DOM, and no store read but the line store's default
 * `lineOf`, which the context replaces in a test.
 *
 * The rules held here, each with one answer for every surface:
 *
 *   - **Here and elsewhere.** A running entry is the surface's session's when
 *     its arc is the one that session is bound to, or when its bound session
 *     is that session's segment or line. Bound to any other it is elsewhere;
 *     bound to none it is running with nobody to name. A Session card's
 *     session is its own; the sidebar card's is the one it follows.
 *   - **The arc behind a running entry.** Found by the owner key both wear in
 *     one frame, among arcs with a branch and then among arcs that are still
 *     documents, so a devising arc has its track like any other.
 *   - **Waits.** A wait on an entry that has joined is met, and a wait on a
 *     number the cycle does not hold is not something to wait for.
 *   - **Spikes and checklists.** One an entry waits on is in the map's graph;
 *     one nothing waits on stands on a shelf beside the work. A tile's waits
 *     are the ones the map draws: a wait on a spike that informs gives way to
 *     that spike's own. An entry's `waits` stay as the record holds them.
 *   - **Sketches.** Every letter has a row and a seal: the ones the record
 *     names, then any an entry names that the record lacks.
 *   - **The headline.** An entry's own name is the label a person gave it,
 *     and its title is its brief's title, else its brief's file name. Neither
 *     is ever the arc's name. A stub has no brief, so its title
 *     is the work it holds, in a few words.
 *   - **Lineage and the keeper.** Filled only from what the wire carries. A
 *     field the wire lacks is absent from the read, never invented. A keeper
 *     act or a correction is held on the row its subject names; one whose
 *     subject is the cycle, or a row the cycle no longer holds, or that says
 *     no subject at all, has no row and is not in the read.
 *
 * @module components/tugways/cycle-surface/cycle-read
 */

import { cycleCountText, cycleWireCounts, sameSession } from "@/components/tugways/cards/session-cycle-shade-model";
import type { CycleMapSketch, CycleMapTile, CycleMapTileState } from "@/components/tugways/cycle-surface/cycle-map";
import {
  cycleMapPlanes,
  entryKey,
  headsOf,
  placeCycleWork,
  sketchKey,
  type CycleMapPlanes,
} from "@/components/tugways/cycle-surface/cycle-map-layout";
import { arcTrackModelFromEntry, type ArcTrackModel } from "@/lib/arc-track-model";
import { emblemTint } from "@/lib/emblems";
import type {
  ArcChangesetEntry,
  ArcStep,
  ChecklistWire,
  CycleActWire,
  CycleEntryKind,
  CycleEntryState,
  CycleEntryWire,
  CycleStubWire,
  CycleSketchWire,
  CycleSubjectWire,
  CycleWire,
  DocumentArcEntry,
  SpikeWire,
  WorkspacesChangesetSnapshot,
} from "@/lib/changeset-types";
import { documentArcTrackModel } from "@/lib/document-arc-entry";
import { entrySubject, type ConversationSubject } from "@/lib/work-conversation";

// ---------------------------------------------------------------------------
// The read
// ---------------------------------------------------------------------------

/** Where a running entry runs, as the surface's session sees it. */
export type CycleReadWhere = "here" | "elsewhere" | "unbound";

/** One entry of a cycle, as its row, its tile and the footer read it. */
/** A session that worked a landed arc, and when it first did. */
export interface CycleWorkedBy {
  session: string;
  callsign?: string;
  at: string;
}

/** The session that queued an entry, and the turn it said so in. */
export interface CycleStartedFrom {
  session: string;
  turn?: number;
  /** Whose conversation holds that turn: what its opening time is asked for by. */
  subject?: ConversationSubject;
}

export interface CycleReadEntry {
  n: number;
  /** The key its tile and its row share: `entryKey(n)`. */
  key: string;
  /** The arc's own name, as the list that stated it called it. Absent when nobody gave one. */
  label?: string;
  /** Its brief's title, else its brief's file name. */
  title: string;
  /** The name of the arc that carries the entry, once one does. */
  arc?: string;
  /** When that arc's generation started: with its name, what its record is asked for by. */
  arcCreated?: string;
  /** The project whose arc log holds that arc, when it is not the cycle's
   *  own: what its record and its commit are read from. */
  arcProject?: string;
  /** The commit that arc joined as, in the log's short spelling; present
   *  exactly while the entry reads joined. */
  joinedAs?: string;
  /** The name the entry was queued under, or its arc's: what an arc command names. */
  name?: string;
  /** Its brief's path, relative to the entry's project. */
  brief: string;
  /** The project its brief is in and its arc runs in, when it is not the
   *  cycle's own: where Start opens it. */
  project?: string;
  /** Its brief's absolute path, present only while the file is on disk: what a file link opens. */
  briefPath?: string;
  /** What an entry that is no arc is; absent on an arc's entry and on a stub. */
  kind?: "spike" | "checklist";
  /** The spike the entry is, whole; absent on one whose record is gone. */
  spike?: SpikeWire;
  /** The entries that spike's answer suggests dropping that can still be dropped. */
  suggested?: readonly number[];
  /** The checklist the entry is, whole; absent on one whose record is gone. */
  checklist?: ChecklistWire;
  /** What a brief promised, present exactly on a stub: the work and the brief that promised it. */
  stub?: CycleReadStub;
  /** The group a person gave the entry, a short label. */
  group?: string;
  /** Every entry it waits on, by number, as the record holds them. */
  waits: readonly number[];
  /** The waits still open: on an entry the cycle holds that has not met them. */
  openWaits: readonly number[];
  /** The letters of the sketches it came from. */
  from: readonly string[];
  state: CycleEntryState;
  /** Where it runs; null when it is not running. */
  where: CycleReadWhere | null;
  /** The session bound to its running arc. */
  session?: string;
  /** That session's callsign, when the ledger has named it. */
  callsign?: string;
  /** The sessions that worked its landed arc, one per line. Never a live one: that is `session`. */
  workedBy?: readonly CycleWorkedBy[];
  /** The session that queued it, when one stated it and may be named. */
  startedFrom?: CycleStartedFrom;
  note?: string;
  /** True for work that landed in the run without any list having named it. */
  unlisted?: boolean;
  /** How the entry stands, in one sentence. A tile's label ends with it. */
  sentence: string;
  /** The owner key of its arc, present only while the arc runs. */
  ownerId?: string;
  /** Its arc's row in the same frame, when the arc has a branch. */
  arcEntry: ArcChangesetEntry | null;
  /** Its arc's paperwork row, when the arc is documents and no branch. */
  planEntry: DocumentArcEntry | null;
  /** A running entry's track: its arc row's, else its paperwork's. */
  track: ArcTrackModel | null;
  /** A running entry's steps, from its arc row. Empty without a ledger. */
  steps: readonly ArcStep[];
}

/** A checkout's display name: the last part of its path. */
export function cycleProjectName(dir: string): string {
  return dir.split("/").filter((part) => part.length > 0).pop() ?? dir;
}

/**
 * The project an entry's work is in, when that is not the cycle's own: the
 * one its arc is in once an arc carries it, else its brief's. Undefined for
 * the cycle's own, which every surface leaves unsaid, and so for an arc that
 * runs there on a brief from another project.
 */
export const cycleEntryElsewhere = (
  entry: Pick<CycleReadEntry, "arc" | "project" | "arcProject">,
): string | undefined => (entry.arc !== undefined ? entry.arcProject : entry.project);

/** What a brief promised for a stub. */
export interface CycleReadStub {
  /** The promised work, in the promising brief's words. */
  text: string;
  /** The promising brief's path, relative to the project. */
  brief: string;
  /** The promising brief's absolute path, present only while the file is on disk. */
  briefPath?: string;
  /** The promising brief's title, when the wire carries it. */
  briefTitle?: string;
  /** The live session writing the brief, once `/brief <cycle>/<n>` took the entry up. */
  takenBy?: string;
  /** That session's callsign, when the ledger has named it. */
  takenCallsign?: string;
}

/** One place something was written from: a turn of a session, and what was said there. */
export interface CycleReadSource {
  session: string;
  turn: number;
  /** The words said in that turn; empty when they were not kept. */
  said: string;
}

/** A sketch's own text as it stood earlier. */
export interface CycleReadVersion {
  id: string;
  want: string;
  text: string;
  /** When it was written, as the surface shows it. */
  when: string;
  /** The turn it was written from, when the read knows one. */
  source?: CycleReadSource;
}

/**
 * How a sketch stands to the others on its cycle: it `follows` an earlier
 * one, it follows one with a proposal waiting that it is a want of its own
 * (`proposed`), or it is a want of its `own`.
 */
export type CycleReadStanding = "follows" | "proposed" | "own";

/** One sketch of a cycle, as its row and its seal read it. */
export interface CycleReadSketch {
  /** Its record's id; absent on a letter the cycle holds no sketch for. */
  id?: string;
  letter: string;
  /** The key its seal and its row share: `sketchKey(letter)`. */
  key: string;
  /** What the sketch wants, on one line's worth; empty when the store holds no text. */
  want: string;
  /** The whole sketch; empty when the store holds no text. */
  text: string;
  /** The numbers of the entries that came from it. */
  entries: readonly number[];
  /** Dropped by hand: no entry will come from it. */
  dropped?: boolean;
  /** When it was put on the cycle, as the surface shows it. */
  when?: string;
  /** Whether it was written while its conversation went on or filled in afterwards. */
  written?: "at-the-time" | "afterwards";
  sources?: readonly CycleReadSource[];
  /** Its text as it stood before, newest first. */
  versions?: readonly CycleReadVersion[];
  /**
   * How it stands, read once here: every mark that draws the sketch beside
   * another takes this, and none works it out again.
   */
  standing: CycleReadStanding;
  /**
   * The letter of the sketch this one follows, when the cycle holds that
   * sketch. Absent, it is a want of its own.
   */
  follows?: string;
  /** The model's reason for proposing it as a want of its own. */
  proposed?: string;
  /** When the user confirmed that proposal. */
  confirmed?: string;
}

/** One change the keeper made, and the sketch or arc it made it to. */
export interface CycleReadAct {
  id: string;
  /** The key of the row it changed: a sketch's or an entry's. */
  on: string;
  /** The words the row's mark wears. */
  mark: string;
  what: string;
  why: string;
  when: string;
  evidence: readonly CycleReadSource[];
}

/** Something the user told the keeper not to do again, kept on what it concerns. */
export interface CycleReadPin {
  on: string;
  /** What the keeper will no longer do, as a sentence. */
  holds: string;
  /** The turn the user said it in, when one is named. */
  source?: CycleReadSource;
}

/** Unlisted work that landed since a brief still ahead was last changed. */
export interface CycleReadStale {
  /** The numbers of the unlisted entries that landed. */
  landed: readonly number[];
  /** The entries ahead whose briefs are older than that. */
  ahead: readonly number[];
}

/** The keeper's last run, when something in it went wrong. */
export interface CycleReadRun {
  /** When it ran, as the surface shows it. */
  when: string;
  /** Why the whole run failed, when it did. */
  failed?: string;
  /** Each change it returned that was dropped or refused. */
  rejected: readonly { what: string; reason: string }[];
}

/** What the keeper did to a cycle, and what it could not do. */
export interface CycleReadKeeper {
  acts: readonly CycleReadAct[];
  pins: readonly CycleReadPin[];
  stale?: CycleReadStale;
  run?: CycleReadRun;
}

/** The shelf under the map's graph, as the map draws it and its heading reads it. */
export interface CycleReadShelf {
  /** The key the shelf is drawn under. */
  key: string;
  /** The spikes and checklists nothing waits on, in number order. */
  members: readonly number[];
}

/** The one reading every cycle surface draws: the rows, the tiles and the seals. */
export interface CycleRead {
  /** The cycle's id: the key a surface holds its view of the cycle under. */
  id: string;
  name: string;
  /** The cycle's emblem id; absent while tugcast has not given it one. */
  emblem?: string;
  /** The emblem's tint, a series hue 1 to 8; absent for the ink. */
  tint?: number;
  /** The checkout the cycle belongs to: where a row asks for its arc's record. */
  projectDir: string;
  /**
   * The project's display name, when the surface lists cycles of more than
   * one project and so has to say which this one is in. Absent on a surface
   * whose cycles are all its own project's.
   */
  project?: string;
  /** How many entries have joined. */
  landed: number;
  /**
   * How many arcs there are: the entries, less the stubs, spikes and
   * checklists. A dropped arc is one of them and never landed.
   */
  total: number;
  /** How many spikes are still to be answered, counted beside `total`. */
  questions: number;
  /** How many checklist items are settled, of `items`, counted beside `total`. */
  checked: number;
  items: number;
  /** How many entries are stubs, counted beside `total`. */
  stubs: number;
  /** The whole count in words, "2/5 landed · 1 open question · 14 stubs" ({@link cycleCountText}). */
  landedText: string;
  /** Every entry is settled: joined or dropped. */
  atRest: boolean;
  /**
   * The cycle is finished and waits for the user's move to Completed, as
   * tugcast read it: every entry settled, something landed, not yet moved.
   */
  finished: boolean;
  /** Every entry, in number order. */
  entries: readonly CycleReadEntry[];
  /** Every sketch: the ones the record names, then any letter an entry names that it lacks. */
  sketches: readonly CycleReadSketch[];
  /** The map's tiles: one per entry. */
  tiles: readonly CycleMapTile[];
  /**
   * The shelves under the map's graph: the spikes and checklists nothing
   * waits on, on one shelf. Empty when something waits on every one.
   */
  shelves: readonly CycleReadShelf[];
  /**
   * The map's two planes, each the input its graph is laid from: the briefed
   * entries, and under them the stubs, with a port for each wait that crosses
   * between the two ({@link cycleMapPlanes}).
   */
  planes: CycleMapPlanes;
  /**
   * The stubs that can be briefed now, in number order: each has no open
   * wait, and no live session is writing its brief.
   */
  briefable: readonly number[];
  /** The map's seals: one per sketch. */
  seals: readonly CycleMapSketch[];
  /**
   * The list's rows in order, by key: each entry in number order, with every
   * sketch on its line before it the first time that sketch is met, then any
   * sketch no entry came from.
   */
  keys: readonly string[];
  /** The entries each sketch heads, by letter. */
  heads: ReadonlyMap<string, readonly number[]>;
  /** Each sketch's colour, by letter: its own, or that of the want it follows. */
  hues: ReadonlyMap<string, number>;
  /** Each sketch's line back to its want, the want first and itself last. */
  chains: ReadonlyMap<string, readonly string[]>;
  /** What the surface's session runs on this cycle, or null. */
  now: CycleReadEntry | null;
  /** The sessions other entries run in, each once, in entry order. */
  elsewhere: readonly { id: string; tag: string | null }[];
  /** The first ready arc, else the first ready spike or checklist, or null. */
  next: CycleReadEntry | null;
  /** How many ready entries there are after the first. */
  nextMore: number;
  /** What the keeper did to this cycle, and what it could not do. */
  keeper: CycleReadKeeper;
}

// ---------------------------------------------------------------------------
// What the projection reads beside the cycle
// ---------------------------------------------------------------------------

/** A frame's arcs by owner key: those with a branch, and those still documents. */
export interface CycleArcLookup {
  arcs: ReadonlyMap<string, ArcChangesetEntry>;
  plans: ReadonlyMap<string, DocumentArcEntry>;
}

/** A lookup that holds no arc. */
export const NO_CYCLE_ARCS: CycleArcLookup = { arcs: new Map(), plans: new Map() };

/**
 * Every arc in a frame by its owner key, the key a running entry wears. Two
 * projects opening one repository both carry its arcs; the first in snapshot
 * order wins.
 */
export function cycleArcLookup(snapshot: WorkspacesChangesetSnapshot): CycleArcLookup {
  const arcs = new Map<string, ArcChangesetEntry>();
  const plans = new Map<string, DocumentArcEntry>();
  for (const project of snapshot.projects) {
    for (const entry of project.changesets) {
      if (entry.kind === "arc" && !arcs.has(entry.owner_id)) arcs.set(entry.owner_id, entry);
    }
    for (const entry of project.document_arcs ?? []) {
      if (!plans.has(entry.owner_id)) plans.set(entry.owner_id, entry);
    }
  }
  return { arcs, plans };
}

/** What a surface knows of the session it draws a cycle for. */
export interface CycleReadContext {
  /** The surface's session: a Session card's own, the sidebar card's followed one, or null. */
  session: string | null;
  /** The owner key of the arc that session is bound to, when the surface knows it. */
  boundOwnerId?: string | null;
  /** The display name of the cycle's project, from a surface that names it. */
  project?: string;
  /** The frame's arcs; see {@link cycleArcLookup}. */
  lookup: CycleArcLookup;
  /** A segment's line. Defaults to the deck's line store. */
  lineOf?: (sessionId: string) => string | null;
  /** How an instant on the wire is shown. Defaults to {@link cycleWhenText}. */
  whenOf?: (iso: string) => string;
}

// ---------------------------------------------------------------------------
// The projection
// ---------------------------------------------------------------------------

/**
 * An instant on the wire as a cycle surface shows it: the month and the day,
 * as "Nov 26". Text that is not an instant is shown as it is.
 */
export function cycleWhenText(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  return at.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/**
 * An entry's brief's title, else its brief's file name; a stub's
 * promised work, since it has no brief. A spike or a checklist has its own
 * title, or its kind when its record is gone. Never its arc's name.
 */
function titleOf(entry: CycleEntryWire): string {
  if (entry.kind === "spike") return entry.spike?.title ?? "Spike";
  if (entry.kind === "checklist") return entry.checklist?.name ?? "Checklist";
  if (entry.stub !== undefined) return entry.stub.text;
  if (entry.brief_title !== undefined && entry.brief_title !== "") return entry.brief_title;
  const cut = entry.brief.lastIndexOf("/");
  return cut === -1 ? entry.brief : entry.brief.slice(cut + 1);
}

function whereOf(entry: CycleEntryWire, ctx: CycleReadContext): CycleReadWhere | null {
  if (entry.state !== "running") return null;
  const bound = ctx.boundOwnerId ?? null;
  if (bound !== null && entry.owner_id === bound) return "here";
  if (entry.bound_session === undefined) return "unbound";
  if (ctx.session !== null && sameSession(entry.bound_session, ctx.session, ctx.lineOf)) return "here";
  return "elsewhere";
}

/** What a stub says while a live session is writing its brief. */
export const CYCLE_BRIEFING = "Briefing…";

/** Whether a live session is writing a stub's brief: it is offered Stop, and neither Brief nor Drop until then. */
export function cycleEntryBriefing(entry: Pick<CycleReadEntry, "state" | "stub">): boolean {
  return entry.state === "stub" && entry.stub?.takenBy !== undefined;
}

/**
 * Where an open question is: `asked` with nobody finding out, `running` in a
 * live session, or `leaning`, with an answer for the user to record or not.
 */
export function spikeOpenAt(spike: Pick<SpikeWire, "lean" | "taken_live">): "asked" | "running" | "leaning" {
  if (spike.lean !== undefined) return "leaning";
  return spike.taken_live === true ? "running" : "asked";
}

/** Whether a question can be run now: open, with nobody finding out, and waiting on no other entry. */
export function cycleSpikeRuns(
  spike: Pick<SpikeWire, "state" | "lean" | "taken_live">,
  entry?: Pick<CycleReadEntry, "state">,
): boolean {
  return spike.state === "open" && spikeOpenAt(spike) === "asked" && entry?.state !== "waiting";
}

const SPIKE_OPEN_WORDS = {
  asked: "Waiting for an answer",
  running: "Running in a session",
  leaning: "Ready for your answer",
} as const;

/** How a question stands, in words. */
export function spikeStanding(spike: Pick<SpikeWire, "state" | "lean" | "taken_live">): string {
  if (spike.state === "open") return SPIKE_OPEN_WORDS[spikeOpenAt(spike)];
  return spike.state === "answered" ? "Answered" : "Dropped";
}

/** How an entry stands once nothing it waits on is open, by what it is. */
export function cycleReadyWords(entry: { kind?: CycleEntryKind; spike?: SpikeWire }): string {
  if (entry.kind === "spike") return SPIKE_OPEN_WORDS[entry.spike !== undefined ? spikeOpenAt(entry.spike) : "asked"];
  return entry.kind === "checklist" ? "Open" : "Ready to start";
}

function sentenceOf(entry: CycleEntryWire, where: CycleReadWhere | null, openWaits: readonly number[]): string {
  switch (entry.state) {
    case "joined":
      return "Joined";
    case "running":
      if (where === "here") return "Running in this session";
      return where === "elsewhere" ? "Running in another session" : "Running";
    case "done":
      return entry.kind === "checklist" ? "All settled" : "Answered";
    case "dropped":
      return "Dropped";
    case "ready":
      return entry.note ?? cycleReadyWords(entry);
    case "waiting":
      return openWaits.length > 0 ? `Blocked by ${openWaits.join(", ")}` : (entry.note ?? "Not ready");
    case "stub":
      return entry.stub?.taken_by !== undefined ? CYCLE_BRIEFING : "Stub";
  }
}

/** The state an entry's tile wears: a finished spike or checklist wears a landed arc's check, and a question a session is finding out runs. */
export function cycleTileState({ state, spike }: Pick<CycleReadEntry, "state" | "spike">): CycleMapTileState {
  if (state === "ready" && spike !== undefined && spikeOpenAt(spike) === "running") return "running";
  return state === "done" ? "joined" : state;
}

/** How much of a checklist is settled, from 0 to 1: how full its square is drawn. An empty list is not begun. */
export function checklistFilled(list: Pick<ChecklistWire, "items">): number {
  if (list.items.length === 0) return 0;
  return list.items.filter((item) => item.state !== "open").length / list.items.length;
}

/** The shape an entry's tile wears in place of the disc: a spike's, or a checklist's and how full it is. */
function workFaceOf(entry: CycleEntryWire): Pick<CycleMapTile, "kind" | "filled"> {
  if (entry.kind === "spike") return { kind: "spike" };
  if (entry.kind !== "checklist") return {};
  return { kind: "checklist", filled: entry.checklist !== undefined ? checklistFilled(entry.checklist) : 0 };
}

/** What a tile's label opens with: the kind of an entry that is no arc, which its shape says to the eye. */
const KIND_WORD: Partial<Record<CycleEntryKind, string>> = { spike: "Spike · ", checklist: "Checklist · " };

/** The words before the name of an entry that is no arc, for a reader who cannot see its shape; empty for an arc. */
export const cycleKindLead = (kind: CycleEntryKind | undefined): string => (kind !== undefined ? (KIND_WORD[kind] ?? "") : "");

/** " · in webbo", for an entry whose work is in another project; empty for the cycle's own. */
function elsewhereWords(entry: CycleReadEntry): string {
  const dir = cycleEntryElsewhere(entry);
  return dir !== undefined ? ` · in ${cycleProjectName(dir)}` : "";
}

/** What an entry is called on a tile: its own name when it has one, then its brief's title. */
function calledOf(entry: CycleReadEntry): string {
  return entry.label !== undefined ? `${entry.label} · ${entry.title}` : entry.title;
}

function readStub(wire: CycleStubWire): CycleReadStub {
  return {
    text: wire.text,
    brief: wire.brief,
    ...(wire.brief_path !== undefined ? { briefPath: wire.brief_path } : {}),
    ...(wire.brief_title !== undefined && wire.brief_title !== "" ? { briefTitle: wire.brief_title } : {}),
    ...(wire.taken_by !== undefined && wire.taken_by !== "" ? { takenBy: wire.taken_by } : {}),
    ...(wire.taken_callsign !== undefined && wire.taken_callsign !== "" ? { takenCallsign: wire.taken_callsign } : {}),
  };
}

function readEntry(
  cycle: string,
  entry: CycleEntryWire,
  present: ReadonlySet<number>,
  joined: ReadonlySet<number>,
  ctx: CycleReadContext,
): CycleReadEntry {
  const where = whereOf(entry, ctx);
  // What meets a wait depends on what is waited on, and the server says.
  const openWaits = entry.open_waits ?? entry.waits.filter((n) => present.has(n) && !joined.has(n));
  const running = entry.state === "running";
  const arcEntry = entry.owner_id !== undefined ? (ctx.lookup.arcs.get(entry.owner_id) ?? null) : null;
  const planEntry = entry.owner_id !== undefined ? (ctx.lookup.plans.get(entry.owner_id) ?? null) : null;
  const name = entry.name ?? entry.arc?.name;
  // The wire names an arc's kind too; an entry read here names only the others.
  const kind = entry.kind === "spike" || entry.kind === "checklist" ? entry.kind : undefined;
  const subject = entrySubject(cycle, { n: entry.n, kind, stub: entry.stub });
  return {
    n: entry.n,
    key: entryKey(entry.n),
    ...(entry.label !== undefined && entry.label !== "" ? { label: entry.label } : {}),
    title: titleOf(entry),
    ...(entry.arc !== undefined ? { arc: entry.arc.name } : {}),
    ...(entry.arc?.created !== undefined ? { arcCreated: entry.arc.created } : {}),
    ...(entry.arc?.project !== undefined ? { arcProject: entry.arc.project } : {}),
    ...(entry.joined_as !== undefined ? { joinedAs: entry.joined_as } : {}),
    ...(name !== undefined ? { name } : {}),
    brief: entry.brief,
    ...(entry.project !== undefined && entry.project !== "" ? { project: entry.project } : {}),
    ...(entry.brief_path !== undefined ? { briefPath: entry.brief_path } : {}),
    ...(kind !== undefined ? { kind } : {}),
    ...(entry.spike !== undefined ? { spike: entry.spike } : {}),
    ...(entry.suggested !== undefined ? { suggested: entry.suggested } : {}),
    ...(entry.checklist !== undefined ? { checklist: entry.checklist } : {}),
    ...(entry.stub !== undefined ? { stub: readStub(entry.stub) } : {}),
    ...(entry.group !== undefined && entry.group !== "" ? { group: entry.group } : {}),
    waits: entry.waits,
    openWaits,
    from: entry.from ?? [],
    state: entry.state,
    where,
    ...(entry.bound_session !== undefined ? { session: entry.bound_session } : {}),
    ...(entry.bound_callsign !== undefined ? { callsign: entry.bound_callsign } : {}),
    ...(entry.state === "joined" && entry.worked_by !== undefined && entry.worked_by.length > 0
      ? { workedBy: entry.worked_by.map(({ session_id, ...rest }) => ({ session: session_id, ...rest })) }
      : {}),
    ...(entry.stated_by !== undefined
      ? {
          startedFrom: {
            session: entry.stated_by.session,
            ...(entry.stated_by.turn !== undefined ? { turn: entry.stated_by.turn } : {}),
            ...(entry.stated_by.turn !== undefined && subject !== undefined ? { subject } : {}),
          },
        }
      : {}),
    ...(entry.note !== undefined ? { note: entry.note } : {}),
    ...(entry.listed === false ? { unlisted: true } : {}),
    sentence: sentenceOf(entry, where, openWaits),
    ...(entry.owner_id !== undefined ? { ownerId: entry.owner_id } : {}),
    arcEntry,
    planEntry,
    track: !running
      ? null
      : arcEntry !== null
        ? arcTrackModelFromEntry(arcEntry)
        : planEntry !== null
          ? documentArcTrackModel(planEntry)
          : null,
    steps: running ? (arcEntry?.steps ?? []) : [],
  };
}

/** The first paragraph of a sketch's body: what it says is wanted. */
function wantOf(text: string): string {
  return text.trim().split(/\n\s*\n/)[0]?.trim() ?? "";
}

function readSketch(
  letter: string,
  wire: CycleSketchWire | undefined,
  entries: readonly CycleEntryWire[],
  whenOf: (iso: string) => string,
): CycleReadSketch {
  // A proposal waiting on the user, or the one the user confirmed: the row
  // shows its reason either way, and a confirmation says when.
  const reason = wire?.proposal?.reason ?? wire?.confirmed?.reason;
  const versions = (wire?.versions ?? []).map((v) => ({
    id: `${wire!.id}:v${v.n}`,
    want: wantOf(v.text),
    text: v.text,
    when: whenOf(v.at),
  }));
  return {
    letter,
    key: sketchKey(letter),
    ...(wire !== undefined ? { id: wire.id } : {}),
    want: wire?.want ?? "",
    text: wire?.text ?? "",
    entries: entries.filter((e) => (e.from ?? []).includes(letter)).map((e) => e.n),
    ...(wire?.dropped !== undefined ? { dropped: true } : {}),
    ...(wire !== undefined && wire.added !== "" ? { when: whenOf(wire.added) } : {}),
    ...(wire?.written !== undefined ? { written: wire.written } : {}),
    ...(wire?.sources !== undefined && wire.sources.length > 0
      ? { sources: wire.sources.map((s) => ({ session: s.session, turn: s.turn, said: s.words ?? "" })) }
      : {}),
    ...(versions.length > 0 ? { versions } : {}),
    // A want of its own until the cycle's other sketches are known.
    standing: "own",
    ...(wire?.follows !== undefined ? { follows: wire.follows } : {}),
    ...(reason !== undefined ? { proposed: reason } : {}),
    ...(wire?.confirmed !== undefined ? { confirmed: whenOf(wire.confirmed.at) } : {}),
  };
}

/**
 * Whether this item is offered Drop: an entry that has not started, unless
 * its brief is being written, or a sketch still pending. It is the one reading of that rule on
 * the deck. A row offers Drop by it, and Drop All names what it would drop by
 * it, so neither offers what the writer refuses.
 *
 * An entry may be dropped while it is ready, waiting or a stub. One that is running
 * is carried by an open arc, which is discarded instead; one that has joined
 * has landed; one already dropped, by hand or by its arc's discard, is
 * settled. A stub a live session is writing the brief for is
 * stopped first, by the Stop that stands in Brief's place; the writer cannot
 * tell a live session from a closed one, so this half of the rule is the
 * surface's. A sketch may be dropped while no entry names it and it has not
 * been dropped: an entry is how a sketch's work is dropped once it has one.
 */
export function cycleMayDrop(
  item: Pick<CycleReadEntry, "n" | "state" | "stub"> | Pick<CycleReadSketch, "letter" | "entries" | "dropped">,
): boolean {
  if ("n" in item) {
    return item.state === "ready" || item.state === "waiting" || (item.state === "stub" && !cycleEntryBriefing(item));
  }
  return item.dropped !== true && item.entries.length === 0;
}

/** What a drop names an item by: an entry's number, a sketch's letter. */
export const cycleDropName = (item: Pick<CycleReadEntry, "n"> | Pick<CycleReadSketch, "letter">): string =>
  "n" in item ? String(item.n) : item.letter;

/** What Drop All would drop: the entries by number and the sketches by letter. */
export interface CycleDropAllItems {
  entries: readonly number[];
  sketches: readonly string[];
}

/**
 * What Drop All would drop on a cycle, or null where the cycle has no Drop
 * All. It is {@link cycleMayDrop} over every item, so what the confirm names
 * is what the writer drops. There is no Drop All while an arc is running or
 * a brief is being written, since a cycle is not closed over running work,
 * and none with nothing left to drop.
 */
export function cycleDropAllItems(read: Pick<CycleRead, "entries" | "sketches">): CycleDropAllItems | null {
  if (read.entries.some((e) => e.state === "running" || cycleEntryBriefing(e))) return null;
  const entries = read.entries.filter(cycleMayDrop).map((e) => e.n);
  const sketches = read.sketches.filter(cycleMayDrop).map((s) => s.letter);
  return entries.length + sketches.length > 0 ? { entries, sketches } : null;
}

/**
 * Whether a cycle may be shelved from a surface: exactly where it has Drop
 * All. A cycle with an arc running or a brief being written is not shelved, since live work
 * belongs in view, and one with nothing left to drop is closed and on no
 * surface to be shelved from.
 */
export const cycleMayShelve = (read: Pick<CycleRead, "entries" | "sketches">): boolean =>
  cycleDropAllItems(read) !== null;

/**
 * The band a finished cycle wears under its map: "Finished: 8 landed, 1
 * dropped. Nothing is running or waiting, and no stubs are left." With
 * spikes answered or items checked, it says how many of each too.
 */
export function cycleFinishedWords(read: Pick<CycleRead, "entries" | "checked" | "items">): string {
  const landed = read.entries.filter((e) => e.state === "joined").length;
  const answered = read.entries.filter((e) => e.kind === "spike" && e.state === "done").length;
  const dropped = read.entries.filter((e) => e.state === "dropped").length;
  const held = [
    `${landed} landed`,
    ...(answered > 0 ? [`${answered} answered`] : []),
    ...(read.items > 0 ? [`${read.checked}/${read.items} checked`] : []),
    `${dropped} dropped`,
  ];
  return `Finished: ${held.join(", ")}. Nothing is running or waiting, and no stubs are left.`;
}

/** "2", "2 and 3", "2, 3 and 4". */
export const listed = (names: readonly (number | string)[]): string =>
  names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** The confirm's line: "Drop entry 2 and sketch B". */
export function cycleDropAllWords(drops: CycleDropAllItems): string {
  const parts: string[] = [];
  if (drops.entries.length > 0) parts.push(`${drops.entries.length === 1 ? "entry" : "entries"} ${listed(drops.entries)}`);
  if (drops.sketches.length > 0) parts.push(`${drops.sketches.length === 1 ? "sketch" : "sketches"} ${listed(drops.sketches)}`);
  return `Drop ${parts.join(" and ")}`;
}

/** The words a row's mark wears for one kind of keeper change. */
function markOf(kind: string): string {
  switch (kind) {
    case "ground-sketch":
      return "Filled in by the keeper";
    case "adopt":
      return "Placed by the keeper";
    case "match-entry":
      return "Matched by the keeper";
    case "propose":
      return "Proposed by the keeper";
    case "pin":
      return "Held by the keeper";
    case "unpin":
      return "Released by the keeper";
    default:
      return "Changed by the keeper";
  }
}

/**
 * The keeper's parts, from what the wire carries: each act and each of the
 * user's corrections on the row its subject names, the stale note, and the
 * last run when something in it went wrong. An act logged before acts said
 * what they changed has no subject and no id, and is on no row.
 */
function readKeeper(
  cycle: CycleWire,
  entries: readonly CycleReadEntry[],
  sketches: readonly CycleReadSketch[],
  whenOf: (iso: string) => string,
): CycleReadKeeper {
  const keeper: { acts: CycleReadAct[]; pins: CycleReadPin[]; stale?: CycleReadStale; run?: CycleReadRun } = {
    acts: [],
    pins: [],
  };
  // The key of the row a subject names, when the cycle holds that row.
  const rowOf = (subject: CycleSubjectWire | undefined): string | undefined => {
    if (subject?.on === "sketch") return sketches.find((s) => s.letter === subject.letter)?.key;
    if (subject?.on === "entry") return entries.find((e) => e.n === subject.n)?.key;
    return undefined;
  };
  for (const act of cycle.acts ?? ([] as CycleActWire[])) {
    const on = rowOf(act.subject);
    if (act.id === undefined || on === undefined) continue;
    keeper.acts.push({
      id: act.id,
      on,
      mark: markOf(act.kind),
      what: act.what,
      why: act.why ?? "",
      when: whenOf(act.at),
      evidence: (act.evidence ?? []).flatMap((e) =>
        e.turn !== undefined ? [{ session: e.session, turn: e.turn, said: "" }] : [],
      ),
    });
  }
  for (const correction of cycle.corrections ?? []) {
    const on = rowOf(correction.subject);
    if (on === undefined) continue;
    const { session, turn } = correction;
    keeper.pins.push({
      on,
      holds: correction.holds,
      ...(session !== undefined && turn !== undefined
        ? { source: { session, turn, said: correction.words ?? "" } }
        : {}),
    });
  }
  const stale = cycle.stale;
  if (stale !== undefined) {
    // The note names a brief in another project by its absolute path.
    const briefs = new Set(stale.briefs);
    const named = (e: CycleReadEntry): string => (e.project !== undefined ? `${e.project}/${e.brief}` : e.brief);
    const ahead = entries
      .filter((e) => e.state !== "joined" && e.state !== "dropped" && briefs.has(named(e)))
      .map((e) => e.n);
    if (ahead.length > 0) keeper.stale = { landed: stale.landed, ahead };
  }
  const run = cycle.last_run;
  if (run !== undefined) {
    const rejected = (run.rejected ?? []).map((r) => ({ what: r.change, reason: r.reason }));
    if (run.outcome === "failed") {
      keeper.run = { when: whenOf(run.at), failed: run.error ?? "no reason was recorded", rejected };
    } else if (rejected.length > 0) {
      keeper.run = { when: whenOf(run.at), rejected };
    }
  }
  return keeper;
}

/**
 * Read a cycle on the wire for a surface.
 *
 * The one projection of a cycle: the Session card's cycle shade and the
 * Cycles & Arcs card both draw what this returns, so a rule changed here
 * changes on both.
 */
export function readCycle(cycle: CycleWire, ctx: CycleReadContext): CycleRead {
  const whenOf = ctx.whenOf ?? cycleWhenText;
  const wires = [...cycle.entries].sort((a, b) => a.n - b.n);
  const present = new Set(wires.map((e) => e.n));
  const joined = new Set(wires.filter((e) => e.state === "joined").map((e) => e.n));
  const entries = wires.map((e) => readEntry(cycle.id, e, present, joined, ctx));

  // The sketches the record names, in its order, then any letter an entry
  // names that the record lacks, in the order the entries name them.
  const named = new Map((cycle.sketches ?? []).map((s) => [s.letter, s]));
  const letters: string[] = [];
  for (const letter of [...named.keys(), ...wires.flatMap((e) => e.from ?? [])]) {
    if (!letters.includes(letter)) letters.push(letter);
  }
  const held = new Set(letters);
  // A sketch's standing, once: it follows only a sketch the cycle holds and
  // never itself, and a proposal waiting on it does not stop it following.
  const sketches = letters.map((letter): CycleReadSketch => {
    const wire = named.get(letter);
    const { follows: parent, ...sketch } = readSketch(letter, wire, wires, whenOf);
    if (parent === undefined || parent === letter || !held.has(parent)) return sketch;
    return { ...sketch, follows: parent, standing: wire?.proposal !== undefined ? "proposed" : "follows" };
  });

  // Each sketch's line back to its want, the want of its own at its head.
  const byLetter = new Map(sketches.map((s) => [s.letter, s]));
  const chains = new Map<string, readonly string[]>();
  const chainOf = (letter: string): readonly string[] => {
    const known = chains.get(letter);
    if (known !== undefined) return known;
    chains.set(letter, [letter]);
    const parent = byLetter.get(letter)?.follows;
    const chain = parent !== undefined && byLetter.has(parent) ? [...chainOf(parent), letter] : [letter];
    chains.set(letter, chain);
    return chain;
  };
  const hues = new Map<string, number>();
  let wants = 0;
  for (const s of sketches) {
    const want = chainOf(s.letter)[0]!;
    if (!hues.has(want)) {
      hues.set(want, (wants % 8) + 1);
      wants += 1;
    }
    hues.set(s.letter, hues.get(want)!);
  }

  const keys: string[] = [];
  const placed = new Set<string>();
  const place = (letter: string): void => {
    if (placed.has(letter)) return;
    placed.add(letter);
    keys.push(sketchKey(letter));
  };
  for (const e of entries) {
    for (const letter of e.from.flatMap(chainOf)) place(letter);
    keys.push(e.key);
  }
  for (const letter of letters) place(letter);

  const fromOf = new Map(entries.map((e) => [e.n, e.from]));
  const placing = wires.map((e) => ({
    n: e.n,
    waits: e.waits,
    gate: e.kind === "spike" || e.kind === "checklist",
    informs: e.spike?.effect === "informs",
    stub: e.state === "stub",
    from: fromOf.get(e.n) ?? [],
  }));
  const work = placeCycleWork(placing);
  const wireOf = new Map(wires.map((e) => [e.n, e]));
  const sources = entries.map((e) => ({ n: e.n, waits: work.waits.get(e.n)!, from: e.from }));
  const counts = { ...cycleWireCounts(cycle), landed: joined.size };
  const ready = entries.filter((e) => e.state === "ready");
  const elsewhere: { id: string; tag: string | null }[] = [];
  for (const e of entries) {
    if (e.where !== "elsewhere" || e.session === undefined || elsewhere.some((s) => s.id === e.session)) continue;
    elsewhere.push({ id: e.session, tag: e.callsign ?? null });
  }

  return {
    id: cycle.id,
    name: cycle.name,
    ...(cycle.emblem !== undefined ? { emblem: cycle.emblem } : {}),
    ...(cycle.tint !== undefined && emblemTint(cycle.tint) !== null ? { tint: cycle.tint } : {}),
    projectDir: cycle.project_dir,
    ...(ctx.project !== undefined && ctx.project !== "" ? { project: ctx.project } : {}),
    ...counts,
    landedText: cycleCountText(counts),
    atRest: entries.length > 0 && entries.every((e) => e.state === "joined" || e.state === "done" || e.state === "dropped"),
    finished: cycle.finished === true,
    entries,
    sketches,
    tiles: entries.map((e) => ({
      n: e.n,
      ...workFaceOf(wireOf.get(e.n)!),
      waits: work.waits.get(e.n)!,
      from: e.from,
      state: cycleTileState(e),
      label: `${cycleKindLead(e.kind)}${calledOf(e)}${elsewhereWords(e)} · ${e.sentence}`,
      title: calledOf(e),
      ...(e.state === "stub" && e.group !== undefined ? { group: e.group } : {}),
      ...(e.state === "stub" && e.openWaits.length === 0 && !cycleEntryBriefing(e) ? { briefable: true } : {}),
      ...(e.arc !== undefined ? { arc: e.arc } : {}),
      ...(e.callsign !== undefined ? { session: e.callsign } : {}),
      ...(e.session !== undefined ? { sessionId: e.session } : {}),
    })),
    seals: sketches.map((s) => ({ letter: s.letter, want: s.want !== "" ? s.want : `Sketch ${s.letter}` })),
    shelves: work.beside.length > 0 ? [{ key: "beside", members: work.beside }] : [],
    planes: cycleMapPlanes(placing),
    briefable: entries
      .filter((e) => e.state === "stub" && e.openWaits.length === 0 && !cycleEntryBriefing(e))
      .map((e) => e.n),
    keys,
    heads: new Map(sketches.map((s) => [s.letter, headsOf(s.letter, sources)])),
    hues,
    chains,
    now: entries.find((e) => e.where === "here") ?? null,
    elsewhere,
    next: ready.find((e) => e.kind === undefined) ?? ready[0] ?? null,
    nextMore: Math.max(0, ready.length - 1),
    keeper: readKeeper(cycle, entries, sketches, whenOf),
  };
}
