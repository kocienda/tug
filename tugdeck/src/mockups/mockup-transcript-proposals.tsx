/**
 * mockup-transcript-proposals.tsx — nine concrete changes to the transcript,
 * each drawn on real turns: what folds away, and what becomes a figure?
 *
 * The evidence is the 14 most recent sessions of this project: 65 turns and
 * 1,464 tool calls, counted from their records. The turn redrawn here is one
 * of them, step 1 of the `stub-order-map` arc, with its calls, its words, its
 * timings and its commit as they were.
 *
 * Each proposal is a switch. Off, the turn stands as the Session card draws it
 * today. On, the calls the proposal speaks for give way to one row. Every row
 * is the card's own component: `BlockChrome`, `ChartBlock`, `PathListBlock`,
 * `TugQuietLine`, `TugMarkdownBlock`. A switch sets an attribute on the turn
 * and CSS does the rest ([L06]).
 */

import "./mockup.css";
import "./mockup-transcript-proposals.css";

import React, { useId, useState } from "react";
import { BookCheck } from "lucide-react";

import { BlockChrome } from "@/components/tugways/blocks/block-chrome";
import { ToolHeaderDetail } from "@/components/tugways/blocks/tool-header-detail";
import { ChartBlock } from "@/components/tugways/body-kinds/chart-block";
import { PathListBlock } from "@/components/tugways/body-kinds/path-list-block";
import { TugAtomRef } from "@/components/tugways/tug-atom-ref";
import { TugBlockFoldCue } from "@/components/tugways/tug-block-fold-cue";
import { TugMarkdownBlock } from "@/components/tugways/tug-markdown-block";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugQuietLine } from "@/components/tugways/tug-quiet-line";
import { TugSwitch } from "@/components/tugways/tug-switch";
import { TugTranscriptEntry } from "@/components/tugways/tug-transcript-entry";
import { useResponderForm } from "@/components/tugways/use-responder-form";

import type { MockupDef } from "./mockup-registry";
import {
  AUDIT_CHECKS,
  CALLS_BY_KIND,
  CALLS_PER_TURN,
  PLANES,
  SESSION_TURNS,
  TURN_CHECKS,
  TURN_TIME,
} from "./mockup-transcript-proposals-figures";

// ---- The proposals ----

type Key = "reading" | "checks" | "edits" | "records" | "time" | "answer" | "work" | "reds" | "session";

interface Proposal {
  key: Key;
  label: string;
  /** What the recent sessions show, in a sentence. */
  found: string;
  /** Tool blocks the redrawn turn loses with this on. */
  saves: number;
}

const PROPOSALS: readonly Proposal[] = [
  {
    key: "reading",
    label: "Fold a run of reading into one row",
    found:
      "593 of the 1,464 calls sit in runs of three or more that only read. The median run is 6 calls and the longest is 27. One row names what was read, and opens to the files.",
    saves: 9,
  },
  {
    key: "checks",
    label: "Draw a turn's checks as one figure",
    found:
      "46 of 65 turns run tests or checks, a median of 5 times and as many as 22, each run a block of its own. One row draws every run, oldest to newest, so a red that turned green is seen at a glance.",
    saves: 3,
  },
  {
    key: "edits",
    label: "Show edits as the files they changed",
    found:
      "47 of 65 turns edit, a median of 4 edit calls each. The reader wants the files and how much they changed; the calls that got there are detail. One row names the files, and each opens its diff.",
    saves: 2,
  },
  {
    key: "records",
    label: "Set bookkeeping on one quiet line",
    found:
      "93 calls only write Tug's own records: a step opened, a round committed, a draft set. They are not the work, so they stand on one line and take the sentence that announced them with them.",
    saves: 3,
  },
  {
    key: "time",
    label: "Say where the turn's time went",
    found:
      "The median turn runs 3 minutes and one in ten runs past 14. Nothing on screen says where a turn's time went. One figure under the answer does, from timings the card already has.",
    saves: 0,
  },
  {
    key: "answer",
    label: "Let the answer draw what it describes",
    found:
      "20 of 65 answers hold six or more numbers and 40 report their checks in prose. None drew a chart and 4 drew a diagram. Here the answer draws its two planes, and leaves its checks to the figure above it.",
    saves: 0,
  },
  {
    key: "work",
    label: "Fold a finished turn's work under one row",
    found:
      "A turn puts a median of 16 blocks between the prompt and its answer, and one in ten puts 45. Once a turn is over, one row says what the work came to and the answer stands right under the prompt. The row opens to the work, drawn by whichever of the proposals above are on.",
    saves: 0,
  },
  {
    key: "reds",
    label: "Let a red call that was made good step back",
    found:
      "55 calls in these sessions ended red, and 37 of them were made good by a later call in the same turn. Each stays red for good, so the eye stops on trouble that is over. The call that worked says it was a second try, and the red one folds under it.",
    saves: 0,
  },
  {
    key: "session",
    label: "Draw a session's turns as a figure",
    found:
      "A session runs to ten turns and an hour, and the only way to find the long one is to scroll. One figure at the session's head draws each turn by its time, and each bar goes to its turn.",
    saves: 0,
  },
];

const ALL_ON: Readonly<Record<Key, boolean>> = {
  reading: true,
  checks: true,
  edits: true,
  records: true,
  time: true,
  answer: true,
  work: false,
  reds: true,
  session: true,
};
const ALL_OFF: Readonly<Record<Key, boolean>> = {
  reading: false,
  checks: false,
  edits: false,
  records: false,
  time: false,
  answer: false,
  work: false,
  reds: false,
  session: false,
};

/** The redrawn turn's tool blocks, as it ran. */
const BLOCKS_TODAY = 21;

// ---- The turn's own content ----

const SURFACE = "tugdeck/src/components/tugways/cycle-surface";
const LAYOUT = `${SURFACE}/cycle-map-layout.ts`;
const LAYOUT_TEST = `${SURFACE}/__tests__/cycle-map-layout.test.ts`;
const BASELINE = ".tug/arcs/stub-order-map/baseline.md";
const DOCTRINE = "tugplug/doctrine/arc-work-doctrine.md";

const READ_PATHS: readonly string[] = [
  DOCTRINE,
  ".tug/arcs/stub-order-map/brief.md",
  ".tug/arcs/stub-order-map/tasks.md",
  ".tug/arcs/stub-order-map/sketch.md",
  "tuglaws/arc-supplement.md",
  LAYOUT,
  `${SURFACE}/cycle-read.ts`,
  `${SURFACE}/cycle-map.tsx`,
  `${SURFACE}/cycle-map-well.tsx`,
  LAYOUT_TEST,
];

const ANSWER_OPENING_TODAY =
  "Step 1 closed: a cycle's entries now split into two planes, the briefed graph and the stubs' graph, each in the shape the existing layout engine takes, with a port for every wait that crosses between them. The round that adds it is `7b293af5b`; the type check is green and the cycle surface's 406 unit tests pass, eight of them new.";

export const ANSWER_OPENING_DRAWN =
  "Step 1 closed: a cycle's entries now split into two planes, the briefed graph and the stubs' graph, each in the shape the existing layout engine takes, with a port for every wait that crosses between them. The round that adds it is `7b293af5b`.";

export const ANSWER_REST = `Three choices the brief left to the arc, made here:

- **Waits are reduced over the whole cycle before the split.** A wait another wait implies makes no wire and no port in either plane, the same rule a fold already follows.
- **A stub names no sketch in its plane.** A seal stands once, in the briefed graph.
- **A port for the other plane's entry survives a fold.** Each band with a stub that waits on it draws its own port for it, and it is no band's exit.

On the Liven cycle's recorded waits, 15, 16 and 18 stand in the first column, the chain from 18 to 11 runs twelve columns, and landed entry 2 is a port just before stub 3. A stub in the first column that waits on a landed entry will stand one column in, behind its port, so the ready mark in step 4 has to come from the open waits, not from the column.`;

// ---- Pieces ----

/** A call's line in plain words, as a Bash block's header holds it. */
function Line({ children }: { children: string }): React.ReactElement {
  return <ToolHeaderDetail data-slot="mk-tp-line">{children}</ToolHeaderDetail>;
}

/** One Bash call as the card draws it today, folded. */
function Bash({ folds, children }: { folds?: Key; children: string }): React.ReactElement {
  return (
    <div data-folds={folds}>
      <BlockChrome command={<Line>{children}</Line>} ariaName="Bash" status="ready" phase="success">
        {null}
      </BlockChrome>
    </div>
  );
}

/** One Read or Write call as the card draws it today, folded. */
function FileCall({ tool, path, folds }: { tool: "Read" | "Write"; path: string; folds?: Key }): React.ReactElement {
  return (
    <div data-folds={folds}>
      <BlockChrome toolName={tool} identity={<TugAtomRef entity={{ kind: "file", path }} />} status="ready" phase="success">
        {null}
      </BlockChrome>
    </div>
  );
}

/** A sentence the model said between calls. */
function Said({ folds, children }: { folds?: Key; children: string }): React.ReactElement {
  return (
    <div data-folds={folds}>
      <TugMarkdownBlock initialText={children} />
    </div>
  );
}

/** The fold on a row that stands for several calls. */
function Fold({ open, onOpenChange, what }: { open: boolean; onOpenChange: (open: boolean) => void; what: string }): React.ReactElement {
  return (
    <TugBlockFoldCue
      open={open}
      onOpenChange={onOpenChange}
      subtype="icon"
      size="xs"
      collapsedLabel={what}
      collapsedAriaLabel={`Show ${what}`}
      expandedAriaLabel={`Hide ${what}`}
      stabilizeScroll={false}
    />
  );
}

/** Proposal 1: ten calls that only read, as one row. */
function ReadingRow(): React.ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <div data-shows="reading">
      <BlockChrome
        toolName="Read"
        command={<Line>The arc's documents and the cycle map's layout code</Line>}
        resultSummary={{ kind: "count", count: READ_PATHS.length, noun: "file" }}
        status="ready"
        phase="success"
        headerActionsTrailing={<Fold open={open} onOpenChange={setOpen} what="the files read" />}
      >
        {open ? <PathListBlock embedded data={{ paths: READ_PATHS }} /> : null}
      </BlockChrome>
    </div>
  );
}

/** Proposal 2: every check run of the turn, as one row with its figure. */
function ChecksRow({ line, runs, figure }: { line: string; runs: number; figure: string }): React.ReactElement {
  return (
    <BlockChrome
      toolName="Checks"
      command={<Line>{line}</Line>}
      resultSummary={{ kind: "count", count: runs, noun: "run" }}
      status="ready"
      phase="success"
      figures={<ChartBlock source={figure} />}
    >
      {null}
    </BlockChrome>
  );
}

/** Proposal 3: three edit calls, as the two files they changed. */
function EditsRow(): React.ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <div data-shows="edits">
      <BlockChrome
        toolName="Changed"
        command={<Line>The planes function, and its tests</Line>}
        resultSummary={[
          { kind: "count", count: 2, noun: "file" },
          { kind: "diff", added: 247, removed: 2 },
        ]}
        status="ready"
        phase="success"
        headerActionsTrailing={<Fold open={open} onOpenChange={setOpen} what="the files changed" />}
      >
        {open ? (
          <div className="mk-tp-files">
            <BlockChrome
              ariaName="File"
              identity={<TugAtomRef entity={{ kind: "file", path: LAYOUT }} />}
              resultSummary={{ kind: "diff", added: 103, removed: 2 }}
              status="ready"
              phase="success"
            >
              {null}
            </BlockChrome>
            <BlockChrome
              ariaName="File"
              identity={<TugAtomRef entity={{ kind: "file", path: LAYOUT_TEST }} />}
              resultSummary={{ kind: "diff", added: 144, removed: 0 }}
              status="ready"
              phase="success"
            >
              {null}
            </BlockChrome>
          </div>
        ) : null}
      </BlockChrome>
    </div>
  );
}

/** The turn, with each proposal's calls marked and its row beside them. */
function Turn({ on }: { on: Readonly<Record<Key, boolean>> }): React.ReactElement {
  const flag = (key: Key): "" | undefined => (on[key] ? "" : undefined);
  const [workOpen, setWorkOpen] = useState(false);
  return (
    <div
      className="mk-tp-turn"
      data-reading={flag("reading")}
      data-checks={flag("checks")}
      data-edits={flag("edits")}
      data-records={flag("records")}
      data-time={flag("time")}
      data-answer={flag("answer")}
      data-work={flag("work")}
      data-work-open={workOpen ? "" : undefined}
    >
      <div data-shows="work">
        <BlockChrome
          toolName="Worked"
          command={<Line>Read 10 files, changed 2, and left the checks green</Line>}
          resultSummary={[
            { kind: "count", count: BLOCKS_TODAY, noun: "call" },
            { kind: "text", text: "4m 01s" },
          ]}
          status="ready"
          phase="success"
          headerActionsTrailing={<Fold open={workOpen} onOpenChange={setWorkOpen} what="the turn's work" />}
        >
          {null}
        </BlockChrome>
      </div>
      <div data-folds="work" className="mk-tp-stack">
      <FileCall tool="Read" path={DOCTRINE} folds="reading" />
      <Bash folds="reading">Read the arc's config, documents and plan status</Bash>
      <Bash folds="reading">Read the arc's brief, task list, sketch and the project's supplement</Bash>
      <Bash folds="reading">Outline the cycle map layout file</Bash>
      <FileCall tool="Read" path={LAYOUT} folds="reading" />
      <FileCall tool="Read" path={LAYOUT} folds="reading" />
      <FileCall tool="Read" path={LAYOUT} folds="reading" />
      <Bash folds="reading">See how the read builds the map's input and how the tests are laid out</Bash>
      <Bash folds="reading">Read how the read and the map build the graph's input</Bash>
      <Bash folds="reading">Find who reads a band's ports, and read the test helpers</Bash>
      <ReadingRow />

      <Said>
        The task list follows from the brief, so I'm opening step 1: a pure function that splits a cycle into the briefed plane and the stubs' plane, with ports for waits that cross. First the baseline.
      </Said>
      <Bash folds="checks">Open step 1, check the sketch's source, and type-check the baseline</Bash>
      <Bash folds="checks">Run the cycle surface's unit tests as the baseline</Bash>
      <FileCall tool="Write" path={BASELINE} folds="records" />
      <Bash>Read the Liven cycle's recorded waits</Bash>

      <Bash folds="edits">Add the planes function and let the band cut carry the other plane's ports</Bash>
      <EditsRow />
      <Said>The planes function is in; now its tests, with the Liven cycle's recorded waits as the first case.</Said>
      <Bash folds="edits">Add the planes' tests to the layout test file</Bash>
      <Bash folds="edits">Make the fold test wait on one port from two bands</Bash>

      <Bash folds="checks">Type-check the deck</Bash>
      <Bash folds="checks">Run the cycle surface's unit tests</Bash>
      <div data-shows="checks">
        <ChecksRow line="Type check and 406 unit tests, none failed" runs={4} figure={TURN_CHECKS} />
      </div>

      <Bash folds="records">Commit the round on the arc's worktree</Bash>
      <Said folds="records">The round is committed; closing the step.</Said>
      <Bash folds="records">Close step 1 with its commit</Bash>
      <div data-shows="records">
        <TugQuietLine
          icon={<BookCheck size={16} />}
          label="Step 1"
          description="Opened, baseline kept, round committed, closed"
          detail="7b293af5b"
        />
      </div>
      </div>

      <div data-folds="answer">
        <TugMarkdownBlock initialText={`${ANSWER_OPENING_TODAY}\n\n${ANSWER_REST}`} />
      </div>
      <div data-shows="answer" className="mk-tp-stack">
        <TugMarkdownBlock initialText={ANSWER_OPENING_DRAWN} />
        <ChartBlock source={PLANES} layers="diagram" />
        <TugMarkdownBlock initialText={ANSWER_REST} />
      </div>

      <div data-shows="time">
        <ChartBlock source={TURN_TIME} />
      </div>
    </div>
  );
}

/** A stretch of an audit turn: a call refused, then run again and green. */
function Audit({ on }: { on: Readonly<Record<Key, boolean>> }): React.ReactElement {
  const [open, setOpen] = useState(false);
  const selection = "Run the arc's app-test selection on the fresh build";
  const refused = (
    <BlockChrome command={<Line>{selection}</Line>} ariaName="Bash" status="error" phase="error">
      {null}
    </BlockChrome>
  );
  return (
    <div className="mk-tp-turn" data-reds={on.reds ? "" : undefined}>
      <Bash>Rebuild the app the app-tests launch</Bash>
      <div data-folds="reds">{refused}</div>
      <Bash>List the paths the arc changes</Bash>
      <div data-folds="reds">
        <BlockChrome command={<Line>{selection}</Line>} ariaName="Bash" status="ready" phase="success">
          {null}
        </BlockChrome>
      </div>
      <div data-shows="reds">
        <BlockChrome
          command={<Line>{selection}</Line>}
          ariaName="Bash"
          resultSummary={{ kind: "text", text: "second try" }}
          status="ready"
          phase="success"
          headerActionsTrailing={<Fold open={open} onOpenChange={setOpen} what="the first try" />}
        >
          {open ? <div className="mk-tp-files">{refused}</div> : null}
        </BlockChrome>
      </div>
      <ChecksRow line="The arc's fit, after one stale test app" runs={7} figure={AUDIT_CHECKS} />
    </div>
  );
}

// ---- The mockup ----

function MockupTranscriptProposals(): React.ReactElement {
  const [on, setOn] = useState<Readonly<Record<Key, boolean>>>(ALL_ON);
  const base = useId();
  const idOf = (key: Key): string => `${base}-${key}`;
  const { ResponderScope, responderRef } = useResponderForm({
    toggle: Object.fromEntries(
      PROPOSALS.map(({ key }) => [idOf(key), (value: boolean) => setOn((was) => ({ ...was, [key]: value }))]),
    ),
  });
  const blocks = on.work ? 1 : BLOCKS_TODAY - PROPOSALS.reduce((sum, one) => sum + (on[one.key] ? one.saves : 0), 0);

  return (
    <ResponderScope>
      <div className="mk-content" ref={responderRef}>
        <section className="mk-section">
          <h2 className="mk-section-title">What recent sessions are made of</h2>
          <p className="mk-tp-note">
            Counted from the 14 most recent sessions of this project: 65 turns, 1,464 tool calls. A turn is mostly
            blocks, most of the blocks only read, and what the reader came for (what changed, whether it works, what
            was decided) is spread among them and then said again in the answer.
          </p>
          <div className="mk-tp-figures">
            <ChartBlock source={CALLS_BY_KIND} />
            <ChartBlock source={CALLS_PER_TURN} />
          </div>
        </section>

        <section className="mk-section">
          <h2 className="mk-section-title">Nine proposals</h2>
          <div className="mk-tp-proposals">
            {PROPOSALS.map((one) => (
              <div key={one.key} className="mk-tp-proposal">
                <TugSwitch size="sm" checked={on[one.key]} senderId={idOf(one.key)} label={one.label} />
                <p className="mk-tp-note">{one.found}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="mk-section">
          <h2 className="mk-section-title">One real turn, redrawn</h2>
          <p className="mk-tp-note">
            Step 1 of the stub-order-map arc: four minutes, 21 tool calls, four things said. The switches above
            redraw it; these two set the first six at once. The seventh folds the whole of it under one row.
          </p>
          <div className="mk-tp-bar">
            <TugPushButton size="sm" emphasis="outlined" onClick={() => setOn((was) => ({ ...ALL_OFF, reds: was.reds, session: was.session }))}>
              As It Is Today
            </TugPushButton>
            <TugPushButton size="sm" emphasis="outlined" onClick={() => setOn((was) => ({ ...ALL_ON, reds: was.reds, session: was.session }))}>
              First Six On
            </TugPushButton>
            <p className="mk-tp-note">
              {blocks === BLOCKS_TODAY
                ? `${BLOCKS_TODAY} tool blocks.`
                : `${blocks} tool blocks, where today there are ${BLOCKS_TODAY}.`}
            </p>
          </div>
          <TugTranscriptEntry
            participant="user"
            identifier="You"
            body="/arc-implement stub-order-map"
          />
          <TugTranscriptEntry participant="assistant" identifier="Code" body={<Turn on={on} />} />
        </section>

        <section className="mk-section">
          <h2 className="mk-section-title">A harder turn: an audit that met trouble</h2>
          <p className="mk-tp-note">
            The turn above was green throughout, so its checks figure is four green dots. This is a stretch of an
            audit turn of the same week. One call was refused and run again two calls later, and the turn ran seven
            test and verify calls, then spent a paragraph of its answer explaining them. The eighth switch folds the
            refused call under the one that worked; the last row is the turn's checks as one figure.
          </p>
          <Audit on={on} />
        </section>

        <section className="mk-section">
          <h2 className="mk-section-title">A whole session, at its head</h2>
          <p className="mk-tp-note">
            The ninth proposal stands above the first turn, not inside one. These are a real session's ten turns.
          </p>
          <div className="mk-tp-turn" data-session={on.session ? "" : undefined}>
            <div data-shows="session" className="mk-tp-figures">
              <ChartBlock source={SESSION_TURNS} />
            </div>
          </div>
        </section>
      </div>
    </ResponderScope>
  );
}

export const mockup: MockupDef = {
  name: "transcript-proposals",
  title: "Transcript Proposals",
  blurb: "Nine concrete changes to real turns: what folds away, and what becomes a figure?",
  icon: "ChartNoAxesGantt",
  component: () => <MockupTranscriptProposals />,
};
