/**
 * tokens.test — slim's token table resolves to what the deck computes.
 *
 * The expectations are not written down here: each comes from the deck's own
 * `tugColor()` front door over the notation the theme file spells, so the
 * test holds the compiler to the deck rather than to a copy of its numbers.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { oklchToHex, tugColor } from "../../../tugdeck/src/components/tugways/tugcolor";
import {
  OUT,
  THEMES_DIR,
  baseProperties,
  compileAll,
  compileTheme,
  componentProperties,
  emit,
  isStale,
  oklchToSRGB,
  type Theme,
} from "../tokens";

const base = baseProperties();
const components = componentProperties();
const themes: Record<string, Theme> = {
  ironclad: compileTheme(join(THEMES_DIR, "ironclad.css"), base, components),
  sloop: compileTheme(join(THEMES_DIR, "sloop.css"), base, components),
};

/** The `--tug-color(...)` notation a theme file writes for `name`. */
function notation(theme: string, name: string): string {
  const css = readFileSync(join(THEMES_DIR, `${theme}.css`), "utf8");
  const m = new RegExp(`^\\s*--${name}:\\s*(--tug-color\\([^;]*\\));`, "m").exec(css);
  if (!m) throw new Error(`${theme}.css does not spell --${name} with --tug-color()`);
  return m[1];
}

/** sRGB of the deck's own expansion of `notation`. */
function deckColor(n: string): { rgb: [number, number, number]; alpha: number; hex: string } {
  const m = /^oklch\(([-\d.]+) ([-\d.]+) ([-\d.]+)(?: \/ ([-\d.]+))?\)$/.exec(tugColor(n));
  if (!m) throw new Error(`unexpected expansion of ${n}`);
  const [L, C, h] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return { rgb: oklchToSRGB(L, C, h), alpha: m[4] ? Number(m[4]) : 1, hex: oklchToHex(L, C, h) };
}

/** The colour as a screen shows it: each channel clamped, then to a byte. */
function hexOf(rgba: number[]): string {
  return `#${rgba
    .slice(0, 3)
    .map((c) => Math.round(Math.max(0, Math.min(1, c)) * 255).toString(16).padStart(2, "0"))
    .join("")}`;
}

/** Tokens each theme writes literally as `--tug-color(...)`, in both themes. */
const LITERAL_COLORS = [
  "tugx-accent",
  "tug7-surface-global-primary-normal-default-rest",
  "tug7-element-global-text-normal-default-rest",
  "tug7-element-global-border-normal-default-rest",
];

describe("colours resolve to the deck's own expansion", () => {
  for (const theme of Object.keys(themes)) {
    for (const name of LITERAL_COLORS) {
      test(`${theme} --${name}`, () => {
        const want = deckColor(notation(theme, name));
        const got = themes[theme].tokens.get(name);
        expect(got?.kind).toBe("color");
        if (got?.kind !== "color") return;
        for (let i = 0; i < 3; i++) expect(got.rgba[i]).toBeCloseTo(want.rgb[i], 4);
        expect(got.rgba[3]).toBeCloseTo(want.alpha, 4);
        expect(hexOf(got.rgba)).toBe(want.hex);
      });
    }
  }
});

describe("a colour out of the sRGB gamut keeps its extended channel", () => {
  // oklch(0.65 0.2 250) has a red of about -0.15: color-mix() mixes that
  // value, so the table must not clamp it to 0.
  test("ironclad --tug7-surface-control-primary-filled-action-rest", () => {
    const got = themes["ironclad"].tokens.get("tug7-surface-control-primary-filled-action-rest");
    expect(got?.kind).toBe("color");
    if (got?.kind !== "color") return;
    expect(got.rgba[0]).toBeLessThan(-0.1);
  });
});

describe("references and other kinds", () => {
  test("a var() chain resolves to its target's colour", () => {
    const t = themes.ironclad.tokens;
    expect(t.get("tug7-element-global-fill-normal-accent-rest")).toEqual(t.get("tugx-accent"));
  });

  test("a hex colour, a length and a timed duration", () => {
    const t = themes.ironclad.tokens;
    const canvas = t.get("tugx-host-canvas-color");
    expect(canvas?.kind === "color" && hexOf(canvas.rgba)).toBe("#16181d");
    expect(t.get("tug-radius-lg")).toEqual({ kind: "length", value: 8 });
    expect(t.get("tug-motion-duration-fast")).toEqual({ kind: "duration", value: 100 });
  });

  test("a box shadow keeps its lengths and its colour", () => {
    for (const [name, alpha] of [["ironclad", 0.6], ["sloop", 0.3]] as const) {
      const got = themes[name].tokens.get("tugx-menu-shadow");
      expect(got).toEqual({ kind: "shadow", lengths: [0, 4, 16, 0], rgba: [0, 0, 0, alpha] });
    }
  });

  test("the components' own body blocks are a layer, in rem, over the theme", () => {
    const t = themes.ironclad.tokens;
    // internal/tug-button.css: 2rem.
    expect(t.get("tug-button-md-height")).toEqual({ kind: "length", value: 32 });
    // tug-badge.css: 1.625rem.
    expect(t.get("tugx-badge-height-md")).toEqual({ kind: "length", value: 26 });
    // tug.css's root: a bare weight.
    expect(t.get("tug-font-weight-semibold")).toEqual({ kind: "number", value: 600 });
    // tug-chip.css aliases a theme colour, and resolves to that theme's value.
    for (const name of ["ironclad", "sloop"] as const) {
      const alias = themes[name].tokens.get("tugx-chip-wash");
      const target = themes[name].tokens.get("tug7-surface-control-primary-filled-action-rest");
      expect(alias).toEqual(target);
      expect(alias?.kind).toBe("color");
    }
  });

  test("the two themes differ where a dark and a light theme must", () => {
    const dark = themes.ironclad.tokens.get("tug7-surface-global-primary-normal-default-rest");
    const light = themes.sloop.tokens.get("tug7-surface-global-primary-normal-default-rest");
    expect(dark?.kind === "color" && light?.kind === "color").toBe(true);
    if (dark?.kind !== "color" || light?.kind !== "color") return;
    expect(light.rgba[0]).toBeGreaterThan(dark.rgba[0]);
  });
});

describe("the staleness lint", () => {
  const fresh = emit(compileAll());

  test("the checked-in table is current", () => {
    expect(isStale(OUT, fresh)).toBe(false);
  });

  test("a hand-staled table is stale, and regenerating it makes it current", () => {
    const dir = mkdtempSync(join(tmpdir(), "slim-tokens-"));
    const path = join(dir, "tokens.c");
    writeFileSync(path, fresh.replace("SLIM_TOKEN_LENGTH, {0}, 8.0f", "SLIM_TOKEN_LENGTH, {0}, 9.0f"));
    expect(isStale(path, fresh)).toBe(true);
    writeFileSync(path, fresh);
    expect(isStale(path, fresh)).toBe(false);
  });
});
