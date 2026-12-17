/**
 * preview-geometry.ts — how wide the app-wide preview's panel stands.
 *
 * The panel takes the window, not the card: it fills the window less a
 * margin on every side and keeps the item's proportions, so its width is the
 * largest that fits both ways. An image is drawn at up to its natural pixel
 * size and never scaled up past it, so an image smaller than the window
 * stands at its own width; a PDF has its own zoom and takes all the room
 * there is. The panel never narrows below the width its controls need; an
 * item so tall that this width would carry it past the window is held to the
 * room down, and drawn inside it at its own proportions.
 *
 * Pure arithmetic over measured numbers: the surface measures the chrome
 * around the item (the title bar, the footer, the padding) and writes the
 * result to the DOM ([L06]).
 *
 * @module lib/preview-geometry
 */

/** The room kept clear between the panel and the window's edge, px. */
export const PREVIEW_WINDOW_MARGIN_PX = 48;

/** The narrowest the item area goes, so the footer's controls always fit, px. */
export const PREVIEW_MIN_ITEM_WIDTH_PX = 360;

export interface PreviewPanelInput {
  /** The window's size, px. */
  readonly viewport: { readonly width: number; readonly height: number };
  /** What the panel adds around the item area, px: its padding across, and its bar, footer and padding down. */
  readonly chrome: { readonly width: number; readonly height: number };
  /** The item's width over its height; absent before it is known, which reads as square. */
  readonly aspect?: number;
  /** An image's natural width, px: the item area never grows past it. Absent for a PDF, or before it is known. */
  readonly naturalWidth?: number;
  /** @default PREVIEW_WINDOW_MARGIN_PX */
  readonly margin?: number;
  /** @default PREVIEW_MIN_ITEM_WIDTH_PX */
  readonly minItemWidth?: number;
}

/** Where the panel stands: its width, chrome included, and the most the item area may take down, px. */
export interface PreviewPanelSize {
  readonly width: number;
  readonly itemMaxHeight: number;
}

/** The panel's width and the item area's height limit, px. */
export function previewPanelSize(input: PreviewPanelInput): PreviewPanelSize {
  const margin = input.margin ?? PREVIEW_WINDOW_MARGIN_PX;
  const minItem = input.minItemWidth ?? PREVIEW_MIN_ITEM_WIDTH_PX;
  const aspect = input.aspect !== undefined && Number.isFinite(input.aspect) && input.aspect > 0 ? input.aspect : 1;
  const across = input.viewport.width - 2 * margin - input.chrome.width;
  const roomDown = Math.max(0, input.viewport.height - 2 * margin - input.chrome.height);
  let item = Math.min(across, roomDown * aspect);
  if (input.naturalWidth !== undefined && input.naturalWidth > 0) item = Math.min(item, input.naturalWidth);
  item = Math.max(item, Math.min(minItem, across));
  return { width: Math.max(0, Math.floor(item)) + input.chrome.width, itemMaxHeight: Math.floor(roomDown) };
}
