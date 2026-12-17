/**
 * The motion guard — the enforcement layer the animation doctrine lacked.
 *
 * The doctrine says motion never runs on the main thread, and until this
 * module there was nothing on the shipping surface that could *check*. The
 * guard is four pieces and one install:
 *
 *   - `registry.ts` — loop owners say when they are moving ([D7]);
 *   - `render-cost-probe.ts` — the page measures its own per-frame rendering
 *     update, armed by the registry's edges while the record switch is on
 *     ([B01], [B03]; `probe-arming.ts`);
 *   - `input-latency.ts` — input-to-next-paint, where the engine reports it;
 *   - `diagnostics.ts` — `window.__tugMotion`, so a release build can be
 *     asked what is ticking and which loop is paying for it ([B04]).
 *
 * `installMotionGuard()` is called unconditionally from `main.tsx` and from
 * each body's `body/body-main.ts`, in every build: a body's loops hold in its
 * own page's registry, so each page measures and reports its own motion.
 * The cost at rest is one property assignment and one set of listeners:
 * with no motion anywhere, or with nobody recording, the probe is disarmed,
 * and a disarmed probe holds no timer and schedules no rendering update.
 *
 *   - `breaker.ts` — the hand switch: `demote(true)` stills every
 *     long-running loop on the deck through one CSS variable ([P06]). It
 *     used to throw itself on the probe's readings; it no longer does, and
 *     its docblock says why. Nothing in the guard turns the user's motion
 *     off on its own.
 *
 * @module lib/motion-guard
 */

import { cardServicesStore } from "@/lib/card-services-store";

import { installMotionDiagnostics } from "./diagnostics";
import { installInputLatency } from "./input-latency";
import { motionHolds, onMotionEdge } from "./registry";
import { isRecording, onRecordSwitch } from "./record-switch";
import { createProbeArming } from "./probe-arming";
import { renderCostProbe } from "./render-cost-probe";
import { nothingInFlight } from "./breaker";

export {
  acquireMotionHold,
  motionHolds,
  onMotionEdge,
  useMotionHold,
} from "./registry";
export {
  burst,
  renderCostProbe,
  restFromGaps,
  sampleFrame,
  sampleRest,
  summarize,
  RENDER_COST_BUDGET_MS,
  REST_STALL_FLOOR_MS,
  REST_UPDATES_BUDGET_PER_S,
  REST_WINDOW_MS,
  SAMPLE_INTERVAL_MS,
  type RenderCostSample,
  type RenderCostSummary,
  type RestReading,
  type StampedRestReading,
} from "./render-cost-probe";
export {
  inputLatency,
  inputLatencySupported,
  type InputLatencyReading,
} from "./input-latency";
export { tugMotion, type TugMotionDiagnostics } from "./diagnostics";
export {
  holdWhileVisible,
  observeOffscreen,
  offscreenPaused,
  offscreenPauseEnabled,
  offscreenWatched,
  setOffscreenPause,
  useOffscreenMotionHold,
  useOffscreenPause,
  OFFSCREEN_ATTRIBUTE,
} from "./offscreen";
export {
  motionBreaker,
  nothingInFlight,
  DEMOTED_ATTRIBUTE,
  IN_FLIGHT_PHASES,
  type MotionBreaker,
} from "./breaker";

let installed = false;

/** Wire the guard. Idempotent; called once per page, from `main.tsx` and `body/body-main.ts`. */
export function installMotionGuard(): void {
  if (installed) return;
  installed = true;

  // The probe follows the holds while a hand is recording: something started
  // moving, start reading; everything stopped, or the switch went off, stop
  // reading. A deck nobody is recording takes no sample at all. Nothing polls
  // to find out which. The switch's own load-time adoption runs in
  // `installMotionDiagnostics()` below, after this listener is in place.
  const arming = createProbeArming(renderCostProbe, {
    holds: motionHolds(),
    recording: isRecording(),
  });
  onMotionEdge((holds) => arming.holds(holds));
  onRecordSwitch((on) => arming.recording(on));

  // Every sample records what the deck was doing when it was taken, so a
  // reader of the ring can tell a walk nobody asked for from a turn
  // legitimately laying out every frame. The store walk is the adapter; the
  // condition is pure.
  renderCostProbe.setInFlightSource(() => {
    const phases: string[] = [];
    cardServicesStore.forEachCodeSessionStore((store) => {
      phases.push(store.getSnapshot().phase);
    });
    return !nothingInFlight(phases);
  });

  // A gesture is a settle: the canvas marks itself `data-imposer-settling`
  // for the settle's length, and the occlusion controller reads the same
  // mark. A sample taken under it is a deck with a reason to update every
  // frame, and the sample says so.
  renderCostProbe.setGestureSource(
    () => document.querySelector("[data-imposer-settling]") !== null,
  );

  installInputLatency();
  installMotionDiagnostics();
}
