/**
 * session-cycle-shade-model — which cycle the Session card's shade shows, and
 * what its CYCLE cell reads.
 *
 * The rows, the tiles, the seals and the footer of a cycle are read by
 * `readCycle` (`cycle-surface/cycle-read`), the one projection every cycle
 * surface draws.
 *
 * Pure: no React, no DOM, no store read but the line store's default
 * `lineOf`, which every function takes as an argument so a test passes its
 * own. The view composes `CycleMap` and existing parts from these answers and
 * derives nothing itself.
 *
 * The rules held here:
 *
 *   - **Which cycle a card shows.** The cycle holding the arc this session is
 *     bound to; a session bound to an arc no cycle holds shows the cycle of
 *     one that arc is about to be, composed from the arc's own facts and
 *     written nowhere; a session bound to no arc shows the most recently
 *     changed cycle it belongs to.
 *   - **The body's form.** The cycle body for any cycle, a cycle of one
 *     included, and the hint for no cycle at all.
 *   - **One session, two ids.** Two session ids name one session when they
 *     are the same segment or share a line.
 *   - **The headline.** An entry is headed by its brief's title, else its
 *     brief's file name, and never by its arc's name: the entry is the brief,
 *     and the arc is what happens to it.
 *
 * @module components/tugways/cards/session-cycle-shade-model
 */

import { parseArcRecord } from "@/lib/arc-record-text";
import type { ArcDocuments, CycleEntryWire, CycleSketchWire, CycleWire } from "@/lib/changeset-types";
import { sessionLineStore } from "@/lib/session-line-store";

// ---------------------------------------------------------------------------
// Which cycle, and which form
// ---------------------------------------------------------------------------

/**
 * The cycle a session's card shows, or null.
 *
 * `all` is every cycle in the frame and `mine` the session's own, both in
 * frame order (most recently changed first). `boundOwnerId` is the owner key
 * of the arc the session is bound to. The bound arc decides whenever there is
 * one: the shade's first job is to show the work this session is doing, so a
 * bound arc that no cycle holds finds no cycle here rather than one the
 * session merely wrote, and {@link standInCycle} stands in for it.
 *
 * A shelved cycle is out of view, so the first of the session's own that is
 * not shelved is chosen. Only when every one of them is shelved is the most
 * recently changed shelved one chosen, and it is drawn as shelved: the shade
 * is one session's view of its cycle, and showing nothing would hide the
 * cycle from the session that works on it.
 */
export function chooseCycle(
  all: readonly CycleWire[],
  mine: readonly CycleWire[],
  boundOwnerId: string | null,
): CycleWire | null {
  if (boundOwnerId !== null) {
    return all.find((c) => c.entries.some((e) => e.owner_id === boundOwnerId)) ?? null;
  }
  return mine.find((c) => c.shelved === undefined) ?? mine[0] ?? null;
}

/**
 * The two bodies the shade draws. `several` is the cycle body: the header,
 * the map, the asset list and the footer. It is drawn for every cycle,
 * a cycle of one included, so the name is older than its meaning. `shelved`
 * is a shelved cycle's header alone, with Unshelve and no rows. `none` is
 * the hint, for a session with no cycle and no arc.
 */
export type CycleShadeForm = "none" | "several" | "shelved";

/** The body's form: `shelved` or `several` for a cycle with an entry, `none` otherwise. */
export function cycleShadeForm(cycle: CycleWire | null): CycleShadeForm {
  if (cycle === null || cycle.entries.length === 0) return "none";
  return cycle.shelved !== undefined ? "shelved" : "several";
}

/**
 * The tallest a cycle shade stands, as a fraction of the transcript it covers:
 * the top fifth always shows. A height the user sets by its grip is held to it.
 */
export const CYCLE_SHADE_MAX_FRAC = 0.8;

/** The shortest height the grip sets: enough for the header, the map and the footer. */
export const CYCLE_SHADE_MIN_FRAC = 0.25;

/** A height the grip sets, held between the floor and the cap. */
export function clampCycleShadeFrac(frac: number): number {
  return Math.min(CYCLE_SHADE_MAX_FRAC, Math.max(CYCLE_SHADE_MIN_FRAC, frac));
}

/**
 * The key a card's cycle-shade height is kept under, in the shade-height
 * domain. One per card, so each Session card keeps the height its user set.
 */
export function cycleShadeHeightKey(cardId: string): string {
  return `cycle-shade:${cardId}`;
}

/** What a bound arc carries that its stand-in cycle of one is composed from. */
export interface StandInArc {
  ownerId: string;
  name: string;
  projectDir: string;
  boundSession: string;
  documents: ArcDocuments | undefined;
}

/**
 * The cycle of one a bound arc is about to be, while no cycle holds it.
 *
 * The `/arc` door creates the arc and binds the session before it puts the
 * arc on its cycle, so every arc spends a moment on none. Composed from the
 * arc's own facts, the shade draws the ordinary cycle body from it: the
 * arc's record of where the work came from as sketch `A` when it has one,
 * and its brief as entry 1, running in this session. It is named by the
 * brief's title, and the real cycle takes its place when the attach lands.
 * Nothing is written.
 */
export function standInCycle(arc: StandInArc): CycleWire {
  const docs = arc.documents;
  const briefPath = docs?.brief;
  const prefix = `${arc.projectDir.replace(/\/+$/, "")}/`;
  let brief = "brief.md";
  if (briefPath !== undefined) brief = briefPath.startsWith(prefix) ? briefPath.slice(prefix.length) : briefPath;
  const text = docs?.sketch_text;
  const record = text !== undefined && text.trim() !== "" ? text : null;
  const lead = record === null ? undefined : parseArcRecord(record).find((b) => b.kind === "paragraph");
  const entry: CycleEntryWire = {
    n: 1,
    brief,
    ...(briefPath !== undefined ? { brief_path: briefPath } : {}),
    ...(docs?.brief_title !== undefined ? { brief_title: docs.brief_title } : {}),
    arc: { name: arc.name },
    waits: [],
    from: record === null ? [] : ["A"],
    added: "",
    state: "running",
    owner_id: arc.ownerId,
    bound_session: arc.boundSession,
  };
  const sketches: CycleSketchWire[] =
    record === null
      ? []
      : [{ letter: "A", id: "", added: "", ...(lead?.kind === "paragraph" ? { want: lead.text } : {}), text: record }];
  return {
    id: `arc:${arc.ownerId}`,
    name: cycleEntryHeadline(entry),
    created: "",
    updated: "",
    project_dir: arc.projectDir,
    entries: [entry],
    sketches,
    landed: 0,
  };
}

// ---------------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------------

/** Whether two session ids name one session: the same segment, or one line. */
export function sameSession(
  a: string,
  b: string,
  lineOf: (sessionId: string) => string | null = sessionLineStore.lineOf,
): boolean {
  if (a === b) return true;
  const lineA = lineOf(a) ?? a;
  const lineB = lineOf(b) ?? b;
  return lineA === lineB;
}

/**
 * What an entry is called on every surface: an unbriefed entry's promised
 * work, since it has no brief; else its brief's title, else the brief's file
 * name when the title is not on the wire. Never the arc's name.
 */
export function cycleEntryHeadline(entry: CycleEntryWire): string {
  if (entry.promise !== undefined) return entry.promise.text;
  if (entry.brief_title !== undefined && entry.brief_title !== "") return entry.brief_title;
  const cut = entry.brief.lastIndexOf("/");
  return cut === -1 ? entry.brief : entry.brief.slice(cut + 1);
}

// ---------------------------------------------------------------------------
// The header and the footer
// ---------------------------------------------------------------------------

/** "2 of 5 landed". */
export function cycleLandedText(landed: number, total: number): string {
  return `${landed} of ${total} landed`;
}

/**
 * A cycle's counts, from the wire: how many joined, how many entries are the
 * scoped work (every one but the unbriefed, a dropped one included), and how
 * many are unbriefed, counted beside it and never in it.
 */
export function cycleWireCounts(cycle: Pick<CycleWire, "entries" | "landed" | "unbriefed">): {
  landed: number;
  total: number;
  unbriefed: number;
} {
  const unbriefed = cycle.unbriefed ?? cycle.entries.filter((e) => e.state === "unbriefed").length;
  return { landed: cycle.landed, total: cycle.entries.length - unbriefed, unbriefed };
}

/**
 * "2 of 5 landed", and, when entries still need a brief, ", 14 to brief":
 * the words a row or a screen reader gives the count.
 */
export function cycleCountText(counts: { landed: number; total: number; unbriefed: number }): string {
  const landed = cycleLandedText(counts.landed, counts.total);
  return counts.unbriefed > 0 ? `${landed}, ${counts.unbriefed} to brief` : landed;
}

// ---------------------------------------------------------------------------
// The CYCLE:ARC cell
// ---------------------------------------------------------------------------

/**
 * The cycle's half of the CYCLE:ARC cell: how many of its entries have
 * landed of how many there are, and the sentence a screen reader hears for
 * it. Every cycle has one, a cycle of one included, which reads 0/1 or 1/1.
 * The arc's half is the cell's own reading of this session's arc, which
 * stands beside this one whenever the session has an arc; a session with
 * neither reads `None`.
 */
export interface CycleCellReading {
  text: string;
  label: string;
  /** The cycle is shelved: the cell reads its name, dimmed, and no fraction. */
  shelved?: true;
}

/**
 * The narrowest face the cell sizes the cycle's half of its box for: a
 * fraction of one digit each side. `cycleCellWidestFace` widens it to the
 * reading's own shape.
 */
export const CYCLE_CELL_WIDEST_FRACTION = "0/0";

/**
 * The face the cell sizes the cycle's half of its box for: the reading's own
 * shape with every digit a zero, so `3/3 +14` reserves `0/0 +00`. Digits are
 * `tabular-nums`, so the arc's half changing beside it never moves the box
 * ([D168]); a shelved cycle, which reads its name, sizes for the fraction.
 */
export function cycleCellWidestFace(reading: CycleCellReading | null): string {
  if (reading === null || reading.shelved === true) return CYCLE_CELL_WIDEST_FRACTION;
  const face = reading.text.replace(/\d/g, "0");
  return face.length > CYCLE_CELL_WIDEST_FRACTION.length ? face : CYCLE_CELL_WIDEST_FRACTION;
}

/**
 * What joins the cell's two readings, as `0/3 : 2/5`: a colon with a
 * non-breaking space on each side. Ordinary spaces would be trimmed, since
 * the colon sits in its own flex item; the sizing faces use the same joiner
 * so the box matches what is drawn.
 */
export const CYCLE_ARC_JOINER = "\u00a0:\u00a0";

/**
 * The cycle's reading for the cycle a card shows, or null with no cycle: its
 * fraction of the scoped work, with `+N` beside it when N entries still need
 * a brief (`3/3 +14`, the full words in its label), or for a shelved cycle
 * its name.
 */
export function cycleCellReading(cycle: CycleWire | null): CycleCellReading | null {
  if (cycle === null || cycle.entries.length === 0) return null;
  if (cycle.shelved !== undefined) {
    return { text: cycle.name, label: `cycle ${cycle.name}, shelved`, shelved: true };
  }
  const counts = cycleWireCounts(cycle);
  const fraction = `${counts.landed}/${counts.total}`;
  return {
    text: counts.unbriefed > 0 ? `${fraction} +${counts.unbriefed}` : fraction,
    label: `cycle ${cycle.name}, ${cycleCountText(counts)}`,
  };
}
