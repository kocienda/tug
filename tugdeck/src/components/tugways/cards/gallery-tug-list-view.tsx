/**
 * gallery-tug-list-view.tsx — `TugListView`'s page in the Component Gallery.
 *
 * The list view is shown in the three shapes the app builds it in, one at a
 * time, chosen by a segmented control above it:
 *
 *  - **Rows** (`gallery-list-view.tsx`) — a heterogeneous, windowed list that
 *    mutates and streams, follows the bottom, and jumps to latest, as the
 *    session transcript does. It is the view the page opens on, and the one
 *    the app-tests drive.
 *  - **Focus** (`gallery-list-view-focus.tsx`) — the list as one focus stop
 *    with a cursor and selection on the rows, and as a list subordinate to a
 *    field that owns the key view, as the pickers do.
 *  - **Sections** (`gallery-list-view-headers.tsx`) — header and footer rows
 *    that Tab and selection pass over, as the session picker's sections do.
 *
 * The filtered list (`gallery-list-view-filter.tsx`) is the filter field's
 * page, which is where the app composes the two.
 *
 * @shows tug-list-view
 *
 * @module components/tugways/cards/gallery-tug-list-view
 */

import React, { useId, useState } from "react";

import {
  TugSegmentedControl,
  type TugSegmentedControlItem,
} from "@/components/tugways/tug-segmented-control";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { GalleryListView } from "./gallery-list-view";
import { GalleryListViewFocus } from "./gallery-list-view-focus";
import { GalleryListViewHeaders } from "./gallery-list-view-headers";

const VIEWS: TugSegmentedControlItem[] = [
  { value: "rows", label: "Rows" },
  { value: "focus", label: "Focus" },
  { value: "sections", label: "Sections" },
];

const PAGE_STYLE: React.CSSProperties = { display: "flex", flexDirection: "column", height: "100%", minHeight: 0 };
const BAR_STYLE: React.CSSProperties = { display: "flex", padding: "6px 8px", flex: "none" };
const VIEW_STYLE: React.CSSProperties = { flex: "1 1 0", minHeight: 0, overflow: "auto" };

export function GalleryTugListView(): React.ReactElement {
  const [view, setView] = useState("rows");
  const viewId = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: { [viewId]: setView },
  });

  return (
    <ResponderScope>
      <div
        style={PAGE_STYLE}
        data-testid="gallery-tug-list-view"
        ref={responderRef as (el: HTMLDivElement | null) => void}
      >
        <div style={BAR_STYLE}>
          <TugSegmentedControl items={VIEWS} value={view} senderId={viewId} size="xs" aria-label="List view shape" />
        </div>
        <div style={VIEW_STYLE}>
          {view === "rows" && <GalleryListView />}
          {view === "focus" && <GalleryListViewFocus />}
          {view === "sections" && <GalleryListViewHeaders />}
        </div>
      </div>
    </ResponderScope>
  );
}
