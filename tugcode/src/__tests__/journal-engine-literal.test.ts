/**
 * The ban that keeps `jsonlPathFor` asked with the session's own engine: no
 * production source passes it a literal engine name. The twin of
 * `no_literal_engines_outside_the_door` in `tugcore::transcript_source`.
 *
 * A reader that holds a session passes that session's engine (`this.engine`,
 * or `host.engine()` from the rewind and replay hosts). A literal reads every
 * history as that engine's, which is the one mistake the door cannot see.
 * Unit tests are exempt: a fixture states which engine wrote it.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const SRC = resolve(import.meta.dir, "..");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name === "__tests__" || name === "node_modules") continue;
      out.push(...sourceFiles(path));
    } else if (/\.tsx?$/.test(name)) {
      out.push(path);
    }
  }
  return out;
}

/**
 * Each `jsonlPathFor(` call in `text` whose first argument is a string
 * literal, as the argument's text. A call may wrap, so the argument is read
 * up to its comma across lines.
 */
function literalEngineCalls(text: string): string[] {
  const out: string[] = [];
  const call = /\bjsonlPathFor\(\s*([^,)]*)/g;
  for (const match of text.matchAll(call)) {
    const arg = match[1].trim();
    if (/^["'`]/.test(arg)) out.push(arg);
  }
  return out;
}

describe("jsonlPathFor is asked with the session's engine", () => {
  test("the matcher sees a planted literal", () => {
    expect(literalEngineCalls('jsonlPathFor("claude", home, dir, id)')).toEqual(['"claude"']);
    expect(literalEngineCalls("jsonlPathFor(\n  'claude',\n  home, dir, id)")).toEqual(["'claude'"]);
    expect(literalEngineCalls("jsonlPathFor(this.engine, home, dir, id)")).toEqual([]);
    expect(literalEngineCalls("jsonlPathFor(\n  this.host.engine(),\n  home)")).toEqual([]);
    expect(literalEngineCalls("export function jsonlPathFor(\n  engine: EngineName,")).toEqual([]);
  });

  test("no production source passes a literal engine", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(SRC)) {
      for (const arg of literalEngineCalls(readFileSync(file, "utf-8"))) {
        offenders.push(`${relative(SRC, file)}: jsonlPathFor(${arg}, …)`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
