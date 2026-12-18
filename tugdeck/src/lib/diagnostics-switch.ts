/**
 * The Diagnostics switch as the deck reads it.
 *
 * One per-instance tugbank domain, `dev.tugapp.diagnostics`, decides whether
 * this app answers any probe, eval or marionette control. It holds an
 * `enabled` key, the master, and one key per tool whose control is a switch.
 * tugcast reads the same domain for its own gates; the deck reads it from its
 * bank cache, which the DEFAULTS feed keeps current, so there is one source.
 *
 * A page whose bank has not loaded has no reading of the switch, and reads it
 * as off: a gate never opens on doubt.
 *
 * @module lib/diagnostics-switch
 */

import type { TaggedValue } from "./tugbank-client";
import { DIAGNOSTICS_DOMAIN, DIAGNOSTICS_ENABLED_KEY } from "@tugproto/diagnostics-tools";

export { DIAGNOSTICS_DOMAIN, DIAGNOSTICS_ENABLED_KEY };

/** The "Run code in Tug" tool: the deck's eval handler answers to it. */
export const RUN_CODE_TOOL = "run-code";

/** What the switch reader needs of a bank: its cache, and whether it loaded. */
export interface DiagnosticsBank {
  get(domain: string, key: string): TaggedValue | undefined;
  hasLoaded(): boolean;
}

/**
 * A stored value read as a switch, the way tugcast reads it: a bool is
 * itself, the strings `"1"` and `"true"` are on, a non-zero integer is on.
 * Anything else, or nothing, is `undefined`.
 */
export function readSwitchValue(tagged: TaggedValue | undefined): boolean | undefined {
  if (tagged === undefined) return undefined;
  const { kind, value } = tagged;
  if (kind === "bool" && typeof value === "boolean") return value;
  if (kind === "string" && typeof value === "string") return value === "1" || value === "true";
  if (kind === "i64" && typeof value === "number") return value !== 0;
  return undefined;
}

/** Whether the master is on: the bank has loaded and `enabled` reads on. */
export function diagnosticsEnabled(bank: DiagnosticsBank | null): boolean {
  if (bank === null || !bank.hasLoaded()) return false;
  return readSwitchValue(bank.get(DIAGNOSTICS_DOMAIN, DIAGNOSTICS_ENABLED_KEY)) === true;
}

/**
 * Whether `tool` answers now: the bank has loaded, the master is on, and the
 * tool's own key is on, or absent with `defaultOn`.
 */
export function diagnosticToolOn(
  bank: DiagnosticsBank | null,
  tool: string,
  defaultOn: boolean,
): boolean {
  if (!diagnosticsEnabled(bank) || bank === null) return false;
  return readSwitchValue(bank.get(DIAGNOSTICS_DOMAIN, tool)) ?? defaultOn;
}

/**
 * The sentence a refused deck command bulletins: what is off, and where the
 * switch is. `label` is the tool's row label; absent, the master is what is
 * off.
 */
export function diagnosticsRefusal(label?: string): string {
  return label === undefined
    ? "Diagnostics is off. Turn it on in Settings → Diagnostics."
    : `${label} is off. Turn it on in Settings → Diagnostics.`;
}
