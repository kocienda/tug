#!/usr/bin/env bun
/**
 * generate-folio-plate-styles.ts — the live plate's stylesheet, written
 * from the folio's token file.
 *
 * A folio sheet draws by the numbers in `crates/tuggraphics/src/folio.json`
 * (`tuglaws/folio.md`), and the live plate is a page that wears the same
 * look around a real component. So the plate's inks, voices, and callout
 * and leader measures are not restated by hand: this script reads the
 * token file and writes them as CSS custom properties and voice classes
 * into `library-docs/live-plate/folio-plate.css`, which is checked in.
 *
 * What carries over and what does not:
 *
 * - **Inks**, per paper, as `--folio-ink-<ink>` under
 *   `.folio-plate[data-paper="<paper>"]`, with the column panel's ink and
 *   outset beside them. The chart `roles` stay behind: a live plate's
 *   window holds a component, never a chart.
 * - **Voices**, one `.folio-voice-<voice>` class each: the face, the size,
 *   the tracking (thousandths of an em, the file's `tracking_unit`), the
 *   case and the alignment, coloured by the voice's ink on the plate's
 *   paper.
 * - **Faces**, one `@font-face` per face a voice names, whose family is the
 *   face's own name and whose source is the woff2 of that name in
 *   `public/fonts/`, so the token file and the font map one to one.
 * - **Window, callout and leader measures**, as `--folio-window-*`,
 *   `--folio-callout-*` and `--folio-leader-*`: a window's corner radius,
 *   its padding round the drawing and the room between it, its caption
 *   and its statement, which a reflowing page keeps though it drops the
 *   grid's positions.
 * - **Not the grid's positions.** They are written for a 3600 × 2100
 *   sheet; the plate reflows and keeps only the folio's order.
 *
 * Every size is a sheet pixel times `--folio-scale`, which is
 * `PAGE_SCALE` unless a plate sets its own, so the sheet's proportions
 * hold at page size. The measures are registered with `@property` as
 * lengths, so each computes to pixels a script can read.
 *
 * `scripts/__tests__/generate-folio-plate-styles.test.ts` holds the file
 * equal to a fresh generation, so an edit to `folio.json` fails until the
 * sheet is regenerated:
 *
 *   bun run generate:folio-plate
 *
 * `--check` exits 1, writing nothing, when the committed sheet is stale.
 */

import fs from "fs";
import path from "path";

const TUGDECK = path.resolve(import.meta.dir, "..");

/** The folio's one token file, beside the renderer that draws sheets by it. */
export const FOLIO_TOKENS_PATH = path.join(TUGDECK, "crates/tuggraphics/src/folio.json");

/** The generated sheet the live plate imports. */
export const PLATE_STYLES_PATH = path.join(TUGDECK, "library-docs/live-plate/folio-plate.css");

/**
 * Page pixels per sheet pixel. A sheet is 3600 wide and a page column is
 * about a third of that, but a sheet is read from further away; half
 * keeps the smallest voice (the colophon's 18) at a readable 9 px.
 */
export const PAGE_SCALE = 0.5;

type Hex = string;

interface FolioPaper {
  inks: Record<string, Hex>;
  column_panel: { ink: string; outset: number };
}

interface FolioVoice {
  face: string;
  size: number;
  tracking: number;
  case: "upper" | "sentence" | "as-written";
  ink: string;
  align: "left" | "center" | "right";
}

export interface FolioTokens {
  papers: Record<string, FolioPaper>;
  grid: {
    window: { radius: number; pad: number; caption_dy: number; statement_dy: number };
    leader: { width: number; dot: number; ink: string; in_front: boolean };
    callout: { note_dy: number; spacing: number; standoff: number; gap: number };
  };
  voices: { tracking_unit: string } & Record<string, FolioVoice | string>;
}

/** The token file, parsed. */
export function readFolioTokens(file: string = FOLIO_TOKENS_PATH): FolioTokens {
  return JSON.parse(fs.readFileSync(file, "utf-8")) as FolioTokens;
}

/** The voices, by name, in the file's order — the `tracking_unit` key is not one. */
export function voicesOf(tokens: FolioTokens): [string, FolioVoice][] {
  return Object.entries(tokens.voices).filter((entry): entry is [string, FolioVoice] => typeof entry[1] === "object");
}

/** `text-transform` for a voice's case. */
export function textTransformFor(voiceCase: FolioVoice["case"]): string {
  switch (voiceCase) {
    case "upper":
      return "uppercase";
    case "sentence":
    case "as-written":
      return "none";
  }
}

/** A tracking in thousandths of an em, as an `em` letter-spacing. */
export function letterSpacingFor(tracking: number): string {
  if (tracking === 0) return "0";
  return `${tracking / 1000}em`;
}

/** A sheet length in page pixels, scaled by the plate's `--folio-scale`. */
function scaled(sheetPx: number): string {
  return `calc(${sheetPx}px * var(--folio-scale))`;
}

/** Fails loudly on a token the stylesheet cannot write, rather than writing a broken rule. */
function check(tokens: FolioTokens): void {
  if (tokens.voices.tracking_unit !== "em/1000") {
    throw new Error(`folio.json: tracking_unit is ${tokens.voices.tracking_unit}; the plate writes em/1000 only`);
  }
  for (const [paper, spec] of Object.entries(tokens.papers)) {
    if (!(spec.column_panel.ink in spec.inks)) {
      throw new Error(`folio.json: papers.${paper}.column_panel.ink names no ink: ${spec.column_panel.ink}`);
    }
    if (!(tokens.grid.leader.ink in spec.inks)) {
      throw new Error(`folio.json: grid.leader.ink names no ink on ${paper}: ${tokens.grid.leader.ink}`);
    }
    for (const [voice, v] of voicesOf(tokens)) {
      if (!(v.ink in spec.inks)) throw new Error(`folio.json: voices.${voice}.ink names no ink on ${paper}: ${v.ink}`);
    }
  }
}

/** The stylesheet, as the file holds it. */
export function renderPlateStyles(tokens: FolioTokens = readFolioTokens()): string {
  check(tokens);
  const voices = voicesOf(tokens);
  const lines: string[] = [];
  const out = (line = "") => lines.push(line);

  out("/* folio-plate.css — GENERATED by tugdeck/scripts/generate-folio-plate-styles.ts");
  out(" * from tugdeck/crates/tuggraphics/src/folio.json. Do not edit by hand:");
  out(" * run `bun run generate:folio-plate` in tugdeck/. A test fails while this");
  out(" * file is not a fresh generation. */");
  out();

  const faces = [...new Set(voices.map(([, v]) => v.face))];
  for (const face of faces) {
    out("@font-face {");
    out(`  font-family: "${face}";`);
    out(`  src: url("/fonts/${face}.woff2") format("woff2");`);
    out("  font-display: block;");
    out("}");
    out();
  }

  const { window: win, leader, callout } = tokens.grid;
  const measures: [string, number][] = [
    ["window-radius", win.radius],
    ["window-pad", win.pad],
    ["window-caption-dy", win.caption_dy],
    ["window-statement-dy", win.statement_dy],
    ["leader-width", leader.width],
    ["leader-dot", leader.dot],
    ["callout-note-dy", callout.note_dy],
    ["callout-spacing", callout.spacing],
    ["callout-standoff", callout.standoff],
    ["callout-gap", callout.gap],
  ];

  // Registered, so a measure computes to a length a script can read in
  // pixels: the callout layout places words and leaders by them.
  out("@property --folio-scale {");
  out('  syntax: "<number>";');
  out("  inherits: true;");
  out(`  initial-value: ${PAGE_SCALE};`);
  out("}");
  for (const name of [...measures.map(([m]) => m), "column-panel-outset"]) {
    out();
    out(`@property --folio-${name} {`);
    out('  syntax: "<length>";');
    out("  inherits: true;");
    out("  initial-value: 0px;");
    out("}");
  }
  out();

  out(".folio-plate {");
  out(`  --folio-scale: ${PAGE_SCALE};`);
  for (const [name, sheetPx] of measures) out(`  --folio-${name}: ${scaled(sheetPx)};`);
  out("}");

  for (const [paper, spec] of Object.entries(tokens.papers)) {
    out();
    out(`.folio-plate[data-paper="${paper}"] {`);
    for (const [ink, hex] of Object.entries(spec.inks)) out(`  --folio-ink-${ink}: ${hex};`);
    out(`  --folio-column-panel: var(--folio-ink-${spec.column_panel.ink});`);
    out(`  --folio-column-panel-outset: ${scaled(spec.column_panel.outset)};`);
    out(`  --folio-leader-ink: var(--folio-ink-${leader.ink});`);
    out("}");
  }

  for (const [voice, v] of voices) {
    out();
    out(`.folio-plate .folio-voice-${voice} {`);
    out(`  font-family: "${v.face}";`);
    out("  font-weight: normal;");
    out("  font-style: normal;");
    out(`  font-size: ${scaled(v.size)};`);
    out(`  letter-spacing: ${letterSpacingFor(v.tracking)};`);
    out(`  text-transform: ${textTransformFor(v.case)};`);
    out(`  text-align: ${v.align};`);
    out(`  color: var(--folio-ink-${v.ink});`);
    out("}");
  }

  return `${lines.join("\n")}\n`;
}

if (import.meta.main) {
  const fresh = renderPlateStyles();
  const committed = fs.existsSync(PLATE_STYLES_PATH) ? fs.readFileSync(PLATE_STYLES_PATH, "utf-8") : null;
  if (process.argv.includes("--check")) {
    if (committed !== fresh) {
      console.error(`${path.relative(TUGDECK, PLATE_STYLES_PATH)} is stale; run \`bun run generate:folio-plate\``);
      process.exit(1);
    }
    console.log(`${path.relative(TUGDECK, PLATE_STYLES_PATH)} is current`);
  } else if (committed === fresh) {
    console.log(`${path.relative(TUGDECK, PLATE_STYLES_PATH)} unchanged`);
  } else {
    fs.mkdirSync(path.dirname(PLATE_STYLES_PATH), { recursive: true });
    fs.writeFileSync(PLATE_STYLES_PATH, fresh);
    console.log(`wrote ${path.relative(TUGDECK, PLATE_STYLES_PATH)}`);
  }
}
