/**
 * The Wheel row reads a stage prompt back into its clauses. These pin the
 * reading against the wording `wheel::prompt::compose` produces
 * (`tugrust/crates/tugcast/src/wheel/prompt.rs`), so a row showing prose
 * where it should show a ledger is a failed read and not a styling question.
 */

import { describe, expect, test } from "bun:test";

import {
  parseWheelTurn,
  readWheelRow,
  selectionSteps,
  wheelTurnFacts,
  wheelTurnFindUnits,
  wheelTurnHeadline,
} from "@/lib/wheel-turn";

const WHERE =
  "where: worktree /repo/.tug/worktrees/demo · session s-1 bound · stage implement · Step 4 in hand, through 9";

describe("parseWheelTurn", () => {
  test("reads an implement ask with its place and citations", () => {
    const turn = parseWheelTurn(
      [
        "/tugplug:arc-implement demo implement Step 4 and end the turn; Steps 4-9 remain on this arc",
        WHERE,
        "citations: src/a.rs, src/b.ts",
      ].join("\n\n"),
    );
    expect(turn).toMatchObject({
      command: "/tugplug:arc-implement",
      stage: "implement",
      arc: "demo",
      act: { kind: "step", step: 4 },
      remainder: { kind: "range", from: 4, through: 9 },
      place: {
        kind: "worktree",
        path: "/repo/.tug/worktrees/demo",
        session: "s-1",
        stage: "implement",
        step: { inHand: 4, through: 9 },
        handOff: null,
      },
      citations: ["src/a.rs", "src/b.ts"],
    });
    expect(selectionSteps(turn!)).toEqual({ inHand: 4, through: 9 });
  });

  test("reads the last step, the re-ask and the resume", () => {
    expect(
      parseWheelTurn(
        "/tugplug:arc-implement demo implement Step 9 and end the turn; it is the arc's last step",
      ),
    ).toMatchObject({ act: { kind: "step", step: 9 }, remainder: { kind: "last" } });
    expect(
      parseWheelTurn(
        "/tugplug:arc-implement demo Step 4 is still open: finish it, close it, and end the turn; Steps 4-9 remain on this arc",
      ),
    ).toMatchObject({ act: { kind: "still-open", step: 4 } });
    expect(
      parseWheelTurn(
        "/tugplug:arc-implement demo resume Step 4 from its yield: hand-off in the arc record, close it, and end the turn; it is the arc's last step",
      ),
    ).toMatchObject({ act: { kind: "resume", step: 4 }, remainder: { kind: "last" } });
    expect(
      parseWheelTurn("/tugplug:arc-implement demo implement one step and end the turn"),
    ).toMatchObject({ act: { kind: "one-step" }, remainder: null });
  });

  test("names a step by its number and the count it is one of, when the prompt says it", () => {
    const object = (ask: string): string => wheelTurnHeadline(parseWheelTurn(`/tugplug:arc-implement demo ${ask}`)!).object;
    expect(object("implement Step 4 and end the turn; Steps 4-15 remain on this arc")).toBe("Step 4 of 15");
    expect(object("implement Step 9 and end the turn; it is the arc's last step")).toBe("Step 9 of 9");
    expect(object("implement Step 4 and end the turn")).toBe("Step 4");
  });

  test("reads a hand-off off the where line, middle dots and all", () => {
    const turn = parseWheelTurn(
      `/tugplug:arc-implement demo implement Step 4 and end the turn; Steps 4-9 remain on this arc\n\n${WHERE} · its hand-off: yield: round 3 · next is the test`,
    );
    expect(turn?.place?.handOff).toBe("yield: round 3 · next is the test");
  });

  test("reads devise, review and a re-audit", () => {
    expect(
      parseWheelTurn(
        "/tugplug:arc-devise a plan for briefs/demo-brief.md, honoring every [B##] decision it records 🢂 demo\n\nwhere: checkout /repo · session s-1 bound · stage devise",
      ),
    ).toMatchObject({
      stage: "devise",
      arc: "demo",
      act: { kind: "devise", brief: "briefs/demo-brief.md" },
      place: { kind: "checkout", path: "/repo", step: null },
    });
    expect(parseWheelTurn("/tugplug:arc-review demo")).toMatchObject({
      arc: "demo",
      act: { kind: "review" },
    });
    expect(
      parseWheelTurn(
        "/tugplug:arc-audit demo\n\nwhere: worktree /repo/.tug/worktrees/demo · session s-1 bound · stage audit\n\nre-audit: the audit's mark is stale — a round landed after the audit (staleness: head)",
      )?.reaudit,
    ).toBe("the audit's mark is stale — a round landed after the audit (staleness: head)");
  });

  test("reads what changed, the stop with its answer, and the dirty tree", () => {
    const turn = parseWheelTurn(
      [
        "/tugplug:arc-implement demo implement Step 4 and end the turn; Steps 4-9 remain on this arc",
        "what changed in those files since this document was written:\nabc1234 one\ndef5678 two",
        "this arc was stopped in implement — stopped by user; the user answered: keep it linear; it is resuming",
        "the arc's worktree has uncommitted changes — they are this arc's own, from the step it was stopped in: src/a.rs",
      ].join("\n\n"),
    );
    expect(turn?.commits).toEqual([
      { sha: "abc1234", subject: "one" },
      { sha: "def5678", subject: "two" },
    ]);
    expect(turn?.stop).toEqual({ stage: "implement", reason: "stopped by user", answer: "keep it linear" });
    expect(turn?.dirty).toBe("src/a.rs");
  });

  test("refuses what it cannot read whole", () => {
    expect(parseWheelTurn("fix the build")).toBeNull();
    expect(parseWheelTurn("/tugplug:arc-implement demo do something new")).toBeNull();
    expect(parseWheelTurn("/tugplug:arc-review demo\n\na clause nobody knows")).toBeNull();
  });

  test("reads the Wheel's prompts, and the user's when composed, with or without the command atom", () => {
    const text = "/tugplug:arc-review demo";
    const where = "where: worktree /repo/.tug/worktrees/demo · session abc bound · stage review";
    // Typed by hand: shown as typed.
    expect(readWheelRow({ origin: "user", text })).toBeNull();
    expect(readWheelRow({ origin: "user", text: "/tugplug:arc-review /tmp/x/plan.md" })).toBeNull();
    // Composed, whoever posted it: drawn as a stage row.
    expect(readWheelRow({ origin: "user", text: `${text}\n\n${where}` })?.arc).toBe("demo");
    expect(readWheelRow({ text: `${text}\n\n${where}` })?.arc).toBe("demo");
    expect(readWheelRow({ origin: "wheel", text })?.arc).toBe("demo");
    expect(
      readWheelRow({
        origin: "wheel",
        text: "￼ demo",
        attachments: [{ type: "command", value: "/tugplug:arc-review" }],
      })?.arc,
    ).toBe("demo");
    expect(
      readWheelRow({
        origin: "wheel",
        text: "￼ demo ￼",
        attachments: [
          { type: "command", value: "/tugplug:arc-review" },
          { type: "file", value: "a.md" },
        ],
      }),
    ).toBeNull();
    expect(readWheelRow({ origin: "user", text: `please ${text}\n\n${where}` })).toBeNull();
    expect(readWheelRow({ origin: "user", text: `${text}\n\n${where}\n\nand look hard` })).toBeNull();
  });

  test("lists the exceptions first and projects one Find unit per value", () => {
    const turn = parseWheelTurn(
      [
        "/tugplug:arc-implement demo Step 4 is still open: finish it, close it, and end the turn; Steps 4-9 remain on this arc",
        WHERE,
        "citations: src/a.rs, src/b.ts, README.md",
        "what changed in those files since this document was written:\nabc1234 one",
        "this arc was stopped in implement — stopped by user; it is resuming",
        "the arc's worktree has uncommitted changes — they are this arc's own, from the step it was stopped in: src/a.rs",
      ].join("\n\n"),
    )!;
    expect(wheelTurnFacts(turn).map((fact) => fact.label)).toEqual([
      "Resuming",
      "Uncommitted",
      "Worktree",
      "Session",
      "Cites 3",
      "Changed",
    ]);
    expect(wheelTurnFindUnits(turn)).toEqual([
      "Finish",
      "Step 4 of 9 still open",
      "demo",
      "You stopped it",
      "in implement",
      "a.rs",
      "/repo/.tug/worktrees/demo",
      "src/a.rs",
      "src/b.ts",
      "README.md",
      "abc1234 one",
    ]);
  });
});
