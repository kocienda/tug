/**
 * How long a command of a given kind usually takes, read from tugcast's
 * record of every foreground call's wall time, so the TIME reading can set a
 * running call against it: "running Bash · cargo nextest · 1m 20s of usually
 * 2m 05s".
 *
 * The record is tugcast's (`GET /api/call-median?command=<cmd>`), and the
 * deck asks once per distinct command head for the page's life: a head's
 * median moves by one call in thousands, so a second read would tell
 * nothing. The whole command is sent, so the server's `command_head` decides
 * the head; the cache is keyed by `commandHead` (`session-time.ts`), its
 * mirror, so a call-marked command — never alike twice — still asks once. A
 * failed read leaves no entry and is not retried on a timer (no polling);
 * the next call of that head asks again. Reads enter React through
 * `useSyncExternalStore` [L02].
 */

import { useEffect } from "react";

import { useSyncExternalStore } from "@/lib/gesture-scope";
import { commandHead } from "@/lib/session-time";

/** A head's usual wall time, as the record answers it. */
export interface CallMedian {
  head: string;
  /** The median wall time, or null when the head has too few calls. */
  medianMs: number | null;
  calls: number;
}

const medians = new Map<string, CallMedian | "pending">();
const listeners = new Set<() => void>();

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** The route's answer, narrowed; anything malformed is null. */
export function narrowCallMedian(body: unknown): CallMedian | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  if (typeof b.head !== "string" || typeof b.calls !== "number") return null;
  if (b.medianMs !== null && typeof b.medianMs !== "number") return null;
  return { head: b.head, medianMs: b.medianMs, calls: b.calls };
}

async function fetchCallMedian(key: string, command: string): Promise<void> {
  medians.set(key, "pending");
  let answer: CallMedian | null = null;
  try {
    const response = await fetch(`/api/call-median?command=${encodeURIComponent(command)}`);
    if (response.ok) answer = narrowCallMedian(await response.json());
  } catch {
    answer = null;
  }
  if (answer === null) medians.delete(key);
  else medians.set(key, answer);
  for (const cb of [...listeners]) cb();
}

/**
 * The usual time of `command`'s head, or null while it is unknown — not yet
 * read, read and failed, or no command at all.
 */
export function useCallMedian(command: string | null): CallMedian | null {
  const key = command === null ? null : commandHead(command);
  useEffect(() => {
    if (command === null || key === null || key === "" || medians.has(key)) return;
    void fetchCallMedian(key, command);
  }, [command, key]);
  return useSyncExternalStore(
    subscribe,
    () => {
      const entry = key === null ? undefined : medians.get(key);
      return entry === undefined || entry === "pending" ? null : entry;
    },
    () => null,
  );
}
