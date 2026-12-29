/**
 * engine-settings.ts — where each engine's model, effort, mode and catalog
 * are kept, and the engine a new session runs on.
 *
 * Claude Code keeps every key it has always had. Another engine's per-card
 * values live in the same domain with `.<engine>` appended
 * (`dev.model.codex/<cardId>`), its app-wide defaults in the same default
 * domain under `default.<engine>`, and its model catalog under
 * `catalog.<engine>`. So each engine remembers its own, for a card and for
 * the default, and moving a session back finds the model it had. These
 * functions are the only place a suffix is written.
 *
 * @module lib/engine-settings
 */

import { CLAUDE_ENGINE, ENGINES } from "./engines";
import { readToolOffered } from "./tool-use";
import { getTugbankClient } from "./tugbank-singleton";

/** tugbank domain/key for the engine a new session runs on. */
export const DEFAULT_ENGINE_DOMAIN = "dev.tugapp.engine";
export const DEFAULT_ENGINE_KEY = "default";

/** The engines a per-card domain is suffixed for: every engine but Claude Code. */
export const SUFFIXED_ENGINES: readonly string[] = ENGINES.map(({ name }) => name).filter(
  (name) => name !== CLAUDE_ENGINE,
);

function suffixed(name: string, engine: string): string {
  return engine === CLAUDE_ENGINE ? name : `${name}.${engine}`;
}

/** The per-card domain `domain` names for `engine` (`dev.model` → `dev.model.codex`). */
export function engineDomain(domain: string, engine: string): string {
  return suffixed(domain, engine);
}

/** The key, in a default domain, of `engine`'s app-wide default (`default` → `default.codex`). */
export function engineDefaultKey(engine: string): string {
  return suffixed("default", engine);
}

/** The key, in the catalog domain, of `engine`'s model catalog (`catalog` → `catalog.codex`). */
export function engineCatalogKey(engine: string): string {
  return suffixed("catalog", engine);
}

/** Every engine's per-card domain for `domain`, Claude's first. */
export function engineDomains(domain: string): string[] {
  return [domain, ...SUFFIXED_ENGINES.map((engine) => engineDomain(domain, engine))];
}

/** Parse a persisted default engine: a non-empty string, else `null`. */
export function parsePersistedEngine(raw: unknown): string | null {
  if (typeof raw !== "object" || raw === null) return null;
  const value = (raw as { value?: unknown }).value;
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * The engine a stored default comes to. A default of Codex answers Claude Code
 * while Codex is not in use; what is stored is left alone, so taking Codex up
 * again brings it back.
 */
export function effectiveDefaultEngine(stored: string | null, codexInUse: boolean): string {
  if (stored === null || (stored === "codex" && !codexInUse)) return CLAUDE_ENGINE;
  return stored;
}

/**
 * The engine a new session runs on: the Settings card's Default Engine, or
 * Claude Code when it is unset, not in use, or tugbank has not loaded.
 */
export function readDefaultEngine(): string {
  const client = getTugbankClient();
  if (client === null) return CLAUDE_ENGINE;
  return effectiveDefaultEngine(
    parsePersistedEngine(client.get(DEFAULT_ENGINE_DOMAIN, DEFAULT_ENGINE_KEY)),
    readToolOffered("codex"),
  );
}

/** Persist the default engine: an optimistic cache write and a PUT. */
export function writeDefaultEngine(engine: string): void {
  const client = getTugbankClient();
  if (client !== null) {
    client.setLocalValue(DEFAULT_ENGINE_DOMAIN, DEFAULT_ENGINE_KEY, { kind: "string", value: engine });
  }
  fetch(`/api/defaults/${DEFAULT_ENGINE_DOMAIN}/${DEFAULT_ENGINE_KEY}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "string", value: engine }),
  }).catch((err) => {
    console.warn("[engine] PUT default engine failed:", err);
  });
}

/**
 * tugbank domain for the engine each card's session was last spawned on,
 * keyed by card id. A resume runs on its segment's own engine, which only
 * the segment can say; this is what lets the deck read a resumed card's
 * seeds from that engine's keys before the segment answers.
 */
export const CARD_ENGINE_DOMAIN = "dev.tugapp.engine.card";

/** The engine `cardId`'s session was last spawned on, or `null` when none is remembered. */
export function readCardEngine(cardId: string): string | null {
  const client = getTugbankClient();
  if (client === null) return null;
  return parsePersistedEngine(client.get(CARD_ENGINE_DOMAIN, cardId));
}

/** Remember the engine `cardId`'s session is spawned on: an optimistic cache write and a PUT. */
export function writeCardEngine(cardId: string, engine: string): void {
  const client = getTugbankClient();
  if (client !== null) {
    if (parsePersistedEngine(client.get(CARD_ENGINE_DOMAIN, cardId)) === engine) return;
    client.setLocalValue(CARD_ENGINE_DOMAIN, cardId, { kind: "string", value: engine });
  }
  fetch(`/api/defaults/${CARD_ENGINE_DOMAIN}/${encodeURIComponent(cardId)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "string", value: engine }),
  }).catch((err) => {
    console.warn("[engine] PUT card engine failed:", err);
  });
}
