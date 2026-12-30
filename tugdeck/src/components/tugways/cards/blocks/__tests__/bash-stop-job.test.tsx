/**
 * A Bash block whose call became a background job carries a Stop button while
 * the job runs, and the press stops that job and no other.
 */

import { afterAll, describe, expect, test } from "bun:test";
import React from "react";

import { installJsdom } from "../../../../../__tests__/jsdom-deck";
import type { CodeSessionStore } from "../../../../../lib/code-session-store";

const substrate = installJsdom();

afterAll(() => substrate.restore());

function sessionWith(status: string) {
  const stopped: string[] = [];
  const job = (jobId: string, toolUseId: string) => ({ jobId, toolUseId, status, kind: "shell", description: "", startedAtMs: 0 });
  const snapshot = { jobs: [job("other", "tu-other"), job("bjob1", "tu-1")], commandDescriptions: {}, workSummaries: {} };
  const session = {
    subscribe: () => () => {},
    getSnapshot: () => snapshot,
    stopJob: (id: string) => stopped.push(id),
  } as unknown as CodeSessionStore;
  return { session, stopped };
}

async function pressStop(status: string): Promise<{ present: boolean; stopped: string[] }> {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { BashToolBlock } = await import("../bash-tool-block");
  const { TugTooltipProvider } = await import("../../../tug-tooltip");
  const { session, stopped } = sessionWith(status);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <TugTooltipProvider>
        <BashToolBlock
          toolUseId="tu-1"
          seq={1}
          toolName="Bash"
          input={{ command: "curl -L -O https://example.com/a.zip" }}
          status="ready"
          session={session}
        />
      </TugTooltipProvider>,
    ),
  );
  const button = host.querySelector<HTMLButtonElement>('[data-slot="bash-stop-job"]');
  if (button !== null) await act(async () => button.click());
  await act(async () => root.unmount());
  host.remove();
  return { present: button !== null, stopped };
}

describe("stopping a background command from its block", () => {
  test("the press stops the block's own job", async () => {
    expect(await pressStop("running")).toEqual({ present: true, stopped: ["bjob1"] });
  });

  test("a job that has ended has nothing to stop", async () => {
    expect(await pressStop("stopped")).toEqual({ present: false, stopped: [] });
  });
});
