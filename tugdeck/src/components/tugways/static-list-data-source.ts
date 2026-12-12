/**
 * static-list-data-source.ts — a `TugListViewDataSource` over an immutable array.
 *
 * Most lists in the deck render a fixed set of rows: a sheet's entries, a
 * block's paths, a question's options. Such a source never mutates in place —
 * new data is a new array, and the owner builds a fresh source for it (usually
 * in a `useMemo`) — so it has nothing to publish: `subscribe` is a no-op and
 * `getVersion` returns the array itself, stable for the instance's life and
 * distinct across instances, which is exactly the `Object.is` contract the list
 * view's `useSyncExternalStore` reads.
 *
 * `StaticListDataSource` is that source, written once. A list whose cells need
 * more than the row — an idle flag, a toggle callback, a display root — extends
 * it and adds the fields; the list view sees the same object shape either way.
 *
 * `roleForIndex` is defined only when the spec gives a `role`, so a source
 * without one keeps the interface's "every index is a cell" default by
 * omission, as a hand-written source does.
 *
 * A source over live, changing data (one that subscribes to a store) is not
 * this; it implements the interface itself.
 */

import type {
  TugListViewCellRole,
  TugListViewDataSource,
} from "@/components/tugways/tug-list-view";

/** How a static source reads identity, kind and role off its items. */
export interface StaticListSpec<T> {
  /** The item's stable, item-stable id (see `idForIndex`). */
  id: (item: T, index: number) => string;
  /** One kind for every row, or a kind read off each item. */
  kind: string | ((item: T, index: number) => string);
  /** The item's structural role; omit for a flat list of cells. */
  role?: (item: T, index: number) => TugListViewCellRole;
}

const NOOP_UNSUBSCRIBE = (): void => {};

export class StaticListDataSource<T> implements TugListViewDataSource {
  roleForIndex?: (index: number) => TugListViewCellRole;

  constructor(
    protected readonly items: readonly T[],
    private readonly spec: StaticListSpec<T>,
  ) {
    const role = spec.role;
    if (role !== undefined) {
      this.roleForIndex = (index: number): TugListViewCellRole =>
        role(this.items[index], index);
    }
  }

  numberOfItems(): number {
    return this.items.length;
  }

  idForIndex(index: number): string {
    return this.spec.id(this.items[index], index);
  }

  kindForIndex(index: number): string {
    const kind = this.spec.kind;
    return typeof kind === "string" ? kind : kind(this.items[index], index);
  }

  /** Cell-renderer accessor — the item at `index`. */
  itemAt(index: number): T {
    return this.items[index];
  }

  subscribe(): () => void {
    return NOOP_UNSUBSCRIBE;
  }

  getVersion(): unknown {
    return this.items;
  }
}
