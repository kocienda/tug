/**
 * cycles-card-rows — what an opened mark says on the full-size Cycles & Arcs
 * card: an entry's or a sketch's named rows, in order, and how an entry stands.
 *
 * A row is present only when it has something to say, and no fact is said
 * twice: a gate's words are the Gate row's, so the line of how the entry
 * stands does not repeat them.
 *
 * Pure: no React, no DOM, and no store.
 *
 * @module components/arcs/cycles-card-rows
 */

import { entryKey } from "@/components/tugways/cycle-surface/cycle-map-layout";
import { cycleArcStandsWords, cycleSketchRelated } from "@/components/tugways/cycle-surface/cycle-lines";
import {
  cycleEntryElsewhere,
  cycleProjectName,
  cycleReadyWords,
  type CycleRead,
  type CycleReadEntry,
  type CycleReadSketch,
  type CycleReadSource,
  type CycleStartedFrom,
  type CycleWorkedBy,
} from "@/components/tugways/cycle-surface/cycle-read";
import type { ArcRecord } from "@/lib/arc-read-store";
import type { ArcStep } from "@/lib/changeset-types";

/** Another entry of the cycle, as a link that opens its mark. */
export interface CycleEntryLink {
  key: string;
  /** `18 · Title`. */
  text: string;
}

/** A brief: a file to open while it is on disk, and a name when it is not. */
export type CycleBriefFile = { path: string } | { name: string };

/** One named row of an opened entry. */
export type CycleEntryRow =
  | { name: "Cycle" }
  /** The project its work is in, when that is not the cycle's own. */
  | { name: "Project"; text: string; dir: string }
  | {
      name: "Arc";
      arc?: string;
      /** The session running it. */
      session?: string;
      /** The commit it joined as. */
      commit?: string;
      /** The checkout whose arc log and commits hold it. */
      root: string;
    }
  /** The sessions that worked a landed arc, one per line. */
  | { name: "Session"; sessions: readonly CycleWorkedBy[] }
  /** The session that queued it. */
  | { name: "Started from"; from: CycleStartedFrom }
  | { name: "Brief" | "Promised by"; brief: CycleBriefFile }
  | { name: "From"; sketches: readonly CycleReadSketch[] }
  | { name: "Group" | "Gate"; text: string }
  | { name: "Waits on" | "Needed by"; entries: readonly CycleEntryLink[] };

/** One named row of an opened sketch. */
export type CycleSketchRow =
  | { name: "Cycle" }
  | { name: "Follows" | "Followed by"; sketches: readonly CycleReadSketch[] }
  /** The entries that came from it. Empty, none has yet. */
  | { name: "Entries"; entries: readonly CycleEntryLink[] }
  | { name: "Source"; sources: readonly CycleReadSource[] };

export const linkTo = (entry: Pick<CycleReadEntry, "n" | "title">): CycleEntryLink => ({
  key: entryKey(entry.n),
  text: `${entry.n} · ${entry.title}`,
});

export const fileOf = (path: string | undefined, name: string): CycleBriefFile => (path !== undefined ? { path } : { name });

/** The rows an opened entry draws, in order. */
export function cycleEntryRows(
  read: Pick<CycleRead, "entries" | "sketches" | "projectDir">,
  entry: CycleReadEntry,
): CycleEntryRow[] {
  const rows: CycleEntryRow[] = [{ name: "Cycle" }];
  const elsewhere = cycleEntryElsewhere(entry);
  if (elsewhere !== undefined) rows.push({ name: "Project", text: cycleProjectName(elsewhere), dir: elsewhere });
  if (entry.arc !== undefined || entry.session !== undefined) {
    rows.push({
      name: "Arc",
      ...(entry.arc !== undefined ? { arc: entry.arc } : {}),
      ...(entry.state === "running" && entry.session !== undefined ? { session: entry.session } : {}),
      ...(entry.joinedAs !== undefined ? { commit: entry.joinedAs } : {}),
      root: entry.arcProject ?? read.projectDir,
    });
  }
  if (entry.state === "joined" && entry.workedBy !== undefined) rows.push({ name: "Session", sessions: entry.workedBy });
  if (entry.startedFrom !== undefined) rows.push({ name: "Started from", from: entry.startedFrom });
  if (entry.stub !== undefined) {
    rows.push({ name: "Promised by", brief: fileOf(entry.stub.briefPath, entry.stub.brief) });
  } else if (entry.kind === undefined) {
    rows.push({ name: "Brief", brief: fileOf(entry.briefPath, entry.brief) });
  } else if (entry.spike?.brief !== undefined) {
    // A spike has no brief of its own, and may have been written up in one.
    rows.push({ name: "Brief", brief: fileOf(entry.spike.brief_path, entry.spike.brief) });
  }
  const sketches = entry.from.flatMap((letter) => read.sketches.find((s) => s.letter === letter) ?? []);
  if (sketches.length > 0) rows.push({ name: "From", sketches });
  if (entry.group !== undefined && entry.group !== "") rows.push({ name: "Group", text: entry.group });
  if (entry.note !== undefined && entry.note !== "") rows.push({ name: "Gate", text: entry.note });
  // A wait on a number the cycle does not hold is nothing to wait for.
  const waits = read.entries.filter((other) => entry.waits.includes(other.n));
  if (waits.length > 0) rows.push({ name: "Waits on", entries: waits.map(linkTo) });
  const needed = read.entries.filter((other) => other.waits.includes(entry.n));
  if (needed.length > 0) rows.push({ name: "Needed by", entries: needed.map(linkTo) });
  return rows;
}

/** The rows an opened sketch draws, in order. */
export function cycleSketchRows(
  read: Pick<CycleRead, "entries" | "sketches">,
  sketch: CycleReadSketch,
): CycleSketchRow[] {
  const rows: CycleSketchRow[] = [{ name: "Cycle" }];
  const { parent, followers } = cycleSketchRelated(read, sketch);
  if (parent !== undefined) rows.push({ name: "Follows", sketches: [parent] });
  if (followers.length > 0) rows.push({ name: "Followed by", sketches: followers });
  const entries = read.entries.filter((entry) => sketch.entries.includes(entry.n));
  // A dropped sketch says nothing will come of it, so it is not waiting on an entry.
  if (entries.length > 0 || sketch.dropped !== true) rows.push({ name: "Entries", entries: entries.map(linkTo) });
  if (sketch.sources !== undefined && sketch.sources.length > 0) rows.push({ name: "Source", sources: sketch.sources });
  return rows;
}

/** What an opened arc's folded steps say: how many are behind it, of how many. A step withdrawn is behind it too. */
export function cycleStepsWords(steps: readonly Pick<ArcStep, "status">[]): string {
  const closed = steps.filter((step) => step.status === "done" || step.status === "withdrawn").length;
  return `Steps · ${closed} of ${steps.length} done`;
}

/** How an opened entry stands, on the line under its title. */
export function cycleEntryStanding(entry: CycleReadEntry): string {
  // A gate is the Gate row's to say.
  if (entry.note !== undefined && entry.sentence === entry.note) {
    return entry.state === "ready" ? cycleReadyWords(entry.kind) : "Not ready";
  }
  return entry.sentence;
}

/**
 * What stands where an opened entry's steps would when it has none: why there
 * are none, for an arc that is running or has joined. Any other entry has not
 * begun, and how it stands says so already.
 */
export function cycleEntryNoSteps(
  entry: CycleReadEntry,
  steps: number,
  record: Pick<ArcRecord, "status" | "documents"> | undefined,
): string | null {
  return entry.state === "running" || entry.state === "joined" ? cycleArcStandsWords(entry, steps, record) : null;
}
