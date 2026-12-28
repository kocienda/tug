/**
 * mockup-home.tsx — the Mockups index card.
 *
 * One row per entry in `MOCKUPS`: the mockup's title, and under it the one-line
 * question that mockup explores. Activating a row opens that mockup in a card of
 * its own, placed beside the index.
 *
 * The card holds no state of its own. `MOCKUPS` is a module constant the
 * registry hands in as a prop — passed rather than imported, because the
 * registry imports this card to register it — row selection belongs to
 * `TugListView`, and the mutation belongs to the deck: a row dispatches the
 * `show-card` command with the mockup's componentId and the index's own card id
 * as `originCardId` ([L11]). `show-card` is registry-routed, so from a body
 * page it is handed to the shell, whose deck adds the card.
 *
 * Laws: [L11] controls emit actions, responders own state; [L20] composes
 * `TugListView` / `TugListRow` rather than hand-rolling rows or list focus;
 * [L06] appearance through CSS.
 *
 * @module mockups/mockup-home
 */

import "./mockup-home.css";

import React, { useMemo } from "react";

import { dispatchCommand } from "@/command-dispatch";
import { useCardId } from "@/components/tugways/use-card-state-preservation";
import { TugListRow } from "@/components/tugways/tug-list-row";
import {
  TugListView,
  type TugListViewCellProps,
  type TugListViewCellRenderer,
  type TugListViewDataSource,
  type TugListViewDelegate,
} from "@/components/tugways/tug-list-view";

import type { MockupDef } from "./mockup-registry";

/**
 * The componentId a mockup's `name` resolves to. Defined here rather than in
 * the registry so this card can name a row's mockup without importing the
 * registry that imports it; the registry re-exports it.
 */
export function mockupComponentId(name: string): string {
  return `mockup-${name}`;
}

/** The index's rows: the `MOCKUPS` array, alphabetized by title. */
class MockupRowsDataSource implements TugListViewDataSource {
  constructor(readonly rows: readonly MockupDef[]) {}
  numberOfItems(): number {
    return this.rows.length;
  }
  idForIndex(index: number): string {
    return this.rows[index]!.name;
  }
  kindForIndex(): string {
    return "mockup";
  }
  subscribe(): () => void {
    return () => {};
  }
  getVersion(): unknown {
    return this.rows;
  }
}

const MockupCell: TugListViewCellRenderer<MockupRowsDataSource> = ({
  index,
  dataSource,
}: TugListViewCellProps<MockupRowsDataSource>) => {
  const row = dataSource.rows[index];
  if (row === undefined) return null;
  return (
    <TugListRow
      className="mockup-home-row"
      variant="flush"
      data-slot="mockup-home-row"
      data-mockup={row.name}
      title={row.title}
      description={row.blurb}
    />
  );
};

const MOCKUP_CELL_RENDERERS = { mockup: MockupCell };

/**
 * The Mockups index. Registered as `mockup-home` — a singleton, since a second
 * index is never useful.
 */
export function MockupHome({
  mockups,
}: {
  /** The registry's `MOCKUPS`, alphabetized by title. */
  mockups: readonly MockupDef[];
}): React.ReactElement {
  // The index's own card, which an opened mockup is placed beside.
  const hostCardId = useCardId();
  const dataSource = useMemo(() => new MockupRowsDataSource(mockups), [mockups]);

  const delegate = useMemo<TugListViewDelegate>(
    () => ({
      listViewDidSelect: (index: number) => {
        const def = mockups[index];
        if (def === undefined) return;
        dispatchCommand("show-card", {
          component: mockupComponentId(def.name),
          ...(hostCardId !== null ? { originCardId: hostCardId } : {}),
        });
      },
    }),
    [hostCardId, mockups],
  );

  if (mockups.length === 0) {
    return (
      <div className="mockup-home" data-slot="mockup-home">
        <p className="mockup-home-empty">
          No mockups yet. A mockup is one file in <code>tugdeck/src/mockups/</code>{" "}
          plus two lines in <code>mockup-registry.tsx</code> — see the README
          there, or run <code>/mockup-card</code>.
        </p>
      </div>
    );
  }

  return (
    <div className="mockup-home" data-slot="mockup-home">
      <TugListView<MockupRowsDataSource>
        dataSource={dataSource}
        delegate={delegate}
        cellRenderers={MOCKUP_CELL_RENDERERS}
        componentStatePreservationKey="mockup-home"
        rowVariant="flush"
        className="mockup-home-list"
      />
    </div>
  );
}
