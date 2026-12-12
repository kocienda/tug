/**
 * update-tug-rows — the wizard's four rows, crossed against a live deck.
 *
 * `at0612` pins what the wizard draws on a deck with nothing running, which is
 * the common case and the only one an app-test can reach: the harness deck has
 * no session mid-turn, so the with-turns branch is unreachable there ([B08]).
 * It is reachable here, because the derivation takes the deck's answer as an
 * argument.
 *
 * The claims: the Stop-work row is pending until the download has landed and
 * derived from the deck thereafter; the install button is absent while any turn
 * exists and returns when the last one ends, with nothing latched either way;
 * the host's failure sweeps never speak for the deck's row; and none of the
 * rows the previous three-row wizard drew have moved.
 */

import { describe, it, expect } from "bun:test";

import {
  deriveUpdateRows,
  isBelowOfferedFloor,
  isOfferedStage,
  NO_CLAUDE_CODE_READING,
  offeredNotes,
  STOP_WORK,
  UPDATE_CLAUDE,
  type ClaudeCodeReading,
  type RowKey,
  type RowModel,
} from "../update-tug-rows";
import { NO_LIVE_TURNS, type LiveTurnsSnapshot } from "@/lib/live-turns-store";
import type { UpdateRenderSnapshot, UpdateStage } from "@/lib/update-store";
import type { TugStepRowStatus } from "../../tugways/tug-step-row";

/** Every stage the host can report, so a crossing can be exhaustive. */
const STAGES: UpdateStage[] = [
  "idle",
  "checking",
  "available",
  "downloading",
  "paused",
  "extracting",
  "readyToInstall",
  "installing",
  "upToDate",
  "error",
];

/** The two stages at which the Stop-work row reads the deck at all ([B03]). */
const AFTER_DOWNLOAD: UpdateStage[] = ["readyToInstall", "installing"];

function snapshot(
  stage: UpdateStage,
  over: Partial<UpdateRenderSnapshot> = {},
): UpdateRenderSnapshot {
  return {
    stage,
    version: "0.9.0",
    build: "900",
    currentVersion: "0.8.10",
    releaseNotes: null,
    releaseNotesFailed: false,
    claudeCodeFloor: null,
    userInitiated: false,
    message: "",
    cancellable: false,
    revealCount: 0,
    ...over,
  };
}

describe("the offered version's notes", () => {
  const OFFERED: UpdateStage[] = [
    "available",
    "downloading",
    "paused",
    "extracting",
    "readyToInstall",
    "installing",
  ];

  it("are drawn in exactly the stages that offer a version", () => {
    for (const stage of STAGES) {
      expect(isOfferedStage(stage)).toBe(OFFERED.includes(stage));
      expect(offeredNotes(snapshot(stage, { releaseNotes: "# 0.9.0" }))).toBe(
        OFFERED.includes(stage) ? "# 0.9.0" : null,
      );
    }
  });

  it("draw nothing when the note is absent or blank", () => {
    expect(offeredNotes(snapshot("available"))).toBeNull();
    expect(offeredNotes(snapshot("available", { releaseNotes: " \n " }))).toBeNull();
    expect(
      offeredNotes(snapshot("available", { releaseNotesFailed: true })),
    ).toBeNull();
  });
});

function turns(...titles: string[]): LiveTurnsSnapshot {
  if (titles.length === 0) return NO_LIVE_TURNS;
  return { count: titles.length, titles };
}

/** The rows a call produced, keyed, so a test can name the one it means. */
function rowsBy(
  stage: UpdateStage,
  liveTurns: LiveTurnsSnapshot = NO_LIVE_TURNS,
  over: {
    waitingRow?: RowKey;
    stalled?: boolean;
    interrupting?: boolean;
    snapshot?: Partial<UpdateRenderSnapshot>;
  } = {},
): Record<RowKey, RowModel> {
  const model = deriveUpdateRows(
    snapshot(stage, over.snapshot),
    liveTurns,
    over.waitingRow ?? "check",
    over.stalled ?? false,
    over.interrupting ?? false,
  );
  const byKey = {} as Record<RowKey, RowModel>;
  for (const row of model) byKey[row.key] = row;
  return byKey;
}

describe("update-tug-rows: four rows, in one order, always", () => {
  it("returns the same four keys in the same order at every stage", () => {
    for (const stage of STAGES) {
      for (const live of [turns(), turns("alpha")]) {
        const keys = deriveUpdateRows(
          snapshot(stage, { message: "the feed did not answer" }),
          live,
          "check",
          false,
          false,
        ).map((row) => row.key);
        expect(keys).toEqual(["check", "download", "stop-work", "relaunch"]);
      }
    }
  });

  it("labels the rows the same way at every stage, carrying no version", () => {
    for (const stage of STAGES) {
      const labels = deriveUpdateRows(
        snapshot(stage),
        turns("alpha"),
        "check",
        false,
        false,
      ).map((row) => row.label);
      expect(labels).toEqual([
        "Check for an update",
        "Download the update",
        "Stop work in flight",
        "Install and relaunch",
      ]);
    }
  });
});

describe("update-tug-rows: the Stop-work row is the deck's ([B03])", () => {
  it("is pending at every stage before the download has landed, live turns or not", () => {
    for (const stage of STAGES) {
      if (AFTER_DOWNLOAD.includes(stage)) continue;
      for (const live of [turns(), turns("alpha", "beta")]) {
        const row = rowsBy(stage, live)["stop-work"];
        expect(row.status).toBe("pending");
        expect(row.cta).toBeUndefined();
        expect(row.detail).toBeUndefined();
      }
    }
  });

  it("is done with nothing running once the download has landed", () => {
    for (const stage of AFTER_DOWNLOAD) {
      const row = rowsBy(stage)["stop-work"];
      expect(row.status).toBe("done");
      expect(row.detail).toBe("Nothing is running.");
      expect(row.cta).toBeUndefined();
    }
  });

  it("is active with the sessions named and a Stop Work button when turns are live", () => {
    for (const stage of AFTER_DOWNLOAD) {
      const row = rowsBy(stage, turns("tugtool — odd-kiln"))["stop-work"];
      expect(row.status).toBe("active");
      expect(row.detail).toBe(
        "tugtool — odd-kiln is mid-turn and will be interrupted.",
      );
      expect(row.cta).toEqual({ label: "Stop Work", action: STOP_WORK });
    }
  });

  it("is busy while the bounded interrupt runs, with the count still standing", () => {
    // The press has gone out and nothing has acknowledged yet, so the count is
    // exactly where it was — which is why `interrupting` is an argument and not
    // something the row could read off the deck.
    const row = rowsBy("readyToInstall", turns("alpha"), { interrupting: true })[
      "stop-work"
    ];
    expect(row.status).toBe("busy");
    expect(row.detail).toBe("Stopping work in flight…");
    expect(row.cta).toEqual({ label: "Stop Work", action: STOP_WORK });
  });

  it("settles with no press when the user stops the turns in their cards", () => {
    // Nothing latches: the same arguments minus the turns give the done row,
    // with no memory of a Stop Work press that never happened.
    expect(rowsBy("readyToInstall", turns("alpha"))["stop-work"].status).toBe(
      "active",
    );
    expect(rowsBy("readyToInstall", turns())["stop-work"].status).toBe("done");
  });

  it("goes back to active when a turn starts after the row had settled", () => {
    expect(rowsBy("readyToInstall", turns())["stop-work"].status).toBe("done");
    expect(rowsBy("readyToInstall", turns("late"))["stop-work"].status).toBe(
      "active",
    );
  });
});

describe("update-tug-rows: the install is never offered while a turn exists ([B04])", () => {
  it("offers Install and Relaunch with nothing running", () => {
    const row = rowsBy("readyToInstall", turns(), { waitingRow: "relaunch" })[
      "relaunch"
    ];
    expect(row.status).toBe("active");
    expect(row.detail).toBe("Quits and reopens on the new version.");
    expect(row.cta).toEqual({ label: "Install and Relaunch", action: "install" });
  });

  it("withholds it — pending, not disabled — while any turn is live", () => {
    for (const live of [turns("alpha"), turns("alpha", "beta", "gamma", "delta")]) {
      const row = rowsBy("readyToInstall", live, { waitingRow: "relaunch" })[
        "relaunch"
      ];
      expect(row.status).toBe("pending");
      expect(row.cta).toBeUndefined();
      expect(row.detail).toBeUndefined();
    }
  });

  it("withholds it while the interrupt is still running", () => {
    const row = rowsBy("readyToInstall", turns("alpha"), {
      waitingRow: "relaunch",
      interrupting: true,
    })["relaunch"];
    expect(row.status).toBe("pending");
    expect(row.cta).toBeUndefined();
  });

  it("gives it back when the last turn ends", () => {
    expect(
      rowsBy("readyToInstall", turns("alpha"))["relaunch"].cta,
    ).toBeUndefined();
    expect(rowsBy("readyToInstall", turns())["relaunch"].cta).toEqual({
      label: "Install and Relaunch",
      action: "install",
    });
  });

  it("offers no install press at any other stage, with or without turns", () => {
    for (const stage of STAGES) {
      if (stage === "readyToInstall") continue;
      for (const live of [turns(), turns("alpha")]) {
        const relaunch = rowsBy(stage, live, { waitingRow: "relaunch" })[
          "relaunch"
        ];
        expect(relaunch.cta?.label).not.toBe("Install and Relaunch");
      }
    }
  });
});

describe("update-tug-rows: the host's rows are unmoved", () => {
  it("walks Check and Download through the stages as before", () => {
    const expected: Array<
      [UpdateStage, TugStepRowStatus, TugStepRowStatus]
    > = [
      ["idle", "active", "pending"],
      ["checking", "busy", "pending"],
      ["available", "done", "active"],
      ["downloading", "done", "busy"],
      ["extracting", "done", "busy"],
      ["readyToInstall", "done", "done"],
      ["installing", "done", "done"],
      ["upToDate", "done", "pending"],
    ];
    for (const [stage, check, download] of expected) {
      const rows = rowsBy(stage);
      expect(rows.check.status).toBe(check);
      expect(rows.download.status).toBe(download);
    }
  });

  it("lands a host failure on the row that was waiting, and not on the deck's", () => {
    const rows = rowsBy("error", turns("alpha"), {
      waitingRow: "download",
      snapshot: { message: "the feed did not answer" },
    });
    expect(rows.check.status).toBe("done");
    expect(rows.download.status).toBe("error");
    expect(rows.download.detail).toBe("the feed did not answer");
    expect(rows.download.cta).toEqual({ label: "Retry", action: "retry" });
    // A bar still running under a red dot would be claiming the work goes on.
    expect(rows.download.edge).toBeUndefined();
    expect(rows.download.body).toBeUndefined();
    // The sweep marks every row before the failure done. The deck's row is not
    // the host's to mark, and at `error` there is nothing to stop *for*.
    expect(rows["stop-work"].status).toBe("pending");
    expect(rows.relaunch.status).toBe("pending");
  });

  it("turns a stalled wait into a failed row with Retry ([L33])", () => {
    const rows = rowsBy("downloading", turns("alpha"), {
      waitingRow: "download",
      stalled: true,
    });
    expect(rows.download.status).toBe("error");
    expect(rows.download.detail).toBe("Nothing heard back for a while.");
    expect(rows.download.cta).toEqual({ label: "Retry", action: "retry" });
    expect(rows.download.edge).toBeUndefined();
    expect(rows.download.body).toBeUndefined();
    expect(rows["stop-work"].status).toBe("pending");
  });

  it("keeps the check row's Cancel", () => {
    // The download row's press is no longer one of these: a download that is
    // stopped keeps the update in hand, which `cancel` does not say. It is
    // pinned in "stopping a download" below. A check has nothing to keep, so
    // Cancel is still the right word for it.
    const rows = rowsBy("checking", turns("alpha"), {
      snapshot: { cancellable: true },
    });
    expect(rows.check.cta).toEqual({ label: "Cancel", action: "cancel" });
  });

  it("keeps Download as the press at `available`, which ends no turns", () => {
    const row = rowsBy("available", turns("alpha")).download;
    expect(row.status).toBe("active");
    expect(row.detail).toBe("Downloading won't interrupt your work.");
    expect(row.cta).toEqual({ label: "Download", action: "install" });
  });
});

describe("update-tug-rows: stopping a download, and starting it again", () => {
  it("offers Pause while bytes are arriving, never Cancel", () => {
    const download = rowsBy("downloading", NO_LIVE_TURNS, {
      snapshot: { cancellable: true },
    }).download;
    expect(download.status).toBe("busy");
    expect(download.cta).toEqual({ label: "Pause", action: "pause" });
  });

  it("offers no stop at all when the host says the transfer cannot be called off", () => {
    // `cancellable` is the host's word for "there is a closure to call". A
    // button offered without one would be a press that does nothing.
    expect(rowsBy("downloading").download.cta).toBeUndefined();
  });

  it("draws a stopped download as held rather than as failed", () => {
    const download = rowsBy("paused").download;
    // `paused`, not `error`: nothing went wrong, and a red dot over a
    // decision the user made would be the wizard disagreeing with them.
    expect(download.status).toBe("paused");
    expect(download.cta).toEqual({ label: "Resume", action: "resume" });
    expect(download.detail).toBe(
      "Stopped. Nothing was kept — Resume starts over.",
    );
  });

  it("says nothing is still moving on a stopped row", () => {
    // A bar under a stopped row would be claiming the download goes on.
    expect(rowsBy("paused").download.edge).toBeUndefined();
    expect(rowsBy("paused").download.body).toBeUndefined();
  });

  it("keeps the check row settled behind a stopped download", () => {
    expect(rowsBy("paused").check.status).toBe("done");
    expect(rowsBy("paused").relaunch.status).toBe("pending");
  });

  it("leaves the Stop-work row alone — stopping a download ends no turns", () => {
    const rows = rowsBy("paused", turns("alpha"));
    expect(rows["stop-work"].status).toBe("pending");
  });
});

describe("update-tug-rows: a bar costs the row no height ([B01]/[B04])", () => {
  /** The stages with a fraction to report, and the row each one's bar rides. */
  const BUSY: [UpdateStage, RowKey][] = [
    ["downloading", "download"],
    ["extracting", "download"],
  ];

  it("puts every bar it draws on the edge", () => {
    for (const [stage, key] of BUSY) {
      expect(rowsBy(stage)[key].edge).toBeDefined();
    }
  });

  it("leaves `body` empty on every row at every stage", () => {
    // `body` stacks under the detail line, so a row that filled it would be
    // taller than the three beside it — which is the whole complaint this
    // wizard's rows exist to answer. The edge slot is where a bar goes.
    for (const stage of STAGES) {
      const rows = rowsBy(stage, turns("alpha"));
      for (const row of Object.values(rows)) {
        expect(row.body).toBeUndefined();
      }
    }
  });

  it("gives no bar to a stage with no fraction to report", () => {
    // `checking` and `installing` are real work with no total, so the only
    // claim a bar could make is "not stopped" — which the row's dot already
    // makes by breathing on `busy`. A second element saying it is the same
    // sentence twice, and the louder of the two.
    const busyStages = new Set(BUSY.map(([stage]) => stage));
    for (const stage of STAGES) {
      if (busyStages.has(stage)) continue;
      const rows = rowsBy(stage, turns("alpha"));
      for (const row of Object.values(rows)) {
        expect(row.edge).toBeUndefined();
      }
    }
  });
});

describe("update-tug-rows: the check row names the version you are running", () => {
  it("says what you have before a check has happened", () => {
    expect(rowsBy("idle").check.detail).toBe(
      "You have Tug v0.8.10. Look for a newer version.",
    );
  });

  it("says what you have alongside the version that is available", () => {
    expect(rowsBy("available").check.detail).toBe(
      "You have Tug v0.8.10. Tug v0.9.0 is available.",
    );
  });

  it("names the version when the check found nothing newer", () => {
    expect(rowsBy("upToDate").check.detail).toBe(
      "You have the latest version, Tug v0.8.10.",
    );
  });

  it("drops the clause outside Tug.app, where there is no running version", () => {
    const over = { snapshot: { currentVersion: "" } };
    expect(rowsBy("idle", NO_LIVE_TURNS, over).check.detail).toBe(
      "Look for a newer version.",
    );
    expect(rowsBy("available", NO_LIVE_TURNS, over).check.detail).toBe(
      "Tug v0.9.0 is available.",
    );
    expect(rowsBy("upToDate", NO_LIVE_TURNS, over).check.detail).toBe(
      "No newer version has been released.",
    );
  });

  it("falls back when the host named no available version either", () => {
    const over = { snapshot: { version: "" } };
    expect(rowsBy("available", NO_LIVE_TURNS, over).check.detail).toBe(
      "You have Tug v0.8.10. An update is available.",
    );
  });
});

describe("update-tug-rows: the offered version's Claude Code floor", () => {
  const FLOOR = "2.1.300";
  const OFFERED: UpdateStage[] = STAGES.filter(isOfferedStage);

  function reading(over: Partial<ClaudeCodeReading> = {}): ClaudeCodeReading {
    return { ...NO_CLAUDE_CODE_READING, installed: "2.1.290", latest: "2.1.325", ...over };
  }

  function rows(
    stage: UpdateStage,
    claudeCode: ClaudeCodeReading,
    live: LiveTurnsSnapshot = NO_LIVE_TURNS,
    floor: string | null = FLOOR,
  ): RowModel[] {
    return deriveUpdateRows(
      snapshot(stage, { claudeCodeFloor: floor }),
      live,
      "check",
      false,
      false,
      claudeCode,
    );
  }

  const keyed = (model: RowModel[]): Record<RowKey, RowModel> => {
    const byKey = {} as Record<RowKey, RowModel>;
    for (const row of model) byKey[row.key] = row;
    return byKey;
  };

  it("draws nothing when no floor is stated, whatever is installed", () => {
    for (const stage of STAGES) {
      for (const live of [turns(), turns("alpha")]) {
        const withReading = rows(stage, reading({ installed: "1.0.0" }), live, null);
        const without = deriveUpdateRows(snapshot(stage), live, "check", false, false);
        expect(withReading).toEqual(without);
      }
    }
  });

  it("draws nothing when the floor is already met, or nothing is known to be installed", () => {
    for (const stage of STAGES) {
      for (const installed of [FLOOR, "2.1.325", "3.0.0", null]) {
        const model = rows(stage, reading({ installed }));
        expect(model.map((row) => row.key)).toEqual([
          "check",
          "download",
          "stop-work",
          "relaunch",
        ]);
        expect(model).toEqual(
          deriveUpdateRows(snapshot(stage), NO_LIVE_TURNS, "check", false, false),
        );
      }
    }
  });

  it("stands between Download and Stop work at every stage that offers the version", () => {
    for (const stage of STAGES) {
      const keys = rows(stage, reading()).map((row) => row.key);
      expect(keys).toEqual(
        OFFERED.includes(stage)
          ? ["check", "download", UPDATE_CLAUDE, "stop-work", "relaunch"]
          : ["check", "download", "stop-work", "relaunch"],
      );
    }
  });

  it("says the floor and the installed version from the moment the update is offered", () => {
    for (const stage of OFFERED) {
      const row = keyed(rows(stage, reading()))[UPDATE_CLAUDE];
      expect(row.label).toBe("Update Claude Code");
      expect(row.detail).toBe("This update needs Claude Code 2.1.300; you have 2.1.290.");
    }
  });

  it("takes its turn, with Update on it, once the download has landed", () => {
    for (const stage of OFFERED) {
      const row = keyed(rows(stage, reading()))[UPDATE_CLAUDE];
      if (stage === "readyToInstall") {
        expect(row.status).toBe("active");
        expect(row.cta).toEqual({ label: "Update", action: UPDATE_CLAUDE });
      } else {
        expect(row.status).toBe("pending");
        expect(row.cta).toBeUndefined();
      }
    }
  });

  it("holds the Stop-work and install rows pending while it is unsettled", () => {
    for (const live of [turns(), turns("alpha")]) {
      for (const claudeCode of [
        reading(),
        reading({ updating: true }),
        reading({ updating: true, transferring: true, counting: true }),
        reading({ updateError: "no route to host" }),
      ]) {
        const by = keyed(rows("readyToInstall", claudeCode, live));
        expect(by["stop-work"].status).toBe("pending");
        expect(by["stop-work"].cta).toBeUndefined();
        expect(by.relaunch.status).toBe("pending");
        expect(by.relaunch.cta).toBeUndefined();
      }
    }
  });

  it("is busy with no press while the update runs, and draws the download's bar", () => {
    const installing = keyed(rows("readyToInstall", reading({ updating: true })))[UPDATE_CLAUDE];
    expect(installing.status).toBe("busy");
    expect(installing.detail).toBe("Installing 2.1.325…");
    expect(installing.cta).toBeUndefined();
    expect(installing.edge).toBeUndefined();

    const unknown = keyed(
      rows("readyToInstall", reading({ updating: true, latest: null })),
    )[UPDATE_CLAUDE];
    expect(unknown.detail).toBe("Installing the update…");

    const counting = keyed(
      rows("readyToInstall", reading({ updating: true, transferring: true, counting: true })),
    )[UPDATE_CLAUDE];
    expect(counting.status).toBe("busy");
    expect(counting.edge).toBeDefined();
    expect(typeof counting.detail).toBe("object");

    // An update started elsewhere is the same transfer, drawn at any stage.
    const early = keyed(rows("downloading", reading({ updating: true })))[UPDATE_CLAUDE];
    expect(early.status).toBe("busy");
  });

  it("offers Retry on a failed update and keeps the install row held", () => {
    const by = keyed(rows("readyToInstall", reading({ updateError: "no route to host" })));
    expect(by[UPDATE_CLAUDE].status).toBe("error");
    expect(by[UPDATE_CLAUDE].detail).toBe("Update failed: no route to host");
    expect(by[UPDATE_CLAUDE].cta).toEqual({ label: "Retry", action: UPDATE_CLAUDE });
    expect(by.relaunch.status).toBe("pending");
  });

  it("settles once the installed version clears the floor, and the rows after it open", () => {
    const met = reading({ installed: "2.1.325", wasBelowFloor: true });

    const idleDeck = keyed(rows("readyToInstall", met));
    expect(idleDeck[UPDATE_CLAUDE].status).toBe("done");
    expect(idleDeck[UPDATE_CLAUDE].detail).toBe("Claude Code 2.1.325 is installed.");
    expect(idleDeck[UPDATE_CLAUDE].cta).toBeUndefined();
    expect(idleDeck["stop-work"].status).toBe("done");
    expect(idleDeck.relaunch.status).toBe("active");
    expect(idleDeck.relaunch.cta).toEqual({ label: "Install and Relaunch", action: "install" });

    // The Stop-work row is the deck's again: a live turn still holds the install.
    const liveDeck = keyed(rows("readyToInstall", met, turns("alpha")));
    expect(liveDeck["stop-work"].status).toBe("active");
    expect(liveDeck["stop-work"].cta).toEqual({ label: "Stop Work", action: STOP_WORK });
    expect(liveDeck.relaunch.cta).toBeUndefined();
  });

  it("leaves the host's failure on the host's row", () => {
    const model = deriveUpdateRows(
      snapshot("error", { claudeCodeFloor: FLOOR, message: "the feed did not answer" }),
      NO_LIVE_TURNS,
      "download",
      false,
      false,
      reading(),
    );
    expect(model.map((row) => row.key)).toEqual(["check", "download", "stop-work", "relaunch"]);
    expect(keyed(model).download.status).toBe("error");
  });

  it("judges the floor only against an offered version", () => {
    expect(isBelowOfferedFloor(snapshot("available", { claudeCodeFloor: FLOOR }), "2.1.290")).toBe(true);
    expect(isBelowOfferedFloor(snapshot("available", { claudeCodeFloor: FLOOR }), FLOOR)).toBe(false);
    expect(isBelowOfferedFloor(snapshot("available", { claudeCodeFloor: FLOOR }), null)).toBe(false);
    expect(isBelowOfferedFloor(snapshot("available"), "2.1.290")).toBe(false);
    expect(isBelowOfferedFloor(snapshot("upToDate", { claudeCodeFloor: FLOOR }), "2.1.290")).toBe(false);
  });
});
