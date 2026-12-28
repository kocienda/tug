/**
 * log-selection.ts — which log entries the Log tab's copy buttons act on.
 *
 * The set is keyed on entry ids, which the log store mints and never reuses,
 * so an append, a filter or a flip of the display order leaves it standing.
 * It is never pruned as entries roll out of the buffer or behind a filter:
 * {@link selectedEntries} reads it against what is visible, so a copy never
 * holds a row the user cannot see, and a row the filter brings back is still
 * selected.
 *
 * The gestures are the house list's (`list-multi-select.ts`): a plain click
 * picks one row, ⌘-click toggles one, ⇧-click ranges from the anchor. One
 * rule is added, because here an empty set means "copy everything": a plain
 * click on the only selected row clears it.
 *
 * @module components/devtools/log-selection
 */

import type { MultiSelectIntent } from "@/components/tugways/list-multi-select";
import type { TugDevLogEntry } from "@/lib/tug-dev-log-store/types";

export interface LogSelection {
  readonly ids: ReadonlySet<number>;
  /** The row a ⇧-click ranges from; the last one picked or toggled. */
  readonly anchorId: number | null;
}

export const EMPTY_LOG_SELECTION: LogSelection = {
  ids: new Set<number>(),
  anchorId: null,
};

/** The visible entries that are selected, in the order `visible` holds them. */
export function selectedEntries(
  visible: readonly TugDevLogEntry[],
  selection: LogSelection,
): readonly TugDevLogEntry[] {
  if (selection.ids.size === 0) return [];
  return visible.filter((entry) => selection.ids.has(entry.id));
}

/** The selection after a click on entry `id`, made with `intent`. */
export function clickLogEntry(
  selection: LogSelection,
  id: number,
  intent: MultiSelectIntent,
  visible: readonly TugDevLogEntry[],
): LogSelection {
  if (intent === "toggle") {
    const ids = new Set(selection.ids);
    if (!ids.delete(id)) ids.add(id);
    return { ids, anchorId: id };
  }
  if (intent === "extend") {
    const from = visible.findIndex((entry) => entry.id === selection.anchorId);
    const to = visible.findIndex((entry) => entry.id === id);
    if (from !== -1 && to !== -1) {
      const range = visible.slice(Math.min(from, to), Math.max(from, to) + 1);
      return {
        ids: new Set(range.map((entry) => entry.id)),
        anchorId: selection.anchorId,
      };
    }
    return { ids: new Set([id]), anchorId: id };
  }
  const chosen = selectedEntries(visible, selection);
  if (chosen.length === 1 && chosen[0].id === id) return EMPTY_LOG_SELECTION;
  return { ids: new Set([id]), anchorId: id };
}
