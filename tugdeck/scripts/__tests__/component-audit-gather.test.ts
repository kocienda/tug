/**
 * The audit's gathering, run over a fixture tree on disk.
 *
 * The checks are tested on hand-built inputs elsewhere; this runs the walk
 * that feeds them, so a stylesheet directory the walk skips, a file type it
 * does not read, or a cover it does not resolve shows up here rather than as
 * a hole nobody sees.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";

import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { type Gathered, gather } from "../component-audit-gather";

const TW = "tugdeck/src/components/tugways";

const FILES: Record<string, string> = {
  [`${TW}/tug-thing.tsx`]: [
    "/** TugThing: a fixture primitive. */",
    'import "./tug-thing.css";',
    "export function TugThing() {",
    '  return <div data-slot="tug-thing" className="tug-thing" />;',
    "}",
  ].join("\n"),
  [`${TW}/tug-thing.css`]: ".tug-thing { color: var(--tug7-ink); }\n",
  [`${TW}/tug-quiet.tsx`]: [
    "/** TugQuiet: a fixture primitive no test reaches. */",
    "export function TugQuiet() {",
    '  return <div data-slot="tug-quiet" />;',
    "}",
  ].join("\n"),
  // A control made in a `.ts` feature module.
  "tugdeck/src/features/make.ts": 'export const b = document.createElement("button");\n',
  // A deck-wide stylesheet that reaches the primitive by its slot.
  "tugdeck/styles/deck.css": '.deck-frame [data-slot="tug-thing"] { margin: 0; }\n',
  // A theme, which the walk does not read.
  "tugdeck/styles/themes/ironclad.css": '.deck-frame [data-slot="tug-thing"] { padding: 0; }\n',
  // One test that reaches the primitive it covers, one that only says so.
  "tests/app-test/at0001-thing.test.ts": [
    "/**",
    ` * @covers ${TW}/tug-thing.tsx`,
    " */",
    'const THING = \'[data-slot="tug-thing"]\';',
  ].join("\n"),
  "tests/app-test/at0002-quiet.test.ts": ["/**", ` * @covers ${TW}/tug-quiet.tsx`, " */", "const X = 1;"].join("\n"),
};

let root = "";
let gathered: Gathered;

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), "tug-audit-gather-"));
  for (const [file, source] of Object.entries(FILES)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), source);
  }
  gathered = gather(root, new Set([`${TW}/tug-thing.tsx`, `${TW}/tug-quiet.tsx`]));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("the audit's gathering", () => {
  test("reads the deck's global stylesheets and not its themes", () => {
    const sheets = gathered.stylesheets.map((s) => s.path);
    expect(sheets).toContain("tugdeck/styles/deck.css");
    expect(sheets).not.toContain("tugdeck/styles/themes/ironclad.css");
  });

  test("finds a slot-selector reach in a global stylesheet", () => {
    const site = gathered.reach.find((s) => s.file === "tugdeck/styles/deck.css");
    expect(site?.targets).toContain("tug-thing");
    expect(site?.kind).not.toBe("own");
  });

  test("finds a control made in a .ts file", () => {
    expect(gathered.violations.filter((v) => v.rule === "U01").map((v) => v.path)).toEqual(["tugdeck/src/features/make.ts"]);
  });

  test("holds a cover the test reaches and drops one it only declares", () => {
    expect(gathered.covered.has(`${TW}/tug-thing.tsx`)).toBe(true);
    expect(gathered.covered.has(`${TW}/tug-quiet.tsx`)).toBe(false);
  });
});
