/**
 * new-session-models — the models Run in New Session offers, read live.
 *
 * Run in New Session opens a card on the deck's default model. Beside it the
 * menu offers the same run on each model claude currently serves, so the
 * model an arc starts on is chosen in the gesture that starts it — before the
 * session exists, rather than by a question the session's first model would
 * have to ask about itself.
 *
 * **There is no model list here.** The rows are the model catalog
 * ([model-catalog.ts]: the last capabilities claude reported, persisted), read
 * at the moment the menu opens, so a model claude adds is offered the next
 * time anyone right-clicks and one it withdraws is gone. The front rank is the
 * picker's own ({@link foldOlderModels}): superseded versions are a picker's
 * second page, not a menu's rows. With no catalog yet — a fresh install where
 * no session has run — there is nothing to offer, and the menu keeps its one
 * plain run.
 *
 * Pure but for {@link readNewSessionModels}, which reads the tugbank cache.
 *
 * @module lib/new-session-models
 */

import type { CapabilityModel } from "./session-metadata-store";
import { readModelCatalog } from "./model-catalog";
import { DEFAULT_MODEL_SELECTOR } from "./model-domains";
import { modelRowTitle } from "./model-label";
import { foldOlderModels } from "./model-picker-data";

/** One model a new session can be started on. */
export interface NewSessionModel {
  /** The selector a `model_change` frame carries. */
  selector: string;
  /** Claude's own "name with version" for it — `Opus 5.5`, `Fable 5.2 · 1M`. */
  title: string;
}

/**
 * The models to offer, from `catalog`, in catalog order.
 *
 * Each front-rank row is offered under its title, once: the account `default`
 * row stands aside when an explicit row names the same model (claude lists
 * `Opus 5.5` beside a Default that resolves to it), and is offered under the
 * model it resolves to when no explicit row does.
 */
export function newSessionModels(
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
    out.push({ selector: row.value, title });
  }
  return out;
}

/** {@link newSessionModels} over the live catalog. Call it as the menu opens. */
export function readNewSessionModels(): NewSessionModel[] {
  return newSessionModels(readModelCatalog());
}

/** The menu label for a run on `model`. */
export function newSessionModelLabel(model: NewSessionModel): string {
  return `Run in New Session with ${model.title}`;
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
