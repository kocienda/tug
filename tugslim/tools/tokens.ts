#!/usr/bin/env bun
/**
 * tokens — compile the deck's theme files into slim's C token table.
 *
 *   bun tugslim/tools/tokens.ts           write tugslim/core/gen/tokens.c
 *   bun tugslim/tools/tokens.ts --check   exit 1 when the checked-in table is stale
 *
 * The theme CSS files under tugdeck/styles/themes/ are the one source of
 * tokens; slim is their second consumer. A theme spells a colour as
 * `--tug-color(...)`, which is the deck's own notation, so each file is run
 * through the deck's own PostCSS plugin (tugdeck/postcss-tug-color.ts) — the
 * expander the build uses — and never through a second implementation of it.
 * The component stylesheets slim ports publish their own metrics (a button's
 * height per size, a badge's type scale) in `body` blocks; those are read as a
 * second layer, between the theme and tug.css's root, so a primitive's
 * geometry has the same one source as its colours.
 * What comes out is plain CSS; `var()` references are then resolved within
 * the theme, over the always-loaded root block of tugdeck/styles/tug.css, and
 * each value is classified:
 *
 *   oklch(), #hex, transparent → a colour, in extended sRGB, through the
 *                                deck's own OKLab conversion: a channel out
 *                                of gamut stays out, because color-mix()
 *                                mixes it so, and slim clamps a colour only
 *                                where it enters a display list
 *   <n>px, <n>rem, 0           → a length in points (a rem is 16)
 *   <n>ms, calc(<n>ms * <m>)   → a duration in milliseconds
 *   <n>                        → a number
 *   <x> <y> <blur> [<spread>] <colour>
 *                              → a box shadow: its colour, and its lengths in
 *                                points
 *   anything else              → its text (font stacks, easings, keywords)
 *
 * The table is checked in, so building slim never needs bun, and a theme edit
 * shows as a reviewable diff on the C side. `--check` is the staleness lint
 * `just lint` runs.
 */
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join } from "node:path";

import postcssTugColor from "../../tugdeck/postcss-tug-color";
import { oklchToLinearSRGB } from "../../tugdeck/src/components/tugways/tugcolor";

export const ROOT = join(import.meta.dir, "..", "..");
export const DECK = join(ROOT, "tugdeck");
export const THEMES_DIR = join(DECK, "styles", "themes");
export const BASE_CSS = join(DECK, "styles", "tug.css");
export const OUT = join(ROOT, "tugslim", "core", "gen", "tokens.c");

const TUGWAYS = join(DECK, "src", "components", "tugways");

/** The stylesheets of the components slim ports, whose `body` blocks publish
 * their metrics and aliases. */
export const COMPONENT_CSS = [
  join(TUGWAYS, "internal", "tug-button.css"),
  join(TUGWAYS, "tug-badge.css"),
  join(TUGWAYS, "tug-chip.css"),
  join(TUGWAYS, "tug-list-row.css"),
  join(TUGWAYS, "tug-switch.css"),
  join(TUGWAYS, "tug-segmented-control.css"),
  join(TUGWAYS, "tug-menu.css"),
  join(TUGWAYS, "tug-tooltip.css"),
  join(TUGWAYS, "cards", "entity-tips.css"),
];

/* postcss is the deck's dependency, so it resolves from the deck. */
const deckRequire = createRequire(join(DECK, "package.json"));
const postcss = deckRequire("postcss") as typeof import("postcss").default;

export type Token =
  | { kind: "color"; rgba: [number, number, number, number] }
  | { kind: "length"; value: number }
  | { kind: "duration"; value: number }
  | { kind: "number"; value: number }
  | { kind: "shadow"; lengths: [number, number, number, number]; rgba: [number, number, number, number] }
  | { kind: "string"; value: string };

export interface Theme {
  name: string;
  tokens: Map<string, Token>;
}

/** The custom properties of `css`'s rules whose selector is one of `selectors`,
 * after the deck's expander has run, in source order. */
function customProperties(css: string, from: string, selectors: string[]): Map<string, string> {
  const result = postcss([postcssTugColor()]).process(css, { from });
  const props = new Map<string, string>();
  result.root.walkRules((rule) => {
    if (!selectors.includes(rule.selector.trim())) return;
    rule.walkDecls((decl) => {
      if (decl.prop.startsWith("--")) props.set(decl.prop.slice(2), decl.value.trim());
    });
  });
  return props;
}

/** Replaces every `var(--name[, fallback])` in `value`, innermost first. */
function substituteVars(
  value: string,
  lookup: (name: string) => string | undefined,
  depth = 0,
): string {
  if (depth > 32) throw new Error(`var() nesting too deep in: ${value}`);
  const start = value.indexOf("var(");
  if (start < 0) return value;
  let level = 0;
  let end = -1;
  for (let i = start + 3; i < value.length; i++) {
    if (value[i] === "(") level++;
    else if (value[i] === ")") {
      level--;
      if (level === 0) {
        end = i;
        break;
      }
    }
  }
  if (end < 0) throw new Error(`unbalanced var() in: ${value}`);
  const inner = value.slice(start + 4, end);
  const comma = inner.indexOf(",");
  const name = (comma < 0 ? inner : inner.slice(0, comma)).trim().replace(/^--/, "");
  const fallback = comma < 0 ? undefined : inner.slice(comma + 1).trim();
  let replacement = lookup(name);
  if (replacement === undefined) {
    if (fallback === undefined) throw new Error(`var(--${name}) has no value and no fallback`);
    replacement = fallback;
  }
  const substituted = value.slice(0, start) + replacement + value.slice(end + 1);
  return substituteVars(substituted, lookup, depth + 1);
}

function round(n: number): number {
  return Math.round(n * 1e5) / 1e5;
}

/** Extended sRGB (gamma-encoded, not clamped) channels of an OKLCH colour,
 * through the deck's own OKLab conversion. WebKit's color-mix() works on
 * these: a 9% wash of a blue whose red is -0.15 pulls the mix's red down,
 * where the clamped 0 would not. The transfer is extended by its sign. */
export function oklchToSRGB(L: number, C: number, h: number): [number, number, number] {
  const lin = oklchToLinearSRGB(L, C, h);
  const gamma = (c: number): number => {
    const a = Math.abs(c);
    const e = a >= 0.0031308 ? 1.055 * Math.pow(a, 1 / 2.4) - 0.055 : 12.92 * a;
    return c < 0 ? -e : e;
  };
  return [round(gamma(lin.r)), round(gamma(lin.g)), round(gamma(lin.b))];
}

/** Classifies one fully substituted CSS value. */
export function classify(value: string): Token {
  const v = value.trim();
  const oklch = /^oklch\(\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s*(?:\/\s*([-\d.]+)\s*)?\)$/.exec(v);
  if (oklch) {
    const [r, g, b] = oklchToSRGB(Number(oklch[1]), Number(oklch[2]), Number(oklch[3]));
    const a = oklch[4] === undefined ? 1 : round(Number(oklch[4]));
    return { kind: "color", rgba: [r, g, b, a] };
  }
  const hex = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.exec(v);
  if (hex) {
    let h = hex[1];
    if (h.length === 3) h = h.split("").map((c) => c + c).join("");
    const byte = (i: number) => round(parseInt(h.slice(i, i + 2), 16) / 255);
    return { kind: "color", rgba: [byte(0), byte(2), byte(4), h.length === 8 ? byte(6) : 1] };
  }
  if (v === "transparent") return { kind: "color", rgba: [0, 0, 0, 0] };
  const px = /^(-?\d*\.?\d+)px$/.exec(v);
  if (px) return { kind: "length", value: Number(px[1]) };
  const rem = /^(-?\d*\.?\d+)rem$/.exec(v);
  if (rem) return { kind: "length", value: round(Number(rem[1]) * 16) };
  const ms = /^(-?\d*\.?\d+)ms$/.exec(v);
  if (ms) return { kind: "duration", value: Number(ms[1]) };
  const calcMs = /^calc\(\s*(-?\d*\.?\d+)ms\s*\*\s*(-?\d*\.?\d+)\s*\)$/.exec(v);
  if (calcMs) return { kind: "duration", value: round(Number(calcMs[1]) * Number(calcMs[2])) };
  if (/^-?\d*\.?\d+$/.test(v)) {
    return v === "0" ? { kind: "length", value: 0 } : { kind: "number", value: Number(v) };
  }
  /* One outer shadow. A list of them, or an inset one, stays text. */
  const shadow = /^((?:-?[\d.]+(?:px)?\s+){3,4})(oklch\([^()]*\)|#[0-9a-fA-F]+)$/.exec(v);
  if (shadow) {
    const [x, y, blur, spread = 0] = shadow[1]!.trim().split(/\s+/).map((n) => parseFloat(n));
    const ink = classify(shadow[2]!);
    if (ink.kind === "color") return { kind: "shadow", lengths: [x!, y!, blur!, spread], rgba: ink.rgba };
  }
  return { kind: "string", value: v };
}

/** The bottom layer every theme sits on: tug.css's always-loaded root. */
export function baseProperties(): Map<string, string> {
  return customProperties(readFileSync(BASE_CSS, "utf8"), BASE_CSS, [":root"]);
}

/** The middle layer: the ported components' own `body` custom properties. */
export function componentProperties(): Map<string, string> {
  const props = new Map<string, string>();
  for (const path of COMPONENT_CSS) {
    for (const [k, v] of customProperties(readFileSync(path, "utf8"), path, ["body"])) props.set(k, v);
  }
  return props;
}

export function compileTheme(
  path: string,
  base: Map<string, string>,
  components: Map<string, string> = new Map(),
): Theme {
  const raw = customProperties(readFileSync(path, "utf8"), path, ["body"]);
  const lookup = (name: string): string | undefined =>
    raw.get(name) ?? components.get(name) ?? base.get(name);
  const tokens = new Map<string, Token>();
  /* The lower layers' names, where the theme does not override them. A value
   * that leans on something this theme does not declare (a dark-only token,
   * a host-published variable with no fallback) is left absent in this theme,
   * the way the browser would find nothing there; the theme's own values must
   * all resolve. */
  for (const layer of [base, components]) {
    for (const [name, value] of layer) {
      if (raw.has(name)) continue;
      try {
        tokens.set(name, classify(substituteVars(value, lookup)));
      } catch {
        tokens.delete(name);
      }
    }
  }
  for (const [name, value] of raw) {
    let resolved: string;
    try {
      resolved = substituteVars(value, lookup);
    } catch (e) {
      throw new Error(`${basename(path)}: --${name}: ${(e as Error).message}`);
    }
    tokens.set(name, classify(resolved));
  }
  return { name: basename(path, ".css"), tokens };
}

export function compileAll(): Theme[] {
  const base = baseProperties();
  const components = componentProperties();
  return readdirSync(THEMES_DIR)
    .filter((f) => f.endsWith(".css"))
    .sort()
    .map((f) => compileTheme(join(THEMES_DIR, f), base, components));
}

function num(n: number): string {
  const s = String(round(n));
  return s.includes(".") || s.includes("e") ? `${s}f` : `${s}.0f`;
}

function cString(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function cToken(t: Token | undefined): string {
  if (!t) return "{SLIM_TOKEN_ABSENT, {0}, 0, NULL}";
  switch (t.kind) {
    case "color":
      return `{SLIM_TOKEN_COLOR, {${t.rgba.map(num).join(", ")}}, 0, NULL}`;
    case "length":
      return `{SLIM_TOKEN_LENGTH, {0}, ${num(t.value)}, NULL}`;
    case "duration":
      return `{SLIM_TOKEN_DURATION, {0}, ${num(t.value)}, NULL}`;
    case "number":
      return `{SLIM_TOKEN_NUMBER, {0}, ${num(t.value)}, NULL}`;
    case "shadow":
      return `{SLIM_TOKEN_SHADOW, {${t.rgba.map(num).join(", ")}}, 0, ${cString(t.lengths.join(" "))}}`;
    case "string":
      return `{SLIM_TOKEN_STRING, {0}, 0, ${cString(t.value)}}`;
  }
}

/** The C source of the table for `themes`. */
export function emit(themes: Theme[]): string {
  const names = [...new Set(themes.flatMap((t) => [...t.tokens.keys()]))].sort();
  const out: string[] = [];
  out.push("/*");
  out.push(" * tokens.c — GENERATED by tugslim/tools/tokens.ts from the theme files in tugdeck/styles/themes/,");
  out.push(" * the root block of tugdeck/styles/tug.css and the ported components' stylesheets.");
  out.push(" * Do not edit: run `bun tugslim/tools/tokens.ts`. `just lint` fails when this is stale.");
  out.push(" */");
  out.push('#include "slim_tokens.h"');
  out.push("");
  out.push(`const size_t slim_token_name_count = ${names.length};`);
  out.push("");
  out.push("/* Every token name any theme declares, sorted, without the leading dashes. */");
  out.push("const char *const slim_token_names[] = {");
  for (const n of names) out.push(`    ${cString(n)},`);
  out.push("};");
  for (const theme of themes) {
    out.push("");
    out.push(`static const slim_token theme_${theme.name.replace(/\W/g, "_")}[] = {`);
    for (const n of names) out.push(`    ${cToken(theme.tokens.get(n))},`);
    out.push("};");
  }
  out.push("");
  out.push(`const size_t slim_theme_count = ${themes.length};`);
  out.push("");
  out.push("const slim_theme slim_themes[] = {");
  for (const theme of themes) {
    out.push(`    {${cString(theme.name)}, theme_${theme.name.replace(/\W/g, "_")}},`);
  }
  out.push("};");
  out.push("");
  return out.join("\n");
}

/** True when the table at `path` is not what the theme files compile to. */
export function isStale(path: string, source: string = emit(compileAll())): boolean {
  const current = existsSync(path) ? readFileSync(path, "utf8") : "";
  return current !== source;
}

function main(): number {
  const check = process.argv.includes("--check");
  const source = emit(compileAll());
  if (check) {
    if (isStale(OUT, source)) {
      console.error(
        "slim-tokens: tugslim/core/gen/tokens.c is stale against the theme and component stylesheets — " +
          "run `bun tugslim/tools/tokens.ts` and commit the result",
      );
      return 1;
    }
    console.log("slim-tokens: tugslim/core/gen/tokens.c matches the theme and component stylesheets");
    return 0;
  }
  writeFileSync(OUT, source);
  console.log(`slim-tokens: wrote ${OUT}`);
  return 0;
}

if (import.meta.main) process.exit(main());
