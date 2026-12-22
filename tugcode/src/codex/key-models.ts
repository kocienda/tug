/**
 * key-models — which models an OpenAI API key can call.
 *
 * Codex's `model/list` is a catalog: names, effort levels, what to hide. It
 * does not say what an account may use. `GET /v1/models` on a key is the
 * other half: ids alone, and only those the key may call. A card offers the
 * models both hold.
 *
 * @module codex/key-models
 */

import { isJsonObject } from "./protocol.ts";

/** How long a session's start waits for the answer before going on without it. */
const KEY_MODELS_DEADLINE_MS = 3000;

/** The ids of a `GET /v1/models` answer on a key, or `null` when it is not one. */
export function keyModelIds(body: unknown): ReadonlySet<string> | null {
  if (!isJsonObject(body) || !Array.isArray(body.data)) return null;
  const ids = body.data
    .map((entry: unknown) => (isJsonObject(entry) ? entry.id : undefined))
    .filter((id: unknown): id is string => typeof id === "string");
  return ids.length > 0 ? new Set(ids) : null;
}

/**
 * Ask OpenAI. Any failure is `null`, and nothing of it is logged: a refusal
 * quotes the key, and a key that is refused says so on its first turn.
 */
export async function fetchKeyModels(key: string): Promise<ReadonlySet<string> | null> {
  try {
    const answer = await fetch("https://api.openai.com/v1/models", {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(KEY_MODELS_DEADLINE_MS),
    });
    return answer.ok ? keyModelIds(await answer.json()) : null;
  } catch {
    return null;
  }
}
