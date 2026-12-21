/**
 * home — the directory every Codex process Tug starts runs in.
 *
 * Codex reads its configuration from `CODEX_HOME`. Tug gives it a home of its
 * own, so nothing here reads or writes the user's `~/.codex`, and writes the
 * configuration as a file before each launch: which provider answers, where
 * its token comes from, and that the token is kept out of every command Codex
 * runs.
 *
 * @module codex/home
 */

import { accessSync, constants, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";

import { tugDataRoot } from "../spawn-config.ts";

/** The environment variable Codex reads its token from. */
export const CODEX_TOKEN_ENV = "ACCESS_TOKEN";

/** The provider Tug's configuration names. */
export const CODEX_PROVIDER = "openai_chatgpt_plan";

/**
 * Where Tug keeps Codex's files: `$TUG_CODEX_ROOT` when set, else `codex/`
 * under Tug's data root. Machine-wide, like `~/.claude`.
 */
export function codexRoot(): string {
  const override = process.env.TUG_CODEX_ROOT;
  return override !== undefined && override.length > 0 ? override : join(tugDataRoot(), "codex");
}

/** The `CODEX_HOME` under a root. */
export function codexHomeDir(root: string = codexRoot()): string {
  return join(root, "home");
}

/**
 * The bytes of `config.toml`.
 *
 * The provider block is the launch OpenAI documents for plan usage: the
 * Responses API over HTTP, the token read from the environment, and no Codex
 * sign-in of its own. The exclusion is required, not belt and braces: under
 * Codex's defaults a command it runs inherits the token.
 */
export function codexConfigToml(trust: HookTrust | null = null): string {
  const lines = [
    `model_provider = "${CODEX_PROVIDER}"`,
    "",
    `[model_providers.${CODEX_PROVIDER}]`,
    'name = "ChatGPT plan"',
    'base_url = "https://api.openai.com/v1"',
    `env_key = "${CODEX_TOKEN_ENV}"`,
    'wire_api = "responses"',
    "requires_openai_auth = false",
    "supports_websockets = false",
    "",
    "[shell_environment_policy]",
    `exclude = ["${CODEX_TOKEN_ENV}"]`,
    "",
  ];
  // Codex runs a hook only once its content hash is trusted. Tug wrote the
  // hook, so Tug trusts it, here and in no other place.
  if (trust !== null) {
    lines.push(
      `[hooks.state.${JSON.stringify(trust.key)}]`,
      `trusted_hash = ${JSON.stringify(trust.hash)}`,
      "",
    );
  }
  return lines.join("\n");
}

/** The words after the tugtool path in the hook's command. */
export const HOOK_ARGS = "hook pre-tool-use";

/** The hook's command for a resolved `tugtool`. */
export function hookCommand(tugtool: string): string {
  return `${tugtool} ${HOOK_ARGS}`;
}

/**
 * The bytes of `hooks.json`: one `PreToolUse` hook over every tool, which is
 * the gate Claude sessions run through the plugin. Codex sends it the input
 * shape Claude's hooks are sent.
 */
export function codexHooksJson(tugtool: string): string {
  return `${JSON.stringify(
    {
      hooks: {
        PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: hookCommand(tugtool) }] }],
      },
    },
    null,
    2,
  )}\n`;
}

function executable(path: string): boolean {
  if (!isAbsolute(path)) return false;
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * The `tugtool` the hook runs, in the order the plugin's own hook script
 * looks: on `PATH` (the app puts `Contents/MacOS` there), beside the plugin
 * (`Contents/Resources/tugplug` to `Contents/MacOS`), then under
 * `$TUG_BUNDLE_PATH`. Each is taken only when absolute and executable.
 * `null` when none is.
 */
export function resolveTugtool(
  pluginDir: string,
  env: Record<string, string | undefined> = process.env,
  which: (name: string) => string | null = (name) => Bun.which(name, { PATH: env.PATH ?? "" }),
): string | null {
  const candidates: string[] = [];
  const onPath = which("tugtool");
  if (onPath !== null) candidates.push(onPath);
  if (pluginDir.length > 0) {
    candidates.push(join(dirname(dirname(resolve(pluginDir))), "MacOS", "tugtool"));
  }
  const bundle = env.TUG_BUNDLE_PATH;
  if (bundle !== undefined && bundle.length > 0) {
    candidates.push(join(bundle, "Contents", "MacOS", "tugtool"));
  }
  return candidates.find(executable) ?? null;
}

/** Codex's name for the hook and the hash it trusts, as `hooks/list` reports them. */
export interface HookTrust {
  key: string;
  hash: string;
}

/** What the trust cache holds: the trust Codex reported for one command. */
interface TrustCache extends HookTrust {
  command: string;
}

const TRUST_CACHE = "tug-hook-trust.json";

/** The trust recorded for `command`, or `null` when none is. */
export function readHookTrust(home: string, command: string): HookTrust | null {
  try {
    const cache = JSON.parse(readFileSync(join(home, TRUST_CACHE), "utf8")) as Partial<TrustCache>;
    if (cache.command !== command) return null;
    if (typeof cache.key !== "string" || typeof cache.hash !== "string") return null;
    return { key: cache.key, hash: cache.hash };
  } catch {
    return null;
  }
}

/**
 * Record the trust Codex reported for `command` and write it into the config,
 * so the next launch runs the hook without asking `hooks/list`.
 */
export function recordHookTrust(home: string, command: string, trust: HookTrust): void {
  const cache: TrustCache = { command, key: trust.key, hash: trust.hash };
  writeIfChanged(join(home, TRUST_CACHE), `${JSON.stringify(cache, null, 2)}\n`);
  writeIfChanged(join(home, "config.toml"), codexConfigToml(trust));
}

/** Write `path` only when its bytes differ, so a launch leaves a current home untouched. */
function writeIfChanged(path: string, bytes: string): boolean {
  try {
    if (readFileSync(path, "utf8") === bytes) return false;
  } catch {
    // Absent or unreadable: written below.
  }
  writeFileSync(path, bytes);
  return true;
}

/** A home ready for a launch. */
export interface CodexHome {
  home: string;
  /** The hook's command, or `null` when no `tugtool` was found to run it. */
  hookCommand: string | null;
  /** Whether the config already trusts the hook, so `hooks/list` need not be asked. */
  hookTrusted: boolean;
}

/**
 * Make the Codex home ready for a launch. Idempotent: a home already current
 * is not rewritten.
 *
 * With a `tugtool`, the hook is registered, and trusted when the cache holds
 * the trust Codex reported for this exact command. With none, the hook is
 * taken out, so a launch never runs a hook whose program is gone; the session
 * runs without the gate, as a Claude session does when the plugin's script
 * cannot find `tugtool`.
 */
export function ensureCodexHome(root: string = codexRoot(), tugtool: string | null = null): CodexHome {
  const home = codexHomeDir(root);
  mkdirSync(home, { recursive: true });
  if (tugtool === null) {
    rmSync(join(home, "hooks.json"), { force: true });
    writeIfChanged(join(home, "config.toml"), codexConfigToml());
    return { home, hookCommand: null, hookTrusted: false };
  }
  const command = hookCommand(tugtool);
  const trust = readHookTrust(home, command);
  writeIfChanged(join(home, "hooks.json"), codexHooksJson(tugtool));
  writeIfChanged(join(home, "config.toml"), codexConfigToml(trust));
  return { home, hookCommand: command, hookTrusted: trust !== null };
}
