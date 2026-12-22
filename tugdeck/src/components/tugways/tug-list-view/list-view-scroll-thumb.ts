/**
 * list-view-scroll-thumb.ts — the geometry of the scrollbar a list draws
 * itself (`scrollbar="drawn"`).
 *
 * WebKit's own thumb drag ignores a CSS transform on an ancestor: under View ›
 * Zoom, a `transform: scale(f)` on the deck root, a drag moves the scroll
 * position by the pointer's travel in viewport px as though they were layout
 * px, so the thumb runs `f`× the pointer and slips out from under it (0.79× at
 * 80 %). A list that draws its own thumb owns the drag and maps the pointer
 * through the scale itself. Everything here is in the scroller's own layout
 * px; the one conversion from viewport px is the caller's.
 *
 * The shape follows WebKit's classic bar: a track the scrollport's height, a
 * thumb as long as the visible fraction of the track (never shorter than
 * {@link SCROLL_THUMB_MIN_PX}), and a press on the track pages by
 * {@link pageStep}.
 *
 * @module components/tugways/tug-list-view/list-view-scroll-thumb
 */

/** The shortest thumb drawn, layout px: long enough to grab on a whale transcript. */
export const SCROLL_THUMB_MIN_PX = 20;

/** WebKit's paging: at least 87.5 % of the scrollport, and no more than 40 px of overlap. */
const PAGE_FRACTION = 0.875;
const PAGE_MAX_OVERLAP_PX = 40;

/** Before a held track press repeats, and between repeats, ms (WebKit's autoscroll timers). */
export const TRACK_REPEAT_DELAY_MS = 250;
export const TRACK_REPEAT_INTERVAL_MS = 50;

export interface ScrollThumbGeometry {
  /** Whether there is anything to scroll; an idle track draws no thumb. */
  active: boolean;
  /** The track's length: the scrollport's height. */
  track: number;
  /** The thumb's length. */
  length: number;
  /** The thumb's offset from the top of the track. */
  top: number;
  /** How far the thumb can travel: `track - length`. */
  travel: number;
  /** The largest `scrollTop`. */
  maxScroll: number;
}

function clamp(value: number, lo: number, hi: number): number {
  return value < lo ? lo : value > hi ? hi : value;
}

/** Where the thumb stands for a scroller's `clientHeight`, `scrollHeight` and `scrollTop`. */
export function scrollThumbGeometry(
  clientHeight: number,
  scrollHeight: number,
  scrollTop: number,
): ScrollThumbGeometry {
  const track = Math.max(0, clientHeight);
  const maxScroll = Math.max(0, scrollHeight - clientHeight);
  if (track <= 0 || maxScroll < 1) {
    return { active: false, track, length: 0, top: 0, travel: 0, maxScroll: 0 };
  }
  const length = Math.min(
    track,
    Math.max(SCROLL_THUMB_MIN_PX, Math.round((track * track) / scrollHeight)),
  );
  const travel = track - length;
  const top = travel > 0 ? clamp(scrollTop / maxScroll, 0, 1) * travel : 0;
  return { active: true, track, length, top, travel, maxScroll };
}

/** The thumb's offset clamped to the track. */
export function clampThumbTop(top: number, geometry: ScrollThumbGeometry): number {
  return clamp(top, 0, geometry.travel);
}

/**
 * The `scrollTop` that stands the thumb at `top`. Read against the geometry as
 * it is now, so a drag holds the thumb under the pointer even while the
 * content's height moves under it (a stale-height drain, a streaming reply).
 */
export function scrollTopForThumbTop(top: number, geometry: ScrollThumbGeometry): number {
  if (geometry.travel <= 0) return 0;
  return (clampThumbTop(top, geometry) / geometry.travel) * geometry.maxScroll;
}

/** How far one press on the track scrolls. */
export function pageStep(clientHeight: number): number {
  return Math.max(clientHeight * PAGE_FRACTION, clientHeight - PAGE_MAX_OVERLAP_PX);
}

/**
 * Which way a track press at `y` (track-local layout px) pages: `-1` above the
 * thumb, `1` below it, `0` on it.
 */
export function trackPressDirection(y: number, geometry: ScrollThumbGeometry): -1 | 0 | 1 {
  if (y < geometry.top) return -1;
  if (y >= geometry.top + geometry.length) return 1;
  return 0;
}
