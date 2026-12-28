/**
 * arcs-projection.ts — what the Cycles & Arcs card draws, from one aggregate
 * snapshot and the session the card follows.
 *
 * Three lists, in the order the card shows them: the cycles, then the arcs no
 * cycle names, then the waiting paperwork. A cycle is its `CycleRead`, the one
 * reading every cycle surface draws, made by `readCycle`: this file holds no
 * rule about a cycle but which ones the card shows. An arc is drawn once: a
 * live arc or a branchless one whose owner key a cycle's entry carries is
 * drawn in its cycle and left out of the loose lists.
 *
 * After those, the project's own open questions and its own checklists: the
 * spikes and lists on no cycle, which the frame sends apart from its cycles.
 *
 * At the card's foot, three folds: the shelved cycles, then the closed ones
 * where something landed (Completed), then the closed ones where nothing did
 * (Dropped). A closed cycle comes from the frame's list apart from its open
 * cycles, so no other surface meets one.
 *
 * Everything here is pure. It reads no store and holds no React; the card
 * memoizes one pass per snapshot.
 *
 * @module components/arcs/arcs-projection
 */

import {
  cycleArcLookup,
  cycleDropAllItems,
  readCycle,
  type CycleDropAllItems,
  type CycleRead,
} from "@/components/tugways/cycle-surface/cycle-read";
import { compareArcEntries } from "@/lib/arc-order";
import { projectCycles } from "@/lib/cycle-store";
import type { CycleCounts } from "@/lib/cycle-count-words";
import { cycleCountText, cycleWireCounts } from "@/components/tugways/cards/session-cycle-shade-model";
import type { ClosedCyclePages } from "@/lib/closed-cycle-pages-store";
import type {
  ArcChangesetEntry,
  ChecklistWire,
  CycleWire,
  DocumentArcEntry,
  ProjectChangeset,
  SpikeWire,
  WorkspacesChangesetSnapshot,
} from "@/lib/changeset-types";

// ---------------------------------------------------------------------------
// Arc rows
// ---------------------------------------------------------------------------

/** One arc, in any state, flattened out of the aggregate for the list. */
export interface ArcRow {
  /** The arc's owner key — this row's identity, unique per incarnation. */
  ownerId: string;
  /** The whole wire entry: the eyebrow and the meta line read it directly. */
  entry: ArcChangesetEntry;
  /** The owning project's directory — what a bind has to name. */
  projectDir: string;
  /**
   * The key this project's join traffic is addressed by.
   *
   * Distinct from {@link projectDir} on purpose ([L29]): the join store is
   * written under the `project_dir` a *request* echoed back, and every send on
   * that path carries the workspace key. Reading beats under the root's
   * spelling is a subscription to a cell nothing writes.
   */
  workspaceKey: string;
  /** The owning project's name, for Bind's refusal sentence. */
  projectLabel: string;
}

function rowFromEntry(
  entry: ArcChangesetEntry,
  project: ProjectChangeset,
): ArcRow {
  return {
    ownerId: entry.owner_id,
    entry,
    projectDir: project.project_dir,
    workspaceKey: project.workspace_key,
    projectLabel: project.display_name,
  };
}

/**
 * The section's total order: stage rank descending, then freshest first, then
 * by name — {@link compareArcEntries} over the rows' entries. The Changes
 * shade's arc lane sorts its unbound arcs with the same function, so the two
 * surfaces cannot drift apart.
 */
export function compareArcRows(a: ArcRow, b: ArcRow): number {
  return compareArcEntries(a.entry, b.entry);
}

/**
 * Every arc across every open project, in every state, ordered by
 * {@link compareArcRows}. No filter: bound and unbound alike are this
 * section's rows now, and which register a row wears is the eyebrow's
 * business, not membership's.
 *
 * Project grouping is not an ordering key: grouping by project would bury a
 * arc that is one gesture from landing under one created a week ago in
 * another repo.
 *
 * One row per owner key: two projects opening one repository — a base checkout
 * and its spelling through a firmlink — both carry the repo's arcs, and the
 * owner key is the identity that says they are the same arc. First occurrence
 * in snapshot order wins, before the sort, so which project's row survives is
 * stable across renders.
 */
export function arcRowsFromSnapshot(
  snapshot: WorkspacesChangesetSnapshot,
): ArcRow[] {
  const seen = new Set<string>();
  const rows = snapshot.projects
    .flatMap((project) =>
      project.changesets
        .filter((entry): entry is ArcChangesetEntry => entry.kind === "arc")
        .map((entry) => rowFromEntry(entry, project)),
    )
    .filter((row) => {
      if (seen.has(row.ownerId)) return false;
      seen.add(row.ownerId);
      return true;
    });
  // `filter` already allocated this array; the snapshot it was projected from
  // is never touched.
  return rows.sort(compareArcRows);
}

/**
 * One plan document waiting in a project's docs directory — the front half of
 * the arc, which was invisible to every surface until now.
 *
 * A plan row is waiting paperwork **by filter, not by construction**. Presence
 * in the docs directory says nothing about ownership: adoption leaves a
 * committed, clean base copy exactly where it was, so a plan an arc is
 * implementing right now sits there for the arc's whole life with its ledger
 * frozen at all-`pending` — the run's progress goes to the worktree copy. What
 * keeps the two kinds of row from naming the same work is the producer, which
 * lists a document only when no arc has adopted it and its ledger is not
 * wholly `done`.
 */
export interface DocumentArcRow {
  /** Project dir plus arc name — unique across every open project. */
  key: string;
  /** The owning project's directory — what a Start has to name. */
  projectDir: string;
  /** The wire entry: the row reads it directly. */
  entry: DocumentArcEntry;
}

/** Nearest-to-work-starting first: a reviewed plan is one gesture from an arc. */
const PLAN_REVIEW_RANK: Record<string, number> = {
  reviewed: 2,
  stale: 1,
  "never-reviewed": 0,
};

/** An unrecognized review spelling — or none at all — sorts last. */
function reviewRank(review: string): number {
  return PLAN_REVIEW_RANK[review] ?? -1;
}

/** Work already on the ledger — done or in progress. */
export function documentArcIsBegun(entry: DocumentArcEntry): boolean {
  return entry.steps_begun > 0;
}

/**
 * The plan rows' total order: begun first, then review rank descending, then
 * by name.
 *
 * The same nearest-to-done principle {@link compareArcRows} encodes, applied
 * to the front half: work in flight is nearer done than work not started, and
 * among the unstarted a reviewed plan is one press from becoming an arc while
 * an unreviewed one still needs a turn spent on it.
 */
export function compareDocumentArcRows(
  a: DocumentArcRow,
  b: DocumentArcRow,
): number {
  const byBegun =
    Number(documentArcIsBegun(b.entry)) - Number(documentArcIsBegun(a.entry));
  if (byBegun !== 0) return byBegun;
  const byReview =
    reviewRank(b.entry.review ?? "") - reviewRank(a.entry.review ?? "");
  if (byReview !== 0) return byReview;
  return a.entry.display_name.localeCompare(b.entry.display_name);
}

/**
 * Every waiting plan document across every open project, ordered by
 * {@link compareDocumentArcRows}.
 *
 * Every project, not the followed one — the same choice
 * {@link arcRowsFromSnapshot} makes, for the same reason: a listing that
 * changed as the reader moved between cards would be the coming-and-going wart
 * this section already retired.
 *
 * One row per `owner_id`, exactly as {@link arcRowsFromSnapshot} dedupes —
 * and never on `key`, which namespaces the name under its project and so
 * differs between the very duplicates being removed. First occurrence in
 * snapshot order wins.
 */
export function documentArcRowsFromSnapshot(
  snapshot: WorkspacesChangesetSnapshot,
): DocumentArcRow[] {
  const seen = new Set<string>();
  const rows = snapshot.projects
    .flatMap((project) =>
      (project.document_arcs ?? []).map((entry) => ({
        key: `${project.project_dir}:${entry.display_name}`,
        projectDir: project.project_dir,
        entry,
      })),
    )
    .filter((row) => {
      if (seen.has(row.entry.owner_id)) return false;
      seen.add(row.entry.owner_id);
      return true;
    });
  return rows.sort(compareDocumentArcRows);
}

// ---------------------------------------------------------------------------
// Cycles
// ---------------------------------------------------------------------------

/**
 * The rows behind a frame's arcs, by the owner key a cycle's running entry
 * wears: what an open entry's verbs are built from. A cycle read holds the
 * arc's wire entry; a verb also needs the project the arc belongs to, which
 * only the row carries.
 */
export interface CycleEntryRows {
  arcs: ReadonlyMap<string, ArcRow>;
  plans: ReadonlyMap<string, DocumentArcRow>;
}

/** Every arc row and every paperwork row in a frame, by owner key. */
export function cycleEntryRows(snapshot: WorkspacesChangesetSnapshot): CycleEntryRows {
  return {
    arcs: new Map(arcRowsFromSnapshot(snapshot).map((row) => [row.ownerId, row])),
    plans: new Map(documentArcRowsFromSnapshot(snapshot).map((row) => [row.entry.owner_id, row])),
  };
}

/** What the card knows of the session it follows. */
export interface ArcsCardSession {
  /** The followed card's session, or null when the card follows none. */
  session: string | null;
  /** A segment's line. Defaults to the deck's line store. */
  lineOf?: (sessionId: string) => string | null;
}

/** One shelved cycle, as its row in the card's Shelved disclosure reads. */
export interface ShelvedCycle extends CycleCounts {
  id: string;
  name: string;
  /** The project the cycle is in, as the header of a drawn cycle names it. */
  project: string;
  /** The checkout the cycle belongs to: what an unshelve names. */
  dir: string;
  /** The whole count in words: "1/4 landed · 14 stubs". */
  landedText: string;
  /** The cycle's emblem id; absent while tugcast has not given it one. */
  emblem?: string;
  /** The emblem's tint, a series hue 1 to 8; absent for the ink. */
  tint?: number;
  /** What Drop All would drop, for its confirm; null when nothing is left to drop. */
  drops: CycleDropAllItems | null;
}

/** One closed cycle, as its row in the Completed or Dropped fold reads. */
export interface ClosedCycle {
  id: string;
  name: string;
  /** The project the cycle is in, as the header of a drawn cycle names it. */
  project: string;
  /** The checkout the cycle belongs to. */
  dir: string;
  /** The whole count in words: "1/2 landed · 3 stubs". */
  landedText: string;
  /** When the cycle closed: the latest time any of its entries settled. */
  closedAt: string;
  /** The cycle whole, for the read-only ledger a pressed row opens. */
  cycle: CycleWire;
}

/** A project's closed cycles that are counted and not yet read. */
export interface ClosedMore {
  /** The project, as a row names it. */
  project: string;
  /** Its checkout. */
  dir: string;
  /** How many closed cycles are not yet read. */
  count: number;
  /** How many of its closed cycles are read, the frame's and every page's: where the next page starts. */
  read: number;
}

/** What a row of the project's own work says, whichever kind it is. */
interface OwnWorkRow {
  id: string;
  /** Its whole title: the question's or the list's. */
  title: string;
  /** Under the title: the project, then how it stands. */
  note: string;
  /** The checkout the record is in: what a press names. */
  dir: string;
}

/** An open question on no cycle, as its row reads. */
export interface OwnQuestion extends OwnWorkRow {
  kind: "spike";
  spike: SpikeWire;
}

/** A checklist on no cycle, a standing one among them, as its row reads. */
export interface OwnList extends OwnWorkRow {
  kind: "checklist";
  list: ChecklistWire;
}

const optionsText = (n: number): string => (n === 0 ? "no options yet" : n === 1 ? "1 option" : `${n} options`);

const openItems = (list: Pick<ChecklistWire, "items">): number =>
  list.items.filter((item) => item.state === "open").length;

/**
 * Every project's own open questions and own checklists, in the order the
 * frame sends them, most recently changed first. The server decides which are
 * on no cycle and still open. One row per id, first in snapshot order: two
 * projects opening one repository both carry its records.
 */
export function ownWork(snapshot: WorkspacesChangesetSnapshot): { questions: OwnQuestion[]; lists: OwnList[] } {
  const questions = new Map<string, OwnQuestion>();
  const lists = new Map<string, OwnList>();
  for (const { display_name, project_dir: dir, spikes = [], checklists = [] } of snapshot.projects) {
    for (const spike of spikes) {
      if (questions.has(spike.id)) continue;
      const note = `${display_name} · ${optionsText(spike.options.length)}`;
      questions.set(spike.id, { kind: "spike", id: spike.id, title: spike.title, note, dir, spike });
    }
    for (const list of checklists) {
      if (lists.has(list.id)) continue;
      const open = openItems(list);
      const note = [
        display_name,
        ...(list.state === "standing" ? ["standing"] : []),
        open === 0 ? "nothing open" : `${open} open`,
      ].join(" · ");
      lists.set(list.id, { kind: "checklist", id: list.id, title: list.name, note, dir, list });
    }
  }
  return { questions: [...questions.values()], lists: [...lists.values()] };
}

/** What dropping the whole of a question or a list would do, for its confirm. */
export function ownDropWords(row: OwnQuestion | OwnList): string {
  if (row.kind === "spike") return "Drop this question without an answer? Nothing undrops.";
  const open = openItems(row.list);
  const items = open === 0 ? "" : ` and its ${open === 1 ? "open item" : `${open} open items`}`;
  return `Drop this list${items}? Nothing undrops.`;
}

/** Everything the card draws, in the order it draws it. */
export interface ArcsCardProjection {
  /** The cycles, in the order the frame sends them: most recently changed first. */
  cycles: readonly CycleRead[];
  /** The rows behind the cycles' running entries, for their verbs. */
  rows: CycleEntryRows;
  /** The arcs no cycle's running entry names, in {@link compareArcRows} order. */
  arcs: readonly ArcRow[];
  /** The waiting paperwork no cycle's running entry names. */
  plans: readonly DocumentArcRow[];
  /** The open questions on no cycle. */
  questions: readonly OwnQuestion[];
  /** The checklists on no cycle, the standing ones among them. */
  lists: readonly OwnList[];
  /** The shelved cycles, in frame order, for the disclosure at the card's foot. */
  shelved: readonly ShelvedCycle[];
  /** The closed cycles where at least one entry landed, newest closed first. */
  completed: readonly ClosedCycle[];
  /** The closed cycles where no entry landed, newest closed first. */
  dropped: readonly ClosedCycle[];
  /**
   * Each project's closed cycles past the frame's cap. The frame counts them
   * without saying which landed, so the count belongs to neither fold alone.
   */
  closedMore: readonly ClosedMore[];
  /** Nothing at all to draw: the card shows its one `None` line. */
  empty: boolean;
}

/**
 * Project a snapshot into what the card draws.
 *
 * The followed session is the surface's session for every cycle: it decides
 * which running entry reads as here, which as elsewhere, and what the footer
 * says runs now.
 *
 * One section per cycle id: two projects opening one repository both carry
 * its cycles, as they do its arcs, and the first in snapshot order wins. A
 * cycle with no entry names no work yet, so there is nothing to draw. A
 * shelved cycle is left out of the cycles and listed apart: it is not in
 * view until it is unshelved, and its arcs stay its own rather than fall to
 * the loose list.
 *
 * A closed cycle is Completed when at least one of its entries landed, was
 * answered or was checked off, and Dropped when every one was dropped: the
 * split is by the cycle, so a cycle with one entry landed and the rest
 * dropped is Completed. Both lists are newest closed first across every
 * project.
 *
 * `pages` are the closed cycles read past the frame's, a page at a time
 * (`closed-cycle-pages-store.ts`). Each project's pages follow its frame
 * list, and its count of what is not yet read is the last page's when one
 * has been read.
 */
export function projectArcsCard(
  snapshot: WorkspacesChangesetSnapshot,
  followed: ArcsCardSession,
  pages: ReadonlyMap<string, ClosedCyclePages> = new Map(),
): ArcsCardProjection {
  const allArcs = arcRowsFromSnapshot(snapshot);
  const allPlans = documentArcRowsFromSnapshot(snapshot);
  const lookup = cycleArcLookup(snapshot);

  const seen = new Set<string>();
  const cycles: CycleRead[] = [];
  const shelved: ShelvedCycle[] = [];
  // The owner keys cycles draw. Matched on the key and never on the arc's
  // name, which is unique only inside one generation; an arc that has opened
  // for an entry its record does not name yet is given to that entry first
  // (`projectCycles`), and so is drawn in its cycle like any other.
  const drawn = new Set<string>();
  for (const project of snapshot.projects) {
    for (const cycle of projectCycles(project)) {
      if (seen.has(cycle.id)) continue;
      seen.add(cycle.id);
      if (cycle.entries.length === 0) continue;
      for (const entry of cycle.entries) {
        if (entry.owner_id !== undefined) drawn.add(entry.owner_id);
      }
      if (cycle.shelved !== undefined) {
        const counts = cycleWireCounts(cycle);
        const read = readCycle(cycle, { session: followed.session, project: project.display_name, lookup });
        shelved.push({
          id: cycle.id,
          name: cycle.name,
          project: project.display_name,
          dir: cycle.project_dir,
          landedText: cycleCountText(counts),
          ...(read.emblem !== undefined ? { emblem: read.emblem } : {}),
          ...(read.tint !== undefined ? { tint: read.tint } : {}),
          ...counts,
          drops: cycleDropAllItems(read),
        });
        continue;
      }
      cycles.push(
        readCycle(cycle, {
          session: followed.session,
          project: project.display_name,
          lookup,
          ...(followed.lineOf !== undefined ? { lineOf: followed.lineOf } : {}),
        }),
      );
    }
  }

  const arcs = allArcs.filter((row) => !drawn.has(row.ownerId));
  const plans = allPlans.filter((row) => !drawn.has(row.entry.owner_id));
  const { questions, lists } = ownWork(snapshot);

  const closed: ClosedCycle[] = [];
  const closedMore: ClosedMore[] = [];
  const counted = new Set<string>();
  for (const project of snapshot.projects) {
    const sent = project.closed_cycles ?? [];
    const paged = pages.get(project.project_dir);
    for (const cycle of [...sent, ...(paged?.cycles ?? [])]) {
      if (seen.has(cycle.id)) continue;
      seen.add(cycle.id);
      if (cycle.entries.length === 0) continue;
      closed.push({
        id: cycle.id,
        name: cycle.name,
        project: project.display_name,
        dir: cycle.project_dir,
        landedText: cycleCountText(cycleWireCounts(cycle)),
        // A server that sends closed cycles sends when each closed; the
        // record's last change stands in for one that does not.
        closedAt: cycle.closed_at ?? cycle.updated,
        cycle,
      });
    }
    const more = paged !== undefined ? paged.more : (project.closed_more ?? 0);
    if (more > 0 && !counted.has(project.project_dir)) {
      counted.add(project.project_dir);
      closedMore.push({
        project: project.display_name,
        dir: project.project_dir,
        count: more,
        read: paged !== undefined ? paged.next : sent.length,
      });
    }
  }
  // Newest closed first; the sort is stable, so frame order breaks a tie.
  closed.sort((a, b) => (a.closedAt < b.closedAt ? 1 : a.closedAt > b.closedAt ? -1 : 0));
  const finishedWork = (c: ClosedCycle): boolean =>
    c.cycle.landed > 0 || c.cycle.entries.some((e) => e.state === "done");
  const completed = closed.filter(finishedWork);
  const dropped = closed.filter((c) => !finishedWork(c));

  return {
    cycles,
    rows: {
      arcs: new Map(allArcs.map((row) => [row.ownerId, row])),
      plans: new Map(allPlans.map((row) => [row.entry.owner_id, row])),
    },
    arcs,
    plans,
    questions,
    lists,
    shelved,
    completed,
    dropped,
    closedMore,
    empty:
      cycles.length === 0 &&
      arcs.length === 0 &&
      plans.length === 0 &&
      questions.length === 0 &&
      lists.length === 0 &&
      shelved.length === 0 &&
      completed.length === 0 &&
      dropped.length === 0,
  };
}

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

/** One row of the card's list of loose arcs and waiting paperwork. */
export type ArcsCardItem =
  | { kind: "arc"; id: string; row: ArcRow }
  | { kind: "plan"; id: string; row: DocumentArcRow };

/**
 * The rows the arrows walk, under the cycles: the loose arcs, then the
 * waiting paperwork. A cycle is not a row of this list; each is a surface of
 * its own above it, with its own rows.
 *
 * Row ids are namespaced by kind, so an owner key and a document key can
 * never collide. An arc row's id is its bare owner key, as it was before the
 * card knew of cycles.
 */
export function listArcsCard(projection: ArcsCardProjection): ArcsCardItem[] {
  const items: ArcsCardItem[] = [];
  for (const row of projection.arcs) items.push({ kind: "arc", id: row.ownerId, row });
  for (const row of projection.plans) items.push({ kind: "plan", id: `doc:${row.key}`, row });
  return items;
}
