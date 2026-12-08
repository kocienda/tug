/**
 * new-session-models — the per-model rows Run in New Session offers come from
 * the catalog it is handed and from nowhere else.
 */

import { describe, expect, test } from "bun:test";

import {
  newSessionModelLabel,
  newSessionModelOf,
  newSessionModels,
} from "@/lib/new-session-models";
import type { CapabilityModel } from "@/lib/session-metadata-store";

const row = (value: string, displayName: string, description?: string): CapabilityModel => ({
  value,
  displayName,
  ...(description !== undefined ? { description } : {}),
});

describe("newSessionModels", () => {
  test("with no catalog there is nothing to offer", () => {
    expect(newSessionModels(null)).toEqual([]);
    expect(newSessionModels([])).toEqual([]);
  });

  test("offers each catalog row under claude's own title, in catalog order", () => {
    const catalog = [
      row("default", "Default (recommended)", "Fable 5.2 · Most capable"),
      row("opus", "Opus 5.5", "For complex work"),
      row("sonnet", "Sonnet 5.5", "For everyday tasks"),
      row("haiku", "Haiku 5.5", "Fastest"),
    ];
    expect(newSessionModels(catalog)).toEqual([
      { selector: "default", title: "Fable 5.2" },
      { selector: "opus", title: "Opus 5.5" },
      { selector: "sonnet", title: "Sonnet 5.5" },
      { selector: "haiku", title: "Haiku 5.5" },
    ]);
  });

  test("the default row stands aside for an explicit row naming the same model", () => {
    const catalog = [
      row("default", "Default (recommended)", "Opus 5.5 · Best for everyday tasks"),
      row("opus", "Opus 5.5", "For complex work"),
      row("sonnet", "Sonnet 5.5", "For everyday tasks"),
    ];
    expect(newSessionModels(catalog).map((m) => m.selector)).toEqual(["opus", "sonnet"]);
  });

  test("superseded versions are folded out, as the picker folds them", () => {
    const catalog = [
      row("default", "Default (recommended)", "Opus 5.5 · Best for everyday tasks"),
      row("opus", "Opus 5.5", "For complex work"),
      row("claude-opus-5", "Opus 5", "Previous"),
      row("claude-opus-4-8", "Opus 4.8", "Older"),
    ];
    expect(newSessionModels(catalog).map((m) => m.title)).toEqual(["Opus 5.5"]);
  });

  test("a model the catalog gains is offered, and one it loses is not", () => {
    const before = [row("opus", "Opus 5.5", "x"), row("sonnet", "Sonnet 5.5", "x")];
    const after = [row("opus", "Opus 5.5", "x"), row("nova", "Nova 1.0", "x")];
    expect(newSessionModels(before).map((m) => m.selector)).toEqual(["opus", "sonnet"]);
    expect(newSessionModels(after).map((m) => m.selector)).toEqual(["opus", "nova"]);
  });
});

describe("the row's label and value", () => {
  test("the label names the model", () => {
    expect(newSessionModelLabel({ selector: "opus", title: "Opus 5.5" })).toBe(
      "Run in New Session with Opus 5.5",
    );
  });

  test("a row's value yields its selector; the plain row's yields none", () => {
    expect(newSessionModelOf({ model: "opus" })).toBe("opus");
    expect(newSessionModelOf(undefined)).toBeUndefined();
    expect(newSessionModelOf({ model: "" })).toBeUndefined();
    expect(newSessionModelOf("opus")).toBeUndefined();
  });
});
