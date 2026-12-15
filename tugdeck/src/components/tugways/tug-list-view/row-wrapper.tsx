/**
 * One row's wrapper, memoized, and the per-index callbacks it is handed.
 */

import React from "react";
import { FocusModeContext } from "../focus-manager";
import type { TugListViewHeadingBand, TugListViewStripeParity } from "./list-view-striping";
import type { TugListViewCellRenderer, TugListViewDataSource } from "./types";

/** The wrapper callbacks for one row index, cached for the list's life. */
export interface TugListCellCallbacks {
  readonly ref: (el: HTMLDivElement | null) => void;
  readonly pointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  readonly click: (e: React.MouseEvent<HTMLDivElement>) => void;
  readonly doubleClick: () => void;
  readonly keyDown: (e: React.KeyboardEvent<HTMLDivElement>) => void;
}

interface TugListRowWrapperProps {
  index: number;
  id: string;
  kind: string;
  parity: TugListViewStripeParity;
  /** The heading band the delegate answered, or `null` for a row. */
  headingBand: TugListViewHeadingBand | null;
  cellRole: string | undefined;
  selected: boolean;
  /** True on the list's modal cell ({@link TugListViewProps.modalCell}). */
  modal: boolean;
  enabled: boolean;
  live: boolean;
  itemRole: string;
  tabIndex: number | undefined;
  callbacks: TugListCellCallbacks;
  Renderer: TugListViewCellRenderer | undefined;
  dataSource: TugListViewDataSource;
  /** The row's focus mode when the focus engine is active, else `null`. */
  focusMode: string | null;
  /**
   * The row's own version ({@link TugListViewDataSource.rowVersion}), or
   * the list's version for a source with none. It is not read here: it is
   * what the memo compares, so the row re-renders exactly when its content
   * or one of its wrapper props moved.
   */
  rowVersion: unknown;
}

/**
 * One row's wrapper, memoized. Every prop is a primitive or a reference
 * stable for the row's life, plus the row version, so a tick that changes
 * nothing about this row skips it entirely — the wrapper and the cell
 * below it — and a publish that adds one row reconciles one row.
 */
export const TugListRowWrapper = React.memo(function TugListRowWrapper({
  index,
  id,
  kind,
  parity,
  headingBand,
  cellRole,
  selected,
  modal,
  enabled,
  live,
  itemRole,
  tabIndex,
  callbacks,
  Renderer,
  dataSource,
  focusMode,
}: TugListRowWrapperProps) {
  const disabledAttr = enabled ? undefined : "true";
  const selectedAttr = selected ? "true" : undefined;
  if (Renderer === undefined) {
    // Unknown kind — no renderer registered. Render an empty placeholder
    // so the windowing math still accounts for the slot, and warn in dev.
    if (process.env.NODE_ENV !== "production") {
      console.warn(
        `[TugListView] no cell renderer registered for kind "${kind}" at index ${index}`,
      );
    }
    return (
      <div
        className="tug-list-view-cell"
        data-tug-list-cell-index={index}
        data-tug-list-cell-kind={kind}
        data-row-parity={parity}
        data-heading-band={headingBand ?? undefined}
        data-list-cell-role={cellRole}
        data-selected={selectedAttr}
        data-modal={modal ? "" : undefined}
        data-disabled={disabledAttr}
        aria-disabled={enabled ? undefined : true}
        role="listitem"
        tabIndex={tabIndex}
        ref={callbacks.ref}
        onPointerDown={callbacks.pointerDown}
        onClick={callbacks.click}
        onDoubleClick={callbacks.doubleClick}
        onKeyDown={callbacks.keyDown}
      />
    );
  }
  const cell = (
    <Renderer
      index={index}
      id={id}
      kind={kind}
      dataSource={dataSource}
      selected={selected}
    />
  );
  return (
    <div
      className="tug-list-view-cell"
      data-tug-list-cell-index={index}
      data-tug-list-cell-kind={kind}
      data-row-parity={parity}
      data-heading-band={headingBand ?? undefined}
      data-list-cell-role={cellRole}
      data-selected={selectedAttr}
      data-modal={modal ? "" : undefined}
      data-disabled={disabledAttr}
      data-cv-live={live ? "" : undefined}
      aria-disabled={enabled ? undefined : true}
      role={itemRole}
      tabIndex={tabIndex}
      ref={callbacks.ref}
      onPointerDown={callbacks.pointerDown}
      onClick={callbacks.click}
      onDoubleClick={callbacks.doubleClick}
      onKeyDown={callbacks.keyDown}
    >
      {focusMode !== null ? (
        // The row's content joins the row's own focus mode, so its inner
        // focusables become the walk once Enter descends.
        <FocusModeContext.Provider value={focusMode}>{cell}</FocusModeContext.Provider>
      ) : (
        cell
      )}
    </div>
  );
});
