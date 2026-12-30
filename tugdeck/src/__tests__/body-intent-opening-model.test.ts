/**
 * body-intent-opening-model.test.ts — a `fresh` body intent carries the text
 * its card opens holding, and nothing that would run it.
 *
 * Open in New Session stashes `{ name, args }` or a plain prompt and hands
 * the spawn to the card's body. The card leaves the text unsent and the user
 * picks the model in it, so a `model` or a `seed` from an older payload is
 * not carried: neither means anything any more.
 */

import { describe, expect, test } from "bun:test";
import { parseBodyIntent } from "../body/body-intent";

const fresh = (openingCommand: unknown) => ({
  kind: "fresh",
  tugSessionId: "s-1",
  projectDir: "/p",
  reason: "restore-open",
  lineId: "line-1",
  tag: "curly-apple",
  openingCommand,
});

describe("parseBodyIntent fresh opening command", () => {
  test("carries the command and its arguments", () => {
    const intent = parseBodyIntent(JSON.parse(JSON.stringify(fresh({ name: "arc", args: "x @b.md" }))));
    expect(intent).toEqual({
      kind: "fresh",
      tugSessionId: "s-1",
      projectDir: "/p",
      reason: "restore-open",
      lineId: "line-1",
      tag: "curly-apple",
      openingCommand: { name: "arc", args: "x @b.md" },
    });
  });

  test("drops a model and a seed, which nothing reads", () => {
    const intent = parseBodyIntent(fresh({ name: "arc", args: "x", model: "fable", seed: true }));
    expect(intent?.kind === "fresh" ? intent.openingCommand : null).toEqual({
      name: "arc",
      args: "x",
    });
  });

  test("carries a plain prompt, whose name is empty", () => {
    const intent = parseBodyIntent(
      JSON.parse(JSON.stringify(fresh({ name: "", args: "Fix the rail.", prompt: true }))),
    );
    expect(intent?.kind === "fresh" ? intent.openingCommand : null).toEqual({
      name: "",
      args: "Fix the rail.",
      prompt: true,
    });
  });

  test("drops an empty-named opening that is not a prompt", () => {
    const intent = parseBodyIntent(fresh({ name: "", args: "x" }));
    expect(intent?.kind === "fresh" ? intent.openingCommand : null).toBeUndefined();
  });
});
