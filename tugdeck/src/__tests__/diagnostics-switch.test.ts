import { describe, expect, test } from "bun:test";

import {
  DIAGNOSTICS_DOMAIN,
  DIAGNOSTICS_ENABLED_KEY,
  RUN_CODE_TOOL,
  diagnosticToolOn,
  diagnosticsEnabled,
  diagnosticsRefusal,
  readSwitchValue,
  type DiagnosticsBank,
} from "../lib/diagnostics-switch";
import type { TaggedValue } from "../lib/tugbank-client";

function bank(entries: Record<string, TaggedValue>, loaded = true): DiagnosticsBank {
  return {
    get: (domain, key) => (domain === DIAGNOSTICS_DOMAIN ? entries[key] : undefined),
    hasLoaded: () => loaded,
  };
}

const on: TaggedValue = { kind: "bool", value: true };
const off: TaggedValue = { kind: "bool", value: false };

describe("diagnosticToolOn", () => {
  test("no bank, or one that has not loaded, reads as off", () => {
    expect(diagnosticToolOn(null, RUN_CODE_TOOL, true)).toBe(false);
    expect(diagnosticToolOn(bank({ [DIAGNOSTICS_ENABLED_KEY]: on }, false), RUN_CODE_TOOL, true)).toBe(false);
  });

  test("the master off refuses every tool, whatever its own key says", () => {
    expect(diagnosticToolOn(bank({}), RUN_CODE_TOOL, true)).toBe(false);
    expect(diagnosticToolOn(bank({ [DIAGNOSTICS_ENABLED_KEY]: off, [RUN_CODE_TOOL]: on }), RUN_CODE_TOOL, true)).toBe(false);
  });

  test("the master on answers a tool at its default, or at its own key", () => {
    expect(diagnosticToolOn(bank({ [DIAGNOSTICS_ENABLED_KEY]: on }), RUN_CODE_TOOL, true)).toBe(true);
    expect(diagnosticToolOn(bank({ [DIAGNOSTICS_ENABLED_KEY]: on }), "motion-recording", false)).toBe(false);
    expect(diagnosticToolOn(bank({ [DIAGNOSTICS_ENABLED_KEY]: on, [RUN_CODE_TOOL]: off }), RUN_CODE_TOOL, true)).toBe(false);
  });
});

describe("diagnosticsEnabled", () => {
  test("is on only for a loaded bank whose master reads on", () => {
    expect(diagnosticsEnabled(null)).toBe(false);
    expect(diagnosticsEnabled(bank({ [DIAGNOSTICS_ENABLED_KEY]: on }, false))).toBe(false);
    expect(diagnosticsEnabled(bank({}))).toBe(false);
    expect(diagnosticsEnabled(bank({ [DIAGNOSTICS_ENABLED_KEY]: off }))).toBe(false);
    expect(diagnosticsEnabled(bank({ [DIAGNOSTICS_ENABLED_KEY]: on }))).toBe(true);
  });
});

describe("diagnosticsRefusal", () => {
  test("names what is off and where the switch is", () => {
    expect(diagnosticsRefusal()).toBe("Diagnostics is off. Turn it on in Settings → Diagnostics.");
    expect(diagnosticsRefusal("Motion recording")).toBe(
      "Motion recording is off. Turn it on in Settings → Diagnostics.",
    );
  });
});

describe("readSwitchValue", () => {
  test("reads what tugcast reads", () => {
    expect(readSwitchValue({ kind: "string", value: "true" })).toBe(true);
    expect(readSwitchValue({ kind: "string", value: "1" })).toBe(true);
    expect(readSwitchValue({ kind: "string", value: "yes" })).toBe(false);
    expect(readSwitchValue({ kind: "i64", value: 0 })).toBe(false);
    expect(readSwitchValue({ kind: "json", value: true })).toBeUndefined();
    expect(readSwitchValue(undefined)).toBeUndefined();
  });
});
