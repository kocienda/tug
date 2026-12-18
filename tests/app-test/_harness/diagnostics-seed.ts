/**
 * diagnostics-seed.ts — turn the Diagnostics switch on in a launch's own bank.
 *
 * Every probe the harness reads through — eval, the host frame meter, the
 * body clocks, the debug harness socket itself — answers only while Settings
 * → Diagnostics is on. The gate has no special case for an app-test instance,
 * by design: an env var or an instance-id prefix that opened it would be the
 * back door the switch exists to remove. So the harness does what a user
 * does, in the bank this launch will open, before the app starts: the master
 * on, and every switch tool on with it.
 *
 * The switch tools are permissions, not behaviours — "Still looping
 * animations" lets a program still the loops, it stills nothing itself — so
 * turning all of them on changes nothing a test observes but what it is
 * allowed to ask for.
 */

import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import {
  DIAGNOSTIC_TOOLS,
  DIAGNOSTICS_DOMAIN,
  DIAGNOSTICS_ENABLED_KEY,
} from "../../../tugproto/src/diagnostics-tools";
import { type TugbankSeed, tugbankWrite } from "./tugbank-helpers";

/**
 * The bank a launch opens: `TUGBANK_PATH` when the launch hands one over
 * (the Swift side and tugcast both take it ahead of the instance's own),
 * otherwise `<instanceDataDir>/tugbank.db`.
 */
export function launchBankPath(
  env: Record<string, string | undefined>,
  instanceDataDir: string,
): string {
  const override = env.TUGBANK_PATH;
  return override !== undefined && override.length > 0 ? override : `${instanceDataDir}/tugbank.db`;
}

/** The keys that turn Diagnostics on: the master, and every switch tool. */
export function diagnosticsSeeds(): TugbankSeed[] {
  return [
    { domain: DIAGNOSTICS_DOMAIN, key: DIAGNOSTICS_ENABLED_KEY, type: "bool", value: "true" },
    ...DIAGNOSTIC_TOOLS.filter((tool) => tool.kind === "switch").map((tool) => ({
      domain: DIAGNOSTICS_DOMAIN,
      key: tool.id,
      type: "bool" as const,
      value: "true",
    })),
  ];
}

/** Write {@link diagnosticsSeeds} into the bank at `bankPath`. */
export function seedDiagnostics(bankPath: string): void {
  mkdirSync(dirname(bankPath), { recursive: true });
  for (const seed of diagnosticsSeeds()) {
    tugbankWrite(bankPath, seed.domain, seed.key, seed.type, seed.value);
  }
}
