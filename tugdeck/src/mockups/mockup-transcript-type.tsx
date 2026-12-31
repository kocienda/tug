/**
 * mockup-transcript-type.tsx — can ten roles of text, each set once, make the
 * whole transcript read as one design?
 *
 * The transcript's type was set one surface at a time: a time is drawn six
 * ways, a row's name is a size under the words beside it, and the code face
 * stands at the size of the sans it sits in and so looks larger. This mockup
 * proposes a description that is about meaning instead:
 *
 *   - the **face** says what kind of text it is (words, bytes as typed, a
 *     thought, a heading);
 *   - the **size** says how deep it stands (who speaks, the transcript's own
 *     line, the inside of a block, a measure), never what kind it is;
 *   - the **weight** says whether it names a thing or says something;
 *   - the **color** says its rank.
 *
 * Ten roles come of that, and the code face is always one pixel under the
 * words beside it. The transcript in the card is drawn by hand from those ten
 * and from nothing else, so that every piece of text in it can be traced to
 * one role: it is a sheet of type, and stands in for no component. Its order
 * of blocks is the one twelve recent sessions most often hold, counted in the
 * last section.
 *
 * Three sets of specimens stand on the roles. The first transcript is a
 * working turn, the reports are five calls that failed, and the second
 * transcript is a prompt and its answer. Their words, names, paths and
 * messages are taken from recent sessions of this project.
 *
 * Nothing here moves: the transcript is one pose.
 */

import "./mockup.css";
import "./mockup-transcript-type.css";

import {
  Bot,
  Check,
  ChevronsDown,
  ChevronsUp,
  CircleCheck,
  ClipboardCheck,
  Copy,
  GitCommitHorizontal,
  Layers,
  Lightbulb,
  Share,
  ShipWheel,
  SquareTerminal,
  User,
  Wrench,
} from "lucide-react";
import React from "react";

import {
  TugProgressIndicator,
  type TugProgressIndicatorState,
  type TugProgressIndicatorTone,
} from "@/components/tugways/tug-progress-indicator";

import type { MockupDef } from "./mockup-registry";

// ---------------------------------------------------------------------------
// The roles
// ---------------------------------------------------------------------------

type Role = "speaker" | "heading" | "prose" | "thought" | "name" | "line" | "aside" | "literal" | "measure" | "key";

/**
 * A color that is not the role's own: code in prose, a thing that opens, an
 * outcome, or a literal standing beside the point.
 */
type Tone = "code" | "link" | "good" | "bad" | "caution" | "muted";

interface TProps {
  r: Role;
  tone?: Tone;
  children: React.ReactNode;
}

/** One piece of text, in one role. */
function T({ r, tone, children }: TProps): React.ReactElement {
  return (
    <span data-role={r} data-tone={tone}>
      {children}
    </span>
  );
}

interface RoleRow {
  role: Role;
  specimen: React.ReactNode;
  spec: string;
  where: string;
}

const ROLES: readonly RoleRow[] = [
  { role: "speaker", specimen: "Opus 5.6", spec: "sans 15 semibold", where: "Who is speaking, at the head of an entry." },
  { role: "heading", specimen: "What changed", spec: "condensed 15 semibold", where: "A heading inside an answer." },
  {
    role: "prose",
    specimen: "Every check of the step has passed.",
    spec: "sans 14 regular, 1.55",
    where: "What is said, to be read: an answer, a prompt.",
  },
  {
    role: "thought",
    specimen: "Both suites pass now, but the traced view only runs in window tests.",
    spec: "sans 14 italic, 1.45",
    where: "What was thought. Italic is its whole mark, shut or open.",
  },
  {
    role: "name",
    specimen: "Changed",
    spec: "sans semibold, at its depth",
    where: "What a thing is called: a tool, a run, a step, a bold lead, a column.",
  },
  {
    role: "line",
    specimen: "Compare every page with the set kept before",
    spec: "sans regular, at its depth",
    where: "What a row did, in plain words.",
  },
  {
    role: "aside",
    specimen: "Close step 3",
    spec: "sans regular, muted",
    where: "Words beside the point: a quiet line, a record's detail.",
  },
  {
    role: "literal",
    specimen: "tests/test_slak_trace.m",
    spec: "mono regular, one pixel under",
    where: "Bytes as typed: a command, a path, a hash, output, code.",
  },
  {
    role: "measure",
    specimen: "1m 29s",
    spec: "sans 11 medium, tabular, muted",
    where: "A time, a count, a size, a clock. One look, wherever it stands.",
  },
  {
    role: "key",
    specimen: "Worktree",
    spec: "sans 11 semibold, capitals, muted",
    where: "The name of a field or of a press.",
  },
];

// ---------------------------------------------------------------------------
// Pieces of the transcript
// ---------------------------------------------------------------------------

const ICON_PX = 14;

type State = "passed" | "failed" | "running";

const DOT: Record<State, { tone: TugProgressIndicatorTone; state: TugProgressIndicatorState }> = {
  passed: { tone: "success", state: "completed" },
  failed: { tone: "danger", state: "aborted" },
  running: { tone: "action", state: "running" },
};

/** The dot a row wears. */
function Dot({ state = "passed" }: { state?: State }): React.ReactElement {
  return (
    <span className="mk-ty-mark">
      <TugProgressIndicator variant="pulsing-dot" size={ICON_PX} {...DOT[state]} aria-label={state} />
    </span>
  );
}

/** A measure, or one in an outcome's color. */
type Measure = string | { text: string; tone: Tone };

function measureOf(m: Measure): React.ReactElement {
  const text = typeof m === "string" ? m : m.text;
  return (
    <T key={text} r="measure" tone={typeof m === "string" ? undefined : m.tone}>
      {text}
    </T>
  );
}

/** A row's presses: Copy, the command, the fold. */
function Presses({ open = false, command = true }: { open?: boolean; command?: boolean }): React.ReactElement {
  return (
    <span className="mk-ty-trail" data-part="presses" aria-hidden="true">
      <Copy size={ICON_PX} />
      {command ? <SquareTerminal size={ICON_PX} /> : null}
      {open ? <ChevronsUp size={ICON_PX} /> : <ChevronsDown size={ICON_PX} />}
    </span>
  );
}

interface RowProps {
  /** The tool's name, for a row that is not a command. */
  name?: string;
  /** What it did, in plain words. */
  line?: string;
  /** What it ran or read, as typed. */
  literal?: string;
  /** Its measures, in order. */
  measures?: readonly Measure[];
  state?: State;
  open?: boolean;
  children?: React.ReactNode;
}

/** One call: a band, and what stands under it. */
function Row({
  name,
  line,
  literal,
  measures = [],
  state = "passed",
  open = false,
  children,
}: RowProps): React.ReactElement {
  return (
    <div className="mk-ty-block">
      <div className="mk-ty-band">
        <Dot state={state} />
        <span data-part="words">
          {name !== undefined ? <T r="name">{name}</T> : null}
          {line !== undefined ? <T r="line">{line}</T> : null}
          {literal !== undefined ? <T r="literal">{literal}</T> : null}
        </span>
        {measures.length > 0 ? <span className="mk-ty-trail">{measures.map(measureOf)}</span> : null}
        <Presses open={open} command={name === undefined} />
      </div>
      {children}
    </div>
  );
}

/** A report's rows, under the row that ran it. */
function Rows({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <div className="mk-ty-well" data-holds="rows" data-depth="inner">
      {children}
    </div>
  );
}

interface RunProps {
  /** A run's label, or a result's name. */
  name: string;
  /** Sets the name as a literal: a file's or a test's. */
  mono?: boolean;
  state?: State;
  /** How many rows it stands under. */
  level?: 0 | 1 | 2;
  /** How a result came out: `PASS`. */
  verdict?: string;
  /** What is in hand, or how it ended. */
  says?: string;
  /** Sets `says` as a literal: a check's or a test's name. */
  saysMono?: boolean;
  count?: string;
  /** How many failed, after the count. */
  failed?: string;
  time?: string;
}

/** One row of a report: a run, or one of its results. */
function Run({
  name,
  mono = false,
  state = "passed",
  level = 0,
  verdict,
  says,
  saysMono = false,
  count,
  failed,
  time,
}: RunProps): React.ReactElement {
  return (
    <div className="mk-ty-run" data-level={level}>
      <Dot state={state} />
      <span data-part="words">
        {mono ? <T r="literal">{name}</T> : <T r="name">{name}</T>}
        {verdict !== undefined ? (
          <T r="key" tone={state === "failed" ? "bad" : "good"}>
            {verdict}
          </T>
        ) : null}
        {says === undefined ? null : saysMono ? (
          <T r="literal" tone="muted">
            {says}
          </T>
        ) : (
          <T r="aside">{says}</T>
        )}
      </span>
      {count !== undefined || failed !== undefined ? (
        <span className="mk-ty-trail">
          {count !== undefined ? <T r="measure">{count}</T> : null}
          {failed !== undefined ? (
            <T r="measure" tone="bad">
              {failed}
            </T>
          ) : null}
        </span>
      ) : null}
      {time !== undefined ? (
        <span className="mk-ty-trail">
          <T r="measure">{time}</T>
        </span>
      ) : null}
    </div>
  );
}

/** A failure's words, under the row that failed. */
function Fail({ level = 1, children }: { level?: 0 | 1 | 2; children: React.ReactNode }): React.ReactElement {
  return (
    <div className="mk-ty-fail" data-level={level}>
      {children}
    </div>
  );
}

/** A failure's message, as it was printed. */
function Printed({ children }: { children: string }): React.ReactElement {
  return (
    <pre>
      <T r="literal" tone="muted">
        {children}
      </T>
    </pre>
  );
}

/** A record line or a quiet line: an icon, then words. */
function Record({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }): React.ReactElement {
  return (
    <div className="mk-ty-record">
      <span className="mk-ty-mark">{icon}</span>
      <span data-part="words">{children}</span>
    </div>
  );
}

interface FootProps {
  clock: string;
  measures?: readonly string[];
  share?: boolean;
}

/** A turn's foot: how it ended, its measures, its presses. */
function Foot({ clock, measures = [], share = true }: FootProps): React.ReactElement {
  return (
    <div className="mk-ty-foot">
      <T r="key">
        <Check size={12} />
        OK
      </T>
      <T r="measure">{clock}</T>
      {measures.map((m) => (
        <T key={m} r="measure">
          {m}
        </T>
      ))}
      <T r="key">
        <Copy size={12} />
        Copy
      </T>
      {share ? (
        <T r="key">
          <Share size={12} />
          Share
        </T>
      ) : null}
    </div>
  );
}

interface EntryProps {
  who: "wheel" | "model" | "user";
  speaker: string;
  clock?: string;
  address: string;
  children: React.ReactNode;
}

/** One entry: who speaks, when, and what follows. */
function Entry({ who, speaker, clock, address, children }: EntryProps): React.ReactElement {
  return (
    <div className="mk-ty-entry" data-who={who}>
      <span className="mk-ty-entry-icon">
        {who === "wheel" ? <ShipWheel size={20} /> : who === "user" ? <User size={20} /> : <Bot size={20} />}
      </span>
      <div>
        <div className="mk-ty-entry-head">
          <T r="speaker">{speaker}</T>
          {clock !== undefined ? <T r="measure">{clock}</T> : null}
          <T r="measure">{address}</T>
        </div>
        <div className="mk-ty-entry-body">{children}</div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The transcript
// ---------------------------------------------------------------------------

const OUTPUT = `$ slim check build --windowless
build  162 files  ok
cases  314 passed, 0 failed
pages  1,280 the same, 0 changed`;

const CODE = `static void slak_see_throw(void (^press)(void)) {
    @try { press(); } @catch (id thrown) { slak_note(thrown); }
}`;

function Transcript(): React.ReactElement {
  return (
    <div className="mk-ty-transcript">
      <Entry who="model" speaker="Opus 5.6" clock="12:29:48 PM" address="#a8">
        <div className="mk-ty-block" data-outlined>
          <div className="mk-ty-band">
            <span className="mk-ty-mark" data-tone="caution">
              <Lightbulb size={ICON_PX} />
            </span>
            <span data-part="words">
              <T r="name">Thinking</T>
            </span>
            <Presses open command={false} />
          </div>
          <div className="mk-ty-well" data-holds="thought">
            <p data-role="thought">
              Both suites pass now (26 replays and 312 cases), but the traced view only runs in window tests that need
              the lab. I'm adding two cases that cover it without a window, then running them alongside the page
              comparison.
            </p>
          </div>
        </div>

        <Row
          name="Changed"
          line="Added windowless test cases for the traced view and searched for moved file documentation"
          measures={["2 files"]}
        />
        <Row line="Run the windowless tests again with the new cases" measures={["1m 29s"]}>
          <Rows>
            <Run name="slim check build" count="162 files" time="31s" />
          </Rows>
        </Row>
        <Row line="Compare every page with the set kept before the first file moved" measures={["1m 47s"]} />
        <Row name="Read" literal="tests/test_slak_trace.m" measures={["212 lines", "40ms"]} />
        <Row line="Run a minute of random use against the committed code" measures={["4 lines", "1m 34s"]} open>
          <Rows>
            <Run name="slim check build" count="162 files" time="32s" />
          </Rows>
          <pre className="mk-ty-well" data-holds="output" data-depth="inner">
            <T r="literal">{OUTPUT}</T>
          </pre>
        </Row>

        <p data-role="prose">
          Every check of the step has passed. I'm updating the baseline notes, committing and closing the step.
        </p>

        <Row line="Record the baseline and commit the round" measures={["6s"]} />
        <Record icon={<GitCommitHorizontal size={ICON_PX} />}>
          <T r="aside">swift-shell</T>
          <T r="name">Round</T>
          <T r="literal">fc9d365</T>
          <T r="aside">Step 3: The names and the traces</T>
        </Record>
        <Record icon={<ClipboardCheck size={ICON_PX} />}>
          <T r="aside">Close step 3</T>
        </Record>
        <Record icon={<CircleCheck size={ICON_PX} />}>
          <T r="aside">swift-shell</T>
          <T r="name">Step 3/19 closed</T>
          <T r="literal">fc9d365</T>
        </Record>

        <p data-role="prose">
          Step 3 closed: slak's traces, window watch, traced view and parts writer are now Swift, and the constants its
          headers declare are in C (
          <span className="mk-ty-chip">
            <T r="literal">fc9d365</T>
          </span>
          ).
        </p>
        <ul className="mk-ty-list">
          <li data-role="prose">
            <T r="name">Exceptions:</T> the plan didn't cover one case. Swift can't catch an Objective-C exception, so a
            small C function now sees it go by. For that, slak's C is compiled with{" "}
            <T r="literal" tone="code">
              -fexceptions
            </T>
            , in{" "}
            <T r="literal" tone="link">
              scripts/build.sh
            </T>{" "}
            and in the package.
          </li>
          <li data-role="prose">
            <T r="name">Checks:</T>
            <ul className="mk-ty-list">
              <li data-role="prose">
                <T r="literal" tone="code">
                  just ci
                </T>{" "}
                and the list replays pass.
              </li>
              <li data-role="prose">
                A minute of random runs passes, with nothing added to{" "}
                <T r="literal" tone="link">
                  tests/meant.txt
                </T>
                .
              </li>
            </ul>
          </li>
          <li data-role="prose">
            <T r="name">Compile cost:</T> slak's Swift now takes 27.1 billion instructions and about 2.5 s to compile,
            up from 11.0 billion after step 2.
          </li>
        </ul>

        <h3 data-role="heading">What the step cost</h3>
        <div className="mk-ty-table" data-depth="inner">
          <T r="name">Check</T>
          <T r="name">Cases</T>
          <T r="name">Time</T>
          <T r="line">Windowless tests</T>
          <span data-cell="number">
            <T r="measure">314</T>
          </span>
          <span data-cell="number">
            <T r="measure">1m 29s</T>
          </span>
          <T r="line">Page comparison</T>
          <span data-cell="number">
            <T r="measure">1,280</T>
          </span>
          <span data-cell="number">
            <T r="measure">1m 47s</T>
          </span>
          <T r="line">Random use</T>
          <span data-cell="number">
            <T r="measure">1</T>
          </span>
          <span data-cell="number">
            <T r="measure">1m 34s</T>
          </span>
        </div>
        <p data-role="prose">The function that sees the exception go by is the whole of the new C:</p>
        <div className="mk-ty-block" data-outlined>
          <pre className="mk-ty-well" data-holds="output" data-depth="inner">
            <T r="literal">{CODE}</T>
          </pre>
        </div>

        <Foot clock="12:49:03 PM" measures={["19m 15s", "48.1K tokens"]} />
      </Entry>

      <Entry who="wheel" speaker="Wheel" clock="12:49:08 PM" address="#u9">
        <div>
          <span className="mk-ty-chip" data-square>
            <T r="literal">/compact</T>
          </span>
        </div>
        <Foot clock="12:49:49 PM" />
      </Entry>

      <Entry who="model" speaker="Opus 5.6" clock="12:49:49 PM" address="#a9">
        <Record icon={<Layers size={ICON_PX} />}>
          <T r="aside">swift-shell</T>
          <T r="name">Compacted</T>
          <T r="measure">361,214 &gt; 300,000</T>
        </Record>
        <div className="mk-ty-block" data-outlined>
          <div className="mk-ty-band">
            <span className="mk-ty-mark">
              <Layers size={ICON_PX} />
            </span>
            <span data-part="words">
              <T r="name">Session compacted</T>
            </span>
            <span className="mk-ty-trail">
              <T r="measure">361K tokens</T>
            </span>
            <Presses command={false} />
          </div>
        </div>
        <Foot clock="12:49:49 PM" measures={["41s", "−334.8K tokens"]} />
      </Entry>

      <Entry who="wheel" speaker="Wheel" clock="12:49:55 PM" address="#u10">
        <div className="mk-ty-stage">
          <T r="key">Implement</T>
          <span>
            <T r="name">Step 4 of 19</T>{" "}
            <span className="mk-ty-chip">
              <T r="literal">swift-shell</T>
            </span>
          </span>
          <T r="key">Worktree</T>
          <T r="literal">/Users/kocienda/Mounts/u/src/slim/.tug/worktrees/swift-shell</T>
          <T r="key">Session</T>
          <span>
            <span className="mk-ty-chip">
              <T r="measure">26</T>
              <T r="aside">slim:</T>
              <T r="name">spry-latch</T>
            </span>
          </span>
        </div>
        <Foot clock="12:49:55 PM" share={false} />
      </Entry>

      <Entry who="model" speaker="Opus 5.6" address="#a10">
        <p data-role="prose">I'll read Step 4 and the baseline first.</p>
        <Record icon={<ClipboardCheck size={ICON_PX} />}>
          <T r="aside">Read step 4 and open it</T>
        </Record>
        <Row name="Read" line="Read the baseline and sized the sources" />
        <Record icon={<Wrench size={ICON_PX} />}>
          <T r="aside">swift-shell</T>
          <T r="name">Step 4/19</T>
          <T r="aside">The scene, the panel, the ghost and the keyboard</T>
        </Record>
        <Row name="Read" line="Read 32 files, searched 17 times, listed 2, ran a command" measures={["11 calls"]} />
        <Record icon={<Lightbulb size={ICON_PX} />}>
          <T r="name">Thinking</T>
          <T r="measure">57s</T>
        </Record>
      </Entry>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Reports that failed
// ---------------------------------------------------------------------------

/** One compiler error: where, its code, and what it says. */
function CompileError({
  where,
  code,
  children,
}: {
  where: string;
  code: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <Fail level={0}>
      <span>
        <T r="literal" tone="link">
          {where}
        </T>{" "}
        <T r="key" tone="bad">
          {code}
        </T>
      </span>
      <span data-role="line">{children}</span>
    </Fail>
  );
}

function Reports(): React.ReactElement {
  return (
    <div className="mk-ty-specimens">
      <Row line="Run the push-time checks" state="failed" measures={["2m 35s"]} open>
        <Rows>
          <Run name="audit" state="running" says="third-party-notices" saysMono count="5/7 phases" time="2m 35s" />
          <Run name="lint-audit" state="failed" count="23 checks" failed="2 failed" time="2m 35s" />
          <Run level={1} mono name="audit-theme-contrast" state="failed" verdict="FAIL" time="19s" />
          <Fail>
            <T r="line">Contrast audit failed: a theme exceeds the ironclad accessibility budget (158).</T>
            <Printed>{`error: script "audit:theme-contrast" exited with code 1`}</Printed>
          </Fail>
          <Run level={1} mono name="audit-components" state="failed" verdict="FAIL" time="21s" />
          <Run
            level={1}
            mono
            name="third-party-notices"
            verdict="PASS"
            says="494 shipped packages, all permissive, notices current"
            time="12s"
          />
          <Run name="lint-ts" says="app-test-lint" saysMono count="6 checks" time="43s" />
          <Run name="lint-rust" says="fmt" saysMono count="2 checks" time="12s" />
          <Run
            name="rust"
            says="tugcast::bin/tugcast turn_engine::tests::engine_matches_tugcode_segmentation_over_real_corpus"
            saysMono
            count="5,833 tests"
            time="2m 03s"
          />
          <Run name="bun test · tugcode" count="1,577 tests" time="1m 11s" />
          <Run name="bun test · tugdeck" state="running" count="2,012/15,855 tests" time="19s" />
        </Rows>
      </Row>

      <Row line="Run the deck's unit suites again" state="failed" measures={["10s"]} open>
        <Rows>
          <Run name="tugdeck" state="failed" count="808/809 tests" failed="1 failed" time="10.1s" />
          <Fail level={0}>
            <T r="line">
              a finished turn's condensed work › is titled by the line written for it, and never by a row's over the
              same calls
            </T>
            <T r="literal" tone="link">
              src/components/tugways/cards/__tests__/work-summary-requests.test.ts:416:60
            </T>
            <Printed>{`error: expect(received).toBe(expected)

Expected: "Read 2 times and changed 1 file"
Received: "Read 2 times"`}</Printed>
            <T r="aside">green in the last 9 runs</T>
          </Fail>
        </Rows>
      </Row>

      <Row line="Run the three report app-tests again" state="failed" measures={["12 lines", "1m 12s"]} open>
        <Rows>
          <Run name="app-test" state="failed" count="2/3 files" failed="1 failed" time="1m 12s" />
          <Run
            level={1}
            mono
            name="at0707-bash-live-progress.test.ts"
            state="failed"
            verdict="FAIL"
            count="1/2 tests"
            time="38s"
          />
          <Fail>
            <span>
              <T r="literal">report-figure-red-message</T> <T r="line">data-empty wait timed out</T>
            </span>
            <T r="literal" tone="link">
              at0707-bash-live-progress.test.ts:436:52
            </T>
            <Printed>{`- []
+ [
+   ": composer clears after send",
+   "report-figure-red-message: data-empty wait timed out",
+ ]

- Expected  - 1
+ Received  + 4`}</Printed>
          </Fail>
          <Run
            level={1}
            mono
            name="at0966-library-drawn-primitives.test.ts"
            verdict="PASS"
            count="3/3 tests"
            time="11s"
          />
          <Run level={1} mono name="at1058-report-rows-measured.test.ts" verdict="PASS" count="4/4 tests" time="23s" />
        </Rows>
        <pre className="mk-ty-well" data-holds="output" data-depth="inner">
          <T r="literal">{`VERDICT: FAIL  (2/3 files green; 1 file(s) failed; 8/9 tests passed)
error: Recipe \`app-test\` failed with exit code 1`}</T>
        </pre>
      </Row>

      <Row line="Type-check the deck" state="failed" measures={["21s"]} open>
        <Rows>
          <Run name="tsc" state="failed" failed="3 errors" time="21s" />
          <CompileError where="src/lib/transcript-rows/head-text.ts:348:24" code="TS2550">
            Property <T r="literal">findLast</T> does not exist on type{" "}
            <T r="literal">{"{ path: string; range: LineRange; }[]"}</T>. Do you need to change your target library?
          </CompileError>
          <CompileError where="src/components/tugways/cards/transcript-search-index.ts:724:64" code="TS2304">
            Cannot find name <T r="literal">isTugCorrectedCall</T>.
          </CompileError>
          <CompileError where="src/lib/transcript-rows/__tests__/head-text.test.ts:84:20" code="TS2345">
            Argument of type <T r="literal">ToolUseMessage[]</T> is not assignable to parameter of type{" "}
            <T r="literal">RowCalls</T>.
          </CompileError>
        </Rows>
      </Row>

      <Row line="Run the Rust tests" state="failed" measures={["48s"]} open>
        <Rows>
          <Run name="rust" state="failed" count="74/5,349 tests" failed="2 failed" time="48s" />
          <Run
            level={1}
            mono
            name="tugcast::feed_subscriptions re_subscribing_an_already_subscribed_feed_re_delivers_nothing"
            state="failed"
            verdict="FAIL"
            time="0.159s"
          />
          <Run
            level={1}
            mono
            name="tugcast::feed_subscriptions adding_a_stream_feed_delivers_nothing_on_its_own"
            state="failed"
            verdict="FAIL"
            time="0.210s"
          />
          <Fail level={0}>
            <T r="aside">5,275 of 5,349 tests were not run because of the failure.</T>
          </Fail>
        </Rows>
      </Row>
    </div>
  );
}

// ---------------------------------------------------------------------------
// A prompt and its answer
// ---------------------------------------------------------------------------

const IDEAS: readonly (readonly [string, string, string])[] = [
  ["Cap at three lines", "2 lines", "Still looks broken"],
  ["Cap at two lines", "1 line", "Small gaps stay common"],
  ["Let the row shrink", "None", "The transcript jumps while you read"],
];

function Answer(): React.ReactElement {
  return (
    <div className="mk-ty-transcript">
      <Entry who="user" speaker="You" clock="8:02:14 AM" address="#u14">
        <div className="mk-ty-bubble">
          <p data-role="prose">
            Okay, this looks good. Give a little bit more padding inside the block and align the text on the left to
            where the thinking label starts. So the icon should be hanging on the left.
          </p>
        </div>
      </Entry>

      <Entry who="model" speaker="Opus 5.6" clock="8:02:15 AM" address="#a14">
        <div className="mk-ty-block" data-outlined>
          <div className="mk-ty-band">
            <span className="mk-ty-mark" data-tone="caution">
              <Lightbulb size={ICON_PX} />
            </span>
            <span data-part="words">
              <T r="name">Thinking</T>
              <T r="thought" tone="muted">
                The label starts after the bulb, so the body's inset is the icon's width and its gap.
              </T>
            </span>
            <Presses command={false} />
          </div>
        </div>

        <Row name="Read" line="Read the row head, its detail component and styles" measures={["3 files"]} />
        <Row
          name="Changed"
          literal="tugdeck/src/mockups/mockup-transcript-type.css"
          measures={[
            { text: "+2", tone: "good" },
            { text: "−2", tone: "bad" },
          ]}
          open
        >
          <pre className="mk-ty-well mk-ty-diff" data-depth="inner">
            <T r="literal" tone="muted">{"@@ -286,7 +286,7 @@"}</T>
            <T r="literal">{" .mk-ty-block {"}</T>
            <T r="literal">{"   overflow: hidden;"}</T>
            <T r="literal">{"   border-radius: var(--tugx-block-radius);"}</T>
            <T r="literal" tone="bad">
              {"-  background: var(--tugx-block-header-bg);"}
            </T>
            <T r="literal" tone="good">
              {"+  background: var(--tugx-block-chrome-bg);"}
            </T>
            <T r="literal">{" }"}</T>
          </pre>
        </Row>
        <Row line="Run the lint and style audits" state="failed" measures={["2 lines", "14s"]}>
          <div className="mk-ty-well" data-depth="inner">
            <T r="key" tone="bad">
              Exit code 1
            </T>{" "}
            <T r="literal">error: script "audit:theme-contrast" exited with code 1</T>
          </div>
        </Row>
        <Row line="Run the four report app-tests" state="running" measures={["42s"]}>
          <Rows>
            <Run
              name="app-test"
              state="running"
              says="at1058-report-rows-measured.test.ts"
              saysMono
              count="2/4 files"
              time="42s"
            />
          </Rows>
        </Row>

        <p data-role="prose">
          The file count and time are now right-aligned in reports, the same way block headers do it, and the failure
          text is smaller. I haven't changed the title gaps, since you asked for ideas first.
        </p>
        <h3 data-role="heading">
          Fixed, uncommitted on{" "}
          <T r="literal" tone="code">
            main
          </T>
        </h3>
        <ul className="mk-ty-list">
          <li data-role="prose">
            <T r="name">Count and time:</T> both now pack to the right, each tight against its divider. Bars still
            don't move when a count grows or a first failure appears.
          </li>
          <li data-role="prose">
            <T r="name">Space after the bar:</T> the leftover room now sits between the bar and the count. It's sized
            for the longest count, 28 characters.
          </li>
          <li data-role="prose">
            <T r="name">Failure text:</T> it's now 12px, under the 13px row name.
          </li>
        </ul>
        <p data-role="prose">The four report app-tests, lints and audits pass.</p>

        <h3 data-role="heading">The gaps</h3>
        <p data-role="prose">
          The tall gaps come from raw commands. When a row holds one shell command, its finished title is "Ran" plus
          the command's entire first line. The commands behind the rows in your screenshot ran 368 to 521 characters,
          so the title wrapped to many lines.
        </p>
        <div className="mk-ty-table" data-cols="words" data-depth="inner">
          <T r="name">Idea</T>
          <T r="name">Worst gap left</T>
          <T r="name">Cost</T>
          {IDEAS.map(([idea, gap, cost]) => (
            <React.Fragment key={idea}>
              <T r="line">{idea}</T>
              <T r="line">{gap}</T>
              <T r="line">{cost}</T>
            </React.Fragment>
          ))}
          <T r="name">One line until the summary arrives, then show it in full</T>
          <T r="line">None in the usual case</T>
          <T r="line">A long temporary title is cut briefly</T>
        </div>
        <p data-role="prose">
          <T r="name">
            I recommend the last one, plus never using a raw command as a title when the call has a description.
          </T>{" "}
          <T r="literal" tone="code">
            Ran cd /Users/… && sed -n …
          </T>{" "}
          would become "Check a created file's diff". To see it, rebuild and relaunch Tug:
        </p>
        <div className="mk-ty-block" data-outlined>
          <div className="mk-ty-band">
            <span data-part="words">
              <T r="literal" tone="muted">
                $
              </T>{" "}
              <T r="literal">just app-release</T>
            </span>
            <span className="mk-ty-trail">
              <T r="key">Run</T>
              <T r="key">Copy</T>
            </span>
          </div>
        </div>
        <p data-role="prose">Want me to build the recommended version?</p>

        <Foot clock="8:19:40 AM" measures={["17m 25s", "62.4K tokens"]} />
      </Entry>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The sheets around it
// ---------------------------------------------------------------------------

/** What each of the four things a piece of text can vary is allowed to say. */
function Axes(): React.ReactElement {
  return (
    <div className="mk-ty-sheet" data-cols="axes">
      <T r="key">Face</T>
      <T r="name">what kind of text</T>
      <T r="aside">Sans for words, mono for bytes as typed, italic for a thought, condensed for a heading.</T>
      <T r="key">Size</T>
      <T r="name">how deep it stands</T>
      <T r="aside">
        15 for who speaks, 14 for the transcript's own line, 13 inside a block, 11 for a measure. Never what kind it is.
      </T>
      <T r="key">Weight</T>
      <T r="name">naming or saying</T>
      <T r="aside">Semibold names a thing, regular says something, medium is a measure.</T>
      <T r="key">Color</T>
      <T r="name">its rank</T>
      <T r="aside">
        Default for what is said, muted for what stands beside it. A tone only for an outcome, and for code in prose.
      </T>
    </div>
  );
}

function Roles(): React.ReactElement {
  return (
    <div className="mk-ty-sheet" data-cols="roles">
      {ROLES.map((row) => (
        <React.Fragment key={row.role}>
          <T r="key">{row.role}</T>
          <span>
            <T r={row.role}>{row.specimen}</T>
          </span>
          <T r="measure">{row.spec}</T>
          <T r="aside">{row.where}</T>
        </React.Fragment>
      ))}
    </div>
  );
}

/** One pair of words and bytes, at one depth, with the drop and without it. */
function Pair({ depth, drop }: { depth: "read" | "inner" | "measure"; drop: boolean }): React.ReactElement {
  const words =
    depth === "measure" ? (
      <T r="measure">
        Round <T r="literal">fc9d365</T> closed in 19m 15s
      </T>
    ) : (
      <>
        <T r="name">Read</T> <T r="line">the tests in</T> <T r="literal">tests/test_slak_trace.m</T>{" "}
        <T r="line">and ran</T> <T r="literal">just ci</T>
      </>
    );
  return (
    <span data-depth={depth === "inner" ? "inner" : undefined} data-drop={drop ? undefined : "none"}>
      {words}
    </span>
  );
}

function MonoRule(): React.ReactElement {
  return (
    <div className="mk-ty-sheet" data-cols="pairs">
      <span />
      <T r="key">Today: the same size</T>
      <T r="key">Proposed: one pixel under</T>
      <T r="key">Line, 14</T>
      <Pair depth="read" drop={false} />
      <Pair depth="read" drop />
      <T r="key">Inner, 13</T>
      <Pair depth="inner" drop={false} />
      <Pair depth="inner" drop />
      <T r="key">Measure, 11</T>
      <Pair depth="measure" drop={false} />
      <Pair depth="measure" drop />
    </div>
  );
}

interface TodayMeasure {
  where: string;
  as: "badge" | "row" | "quiet" | "stamp" | "commit" | "foot";
  text: string;
  spec: string;
}

/** A time or a count, in each place the transcript draws one today. */
const TODAY: readonly TodayMeasure[] = [
  { where: "A row's time", as: "badge", text: "1m 29s", spec: "mono 10 medium, in a badge" },
  { where: "A report run's count and time", as: "row", text: "162 files  31s", spec: "sans 11 medium, muted" },
  { where: "A quiet line's detail", as: "quiet", text: "exit 0 · 4.2s", spec: "sans 11.7 regular, muted" },
  { where: "An entry's clock", as: "stamp", text: "12:49:08 PM", spec: "sans 12 regular, muted" },
  { where: "A commit's stamp", as: "commit", text: "fc9d365 · 2h ago", spec: "mono 11 regular, muted" },
  { where: "A turn's foot", as: "foot", text: "19m 15s  48.1K tokens", spec: "sans 13 semibold, as it is drawn" },
];

function Measures(): React.ReactElement {
  return (
    <div className="mk-ty-sheet" data-cols="measures">
      <span />
      <T r="key">Today</T>
      <T r="key">Proposed</T>
      <span />
      {TODAY.map((row) => (
        <React.Fragment key={row.as}>
          <T r="line">{row.where}</T>
          <span className="mk-ty-today" data-as={row.as}>
            {row.text}
          </span>
          <T r="measure">{row.text}</T>
          <T r="aside">{row.spec}</T>
        </React.Fragment>
      ))}
    </div>
  );
}

/** What follows what, counted over the twelve most recent sessions of this project. */
const FOLLOWS: readonly (readonly [number, string, string])[] = [
  [593, "a command", "another command"],
  [415, "a command", "a thought"],
  [329, "a thought", "a command"],
  [142, "prose", "a command"],
  [124, "a thought", "prose"],
  [71, "a command", "prose"],
  [62, "a paragraph", "a paragraph"],
  [48, "a list", "a paragraph"],
  [45, "a paragraph", "a list"],
  [13, "a bold lead on its own line", "a list"],
  [6, "a heading", "a paragraph or a list"],
];

function Follows(): React.ReactElement {
  return (
    <div className="mk-ty-sheet" data-cols="counts">
      {FOLLOWS.map(([count, first, then]) => (
        <React.Fragment key={`${first}-${then}`}>
          <span data-cell="number">
            <T r="measure">{count.toLocaleString("en-US")}</T>
          </span>
          <T r="name">{first}</T>
          <T r="aside">then {then}</T>
        </React.Fragment>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The card
// ---------------------------------------------------------------------------

function MockupTranscriptType(): React.ReactElement {
  return (
    <div className="mk-content mk-ty">
      <section className="mk-section">
        <h2 className="mk-section-title">Four things a piece of text can vary, and what each may say</h2>
        <Axes />
      </section>

      <section className="mk-section">
        <h2 className="mk-section-title">The ten roles</h2>
        <Roles />
      </section>

      <section className="mk-section">
        <h2 className="mk-section-title">A transcript drawn from the roles alone</h2>
        <p className="mk-ty-note" data-role="aside">
          The blocks are in the order sessions most often hold them. Every piece of text wears one role, and nothing
          else sets a face, a size, a weight or a color.
        </p>
        <Transcript />
      </section>

      <section className="mk-section">
        <h2 className="mk-section-title">Reports that failed</h2>
        <p className="mk-ty-note" data-role="aside">
          Five calls from recent sessions. A run's label is a name and a file's or a test's is a literal; a verdict is
          a key in its outcome's color; a failure's own words are a line, and what was printed is a literal.
        </p>
        <Reports />
      </section>

      <section className="mk-section">
        <h2 className="mk-section-title">A prompt and its answer</h2>
        <p className="mk-ty-note" data-role="aside">
          A change with its diff, a call that failed, one still running, and an answer with headings, a table and a
          command to run.
        </p>
        <Answer />
      </section>

      <section className="mk-section">
        <h2 className="mk-section-title">The code face beside the sans</h2>
        <p className="mk-ty-note" data-role="aside">
          At one size the code face reads larger than the words around it. One pixel under, at every depth, it reads
          as the same size.
        </p>
        <MonoRule />
      </section>

      <section className="mk-section">
        <h2 className="mk-section-title">One measure</h2>
        <p className="mk-ty-note" data-role="aside">
          A time or a count is drawn six ways today. Each is one role here, with the same figures.
        </p>
        <Measures />
      </section>

      <section className="mk-section">
        <h2 className="mk-section-title">What follows what, in twelve recent sessions</h2>
        <p className="mk-ty-note" data-role="aside">
          1,099 commands, 519 thoughts and 197 pieces of prose. Rows outnumber prose five to one, so the row is the
          transcript's own line, and it is set at the size of prose.
        </p>
        <Follows />
      </section>
    </div>
  );
}

export const mockup: MockupDef = {
  name: "transcript-type",
  title: "Transcript Type",
  blurb: "Can ten roles of text, each set once, make the whole transcript read as one design?",
  icon: "Type",
  size: { min: { width: 520, height: 400 }, preferred: { width: 1040, height: 900 } },
  component: () => <MockupTranscriptType />,
};
