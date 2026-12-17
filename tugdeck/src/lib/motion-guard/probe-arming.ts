/**
 * When the render-cost probe runs: while something moves AND a hand is
 * recording.
 *
 * The probe's readings feed nothing in the product — the breaker no longer
 * acts on them, and the only readers are `deck motion` and the tests — and
 * its at-rest chain costs a visible page about half a percent of a core for
 * as long as it is armed. The deck's motion instruments are off by default,
 * by the user's ruling (`record-switch.ts`), so the probe is one of them:
 * a motion hold alone no longer arms it. `deck motion cost` and `deck motion
 * rest` take their own readings on demand and are untouched by this.
 *
 * The gate is two facts and one rule, kept apart from both sources so it can
 * be read and tested as data: the registry's hold count, which moves on its
 * 0↔1 edges, and the record switch, which moves when a hand throws it. Armed
 * is `holds > 0 && recording`, and the probe is told only when that changes.
 *
 * @module lib/motion-guard/probe-arming
 */

/** The two calls the gate makes. The render-cost probe, in the product. */
export interface ArmableProbe {
  arm(): void;
  disarm(): void;
}

export interface ProbeArming {
  /** The registry's count moved; `0` is the falling edge. */
  holds(count: number): void;
  /** The record switch moved. */
  recording(on: boolean): void;
  /** Whether the gate has the probe armed. */
  readonly armed: boolean;
}

/** A gate over `probe`, starting from the given hold count and switch. */
export function createProbeArming(
  probe: ArmableProbe,
  initial: { holds: number; recording: boolean },
): ProbeArming {
  let holds = initial.holds;
  let recording = initial.recording;
  let armed = false;

  const apply = (): void => {
    const want = holds > 0 && recording;
    if (want === armed) return;
    armed = want;
    if (want) probe.arm();
    else probe.disarm();
  };
  apply();

  return {
    holds(count) {
      holds = count;
      apply();
    },
    recording(on) {
      recording = on;
      apply();
    },
    get armed() {
      return armed;
    },
  };
}
