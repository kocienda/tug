import { describe, expect, test } from "bun:test";

import { imageFigureWidth } from "@/lib/markdown/enhance-img";

describe("imageFigureWidth", () => {
  test("one image asks for its own width", () => {
    expect(imageFigureWidth([[1000]])).toBe("max(1000px + 0ch)");
  });

  test("images on one line ask for their sum and the spaces between them", () => {
    expect(imageFigureWidth([[400, 300, 200]])).toBe("max(900px + 2ch)");
  });

  test("images on several lines ask for the widest line", () => {
    expect(imageFigureWidth([[400, 300], [900]])).toBe("max(700px + 1ch, 900px + 0ch)");
  });

  test("an image that has not loaded asks for nothing", () => {
    expect(imageFigureWidth([[0, 300]])).toBe("max(300px + 0ch)");
    expect(imageFigureWidth([[0]])).toBe("max(0px + 0ch)");
  });
});
