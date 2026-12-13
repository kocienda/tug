/**
 * The list view's module-level DOM write queue.
 */

/**
 * Attribute writes the current commit owes the DOM, drained once the whole
 * commit's layout effects are done.
 *
 * `setAttribute` dirties style, and a commit that writes one between two of
 * its own geometry reads pays a forced style resolution for the second. This
 * component's layout effects are a long alternation of exactly that — the
 * anchor writer ends on `data-tug-scroll-state` and the very next effect
 * reads `scrollTop`; the eviction writer lands ahead of the pin effect's
 * `clientHeight`. Folding a session card was paying about thirty chains that
 * way.
 *
 * The queue is MODULE-level, not per-instance, and that is the whole of why
 * it works. React runs every mounted component's layout effects in one pass,
 * so a per-instance flush only holds its own writes back to its own last
 * effect — and a deck showing several lists still has instance A's flush
 * landing ahead of instance B's first read. One queue for the module, drained
 * in a microtask, puts every list's writes after every list's reads.
 *
 * A microtask still runs inside the commit's own task, before the browser can
 * paint, so the attributes land in the commit that computed them. Every one
 * of them is written FOR a reader outside that task — the save bag's capture,
 * the eviction lab, an `/api/eval` probe, a `MutationObserver` that schedules
 * a frame — so none is read back before the drain. Values are captured where
 * the effect that owed them ran, so what lands is that effect's answer.
 *
 * A write whose element has since left the document is a no-op on a detached
 * node, which is the correct outcome for a list that unmounted mid-commit.
 */
const pendingDomWrites: Array<() => void> = [];
let domWriteFlushScheduled = false;

export function queueDomWrite(write: () => void): void {
  pendingDomWrites.push(write);
  if (domWriteFlushScheduled) return;
  domWriteFlushScheduled = true;
  queueMicrotask(() => {
    domWriteFlushScheduled = false;
    const queued = pendingDomWrites.splice(0, pendingDomWrites.length);
    for (const pending of queued) pending();
  });
}
