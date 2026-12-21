/**
 * Pure classifier for how `useSessionCardObserver` routes a card's
 * `lastError`. Extracted so the branch logic is testable without
 * rendering the hook (the observer itself is a `useLayoutEffect`
 * subscription over real stores).
 *
 * Two causes unbind the card to its picker:
 *   - `auth_gate` — the per-session readiness gate refused the spawn: the
 *     engine's program is missing or too old, or nobody is signed in
 *     (`session_state_errored` whose message is one of
 *     {@link ENGINE_GATE_DETAILS}). The observer re-probes the engine's
 *     sign-in and stashes a `signed_out` notice.
 *   - `resume_failed` — a restore failed; the observer stashes a
 *     `resume_failed` notice.
 * Every other cause routes to the in-card banner and returns `null`.
 */

/** Minimal shape this classifier needs from a `lastError`. */
export interface RoutableCardError {
  cause: string;
  message: string;
}

export type CardErrorRoute = "auth_gate" | "resume_failed" | null;

/**
 * The errored details tugcast's readiness gate publishes, one set per
 * engine: Claude's two, then Codex's three.
 */
export const ENGINE_GATE_DETAILS = [
  "auth_required",
  "claude_missing",
  "codex_missing",
  "codex_below_floor",
  "openai_auth_required",
] as const;

export type EngineGateDetail = (typeof ENGINE_GATE_DETAILS)[number];

/**
 * The readiness-gate detail an errored message carries, or `null` when it is
 * some other error. The detail is the message's first line; anything after
 * it is for the person (see {@link engineGateNote}).
 */
export function engineGateDetail(message: string): EngineGateDetail | null {
  const head = message.split("\n", 1)[0]!.trim();
  return (ENGINE_GATE_DETAILS as readonly string[]).includes(head)
    ? (head as EngineGateDetail)
    : null;
}

/** What a readiness-gate message says after its first line, or `""`. */
export function engineGateNote(message: string): string {
  const cut = message.indexOf("\n");
  return cut < 0 ? "" : message.slice(cut + 1).trim();
}

/** Whether a readiness-gate detail is about Codex rather than Claude Code. */
export function isCodexGateDetail(detail: EngineGateDetail): boolean {
  return detail === "codex_missing" || detail === "codex_below_floor" || detail === "openai_auth_required";
}

/** Classify a card `lastError` into its observer route (`null` = not routed). */
export function classifyCardError(err: RoutableCardError | null): CardErrorRoute {
  if (err === null) return null;
  if (
    err.cause === "session_state_errored" &&
    engineGateDetail(err.message) !== null
  ) {
    return "auth_gate";
  }
  if (err.cause === "resume_failed") return "resume_failed";
  return null;
}
