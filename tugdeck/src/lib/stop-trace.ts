/**
 * Why the deck asked a session to stop.
 *
 * A stop reaches a session through three doors on its store (`interrupt`,
 * `popInteractive`, `forceStop`), and the frame that leaves says nothing of
 * which door it came through or what the user did just before. On 2026-12-12
 * two arcs were stopped a tenth of a second after a workspace switch, each
 * with two stop frames in one millisecond, and the logs could not say which
 * path sent them. This is the record that answers it next time: one line per
 * door call, carrying the door, the page it was called on, the call stack,
 * and the last few input events the page saw with their ages.
 *
 * The input record is a ring of the page's own trusted and untrusted
 * pointer and key events, taken in the capture phase so a handler that
 * stops propagation does not hide one. It holds no text: a key event keeps
 * its `key` only when it is a named key or held with a modifier, so nothing
 * the user typed is ever logged.
 */

import { page } from "@/bus/page";
import { tugDevLogStore } from "./tug-dev-log-store/tug-dev-log-store";

export const STOP_TRACE_LOG_SOURCE = "stop-trace";

/** The store method a stop was asked through. */
export type StopDoor = "interrupt" | "popInteractive" | "forceStop";

interface InputRecord {
  readonly type: string;
  readonly at: number;
  readonly trusted: boolean;
  readonly key?: string;
  readonly button?: number;
  readonly target: string;
}

const RING_SIZE = 6;
const ring: InputRecord[] = [];
let listening = false;

/** A short name for an event's target: tag, id, test id and first classes. */
function describeTarget(target: EventTarget | null): string {
  if (typeof Element === "undefined" || !(target instanceof Element)) return "-";
  const id = target.id !== "" ? `#${target.id}` : "";
  const testId = target.getAttribute("data-testid");
  const slot = target.getAttribute("data-slot");
  const classes = Array.from(target.classList).slice(0, 3).join(".");
  return (
    target.tagName.toLowerCase() +
    id +
    (classes !== "" ? `.${classes}` : "") +
    (testId !== null ? `[testid=${testId}]` : "") +
    (slot !== null ? `[slot=${slot}]` : "")
  );
}

/** A key's name when it is not text: a named key, or any key under a modifier. */
function describeKey(event: KeyboardEvent): string {
  const held = (event.metaKey ? "⌘" : "") + (event.ctrlKey ? "⌃" : "") + (event.altKey ? "⌥" : "");
  if (held !== "") return `${held}${event.shiftKey ? "⇧" : ""}${event.key}`;
  return event.key.length > 1 ? event.key : "(text)";
}

function record(event: Event): void {
  const entry: InputRecord = {
    type: event.type,
    at: Date.now(),
    trusted: event.isTrusted,
    ...(typeof KeyboardEvent !== "undefined" && event instanceof KeyboardEvent
      ? { key: describeKey(event) }
      : {}),
    ...(typeof MouseEvent !== "undefined" && event instanceof MouseEvent
      ? { button: event.button }
      : {}),
    target: describeTarget(event.target),
  };
  ring.push(entry);
  if (ring.length > RING_SIZE) ring.shift();
}

/** Start the input record, once per page. A page with no window records nothing. */
function ensureListening(): void {
  if (listening || typeof window === "undefined") return;
  listening = true;
  for (const type of ["pointerdown", "pointerup", "click", "keydown", "keyup"]) {
    window.addEventListener(type, record, { capture: true, passive: true });
  }
}

ensureListening();

/**
 * The call stack above the door, without the frames of this module. Each
 * frame drops its origin, since the mirror into `tugcast.log` cuts a line's
 * detail at 2000 characters and the origin is the same on every frame.
 */
function callerStack(): string[] {
  const stack = new Error().stack ?? "";
  return stack
    .split("\n")
    .map((line) => line.trim().replace(/[a-z-]+:\/\/[^/\s]+\//, ""))
    .filter((line) => line !== "" && line !== "Error" && !line.includes("stop-trace"))
    .slice(0, 8);
}

/**
 * Record one call through a stop door. Called before the store dispatches,
 * so the line stands even when the engine then decides there is nothing to
 * stop; the engine's own `stop frame sent` line says whether a frame left.
 */
export function traceStop(
  door: StopDoor,
  facts: {
    tugSessionId: string;
    reason?: string | undefined;
    phase: string;
    canInterrupt: boolean;
    interruptInFlight: boolean;
  },
): void {
  ensureListening();
  const now = Date.now();
  tugDevLogStore.warn(STOP_TRACE_LOG_SOURCE, "stop asked", {
    door,
    ...facts,
    page: page.isBody ? "body" : "shell",
    cardId: page.cardId,
    visibility: typeof document !== "undefined" ? document.visibilityState : "-",
    hasFocus: typeof document !== "undefined" ? document.hasFocus() : false,
    activeElement: typeof document !== "undefined" ? describeTarget(document.activeElement) : "-",
    inputs: ring.map((entry) => ({
      type: entry.type,
      ageMs: now - entry.at,
      trusted: entry.trusted,
      ...(entry.key !== undefined ? { key: entry.key } : {}),
      ...(entry.button !== undefined ? { button: entry.button } : {}),
      target: entry.target,
    })),
    stack: callerStack(),
  });
}
