/**
 * engine-readiness.ts — for each engine, what is installed here and whether a
 * session can be moved to it.
 *
 * Each engine answers for itself, in {@link READINESS}, so nothing that shows
 * an engine's version or offers it has to know which engine it is, or infer
 * it from something else about it, such as whose plan it runs on. The table
 * is keyed by every engine in `ENGINES`: adding one there without an answer
 * here does not compile.
 *
 * @module lib/engine-readiness
 */

import { ENGINES, type KnownEngineName } from "./engines";
import {
  codexAvailability,
  codexUnavailableShort,
  type OpenaiAuthSnapshot,
} from "./openai-auth-store";

/** What the deck knows of one engine on this machine. */
export interface EngineReadiness {
  /** The installed version, or `null` when none is known. */
  installed: string | null;
  /** The oldest version Tug runs against, for an engine that has a floor. */
  floor: string | null;
  /** The engine was looked for and is not installed. */
  missing: boolean;
  /** The user uses it, so Tug offers it. */
  inUse: boolean;
  /** Why a session cannot be moved to it, in a word or two and in full; `null` when it can. */
  unavailable: { short: string; reason: string } | null;
}

/** What the answers are read from. */
export interface EngineReadinessFacts {
  /** The Claude Code version known here, or `null`. */
  claudeInstalled: string | null;
  /** What is known of `codex` and the OpenAI accounts it can run on. */
  openai: OpenaiAuthSnapshot;
  /** Whether Tug offers Codex here (`tool-use`'s `useToolOffered("codex")`). */
  codexInUse: boolean;
}

const READINESS: Record<KnownEngineName, (facts: EngineReadinessFacts) => EngineReadiness> = {
  // Claude Code is what Tug is set up with, so it is always offered; a
  // session that cannot start on it says so when it opens.
  claude: ({ claudeInstalled }) => ({
    installed: claudeInstalled,
    floor: null,
    missing: false,
    inUse: true,
    unavailable: null,
  }),
  codex: ({ openai, codexInUse }) => {
    const availability = codexAvailability(openai);
    return {
      installed: openai.installed,
      floor: openai.floor,
      missing: openai.versionProbed && openai.installed === null,
      inUse: codexInUse,
      // Not in use comes before anything missing: what it lacks is no concern
      // of a user who has not taken it up.
      unavailable: !codexInUse
        ? { short: "Not in use", reason: "OpenAI Codex is not in use. Add it in Configure Tug" }
        : availability.available
          ? null
          : { short: codexUnavailableShort(openai) ?? availability.reason, reason: availability.reason },
    };
  },
};

/** Every engine's readiness, by wire name. */
export type EngineReadinessTable = Record<KnownEngineName, EngineReadiness>;

export function engineReadiness(facts: EngineReadinessFacts): EngineReadinessTable {
  return Object.fromEntries(
    ENGINES.map(({ name }) => [name, READINESS[name](facts)]),
  ) as EngineReadinessTable;
}

/**
 * The table for a card an arc is running on. An arc runs on one engine from
 * its opening to its audit, so every engine but `current` is held back for as
 * long as `arc` names one. An engine that could not be chosen anyway keeps
 * its own reason.
 */
export function heldByArc(
  table: EngineReadinessTable,
  current: string,
  arc: string | null,
): EngineReadinessTable {
  if (arc === null) return table;
  const held = { ...table };
  for (const { name, displayName } of ENGINES) {
    if (name === current || table[name].unavailable !== null) continue;
    held[name] = {
      ...table[name],
      unavailable: {
        short: "Arc running",
        reason: `The arc ${arc} is running on this card. Stop it or let it finish, then switch to ${displayName}`,
      },
    };
  }
  return held;
}

/** The engines a session cannot be moved to, by wire name, each with why. */
export function unavailableEngines(
  table: EngineReadinessTable,
  words: "short" | "reason",
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { name } of ENGINES) {
    const why = table[name].unavailable;
    if (why !== null) out[name] = why[words];
  }
  return out;
}
