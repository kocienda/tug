import { describe, expect, test } from "bun:test";

import { parseReportButton, parseReportSentence, pressHostButton } from "../lib/diagnostics-host-report";

describe("the host's report", () => {
  test("a state row reads the host's sentence, and nothing else", () => {
    expect(parseReportSentence({ kind: "string", value: "Armed for this launch." })).toBe("Armed for this launch.");
    expect(parseReportSentence({ kind: "string", value: "" })).toBeNull();
    expect(parseReportSentence({ kind: "bool", value: true })).toBeNull();
    expect(parseReportSentence(undefined)).toBeNull();
  });

  test("a host button is offered only when the host said so", () => {
    expect(parseReportButton({ kind: "bool", value: true })).toBe(true);
    expect(parseReportButton({ kind: "bool", value: false })).toBe(false);
    expect(parseReportButton({ kind: "string", value: "true" })).toBe(false);
    expect(parseReportButton(undefined)).toBe(false);
  });

  test("a press with no host to ask does nothing", () => {
    expect(pressHostButton("capture-frames")).toBe(false);
    expect(pressHostButton("devtools")).toBe(false);
  });
});
