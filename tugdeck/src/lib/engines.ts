/**
 * The engines a session can run on, as the deck names them.
 *
 * A leaf: it imports nothing, so the command registry, which every page and
 * the app-test harness read, can list the engines without pulling a store in
 * behind them. `session-metadata-store` re-exports everything here, so the
 * engine list has one address for the code that already holds the store.
 *
 * @module lib/engines
 */

/**
 * Every engine the deck can name: its wire name, what the deck calls it, and
 * whether it runs on an OpenAI account, the ChatGPT plan or an API key, which
 * the chrome names beside the session's model. Whether an engine can be
 * chosen here, and which version is installed, is `engine-readiness`'s to
 * say. Mirror of
 * `tugcore::engine::Engine::ALL`, in the same order, held to it by
 * `engine_lists_are_mirrored` in `tugcore/src/engine.rs`, which reads the
 * `name:` and `displayName:` of each line below and holds the app's Session ▸
 * AI Engine menu to both.
 */
export const ENGINES = [
  { name: "claude", displayName: "Claude Code", openaiAccount: false },
  { name: "codex", displayName: "OpenAI Codex", openaiAccount: true },
] as const;

/** The wire name of an engine the deck knows. */
export type KnownEngineName = (typeof ENGINES)[number]["name"];

/**
 * Claude Code's wire name, which is also the engine a session runs on when
 * its frames name none: the first of {@link ENGINES}, as Claude is the
 * default of `Engine`.
 */
export const CLAUDE_ENGINE: KnownEngineName = ENGINES[0].name;

/**
 * What the deck calls an engine where it names one, as the route badge does.
 * An engine this build has no name for is shown by its wire name.
 */
export function engineDisplayName(engine: string): string {
  return ENGINES.find((known) => known.name === engine)?.displayName ?? engine;
}
