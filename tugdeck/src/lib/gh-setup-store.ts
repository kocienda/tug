/**
 * gh-setup-store — GitHub's `gh` as Configure Tug knows it: whether it is here
 * and signed in, and what fixes it when not.
 *
 * Fed only by `gh_result`, tugcast's answer to `check_gh`. The wizard asks when
 * it opens and on Recheck, never on a timer. `readVersion` asks tugcast to read
 * `gh`'s newest version from GitHub when the install command needs it, which is
 * asked for only while the rows are open.
 *
 * Lookout has a reading of its own in its snapshot; tugcast keeps the two in
 * step, so nothing here passes anything on.
 *
 * Laws: [L02] read through `useSyncExternalStore` ({@link useGhSetup}); the
 * snapshot is replaced, never mutated.
 *
 * @module lib/gh-setup-store
 */

import { useSyncExternalStore } from "@/lib/gesture-scope";
import type { TugConnection } from "@/connection";
import { parseGhView, type GhView } from "@/lib/gh-view";
import { Subscribable } from "@/lib/subscribable";

export interface GhSetupSnapshot {
  /** The last answer, or `null` before the first. */
  gh: GhView | null;
  /** The version `gh` answered, when it is here. */
  version: string | null;
  /** The last answer came of asking GitHub its newest version. */
  versionAsked: boolean;
  /** A check was sent and has not been answered. */
  checking: boolean;
}

const INITIAL: GhSetupSnapshot = { gh: null, version: null, versionAsked: false, checking: false };

class GhSetupStore extends Subscribable {
  private _snapshot: GhSetupSnapshot = INITIAL;

  getSnapshot = (): GhSetupSnapshot => this._snapshot;

  /** Ask tugcast to look. With no wire nothing is asked, and nothing waits. */
  requestCheck(connection: Pick<TugConnection, "trySendControlFrame"> | null, readVersion: boolean): void {
    const checking = connection?.trySendControlFrame("check_gh", { readVersion }) ?? false;
    this._snapshot = { ...this._snapshot, checking };
    this.notify();
  }

  applyResult(gh: GhView, version: string | null, versionAsked: boolean): void {
    this._snapshot = { gh, version, versionAsked, checking: false };
    this.notify();
  }
}

export const ghSetupStore = new GhSetupStore();

/** React read of the setup wizard's `gh` state ([L02]). */
export function useGhSetup(): GhSetupSnapshot {
  return useSyncExternalStore(ghSetupStore.subscribe, ghSetupStore.getSnapshot);
}

/** Whether the install command is waiting on a version nobody has asked GitHub for. */
export function ghVersionWanted({ gh, versionAsked }: GhSetupSnapshot): boolean {
  return gh !== null && gh.download !== null && !versionAsked;
}

/** Apply a `gh_result` CONTROL payload: a `GhView`, `version` and `versionAsked`. */
export function applyGhResultPayload(payload: Record<string, unknown>): void {
  const gh = parseGhView(payload);
  if (gh === null) return;
  ghSetupStore.applyResult(
    gh,
    typeof payload.version === "string" ? payload.version : null,
    payload.versionAsked === true,
  );
}
