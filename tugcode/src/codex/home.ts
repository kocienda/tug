/**
 * home — the directory a Codex process Tug starts runs in.
 *
 * Codex reads its configuration from `CODEX_HOME`. Tug gives it a home of its
 * own, so nothing here reads or writes the user's `~/.codex`, and writes the
 * configuration as a file before each launch: which provider answers, where
 * its token comes from, and that the token is kept out of every command Codex
 * runs.
 *
 * The home belongs to one Tug instance, because what it holds names one
 * bundle: the hook's command is a path to that bundle's `tugtool`, and the
 * trust Codex keeps is for that hook. What a session is found and resumed
 * by is shared by every instance instead: Tug's journals, and Codex's own
 * thread files, which each home reaches through a link.
 *
 * @module codex/home
 */

import {
  accessSync,
  constants,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";

import { tugDataRoot } from "../spawn-config.ts";
import { HOOK_DOOR_ENV } from "./hook-door.ts";

/** The environment variable Codex reads an API key from. A plan's token is asked for instead: {@link codexCredentialArgs}. */
export const CODEX_TOKEN_ENV = "ACCESS_TOKEN";

/**
 * The provider Tug's configuration names, for either account. Codex binds a
 * thread to the provider it began on and refuses to resume it under another,
 * so there is one, and it keeps the id every existing thread is bound to.
 */
export const CODEX_PROVIDER = "openai_chatgpt_plan";

/**
 * Where Tug keeps what every instance shares of Codex: `$TUG_CODEX_ROOT` when
 * set, else `codex/` under Tug's data root. Machine-wide, like `~/.claude`.
 */
export function codexRoot(): string {
  const override = process.env.TUG_CODEX_ROOT;
  return override !== undefined && override.length > 0 ? override : join(tugDataRoot(), "codex");
}

/** Codex's thread files under a root: what `thread/resume` reads, shared by every instance. */
export function codexThreadsDir(root: string = codexRoot()): string {
  return join(root, "sessions");
}

/** The shared root and the home of the instance running. */
export interface CodexPlaces {
  root: string;
  home: string;
}

/**
 * Where this process keeps Codex's files.
 *
 * A root the caller names holds its own home, and so does `$TUG_CODEX_ROOT`:
 * whoever redirects the root has already made it theirs alone. Otherwise the
 * home is under the instance's data directory (`$TUG_INSTANCE_ID`), and a
 * process with no instance uses the one under the shared root.
 */
export function codexPlaces(root?: string): CodexPlaces {
  if (root !== undefined) return { root, home: join(root, "home") };
  const shared = codexRoot();
  const override = process.env.TUG_CODEX_ROOT;
  const instance = process.env.TUG_INSTANCE_ID;
  if ((override !== undefined && override.length > 0) || instance === undefined || instance.length === 0) {
    return { root: shared, home: join(shared, "home") };
  }
  return { root: shared, home: join(tugDataRoot(), "instances", instance, "codex", "home") };
}

/**
 * The bytes of `config.toml`.
 *
 * The provider block is the launch OpenAI documents for plan usage, and an
 * API key takes the same one: the Responses API over HTTP, and no Codex
 * sign-in of its own. Nothing here says which account a process is on, or
 * where its credential comes from: one home serves processes on either, so
 * that rides the launch ({@link codexCredentialArgs}). The exclusion is
 * required, not belt and braces: under Codex's defaults a command it runs
 * inherits the variable. The hook's door is kept from commands too, since
 * only the hook has business there.
 *
 * The feature gives the agent `request_user_input`, the tool that asks the
 * user and waits, outside Codex's plan mode. Codex calls it under
 * development and would say so in every session, which tells the user nothing
 * they can act on.
 */
export function codexConfigToml(trust: HookTrust | null = null): string {
  const lines = [
    `model_provider = "${CODEX_PROVIDER}"`,
    "suppress_unstable_features_warning = true",
    "",
    "[features]",
    "default_mode_request_user_input = true",
    "",
    `[model_providers.${CODEX_PROVIDER}]`,
    'name = "OpenAI account"',
    'base_url = "https://api.openai.com/v1"',
    'wire_api = "responses"',
    "requires_openai_auth = false",
    "supports_websockets = false",
    "",
    "[shell_environment_policy]",
    `exclude = ["${CODEX_TOKEN_ENV}", "${HOOK_DOOR_ENV}"]`,
    "",
    // On the ChatGPT plan OpenAI refuses a sub-agent's request, and the turn
    // that started it fails with it. No skill of Tug's may start one either.
    "[agents]",
    "enabled = false",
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

/**
 * How old Codex lets a plan's token get before it asks for it again. Under
 * `tugopenai`'s renewal margin of five minutes, so a token is always asked
 * for again before the one in hand can expire.
 */
export const TOKEN_REFRESH_INTERVAL_MS = 120_000;

/** How long the token command may take: it may wait on the store's lock and on OpenAI. */
const TOKEN_COMMAND_TIMEOUT_MS = 30_000;

/**
 * The launch arguments that say where Codex gets its credential.
 *
 * A key is read from the environment. A plan's token lasts an hour and a turn
 * can last longer, so a token handed over at launch dies under a running turn:
 * OpenAI answers the next request with a bare 400 and Codex ends the turn.
 * Codex is given the command that prints a live token instead, and runs it
 * again as the token ages. No secret is in these arguments.
 */
export function codexCredentialArgs(account: "plan" | "key", tugtool: string): string[] {
  const provider = `model_providers.${CODEX_PROVIDER}`;
  const settings =
    account === "key"
      ? [`${provider}.env_key=${JSON.stringify(CODEX_TOKEN_ENV)}`]
      : [
          `${provider}.auth.command=${JSON.stringify(tugtool)}`,
          `${provider}.auth.args=["openai","token"]`,
          `${provider}.auth.timeout_ms=${TOKEN_COMMAND_TIMEOUT_MS}`,
          `${provider}.auth.refresh_interval_ms=${TOKEN_REFRESH_INTERVAL_MS}`,
        ];
  return settings.flatMap((setting) => ["-c", setting]);
}

/** The words after the tugtool path in the hook's command. */
export const HOOK_ARGS = "hook pre-tool-use";

/**
 * How long Codex gives the hook, in seconds. The hook may be waiting on the
 * judge, so this is longer than the judge is given
 * (`JUDGE_TIME_LIMIT_MS`), with room for the hook's own work.
 */
export const HOOK_TIMEOUT_SECS = 90;

/** Text a shell reads as one plain word, as it stands. */
const PLAIN_WORD = /^[\w@%+=:,./-]+$/;

/** `text` as one word of a shell command, quoted only when it has to be. */
function shellWord(text: string): string {
  return PLAIN_WORD.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`;
}

/** The hook's command for a resolved `tugtool`. Codex runs it through a shell. */
export function hookCommand(tugtool: string): string {
  return `${shellWord(tugtool)} ${HOOK_ARGS}`;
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
        PreToolUse: [
          {
            matcher: "*",
            hooks: [{ type: "command", command: hookCommand(tugtool), timeout: HOOK_TIMEOUT_SECS }],
          },
        ],
      },
    },
    null,
    2,
  )}\n`;
}

/**
 * The bytes of `rules/tug.rules`: `tugtool` runs unasked, by its bare name
 * and by each path it is known at, as the hook approves it on Claude Code.
 * Codex reads a rule only for a command alone on its line; the engine answers
 * for the rest (`access.ts`).
 */
export function codexRules(paths: readonly string[]): string {
  return [...new Set(["tugtool", ...paths])]
    .map((name) => `prefix_rule(pattern=[${JSON.stringify(name)}], decision="allow")\n`)
    .join("");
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

/** The `tugtool` of the bundle a plugin directory is in: `Contents/Resources/tugplug` to `Contents/MacOS`. */
export function bundledTugtool(pluginDir: string): string {
  return join(dirname(dirname(resolve(pluginDir))), "MacOS", "tugtool");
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
    candidates.push(bundledTugtool(pluginDir));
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

/**
 * The trust record: what one Codex version reported for one hook, which is
 * what the config beside it was written from.
 *
 * Codex's hash covers the hook's whole definition (its event, matcher and
 * settings as well as its command), so the record is of the definition: the
 * bytes of `hooks.json`. A record of the command alone would vouch for a
 * changed hook, which Codex then silently does not run.
 */
export interface RecordedTrust extends HookTrust {
  definition: string;
  /** The Codex version that reported it, or `null` when it gave none. */
  codexVersion: string | null;
}

const TRUST_CACHE = "tug-hook-trust.json";

/** The trust recorded for the hook `definition` describes, or `null` when none is. */
export function readHookTrust(home: string, definition: string): RecordedTrust | null {
  try {
    const cache = JSON.parse(readFileSync(join(home, TRUST_CACHE), "utf8")) as Partial<RecordedTrust>;
    if (cache.definition !== definition) return null;
    if (typeof cache.key !== "string" || typeof cache.hash !== "string") return null;
    return {
      definition,
      key: cache.key,
      hash: cache.hash,
      codexVersion: typeof cache.codexVersion === "string" ? cache.codexVersion : null,
    };
  } catch {
    return null;
  }
}

/**
 * Whether the record stands in for asking Codex: only when it is for this
 * hook definition and was reported by this Codex version. A Codex that gave
 * no version is always asked.
 */
export function trustVouched(
  recorded: RecordedTrust | null,
  definition: string,
  codexVersion: string | null,
): boolean {
  return (
    recorded !== null &&
    codexVersion !== null &&
    recorded.definition === definition &&
    recorded.codexVersion === codexVersion
  );
}

/**
 * Record the trust a Codex version reported for a hook and write it into the
 * config, so a later launch of the same Codex with the same hook definition
 * runs the hook without asking `hooks/list`.
 */
export function recordHookTrust(
  home: string,
  definition: string,
  trust: HookTrust,
  codexVersion: string | null,
): void {
  const cache: RecordedTrust = { definition, codexVersion, key: trust.key, hash: trust.hash };
  // The config first: a record with no config behind it would vouch for a
  // hash Codex was never told.
  writeIfChanged(join(home, "config.toml"), codexConfigToml(trust));
  writeIfChanged(join(home, TRUST_CACHE), `${JSON.stringify(cache, null, 2)}\n`);
}

let tempSerial = 0;

/**
 * Write `path` only when its bytes differ, so a launch leaves a current home
 * untouched. The bytes land by a rename, so another session of this instance
 * starting at the same moment reads the old file or the new one, never part
 * of either.
 */
function writeIfChanged(path: string, bytes: string): boolean {
  try {
    if (readFileSync(path, "utf8") === bytes) return false;
  } catch {
    // Absent or unreadable: written below.
  }
  const temp = `${path}.${process.pid}.${tempSerial++}.tmp`;
  try {
    writeFileSync(temp, bytes);
    renameSync(temp, path);
  } catch (err) {
    rmSync(temp, { force: true });
    throw err;
  }
  return true;
}

function isRealDirectory(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

function linkTarget(path: string): string | null {
  try {
    return readlinkSync(path);
  } catch {
    return null;
  }
}

/**
 * Point the home's `sessions` at the shared thread files, so a thread any
 * instance started is one this instance can resume.
 *
 * Thread files written before the home was the instance's own sat inside the
 * one shared home; they become the shared store the first time it is wanted.
 * A home that holds thread files of its own while the store already exists
 * is refused: two sets cannot be merged by guessing.
 */
function linkThreads(places: CodexPlaces): void {
  const store = codexThreadsDir(places.root);
  const link = join(places.home, "sessions");
  const earlier = join(places.root, "home", "sessions");
  if (!isRealDirectory(store) && isRealDirectory(earlier)) {
    try {
      renameSync(earlier, store);
    } catch {
      // Another session moved it first; the store is made below either way.
    }
  }
  mkdirSync(store, { recursive: true });
  if (linkTarget(link) === store) return;
  if (isRealDirectory(link)) {
    throw new Error(`${link} holds Codex threads of its own; move them into ${store}`);
  }
  rmSync(link, { force: true });
  try {
    symlinkSync(store, link);
  } catch (err) {
    // Another session of this instance made the same link first.
    if (linkTarget(link) !== store) throw err;
  }
}

/** A home ready for a launch. */
export interface CodexHome {
  home: string;
  /** The `tugtool` the hook runs, and a plan's token is asked of. */
  tugtool: string;
  /** The hook's command. */
  hookCommand: string;
  /** The bytes of `hooks.json`: the whole definition Codex's hash covers. */
  hookDefinition: string;
  /** The trust on record for that definition, which the config was written with. */
  recorded: RecordedTrust | null;
}

/**
 * Make the instance's Codex home ready for a launch. Idempotent: a home
 * already current is not rewritten.
 *
 * The hook is registered, and the config carries the trust on record for
 * this exact hook. Whether that record still stands is the caller's to
 * settle with Codex ({@link trustVouched}); a home is never written without the
 * hook, because a Codex session never runs without it.
 *
 * `bundled` is the `tugtool` the skills name by its full path, where that is
 * another than the hook's.
 */
export function ensureCodexHome(places: CodexPlaces, tugtool: string, bundled: string = tugtool): CodexHome {
  const { home } = places;
  mkdirSync(join(home, "rules"), { recursive: true });
  writeIfChanged(join(home, "rules", "tug.rules"), codexRules([tugtool, bundled]));
  linkThreads(places);
  const hookDefinition = codexHooksJson(tugtool);
  const recorded = readHookTrust(home, hookDefinition);
  writeIfChanged(join(home, "hooks.json"), hookDefinition);
  writeIfChanged(join(home, "config.toml"), codexConfigToml(recorded));
  return { home, tugtool, hookCommand: hookCommand(tugtool), hookDefinition, recorded };
}
