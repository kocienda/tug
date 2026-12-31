/**
 * Which of a line's characters name a file behind the row.
 */

import { describe, expect, test } from "bun:test";

import { fileMentions } from "../file-mentions";

const at = (path: string) => ({ path });
/** Each name found, and the path it names. */
const found = (line: string, ...paths: string[]): [string, string][] => {
  const runs = fileMentions(line, paths.map(at));
  expect(runs.map((run) => run.text).join("")).toBe(line);
  return runs.flatMap(({ text, file }) => (file === undefined ? [] : [[text, file.path] as [string, string]]));
};

describe("the files a line names", () => {
  test("are found by name, and the count of the rest is not one", () => {
    expect(found("a.css, a.tsx and 5 more", "/w/a.css", "/w/a.tsx", "/w/more.ts")).toEqual([
      ["a.css", "/w/a.css"],
      ["a.tsx", "/w/a.tsx"],
    ]);
  });

  test("are found in written prose, at the end of a sentence as well", () => {
    expect(found("Moved the wave out of now-line.ts.", "/w/now-line.ts")).toEqual([["now-line.ts", "/w/now-line.ts"]]);
  });

  test("of one name are told apart by their directories, and by the name alone are neither", () => {
    const paths = ["/w/one/index.ts", "/w/two/index.ts"];
    expect(found("one/index.ts and two/index.ts", ...paths)).toEqual([
      ["one/index.ts", paths[0]],
      ["two/index.ts", paths[1]],
    ]);
    expect(found("Fixed index.ts", ...paths)).toEqual([]);
  });

  test("are whole names", () => {
    expect(found("my-a.ts, a.tsx, a.ts.bak and other/a.ts", "/w/a.ts")).toEqual([]);
    expect(found("Next (app).ts and x", "/w/Next (app).ts")).toEqual([["Next (app).ts", "/w/Next (app).ts"]]);
  });

  test("are none for a row with no files", () => {
    expect(found("Tests green")).toEqual([]);
  });
});
