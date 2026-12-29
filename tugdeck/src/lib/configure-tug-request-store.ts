/**
 * configure-tug-request-store — asking for Configure Tug ([L02]).
 *
 * The panel raises itself for a first run, or over an app that isn't set up.
 * The user asking for it is the other way in: Tug ▸ Configure Tug…, and the
 * buttons that lead to it. That request can't be a prop (ConfigureTug is
 * mounted once at the deck root with no parent to pass one) and it isn't
 * derivable from auth or the deck, so it lives here. A request may name the
 * group of sections it is about.
 *
 * Two pieces of state, because the request and the open panel have different
 * lifetimes:
 *   - `request`: the last ask, numbered, so repeated asks each fire with
 *     nothing to reset.
 *     `ConfigureTugRequest` watches it and runs the gate (confirm → interrupt).
 *   - `onDemand`: whether the panel is open by request, and the group it was
 *     last asked to show. ConfigureTug ORs it into its own `open` derivation
 *     and clears it as the user leaves.
 *
 * @module lib/configure-tug-request-store
 */

import { Subscribable } from "./subscribable";
import { useSyncExternalStore } from "@/lib/gesture-scope";

/** The panel's groups of sections, by the names a request may give. */
export const SETUP_GROUPS = ["ai", "projects", "git"] as const;

export type SetupGroup = (typeof SETUP_GROUPS)[number];

/** Read a group out of an action's payload; anything else names none. */
export function parseSetupGroup(value: unknown): SetupGroup | null {
  return SETUP_GROUPS.find((group) => group === value) ?? null;
}

/** One ask for the panel. `seq` is 0 before the first. */
export interface ConfigureTugAsk {
  seq: number;
  group: SetupGroup | null;
}

/** The panel as opened by request: whether it is, and the last ask that said so. */
export interface ConfigureTugOnDemand extends ConfigureTugAsk {
  open: boolean;
}

class ConfigureTugRequestStore extends Subscribable {
  private _request: ConfigureTugAsk = { seq: 0, group: null };
  private _onDemand: ConfigureTugOnDemand = { open: false, seq: 0, group: null };

  getRequest = (): ConfigureTugAsk => this._request;

  getOnDemand = (): ConfigureTugOnDemand => this._onDemand;

  request(group: SetupGroup | null): void {
    this._request = { seq: this._request.seq + 1, group };
    this.notify();
  }

  show(group: SetupGroup | null): void {
    this._onDemand = { open: true, seq: this._onDemand.seq + 1, group };
    this.notify();
  }

  close(): void {
    if (!this._onDemand.open) return;
    this._onDemand = { ...this._onDemand, open: false };
    this.notify();
  }
}

const configureTugRequestStore = new ConfigureTugRequestStore();

/** Ask for Configure Tug, on `group` when one is named. Runs the gate first. */
export function requestConfigureTug(group: SetupGroup | null = null): void {
  configureTugRequestStore.request(group);
}

/** Open the panel on demand, once the gate has cleared. */
export function openConfigureTugOnDemand(group: SetupGroup | null = null): void {
  if (onDemandSink !== null) onDemandSink(group);
  else configureTugRequestStore.show(group);
}

let onDemandSink: ((group: SetupGroup | null) => void) | null = null;

/**
 * Open the panel somewhere other than this page: where the host keeps an
 * overlay, the panel is the overlay's, and the shell's request opens it
 * there (`overlay.openConfigure`). `null` opens it here again.
 */
export function setConfigureTugOnDemandSink(
  sink: ((group: SetupGroup | null) => void) | null,
): void {
  onDemandSink = sink;
}

/** Open the panel in this page, whatever the sink: the overlay's answer to `overlay.openConfigure`. */
export function showConfigureTugOnDemand(group: SetupGroup | null): void {
  configureTugRequestStore.show(group);
}

/** The user has left a panel opened by request. */
export function closeConfigureTugOnDemand(): void {
  configureTugRequestStore.close();
}

/** React read of the last request ([L02]); a new one on each ask. */
export function useConfigureTugRequest(): ConfigureTugAsk {
  return useSyncExternalStore(
    configureTugRequestStore.subscribe,
    configureTugRequestStore.getRequest,
  );
}

/** React read of the panel as opened by request ([L02]). */
export function useConfigureTugOnDemand(): ConfigureTugOnDemand {
  return useSyncExternalStore(
    configureTugRequestStore.subscribe,
    configureTugRequestStore.getOnDemand,
  );
}
