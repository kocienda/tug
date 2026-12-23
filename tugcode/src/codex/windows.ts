/**
 * windows — how much context each Codex model can hold, before one has run.
 *
 * Codex takes its auto-compaction line as a number of tokens, while Tug holds
 * a stage to a share of the model's window. The app-server names a model's
 * window only once a turn has run, and the line is set when the thread opens,
 * so the window is read from the catalog the installed `codex` prints.
 *
 * @module codex/windows
 */

/** How long `codex debug models` is given, which reads nothing but its own catalog. */
const CATALOG_TIMEOUT_MS = 5000;

/**
 * Each model's usable window in a catalog as `codex debug models` prints it.
 * Codex keeps a share of the window back and reports what is left, and that
 * is the figure read here. A model the catalog does not size is left out.
 */
export function windowsFromCatalog(text: string): Map<string, number> {
  const windows = new Map<string, number>();
  const listed = (JSON.parse(text) as { models?: unknown } | null)?.models;
  for (const model of Array.isArray(listed) ? listed : []) {
    const { slug, context_window: size, effective_context_window_percent: percent } = model ?? {};
    if (typeof slug !== "string" || typeof size !== "number" || size <= 0) continue;
    const share = typeof percent === "number" && percent > 0 && percent <= 100 ? percent : 100;
    windows.set(slug, Math.floor((size * share) / 100));
  }
  return windows;
}

/**
 * Ask the installed `codex` for its models' windows. One that does not answer
 * leaves them unknown, and the session keeps Codex's own compaction line.
 */
export async function readModelWindows(codexPath: string, home: string): Promise<Map<string, number>> {
  try {
    const child = Bun.spawn([codexPath, "debug", "models"], {
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", CODEX_HOME: home },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      timeout: CATALOG_TIMEOUT_MS,
    });
    return windowsFromCatalog(await new Response(child.stdout).text());
  } catch (err) {
    console.error(`[codex] the model catalog was not read: ${err instanceof Error ? err.message : String(err)}`);
    return new Map();
  }
}
