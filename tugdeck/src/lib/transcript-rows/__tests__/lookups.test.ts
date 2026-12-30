/**
 * What a call that only looked went to look at.
 */

import { describe, expect, test } from "bun:test";

import { checkName } from "../call-kind";
import { lookupsOf } from "../lookups";
import { bash, tool } from "./recorded-turns";

/** What a shell command looked at, as `act of` pairs. */
const looked = (command: string): string[] =>
  lookupsOf(bash("b", command)).map(({ act, of }) => (of === undefined ? act : `${act} ${of}`));

describe("what a call looked at", () => {
  test("a tool says it in its input", () => {
    const of = (name: string, input: unknown) => lookupsOf(tool("t", name, input));
    expect(of("Read", { file_path: "/w/a.ts" })).toEqual([{ act: "read", of: "/w/a.ts" }]);
    expect(of("Grep", { pattern: "foo", path: "/w" })).toEqual([{ act: "search", of: "foo" }]);
    expect(of("Glob", { pattern: "**/*.ts" })).toEqual([{ act: "search", of: "**/*.ts" }]);
    expect(of("WebSearch", { query: "bun" })).toEqual([{ act: "search", of: "bun" }]);
    expect(of("LS", { path: "/w/src" })).toEqual([{ act: "list", of: "/w/src" }]);
    expect(of("WebFetch", { url: "https://example.com" })).toEqual([{ act: "fetch", of: "https://example.com" }]);
    expect(of("Read", {})).toEqual([]);
  });

  test("a shell command names the files it prints, past its options and its script", () => {
    expect(looked("cat a.ts b.ts")).toEqual(["read a.ts", "read b.ts"]);
    expect(looked("cd /w && head -n 20 a.ts; tail -5 b.ts")).toEqual(["read a.ts", "read b.ts"]);
    expect(looked("sed -n '1,40p' src/a.ts | grep foo")).toEqual(["read src/a.ts"]);
    expect(looked("awk -F : '{print $1}' a.txt")).toEqual(["read a.txt"]);
  });

  test("a shell search is said by its pattern when that stands alone", () => {
    expect(looked("grep -rn -A 3 'foo bar' src")).toEqual(["search foo bar"]);
    expect(looked("rg foo | head -3")).toEqual(["search foo"]);
    expect(looked("git grep foo")).toEqual(["search foo"]);
    expect(looked("grep -e foo -e bar src")).toEqual(["search"]);
  });

  test("a listing names its place when there is one to name", () => {
    expect(looked("ls -la src/lib")).toEqual(["list src/lib"]);
    expect(looked("find tests -name '*.ts'")).toEqual(["list tests"]);
    expect(looked("ls")).toEqual(["list"]);
    expect(looked("find . -name a")).toEqual(["list"]);
    expect(looked("rg --files src")).toEqual(["list src"]);
  });

  test("anything else is a command that ran, and never a file nobody named", () => {
    expect(looked("git log -3\necho done")).toEqual(["run git log -3"]);
    expect(looked("cat src/*.ts")).toEqual(["run cat src/*.ts"]);
    expect(looked('cat "$F"')).toEqual(['run cat "$F"']);
    expect(looked("git status; cat a.ts")).toEqual(["read a.ts"]);
  });
});

describe("what a check is called", () => {
  const named = (command: string): string => checkName(command.split(" "));

  test("by the word that says what it checks", () => {
    for (const command of ["bun test src/build", "cargo nextest run -p lint", "just app-test at1.ts", "npx vitest"]) {
      expect(named(command)).toBe("tests");
    }
    for (const command of ["bunx tsc --noEmit", "npx tsc@latest", "cargo check", "bun run typecheck"]) {
      expect(named(command)).toBe("type check");
    }
    for (const command of ["cargo clippy", "bunx eslint tests", "just test-shape-lint"]) expect(named(command)).toBe("lint");
    for (const command of ["cargo build", "just app-test-build", "vite build", "make -C test build"]) {
      expect(named(command)).toBe("build");
    }
    expect(named("cargo fmt --check")).toBe("format check");
    expect(named("xcodebuild test")).toBe("tests");
    expect(named("xcodebuild -quiet")).toBe("build");
  });

  test("and as checks when none does", () => {
    expect(named("just ci")).toBe("checks");
    expect(named("tugtool arc verify x")).toBe("checks");
  });
});
