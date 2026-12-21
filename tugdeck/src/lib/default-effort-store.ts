/**
 * DefaultEffortStore — subscribable store for the *global* default reasoning
 * effort the Settings card's "Session Card" tab edits.
 *
 * Unlike the per-card effort (`use-effort.ts`), this is a single deck-wide
 * value: the level a brand-new card adopts on mount when it has nothing
 * persisted of its own. It carries no CSS/DOM side effects — it just reads and
 * writes one tugbank string at `dev.tugapp.effort/default`. Mirrors
 * `default-permission-mode-store.ts`.
 *
 * Writes go through `client.setLocalValue` (optimistic, and — crucially —
 * synchronously fires `onDomainChanged`, so every open card's `useTugbankValue`
 * reader reflects the new default immediately) plus a PUT to persist. Reads come
 * straight from the TugbankClient cache, so the panel's popup label is correct
 * from first paint with no async flash.
 *
 * **Laws:** [L02] useSyncExternalStore-compatible subscribe/getSnapshot.
 *
 * @module lib/default-effort-store
 */

import { Subscribable } from "./subscribable";
import { CLAUDE_ENGINE } from "./session-metadata-store";
import { engineDefaultKey } from "./engine-settings";
import { getTugbankClient } from "./tugbank-singleton";
import { putDefaultEffort } from "@/settings-api";
import {
  DEFAULT_EFFORT_LEVEL,
  EFFORT_DEFAULT_DOMAIN,
  EFFORT_LEVELS,
  parsePersistedEffort,
} from "./effort";

/** Whether `value` is a recognized effort level. */
function isEffortLevel(value: string): boolean {
  return (EFFORT_LEVELS as readonly string[]).includes(value);
}

export class DefaultEffortStore extends Subscribable {
  private _level: string;
  private _unsubscribeTugbank: (() => void) | null = null;

  private readonly _engine: string;
  private readonly _key: string;

  /** `engine` names whose app-wide default this store holds; Claude Code by default. */
  constructor(engine: string = CLAUDE_ENGINE) {
    super();
    this._engine = engine;
    this._key = engineDefaultKey(engine);
    this._level = this._readFromCache() ?? DEFAULT_EFFORT_LEVEL;

    const client = getTugbankClient();
    if (client) {
      this._unsubscribeTugbank = client.onDomainChanged((domain) => {
        if (domain !== EFFORT_DEFAULT_DOMAIN) return;
        const fresh = this._readFromCache() ?? DEFAULT_EFFORT_LEVEL;
        if (fresh !== this._level) {
          this._level = fresh;
          this.notify();
        }
      });
    }
  }

  private _readFromCache(): string | null {
    const client = getTugbankClient();
    if (!client) return null;
    return parsePersistedEffort(
      client.get(EFFORT_DEFAULT_DOMAIN, this._key),
    );
  }

  /** Current default level. (L02 — useSyncExternalStore) */
  getSnapshot = (): string => this._level;

  /**
   * Update the global default. Optimistically reflects locally and across open
   * cards via `setLocalValue`, then persists. A value that isn't a recognized
   * level is ignored rather than written.
   */
  set(level: string): void {
    // Another engine's levels are its own scale, so only Claude's are checked.
    const known = this._engine !== CLAUDE_ENGINE ? level.length > 0 : isEffortLevel(level);
    if (!known || level === this._level) return;
    this._level = level;
    this.notify();

    const client = getTugbankClient();
    if (client) {
      client.setLocalValue(EFFORT_DEFAULT_DOMAIN, this._key, {
        kind: "string",
        value: level,
      });
    }
    putDefaultEffort(level, this._key);
  }

  /** Dispose subscriptions. */
  dispose(): void {
    if (this._unsubscribeTugbank) {
      this._unsubscribeTugbank();
      this._unsubscribeTugbank = null;
    }
    this.clearListeners();
  }
}
