/**
 * model-families — a family setting's choices come from the catalog, and
 * from nowhere else.
 */

import { describe, expect, test } from "bun:test";

import { frontRankModels, modelFamilyChoices } from "@/lib/model-families";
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

describe("modelFamilyChoices", () => {
  test("one choice per family, named by its newest model, in catalog order", () => {
    expect(modelFamilyChoices(TODAY)).toEqual([
      { family: "opus", title: "Opus 5.5" },
      { family: "fable", title: "Fable 5.2" },
      { family: "sonnet", title: "Sonnet 5.5" },
      { family: "haiku", title: "Haiku 5.5" },
    ]);
    expect(modelFamilyChoices(null)).toEqual([]);
  });

  test("a new version of a family takes its place with nothing changed", () => {
    const next = [
      row("default", "Default (recommended)", "Opus 5.6 · Best for everyday"),
      row("opus", "Opus 5.6", "x"),
      row("claude-opus-5-5", "Opus 5.5", "x"),
      row("fable", "Fable 6", "x"),
      row("claude-fable-5-2", "Fable 5.2", "x"),
    ];
    expect(modelFamilyChoices(next)).toEqual([
      { family: "opus", title: "Opus 5.6" },
      { family: "fable", title: "Fable 6" },
    ]);
  });
});
