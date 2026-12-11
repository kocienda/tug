/**
 * body-intent-opening-model.test.ts — a `fresh` body intent keeps the model
 * its opening command was asked to run on.
 *
 * Run in New Session with a named model stashes `{ name, args, model }` and
 * hands the spawn to the card's body. The body's decoder used to rebuild the
 * command from `name` and `args` alone, so the session opened on the default
 * model whatever row was chosen.
 */

import { describe, expect, test } from "bun:test";
import { parseBodyIntent } from "../body/body-intent";

const fresh = (openingCommand: unknown) => ({
  kind: "fresh",
  tugSessionId: "s-1",
  projectDir: "/p",
  reason: "restore-open",
  openingCommand,
});

describe("parseBodyIntent fresh opening command", () => {
  test("carries the model", () => {
    const intent = parseBodyIntent(
      JSON.parse(JSON.stringify(fresh({ name: "arc", args: "x @b.md", model: "fable" }))),
    );
    expect(intent).toEqual({
      kind: "fresh",
      tugSessionId: "s-1",
      projectDir: "/p",
      reason: "restore-open",
      openingCommand: { name: "arc", args: "x @b.md", model: "fable" },
    });
  });

  test("leaves the model out when none was named", () => {
    const intent = parseBodyIntent(fresh({ name: "arc", args: "x" }));
    expect(intent?.kind === "fresh" ? intent.openingCommand : null).toEqual({
      name: "arc",
      args: "x",
    });
  });

  test("carries a plain prompt, whose name is empty, and its seed", () => {
    const intent = parseBodyIntent(
      JSON.parse(JSON.stringify(fresh({ name: "", args: "Fix the rail.", prompt: true, seed: true }))),
    );
    expect(intent?.kind === "fresh" ? intent.openingCommand : null).toEqual({
      name: "",
      args: "Fix the rail.",
      seed: true,
      prompt: true,
    });
  });

  test("drops an empty-named opening that is not a prompt", () => {
    const intent = parseBodyIntent(fresh({ name: "", args: "x" }));
    expect(intent?.kind === "fresh" ? intent.openingCommand : null).toBeUndefined();
  });
});
