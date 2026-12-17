/**
 * probe-arming.test.ts — the render-cost probe arms only while something
 * holds motion AND the record switch is on.
 *
 * The gate is wired here exactly as `installMotionGuard()` wires it, to the
 * real registry's edges and the real record switch; the probe it drives is a
 * record of what it was told, because the real one schedules frames and this
 * file has no page.
 *
 * @covers tugdeck/src/lib/motion-guard/probe-arming.ts
 * @covers tugdeck/src/lib/motion-guard/record-switch.ts
 * @covers tugdeck/src/lib/motion-guard/registry.ts
 */

import { afterEach, describe, expect, test } from "bun:test";

import { deckTrace } from "@/deck-trace";
import { createProbeArming, type ProbeArming } from "../probe-arming";
import { isRecording, onRecordSwitch, recordSwitch } from "../record-switch";
import { acquireMotionHold, motionHolds, onMotionEdge } from "../registry";

const teardown: Array<() => void> = [];

afterEach(() => {
  while (teardown.length > 0) teardown.pop()?.();
  recordSwitch(false);
  deckTrace.enable(false);
});

/** The gate on the live sources, over a probe that records its calls. */
function wired(): { gate: ProbeArming; calls: string[] } {
  const calls: string[] = [];
  const gate = createProbeArming(
    { arm: () => calls.push("arm"), disarm: () => calls.push("disarm") },
    { holds: motionHolds(), recording: isRecording() },
  );
  teardown.push(onMotionEdge((holds) => gate.holds(holds)));
  teardown.push(onRecordSwitch((on) => gate.recording(on)));
  return { gate, calls };
}

function hold(): () => void {
  const release = acquireMotionHold();
  teardown.push(release);
  return release;
}

describe("probe arming", () => {
  test("a motion edge does not arm the probe while recording is off", () => {
    const { gate, calls } = wired();
    const release = hold();
    expect(motionHolds()).toBeGreaterThan(0);
    expect(gate.armed).toBe(false);
    release();
    expect(calls).toEqual([]);
  });

  test("switching recording on with holds outstanding arms it", () => {
    const { gate, calls } = wired();
    hold();
    recordSwitch(true);
    expect(gate.armed).toBe(true);
    expect(calls).toEqual(["arm"]);
  });

  test("switching recording off disarms it", () => {
    const { gate, calls } = wired();
    hold();
    recordSwitch(true);
    recordSwitch(false);
    expect(gate.armed).toBe(false);
    expect(calls).toEqual(["arm", "disarm"]);
  });

  test("while recording, the probe follows the holds' edges", () => {
    const { gate, calls } = wired();
    recordSwitch(true);
    expect(calls).toEqual([]);
    const release = hold();
    expect(gate.armed).toBe(true);
    release();
    expect(gate.armed).toBe(false);
    expect(calls).toEqual(["arm", "disarm"]);
  });

  test("a gate built with holds out and recording on arms at once", () => {
    const calls: string[] = [];
    const gate = createProbeArming(
      { arm: () => calls.push("arm"), disarm: () => calls.push("disarm") },
      { holds: 2, recording: true },
    );
    expect(gate.armed).toBe(true);
    expect(calls).toEqual(["arm"]);
  });

  test("a repeated fact tells the probe nothing", () => {
    const calls: string[] = [];
    const gate = createProbeArming(
      { arm: () => calls.push("arm"), disarm: () => calls.push("disarm") },
      { holds: 0, recording: false },
    );
    gate.recording(true);
    gate.recording(true);
    gate.holds(1);
    gate.holds(3);
    gate.holds(0);
    gate.holds(0);
    expect(calls).toEqual(["arm", "disarm"]);
  });
});

describe("onRecordSwitch", () => {
  test("hears each change once, and not a throw that changes nothing", () => {
    const heard: boolean[] = [];
    teardown.push(onRecordSwitch((on) => heard.push(on)));
    recordSwitch();
    recordSwitch(true);
    recordSwitch(true);
    recordSwitch();
    recordSwitch(false);
    recordSwitch(false);
    expect(heard).toEqual([true, false]);
  });
});
