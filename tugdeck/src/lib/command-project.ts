/**
 * command-project.ts — the project a slash command's own arguments name.
 *
 * Open in New Session used to open the new card on the project of the card
 * the command was read in, always. That is right for most commands and wrong
 * for the one that started this: a Meerkat session writes a brief into
 * Arthur and prints `/arc fix-sync @~/src/arthur/briefs/fix-sync-brief.md`,
 * and the card opened on Meerkat refuses the arc. The command said where it
 * belonged; nothing read it.
 *
 * So a command's `@` arguments are evidence. Each absolute one (or one under
 * `~/`) is looked up in the git checkout that holds it, and when every one
 * that lies in a checkout lies in the same one, and that checkout is not the
 * origin card's, the command belongs elsewhere: the menu names that project
 * and the new card opens on it. A relative argument is read against the
 * origin card, so it names the origin's project and is no evidence of another.
 * Arguments in two different checkouts are no answer, and the card stays on
 * its origin's project, as it always did.
 *
 * The lookup is `/api/fs/stat`'s `checkout` answer, which walks up for a
 * `.git` entry and runs no git. Answers are cached for the app's life: a
 * file's checkout does not change under it in any way that matters here. The
 * menu is built synchronously on a right-click, so the annotator warms the
 * cache as it marks a command, and the menu reads it with {@link peek}.
 */

import { hostFactsStore } from "@/lib/host-facts-store";

/** What a command's arguments say about where it runs. */
export type CommandProject =
  /** Its evidence names another checkout: open there. */
  | { kind: "elsewhere"; projectDir: string; name: string }
  /** No evidence of another project: open on the origin's, as always. */
  | { kind: "here" }
  /** An answer this needs has not arrived yet. */
  | { kind: "unknown" };

/** A checkout root, `null` for a path in none, `undefined` for not asked yet. */
export type CheckoutLookup = (path: string) => string | null | undefined;

/**
 * The `@` arguments of a command, as written: each without its `@`, and with
 * the punctuation prose may leave on the last one trimmed.
 */
export function commandPathArguments(args: string): string[] {
  const paths: string[] = [];
  for (const token of args.split(/\s+/)) {
    if (!token.startsWith("@")) continue;
    const path = token.slice(1).replace(/[,;)]+$/, "");
    if (path !== "") paths.push(path);
  }
  return paths;
}

/**
 * `path` as an absolute path, or `null` when it is relative and so names the
 * origin's own project. `~/` is the backend's home; with no home known, a
 * `~/` path cannot be read and is no evidence either.
 */
export function absoluteArgument(path: string, home: string): string | null {
  if (path.startsWith("/")) return path;
  if (path.startsWith("~/") && home !== "") {
    return `${home.endsWith("/") ? home.slice(0, -1) : home}/${path.slice(2)}`;
  }
  return null;
}

/** The last segment of a directory: `~/src/arthur` names Arthur's `arthur`. */
export function projectName(dir: string): string {
  const trimmed = dir.endsWith("/") ? dir.slice(0, -1) : dir;
  const slash = trimmed.lastIndexOf("/");
  return slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
}

/** The absolute paths a command's arguments name, `~/` read against `home`. */
export function commandAbsolutePaths(args: string, home: string): string[] {
  const out: string[] = [];
  for (const path of commandPathArguments(args)) {
    const absolute = absoluteArgument(path, home);
    if (absolute !== null) out.push(absolute);
  }
  return out;
}

/**
 * Decide where a command runs, from its arguments, the origin card's project
 * and a checkout lookup. Pure, so the rule is tested without a network.
 */
export function decideCommandProject(
  args: string,
  originProjectDir: string,
  home: string,
  lookup: CheckoutLookup,
): CommandProject {
  const paths = commandAbsolutePaths(args, home);
  if (paths.length === 0) return { kind: "here" };
  const roots = new Set<string>();
  for (const path of paths) {
    const root = lookup(path);
    if (root === undefined) return { kind: "unknown" };
    if (root !== null) roots.add(root);
  }
  // No argument lies in a checkout, or they disagree: no answer to act on.
  if (roots.size !== 1) return { kind: "here" };
  const [root] = roots;
  const originRoot = lookup(originProjectDir);
  if (originRoot === undefined) return { kind: "unknown" };
  // The origin's checkout, in the same canonical spelling the lookup gives
  // every root; a project outside any checkout is its own directory.
  if (root === (originRoot ?? originProjectDir)) return { kind: "here" };
  return { kind: "elsewhere", projectDir: root, name: projectName(root) };
}

/**
 * Whether a command can run only in the project its arguments name. `/arc` is
 * the one that is: an arc is a branch and a worktree of the repository its
 * brief lies in, so opened from another project it lands in the wrong
 * repository. Any other command can sensibly read another project's file from
 * here. Both spellings count, the bare name and the plugin's.
 */
export function runsOnlyInItsProject(name: string): boolean {
  return name === "arc" || name === "tugplug:arc";
}

/** The `/api/fs/stat` batch limit the server enforces. */
const MAX_STAT_PATHS = 64;

/**
 * The app's cache of path → checkout root. One per app: a file's checkout
 * does not change under it in a way this cares about, and a reload rebuilds
 * the world anyway.
 */
export class CheckoutStore {
  private readonly answers = new Map<string, string | null>();
  private readonly inflight = new Map<string, Promise<void>>();

  constructor(
    private readonly fetchCheckouts: (
      paths: readonly string[],
    ) => Promise<Record<string, string> | null> = fetchCheckoutsFromServer,
  ) {}

  /** The cached answer for `path`, `undefined` when it has not arrived. */
  peek = (path: string): string | null | undefined => this.answers.get(path);

  /** Ask about every path not yet answered or asked, and wait for them all. */
  resolve(paths: readonly string[]): Promise<void> {
    const missing = [...new Set(paths)].filter(
      (p) => !this.answers.has(p) && !this.inflight.has(p),
    );
    const waits: Promise<void>[] = paths
      .map((p) => this.inflight.get(p))
      .filter((w): w is Promise<void> => w !== undefined);
    for (let i = 0; i < missing.length; i += MAX_STAT_PATHS) {
      const batch = missing.slice(i, i + MAX_STAT_PATHS);
      const wait = this.fetchCheckouts(batch).then((answer) => {
        for (const path of batch) {
          this.inflight.delete(path);
          // A failed probe is not cached, so the next ask tries again; a
          // path the answer leaves out lies in no checkout.
          if (answer !== null) this.answers.set(path, answer[path] ?? null);
        }
      });
      for (const path of batch) this.inflight.set(path, wait);
      waits.push(wait);
    }
    return Promise.all(waits).then(() => undefined);
  }

  /** {@link resolve}, for a caller that does not wait. */
  warm(paths: readonly string[]): void {
    void this.resolve(paths);
  }
}

/** Ask the server which checkout each path lies in. `null` on any failure. */
async function fetchCheckoutsFromServer(
  paths: readonly string[],
): Promise<Record<string, string> | null> {
  try {
    const res = await fetch("/api/fs/stat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paths, kind: "any" }),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { checkout?: unknown };
    const out: Record<string, string> = {};
    if (body.checkout !== null && typeof body.checkout === "object") {
      for (const [path, root] of Object.entries(body.checkout as Record<string, unknown>)) {
        if (typeof root === "string") out[path] = root;
      }
    }
    return out;
  } catch {
    return null;
  }
}

export const checkoutStore = new CheckoutStore();

/** The backend's home directory, `""` until the host facts arrive. */
function home(): string {
  return hostFactsStore.getSnapshot()?.home ?? "";
}

/**
 * Start the lookups a command's project needs, so a right-click on it finds
 * them answered. Called by the annotator as it marks a slash command, with
 * the project of the card the command is in.
 */
export function warmCommandProject(args: string, originProjectDir: string | null): void {
  const paths = commandAbsolutePaths(args, home());
  if (paths.length === 0) return;
  checkoutStore.warm(originProjectDir === null ? paths : [...paths, originProjectDir]);
}

/** Where a command runs, from what is already known: the menu's question. */
export function peekCommandProject(args: string, originProjectDir: string): CommandProject {
  return decideCommandProject(args, originProjectDir, home(), checkoutStore.peek);
}

/**
 * Where a command runs, waiting for any lookup still out: the question the
 * Open in New Session handler asks when the menu was built before the answer.
 * A lookup that fails reads as no checkout, so the card opens on the origin's
 * project, as it always did.
 */
export async function resolveCommandProject(
  args: string,
  originProjectDir: string,
): Promise<CommandProject> {
  const paths = commandAbsolutePaths(args, home());
  if (paths.length === 0) return { kind: "here" };
  await checkoutStore.resolve([...paths, originProjectDir]);
  const decided = decideCommandProject(args, originProjectDir, home(), checkoutStore.peek);
  return decided.kind === "unknown" ? { kind: "here" } : decided;
}
