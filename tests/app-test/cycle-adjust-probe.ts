/**
 * cycle-adjust-probe — a frame recorder for click, then adjust.
 *
 * `armAdjustRecorder` starts a `requestAnimationFrame` loop inside the page
 * under test, before the press, that records each frame's reading of a
 * cycle's host: its height, the map's top, and what its scroller has left to
 * scroll. The press is timed from the page's own first `pointerdown` or
 * `click` after arming, so a sample's `t` is milliseconds since the press as
 * the page saw it. `collectAdjustSamples` stops the loop and hands the array
 * back. Assertions are over the array, never over one reading.
 *
 * The sampler is test code that happens to live in the page. It is not
 * product polling: nothing it does survives the `evalJS` that reads it. A
 * covered harness window stalls `requestAnimationFrame`, so a recorder that
 * comes back with few frames is reporting occlusion, which `expectFrames`
 * says in its failure.
 *
 * @module tests/app-test/cycle-adjust-probe
 */

import { expect } from "bun:test";

import type { App, BodyApp } from "./_harness";

export type AdjustPage = App | BodyApp;

/** What the recorder reads off the page each frame. */
export interface AdjustTargets {
  /** The element whose height moves: the shade, or the Cycles & Arcs pane. */
  host: string;
  /** The map's well, whose top must not move for the beat. */
  map: string;
  /** The scroller the rows scroll in. */
  scroller: string;
}

export interface AdjustSample {
  /** Milliseconds since the press; negative for frames before it. */
  t: number;
  height: number;
  mapTop: number;
  /** The scroller's scroll height less its client height. */
  overflow: number;
  /** How many asset rows the scroller holds: what a chevron press changes. */
  rows: number;
}

/** Start recording, before the press. The loop ends itself after `ms`. */
export async function armAdjustRecorder(page: AdjustPage, targets: AdjustTargets, ms = 2500): Promise<void> {
  await page.evalJS<boolean>(`(function () {
  const T = ${JSON.stringify(targets)};
  const rec = { t0: null, samples: [], stop: false };
  window.__cycleAdjustRec = rec;
  const mark = () => { if (rec.t0 === null) rec.t0 = performance.now(); };
  document.addEventListener("pointerdown", mark, { capture: true, once: true });
  document.addEventListener("click", mark, { capture: true, once: true });
  const start = performance.now();
  const round = (n) => Math.round(n * 10) / 10;
  const frame = () => {
    if (rec.stop) return;
    const now = performance.now();
    const host = document.querySelector(T.host);
    const map = document.querySelector(T.map);
    const scroller = document.querySelector(T.scroller);
    if (host && map && scroller) {
      rec.samples.push({
        t: round(rec.t0 === null ? -1 : now - rec.t0),
        height: round(host.getBoundingClientRect().height),
        mapTop: round(map.getBoundingClientRect().top),
        overflow: scroller.scrollHeight - scroller.clientHeight,
        rows: scroller.querySelectorAll('[data-slot="cycle-surface-asset"]').length,
      });
    }
    if (now - start < ${ms}) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  return true;
})()`);
}

/** Stop recording and return the frames. */
export async function collectAdjustSamples(page: AdjustPage): Promise<AdjustSample[]> {
  return page.evalJS<AdjustSample[]>(`(function () {
  const rec = window.__cycleAdjustRec;
  if (!rec) return [];
  rec.stop = true;
  return rec.samples;
})()`);
}

/** Enough frames to judge, or a failure that names occlusion. */
export function expectFrames(samples: readonly AdjustSample[], least = 20): void {
  expect(
    samples.length,
    `only ${samples.length} frames sampled: a covered harness window stalls requestAnimationFrame`,
  ).toBeGreaterThanOrEqual(least);
}

/**
 * The beat held: every frame from the press until `beatMs` stands at the
 * pre-press height and map top, within half a pixel.
 */
export function expectHeldForBeat(samples: readonly AdjustSample[], beatMs: number, label: string): void {
  const before = samples.filter((s) => s.t < 0);
  const pre = before[before.length - 1] ?? samples[0];
  expect(pre, `${label}: a frame before the press`).toBeDefined();
  const beat = samples.filter((s) => s.t >= 0 && s.t < beatMs);
  expect(beat.length, `${label}: frames inside the beat`).toBeGreaterThan(0);
  for (const s of beat) {
    expect(Math.abs(s.height - pre!.height), `${label}: height at ${s.t} ms`).toBeLessThanOrEqual(0.5);
    expect(Math.abs(s.mapTop - pre!.mapTop), `${label}: map top at ${s.t} ms`).toBeLessThanOrEqual(0.5);
  }
}

/**
 * The heights after the press move monotonically: one direction, never back.
 * A step of a pixel or less is the body view's frame rounding to whole
 * pixels as a move starts, never a movement of its own.
 */
export function expectOneMovement(samples: readonly AdjustSample[], label: string): void {
  const after = samples.filter((s) => s.t >= 0).map((s) => s.height);
  let direction = 0;
  let runs = 0;
  for (let i = 1; i < after.length; i++) {
    const d = after[i]! - after[i - 1]!;
    if (Math.abs(d) <= 1) continue;
    const sign = Math.sign(d);
    if (sign !== direction) runs += 1;
    direction = sign;
  }
  expect(runs, `${label}: the height moved in ${runs} runs`).toBeLessThanOrEqual(1);
}

/** The last frame's reading. */
export function lastSample(samples: readonly AdjustSample[]): AdjustSample {
  const last = samples[samples.length - 1];
  expect(last, "a last frame").toBeDefined();
  return last!;
}

/** The beat in this page, in ms: the product's 300 ms scaled by `--tug-timing`. */
export async function pageBeatMs(page: AdjustPage): Promise<number> {
  return page.evalJS<number>(
    `300 * (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--tug-timing")) || 1)`,
  );
}

/**
 * Wait for the movement after a press to be over: the beat has passed since
 * the press the recorder saw, no surface under `host` still has a beat or a
 * wait for a record pending (`data-cycle-adjust-pending`, which the module
 * holds from the press to the settle), and nothing under `host` (itself
 * included) is still animating, for three polls running.
 */
export async function awaitAdjusted(page: AdjustPage, host: string, beatMs: number, timeoutMs = 8000): Promise<void> {
  await page.waitForCondition<boolean>(
    `(() => {
       const rec = window.__cycleAdjustRec;
       if (!rec || rec.t0 === null || performance.now() - rec.t0 < ${beatMs} + 120) return false;
       const el = document.querySelector(${JSON.stringify(host)});
       if (!el) return false;
       const busy =
         el.querySelector("[data-cycle-adjust-pending]") !== null ||
         el.getAnimations({ subtree: true }).some((a) => a.playState === "running");
       rec.quiet = busy ? 0 : (rec.quiet ?? 0) + 1;
       return rec.quiet >= 3;
     })()`,
    { timeoutMs },
  );
}
