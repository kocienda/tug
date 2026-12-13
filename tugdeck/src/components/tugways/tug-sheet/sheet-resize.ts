/**
 * The drag-resize handle sets and lower bounds of a `resizable` sheet.
 */

/**
 * Drag-resize handles for a `resizable` sheet. The sheet is horizontally
 * centered either way, so east/west always grow the centered width; the
 * vertical set is the anchor's mirror. Top-anchored, the top edge is pinned
 * below the title bar, so south grows the height downward and the two bottom
 * corners combine them. Bottom-anchored ([B01] — the panel rests on the card's
 * modal rest line and its bottom edge is what is pinned), the growing edge is
 * the top one: north grows the height upward and the two TOP corners combine
 * them. Dragging the corner the panel does not move from is what made a
 * bottom-anchored preview grow away from the cursor.
 */
export type SheetResizeEdge = "e" | "w" | "s" | "n" | "se" | "sw" | "ne" | "nw";
/** The handle set for a top-anchored panel — the growing edge is the bottom. */
export const SHEET_RESIZE_EDGES_TOP: SheetResizeEdge[] = ["e", "w", "s", "se", "sw"];
/** Its mirror for a bottom-anchored panel — the growing edge is the top. */
export const SHEET_RESIZE_EDGES_BOTTOM: SheetResizeEdge[] = ["e", "w", "n", "ne", "nw"];
/** Lower bound for drag-resize: the `sm` reading-cap width. */
export const SHEET_RESIZE_MIN_WIDTH = 460;
/** Lower bound for drag-resize height. */
export const SHEET_RESIZE_MIN_HEIGHT = 250;
