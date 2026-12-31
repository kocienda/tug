/**
 * What kind of progress a run makes, as the verb that reported it said.
 *
 * The word comes over the wire in a report's `shape`, so a run is drawn by
 * what its reporter knows rather than by a guess from the unit it counts in.
 * The six are `RunShape` in `tugrust/crates/tugcore/src/run_shape.rs`.
 */

const RUN_SHAPES = ["items", "stages", "levels", "amount", "wait", "open"] as const;

export type RunShape = (typeof RUN_SHAPES)[number];

/** The shape a wire value names; `undefined` for any other word, or none. */
export function narrowRunShape(raw: unknown): RunShape | undefined {
  return RUN_SHAPES.find((shape) => shape === raw);
}
