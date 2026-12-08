/**
 * new-session-models — the models Run in New Session offers, read live.
 *
 * Run in New Session opens a card on the deck's default model. Beside it the
 * menu offers the same run on each **arc-ready** model, so the model an arc
 * starts on is chosen in the gesture that starts it — before the session
 * exists, rather than by a question the session's first model would have to
 * ask about itself.
 *
 * **Arc-ready is a set of families, never of versions.** The Settings card's
 * Arc Models row stores family names (`opus`, `fable`; Opus and Fable when
 * nothing has been chosen), and the menu offers the newest version of each
 * checked family that the catalog lists. So when claude ships Opus 5.6 the
 * menu offers it in place of Opus 5.5 with no setting touched, a superseded
 * version is never offered, and a family claude adds stays out of the menu
 * until someone checks it.
 *
 * **There is no model list here.** The rows are the model catalog
 * ([model-catalog.ts]: the last capabilities claude reported, persisted), read
 * at the moment the menu opens. The front rank is the picker's own
 * ({@link foldOlderModels}). With no catalog yet — a fresh install where no
 * session has run — there is nothing to offer, and the menu keeps its one
 * plain run.
 *
 * **Every row names its model.** There is no plain "deck default" row beside
 * them: a session told nothing boots on whatever claude is configured to
 * start with — the user's own `settings.json` can name a model the catalog's
 * Default row does not describe — so a row that sends no model cannot say
 * which model it runs. The plain row appears only when there are no model
 * rows to offer ({@link newSessionRuns}).
 *
 * Pure but for the `read…` and `write…` functions, which touch the tugbank
 * cache.
 *
 * @module lib/new-session-models
 */

import type { CapabilityModel } from "./session-metadata-store";
import type { TaggedValue } from "./tugbank-client";
import { getTugbankClient } from "./tugbank-singleton";
import { readModelCatalog } from "./model-catalog";
import {
  ARC_FAMILIES_KEY,
  DEFAULT_ARC_FAMILIES,
  DEFAULT_MODEL_SELECTOR,
  MODEL_DEFAULT_DOMAIN,
} from "./model-domains";
import { modelRowTitle } from "./model-label";
import { foldOlderModels, modelRowFamily } from "./model-picker-data";

/** One model a new session can be started on. */
export interface NewSessionModel {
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
): NewSessionModel[] {
  if (catalog === null || catalog.length === 0) return [];
  const rows = foldOlderModels([...catalog]).current;
  const explicit = new Set(
    rows
      .filter((row) => row.value !== DEFAULT_MODEL_SELECTOR)
      .map((row) => modelRowTitle(row)),
  );
  const seen = new Set<string>();
  const out: NewSessionModel[] = [];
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

/** A family the Settings row offers: its name and its newest model's title. */
export interface ArcFamilyChoice {
  family: string;
  title: string;
}

/**
 * The families `catalog` serves, each under the title of its newest front-rank
 * model, in catalog order — the Settings card's Arc Models choices. A model
 * whose title names no family is not a choice: there is nothing durable to
 * check.
 */
export function arcFamilyChoices(
  catalog: readonly CapabilityModel[] | null,
): ArcFamilyChoice[] {
  const seen = new Set<string>();
  const out: ArcFamilyChoice[] = [];
  for (const model of frontRankModels(catalog)) {
    if (model.family === null || seen.has(model.family)) continue;
    seen.add(model.family);
    out.push({ family: model.family, title: model.title });
  }
  return out;
}

/**
 * The per-model rows Run in New Session offers: the front-rank models whose
 * family is arc-ready, in catalog order.
 */
export function newSessionModels(
  catalog: readonly CapabilityModel[] | null,
  arcFamilies: readonly string[],
): NewSessionModel[] {
  const ready = new Set(arcFamilies);
  return frontRankModels(catalog).filter(
    (model) => model.family !== null && ready.has(model.family),
  );
}

/**
 * The arc-ready families out of their tugbank value: a JSON array of names,
 * kept as written even when empty. Anything else — unset, the wrong kind, a
 * non-string member — reads as `null`, which callers take as
 * {@link DEFAULT_ARC_FAMILIES}.
 */
export function parseArcFamilies(entry: TaggedValue | undefined): string[] | null {
  if (entry?.kind !== "json" || !Array.isArray(entry.value)) return null;
  const names = entry.value as unknown[];
  if (!names.every((n): n is string => typeof n === "string" && n !== "")) return null;
  return [...new Set(names)];
}

/** The arc-ready families, from the tugbank cache. */
export function readArcFamilies(): readonly string[] {
  const client = getTugbankClient();
  if (client === null) return DEFAULT_ARC_FAMILIES;
  return parseArcFamilies(client.get(MODEL_DEFAULT_DOMAIN, ARC_FAMILIES_KEY)) ?? DEFAULT_ARC_FAMILIES;
}

/**
 * Save the arc-ready families: optimistic `setLocalValue` (so every reader,
 * the Settings row included, reflects it at once) plus the PUT.
 */
export function writeArcFamilies(families: readonly string[]): void {
  const value = [...new Set(families)];
  const client = getTugbankClient();
  if (client !== null) {
    client.setLocalValue(MODEL_DEFAULT_DOMAIN, ARC_FAMILIES_KEY, { kind: "json", value });
  }
  fetch(`/api/defaults/${MODEL_DEFAULT_DOMAIN}/${ARC_FAMILIES_KEY}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "json", value }),
  }).catch((err) => {
    console.warn("[settings] PUT arc-families failed:", err);
  });
}

/** {@link newSessionModels} over the live catalog and settings. Call it as the menu opens. */
export function readNewSessionModels(): NewSessionModel[] {
  return newSessionModels(readModelCatalog(), readArcFamilies());
}

/** The menu label for a run on `model`. */
export function newSessionModelLabel(model: NewSessionModel): string {
  return `Run in New Session with ${model.title}`;
}

/** One Run in New Session row: its label, and the dispatch value it carries. */
export interface NewSessionRun {
  label: string;
  /** `{ model }` for a row that names one; absent for the plain row. */
  value?: { model: string };
}

/**
 * The Run in New Session rows for `models`: one per model, each naming it,
 * or — when there is no model to name (no catalog yet, or no family
 * checked) — the one plain row, which leaves the session to its own default.
 */
export function newSessionRuns(models: readonly NewSessionModel[]): NewSessionRun[] {
  if (models.length === 0) return [{ label: "Run in New Session" }];
  return models.map((model) => ({
    label: newSessionModelLabel(model),
    value: { model: model.selector },
  }));
}

/**
 * The model a Run in New Session row's dispatch value names, or `undefined`
 * for the plain row (and for anything that is not a row's value).
 */
export function newSessionModelOf(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const model = (value as { model?: unknown }).model;
  return typeof model === "string" && model !== "" ? model : undefined;
}
