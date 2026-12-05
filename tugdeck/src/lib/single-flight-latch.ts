/**
 * single-flight-latch — run one asynchronous step at a time behind a latch
 * that clears however the step ends.
 *
 * A title bar's close keeps two such latches: one while the shell says how
 * far a reveal travels, one while a close guard's sheet is up. A second
 * gesture during either is the same one arriving twice and is swallowed.
 * A latch that cleared only on success would swallow every gesture after
 * one rejection, until the bar remounted: a close box that does nothing,
 * with nothing said ([L31]). So the latch clears on fulfilment and on
 * rejection alike, and a rejection is reported.
 *
 * @module lib/single-flight-latch
 */

/** A latch a caller holds across renders: a `useRef(false)` is one. */
export interface Latch {
  current: boolean;
}

/**
 * Run `step` behind `latch`. Returns false, running nothing, while the latch
 * is already set; otherwise sets it, runs `step`, and clears it when the
 * step's promise settles, before calling `then` with its value or `failed`
 * with its reason.
 */
export function runLatched<T>(
  latch: Latch,
  step: () => Promise<T>,
  then: (value: T) => void,
  failed: (reason: unknown) => void,
): boolean {
  if (latch.current) return false;
  latch.current = true;
  let pending: Promise<T>;
  try {
    pending = step();
  } catch (reason) {
    pending = Promise.reject(reason);
  }
  pending.then(
    (value) => {
      latch.current = false;
      then(value);
    },
    (reason: unknown) => {
      latch.current = false;
      failed(reason);
    },
  );
  return true;
}
