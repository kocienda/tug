/**
 * `ToolBlockExpansionState` — per-card expansion overrides for
 * history-collapsed tool blocks.
 *
 * Replayed (historical) tool blocks default to collapsed; the user's
 * expand/collapse choices are the only state worth keeping. This
 * class holds those choices SPARSELY — a `toolUseId` appears only
 * while its resolved value differs from its default — so a
 * 900-block transcript carries just the handful of user-touched keys.
 *
 * Ownership and persistence: ONE instance per card, owned by the
 * transcript host (which never unmounts under windowed mounting —
 * that is the point). The host registers the instance under a single
 * [A9] `componentStatePreservationKey` so the overrides survive cold
 * boot / pane restore, and seeds it from the saved value at mount.
 * Individual blocks read through `resolve` in their `useState`
 * initializer and write through `set` on toggle, so an expansion
 * survives the block's own windowed unmount → remount within the
 * session ([L23]) — per-block [A9] keys could NOT provide that
 * (capture harvests only currently-mounted components; a windowed-out
 * block's key would silently drop from the bag at the next save).
 *
 * Pure module — no DOM, no React.
 *
 * @module components/tugways/blocks/expansion-state
 */

import { Subscribable } from "@/lib/subscribable";

/** Serialized shape on the [A9] axis: only what the user changed. */
export interface PersistedExpansionState {
  /** `toolUseId` → collapsed, recorded only where it differs from the default. */
  overrides: Record<string, boolean>;
  /** The blocks whose well is open; absent when none is. */
  wells?: string[];
}

export class ToolBlockExpansionState extends Subscribable {
  private overrides = new Map<string, boolean>();
  /**
   * Blocks the user opened while their call ran, whose output box keeps the
   * height it opened at. Held for the page's life and never persisted: a
   * reloaded block has no box to keep.
   */
  private openedRunning = new Set<string>();
  /**
   * Blocks whose well is open: the part of a block that opens under its
   * header by a press of its own, apart from the body's fold. A Bash block's
   * holds its whole command.
   */
  private wells = new Set<string>();
  private _version = 0;

  /**
   * Monotonic change counter — bumps on every `set` that changes a
   * block's RESOLVED value. Consumers key derived work (the transcript
   * search index rebuilds on expansion changes) on this number rather
   * than diffing the override map.
   */
  get version(): number {
    return this._version;
  }

  /** Resolved collapsed value for a block: override wins, else default. */
  resolve(toolUseId: string, defaultCollapsed: boolean): boolean {
    return this.overrides.get(toolUseId) ?? defaultCollapsed;
  }

  /**
   * Record a toggle. Values equal to the block's default are DELETED
   * rather than stored — sparseness is the contract. Notifies (and bumps
   * `version`) only when the block's resolved value actually changes; a
   * same-value write is silent.
   */
  set(toolUseId: string, collapsed: boolean, defaultCollapsed: boolean): void {
    const before = this.resolve(toolUseId, defaultCollapsed);
    if (collapsed === defaultCollapsed) {
      this.overrides.delete(toolUseId);
    } else {
      this.overrides.set(toolUseId, collapsed);
    }
    if (before !== collapsed) {
      this._version += 1;
      this.notify();
    }
  }

  /** Whether a block is open since its call was running. */
  isOpenedRunning(toolUseId: string): boolean {
    return this.openedRunning.has(toolUseId);
  }

  /** Record whether a block was opened while its call ran; a fold ends it. */
  setOpenedRunning(toolUseId: string, opened: boolean): void {
    if (opened) this.openedRunning.add(toolUseId);
    else this.openedRunning.delete(toolUseId);
  }

  /** Number of live overrides (test/diagnostic surface). */
  get size(): number {
    return this.overrides.size;
  }

  /** Whether a block's well is open. Closed is the default. */
  isWellOpen(toolUseId: string): boolean {
    return this.wells.has(toolUseId);
  }

  /**
   * Open or close a block's well. An open well's text is on screen, so a
   * change bumps `version` and notifies as a fold does; a same-value write is
   * silent.
   */
  setWellOpen(toolUseId: string, open: boolean): void {
    if (this.wells.has(toolUseId) === open) return;
    if (open) this.wells.add(toolUseId);
    else this.wells.delete(toolUseId);
    this._version += 1;
    this.notify();
  }

  /**
   * Serialize for [A9] capture. Returns `undefined` when no override and no
   * open well exists, so the bag carries no entry at all for the untouched
   * case.
   */
  toPersisted(): PersistedExpansionState | undefined {
    if (this.overrides.size === 0 && this.wells.size === 0) return undefined;
    return {
      overrides: Object.fromEntries(this.overrides),
      ...(this.wells.size > 0 ? { wells: [...this.wells] } : {}),
    };
  }

  /** Seed from a saved [A9] value. Ignores malformed input. */
  seed(saved: PersistedExpansionState | undefined): void {
    if (saved === undefined || typeof saved !== "object") return;
    const overrides = saved.overrides;
    if (overrides !== null && typeof overrides === "object") {
      for (const [key, value] of Object.entries(overrides)) {
        if (typeof value === "boolean") this.overrides.set(key, value);
      }
    }
    if (Array.isArray(saved.wells)) {
      for (const id of saved.wells) {
        if (typeof id === "string") this.wells.add(id);
      }
    }
  }
}
