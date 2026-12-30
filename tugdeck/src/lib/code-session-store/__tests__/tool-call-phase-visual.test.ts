/**
 * tool-call-phase-visual — unit tests for the pure mapping from a tool
 * call's (status × awaiting × interrupted) triple onto the
 * {@link TugProgressIndicator} phase / phaseVisual API.
 *
 * Pins `deriveToolCallPhase`'s precedence chain, every
 * `toolCallPhaseVisual` branch, and the label resolution.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import type {
  TugProgressIndicatorTone,
  TugProgressIndicatorState,
} from "@/components/tugways/tug-progress-indicator";
import {
  TOOL_CALL_PHASE_LABELS,
  deriveToolCallPhase,
  hookRefusalReason,
  hookRefusalText,
  isTugCorrection,
  TUG_CORRECTION_PHRASES,
  toolCallPhaseVisual,
  type ToolCallPhase,
  type ToolCallPhaseInput,
} from "../tool-call-phase-visual";

function input(overrides: Partial<ToolCallPhaseInput>): ToolCallPhaseInput {
  return {
    status: "pending",
    awaiting: false,
    interrupted: false,
    ...overrides,
  };
}

describe("deriveToolCallPhase — precedence", () => {
  test("error status wins over everything", () => {
    expect(
      deriveToolCallPhase(
        input({ status: "error", awaiting: true, interrupted: true }),
      ),
    ).toBe("error");
  });

  test("interrupted wins over awaiting and over a done status", () => {
    expect(
      deriveToolCallPhase(
        input({ status: "done", interrupted: true, awaiting: true }),
      ),
    ).toBe("interrupted");
  });

  test("awaiting wins over a plain pending in_flight", () => {
    expect(deriveToolCallPhase(input({ status: "pending", awaiting: true }))).toBe(
      "awaiting",
    );
  });

  test("pending with no awaiting/interrupt is in_flight", () => {
    expect(deriveToolCallPhase(input({ status: "pending" }))).toBe("in_flight");
  });

  test("done with no interrupt is success", () => {
    expect(deriveToolCallPhase(input({ status: "done" }))).toBe("success");
  });

  test("optional fields default to false (undefined treated as not-set)", () => {
    expect(deriveToolCallPhase({ status: "pending" })).toBe("in_flight");
    expect(deriveToolCallPhase({ status: "done" })).toBe("success");
    expect(deriveToolCallPhase({ status: "error" })).toBe("error");
  });
});

describe("toolCallPhaseVisual — every branch", () => {
  const cases: ReadonlyArray<
    [ToolCallPhase, TugProgressIndicatorTone, TugProgressIndicatorState]
  > = [
    ["in_flight", "action", "running"],
    ["awaiting", "caution", "running"],
    ["success", "success", "completed"],
    ["error", "danger", "aborted"],
    ["interrupted", "danger", "aborted"],
    ["idle", "inherit", "stopped"],
  ];

  for (const [phase, role, state] of cases) {
    test(`${phase} → role ${role}, state ${state}`, () => {
      expect(toolCallPhaseVisual(phase)).toEqual({ tone: role, state });
    });
  }

  test("unknown phase falls back to the quiet idle pose", () => {
    expect(toolCallPhaseVisual("bogus")).toEqual({
      tone: "inherit",
      state: "stopped",
    });
  });
});

describe("TOOL_CALL_PHASE_LABELS", () => {
  test("error and interrupted carry distinct labels despite a shared visual", () => {
    expect(toolCallPhaseVisual("error")).toEqual(toolCallPhaseVisual("interrupted"));
    expect(TOOL_CALL_PHASE_LABELS.error).not.toBe(
      TOOL_CALL_PHASE_LABELS.interrupted,
    );
  });

  test("every phase has a label", () => {
    for (const phase of [
      "idle",
      "in_flight",
      "awaiting",
      "success",
      "error",
      "interrupted",
      "steered",
    ] as const) {
      expect(TOOL_CALL_PHASE_LABELS[phase].length).toBeGreaterThan(0);
    }
  });
});

describe("hook refusals", () => {
  const denial =
    "PreToolUse:Bash hook error: operand `$d` is not a literal path. Use `tugtool file rm|mv|cp` instead.";

  test("a PreToolUse denial yields the hook's own reason", () => {
    expect(hookRefusalReason(denial)).toBe(
      "operand `$d` is not a literal path. Use `tugtool file rm|mv|cp` instead.",
    );
    expect(hookRefusalReason("PreToolUse:mcp__x-y__z hook error: no")).toBe("no");
  });

  test("anything else is not a refusal", () => {
    expect(hookRefusalReason(undefined)).toBeNull();
    expect(hookRefusalReason("Exit code 1\nmake: *** No rule")).toBeNull();
    expect(hookRefusalReason("note: PreToolUse:Bash hook error: x")).toBeNull();
  });

  test("a refused error reads steered, muted rather than danger", () => {
    expect(deriveToolCallPhase(input({ status: "error", refused: true }))).toBe("steered");
    expect(deriveToolCallPhase(input({ status: "done", refused: true }))).toBe("success");
    expect(toolCallPhaseVisual("steered")).toEqual({ tone: "inherit", state: "stopped" });
  });

  test("the transcript text leads with what happened", () => {
    expect(hookRefusalText("why")).toBe("Not run — why");
  });

  test("Tug's own corrections are told from another hook's refusal", () => {
    expect(isTugCorrection(hookRefusalReason(denial) ?? "")).toBe(true);
    expect(
      isTugCorrection(
        "`bunx tsc` would run dark here: it is a runner tugtool knows, and this line holds a here-document",
      ),
    ).toBe(true);
    expect(isTugCorrection("Writes to production are not allowed.")).toBe(false);
  });

  test("every correction phrase is one the hook still says", () => {
    const commands = new URL("../../../../../tugrust/crates/tugtool/src/commands/", import.meta.url);
    const said = ["hook.rs", "file.rs"]
      .map((name) => readFileSync(new URL(name, commands), "utf8"))
      .join("\n");
    expect(TUG_CORRECTION_PHRASES.filter((phrase) => !said.includes(phrase))).toEqual([]);
  });
});
