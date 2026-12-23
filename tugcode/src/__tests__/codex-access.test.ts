// What a real Codex does when it runs with no sandbox and is told to ask,
// and which of its own settings hold. The mode table, the standing rule, a
// skill's limits and the skill folder rest on these, so a capture of a later
// Codex that answers differently fails here, by name.

import { describe, expect, test } from "bun:test";

import { recordedInbound, recordedNotifications, recordedSent, type Json } from "./codex-fixture.ts";

/** Every command and patch a probe finished: what it was, how it ended, and whether the client was asked. */
function acts(probe: string): Array<{ what: string; status: string; asked: boolean }> {
  const asked = new Set(
    recordedInbound(probe)
      .filter((msg) => msg.method.endsWith("/requestApproval"))
      .map((msg) => msg.params.itemId),
  );
  return recordedNotifications(probe)
    .filter((msg) => msg.method === "item/completed")
    .map((msg) => msg.params.item as Json)
    .filter((item) => item.type === "commandExecution" || item.type === "fileChange")
    .map((item) => ({
      what: item.type === "fileChange" ? "patch" : item.command.replace(/^\/bin\/zsh -lc /, "").replace(/^['"]|['"]$/g, ""),
      status: item.status,
      asked: asked.has(item.id),
    }));
}

describe("asking before everything, with no sandbox", () => {
  test("every command and patch is asked about, a plain read among them", () => {
    const seen = acts("open-untrusted");
    expect(seen.map((act) => act.what)).toContain("cat README.md");
    expect(seen.map((act) => act.what)).toContain("patch");
    expect(seen.filter((act) => !act.asked)).toEqual([]);
  });

  test("Codex calls a find that deletes a search, so its word for a read is not enough", () => {
    const find = recordedInbound("open-untrusted").find((msg) => String(msg.params?.command).includes("-delete"));
    expect(find?.params.commandActions.map((action: Json) => action.type)).toEqual(["search"]);
  });

  test("a command is never offered a refusal that lets the turn go on", () => {
    const offers = recordedInbound("open-untrusted")
      .filter((msg) => msg.method === "item/commandExecution/requestApproval")
      .map((msg) => msg.params.availableDecisions as Json[]);
    expect(offers.length).toBeGreaterThan(0);
    for (const offered of offers) {
      expect(offered).toContain("cancel");
      expect(offered).not.toContain("decline");
    }
  });

  test("under untrusted the reviewer answers nothing, sandbox or none: each approval reaches the client", () => {
    expect(recordedSent("open-auto-review", "turn/start")[0].approvalsReviewer).toBe("auto_review");
    expect(acts("open-auto-review").filter((act) => !act.asked)).toEqual([]);
    expect(recordedNotifications("open-auto-review").filter((msg) => /autoApprovalReview/.test(msg.method))).toEqual([]);
    expect(recordedSent("review-untrusted-sandboxed", "turn/start")[0].sandboxPolicy).toEqual({ type: "workspaceWrite" });
    expect(acts("review-untrusted-sandboxed").filter((act) => !act.asked)).toEqual([]);
  });
});

describe("why Auto is not Codex's reviewer: asking on request, it is given only what Codex finds risky", () => {
  for (const probe of ["review-on-request-open", "review-on-request-open-default-model"]) {
    test(`${probe}: nothing reaches the client, and the reviewer answers for a removal`, () => {
      expect(recordedSent(probe, "turn/start")[0]).toMatchObject({
        approvalPolicy: "on-request",
        sandboxPolicy: { type: "dangerFullAccess" },
        approvalsReviewer: "auto_review",
      });
      const seen = acts(probe);
      expect(seen.map((act) => act.what)).toContain("git log --oneline -3");
      expect(seen.map((act) => act.what)).toContain("git commit -qm captured");
      expect(seen.filter((act) => act.asked || act.status !== "completed")).toEqual([]);
      const reviews = recordedNotifications(probe).filter((msg) => msg.method === "item/autoApprovalReview/completed");
      expect(reviews.map((msg) => [msg.params.action.command, msg.params.review.status])).toEqual([
        ["/bin/zsh -lc 'rm -rf made'", "approved"],
      ]);
    });
  }
});

describe("a rule that allows one program", () => {
  const asked = (part: string) => acts("standing-rule").find((act) => act.what.includes(part))?.asked;

  test("spares the question by its bare name and its full path", () => {
    expect(asked("tugprobe bare")).toBe(false);
    expect(asked("tugprobe full")).toBe(false);
  });

  test("does not reach the program behind a cd, with a redirect, or fed a here-document", () => {
    expect(asked("tugprobe after-cd")).toBe(true);
    expect(asked("tugprobe redirected")).toBe(true);
    expect(asked("tugprobe heredoc")).toBe(true);
  });
});

describe("a PreToolUse hook's decision", () => {
  test("to allow does not spare the question", () => {
    expect(acts("hook-decisions").find((act) => act.what === "mkdir allowed")?.asked).toBe(true);
  });

  test("to deny refuses the call unasked, and the turn goes on", () => {
    const commands = recordedInbound("hook-decisions").map((msg) => String(msg.params?.command ?? ""));
    expect(commands.filter((command) => command.includes("denied"))).toEqual([]);
    expect(acts("hook-decisions").find((act) => act.what === "mkdir silent")?.status).toBe("completed");
  });
});

describe("Codex's own switches", () => {
  test("a skill marked user-only is not started by the model, and runs when sent", () => {
    const answers = recordedNotifications("skill-user-only")
      .filter((msg) => msg.method === "item/completed" && msg.params.item.type === "agentMessage")
      .map((msg) => ({ turn: msg.params.turnId as string, text: msg.params.item.text as string }));
    const turns = [...new Set(answers.map((answer) => answer.turn))];
    const text = (at: number) => answers.filter((answer) => answer.turn === turns[at]).map((answer) => answer.text).join("\n");
    expect(turns.length).toBe(3);
    expect(text(0)).toContain("tug-open-probe");
    expect(text(0)).not.toContain("tug-marked-probe");
    expect(text(1)).toContain("WINDLASS");
    expect(text(1)).not.toContain("FAIRLEAD");
    expect(text(2)).toContain("FAIRLEAD");
  });

  test("agents.enabled = false takes the sub-agent tools away", () => {
    const threads = recordedNotifications("sub-agents").filter((msg) => msg.method === "item/completed");
    const spawned = new Set(threads.filter((msg) => msg.params.item.type === "subAgentActivity").map((msg) => msg.params.threadId));
    const declined = threads.find((msg) => msg.params.item.text === "no sub-agent tool");
    expect(spawned.size).toBe(1);
    expect(declined).toBeDefined();
    expect(spawned.has(declined?.params.threadId)).toBe(false);
  });
});
