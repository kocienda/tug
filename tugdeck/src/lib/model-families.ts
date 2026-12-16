/**
 * model-families — the model families the live catalog serves, read live.
 *
 * A setting that chooses a model by **family** rather than by version — the
 * compaction floor is one — offers one choice per family the catalog serves,
 * each named by that family's newest model. Storing the family means a
 * release rolls the setting forward with nothing touched: when claude ships
 * Opus 5.6 the choice reads Opus 5.6 in place of Opus 5.5.
 *
 * **There is no model list here.** The choices are the model catalog
 * ([model-catalog.ts]: the last capabilities claude reported, persisted). The
 * front rank is the picker's own ({@link foldOlderModels}). With no catalog
 * yet — a fresh install where no session has run — there is nothing to offer.
 *
 * @module lib/model-families
 */

import type { CapabilityModel } from "./session-metadata-store";
import { DEFAULT_MODEL_SELECTOR } from "./model-domains";
import { modelRowTitle } from "./model-label";
import { foldOlderModels, modelRowFamily } from "./model-picker-data";

/** One current model in the catalog. */
export interface FrontRankModel {
  /** The selector a `model_change` frame carries. */
  selector: string;
  /** Claude's own "name with version" for it — `Opus 5.5`, `Fable 5.2 · 1M`. */
  title: string;
  /** Its family — `opus` — or `null` when the title does not parse as one. */
  family: string | null;
}

/**
 * Every front-rank model in `catalog`, in catalog order, each once under its
 * title. The account `default` row stands aside when an explicit row names
 * the same model (claude lists `Opus 5.5` beside a Default that resolves to
 * it), and is offered under the model it resolves to when no explicit row
 * does.
 */
export function frontRankModels(
  catalog: readonly CapabilityModel[] | null,
): FrontRankModel[] {
  if (catalog === null || catalog.length === 0) return [];
  const rows = foldOlderModels([...catalog]).current;
  const explicit = new Set(
    rows
      .filter((row) => row.value !== DEFAULT_MODEL_SELECTOR)
      .map((row) => modelRowTitle(row)),
  );
  const seen = new Set<string>();
  const out: FrontRankModel[] = [];
  for (const row of rows) {
    const title = modelRowTitle(row);
    if (title === "") continue;
    if (row.value === DEFAULT_MODEL_SELECTOR && explicit.has(title)) continue;
    if (seen.has(title)) continue;
    seen.add(title);
    out.push({ selector: row.value, title, family: modelRowFamily(row) });
  }
  return out;
}

/** A family a setting offers: its name and its newest model's title. */
export interface ModelFamilyChoice {
  family: string;
  title: string;
}

/**
 * The families `catalog` serves, each under the title of its newest front-rank
 * model, in catalog order. A model whose title names no family is not a
 * choice: there is nothing durable to store.
 */
export function modelFamilyChoices(
  catalog: readonly CapabilityModel[] | null,
): ModelFamilyChoice[] {
  const seen = new Set<string>();
  const out: ModelFamilyChoice[] = [];
  for (const model of frontRankModels(catalog)) {
    if (model.family === null || seen.has(model.family)) continue;
    seen.add(model.family);
    out.push({ family: model.family, title: model.title });
  }
  return out;
}
