/**
 * What this launch of tugcast came up without: the startup steps a panic made
 * it skip (`boot::guard` in tugcast), so the deck can tell the user once
 * rather than leave them to find a missing feature on their own.
 *
 * The record is tugcast's (`GET /api/launch-health`). The deck reads it once
 * a page, on first use: the list is fixed when tugcast starts serving, so a
 * second read would tell nothing. A failed read leaves the store empty and is
 * not retried (no polling); the notice is a courtesy, and the panic is in the
 * log either way. Reads enter React through `useSyncExternalStore` [L02].
 *
 * @module lib/launch-health-store
 */

import { useEffect } from "react";

import { useSyncExternalStore } from "@/lib/gesture-scope";

/** One startup step tugcast skipped, and the panic that made it. */
export interface SkippedStep {
  step: string;
  panic: string;
}

/** What tugcast says about its own launch. */
export interface LaunchHealth {
  skipped: SkippedStep[];
  /** The folder its log, with each panic's location, is written to. */
  logDir: string;
}

let health: LaunchHealth | null = null;
let asked = false;
let noticeShown = false;
const listeners = new Set<() => void>();

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** The route's answer, narrowed; anything malformed is null. */
export function narrowLaunchHealth(body: unknown): LaunchHealth | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  if (b.status !== "ok" || typeof b.logDir !== "string" || !Array.isArray(b.skipped)) return null;
  const skipped: SkippedStep[] = [];
  for (const entry of b.skipped) {
    if (typeof entry !== "object" || entry === null) return null;
    const e = entry as Record<string, unknown>;
    if (typeof e.step !== "string" || typeof e.panic !== "string") return null;
    skipped.push({ step: e.step, panic: e.panic });
  }
  return { skipped, logDir: b.logDir };
}

async function fetchLaunchHealth(): Promise<void> {
  let answer: LaunchHealth | null = null;
  try {
    const response = await fetch("/api/launch-health");
    if (response.ok) answer = narrowLaunchHealth(await response.json());
  } catch {
    answer = null;
  }
  health = answer;
  for (const cb of [...listeners]) cb();
}

/** What tugcast came up without, or null until it has been read. */
export function useLaunchHealth(): LaunchHealth | null {
  useEffect(() => {
    if (asked) return;
    asked = true;
    void fetchLaunchHealth();
  }, []);
  return useSyncExternalStore(subscribe, () => health, () => null);
}

/**
 * Claim the one showing of the notice this page gets. True the first time
 * only, so a remount of the component that shows it never shows it twice.
 */
export function claimLaunchNotice(): boolean {
  if (noticeShown) return false;
  noticeShown = true;
  return true;
}

/** `a`, `a and b`, `a, b and c`: the steps as one phrase of a sentence. */
export function listSteps(steps: readonly string[]): string {
  if (steps.length <= 1) return steps[0] ?? "";
  return `${steps.slice(0, -1).join(", ")} and ${steps[steps.length - 1]}`;
}

/** The notice's message: what was skipped, what that costs, and what to do. */
export function launchNoticeMessage(skipped: readonly SkippedStep[]): string {
  const those = skipped.length === 1 ? "that step" : "those steps";
  return (
    `Something went wrong while Tug was starting, so it skipped ${listSteps(skipped.map((s) => s.step))} ` +
    `and carried on. Tug is running, but what ${those} set up may be missing or out of date. ` +
    `The details are in tugcast.log in Tug's log folder; please include them if you report this.`
  );
}
