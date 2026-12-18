/**
 * spike-report-settle.tsx — can a finished run settle in place, so the
 * transcript does not get shorter when a Bash block's report ends, and can
 * its rows open to every result?
 *
 * Today the live band draws the running panel (masthead, track, one row per
 * lane in flight, the Passed fold, reds at the foot) and, when the call
 * returns, swaps it for `ReportStrip`: masthead and track only. The lanes and
 * the fold vanish in one commit, and a transcript pinned to the bottom yanks
 * everything above the block down by their height.
 *
 * Rev 2, built on "settle in place". Two columns run the same simulated run
 * side by side, each a bottom-following stretch of transcript with the block
 * at its foot:
 *
 *   1. Today — the running panel, then the strip, cut.
 *   2. Settle in place + expand — the band keeps the running layout. The
 *      lane rows stay exactly as they stood (dot and name, no result text:
 *      a long name leaves no room for one), the dot in its outcome colour.
 *      Where the Passed fold stood, a fold header "All results" opens the
 *      rows section to every unit in run order, in a list that scrolls past
 *      20 rows. Opening and closing ease; whatever height the settle still
 *      drops eases too. Reds stay at the foot where they landed.
 *
 * The run is simulated: the panels are the real `ReportPanels`,
 * `ReportStrips`, masthead, track, lane rows and reds, fed `Report`
 * snapshots built on a clock here.
 */

import "./spike.css";
import "./spike-report-settle.css";

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  FoldTitle,
  Masthead,
  ReportPanels,
  ReportStrips,
  ReportTrack,
  Reds,
  SlotRow,
} from "@/components/tugways/cards/blocks/report-panel";
import { TugFoldHeader } from "@/components/tugways/tug-fold-header";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { animate, type TugAnimation } from "@/components/tugways/tug-animator";
import { laneSlots, reportPanels, type ReportPanelModel } from "@/lib/report-panel-model";
import type { Report, RunUnit } from "@/lib/report-store";

import type { SpikeDef } from "./spike-registry";

// ---------------------------------------------------------------------------
// The simulated run
// ---------------------------------------------------------------------------

interface Scenario {
  id: string;
  label: string;
  command: string;
  jobs: number;
  /** Each unit's name and how long it runs, in seconds. */
  units: { name: string; secs: number; red?: boolean }[];
}

const TWELVE = [
  "at0405-changes-arc-lane",
  "at0412-arc-shade-placard",
  "at0469-arcs-card-replay",
  "at0520-restore-gate-beat",
  "at0566-flow-drift",
  "at0578-report-band",
  "at0605-composer-bottom",
  "at0628-written-path-right-click-menu",
  "at0660-fit-stack-cycling",
  "at0696-settle-stack",
  "at0806-hold-asserts",
  "at0854-share-diff",
];
const TWELVE_SECS = [2.6, 1.8, 3.1, 2.2, 1.5, 2.9, 1.7, 2.4, 1.9, 2.7, 1.6, 2.3];

const THIRTY_TWO = [
  ...TWELVE,
  "at0212-close-click",
  "at0225-restore-gate-press",
  "at0269-canvas-mouse-down-gesture",
  "at0277-jots-outline-width",
  "at0307-text-card-loading",
  "at0339-focus-order-census",
  "at0346-commit-atom-insert",
  "at0365-overview-card-keydown",
  "at0367-hold-on-resume",
  "at0404-state-re-reveal",
  "at0424-restore-gate-first-click",
  "at0475-arc-shade-placard-note",
  "at0476-you-stopped-it",
  "at0492-cover-native-cancel",
  "at0504-rotation-overtime",
  "at0523-restore-gate-typing",
  "at0588-real-claude-fixture",
  "at0620-d231-rail-fixture",
  "at0633-restore-gate-typing-again",
  "at0872-retire-confirm",
];

const SCENARIOS: Scenario[] = [
  {
    id: "one",
    label: "1 file",
    command: "just app-test at0405-changes-arc-lane.test.ts 2>&1 | tail -6",
    jobs: 1,
    units: [{ name: "at0405-changes-arc-lane", secs: 4 }],
  },
  {
    id: "batch",
    label: "12 files · 4 jobs",
    command: "just app-test-changed 2>&1 | tail -3",
    jobs: 4,
    units: TWELVE.map((name, i) => ({ name, secs: TWELVE_SECS[i]! })),
  },
  {
    id: "red",
    label: "12 files · a red",
    command: "just app-test-changed 2>&1 | tail -3",
    jobs: 4,
    units: TWELVE.map((name, i) => ({ name, secs: TWELVE_SECS[i]!, red: i === 2 })),
  },
  {
    id: "big",
    label: "32 files · 2 reds",
    command: "just app-test-changed 2>&1 | tail -3",
    jobs: 4,
    units: THIRTY_TWO.map((name, i) => ({ name, secs: 0.9 + ((i * 7) % 11) / 8, red: i === 5 || i === 23 })),
  },
];

/** Each unit's start and end, in seconds from the run's start, `jobs` at a time in list order. */
function schedule(s: Scenario): { start: number; end: number }[] {
  const free = new Array<number>(s.jobs).fill(0);
  return s.units.map((u) => {
    let lane = 0;
    for (let i = 1; i < free.length; i++) if (free[i]! < free[lane]!) lane = i;
    const start = free[lane]!;
    free[lane] = start + u.secs;
    return { start, end: start + u.secs };
  });
}

/** Seconds of quiet before the first report, while the build runs. */
const LEAD_SECS = 0.6;

/** The run's snapshot `t` seconds in, as a report carries it. */
function reportAt(s: Scenario, t: number, baseMs: number): { report: Report; over: boolean; wallSecs: number } {
  const times = schedule(s);
  const runT = t - LEAD_SECS;
  const units: RunUnit[] = s.units.map((u, i) => {
    const { start, end } = times[i]!;
    const base = { name: u.name, index: i, median: Math.round(u.secs * 3) };
    if (runT < start) return { ...base, status: "pending" };
    if (runT < end) return { ...base, status: "running", startedAtMs: baseMs + (LEAD_SECS + start) * 1000 };
    const secs = Math.round(u.secs * 3);
    if (u.red) {
      return {
        ...base,
        status: "fail",
        secs,
        passed: 3,
        total: 4,
        title: "Replay posts a pane bulletin",
        message: `expected bulletin count 1, received 0\n  at ${u.name}.test.ts:88`,
        history: "green in the last 6 recorded runs (batches of 1–20)",
      };
    }
    return { ...base, status: "pass", secs, passed: 2, total: 2 };
  });
  const last = Math.max(...times.map((x) => x.end));
  const over = runT >= last;
  const done = units.filter((u) => u.status !== "pending" && u.status !== "running").length;
  const failures = units.filter((u) => u.status === "fail").length;
  const report: Report = {
    toolUseId: "spike",
    runs: [
      {
        runId: "spike-run",
        label: "app-test",
        unit: "file",
        jobs: s.jobs,
        total: s.units.length,
        done,
        failures,
        units,
        finished: over,
      },
    ],
  };
  return { report, over, wallSecs: Math.round((LEAD_SECS + last) * 3) };
}

// ---------------------------------------------------------------------------
// The height crossing
// ---------------------------------------------------------------------------

/** How long a height change eases, in ms. */
const CROSS_MS = 180;

/**
 * Holds its children's box and, when a commit changes their height, eases
 * the change: the outer box animates from where its edge stood to the new
 * height, clipped, while the inner box is laid out once at its new size.
 * A shrink always eases; a growth eases only when `grow` is set (a running
 * panel's growth cuts, as it does today; a fold opening eases).
 *
 * A raw WAAPI effect with `fill: "backwards"` and nothing committed: when it
 * ends the box is back to its natural height, with no inline height left
 * behind. (`tug-animator`'s `animate()` commits its last keyframe inline,
 * which pinned the box at its shrunk height in rev 1.)
 */
function HeightCrossing({ grow = false, children }: { grow?: boolean; children: React.ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const lastH = useRef<number | null>(null);
  const running = useRef<TugAnimation | null>(null);
  useLayoutEffect(() => {
    const o = outer.current;
    const i = inner.current;
    if (o === null || i === null) return;
    const h = i.getBoundingClientRect().height;
    const prev = lastH.current;
    lastH.current = h;
    if (prev === null || Math.abs(h - prev) < 0.5) return;
    // Where the edge stands now: mid-tween, the animated height.
    const from = running.current !== null ? o.getBoundingClientRect().height : prev;
    // The animator commits the height inline on every ending, finished or
    // cancelled; the box's own height is its content's, so each ending
    // hands the height back to layout.
    const was = running.current;
    running.current = null;
    if (was !== null) {
      was.finished.catch(() => {
        /* a hold-at-current cancel rejects; expected */
      });
      was.cancel("hold-at-current");
      o.style.height = "";
    }
    if (h > from && !grow) return;
    const anim = animate(o, [{ height: `${from}px` }, { height: `${h}px` }], {
      duration: CROSS_MS,
      easing: "cubic-bezier(0.2, 0, 0, 1)",
      fill: "backwards",
    });
    running.current = anim;
    anim.finished.then(
      () => {
        if (running.current !== anim) return;
        running.current = null;
        o.style.height = "";
      },
      () => {
        /* cancelled: the canceller has already handed the height back */
      },
    );
  });
  useEffect(
    () => () => {
      const was = running.current;
      running.current = null;
      was?.finished.catch(() => {
        /* expected on unmount */
      });
      was?.cancel("hold-at-current");
    },
    [],
  );
  return (
    <div ref={outer} className="sp-settle-crossing">
      <div ref={inner}>{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The proposed settled band
// ---------------------------------------------------------------------------

/**
 * The rows section, settled. Closed, it is the lane rows as the run left
 * them, so the settle moves nothing. Open, it is every unit in run order,
 * dot and name, in a list that scrolls past 20 rows. The header that opens
 * it stands where the running panel's Passed fold stood.
 */
function Results({ m, lanes }: { m: ReportPanelModel; lanes: readonly string[] }) {
  const [open, setOpen] = useState(false);
  const reds = m.reds.length;
  const count = reds > 0 ? `${m.units.length} · ${reds} failed` : String(m.units.length);
  return (
    <>
      <HeightCrossing grow>
        {open ? (
          <div className="report-panel-lanes sp-settle-all" data-slot="report-panel-lanes">
            {m.units.map((u) => (
              <SlotRow key={u.name} name={u.name} unit={u} />
            ))}
          </div>
        ) : (
          <div className="report-panel-lanes" data-slot="report-panel-lanes">
            {lanes.map((name) => (
              <SlotRow key={name} name={name} unit={m.units.find((u) => u.name === name)} />
            ))}
          </div>
        )}
      </HeightCrossing>
      <TugFoldHeader
        open={open}
        onOpenChange={setOpen}
        chevron="trailing"
        chevronSize="sm"
        className="sp-settle-results-header"
      >
        <FoldTitle label="All results" count={count} />
      </TugFoldHeader>
    </>
  );
}

/**
 * The running panel's layout, settled: the verdict word leads the masthead,
 * the track is complete, the rows section stays and opens to every result,
 * and the reds stay at the foot.
 */
function SettledInPlace({ m, wallSecs, lanes }: { m: ReportPanelModel; wallSecs: number; lanes: readonly string[] }) {
  return (
    <div className="report-panel report-strip" data-slot="report-strip" data-state="finished" data-verdict={m.verdict}>
      <Masthead m={m} state="finished" wallSecs={wallSecs} />
      <ReportTrack m={m} />
      <Results m={m} lanes={lanes} />
      <Reds reds={m.reds} foldKey={undefined} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// A column: a bottom-following stretch of transcript with the block at its foot
// ---------------------------------------------------------------------------

type Treatment = "today" | "in-place";

const FILLER = [
  "The arc's lane test was red at the base, so this step owns the fix.",
  "Read `changes-arc-lane.ts`: the lane counts attributed rows, not the arc's.",
  "Moved the count onto the arc bucket and kept the main lane's reading as it was.",
  "Added the missing `@covers` line so the selector finds the test from the source.",
  "Ran the selection the diff derived; one file covers the arc lane.",
  "The lane reads its rows from the changes ledger, so the fixture seeds two.",
  "Next: confirm the lane's count settles after the join.",
];

/**
 * A stretch of transcript as the list view holds it: a real scroller that
 * follows the bottom while the reader is at the bottom, and stops following
 * once they scroll up. Every size change of its content (each frame of a
 * tween included) re-pins a following scroller, so a block shrinking at the
 * foot moves everything above it down, which is the yank this spike is about.
 */
function TranscriptViewport({ children }: { children: React.ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const pin = useCallback(() => {
    const s = scroller.current;
    if (s !== null && following.current) s.scrollTop = s.scrollHeight;
  }, []);
  useLayoutEffect(pin);
  useLayoutEffect(() => {
    const c = content.current;
    if (c === null) return;
    const ro = new ResizeObserver(pin);
    ro.observe(c);
    return () => ro.disconnect();
  }, [pin]);
  const onScroll = useCallback(() => {
    const s = scroller.current;
    if (s === null) return;
    following.current = s.scrollTop + s.clientHeight >= s.scrollHeight - 2;
  }, []);
  return (
    <div ref={scroller} className="sp-settle-viewport" onScroll={onScroll}>
      <div ref={content} className="sp-settle-viewport-content">
        {children}
      </div>
    </div>
  );
}

function Column({
  title,
  note,
  treatment,
  scenario,
  t,
  baseMs,
  lanes,
}: {
  title: string;
  note: string;
  treatment: Treatment;
  scenario: Scenario;
  t: number;
  baseMs: number;
  lanes: readonly string[];
}) {
  const { report, over, wallSecs } = reportAt(scenario, t, baseMs);
  const started = t >= LEAD_SECS;
  const nowMs = baseMs + t * 1000;
  let band: React.ReactNode;
  if (!started) {
    band = <div className="sp-settle-oneline">building…</div>;
  } else if (!over) {
    band = <ReportPanels entry={report} state="running" nowMs={nowMs} />;
  } else if (treatment === "in-place") {
    const m = reportPanels(report, "finished", 0)[0]!;
    band = <SettledInPlace m={m} wallSecs={wallSecs} lanes={lanes} />;
  } else {
    band = <ReportStrips entry={report} wallSecs={wallSecs} />;
  }
  return (
    <div className="sp-settle-column">
      <div className="sp-settle-column-head">
        <span className="sp-settle-column-title">{title}</span>
        <span className="sp-settle-column-note">{note}</span>
      </div>
      <TranscriptViewport>
        {FILLER.map((line, i) => (
          <p key={i} className="sp-settle-prose">{line}</p>
        ))}
        <div className="sp-settle-block" data-over={over ? "" : undefined}>
          <div className="sp-settle-block-head">
            <span className="sp-settle-dot" data-over={over ? "" : undefined} />
            <span className="sp-settle-tool">Bash</span>
            <span className="sp-settle-command">{scenario.command}</span>
            <span className="sp-settle-elapsed">{over ? `0m ${wallSecs}s` : `0m ${Math.round(t * 3)}s`}</span>
          </div>
          {treatment === "today" ? band : <HeightCrossing>{band}</HeightCrossing>}
        </div>
        <div className="sp-settle-pin">▍▍ the next turn starts here</div>
      </TranscriptViewport>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The spike
// ---------------------------------------------------------------------------

function SpikeReportSettle(): React.ReactElement {
  const [scenario, setScenario] = useState<Scenario>(SCENARIOS[0]!);
  const [t, setT] = useState(0);
  const [baseMs, setBaseMs] = useState(() => Date.now());
  const lanes = useRef<string[]>([]);

  const play = useCallback((s: Scenario) => {
    lanes.current = [];
    setScenario(s);
    setBaseMs(Date.now());
    setT(0);
  }, []);

  const times = schedule(scenario);
  const endT = LEAD_SECS + Math.max(...times.map((x) => x.end));
  const running = t < endT;

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setT((Date.now() - baseMs) / 1000), 100);
    return () => window.clearInterval(id);
  }, [running, baseMs]);

  // The lanes the running panel kept, as its InFlight keeps them, so the
  // settled band holds each lane as the run left it.
  if (running) {
    const { report } = reportAt(scenario, t, baseMs);
    const m = reportPanels(report, "running", baseMs + t * 1000)[0];
    if (m !== undefined) lanes.current = laneSlots(lanes.current, m.lanes.map((l) => l.unit.name));
  }

  return (
    <div className="sp-content">
      <section className="sp-section">
        <h2 className="sp-section-title">Run</h2>
        <div className="sp-settle-controls">
          {SCENARIOS.map((s) => (
            <TugPushButton
              key={s.id}
              size="sm"
              emphasis={s.id === scenario.id ? "filled" : "outlined"}
              role="action"
              onClick={() => play(s)}
            >
              {s.label}
            </TugPushButton>
          ))}
          <span className="sp-settle-status">{running ? "running…" : "settled — press again to replay"}</span>
        </div>
      </section>
      <section className="sp-section">
        <h2 className="sp-section-title">Rev 2 · settle in place, rows open to every result</h2>
        <div className="sp-settle-columns">
          <Column
            key={`today-${baseMs}`}
            title="Today"
            note="panel → strip, cut"
            treatment="today"
            scenario={scenario}
            t={t}
            baseMs={baseMs}
            lanes={lanes.current}
          />
          <Column
            key={`in-place-${baseMs}`}
            title="Settle in place + expand"
            note="rows stay; All results opens every one"
            treatment="in-place"
            scenario={scenario}
            t={t}
            baseMs={baseMs}
            lanes={lanes.current}
          />
        </div>
      </section>
    </div>
  );
}

export const spike: SpikeDef = {
  name: "report-settle",
  title: "Report Settle",
  blurb: "Can a finished run settle in place, and open its rows to every result?",
  icon: "ListChecks",
  size: {
    min: { width: 820, height: 560 },
    preferred: { width: 1040, height: 760 },
  },
  component: () => <SpikeReportSettle />,
};
