/**
 * Asking for Log Out, and running one the user confirmed.
 *
 * The request opens Configure Tug on its AI group, and is dropped while the
 * update wizard holds the app. A confirmed logout stops the turns before it
 * sends its command, and sends it whatever became of the stop.
 */

import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from "bun:test";

import { stopTurnsThenLogOut } from "../../components/chrome/use-claude-logout";
import { appModalStore, resetAppModalStore } from "../app-modal-store";
import { authStore } from "../auth-store";
import { setConfigureTugOnDemandSink, type SetupGroup } from "../configure-tug-request-store";
import * as connectionSingleton from "../connection-singleton";
import { requestLogout } from "../logout-store";
import type { TugConnection } from "../../connection";

// Every file shares one process, and some leave a connection of their own
// behind, so this one answers for the length of each test.
let connection: Mock<typeof connectionSingleton.getConnection>;
let frames: string[] = [];

beforeEach(() => {
  frames = [];
  connection = spyOn(connectionSingleton, "getConnection").mockReturnValue({
    sendControlFrame: (action: string) => frames.push(action),
  } as unknown as TugConnection);
});

afterEach(() => {
  connection.mockRestore();
  resetAppModalStore();
  setConfigureTugOnDemandSink(null);
  authStore.setLoggingOut(false);
});

describe("asking for Log Out", () => {
  test("opens Configure Tug on its AI group, and not over the update wizard", () => {
    const opened: Array<SetupGroup | null> = [];
    setConfigureTugOnDemandSink((group) => opened.push(group));
    requestLogout();
    expect(opened).toEqual(["ai"]);
    // The version the panel is about to show is read again on the way in.
    expect(frames).toEqual(["check_claude_version"]);
    appModalStore.setOpen("update-tug", true);
    requestLogout();
    expect(opened).toEqual(["ai"]);
    expect(frames).toHaveLength(1);
  });
});

describe("a confirmed logout", () => {
  test("shows the work at once, and sends the command only when the turns have stopped", async () => {
    const said: string[] = [];
    let stopped!: () => void;
    const run = stopTurnsThenLogOut(
      () => new Promise<void>((resolve) => (stopped = resolve)),
      () => said.push("sent"),
    );
    expect(authStore.getSnapshot().loggingOut).toBe(true);
    await Promise.resolve();
    expect(said).toEqual([]);
    stopped();
    await run;
    expect(said).toEqual(["sent"]);
  });

  test("sends the command when the turns could not be stopped", async () => {
    const said: string[] = [];
    await stopTurnsThenLogOut(
      () => Promise.reject(new Error("no answer")),
      () => said.push("sent"),
    );
    expect(said).toEqual(["sent"]);
  });
});
