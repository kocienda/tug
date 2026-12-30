/**
 * `useCommandDescription` — the one line a side model wrote for a Bash call
 * that arrived with no description of its own, live from the session's
 * store. `undefined` outside a session (the gallery, a preview) and for a
 * call no line was written for.
 *
 * Laws: [L02] external state enters React through `useSyncExternalStore`;
 *       the selector reads this call's line alone, a string, so a publish
 *       that leaves it alone re-renders nothing.
 *
 * @module lib/code-session-store/hooks/use-command-description
 */

import { useCallback } from "react";
import { useSyncExternalStore } from "@/lib/gesture-scope";

import type { CodeSessionStore } from "@/lib/code-session-store";

/** Stable no-op subscribe for the no-session (gallery) mount. */
const noopSubscribe = (): (() => void) => () => {};

export function useCommandDescription(
  session: CodeSessionStore | undefined,
  toolUseId: string,
): string | undefined {
  const select = useCallback(
    (): string | undefined => session?.getSnapshot().commandDescriptions[toolUseId],
    [session, toolUseId],
  );
  return useSyncExternalStore(session?.subscribe ?? noopSubscribe, select, select);
}
