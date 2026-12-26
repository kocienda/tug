/**
 * glab-setup-store — GitLab's `glab` as Configure Tug knows it, as
 * `gh-setup-store` knows GitHub's `gh`.
 *
 * Fed only by `glab_result`, tugcast's answer to `check_glab`. The wizard asks
 * when it opens and on Recheck, never on a timer.
 *
 * Laws: [L02] read through `useSyncExternalStore` ({@link useGlabSetup}); the
 * snapshot is replaced, never mutated.
 *
 * @module lib/glab-setup-store
 */

import { useSyncExternalStore } from "@/lib/gesture-scope";
import type { TugConnection } from "@/connection";
import { parseGhView, type GhView } from "@/lib/gh-view";
import { Subscribable } from "@/lib/subscribable";

export interface GlabSetupSnapshot {
  /** The last answer, or `null` before the first. */
  glab: GhView | null;
  /** The version `glab` answered, when it is here. */
  version: string | null;
  /** A check was sent and has not been answered. */
  checking: boolean;
}

const INITIAL: GlabSetupSnapshot = { glab: null, version: null, checking: false };

class GlabSetupStore extends Subscribable {
  private _snapshot: GlabSetupSnapshot = INITIAL;

  getSnapshot = (): GlabSetupSnapshot => this._snapshot;

  /** Ask tugcast to look. With no wire nothing is asked, and nothing waits. */
  requestCheck(connection: Pick<TugConnection, "trySendControlFrame"> | null): void {
    const checking = connection?.trySendControlFrame("check_glab", {}) ?? false;
    this._snapshot = { ...this._snapshot, checking };
    this.notify();
  }

  applyResult(glab: GhView, version: string | null): void {
    this._snapshot = { glab, version, checking: false };
    this.notify();
  }
}

export const glabSetupStore = new GlabSetupStore();

/** React read of the setup wizard's `glab` state ([L02]). */
export function useGlabSetup(): GlabSetupSnapshot {
  return useSyncExternalStore(glabSetupStore.subscribe, glabSetupStore.getSnapshot);
}

/** Apply a `glab_result` CONTROL payload: a `GhView` and `version`. */
export function applyGlabResultPayload(payload: Record<string, unknown>): void {
  const glab = parseGhView(payload);
  if (glab === null) return;
  glabSetupStore.applyResult(glab, typeof payload.version === "string" ? payload.version : null);
}
