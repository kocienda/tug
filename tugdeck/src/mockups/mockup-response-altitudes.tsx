/**
 * mockup-response-altitudes.tsx — when a turn makes forty tool calls, what
 * should the response show in place of forty blocks?
 *
 * Today a response is a log: every call is a block, in the order it ran, each
 * as loud as the next. Somebody running one session can read a log. Somebody
 * running six cannot, and what they need from a turn is short: what came of
 * it, what changed, what was checked, and whether it wants them.
 *
 * The idea here is that a turn has **altitudes**. One turn, with the same
 * forty-one calls under it, is drawn five ways:
 *
 * - **Today**: every call a block.
 * - **A · Folded**: today's order, with each run of calls folded to one line
 *   of counts. Runs that reported progress stay standing.
 * - **B · Acts**: the calls grouped by what they were for, each act one line,
 *   under a ribbon that draws the turn's time by the kind of work.
 * - **C · Report**: the outcome first, then four receipts that open (what
 *   changed, what was checked, what was read, the work), then the answer.
 * - **D · Glance**: the whole session, a line a turn.
 *
 * Each is drawn at three moments: while the turn runs, when it is done, and
 * when it has stopped on a question.
 *
 * **Where the words come from** is the question under all of it. Counts,
 * times, files and verdicts are read from the calls, and no model writes
 * them. An act's title is the plain-words line of its first call, or a name
 * the session gave the act. The headline is the first sentence of the
 * session's own answer, so the rule it needs is one for the prompt: lead with
 * the outcome.
 *
 * Under the turn, five pieces a response could hold that a reader can act on
 * in place: a decision, a list of changes that opens to the diff, a list of
 * what was and was not checked, a dial that redraws a figure, and a command
 * whose result can be handed back.
 *
 * The turn, its calls and its numbers are invented. A press that would leave
 * the card says where it would go, at the card's foot.
 *
 * @module mockups/mockup-response-altitudes
 */

import "./mockup.css";
import "./mockup-response-altitudes.css";

import React, { useId, useState } from "react";
import { Activity, BookOpen, CheckCheck, CircleHelp, Copy, FileDiff, Paperclip, Play } from "lucide-react";

import { TugBadge } from "@/components/tugways/tug-badge";
import { TugFoldHeader } from "@/components/tugways/tug-fold-header";
import { TugInlineMarkdown } from "@/components/tugways/tug-inline-markdown";
import { TugMarkdownBlock } from "@/components/tugways/tug-markdown-block";
import { TugMetaRun } from "@/components/tugways/tug-meta-run";
import { TugPressable } from "@/components/tugways/tug-pressable";
import { TugProgressFigure, type TugProgressFigureState } from "@/components/tugways/tug-progress-figure";
import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugSegmentedControl } from "@/components/tugways/tug-segmented-control";
import { TugTranscriptEntry } from "@/components/tugways/tug-transcript-entry";
import { useResponderForm } from "@/components/tugways/use-responder-form";

import type { MockupDef } from "./mockup-registry";

// ---------------------------------------------------------------------------
// The turn
// ---------------------------------------------------------------------------

/** What kind of work a call is: the ribbon's colour. */
type Kind = "look" | "change" | "run";

/** A run a call reported: what a progress figure draws. */
interface Run {
  label: string;
  unit: string;
  total: number;
  failed: number;
  secs: number;
}

interface Call {
  tool: string;
  /** What was typed: a command, a path, a pattern. */
  text: string;
  /** What it was for, in plain words. */
  why: string;
  kind: Kind;
  secs: number;
  run?: Run;
}

interface Act {
  title: string;
  /** What the session said before starting it: prose today's transcript shows. */
  before: string;
  calls: readonly Call[];
}

const call = (tool: string, text: string, why: string, kind: Kind, secs: number, run?: Run): Call => ({
  tool,
  text,
  why,
  kind,
  secs,
  ...(run !== undefined ? { run } : {}),
});

const read = (path: string, why: string, secs = 3): Call => call("Read", path, why, "look", secs);
const grep = (pattern: string, why: string): Call => call("Grep", pattern, why, "look", 2);
const edit = (path: string, why: string, secs = 9): Call => call("Edit", path, why, "change", secs);
const bash = (text: string, why: string, secs: number, run?: Run): Call => call("Bash", text, why, "run", secs, run);

const PROMPT = "Rows in Arthur Server hang around for up to a minute after somebody quits. Find out why and fix it.";

const UNIT_RUN: Run = { label: "cargo nextest", unit: "test", total: 212, failed: 0, secs: 38 };
const APP_RUN: Run = { label: "app-test", unit: "file", total: 3, failed: 0, secs: 71 };
const REPRO_RUN: Run = { label: "cargo nextest", unit: "test", total: 1, failed: 1, secs: 6 };

const ACTS: readonly Act[] = [
  {
    title: "Found what removes a row, and when",
    before: "I'll find where a connection is tracked and what removes it.",
    calls: [
      grep("connected_users", "Find where connections are tracked"),
      read("src/service/connections.rs", "Read how a connection is stored", 6),
      read("src/service/reaper.rs", "Read what removes a connection", 8),
      read("src/service/ws.rs", "Read how a socket is opened", 5),
      grep("fn sweep", "Find what calls the reaper"),
      read("src/service/sweep.rs", "Read the sweep's timer", 6),
      bash("git log --oneline -8 -- src/service/reaper.rs", "See when the reaper last changed", 4),
      read("src/server/list.tsx", "Read how Arthur Server draws a row", 5),
      read("src/server/use-connections.ts", "Read how the list hears of a change", 6),
      grep("on_close", "Find what happens when a socket closes"),
      read("src/service/ws_close.rs", "Read the close handler", 7),
      read("tests/reaper_test.rs", "Read what the reaper's tests cover", 6),
      grep("SWEEP_SECS", "Find how often the sweep runs"),
      read("src/service/config.rs", "Read the sweep's interval", 4),
      read("docs/connections.md", "Read what the design says a close should do", 7),
    ],
  },
  {
    title: "Reproduced it: a row outlives its socket",
    before: "Only the sweep calls the reaper, and the sweep runs every 60 s. I'll prove that with a test before I change anything.",
    calls: [
      call("Write", "tests/row_outlives_socket.rs", "Write a test that closes a socket and looks for its row", "change", 24),
      bash("cargo nextest run -E 'test(row_outlives)'", "Run the new test, which should fail", 14, REPRO_RUN),
      read("target/nextest/default/junit.xml", "Read why it failed", 4),
      bash("cargo nextest run -E 'test(reaper)' 2>&1 | tail -3", "Run the reaper's own tests", 13),
    ],
  },
  {
    title: "Changed the service to drop a connection when its socket closes",
    before: "The test fails the way I expected: the row is still there after the socket has closed. Now the fix.",
    calls: [
      edit("src/service/ws_close.rs", "Remove the connection in the close handler", 16),
      edit("src/service/reaper.rs", "Take a single connection as well as a sweep", 18),
      edit("src/service/reaper.rs", "Push the close to Arthur Server", 12),
      edit("src/service/connections.rs", "Return what was removed", 8),
      bash("cargo check 2>&1 | tail -3", "Check that it compiles", 11),
      edit("src/service/ws_close.rs", "Handle a socket that closed twice", 10),
      edit("src/service/reaper.rs", "Leave the sweep as the fallback", 12),
      bash("cargo check 2>&1 | tail -3", "Check that it compiles", 9),
    ],
  },
  {
    title: "Proved it on the tests and on the real apps",
    before: "The fix is in. Running everything that covers it.",
    calls: [
      bash("cargo nextest run 2>&1 | tail -3", "Run the service's unit tests", 38, UNIT_RUN),
      bash("cargo clippy --all-targets 2>&1 | tail -3", "Lint the service", 16),
      bash("bun test src/server 2>&1 | tail -3", "Run Arthur Server's tests", 6),
      bash("cargo nextest run -E 'test(row_outlives)'", "Run the reproduction again", 7),
      bash("just app-build 2>&1 | tail -3", "Build both apps", 22),
      bash("just app-test connections-live quit-drops-row kill-drops-row", "Run the app-tests that quit and kill Arthur", 71, APP_RUN),
      read("out/quit-drops-row/after.png", "Look at the list after Arthur quit", 3),
      read("out/kill-drops-row/after.png", "Look at the list after Arthur was killed", 3),
      bash("cargo fmt --check", "Check the formatting", 3),
      edit("docs/connections.md", "Say what a close does now", 8),
      grep("TODO", "Look for anything left behind"),
      bash("git diff --stat", "Count what changed", 2),
      bash("git status --short", "Check nothing else moved", 2),
      read("out/app-test/report.txt", "Read the app-test report", 2),
    ],
  },
];

const ANSWER = [
  "A row hung around because nothing acted when a socket closed. The close was only noticed by the sweep, which runs every 60 s. The service now drops a connection the moment its socket closes, and Arthur Server removes the row when it hears of it.",
  "On the real apps a row went 0.2 s after Arthur quit, and 0.3 s after it was killed. I did not test a server Mac that goes to sleep.",
];

const HEADLINE = "A row now goes the moment its app quits.";

const QUESTION = {
  text: "A killed Arthur may be back in a second. Should its row go at once, or wait a moment for it to return?",
  options: [
    { value: "now", label: "At Once", why: "What the fix does now. A relaunch shows as a row going and coming back." },
    { value: "3", label: "After 3 s", why: "A relaunch keeps its row. I lean here.", lean: true },
    { value: "9", label: "After 9 s", why: "Covers a slow relaunch, and a dead app shows for 9 s." },
  ],
};

const DIAGRAM = [
  "```tugdiagram",
  JSON.stringify({
    tugdiagram: 1,
    form: "states",
    title: "A row now goes when its socket closes",
    start: "open",
    states: [
      { id: "open", name: "connected", sub: "a row is shown" },
      { id: "closed", name: "socket closed", sub: "quit, killed or dropped" },
      { id: "gone", name: "row removed", sub: "at once", tone: "good", end: true },
      { id: "sweep", name: "waits for the sweep", sub: "up to 60 s", tone: "caution", under: "closed" },
    ],
    transitions: [
      { from: "open", to: "closed", label: "close" },
      { from: "closed", to: "gone", label: "now", tone: "good" },
      { from: "closed", to: "sweep", label: "before", tone: "caution", dashed: true },
      { from: "sweep", to: "gone", label: "sweep runs", tone: "caution", dashed: true },
    ],
  }),
  "```",
].join("\n");

const FILES = [
  { path: "src/service/reaper.rs", add: 31, del: 9 },
  { path: "src/service/ws_close.rs", add: 14, del: 3 },
  { path: "src/service/connections.rs", add: 3, del: 0 },
  { path: "tests/row_outlives_socket.rs", add: 22, del: 0 },
  { path: "docs/connections.md", add: 6, del: 2 },
] as const;

const HUNK: readonly { sign: " " | "+" | "-"; text: string }[] = [
  { sign: " ", text: "fn on_close(&mut self, id: ConnId) {" },
  { sign: "-", text: "    self.closed.insert(id);" },
  { sign: "+", text: "    if let Some(conn) = self.connections.remove(&id) {" },
  { sign: "+", text: "        self.push(Event::Closed(conn.id));" },
  { sign: "+", text: "    }" },
  { sign: " ", text: "}" },
];

const CHECKS = [
  { what: "The service's unit tests", how: "212 tests", done: true },
  { what: "Arthur Server's tests", how: "64 tests", done: true },
  { what: "Quit and kill, on the real apps", how: "3 app-tests", done: true },
  { what: "The reproduction", how: "red before the fix, green after", done: true },
  { what: "A server Mac that goes to sleep", how: "not tested", done: false },
] as const;

/** The session's earlier turns, for the glance. */
const EARLIER = [
  { prompt: "What does Arthur Server show when nobody is connected?", outcome: "An empty list, with a line saying so. Nothing changed.", facts: ["3 files read", "22s"], kinds: [["look", 22]] },
  { prompt: "Add the Mac's name to each row.", outcome: "Each row now names its Mac.", facts: ["2 files changed", "64 tests", "2m 10s"], kinds: [["look", 30], ["change", 55], ["run", 45]] },
  { prompt: "Drop the seconds from the time, it's distracting.", outcome: "Times read 4 min, not 4 min 12 s.", facts: ["1 file changed", "40s"], kinds: [["look", 8], ["change", 20], ["run", 12]] },
] as const;

// ---------------------------------------------------------------------------
// Reading the turn
// ---------------------------------------------------------------------------

type Moment = "running" | "done" | "asks";

/** An act as far as it has got. */
interface Shown {
  act: Act;
  calls: readonly Call[];
  running: boolean;
}

/** While it runs, the turn is one call into its last act: the unit tests. */
function shownActs(moment: Moment): readonly Shown[] {
  return ACTS.map((act, i) => {
    const last = i === ACTS.length - 1;
    const running = moment === "running" && last;
    return { act, calls: running ? act.calls.slice(0, 1) : act.calls, running };
  });
}

const secsOf = (calls: readonly Call[]): number => calls.reduce((sum, one) => sum + one.secs, 0);

function clock(secs: number): string {
  const whole = Math.round(secs);
  return whole < 60 ? `${whole}s` : `${Math.floor(whole / 60)}m ${String(whole % 60).padStart(2, "0")}s`;
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** What a run of calls did, counted: no model writes this. */
function tally(calls: readonly Call[]): string {
  const count = (tools: readonly string[]): number => calls.filter((one) => tools.includes(one.tool)).length;
  const reads = count(["Read"]);
  const searches = count(["Grep"]);
  const edits = count(["Edit", "Write"]);
  const runs = count(["Bash"]);
  return [
    reads > 0 ? `read ${plural(reads, "file")}` : null,
    searches > 0 ? `searched ${plural(searches, "time")}` : null,
    edits > 0 ? `made ${plural(edits, "edit")}` : null,
    runs > 0 ? `ran ${plural(runs, "command")}` : null,
  ]
    .filter((part) => part !== null)
    .join(", ");
}

/** How a run stands: the unit tests are 140 in while the turn runs. */
function runFigure(run: Run, live: boolean): { state: TugProgressFigureState; passed: number; count: string; time: string } {
  if (live) return { state: "running", passed: 140, count: `140 of ${plural(run.total, run.unit)}`, time: "25s" };
  return {
    state: run.failed > 0 ? "failed" : "passed",
    passed: run.total - run.failed,
    count: plural(run.total, run.unit),
    time: clock(run.secs),
  };
}

type Go = (where: string) => void;

// ---------------------------------------------------------------------------
// Pieces every altitude shares
// ---------------------------------------------------------------------------

function Said({ text, strong }: { text: string; strong?: boolean }): React.ReactElement {
  return (
    <p className="mk-ra-words" data-strong={strong === true ? "" : undefined}>
      <TugInlineMarkdown text={text} />
    </p>
  );
}

function RunFigure({ run, live, line }: { run: Run; live: boolean; line?: boolean }): React.ReactElement {
  const figure = runFigure(run, live);
  return (
    <TugProgressFigure
      className="mk-ra-figure"
      label={run.label}
      state={figure.state}
      count={figure.count}
      time={figure.time}
      failed={live ? 0 : run.failed}
      layout={line === true ? "line" : "track"}
      description={live ? "reaper::drops_on_close" : run.failed > 0 ? "row_outlives_socket: the row was still there" : "Finished"}
      track={{ kind: "items", total: run.total, passed: figure.passed, failed: live ? 0 : run.failed }}
    />
  );
}

/** One call: a block as today draws it, or one quiet row in plain words. */
function CallLine({ one, look, live }: { one: Call; look: "block" | "row"; live: boolean }): React.ReactElement {
  return (
    <div className="mk-ra-call" data-look={look}>
      <div className="mk-ra-call-head">
        <TugProgressIndicator
          variant="pulsing-dot"
          size={look === "block" ? 10 : 8}
          tone={live ? "action" : "success"}
          state={live ? "running" : "completed"}
          aria-label={live ? "running" : "done"}
        />
        <span className="mk-ra-call-tool">{one.tool}</span>
        <span className="mk-ra-call-text" data-mono={look === "block" ? "" : undefined}>
          {look === "block" ? one.text : one.why}
        </span>
        <span className="mk-ra-call-time">{live ? "running" : clock(one.secs)}</span>
      </div>
      {one.run !== undefined && look === "block" ? <RunFigure run={one.run} live={live} /> : null}
    </div>
  );
}

/**
 * The turn's time as one line. Each act is a group as wide as the time it
 * took, and each call in it a segment in the colour of its kind.
 */
function Ribbon({ shown, moment, small }: { shown: readonly Shown[]; moment: Moment; small?: boolean }): React.ReactElement {
  return (
    <div className="mk-ra-ribbon" data-small={small === true ? "" : undefined} role="img" aria-label="The turn's time, by kind of work">
      {shown.map(({ act, calls }) => (
        <span key={act.title} className="mk-ra-ribbon-act" style={{ flexGrow: secsOf(calls) }} title={`${act.title} · ${clock(secsOf(calls))}`}>
          {calls.map((one, i) => (
            <span key={i} className="mk-ra-ribbon-seg" data-kind={one.kind} style={{ flexGrow: one.secs }} />
          ))}
        </span>
      ))}
      {moment === "running" ? <span className="mk-ra-ribbon-now" /> : null}
      {moment === "asks" ? <span className="mk-ra-ribbon-seg" data-kind="wait" style={{ flexGrow: 40 }} title="Waiting on you" /> : null}
    </div>
  );
}

const LEGEND: readonly { kind: string; label: string }[] = [
  { kind: "look", label: "looking" },
  { kind: "change", label: "changing" },
  { kind: "run", label: "running" },
  { kind: "wait", label: "waiting on you" },
];

function Legend({ moment }: { moment: Moment }): React.ReactElement {
  return (
    <div className="mk-ra-legend">
      {LEGEND.filter((one) => one.kind !== "wait" || moment === "asks").map((one) => (
        <span key={one.kind} className="mk-ra-legend-item">
          <span className="mk-ra-ribbon-seg" data-kind={one.kind} />
          {one.label}
        </span>
      ))}
    </div>
  );
}

/** A question the turn is stopped on, answered where it stands. */
function Question({ go }: { go: Go }): React.ReactElement {
  const [pick, setPick] = useState<string | null>(null);
  const picked = QUESTION.options.find((one) => one.value === pick);
  return (
    <div className="mk-ra-ask" data-answered={picked !== undefined ? "" : undefined}>
      <div className="mk-ra-ask-head">
        <CircleHelp size={14} />
        <span>{picked !== undefined ? "You answered" : "Needs you"}</span>
      </div>
      <Said text={QUESTION.text} strong />
      <div className="mk-ra-ask-options">
        {QUESTION.options.map((one) => (
          <div key={one.value} className="mk-ra-ask-option">
            <TugPushButton
              size="sm"
              emphasis={pick === one.value || (pick === null && one.lean === true) ? "filled" : "outlined"}
              role="action"
              onClick={() => {
                setPick(one.value);
                go(`the session, as your next message: "${one.label}"`);
              }}
            >
              {one.label}
            </TugPushButton>
            <span className="mk-ra-quiet">{one.why}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Today, and A · Folded
// ---------------------------------------------------------------------------

/** Today's order: prose, then every call. Folded, a run of calls is one line of counts. */
function Log({ shown, folded }: { shown: readonly Shown[]; folded: boolean }): React.ReactElement {
  return (
    <div className="mk-ra-log">
      {shown.map(({ act, calls, running }) => (
        <React.Fragment key={act.title}>
          <Said text={act.before} />
          {folded ? <FoldedRun calls={calls} running={running} /> : null}
          {folded
            ? calls
                .filter((one) => one.run !== undefined)
                .map((one, i) => <RunFigure key={i} run={one.run as Run} live={running} />)
            : calls.map((one, i) => <CallLine key={i} one={one} look="block" live={running && i === calls.length - 1} />)}
        </React.Fragment>
      ))}
    </div>
  );
}

function FoldedRun({ calls, running }: { calls: readonly Call[]; running: boolean }): React.ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <div className="mk-ra-folded">
      <TugFoldHeader className="mk-ra-fold" open={open} chevron="leading" chevronSize="xs" onOpenChange={setOpen}>
        <span className="mk-ra-quiet">{`${plural(calls.length, "call")} · ${tally(calls)} · ${clock(secsOf(calls))}`}</span>
      </TugFoldHeader>
      {open ? (
        <div className="mk-ra-calls">
          {calls.map((one, i) => (
            <CallLine key={i} one={one} look="row" live={running && i === calls.length - 1} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// B · Acts
// ---------------------------------------------------------------------------

function ActRow({ one }: { one: Shown }): React.ReactElement {
  const [open, setOpen] = useState(false);
  const { act, calls, running } = one;
  const runs = calls.filter((item) => item.run !== undefined);
  return (
    <li className="mk-ra-act" data-running={running ? "" : undefined}>
      <TugFoldHeader className="mk-ra-act-head" open={open} chevron="trailing" chevronSize="xs" onOpenChange={setOpen}>
        <TugProgressIndicator
          variant="pulsing-dot"
          size={10}
          tone={running ? "action" : "success"}
          state={running ? "running" : "completed"}
          aria-label={running ? "running" : "done"}
        />
        <span className="mk-ra-act-title">{act.title}</span>
        <span className="mk-ra-act-facts">{`${tally(calls)} · ${clock(secsOf(calls))}`}</span>
      </TugFoldHeader>
      {runs.length > 0 ? (
        <div className="mk-ra-act-runs">
          {runs.map((item, i) => (
            <RunFigure key={i} run={item.run as Run} live={running} line />
          ))}
        </div>
      ) : null}
      {open ? (
        <div className="mk-ra-calls">
          {calls.map((item, i) => (
            <CallLine key={i} one={item} look="row" live={running && i === calls.length - 1} />
          ))}
        </div>
      ) : null}
    </li>
  );
}

function Acts({ shown, moment }: { shown: readonly Shown[]; moment: Moment }): React.ReactElement {
  return (
    <div className="mk-ra-acts">
      <Ribbon shown={shown} moment={moment} />
      <Legend moment={moment} />
      <ol className="mk-ra-act-list">
        {shown.map((one) => (
          <ActRow key={one.act.title} one={one} />
        ))}
      </ol>
    </div>
  );
}

// ---------------------------------------------------------------------------
// C · Report
// ---------------------------------------------------------------------------

/** How many lines of a file's change were added and removed, as five cells. */
function ChangeBar({ add, del }: { add: number; del: number }): React.ReactElement {
  const cells = 5;
  const added = Math.max(del > 0 ? 1 : cells, Math.round((add / Math.max(1, add + del)) * cells));
  return (
    <span className="mk-ra-bar" aria-hidden="true">
      {Array.from({ length: cells }, (_, i) => (
        <span key={i} data-sign={i < Math.min(cells, added) ? "+" : "-"} />
      ))}
    </span>
  );
}

function Changes(): React.ReactElement {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ul className="mk-ra-rows">
      {FILES.map((file) => (
        <li key={file.path}>
          <TugPressable className="mk-ra-row" onClick={() => setOpen(open === file.path ? null : file.path)}>
            <span className="mk-ra-path">{file.path}</span>
            <span className="mk-ra-plus">{`+${file.add}`}</span>
            <span className="mk-ra-minus">{`−${file.del}`}</span>
            <ChangeBar add={file.add} del={file.del} />
          </TugPressable>
          {open === file.path ? (
            <pre className="mk-ra-hunk">
              {HUNK.map((line, i) => (
                <span key={i} data-sign={line.sign}>{`${line.sign} ${line.text}\n`}</span>
              ))}
            </pre>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function Checks({ go }: { go: Go }): React.ReactElement {
  return (
    <ul className="mk-ra-rows">
      {CHECKS.map((one) => (
        <li key={one.what} className="mk-ra-row" data-open={one.done ? undefined : ""}>
          <TugProgressIndicator
            variant="pulsing-dot"
            size={8}
            tone={one.done ? "success" : "caution"}
            state={one.done ? "completed" : "stopped"}
            aria-label={one.done ? "checked" : "not checked"}
          />
          <span className="mk-ra-check-what">{one.what}</span>
          <span className="mk-ra-quiet">{one.how}</span>
          {one.done ? null : (
            <TugPushButton size="xs" emphasis="outlined" onClick={() => go(`this session's composer, unsent: "Test ${one.what.toLowerCase()}."`)}>
              Check It Now
            </TugPushButton>
          )}
        </li>
      ))}
    </ul>
  );
}

function ReadList(): React.ReactElement {
  const paths = [...new Set(ACTS.flatMap((act) => act.calls).filter((one) => one.tool === "Read").map((one) => one.text))];
  return (
    <ul className="mk-ra-rows" data-columns="">
      {paths.map((path) => (
        <li key={path} className="mk-ra-row">
          <span className="mk-ra-path">{path}</span>
        </li>
      ))}
    </ul>
  );
}

type Receipt = "changed" | "checked" | "read" | "work";

function Report({ shown, moment, go }: { shown: readonly Shown[]; moment: Moment; go: Go }): React.ReactElement {
  const [open, setOpen] = useState<Receipt | null>(null);
  const running = moment === "running";
  const calls = shown.flatMap((one) => one.calls);
  const add = FILES.reduce((sum, file) => sum + file.add, 0);
  const del = FILES.reduce((sum, file) => sum + file.del, 0);
  const receipts: readonly { value: Receipt; icon: React.ReactNode; big: string; label: string; under: React.ReactNode }[] = [
    {
      value: "changed",
      icon: <FileDiff size={14} />,
      big: running ? "3" : String(FILES.length),
      label: "files changed",
      under: (
        <>
          <span className="mk-ra-plus">{`+${running ? 70 : add}`}</span>
          <span className="mk-ra-minus">{`−${running ? 12 : del}`}</span>
        </>
      ),
    },
    {
      value: "checked",
      icon: <CheckCheck size={14} />,
      big: running ? "140" : "277",
      label: running ? "of 212 tests so far" : "tests passed",
      under: running ? "app-tests still to run" : "3 app-tests · 1 thing not checked",
    },
    { value: "read", icon: <BookOpen size={14} />, big: "10", label: "files read", under: "5 searches" },
    {
      value: "work",
      icon: <Activity size={14} />,
      big: String(calls.length),
      label: "calls",
      under: <Ribbon shown={shown} moment={moment} small />,
    },
  ];
  return (
    <div className="mk-ra-report">
      <div className="mk-ra-report-head">
        <TugBadge size="sm" emphasis="tinted" role={running ? "action" : moment === "asks" ? "caution" : "success"}>
          {running ? "Working" : moment === "asks" ? "Done, with a question" : "Done and checked"}
        </TugBadge>
        <TugMetaRun parts={[clock(secsOf(calls)), running ? "step 4 of 4" : "148K tokens"]} separator="bullet" />
      </div>
      <h3 className="mk-ra-headline">{running ? "Proving the fix on the tests and on the real apps." : HEADLINE}</h3>
      {running ? <RunFigure run={UNIT_RUN} live /> : null}
      {moment === "asks" ? <Question go={go} /> : null}

      <div className="mk-ra-receipts">
        {receipts.map((one) => (
          <TugPressable
            key={one.value}
            className="mk-ra-receipt"
            data-open={open === one.value ? "" : undefined}
            aria-expanded={open === one.value}
            onClick={() => setOpen(open === one.value ? null : one.value)}
          >
            <span className="mk-ra-receipt-top">
              {one.icon}
              <span className="mk-ra-receipt-big">{one.big}</span>
              <span className="mk-ra-receipt-label">{one.label}</span>
            </span>
            <span className="mk-ra-receipt-under">{one.under}</span>
          </TugPressable>
        ))}
      </div>
      {open !== null ? (
        <div className="mk-ra-panel">
          {open === "changed" ? <Changes /> : null}
          {open === "checked" ? <Checks go={go} /> : null}
          {open === "read" ? <ReadList /> : null}
          {open === "work" ? <Acts shown={shown} moment={moment} /> : null}
        </div>
      ) : null}

      {running ? null : (
        <div className="mk-ra-answer">
          {ANSWER.map((para) => (
            <Said key={para} text={para} />
          ))}
          <TugMarkdownBlock className="mk-ra-markdown" initialText={DIAGRAM} />
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// D · Glance
// ---------------------------------------------------------------------------

function Glance({ shown, moment, go }: { shown: readonly Shown[]; moment: Moment; go: Go }): React.ReactElement {
  const calls = shown.flatMap((one) => one.calls);
  const running = moment === "running";
  return (
    <ol className="mk-ra-glance">
      {EARLIER.map((turn, n) => (
        <li key={turn.prompt}>
          <TugPressable className="mk-ra-glance-row" onClick={() => go(`turn ${n + 1}, opened as its report`)}>
            <span className="mk-ra-glance-n">{n + 1}</span>
            <span className="mk-ra-glance-said">
              <span className="mk-ra-quiet">{turn.prompt}</span>
              <span className="mk-ra-glance-outcome">{turn.outcome}</span>
            </span>
            <span className="mk-ra-glance-facts">
              <TugMetaRun parts={[...turn.facts]} separator="bullet" />
              <span className="mk-ra-ribbon" data-small="">
                {turn.kinds.map(([kind, secs]) => (
                  <span key={kind} className="mk-ra-ribbon-seg" data-kind={kind} style={{ flexGrow: secs }} />
                ))}
              </span>
            </span>
          </TugPressable>
        </li>
      ))}
      <li>
        <TugPressable className="mk-ra-glance-row" data-moment={moment} onClick={() => go("turn 4, opened as its report")}>
          <span className="mk-ra-glance-n">{EARLIER.length + 1}</span>
          <span className="mk-ra-glance-said">
            <span className="mk-ra-quiet">{PROMPT}</span>
            <span className="mk-ra-glance-outcome">
              {running ? "Proving the fix: unit tests, 140 of 212." : HEADLINE}
              {moment === "asks" ? (
                <TugBadge size="2xs" emphasis="tinted" role="caution">
                  Needs you
                </TugBadge>
              ) : null}
            </span>
          </span>
          <span className="mk-ra-glance-facts">
            <TugMetaRun
              parts={running ? ["3 files changed", clock(secsOf(calls))] : ["5 files changed", "277 tests", clock(secsOf(calls))]}
              separator="bullet"
            />
            <Ribbon shown={shown} moment={moment} small />
          </span>
        </TugPressable>
      </li>
    </ol>
  );
}

// ---------------------------------------------------------------------------
// The turn, at an altitude
// ---------------------------------------------------------------------------

type Altitude = "today" | "folded" | "acts" | "report" | "glance";

const ALTITUDES: readonly { value: Altitude; label: string; note: string }[] = [
  {
    value: "today",
    label: "Today",
    note: "Every call is a block, in the order it ran. Forty-one of them stand between the question and its answer.",
  },
  {
    value: "folded",
    label: "A · Folded",
    note: "The same order. Each run of calls is one line of counts read from the calls, and only a run that reported progress stays standing. The session's remarks between runs are kept.",
  },
  {
    value: "acts",
    label: "B · Acts",
    note: "The calls are grouped by what they were for. An act's title is its first call's plain-words line, or a name the session gave it. The ribbon is the turn's time: a group an act, a segment a call, a colour a kind of work.",
  },
  {
    value: "report",
    label: "C · Report",
    note: "The outcome leads, in the session's own first sentence. Four receipts, each read from the calls, open to what changed, what was checked, what was read, and the work. The answer follows.",
  },
  {
    value: "glance",
    label: "D · Glance",
    note: "The whole session, a line a turn: what was asked, what came of it, and whether it wants you. A press opens a turn as its report.",
  },
];

const MOMENTS = [
  { value: "running", label: "Running" },
  { value: "done", label: "Done" },
  { value: "asks", label: "Asks You" },
];

const isAltitude = (value: string): value is Altitude => ALTITUDES.some((one) => one.value === value);
const isMoment = (value: string): value is Moment => MOMENTS.some((one) => one.value === value);

function Turn({ altitude, moment, go }: { altitude: Altitude; moment: Moment; go: Go }): React.ReactElement {
  const shown = shownActs(moment);
  if (altitude === "glance") return <Glance shown={shown} moment={moment} go={go} />;
  const log = altitude === "today" || altitude === "folded";
  return (
    <div className="mk-ra-turn">
      <TugTranscriptEntry participant="user" identifier="You" timestamp="9:12 AM" body={<Said text={PROMPT} />} />
      <TugTranscriptEntry
        participant="assistant"
        identifier="Fable"
        timestamp={moment === "running" ? "working" : "9:19 AM"}
        body={
          <div className="mk-ra-response">
            {log ? <Log shown={shown} folded={altitude === "folded"} /> : null}
            {altitude === "acts" ? <Acts shown={shown} moment={moment} /> : null}
            {altitude === "report" ? <Report shown={shown} moment={moment} go={go} /> : null}
            {altitude !== "report" && moment !== "running" ? (
              <div className="mk-ra-answer">
                {ANSWER.map((para) => (
                  <Said key={para} text={para} />
                ))}
                {altitude === "acts" ? <TugMarkdownBlock className="mk-ra-markdown" initialText={DIAGRAM} /> : null}
                {moment === "asks" ? <Question go={go} /> : null}
              </div>
            ) : null}
          </div>
        }
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pieces a reader can act on
// ---------------------------------------------------------------------------

const GRACES = [
  { value: "0", label: "At Once" },
  { value: "3", label: "3 s" },
  { value: "9", label: "9 s" },
];

/** The chart the dial redraws: the product's own chart engine, given new numbers. */
function graceChart(grace: number): string {
  return [
    "```tugchart",
    JSON.stringify({
      tugchart: 1,
      form: "bar",
      orient: "horizontal",
      motion: "none",
      title: grace === 0 ? "Every row goes at once" : `A killed app's row waits ${grace} s for it to come back`,
      unit: "seconds a row outlives its app",
      format: "secs",
      categories: ["quit", "killed", "network drop"],
      series: [
        { name: "before", values: [31, 34, 38] },
        { name: "after", values: [0.2, grace + 0.3, grace + 0.3], role: "good" },
      ],
    }),
    "```",
  ].join("\n");
}

function Dial({ senderId, grace, go }: { senderId: string; grace: string; go: Go }): React.ReactElement {
  return (
    <div className="mk-ra-piece-body">
      <div className="mk-ra-dial">
        <span className="mk-ra-check-what">Wait for a killed app</span>
        <TugSegmentedControl size="sm" items={GRACES} value={grace} senderId={senderId} aria-label="Grace" />
        <TugPushButton
          size="sm"
          emphasis="filled"
          role="action"
          disabled={grace === "0"}
          onClick={() => go(`the session, as your next message: "Wait ${grace} s before dropping a killed app's row."`)}
        >
          Apply
        </TugPushButton>
      </div>
      <TugMarkdownBlock key={grace} className="mk-ra-markdown" initialText={graceChart(Number(grace))} />
    </div>
  );
}

const COMMAND = 'just db-inspect sessions "SELECT count(*) FROM connections WHERE closed_at IS NULL"';

function RunOffer({ go }: { go: Go }): React.ReactElement {
  const [ran, setRan] = useState(false);
  const [attached, setAttached] = useState(false);
  return (
    <div className="mk-ra-piece-body">
      <div className="mk-ra-offer">
        <span className="mk-ra-offer-sign">$</span>
        <code className="mk-ra-offer-command">{COMMAND}</code>
        <TugPushButton size="xs" emphasis="ghost" subtype="icon" icon={<Play />} aria-label="Run" onClick={() => setRan(true)} />
        <TugPushButton size="xs" emphasis="ghost" subtype="icon" icon={<Copy />} aria-label="Copy" onClick={() => go("the clipboard")} />
      </div>
      {ran ? (
        <div className="mk-ra-result">
          <pre className="mk-ra-output">0</pre>
          <div className="mk-ra-result-foot">
            <span className="mk-ra-quiet">exit 0 · 0.4s · no connection is left open</span>
            <TugPushButton
              size="xs"
              emphasis={attached ? "tinted" : "outlined"}
              subtype="icon-text"
              icon={<Paperclip />}
              onClick={() => {
                setAttached(true);
                go("this session's composer, as an attachment to your next message");
              }}
            >
              {attached ? "Attached" : "Hand Back to the Session"}
            </TugPushButton>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Piece({ title, standing, note, children }: { title: string; standing: "new" | "today"; note: string; children: React.ReactNode }): React.ReactElement {
  return (
    <div className="mk-ra-piece">
      <div className="mk-ra-piece-head">
        <span className="mk-ra-piece-title">{title}</span>
        <TugBadge size="2xs" emphasis={standing === "new" ? "tinted" : "outlined"} role={standing === "new" ? "accent" : "inherit"}>
          {standing === "new" ? "New" : "Drawn today"}
        </TugBadge>
      </div>
      <p className="mk-ra-note">{note}</p>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The card
// ---------------------------------------------------------------------------

function MockupResponseAltitudes(): React.ReactElement {
  const [altitude, setAltitude] = useState<Altitude>("report");
  const [moment, setMoment] = useState<Moment>("done");
  const [grace, setGrace] = useState("3");
  const [said, setSaid] = useState<string | null>(null);
  const altitudeId = useId();
  const momentId = useId();
  const graceId = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: {
      [altitudeId]: (value) => {
        if (isAltitude(value)) setAltitude(value);
      },
      [momentId]: (value) => {
        if (isMoment(value)) setMoment(value);
      },
      [graceId]: (value) => setGrace(value),
    },
  });
  const go: Go = (where) => setSaid(`This would go to ${where}.`);
  const note = ALTITUDES.find((one) => one.value === altitude)?.note;

  return (
    <ResponderScope>
      <div className="mk-content" ref={responderRef as (el: HTMLDivElement | null) => void}>
        <section className="mk-section">
          <h2 className="mk-section-title">One turn, five altitudes</h2>
          <div className="mk-ra-controls">
            <TugSegmentedControl
              size="sm"
              items={ALTITUDES.map(({ value, label }) => ({ value, label }))}
              value={altitude}
              senderId={altitudeId}
              aria-label="Altitude"
            />
            <TugSegmentedControl size="sm" items={MOMENTS} value={moment} senderId={momentId} aria-label="Moment" />
          </div>
          <p className="mk-ra-note">{note}</p>
          <div className="mk-ra-card">
            <Turn key={`${altitude} ${moment}`} altitude={altitude} moment={moment} go={go} />
          </div>
        </section>

        <section className="mk-section">
          <h2 className="mk-section-title">Pieces a reader can act on</h2>
          <div className="mk-ra-pieces">
            <Piece
              title="A decision"
              standing="new"
              note="A question is answered where it stands, and the answer is sent as the next message. The option the session leans to is the filled one."
            >
              <Question go={go} />
            </Piece>
            <Piece
              title="What changed"
              standing="new"
              note="Every file the turn changed, read from its edits. A row opens to the diff, so the edit blocks need not stand in the transcript."
            >
              <Changes />
            </Piece>
            <Piece
              title="What was checked, and what was not"
              standing="new"
              note="The gap is a row like any other, and it carries the press that closes it: a prompt put in the composer, unsent."
            >
              <Checks go={go} />
            </Piece>
            <Piece
              title="A dial"
              standing="new"
              note="A choice with a number in it. The figure is redrawn as the dial moves, and Apply sends the choice as a message."
            >
              <Dial senderId={graceId} grace={grace} go={go} />
            </Piece>
            <Piece
              title="A command, and its result handed back"
              standing="today"
              note="The offer is drawn today. What is new is the press that hands the result to the session, in place of a paste."
            >
              <RunOffer go={go} />
            </Piece>
          </div>
        </section>

        {said !== null ? <p className="mk-ra-note mk-ra-foot">{said}</p> : null}
      </div>
    </ResponderScope>
  );
}

export const mockup: MockupDef = {
  name: "response-altitudes",
  title: "Response Altitudes",
  blurb: "When a turn makes forty tool calls, what should the response show in place of forty blocks?",
  icon: "Layers",
  size: {
    min: { width: 520, height: 400 },
    preferred: { width: 820, height: 760 },
  },
  component: () => <MockupResponseAltitudes />,
};
