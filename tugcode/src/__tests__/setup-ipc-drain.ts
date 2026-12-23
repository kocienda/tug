/**
 * Test-only preload: no test ends with IPC writes still queued.
 *
 * `writeLine` chains each frame as `writeTail.then(() => Bun.write(...))`,
 * so `Bun.write` is looked up when the queued callback runs, not when the
 * frame was written. A test that emits real frames and never drains them
 * leaves callbacks on the tail; under load they run late — after a later
 * test's capture helper has swapped in its own `Bun.write` — and the
 * earlier test's frames land in that capture. `retract-prompt` failed that
 * way under `just ci`, catching a `session_init` that `wake-reinit` had
 * emitted and that test asserts it never sees.
 *
 * Draining after every test settles the tail while the real `Bun.write` is
 * back in place, so a frame is only ever captured by the test that wrote it.
 *
 * A session timer is the same leak one step removed: most tests never tear
 * their `SessionManager` down, so its 250 ms activity flush stays armed and
 * writes an `activity_delta` into whatever test is running when it fires.
 * `replay-runner` caught one from `rotation-cancels-open-turn` on a slow CI
 * runner. So every session timer is cleared before the drain, and a timer
 * never outlives the test that armed it.
 *
 * A Codex engine left open leaves its hook's door too, a directory on disk,
 * and those are closed here on the same terms.
 */
import { afterEach } from "bun:test";
import { closeStanding } from "../codex/hook-door.ts";
import { drainPendingWrites } from "../ipc.ts";
import { clearEveryTimerSet } from "../timer-set.ts";

afterEach(async () => {
  clearEveryTimerSet();
  closeStanding();
  await drainPendingWrites();
});
