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
 *   - the **colour** says its rank.
 *
 * Ten roles come of that, and the code face is always one pixel under the
 * words beside it. The transcript in the card is drawn by hand from those ten
 * and from nothing else, so that every piece of text in it can be traced to
 * one role: it is a sheet of type, and stands in for no component. Its order
 * of blocks is the one twelve recent sessions most often hold, counted in the
 * last section.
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
  Wrench,
} from "lucide-react";
import React from "react";

import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";

import type { MockupDef } from "./mockup-registry";

// ---------------------------------------------------------------------------
// The roles
// ---------------------------------------------------------------------------

type Role = "speaker" | "heading" | "prose" | "thought" | "name" | "line" | "aside" | "literal" | "measure" | "key";

interface TProps {
  r: Role;
  /** A literal's colour when it is not the words' own: code in prose, or a thing that opens. */
  tone?: "code" | "link";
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
  { role: "speaker", specimen: "Opus 5.6", spec: "sans 16 semibold", where: "Who is speaking, at the head of an entry." },
  { role: "heading", specimen: "What changed", spec: "condensed 16 semibold", where: "A heading inside an answer." },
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

/** The dot a finished row wears. */
function Dot(): React.ReactElement {
  return (
    <span className="mk-ty-mark">
      <TugProgressIndicator variant="pulsing-dot" size={ICON_PX} tone="success" state="completed" aria-label="passed" />
    </span>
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
  measures?: readonly string[];
  open?: boolean;
  children?: React.ReactNode;
}

/** One call: a band, and what stands under it. */
function Row({ name, line, literal, measures = [], open = false, children }: RowProps): React.ReactElement {
  return (
    <div className="mk-ty-block">
      <div className="mk-ty-band">
        <Dot />
        <span data-part="words">
          {name !== undefined ? <T r="name">{name}</T> : null}
          {line !== undefined ? <T r="line">{line}</T> : null}
          {literal !== undefined ? <T r="literal">{literal}</T> : null}
        </span>
        {measures.length > 0 ? (
          <span className="mk-ty-trail">
            {measures.map((m) => (
              <T key={m} r="measure">
                {m}
              </T>
            ))}
          </span>
        ) : null}
        <Presses open={open} command={name === undefined} />
      </div>
      {children}
    </div>
  );
}

/** A report's run, under the row that ran it. */
function Run({ name, count, time }: { name: string; count: string; time: string }): React.ReactElement {
  return (
    <div className="mk-ty-well" data-holds="run" data-depth="inner">
      <Dot />
      <T r="name">{name}</T>
      <span className="mk-ty-trail">
        <T r="measure">{count}</T>
      </span>
      <span className="mk-ty-trail">
        <T r="measure">{time}</T>
      </span>
    </div>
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
  who: "wheel" | "model";
  speaker: string;
  clock?: string;
  address: string;
  children: React.ReactNode;
}

/** One entry: who speaks, when, and what follows. */
function Entry({ who, speaker, clock, address, children }: EntryProps): React.ReactElement {
  return (
    <div className="mk-ty-entry" data-who={who}>
      <span className="mk-ty-entry-icon">{who === "wheel" ? <ShipWheel size={20} /> : <Bot size={20} />}</span>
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
          <Run name="slim check build" count="162 files" time="31s" />
        </Row>
        <Row line="Compare every page with the set kept before the first file moved" measures={["1m 47s"]} />
        <Row name="Read" literal="tests/test_slak_trace.m" measures={["212 lines", "40ms"]} />
        <Row line="Run a minute of random use against the committed code" measures={["4 lines", "1m 34s"]} open>
          <Run name="slim check build" count="162 files" time="32s" />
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
        16 for who speaks, 14 for the transcript's own line, 13 inside a block, 11 for a measure. Never what kind it is.
      </T>
      <T r="key">Weight</T>
      <T r="name">naming or saying</T>
      <T r="aside">Semibold names a thing, regular says something, medium is a measure.</T>
      <T r="key">Colour</T>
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
          else sets a face, a size, a weight or a colour.
        </p>
        <Transcript />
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
