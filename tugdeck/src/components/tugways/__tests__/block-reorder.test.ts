/**
 * block-reorder.test.ts — `moveInArray`, the arithmetic under every drag.
 *
 * The hook itself is DOM and pointer work that belongs to an app-test; this
 * is the one part of it that is a pure function of two indices, and it is
 * where an off-by-one in a reorder actually lives. It moved here with the
 * function when the rail's section registry — which used to hold it, back
 * when reordering the rail's bands was the reorder the deck had — was
 * deleted. Beside it, `pressArmsCarry`, the rule for which press may arm one.
 */

import { afterAll, describe, expect, it } from "bun:test";

import { moveInArray, pressArmsCarry, type BlockReorderHandle } from "@/components/tugways/block-reorder";
import { installJsdom } from "../../../__tests__/jsdom-deck";

const substrate = installJsdom();
afterAll(() => substrate.restore());

describe("block-reorder — moveInArray", () => {
  it("moves an item down", () => {
    expect(moveInArray(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
  });
  it("moves an item up", () => {
    expect(moveInArray(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
  });
  it("clamps an out-of-range target", () => {
    expect(moveInArray(["a", "b", "c"], 0, 99)).toEqual(["b", "c", "a"]);
  });
  it("does not mutate the input", () => {
    const input = ["a", "b", "c"];
    moveInArray(input, 0, 2);
    expect(input).toEqual(["a", "b", "c"]);
  });
});

describe("block-reorder — pressArmsCarry", () => {
  // A section with a header and a body, and a nested section inside the
  // body, as the Cycles & Arcs card draws them.
  const build = (): HTMLElement => {
    const root = document.createElement("div");
    root.className = "list";
    root.innerHTML = `
      <div class="item" data-moves data-key="a">
        <h3 class="header"><button class="trigger"><span class="words">A</span></button><span class="name">a</span><button class="menu">⋯</button></h3>
        <div class="content"><span class="body">body</span>
          <div class="item" data-key="nested"><h3 class="header"><button class="trigger">N</button></h3></div>
        </div>
      </div>`;
    document.body.appendChild(root);
    return root;
  };
  const selector = ".list > .item[data-moves]";
  const handle: BlockReorderHandle = { selector: `${selector} > .header`, surface: ".trigger" };

  it("arms anywhere off a control when no handle is named", () => {
    const root = build();
    const block = root.querySelector(".item")!;
    expect(pressArmsCarry(root.querySelector(".body"), block, selector, undefined)).toBe(true);
    expect(pressArmsCarry(root.querySelector(".words"), block, selector, undefined)).toBe(false);
    root.remove();
  });

  it("with a handle, arms on the header and its trigger, never in the body", () => {
    const root = build();
    const block = root.querySelector(".item")!;
    expect(pressArmsCarry(root.querySelector(".words"), block, selector, handle)).toBe(true);
    expect(pressArmsCarry(root.querySelector(".name"), block, selector, handle)).toBe(true);
    expect(pressArmsCarry(root.querySelector(".body"), block, selector, handle)).toBe(false);
    root.remove();
  });

  it("with a handle, a header's other controls stay their own", () => {
    const root = build();
    const block = root.querySelector(".item")!;
    expect(pressArmsCarry(root.querySelector(".menu"), block, selector, handle)).toBe(false);
    root.remove();
  });

  it("a nested section's header does not carry the section around it", () => {
    const root = build();
    const block = root.querySelector(".item")!;
    expect(pressArmsCarry(root.querySelector(".item .item .trigger"), block, selector, handle)).toBe(false);
    root.remove();
  });
});
