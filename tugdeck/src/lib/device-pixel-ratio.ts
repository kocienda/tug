/**
 * device-pixel-ratio.ts — raster pixels per layout px, for a surface that
 * sizes its own backing store.
 *
 * `window.devicePixelRatio` is the whole answer, View › Zoom included. The
 * zoom is a transform on the deck root, and the host sets each page's device
 * scale to the display's backing scale × the zoom, or a whole number above it
 * (`ScreenFit.rasterScale`), so that no layer is rasterized coarser than it is
 * shown and no 1px border is lost. **Never multiply
 * the ratio by the zoom factor: it is already in it**, and a canvas sized by
 * both is the factor too large in each direction. `zoom-pixel-ratio.test.ts`
 * refuses a file that reads the two together.
 *
 * @module lib/device-pixel-ratio
 */

import { useSyncExternalStore } from "@/lib/gesture-scope";

/** Device pixels per layout px now; 1 where there is no window. */
export function devicePixelRatioNow(): number {
  if (typeof window === "undefined") return 1;
  return window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
}

/**
 * Hear the ratio move: a zoom step, or the window crossing to a display at
 * another scale. The query matches the CURRENT ratio, so `change` fires
 * exactly when it stops being current, and the next one is armed against the
 * new ratio.
 */
export function subscribeDevicePixelRatio(listener: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  let query: MediaQueryList;
  const onChange = (): void => {
    query.removeEventListener("change", onChange);
    arm();
    listener();
  };
  const arm = (): void => {
    query = window.matchMedia(`(resolution: ${devicePixelRatioNow()}dppx)`);
    query.addEventListener("change", onChange);
  };
  arm();
  return () => query.removeEventListener("change", onChange);
}

/** React read of the ratio ([L02]). */
export function useDevicePixelRatio(): number {
  return useSyncExternalStore(subscribeDevicePixelRatio, devicePixelRatioNow);
}
