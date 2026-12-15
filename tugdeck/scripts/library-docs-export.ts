/**
 * library-docs-export — carry the component showcase into a `tug-site`
 * checkout.
 *
 *   just library-docs-export [<site-dir>]
 *
 * With no argument the site is the base checkout's sibling `tug-site`; the
 * base is found through git's common directory, so an arc worktree finds the
 * same site its base checkout would. An argument is taken relative to where
 * `just` was run.
 *
 * In order, refusing at the first that fails and writing nothing in the site:
 *
 *  1. the site is a `tug-site` checkout (`.git`, `astro.config.mjs`, a
 *     `package.json` named `tugtool-site`);
 *  2. the library-docs gate is green, so what reaches the site passed the
 *     audit;
 *  3. the showcase bundle builds (`vite.showcase.config.ts`);
 *  4. every page's plate is isolated: the plate page's closure and the page's
 *     own carry that page's gallery module, no other exported page's, and
 *     never the gallery registrations;
 *  5. each directory the export owns is absent or carries its marker.
 *
 * Then each owned directory is built complete beside its target and swapped
 * into place: `public/tug/showcase/` takes the bundle, `src/showcase/` the
 * page documents and, last, `export.json`, the record of which commit they
 * came from. It prints what each page loads, and stops: committing and
 * publishing the site are the user's. The contract the site reads is
 * `library-docs/export/README.md`, copied into both directories.
 */

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "fs";
import path from "path";

import { MODULE_MAP_FILE, SHOWCASE_BASE, type ModuleMap } from "../library-docs/export/showcase-plugins";
import { galleryPiece } from "./library-docs-piece";

/** The first line of each owned directory's README: what makes a directory the export's to replace. */
export const MARKER = "<!-- written by just library-docs-export in the tug checkout; do not edit -->";

const PHASES = ["site", "gate", "build", "isolation", "write"] as const;

/** What the export runs outside itself; injected so tests spawn nothing. */
export interface ExportDeps {
  /** Where `just` was run, for a relative site argument. */
  cwd: string;
  /** Run the library-docs gate, its output passed through; true when green. */
  gate: () => boolean;
  /** Build the showcase bundle, its output passed through; true when it built. */
  build: () => boolean;
  /** Run git in the exporting checkout and return its stdout; throws on failure. */
  git: (args: string[]) => string;
  /** Report a phase to the Bash block (`tugtool report phase`); `n` past the phases is the finish. */
  report: (n: number, name?: string) => void;
  /** The time the record names. */
  now: () => Date;
  log: (line: string) => void;
  error: (line: string) => void;
}

// ---------------------------------------------------------------------------
// The site
// ---------------------------------------------------------------------------

/** The site directory: the argument resolved against `invocationDir`, or the base checkout's sibling `tug-site`. */
export function resolveSite(arg: string | undefined, invocationDir: string, commonDir: string): string {
  if (arg !== undefined && arg !== "") return path.resolve(invocationDir, arg);
  // The common dir is `<base>/.git` for a checkout and every worktree of it.
  const base = path.dirname(path.resolve(commonDir));
  return path.join(path.dirname(base), "tug-site");
}

/** What `dir` lacks to be a `tug-site` checkout; empty when it is one. */
export function checkSite(dir: string): string[] {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return ["the directory does not exist"];
  const missing: string[] = [];
  if (!existsSync(path.join(dir, ".git"))) missing.push("no .git");
  if (!existsSync(path.join(dir, "astro.config.mjs"))) missing.push("no astro.config.mjs");
  const pkg = path.join(dir, "package.json");
  if (!existsSync(pkg)) missing.push("no package.json");
  else {
    let name: unknown;
    try {
      name = (JSON.parse(readFileSync(pkg, "utf8")) as { name?: unknown }).name;
    } catch {
      name = undefined;
    }
    if (name !== "tugtool-site") missing.push(`package.json is not named tugtool-site${typeof name === "string" ? ` (it is ${name})` : ""}`);
  }
  return missing;
}

// ---------------------------------------------------------------------------
// Isolation and weight
// ---------------------------------------------------------------------------

function short(module: string): string {
  const at = module.indexOf("/tugdeck/");
  return at >= 0 ? module.slice(at + 1) : module;
}

/**
 * Why the build's module map breaks per-page isolation, one line per fault;
 * empty when it holds. `pages` maps each exported page id to its gallery
 * module's absolute path, or null for a still window, which holds none.
 */
export function isolationErrors(modules: ModuleMap, pages: Record<string, string | null>): string[] {
  const errors: string[] = [];
  const isRegistrations = (m: string) => m.endsWith("/cards/gallery-registrations.tsx");
  for (const id of Object.keys(pages).sort()) {
    const own = modules.pages[id];
    if (own === undefined) {
      errors.push(`${id}: the build made no chunk for it`);
      continue;
    }
    const closure = new Set([...modules.entry.modules, ...own.modules]);
    const mine = pages[id];
    if (mine !== null && !closure.has(mine)) errors.push(`${id}: its chunk does not carry its own gallery module ${short(mine)}`);
    for (const [other, theirs] of Object.entries(pages)) {
      if (other === id || theirs === null || theirs === mine) continue;
      if (closure.has(theirs)) errors.push(`${id}: loads ${other}'s gallery module ${short(theirs)}`);
    }
    for (const m of closure) {
      if (isRegistrations(m)) errors.push(`${id}: loads the gallery registrations ${short(m)}, and with them every gallery page`);
    }
  }
  return errors;
}

/** Raw and gzip bytes. */
export interface Weight {
  raw: number;
  gz: number;
}

function weigh(distDir: string, files: string[]): Weight {
  let raw = 0;
  let gz = 0;
  for (const file of files) {
    const bytes = readFileSync(path.join(distDir, file));
    raw += bytes.length;
    gz += Bun.gzipSync(bytes).length;
  }
  return { raw, gz };
}

/** What every plate loads (the plate page's closure) and what each page loads beyond it. */
export function pageWeights(distDir: string, modules: ModuleMap): { shared: Weight; pages: Record<string, Weight> } {
  const shared = new Set(modules.entry.files);
  const pages: Record<string, Weight> = {};
  for (const id of Object.keys(modules.pages).sort()) {
    pages[id] = weigh(distDir, modules.pages[id]!.files.filter((f) => !shared.has(f)));
  }
  return { shared: weigh(distDir, [...shared]), pages };
}

function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function treeSize(dir: string): number {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    total += entry.isDirectory() ? treeSize(p) : statSync(p).size;
  }
  return total;
}

// ---------------------------------------------------------------------------
// The owned directories
// ---------------------------------------------------------------------------

/** Null when `dir` may be replaced (absent, or carrying the marker); otherwise why it may not. */
export function checkMarker(dir: string): string | null {
  if (!existsSync(dir)) return null;
  const readme = path.join(dir, "README.md");
  const first = existsSync(readme) ? (readFileSync(readme, "utf8").split("\n")[0] ?? "") : "";
  if (first.trim() === MARKER) return null;
  return `${dir} exists and was not written by the export (its README.md does not begin with the marker); move it aside or remove it, then export again`;
}

/** Build `target` complete in a staging directory beside it, then swap it into place. */
export function replaceOwned(target: string, fill: (staging: string) => void): void {
  const staging = path.join(path.dirname(target), ".showcase.incoming");
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  fill(staging);
  rmSync(target, { recursive: true, force: true });
  renameSync(staging, target);
}

/** The record written to `src/showcase/export.json` (the README's Spec S02). */
export interface ExportRecord {
  tugshowcase: 1;
  commit: string;
  dirty: boolean;
  exported: string;
  base: string;
  pages: { id: string; component: string | null }[];
}

export function exportRecord(commit: string, dirty: boolean, exported: Date, pages: { id: string; component: string | null }[]): ExportRecord {
  return {
    tugshowcase: 1,
    commit,
    dirty,
    exported: exported.toISOString(),
    base: SHOWCASE_BASE,
    pages: [...pages].sort((a, b) => a.id.localeCompare(b.id)).map((p) => ({ id: p.id, component: p.component })),
  };
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

/** Export from the checkout at `repo` into the site `argv` names; the exit status. */
export function run(repo: string, argv: string[], deps: ExportDeps): number {
  const tugdeck = path.join(repo, "tugdeck");
  const generated = path.join(tugdeck, "library-docs/generated");
  const dist = path.join(tugdeck, "dist-showcase");
  const readme = path.join(tugdeck, "library-docs/export/README.md");
  const cards = path.join(tugdeck, "src/components/tugways/cards");
  const refuse = (why: string) => {
    deps.error(`library-docs-export: ${why}; nothing was written`);
    return 1;
  };
  const phase = (n: number) => deps.report(n, PHASES[n]);

  try {
    phase(0);
    const commonDir = deps.git(["rev-parse", "--path-format=absolute", "--git-common-dir"]).trim();
    const site = resolveSite(argv[0], deps.cwd, commonDir);
    const missing = checkSite(site);
    if (missing.length > 0) {
      deps.error(`library-docs-export: ${site} is not a tug-site checkout (${missing.join(", ")})`);
      return 1;
    }

    phase(1);
    if (!deps.gate()) return refuse("refused, the library-docs gate is red");

    phase(2);
    if (!deps.build()) return refuse("refused, the showcase build failed");

    phase(3);
    const mapFile = path.join(dist, MODULE_MAP_FILE);
    if (!existsSync(mapFile)) return refuse(`refused, the build wrote no module map at ${mapFile}`);
    const modules = JSON.parse(readFileSync(mapFile, "utf8")) as ModuleMap;
    const registrations = readFileSync(path.join(cards, "gallery-registrations.tsx"), "utf8");
    const docs = readdirSync(generated)
      .filter((f) => f.endsWith(".json"))
      .sort()
      .map((f) => JSON.parse(readFileSync(path.join(generated, f), "utf8")) as { id: string; component: string | null; plate: { window: { piece?: { page: string } } } });
    const pieces: Record<string, string | null> = {};
    for (const doc of docs) {
      const page = doc.plate.window.piece?.page;
      if (page === undefined) {
        pieces[doc.id] = null;
        continue;
      }
      const result = galleryPiece(registrations, page);
      if ("error" in result) return refuse(`refused, ${doc.id}'s gallery piece cannot be exported: ${result.error}`);
      pieces[doc.id] = path.join(cards, `${result.piece.module.replace(/^\.\//, "")}.tsx`);
    }
    const broken = isolationErrors(modules, pieces);
    if (broken.length > 0) {
      for (const line of broken) deps.error(`  ${line}`);
      return refuse("refused, a page's plate would load another page's code");
    }

    phase(4);
    const publicDir = path.join(site, "public/tug/showcase");
    const srcDir = path.join(site, "src/showcase");
    for (const dir of [publicDir, srcDir]) {
      const why = checkMarker(dir);
      if (why !== null) return refuse(`refused, ${why}`);
    }
    const commit = deps.git(["rev-parse", "HEAD"]).trim();
    const dirty = deps.git(["status", "--porcelain"]).trim() !== "";

    mkdirSync(path.dirname(publicDir), { recursive: true });
    replaceOwned(publicDir, (staging) => {
      cpSync(dist, staging, {
        recursive: true,
        filter: (src) => {
          const rel = path.relative(dist, src);
          return rel !== MODULE_MAP_FILE && rel !== ".vite" && !rel.startsWith(`.vite${path.sep}`);
        },
      });
      cpSync(readme, path.join(staging, "README.md"));
    });
    mkdirSync(path.dirname(srcDir), { recursive: true });
    replaceOwned(srcDir, (staging) => {
      mkdirSync(path.join(staging, "pages"));
      for (const doc of docs) cpSync(path.join(generated, `${doc.id}.json`), path.join(staging, "pages", `${doc.id}.json`));
      cpSync(readme, path.join(staging, "README.md"));
    });
    const record = exportRecord(commit, dirty, deps.now(), docs.map((d) => ({ id: d.id, component: d.component })));
    writeFileSync(path.join(srcDir, "export.json"), `${JSON.stringify(record, null, 2)}\n`);

    const weights = pageWeights(dist, modules);
    const width = Math.max(...docs.map((d) => d.id.length));
    for (const doc of docs) {
      const own = weights.pages[doc.id] ?? { raw: 0, gz: 0 };
      deps.log(
        `${doc.id.padEnd(width)}  shared ${bytes(weights.shared.raw)} (${bytes(weights.shared.gz)} gz)  own ${bytes(own.raw)} (${bytes(own.gz)} gz)`,
      );
    }
    deps.log(`public/tug/showcase/: ${bytes(treeSize(publicDir))}`);
    deps.log(`record: ${commit}${dirty ? " (dirty: the checkout had uncommitted changes)" : ""}`);
    deps.log("tug-site has uncommitted changes under public/tug/showcase/ and src/showcase/; committing and publishing it are yours.");
    return 0;
  } finally {
    deps.report(PHASES.length);
  }
}

function main(): number {
  const repo = path.resolve(import.meta.dir, "../..");
  const tugdeck = path.join(repo, "tugdeck");
  const pass = (cmd: string[]) => Bun.spawnSync(cmd, { cwd: tugdeck, stdout: "inherit", stderr: "inherit" }).exitCode === 0;
  return run(repo, process.argv.slice(2), {
    cwd: process.cwd(),
    gate: () => pass(["bun", "run", "scripts/library-docs-gate.ts"]),
    build: () => pass(["bunx", "vite", "build", "--config", "vite.showcase.config.ts"]),
    git: (args) => {
      const r = Bun.spawnSync(["git", ...args], { cwd: repo, stdout: "pipe", stderr: "pipe" });
      if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr.toString().trim()}`);
      return r.stdout.toString();
    },
    report: (n, name) => {
      const args = ["tugtool", "report", "phase", "library-docs-export", String(n)];
      if (name !== undefined) args.push(name);
      if (n === 0) args.push("--of", ...PHASES);
      // Silent and always 0; a machine without tugtool simply draws no phases.
      try {
        Bun.spawnSync(args, { stdout: "ignore", stderr: "ignore" });
      } catch {
        // no tugtool on PATH
      }
    },
    now: () => new Date(),
    log: (line) => console.log(line),
    error: (line) => console.error(line),
  });
}

if (import.meta.main) process.exit(main());
