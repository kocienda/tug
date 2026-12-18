#!/usr/bin/env bun
/**
 * deck-globals-lint — a deck page puts nothing on `window` for another
 * program to read unless the Diagnostics switch says so.
 *
 * A diagnostic global is a door: anything that can run code in the page, or
 * ask the host to, reads it. The Diagnostics switch only holds if every such
 * handle is installed by the one diagnostics registry, which installs on the
 * switch's on edge and removes on its off edge. So this lint fails on an
 * assignment to `window.__*`, `globalThis.__*` or `window.tugdeck.*` in the
 * deck's sources and `tugdeck/index.html`, anywhere but the registry, unless
 * the assignment is in {@link ALLOWED} with a reason. An entry that matches
 * no assignment is stale and fails too, so the list cannot outlive its code.
 *
 *   bun scripts/deck-globals-lint.ts
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dir, "..");

/** The one file that may install a diagnostic global. */
export const REGISTRY = "tugdeck/src/lib/diagnostics-registry.ts";

export interface Allowed {
  /** Repository-relative path of the file that assigns it. */
  file: string;
  /** The global, as assigned: `__name`, or `tugdeck.<member>`. */
  global: string;
  /** Why it is not the registry's. */
  reason: string;
}

/** Why a recorder in `index.html` is not the registry's. */
const RECORDER =
  "an index.html recorder that arms only on its sessionStorage flag, which the switch's off edge clears; it runs before any bundle, so the registry cannot own it";

/** The globals installed outside the registry, each with its reason. */
export const ALLOWED: readonly Allowed[] = [
  { file: "tugdeck/src/main.tsx", global: "__tugBootLap", reason: "product: the host's boot watchdog (PageFaultScript.swift) reads the last boot lap to name a stalled launch" },
  { file: "tugdeck/src/test-surface.ts", global: "__tug", reason: "the test surface, installed only under __tugTestMode, which only the debug build's harness injects" },
  { file: "tugdeck/src/test-surface.ts", global: "__tugReplaySilenceDeadlineMs", reason: "a test-surface setter, reachable only under __tugTestMode; the reducer reads it only in test mode" },
  { file: "tugdeck/src/fixtures/fixture-transcript-copy.tsx", global: "__tugCopyWiringProbe", reason: "a fixture card, loaded only with maker tooling (loadMakerTooling in card-kinds.ts)" },
  { file: "tugdeck/src/bus/page-bus.ts", global: "__tugBus", reason: "installed only on the dev server or under __tugTestMode" },
  { file: "tugdeck/src/lib/reach-registry.ts", global: "__tugReach", reason: "compiled in only when TUG_APPTEST_REACH=1 at build; a shipped deck never carries it" },
  { file: "tugdeck/src/gallery-standalone.tsx", global: "__galleryStandalone", reason: "the standalone gallery page, which the cross-engine check loads and the app never does" },
  { file: "tugdeck/src/body/spike-page.ts", global: "__tugBodySpike", reason: "a spike page the app never loads" },
  { file: "tugdeck/index.html", global: "__tugLead", reason: RECORDER },
  { file: "tugdeck/index.html", global: "__REACT_DEVTOOLS_GLOBAL_HOOK__", reason: RECORDER },
  { file: "tugdeck/index.html", global: "__tugCommits", reason: RECORDER },
];

export interface SourceFile {
  /** Repository-relative path. */
  path: string;
  text: string;
}

export interface Assignment {
  file: string;
  line: number;
  global: string;
}

/**
 * `window.__x =`, `globalThis.__x =`, and the cast form
 * `(window as { __x?: T }).__x =`, with the `=` possibly ending the line.
 */
const UNDERSCORE = /\b(?:window|globalThis)\b.*?\.(__[A-Za-z0-9_]+)\s*=(?![=>])/g;
/** `window.tugdeck.member =`. */
const TUGDECK_MEMBER = /\bwindow\.tugdeck\.([A-Za-z_$][\w$]*)\s*=(?![=>])/g;

/** Every assignment to a page global in `files`, comments skipped. */
export function findAssignments(files: readonly SourceFile[]): Assignment[] {
  const found: Assignment[] = [];
  for (const { path, text } of files) {
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trimStart();
      if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) continue;
      const code = lines[i].replace(/\/\/.*$/, "");
      for (const m of code.matchAll(UNDERSCORE)) found.push({ file: path, line: i + 1, global: m[1] });
      for (const m of code.matchAll(TUGDECK_MEMBER)) found.push({ file: path, line: i + 1, global: `tugdeck.${m[1]}` });
    }
  }
  return found;
}

/** What the lint says about `files` under `allowed`; empty when clean. */
export function lintGlobals(files: readonly SourceFile[], allowed: readonly Allowed[] = ALLOWED): string[] {
  const problems: string[] = [];
  const used = new Set<Allowed>();
  for (const a of findAssignments(files)) {
    if (a.file === REGISTRY) continue;
    const entry = allowed.find((e) => e.file === a.file && e.global === a.global);
    if (entry) {
      used.add(entry);
      continue;
    }
    problems.push(
      `${a.file}:${a.line}: assigns window.${a.global} outside ${REGISTRY}; install it through the diagnostics registry, or list it in ALLOWED with a reason`,
    );
  }
  for (const e of allowed) {
    if (!e.reason.trim()) problems.push(`ALLOWED entry ${e.file} ${e.global} has no reason`);
    if (!used.has(e)) problems.push(`stale ALLOWED entry: ${e.file} no longer assigns window.${e.global}; remove it`);
  }
  return problems;
}

/** The deck's production sources and `index.html`. */
export function readDeckSources(root: string = ROOT): SourceFile[] {
  const files: SourceFile[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) {
        if (name !== "__tests__" && name !== "node_modules") walk(full);
        continue;
      }
      if (!/\.(ts|tsx)$/.test(name) || name.includes(".test.")) continue;
      files.push({ path: relative(root, full), text: readFileSync(full, "utf8") });
    }
  };
  walk(join(root, "tugdeck", "src"));
  const html = join(root, "tugdeck", "index.html");
  files.push({ path: relative(root, html), text: readFileSync(html, "utf8") });
  return files;
}

if (import.meta.main) {
  const problems = lintGlobals(readDeckSources());
  for (const p of problems) console.error(p);
  if (problems.length > 0) {
    console.error(`deck-globals-lint: ${problems.length} problem(s)`);
    process.exit(1);
  }
  console.log("deck-globals-lint: clean");
}
