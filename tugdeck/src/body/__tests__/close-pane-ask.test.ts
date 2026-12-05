/**
 * A card's page asking the shell to close its pane, over the test bus: an
 * ask the shell takes, one that times out and is taken on its retry, two
 * that fail and leave the notice, and an expired ask that a shell arriving
 * later never sees.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { paneClosePane } from "../../bus/declarations/pane";
import { createTestBus, type TestBus, type TestPage } from "../../bus/test-bus";
import { askClosePaneOn, type CloseAskOutcome } from "../close-pane-ask";

let bus: TestBus;
afterEach(() => bus?.dispose());

type Reply = { outcome: "closing" | "asking" } | { outcome: "refused"; reason: "unknown-sender" | "not-shown" | "no-pane" };

/** The shell answers each ask with the next entry; `"silent"` never answers. */
function shellAnswering(shell: TestPage, answers: Array<Reply | "silent">): { asked: number } {
  const seen = { asked: 0 };
  paneClosePane.on(shell.bus).handle(() => {
    const answer = answers[seen.asked] ?? "silent";
    seen.asked++;
    return answer === "silent" ? new Promise<never>(() => {}) : answer;
  });
  return seen;
}

/** Ask from `page`, draining the bus until the ask has ended. */
async function askFrom(page: TestPage, errors: unknown[], notices: Array<string | null>): Promise<CloseAskOutcome> {
  let ended = false;
  const outcome = askClosePaneOn({
    bus: page.bus,
    cardId: page.identity.cardId,
    horizonMs: 20,
    logError: (message, data) => errors.push({ message, data }),
    notice: (cardId) => notices.push(cardId),
  }).finally(() => {
    ended = true;
  });
  while (!ended) {
    await bus.flush();
    await new Promise((r) => setTimeout(r, 5));
  }
  return outcome;
}

const hellosFrom = (page: TestPage): number =>
  bus.frames().filter((f) => f.from === page.pageId && f.envelope.kind === "hello").length;

describe("askClosePaneOn", () => {
  test("an ask the shell takes ends there, with nothing logged", async () => {
    bus = createTestBus();
    const shell = bus.shell();
    const body = bus.body("c1");
    await bus.flush();
    const seen = shellAnswering(shell, [{ outcome: "closing" }]);
    const errors: unknown[] = [];
    const notices: Array<string | null> = [];

    expect(await askFrom(body, errors, notices)).toBe("closing");
    expect(seen.asked).toBe(1);
    expect(errors).toEqual([]);
    expect(notices).toEqual([]);
  });

  test("a timed-out ask is logged, the page says hello again, and the retry is taken", async () => {
    bus = createTestBus();
    const shell = bus.shell();
    const body = bus.body("c1");
    await bus.flush();
    const seen = shellAnswering(shell, ["silent", { outcome: "asking" }]);
    const errors: Array<{ data: { reason: string; cardId: string } }> = [];
    const notices: Array<string | null> = [];
    const hellosBefore = hellosFrom(body);

    expect(await askFrom(body, errors, notices)).toBe("asking");
    expect(seen.asked).toBe(2);
    expect(errors.map((e) => e.data)).toEqual([{ cardId: "c1", reason: "timeout", attempt: 1 } as never]);
    expect(hellosFrom(body)).toBe(hellosBefore + 1);
    expect(notices).toEqual([]);
  });

  test("two failed asks leave the notice on the card, and no third is sent", async () => {
    bus = createTestBus();
    const shell = bus.shell();
    const body = bus.body("c1");
    await bus.flush();
    const seen = shellAnswering(shell, [
      { outcome: "refused", reason: "no-pane" },
      { outcome: "refused", reason: "no-pane" },
      { outcome: "closing" },
    ]);
    const errors: Array<{ data: { reason: string } }> = [];
    const notices: Array<string | null> = [];

    expect(await askFrom(body, errors, notices)).toBe("failed");
    expect(seen.asked).toBe(2);
    expect(errors.map((e) => e.data.reason)).toEqual(["refused: no-pane", "refused: no-pane"]);
    expect(notices).toEqual(["c1"]);
  });

  test("an ask past its horizon is withdrawn: a shell that says hello later closes nothing", async () => {
    bus = createTestBus();
    // No shell yet: the page holds its asks for the shell's hello.
    const body = bus.body("c1");
    await bus.flush();
    const errors: Array<{ data: { reason: string } }> = [];
    const notices: Array<string | null> = [];

    expect(await askFrom(body, errors, notices)).toBe("failed");
    expect(errors.map((e) => e.data.reason)).toEqual(["timeout", "timeout"]);
    expect(notices).toEqual(["c1"]);

    const shell = bus.shell();
    const seen = shellAnswering(shell, [{ outcome: "closing" }, { outcome: "closing" }]);
    await bus.flush();
    expect(seen.asked).toBe(0);
  });
});
