/**
 * generate-folio-plate-styles.test.ts — the live plate's committed
 * stylesheet is a fresh generation from the folio's token file.
 *
 * `library-docs/live-plate/folio-plate.css` carries the folio's inks,
 * voices and callout measures to the page, and it agrees with a folio
 * sheet only while it is generated from the current `folio.json`. An edit
 * to the token file fails here until `bun run generate:folio-plate` is run.
 *
 * Run: `cd tugdeck && bun test ./scripts/__tests__` — `bunfig.toml` pins
 * `[test] root = "src"`, so a bare `bun test` never discovers this file.
 */

import fs from "fs";

import { describe, expect, test } from "bun:test";

import {
  PLATE_STYLES_PATH,
  letterSpacingFor,
  readFolioTokens,
  renderPlateStyles,
  textTransformFor,
  voicesOf,
} from "../generate-folio-plate-styles";

describe("generate-folio-plate-styles", () => {
  test("folio-plate.css equals a fresh generation", () => {
    const committed = fs.readFileSync(PLATE_STYLES_PATH, "utf-8");
    expect(committed, "regenerate with `bun run generate:folio-plate`").toBe(renderPlateStyles());
  });

  test("every paper's every ink and every voice reaches the sheet", () => {
    const tokens = readFolioTokens();
    const css = renderPlateStyles(tokens);
    for (const [paper, spec] of Object.entries(tokens.papers)) {
      expect(css).toContain(`.folio-plate[data-paper="${paper}"] {`);
      for (const [ink, hex] of Object.entries(spec.inks)) expect(css).toContain(`--folio-ink-${ink}: ${hex};`);
    }
    for (const [voice, v] of voicesOf(tokens)) {
      expect(css).toContain(`.folio-plate .folio-voice-${voice} {`);
      expect(css).toContain(`src: url("/fonts/${v.face}.woff2")`);
    }
  });

  test("every face a voice names is a font the page serves", () => {
    for (const [voice, v] of voicesOf(readFolioTokens())) {
      expect(fs.existsSync(new URL(`../../public/fonts/${v.face}.woff2`, import.meta.url)), voice).toBe(true);
    }
  });

  test("a voice whose ink the paper lacks is refused, not written", () => {
    const tokens = readFolioTokens();
    const voice = voicesOf(tokens)[0][0];
    (tokens.voices[voice] as { ink: string }).ink = "nonesuch";
    expect(() => renderPlateStyles(tokens)).toThrow(/names no ink/);
  });

  test("tracking is thousandths of an em, and case maps to a transform", () => {
    expect(letterSpacingFor(240)).toBe("0.24em");
    expect(letterSpacingFor(0)).toBe("0");
    expect(textTransformFor("upper")).toBe("uppercase");
    expect(textTransformFor("sentence")).toBe("none");
    expect(textTransformFor("as-written")).toBe("none");
  });
});
