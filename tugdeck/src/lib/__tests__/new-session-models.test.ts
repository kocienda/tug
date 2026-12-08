/**
 * new-session-models — the per-model rows Run in New Session offers come from
 * the catalog and the arc-ready families, and from nowhere else.
 */

import { describe, expect, test } from "bun:test";

import {
  arcFamilyChoices,
  frontRankModels,
  newSessionModelLabel,
  newSessionModelOf,
  newSessionModels,
  newSessionRuns,
  parseArcFamilies,
} from "@/lib/new-session-models";
import { DEFAULT_ARC_FAMILIES } from "@/lib/model-domains";
import type { CapabilityModel } from "@/lib/session-metadata-store";

const row = (value: string, displayName: string, description?: string): CapabilityModel => ({
  value,
  displayName,
  ...(description !== undefined ? { description } : {}),
});

/** The catalog as claude reports it today: Default resolves to Opus 5.5. */
const TODAY = [
  row("default", "Default (recommended)", "Opus 5.5 · Best for everyday, complex tasks"),
  row("opus", "Opus 5.5", "For complex work and everyday tasks"),
  row("fable", "Fable 5.2", "For your toughest challenges"),
  row("sonnet", "Sonnet 5.5", "Most efficient for simpler tasks"),
  row("haiku", "Haiku 5.5", "Fastest for quick answers"),
  row("claude-opus-5", "Opus 5", "Previous"),
  row("claude-fable-5-1", "Fable 5.1", "Previous"),
];

const titles = (models: Array<{ title: string }>): string[] => models.map((m) => m.title);

describe("frontRankModels", () => {
  test("with no catalog there is nothing", () => {
    expect(frontRankModels(null)).toEqual([]);
    expect(frontRankModels([])).toEqual([]);
  });

  test("each current model once, older versions folded, Default standing aside", () => {
    expect(titles(frontRankModels(TODAY))).toEqual([
      "Opus 5.5",
      "Fable 5.2",
      "Sonnet 5.5",
      "Haiku 5.5",
    ]);
  });
});

describe("newSessionModels", () => {
  test("offers every arc-ready family, Opus included though Default describes it", () => {
    // The catalog's Default row reads "Opus 5.5", but a session told nothing
    // boots on whatever the user's claude settings name — Fable, on the
    // machine that found this. So Opus is never assumed covered by a plain row.
    expect(titles(newSessionModels(TODAY, DEFAULT_ARC_FAMILIES))).toEqual([
      "Opus 5.5",
      "Fable 5.2",
    ]);
  });

  test("never Sonnet or Haiku unless their family is checked", () => {
    const offered = newSessionModels(TODAY, ["opus", "fable"]).map((m) => m.family);
    expect(offered).toEqual(["opus", "fable"]);
    expect(
      titles(newSessionModels(TODAY, ["opus", "fable", "sonnet"])),
    ).toEqual(["Opus 5.5", "Fable 5.2", "Sonnet 5.5"]);
  });

  test("an empty set offers nothing past the plain row", () => {
    expect(newSessionModels(TODAY, [])).toEqual([]);
  });

  test("a new version of a checked family replaces the old one with nothing changed", () => {
    const next = [
      row("default", "Default (recommended)", "Opus 5.6 · Best for everyday"),
      row("opus", "Opus 5.6", "x"),
      row("claude-opus-5-5", "Opus 5.5", "x"),
      row("fable", "Fable 6", "x"),
      row("claude-fable-5-2", "Fable 5.2", "x"),
    ];
    expect(titles(newSessionModels(next, DEFAULT_ARC_FAMILIES))).toEqual([
      "Opus 5.6",
      "Fable 6",
    ]);
  });

  test("a family claude adds stays out until it is checked", () => {
    const withNova = [...TODAY, row("nova", "Nova 1.0", "x")];
    expect(titles(newSessionModels(withNova, DEFAULT_ARC_FAMILIES))).toEqual([
      "Opus 5.5",
      "Fable 5.2",
    ]);
  });
});

describe("arcFamilyChoices", () => {
  test("one choice per family, named by its newest model, in catalog order", () => {
    expect(arcFamilyChoices(TODAY)).toEqual([
      { family: "opus", title: "Opus 5.5" },
      { family: "fable", title: "Fable 5.2" },
      { family: "sonnet", title: "Sonnet 5.5" },
      { family: "haiku", title: "Haiku 5.5" },
    ]);
    expect(arcFamilyChoices(null)).toEqual([]);
  });
});

describe("parseArcFamilies", () => {
  test("a JSON array of names, kept even when empty", () => {
    expect(parseArcFamilies({ kind: "json", value: ["opus", "fable"] })).toEqual(["opus", "fable"]);
    expect(parseArcFamilies({ kind: "json", value: [] })).toEqual([]);
  });

  test("anything else is unset", () => {
    expect(parseArcFamilies(undefined)).toBeNull();
    expect(parseArcFamilies({ kind: "string", value: "opus" })).toBeNull();
    expect(parseArcFamilies({ kind: "json", value: ["opus", 3] })).toBeNull();
  });
});

describe("the row's label and value", () => {
  test("every row names its model; the plain row only when there is none", () => {
    expect(newSessionRuns(newSessionModels(TODAY, DEFAULT_ARC_FAMILIES))).toEqual([
      { label: "Run in New Session with Opus 5.5", value: { model: "opus" } },
      { label: "Run in New Session with Fable 5.2", value: { model: "fable" } },
    ]);
    expect(newSessionRuns([])).toEqual([{ label: "Run in New Session" }]);
  });

  test("the label names the model", () => {
    expect(newSessionModelLabel({ selector: "opus", title: "Opus 5.5", family: "opus" })).toBe(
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
