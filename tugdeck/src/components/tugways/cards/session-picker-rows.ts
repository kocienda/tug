/**
 * The Choose Session sheet's list, as rows — and the selection that walks it.
 *
 * The list is one column of five row kinds: a project's band, its "New
 * session in X" row, its sessions, a Show more row when the project holds more
 * sessions than it shows, and, when projects live in the default project
 * directory, one "New project in X" row. Which rows stand is a pure function of the
 * groups, which of them are unfolded, how many sessions each shows, and the
 * filter ({@link pickerRowsFrom}):
 *
 * - With no filter, every group shows its band; an unfolded group adds its New
 *   session row (unless its directory is missing — there is nowhere to start
 *   one) and, once its listing has settled, its newest sessions, a page
 *   ({@link PICKER_PAGE_SIZE}) at a time. A group holding more than it shows
 *   ends in a Show more row that pages in the next ones. The New project row
 *   heads the groups that are there for the folder projects live in, so in an
 *   empty folder it is the first row.
 * - With a filter, the reader has asked for rows rather than structure: every
 *   group with a match unfolds, every group without one is hidden, the New
 *   and Show more rows step aside, and each group's matches are ranked
 *   best first. The filter reads only the sessions a group already shows.
 *
 * The selection is the picker's, not the list's ([D17] keeps cells stateless),
 * and what it says is WHERE Open goes: a band, a New session row or a Show
 * more row is "a new session in this project", a session row is "resume this
 * one", and the New project row is "make a project here and start a session in
 * it". The one
 * selection with no row is `field`: the project directory field under the list
 * owns Open, which starts a new session in the directory typed there. A row
 * selection whose row the list no longer shows is not kept on faith — it falls
 * back to the nearest row that is shown ({@link effectiveSelection}), so Open
 * never acts on something the reader cannot see; the field is always in view,
 * so its selection always stands.
 *
 * {@link PickerRowsDataSource} is the `TugListView` face of the rows, minted
 * once per picker and fed new rows each render, notifying from a layout effect
 * — the pattern `useSessionsDataSource` set.
 *
 * Laws: [L02] the data source is an external store (`subscribe` +
 * `getVersion`); [L03] its notify lands in a layout effect.
 *
 * @module components/tugways/cards/session-picker-rows
 */

import { useLayoutEffect, useRef } from "react";

import type { TugListViewDataSource } from "@/components/tugways/tug-list-view";
import { Subscribable } from "@/lib/subscribable";
import { filterAndRank } from "@/lib/text-match";
import type { SessionRow } from "@/protocol";

import { isLiveSessionRow, type PickerGroup } from "./session-picker-groups";

/** One row of the grouped list. */
export type PickerRow =
  | { readonly kind: "group"; readonly group: PickerGroup; readonly expanded: boolean }
  | { readonly kind: "session-new"; readonly group: PickerGroup }
  | { readonly kind: "session-resume"; readonly group: PickerGroup; readonly row: SessionRow }
  | {
      readonly kind: "more";
      readonly group: PickerGroup;
      /** How many of the group's sessions are rows. */
      readonly shown: number;
      /** How many sessions the group holds. */
      readonly total: number;
    }
  /** Make a project in `parent`, the folder projects live in. */
  | { readonly kind: "project-new"; readonly parent: string };

/** How many sessions a project shows at first, and how many each Show more adds. */
export const PICKER_PAGE_SIZE = 20;

/**
 * What a Show more row says: how many the next page adds — the true remainder
 * on the last one — and how far along the project is.
 */
export function showMoreLabel(shown: number, total: number): string {
  const next = Math.min(PICKER_PAGE_SIZE, total - shown);
  return `Show ${next} more · ${shown} of ${total}`;
}

/** A selection that names a row of the list. */
export type PickerRowSelection =
  | { readonly kind: "group"; readonly projectDir: string }
  | { readonly kind: "session-new"; readonly projectDir: string }
  | {
      readonly kind: "session-resume";
      readonly projectDir: string;
      readonly sessionId: string;
    }
  | { readonly kind: "more"; readonly projectDir: string }
  /** `projectDir` is the folder the project is to be made in. */
  | { readonly kind: "project-new"; readonly projectDir: string };

/**
 * Where Open goes: a row of the list, or the project directory field under it
 * (`field`), which names no row and whose directory the picker holds.
 */
export type PickerSelection = PickerRowSelection | { readonly kind: "field" };

/**
 * The fields a filter term may match on a session row: its name, its callsign,
 * its last prompt, and its id — the rule the single-project list used.
 */
function filterFieldsForRow(row: SessionRow): (string | null | undefined)[] {
  return [row.name, row.tag, row.last_user_prompt, row.session_id];
}

/**
 * The rows the list shows. See the module note for the rules. `shownCount`
 * says how many of a project's sessions are paged in; unset, every project
 * shows its first page. `newProjectParent` is the folder a new project can be
 * made in, `""` for none.
 */
export function pickerRowsFrom(
  groups: readonly PickerGroup[],
  isExpanded: (projectDir: string) => boolean,
  filterQuery: string,
  shownCount: (projectDir: string) => number = () => PICKER_PAGE_SIZE,
  newProjectParent = "",
): PickerRow[] {
  const rows: PickerRow[] = [];
  const filtering = filterQuery.trim().length > 0;
  let offer: PickerRow | null =
    newProjectParent === "" || filtering ? null : { kind: "project-new", parent: newProjectParent };
  for (const group of groups) {
    if (offer !== null && group.folder !== undefined) {
      rows.push(offer);
      offer = null;
    }
    const total = group.rows.length;
    const shown = Math.min(total, Math.max(0, shownCount(group.projectDir)));
    const paged = shown === total ? group.rows : group.rows.slice(0, shown);
    if (filtering) {
      if (group.status !== "ready") continue;
      const matches = filterAndRank(paged, filterQuery, filterFieldsForRow);
      if (matches.length === 0) continue;
      rows.push({ kind: "group", group, expanded: true });
      for (const row of matches) rows.push({ kind: "session-resume", group, row });
      continue;
    }
    const expanded = isExpanded(group.projectDir);
    rows.push({ kind: "group", group, expanded });
    if (!expanded) continue;
    if (group.status !== "missing") rows.push({ kind: "session-new", group });
    for (const row of paged) rows.push({ kind: "session-resume", group, row });
    if (shown < total) rows.push({ kind: "more", group, shown, total });
  }
  // Every one of the folder's groups is in the list on its own account.
  if (offer !== null) rows.push(offer);
  return rows;
}

/** A row's stable id. Session ids are unique across projects; dirs key the rest. */
export function pickerRowId(row: PickerRow): string {
  switch (row.kind) {
    case "group":
      return `group:${row.group.projectDir}`;
    case "session-new":
      return `new:${row.group.projectDir}`;
    case "session-resume":
      return `resume:${row.row.session_id}`;
    case "more":
      return `more:${row.group.projectDir}`;
    case "project-new":
      return `project-new:${row.parent}`;
  }
}

/** The id of the row a row selection names. */
export function pickerSelectionRowId(selection: PickerRowSelection): string {
  switch (selection.kind) {
    case "group":
      return `group:${selection.projectDir}`;
    case "session-new":
      return `new:${selection.projectDir}`;
    case "session-resume":
      return `resume:${selection.sessionId}`;
    case "more":
      return `more:${selection.projectDir}`;
    case "project-new":
      return `project-new:${selection.projectDir}`;
  }
}

/**
 * Whether a row can be picked. A session held by a live process — in another
 * card, or in a terminal — stays visible for context and cannot be chosen.
 */
export function pickerRowEnabled(row: PickerRow): boolean {
  return row.kind !== "session-resume" || !isLiveSessionRow(row.row);
}

/** The selection a row stands for, or `null` for a row that cannot be picked. */
export function pickerSelectionOf(row: PickerRow): PickerRowSelection | null {
  if (!pickerRowEnabled(row)) return null;
  switch (row.kind) {
    case "group":
      return { kind: "group", projectDir: row.group.projectDir };
    case "session-new":
      return { kind: "session-new", projectDir: row.group.projectDir };
    case "session-resume":
      return {
        kind: "session-resume",
        projectDir: row.group.projectDir,
        sessionId: row.row.session_id,
      };
    case "more":
      return { kind: "more", projectDir: row.group.projectDir };
    case "project-new":
      return { kind: "project-new", projectDir: row.parent };
  }
}

/**
 * The selection Open acts on: the field's, whenever the reader made it; a
 * row's, while the list still shows that row; otherwise the New session row of
 * that selection's own project, then the first New session row (the first
 * group is the one that opens unfolded, so with nothing chosen this is where a
 * session goes), then the first session that can be picked — which is what a
 * filter leaves — then the New project row when the folder projects live in is
 * empty, so making one is all there is to do; and `null` when the list offers
 * nothing, or only projects the user has yet to choose among.
 */
export function effectiveSelection(
  rows: readonly PickerRow[],
  chosen: PickerSelection | null,
): PickerSelection | null {
  if (chosen !== null) {
    if (chosen.kind === "field") return chosen;
    const id = pickerSelectionRowId(chosen);
    const row = rows.find((r) => pickerRowId(r) === id);
    if (row !== undefined && pickerRowEnabled(row)) return chosen;
    const own = rows.find(
      (r) => r.kind === "session-new" && r.group.projectDir === chosen.projectDir,
    );
    if (own !== undefined && chosen.kind !== "project-new") return pickerSelectionOf(own);
  }
  const firstNew = rows.find((r) => r.kind === "session-new");
  if (firstNew !== undefined) return pickerSelectionOf(firstNew);
  const firstSession = rows.find(
    (r) => r.kind === "session-resume" && pickerRowEnabled(r),
  );
  if (firstSession !== undefined) return pickerSelectionOf(firstSession);
  const offer = rows.find((r) => r.kind === "project-new");
  const nothingElse = rows.every(
    (r) => r.kind === "project-new" || r.group.folder === "itself",
  );
  return offer !== undefined && nothingElse ? pickerSelectionOf(offer) : null;
}

/**
 * The group a row selection's project is, among `groups`. A project still to be
 * made is in none.
 */
export function groupOfSelection(
  groups: readonly PickerGroup[],
  selection: PickerSelection | null,
): PickerGroup | null {
  if (selection === null || selection.kind === "field" || selection.kind === "project-new") {
    return null;
  }
  return groups.find((g) => g.projectDir === selection.projectDir) ?? null;
}

/** The grouped list's `TugListView` data source. */
export class PickerRowsDataSource extends Subscribable implements TugListViewDataSource {
  private rows: readonly PickerRow[];
  private version = 0;

  constructor(rows: readonly PickerRow[]) {
    super();
    this.rows = rows;
  }

  numberOfItems(): number {
    return this.rows.length;
  }

  idForIndex(index: number): string {
    return pickerRowId(this.rows[index]);
  }

  kindForIndex(index: number): string {
    return this.rows[index].kind;
  }

  enabledForIndex(index: number): boolean {
    return pickerRowEnabled(this.rows[index]);
  }

  getVersion(): unknown {
    return this.version;
  }

  rowAt(index: number): PickerRow {
    return this.rows[index];
  }

  /** The index of the row with `id`, or `undefined` when it is not shown. */
  indexOfId(id: string): number | undefined {
    const index = this.rows.findIndex((r) => pickerRowId(r) === id);
    return index < 0 ? undefined : index;
  }

  /** Take new rows; `true` when they differ from the held ones. */
  setRowsWithoutNotify(rows: readonly PickerRow[]): boolean {
    if (rows === this.rows) return false;
    this.rows = rows;
    this.version += 1;
    return true;
  }
}

/**
 * Mint one {@link PickerRowsDataSource} per hook lifetime and feed it this
 * render's rows, notifying subscribers from a layout effect when they moved.
 */
export function usePickerRowsDataSource(
  rows: readonly PickerRow[],
): PickerRowsDataSource {
  const ref = useRef<PickerRowsDataSource | null>(null);
  if (ref.current === null) ref.current = new PickerRowsDataSource(rows);
  const ds = ref.current;
  const didChange = ds.setRowsWithoutNotify(rows);
  useLayoutEffect(() => {
    if (didChange) ds.notify();
  });
  return ds;
}
