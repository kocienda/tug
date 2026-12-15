import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";

import type { ModuleMap } from "../../library-docs/export/showcase-plugins";
import {
  checkMarker,
  checkSite,
  type ExportDeps,
  exportRecord,
  isolationErrors,
  MARKER,
  pageWeights,
  replaceOwned,
  resolveSite,
  run,
} from "../library-docs-export";

const REPO = path.resolve(import.meta.dir, "../../..");

const temps: string[] = [];
function temp(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "lde-test-"));
  temps.push(dir);
  return dir;
}
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

function write(file: string, text: string | Uint8Array): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** A directory that passes `checkSite`. */
function site(): string {
  const dir = temp();
  mkdirSync(path.join(dir, ".git"));
  write(path.join(dir, "astro.config.mjs"), "export default {};\n");
  write(path.join(dir, "package.json"), `${JSON.stringify({ name: "tugtool-site" })}\n`);
  write(path.join(dir, "src/pages/index.astro"), "<h1>site</h1>\n");
  return dir;
}

/** Every file under `dir`, relative, with its bytes, so two readings can be compared. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(dir, p)] = readFileSync(p, "base64");
    }
  };
  walk(dir);
  return out;
}

describe("resolveSite", () => {
  test("no argument is the base checkout's sibling tug-site, from the common dir", () => {
    expect(resolveSite(undefined, "/anywhere", "/work/tug/.git")).toBe("/work/tug-site");
    expect(resolveSite("", "/anywhere", "/work/tug/.git")).toBe("/work/tug-site");
  });
  test("a relative argument is resolved against the invocation directory", () => {
    expect(resolveSite("../site", "/work/tug/.tug/worktrees/x", "/work/tug/.git")).toBe("/work/tug/.tug/worktrees/site");
  });
  test("an absolute argument is kept", () => {
    expect(resolveSite("/elsewhere/site", "/anywhere", "/work/tug/.git")).toBe("/elsewhere/site");
  });
});

describe("checkSite", () => {
  test("a tug-site checkout passes", () => {
    expect(checkSite(site())).toEqual([]);
  });
  test("each missing piece is named", () => {
    const dir = temp();
    expect(checkSite(dir)).toEqual(["no .git", "no astro.config.mjs", "no package.json"]);
    write(path.join(dir, "package.json"), `${JSON.stringify({ name: "other" })}\n`);
    expect(checkSite(dir)).toContain("package.json is not named tugtool-site (it is other)");
  });
  test("a path that is not there is named", () => {
    expect(checkSite(path.join(temp(), "nope"))).toEqual(["the directory does not exist"]);
  });
});

describe("isolationErrors", () => {
  const A = "/r/tugdeck/src/components/tugways/cards/gallery-a.tsx";
  const B = "/r/tugdeck/src/components/tugways/cards/gallery-b.tsx";
  const REG = "/r/tugdeck/src/components/tugways/cards/gallery-registrations.tsx";
  const map = (entry: string[], a: string[], b: string[]): ModuleMap => ({
    entry: { modules: entry, files: [] },
    pages: { a: { modules: a, files: [] }, b: { modules: b, files: [] } },
  });

  test("a clean map passes", () => {
    expect(isolationErrors(map(["/r/shared.ts"], [A], [B]), { a: A, b: B })).toEqual([]);
  });
  test("a page whose closure holds another page's gallery module fails, naming both", () => {
    const errors = isolationErrors(map([], [A, B], [B]), { a: A, b: B });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("a: loads b's gallery module");
    expect(errors[0]).toContain("gallery-b.tsx");
  });
  test("a page whose closure lacks its own gallery module fails", () => {
    expect(isolationErrors(map([], [], [B]), { a: A, b: B })).toEqual([
      "a: its chunk does not carry its own gallery module tugdeck/src/components/tugways/cards/gallery-a.tsx",
    ]);
  });
  test("an entry closure holding the registrations fails every page", () => {
    const errors = isolationErrors(map([REG], [A], [B]), { a: A, b: B });
    expect(errors.filter((e) => e.includes("gallery registrations"))).toHaveLength(2);
  });
  test("a page with no chunk fails", () => {
    expect(isolationErrors(map([], [A], [B]), { a: A, b: B, c: null })).toEqual(["c: the build made no chunk for it"]);
  });
  test("a still page holds no gallery module and needs none", () => {
    const m: ModuleMap = { entry: { modules: [], files: [] }, pages: { s: { modules: [], files: [] } } };
    expect(isolationErrors(m, { s: null })).toEqual([]);
  });
});

describe("pageWeights", () => {
  test("a file in both closures counts as shared only", () => {
    const dist = temp();
    write(path.join(dist, "assets/shared.js"), "s".repeat(100));
    write(path.join(dist, "plates/a-12345678.js"), "a".repeat(40));
    const m: ModuleMap = {
      entry: { modules: [], files: ["assets/shared.js"] },
      pages: { a: { modules: [], files: ["assets/shared.js", "plates/a-12345678.js"] } },
    };
    const w = pageWeights(dist, m);
    expect(w.shared.raw).toBe(100);
    expect(w.pages.a!.raw).toBe(40);
    expect(w.shared.gz).toBeGreaterThan(0);
    expect(w.pages.a!.gz).toBeGreaterThan(0);
  });
});

describe("checkMarker and replaceOwned", () => {
  test("an absent directory may be written", () => {
    expect(checkMarker(path.join(temp(), "showcase"))).toBeNull();
  });
  test("an unmarked existing directory is refused and left intact", () => {
    const dir = path.join(temp(), "showcase");
    write(path.join(dir, "README.md"), "# hand-made\n");
    write(path.join(dir, "keep.txt"), "mine\n");
    expect(checkMarker(dir)).toContain("was not written by the export");
    expect(readFileSync(path.join(dir, "keep.txt"), "utf8")).toBe("mine\n");
  });
  test("a directory with no README is refused", () => {
    const dir = path.join(temp(), "showcase");
    write(path.join(dir, "x.txt"), "x\n");
    expect(checkMarker(dir)).not.toBeNull();
  });
  test("a marked directory is replaced whole", () => {
    const dir = path.join(temp(), "showcase");
    write(path.join(dir, "README.md"), `${MARKER}\nold\n`);
    write(path.join(dir, "only-old.txt"), "old\n");
    expect(checkMarker(dir)).toBeNull();
    replaceOwned(dir, (staging) => {
      write(path.join(staging, "README.md"), `${MARKER}\nnew\n`);
      write(path.join(staging, "only-new.txt"), "new\n");
    });
    expect(existsSync(path.join(dir, "only-old.txt"))).toBe(false);
    expect(readFileSync(path.join(dir, "only-new.txt"), "utf8")).toBe("new\n");
    expect(existsSync(path.join(path.dirname(dir), ".showcase.incoming"))).toBe(false);
  });
  test("a leftover staging directory is cleared before filling", () => {
    const parent = temp();
    const dir = path.join(parent, "showcase");
    write(path.join(parent, ".showcase.incoming/stale.txt"), "stale\n");
    replaceOwned(dir, (staging) => write(path.join(staging, "fresh.txt"), "fresh\n"));
    expect(readdirSync(dir)).toEqual(["fresh.txt"]);
  });
});

describe("exportRecord", () => {
  test("gives the record's shape with sorted pages", () => {
    const record = exportRecord("a".repeat(40), true, new Date("2026-12-15T18:04:11.000Z"), [
      { id: "tug-switch", component: "TugSwitch" },
      { id: "tug-badge", component: "TugBadge" },
    ]);
    expect(record).toEqual({
      tugshowcase: 1,
      commit: "a".repeat(40),
      dirty: true,
      exported: "2026-12-15T18:04:11.000Z",
      base: "/tug/showcase/",
      pages: [
        { id: "tug-badge", component: "TugBadge" },
        { id: "tug-switch", component: "TugSwitch" },
      ],
    });
  });
});

describe("run", () => {
  function deps(over: Partial<ExportDeps>, out: { log: string[]; error: string[]; reported: number[] }): ExportDeps {
    return {
      cwd: "/",
      gate: () => true,
      build: () => true,
      git: (args) => {
        if (args[0] === "rev-parse" && args[1] === "HEAD") return `${"b".repeat(40)}\n`;
        if (args[0] === "rev-parse" && args.includes("--git-common-dir")) return "/work/tug/.git\n";
        if (args[0] === "status") return "";
        throw new Error(`unexpected git ${args.join(" ")}`);
      },
      report: (n) => out.reported.push(n),
      now: () => new Date("2026-12-15T00:00:00.000Z"),
      log: (line) => out.log.push(line),
      error: (line) => out.error.push(line),
      ...over,
    };
  }

  test("a red gate refuses, says so, and leaves the site byte-identical", () => {
    const dir = site();
    const before = snapshot(dir);
    const out = { log: [] as string[], error: [] as string[], reported: [] as number[] };
    let built = false;
    const status = run(REPO, [dir], deps({ gate: () => false, build: () => (built = true) }, out));
    expect(status).toBe(1);
    expect(built).toBe(false);
    expect(out.error).toContain("library-docs-export: refused, the library-docs gate is red; nothing was written");
    expect(snapshot(dir)).toEqual(before);
    expect(out.reported.at(-1)).toBe(5);
  });

  test("a failed build refuses and leaves the site byte-identical", () => {
    const dir = site();
    const before = snapshot(dir);
    const out = { log: [] as string[], error: [] as string[], reported: [] as number[] };
    const status = run(REPO, [dir], deps({ build: () => false }, out));
    expect(status).toBe(1);
    expect(out.error).toContain("library-docs-export: refused, the showcase build failed; nothing was written");
    expect(snapshot(dir)).toEqual(before);
  });

  test("a directory that is not the site is refused before the gate runs", () => {
    const dir = temp();
    const out = { log: [] as string[], error: [] as string[], reported: [] as number[] };
    let gated = false;
    const status = run(REPO, [dir], deps({ gate: () => (gated = true) }, out));
    expect(status).toBe(1);
    expect(gated).toBe(false);
    expect(out.error[0]).toContain("is not a tug-site checkout (no .git, no astro.config.mjs, no package.json)");
  });

  test("a relative site argument is read from the invocation directory", () => {
    const dir = site();
    const out = { log: [] as string[], error: [] as string[], reported: [] as number[] };
    // The gate refuses, so nothing past the site check runs; reaching it proves the site resolved.
    const status = run(REPO, [path.basename(dir)], deps({ cwd: path.dirname(dir), gate: () => false }, out));
    expect(status).toBe(1);
    expect(out.error.join("\n")).toContain("the library-docs gate is red");
  });
});
