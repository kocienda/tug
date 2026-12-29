/**
 * Which surfaces draw their session atoms at the taller register.
 *
 * An atom is 26px tall where it stands alone, as the whole value of a labeled
 * row, and 22px everywhere else. The host publishes that and no atom takes a
 * size. A second row was tried once and retired, because any call site could
 * ask for it and one session came to stand at two heights in sibling surfaces
 * with nothing to notice. So the hosts are named here, all of them: adding one
 * is a decision about a surface, made in this list.
 */

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const SRC = join(import.meta.dir, "..", "..");

/** The product's own sources: no tests, no mockups, no gallery page. */
const PRODUCT = readdirSync(SRC, { recursive: true, encoding: "utf8" })
  .filter((path) => /\.(tsx?|css)$/.test(path))
  .filter((path) => !/(^|\/)(__tests__|mockups)\//.test(path) && !/(^|\/)gallery-[^/]*$/.test(path))
  .map((path) => ({ path: relative(SRC, join(SRC, path)), text: readFileSync(join(SRC, path), "utf8") }));

const holding = (pattern: RegExp): string[] =>
  PRODUCT.filter(({ text }) => pattern.test(text))
    .map(({ path }) => path)
    .sort();

describe("the taller atom", () => {
  test("is published by exactly two hosts", () => {
    expect(holding(/atomRegister\w*\(\s*["'`]alone["'`]/)).toEqual([
      // The Session fact of an opened arc, in the Cycles & Arcs card.
      "components/arcs/cycles-card-detail.tsx",
      // The ATOM row of the masthead's popover.
      "components/tugways/cards/session-masthead.tsx",
    ]);
  });

  test("is published once by each", () => {
    for (const { text } of PRODUCT) {
      expect(text.match(/atomRegister\w*\(\s*["'`]alone["'`]/g)?.length ?? 0).toBeLessThanOrEqual(1);
    }
  });

  // The way round the list above: a surface setting the height itself.
  test("no stylesheet or component sets an atom's height or its dot by hand", () => {
    expect(holding(/["'`]?--tugx-atom-(height|session-dot-size|session-dot-reach)["'`]?\s*(as string)?\]?\s*:/)).toEqual([
      "lib/atom-register.ts",
    ]);
  });
});
