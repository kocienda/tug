/**
 * mockup-report-audit-live.tsx — the filled row, played.
 *
 * A run is one 24 px row, and its bar is the row: it fills behind the words
 * while the run goes, and is gone when the run ends, since the dot and the
 * count already say how it went. Two calls are played on a clock of their own,
 * faster than life: three runs one after another, ten lanes at once with a
 * phase of one of them failing, and a call whose words are long.
 *
 * The filled part of a row is a wash of its colour, with the colour itself
 * along its lower edge. The bar starts at the name and leaves the
 * dot outside it. Once the fill has gone, every other row keeps a faint
 * ground in the bar's box, to lead the eye from a name to its count.
 *
 * The count's column is as wide as the widest a count will get, known from
 * its total, so nothing beside it moves while the numbers change. The time's
 * column is as wide as the longest time showing.
 */

import { ChevronDown } from "lucide-react";
import React, { useEffect, useMemo } from "react";

import "./mockup-report-audit-live.css";

import { TugBadge } from "@/components/tugways/tug-badge";
import { TugMiddleCut } from "@/components/tugways/tug-middle-cut";
import {
  TugProgressIndicator,
  type TugProgressIndicatorState,
  type TugProgressIndicatorTone,
} from "@/components/tugways/tug-progress-indicator";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import {
  isProgressBand,
  progressTrackMarks,
  type TugProgressItemStatus,
  type TugProgressSingleTrack,
} from "@/lib/progress-track";

type State = "running" | "passed" | "failed";

interface Run {
  name: string;
  state: State;
  track: TugProgressSingleTrack;
  /** The count in words. */
  count: string;
  failed?: number;
  time: string;
  /** Words after the name: what is in hand, or what it usually takes. */
  says?: string;
  /** Whether a press opens it. */
  opens?: boolean;
}

// ---------------------------------------------------------------------------
// The clock
// ---------------------------------------------------------------------------

const TICK_MS = 100;

/** A call's own time, in its seconds, played `speed` times faster than life. */
class Playback {
  private at = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly length: number,
    private readonly speed: number,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): number => this.at;

  /** From the start. */
  play = (): void => {
    this.stop();
    this.move(0);
    this.timer = setInterval(() => {
      this.move(Math.min(this.length, this.at + (this.speed * TICK_MS) / 1000));
      if (this.at >= this.length) this.stop();
    }, TICK_MS);
  };

  stop = (): void => {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  };

  private move(at: number): void {
    this.at = at;
    for (const listener of this.listeners) listener();
  }
}

// ---------------------------------------------------------------------------
// The calls
// ---------------------------------------------------------------------------

interface Lane {
  name: string;
  unit: string;
  /** How many it counts, or the names of its phases. */
  of: number | readonly string[];
  /** When it starts and how long it takes, in the call's seconds. */
  start: number;
  takes: number;
  /** The phases or items that fail, by place. */
  fails?: readonly number[];
  /** What it usually takes, said after its name. */
  usually?: string;
  /** What is in hand, in turn, for a lane that names no phases. */
  hands?: readonly string[];
  /** What is said once it has ended. */
  after?: string;
  opens?: boolean;
}

interface Call {
  title: string;
  note: string;
  command: string;
  speed: number;
  lanes: readonly Lane[];
  /** Drawn a second time in a narrow place. */
  narrow?: boolean;
}

const CALLS: readonly Call[] = [
  {
    title: "Three runs, one after another",
    note: "The call in the screenshot. A run's fill is gone the moment it ends.",
    command: "just app-test-build && cargo nextest run && just app-test …",
    speed: 10,
    lanes: [
      { name: "build-app", unit: "phase", of: ["render", "deck", "rust", "swift", "sign"], start: 0, takes: 36, opens: true },
      { name: "cargo nextest run", unit: "test", of: 1229, start: 36, takes: 81 },
      { name: "app-test", unit: "file", of: 2, start: 117, takes: 16, usually: "usually 8s", opens: true },
    ],
  },
  {
    title: "Ten lanes of one call",
    note: "Finished lanes go quiet, so the eye is left with the ones still running. A phase that fails is a row under its lane.",
    command: "just ci",
    speed: 12,
    lanes: [
      {
        name: "lint-audit",
        unit: "phase",
        of: ["audit-tokens", "audit-components", "audit-motion", "audit-visibility", "theme-contrast", "third-party-notices", "test-shape-lint"],
        start: 0,
        takes: 182,
        fails: [1],
        opens: true,
      },
      { name: "lint-ts", unit: "check", of: 6, start: 0, takes: 83 },
      { name: "lint-rust", unit: "check", of: 2, start: 0, takes: 81 },
      { name: "rust", unit: "test", of: 5833, start: 0, takes: 80 },
      { name: "bun test · tugproto", unit: "test", of: 92, start: 0, takes: 46 },
      { name: "bun test · tugcode", unit: "test", of: 1577, start: 0, takes: 46 },
      { name: "bun test · tugembed", unit: "test", of: 10, start: 0, takes: 45 },
      { name: "bun test · app-test-logic", unit: "test", of: 353, start: 0, takes: 44 },
      { name: "bun test · tugdeck-scripts", unit: "test", of: 648, start: 0, takes: 44 },
      { name: "bun test · tugdeck", unit: "test", of: 15_855, start: 46, takes: 128 },
    ],
  },
  {
    title: "Long words after a name",
    note: "What is in hand is cut in its middle and ends short of the count, with no rule between them. A name gives way only when the words after it are gone. The second drawing is 400 px wide.",
    command: "just test",
    speed: 6,
    narrow: true,
    lanes: [
      {
        name: "cargo nextest run",
        unit: "test",
        of: 4188,
        start: 0,
        takes: 80,
        hands: [
          "tugcast::feeds::agent_supervisor::tests::dispatch_one_keeps_when_a_prompt_was_pressed_past_the_turns_end",
          "tugcast::session_ledger::tests::a_press_goes_with_the_session_that_ran_it_and_not_the_card",
          "tugbank_core::schema::tests::the_version_three_migration_writes_verbose_and_deletes_the_old_keys",
        ],
      },
      {
        name: "bun test · tugdeck",
        unit: "test",
        of: 15_855,
        start: 0,
        takes: 74,
        fails: [9000, 12_000],
        hands: [
          "src/components/tugways/cards/__tests__/transcript-search-index.test.ts › a finished turn's condensed work",
          "src/lib/__tests__/session-transcript-data-source.test.ts › a prompt queued while the turn ran condenses nothing",
          "src/lib/code-session-store/__tests__/reducer.steering.test.ts › each way out carries the press",
        ],
        after: "→ tugtool test last --call toolu_01HERiJq1EqRyAey2HzjhSrZ --failures",
      },
      {
        name: "app-test",
        unit: "file",
        of: [
          "at1054-grouped-turn-finished-and-reopened.test.ts",
          "at1059-changed-row-names-open-files.test.ts",
          "at1062-transcript-relaunched.test.ts",
        ],
        start: 10,
        takes: 60,
        opens: true,
      },
      {
        name: "bun test · tests/app-test/_harness/__tests__/transcript-view-and-back-again.test.ts",
        unit: "test",
        of: 12,
        start: 20,
        takes: 30,
      },
    ],
  },
];

// ---------------------------------------------------------------------------

// A lane at a moment
// ---------------------------------------------------------------------------

const NUMBER = new Intl.NumberFormat("en-US");
const n = (value: number): string => NUMBER.format(value);
const plural = (unit: string, count: number): string => (count === 1 ? unit : `${unit}s`);

function clock(secs: number): string {
  const whole = Math.floor(secs);
  return whole < 60 ? `${whole}s` : `${Math.floor(whole / 60)}m ${String(whole % 60).padStart(2, "0")}s`;
}

/** Past this many, a lane is drawn as one band and not a cell each. */
const CELLS_UP_TO = 64;

interface Drawn extends Run {
  /** The widest its count will be while nothing has failed. */
  widest: string;
  /** The phases that have failed so far. */
  reds: readonly string[];
}

/** `lane` at `at` seconds into its call, or `null` before it starts. */
function drawn(lane: Lane, at: number): Drawn | null {
  if (at < lane.start) return null;
  const total = typeof lane.of === "number" ? lane.of : lane.of.length;
  const share = Math.min(1, (at - lane.start) / lane.takes);
  const over = share >= 1;
  const landed = over ? total : Math.floor(share * total);
  const fails = lane.fails ?? [];
  const failed = fails.filter((place) => place < landed).length;
  const status = (place: number): TugProgressItemStatus =>
    place < landed ? (fails.includes(place) ? "fail" : "pass") : place === landed ? "running" : "pending";

  let track: TugProgressSingleTrack;
  if (typeof lane.of !== "number") {
    track = {
      kind: "stages",
      stages: lane.of.map((name, place) => ({
        name,
        weight: 1,
        status: status(place),
        fill: place === landed ? share * total - landed : undefined,
      })),
    };
  } else if (total <= CELLS_UP_TO) {
    track = { kind: "items", items: Array.from({ length: total }, (_, place) => status(place)) };
  } else {
    track = { kind: "items", total, passed: landed - failed, failed };
  }

  const noun = plural(lane.unit, total);
  const phases = typeof lane.of === "number" ? [] : lane.of;
  const inHand = over ? undefined : phases[landed];
  return {
    name: lane.name,
    state: !over ? "running" : failed > 0 ? "failed" : "passed",
    track,
    count: over ? `${n(total)} ${noun}` : `${n(landed)}/${n(total)} ${noun}`,
    widest: `${n(total)}/${n(total)} ${noun}`,
    failed,
    time: clock(Math.min(at - lane.start, lane.takes)),
    says: over
      ? (lane.after ?? lane.usually)
      : (inHand ?? lane.hands?.[Math.min(lane.hands.length - 1, Math.floor(share * lane.hands.length))] ?? lane.usually),
    opens: lane.opens,
    reds: fails.filter((place) => place < landed && place < phases.length).map((place) => phases[place]),
  };
}

// ---------------------------------------------------------------------------
// The drawing
// ---------------------------------------------------------------------------

const DOT: Record<State, { tone: TugProgressIndicatorTone; state: TugProgressIndicatorState }> = {
  running: { tone: "action", state: "running" },
  passed: { tone: "success", state: "completed" },
  failed: { tone: "danger", state: "aborted" },
};

/** As big as a dot can be with its pulse inside a 24 px row: the pulse reaches 1.75 of it. */
const DOT_PX = 13;

const percent = (fraction: number): string => `${Math.min(1, Math.max(0, fraction)) * 100}%`;

/** A run's track, behind its row's words. */
function Fill({ run }: { run: Run }): React.ReactElement {
  return (
    <span
      className="mrl-fill"
      data-band={isProgressBand(run.track) ? "" : undefined}
      data-state={run.state}
      aria-hidden="true"
    >
      {progressTrackMarks(run.track).map((mark, i) => {
        if (mark.part === "cell") {
          return <span key={i} className="mrl-cell" data-status={mark.status} style={{ flexGrow: mark.grow }} />;
        }
        if (mark.part === "stage") {
          return (
            <span key={i} className="mrl-cell" data-status="pending" style={{ flexGrow: mark.grow }}>
              <span className="mrl-part" data-status={mark.status} style={{ width: percent(mark.fill) }} />
            </span>
          );
        }
        if (mark.part === "fill") return <span key={i} className="mrl-part" style={{ width: percent(mark.fill) }} />;
        return null;
      })}
    </span>
  );
}

function Said({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <TugBadge emphasis="ghost" role="inherit" size="sm" className="mrl-said">
      {children}
    </TugBadge>
  );
}

function StateDot({ state }: { state: State }): React.ReactElement {
  return (
    <span className="mrl-dot">
      <TugProgressIndicator variant="pulsing-dot" size={DOT_PX} {...DOT[state]} aria-label={state} />
    </span>
  );
}

function LaneRow({ run }: { run: Drawn }): React.ReactElement {
  return (
    <>
      <div className="mrl-row" data-state={run.state}>
        <Fill run={run} />
        <span className="mrl-lead">
          <StateDot state={run.state} />
          <TugMiddleCut text={run.name} className="mrl-name" />
          {run.says === undefined ? null : <TugMiddleCut text={run.says} className="mrl-says" />}

        </span>
        <span className="mrl-count">
          <span className="mrl-sizer" aria-hidden="true">
            <Said>{run.widest}</Said>
          </span>
          <Said>
            {run.count}
            {(run.failed ?? 0) > 0 ? <span className="mrl-red"> · {run.failed} failed</span> : null}
          </Said>
        </span>
        <span className="mrl-time">
          <Said>{run.time}</Said>
        </span>
        <span className="mrl-chevron">{run.opens === true ? <ChevronDown aria-hidden="true" /> : null}</span>
      </div>
      {run.reds.map((red) => (
        <div key={red} className="mrl-row" data-red="">
          <span className="mrl-lead" data-under="">
            <StateDot state="failed" />
            <span className="mrl-name">{red}</span>
  
          </span>
          <span className="mrl-count">
            <Said>
              <span className="mrl-red">FAIL</span>
            </Said>
          </span>
          <span className="mrl-time" />
          <span className="mrl-chevron" />
        </div>
      ))}
    </>
  );
}


function Played({ call }: { call: Call }): React.ReactElement {
  const playback = useMemo(
    () => new Playback(Math.max(...call.lanes.map((lane) => lane.start + lane.takes)), call.speed),
    [call],
  );
  const at = useSyncExternalStore(playback.subscribe, playback.getSnapshot);
  useEffect(() => {
    playback.play();
    return playback.stop;
  }, [playback]);
  const runs = call.lanes.map((lane) => drawn(lane, at)).filter((run): run is Drawn => run !== null);
  return (
    <section className="mk-section">
      <h2 className="mk-section-title">{call.title}</h2>
      <p className="mrl-note">{call.note}</p>
      <div className="mrl-controls">
        <code className="mrl-command">{call.command}</code>
        <span className="mrl-clock">{clock(at)}</span>
        <TugPushButton size="xs" emphasis="outlined" onClick={playback.play}>
          Replay
        </TugPushButton>
      </div>
      {(call.narrow === true ? [false, true] : [false]).map((narrow) => (
        <div key={String(narrow)} className="mrl-report" data-narrow={narrow ? "" : undefined}>
          {runs.map((run) => (
            <LaneRow key={run.name} run={run} />
          ))}
        </div>
      ))}
    </section>
  );
}

/** The filled row, played over each call. */
export function LiveRows(): React.ReactElement {
  return (
    <>
      {CALLS.map((call) => (
        <Played key={call.title} call={call} />
      ))}
    </>
  );
}
