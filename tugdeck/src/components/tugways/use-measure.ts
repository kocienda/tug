/**
 * useMeasure — re-measure an element whenever its size changes.
 *
 * The one shape the library's hand-made observers shared: in a layout
 * effect, measure once (optionally), then attach a `ResizeObserver` to one
 * element and run the same measure on every delivery, disconnecting on
 * cleanup or when `deps` change. The hook is that shape and nothing more,
 * so a site that adopts it keeps the timing it had: the first measure runs
 * inside the commit's layout effect, and later ones arrive when the
 * platform delivers the observation. A measure that wants a frame of its
 * own, or several elements, keeps its own observer.
 *
 * The observer is built from the global constructor, so the motion gate's
 * hold on deliveries inside a held interior applies as it did before
 * (`lib/gesture-scope.ts`).
 *
 * Laws: [L03] the observer is registered in a layout effect; [L06] a
 * measure writes appearance through the DOM, and React state only for
 * what changes structure.
 *
 * @module components/tugways/use-measure
 */

import { useLayoutEffect, type DependencyList, type RefObject } from "react";

/** How {@link useMeasure} runs. */
export interface TugMeasureOptions {
  /** Measure once when the effect runs, before any observation. Default true. */
  initial?: boolean;
  /** Observe at all. Default true; false attaches nothing. */
  enabled?: boolean;
}

/**
 * Run `measure` with `ref`'s element now (unless `initial` is false) and
 * again whenever the element resizes. `deps` are the values `measure` reads
 * that should re-run it and re-attach the observer, exactly as a layout
 * effect's dependencies; the ref and `enabled` are always among them.
 */
export function useMeasure<E extends Element>(
  ref: RefObject<E | null>,
  measure: (element: E) => void,
  deps: DependencyList,
  options: TugMeasureOptions = {},
): void {
  const initial = options.initial ?? true;
  const enabled = options.enabled ?? true;
  useLayoutEffect(() => {
    if (!enabled) return undefined;
    const element = ref.current;
    if (element === null || typeof ResizeObserver === "undefined") return undefined;
    if (initial) measure(element);
    const observer = new ResizeObserver(() => measure(element));
    observer.observe(element);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the caller's deps stand for what `measure` reads
  }, [ref, enabled, initial, ...deps]);
}
