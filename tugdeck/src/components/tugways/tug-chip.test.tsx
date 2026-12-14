/**
 * `TugChip` names one staged thing, and carries a remove button only when it
 * has a `removeAction` to dispatch.
 *
 * A plain chip's root and label are its whole contract, so they are read from
 * static markup, with no DOM faked. A removable chip's button is a
 * `TugIconButton`, which reads the document as it renders, so its presence
 * and accessible name are held in the running app by the drawn-primitives
 * app-test instead.
 */

import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { TugChip } from "./tug-chip";

describe("TugChip", () => {
  test("a plain chip is its label and nothing to press", () => {
    const html = renderToStaticMarkup(<TugChip>notes.md</TugChip>);
    expect(html).toContain('data-slot="tug-chip"');
    expect(html).toContain('<span class="tug-chip-label">notes.md</span>');
    expect(html).not.toContain("<button");
  });

  test("a caller's class joins the chip's own", () => {
    const html = renderToStaticMarkup(<TugChip className="extra">x</TugChip>);
    expect(html).toContain('class="tug-chip extra"');
  });
});
