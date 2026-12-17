/**
 * A backticked image or PDF path gets an empty host for its chip at the end
 * of its code, and keeps its words; a host whose code stops naming one goes.
 *
 * @covers tugdeck/src/components/tugways/cards/file-tip-portals.tsx
 */

import { afterAll, describe, expect, test } from "bun:test";

import { installJsdom } from "../../../../__tests__/jsdom-deck";
import { CHIP_HOST_ATTRIBUTE, placeChipHosts } from "../file-tip-portals";
import { WRAPPED_ATTRIBUTE } from "@/lib/annotator/wrap-matches";

const substrate = installJsdom();
afterAll(() => substrate.restore());

function paragraph(html: string): HTMLElement {
  const p = document.createElement("p");
  p.innerHTML = html;
  return p;
}

const hostsIn = (root: HTMLElement): HTMLElement[] =>
  Array.from(root.querySelectorAll<HTMLElement>(`[${CHIP_HOST_ATTRIBUTE}]`));

describe("placeChipHosts", () => {
  test("an image or PDF code path gets one host and keeps its words; other files get none", () => {
    const root = paragraph(
      '<code data-tug-annotation="file-path" data-path="/p/chart.png">chart.png</code> ' +
        '<code data-tug-annotation="file-path" data-path="/p/report.pdf">report.pdf</code> ' +
        '<code data-tug-annotation="file-path" data-path="/p/notes.md">notes.md</code>',
    );
    placeChipHosts(root);
    placeChipHosts(root);
    const hosts = hostsIn(root);
    expect(hosts.map((host) => host.getAttribute("data-path"))).toEqual(["/p/chart.png", "/p/report.pdf"]);
    expect(hosts.every((host) => host.parentElement?.tagName === "CODE")).toBe(true);
    expect(root.querySelector('[data-path="/p/chart.png"]')?.textContent).toBe("chart.png");
  });

  test("a wrapped run is the file tip's, and gets no host", () => {
    const root = paragraph(
      `<span ${WRAPPED_ATTRIBUTE}="" data-tug-annotation="file-path" data-path="/p/chart.png">chart.png</span>`,
    );
    placeChipHosts(root);
    expect(hostsIn(root)).toHaveLength(0);
  });

  test("a code that stops naming an image loses its host", () => {
    const root = paragraph('<code data-tug-annotation="file-path" data-path="/p/chart.png">chart.png</code>');
    placeChipHosts(root);
    expect(hostsIn(root)).toHaveLength(1);
    const code = root.querySelector("code") as HTMLElement;
    code.removeAttribute("data-tug-annotation");
    placeChipHosts(root);
    expect(hostsIn(root)).toHaveLength(0);
    expect(code.textContent).toBe("chart.png");
  });
});
