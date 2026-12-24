/**
 * Which async rows a combo box offers while the answer in hand is to an
 * earlier query. Enter accepts the highlighted row, so a row that does not
 * complete the text in the field must not be there to accept.
 */

import { describe, expect, test } from "bun:test";

import { answerFor } from "../tug-combo-box";

const answer = {
  query: "~/co",
  items: [
    { value: "~/code/", label: "code/" },
    { value: "~/Cooking/", label: "Cooking/" },
  ],
};

const offered = (value: string): string[] => answerFor(answer, value).map((item) => item.value);

describe("answerFor", () => {
  test("offers the whole answer to the query it answered", () => {
    expect(offered("~/co")).toEqual(["~/code/", "~/Cooking/"]);
  });

  test("narrows an earlier answer to the rows that complete the text now", () => {
    expect(offered("~/cod")).toEqual(["~/code/"]);
    expect(offered("~/COO")).toEqual(["~/Cooking/"]);
  });

  test("offers nothing from an answer to unrelated text", () => {
    expect(offered("/tmp/fresh")).toEqual([]);
  });
});
