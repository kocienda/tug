/**
 * mockup-opened-mark.tsx — how should an opened mark read on the cycle map,
 * and how is a question run and answered from it?
 *
 * Two pages, on the cycle map as it is built:
 *
 * - **An arc's page.** Its recap was packed close, with labels smaller than
 *   the words they name. Here each part is a section with a heading at the
 *   size of its text, and where the words came from stands at the heading's
 *   far end. What comes next is a list, with questions apart from arcs. The
 *   conversation folds, and each mark keeps its own choice.
 * - **A question's page.** The question leads. Its answers are one choice with
 *   one button to record it, held to a readable width. It is run in a session,
 *   which finds out, leans to an answer and sends that back here. The answer
 *   is still the user's to record.
 *
 * What a question does to other work is said in two words and no others: it
 * blocks, or it informs. The control stands over the entries it speaks of, and
 * is disabled when there are none.
 *
 * The same page is drawn on the full-size card and on the sidebar's, over one
 * state, so an answer recorded on either shows on both.
 *
 * - **Where the sidebar opens a mark.** The sidebar pins a running arc's row
 *   under its map, and a press on that row opened the arc up in the map, above
 *   the row pressed. Here the sidebar's map only picks, and what is picked
 *   opens under it, where the running row stands: the row is the arc's page,
 *   folded. A switch draws the map opening in place, to set the two together.
 *
 * The cycle, its questions, their options and what waits on them are slim's
 * Memory safety. What a session finds, the steps and most of the conversation
 * are invented. A press that would leave the card says where it would go.
 *
 * @module mockups/mockup-opened-mark
 */

import "./mockup.css";
import "./mockup-opened-mark.css";

import React, { useId, useLayoutEffect, useRef, useState } from "react";
import { ExternalLink, Play } from "lucide-react";

import { CycleMap, CycleMapTileFace, type CycleMapSketch, type CycleMapTile } from "@/components/tugways/cycle-surface/cycle-map";
import { entryKey, sketchKey } from "@/components/tugways/cycle-surface/cycle-map-layout";
import type { CycleMapOpen } from "@/components/tugways/cycle-surface/cycle-map-opening";
import { CycleRailEmblem } from "@/components/tugways/cycle-surface/cycle-rail-emblem";
import { TugAtomRef } from "@/components/tugways/tug-atom-ref";
import { TugFoldHeader } from "@/components/tugways/tug-fold-header";
import { TugPressable } from "@/components/tugways/tug-pressable";
import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugRadioGroup } from "@/components/tugways/tug-radio-group";
import { TugSegmentedControl } from "@/components/tugways/tug-segmented-control";
import { TugSessionRow } from "@/components/tugways/tug-session-row";
import { TugStepRow } from "@/components/tugways/tug-step-row";
import { TugTranscriptEntry } from "@/components/tugways/tug-transcript-entry";
import { useResponderForm } from "@/components/tugways/use-responder-form";

import type { MockupDef } from "./mockup-registry";

// ---------------------------------------------------------------------------
// The cycle
// ---------------------------------------------------------------------------

const CYCLE = { id: "16cb427f", name: "Memory safety", project: "slim", emblem: "satellite", landedText: "4/5 landed" };

const WANT_D = "Make faults of memory and of state impossible to write in slim, or refused as it is compiled, and agree how to get there before any tool is built.";

const SKETCHES: readonly CycleMapSketch[] = [{ letter: "D", want: WANT_D, hue: 1 }];

interface Entry {
  n: number;
  title: string;
  kind: "arc" | "spike" | "stub";
  waits?: readonly number[];
}

const ENTRIES: readonly Entry[] = [
  { n: 7, title: "The cheap ground of safe C and Objective-C", kind: "arc" },
  { n: 8, title: "Sort the real and planted faults by cause", kind: "spike" },
  { n: 9, title: "Capabilities as phases", kind: "spike" },
  { n: 10, title: "Swift tokens", kind: "spike" },
  { n: 11, title: "Ceiling for steps in C, on paper", kind: "spike" },
  { n: 12, title: "A ticket for a row, in a copy", kind: "spike" },
  { n: 13, title: "A notation, on paper", kind: "spike" },
  { n: 14, title: "Type-select moved to steps in C", kind: "spike" },
  { n: 15, title: "Census of calls out", kind: "spike" },
  { n: 16, title: "Cost of a tool from the fork", kind: "spike" },
  { n: 17, title: "Handlers moved to steps in C", kind: "stub", waits: [8, 11, 14] },
  { n: 18, title: "A notation for handlers, generated", kind: "stub", waits: [8, 11, 13, 14] },
  { n: 19, title: "Capabilities for at work and at rest", kind: "stub", waits: [8, 9] },
  { n: 20, title: "A ticket for a row", kind: "stub", waits: [8, 12] },
  { n: 21, title: "Swift for slak's decisions", kind: "stub", waits: [8, 10] },
  { n: 22, title: "Naming the calls that run foreign code", kind: "stub", waits: [8, 15] },
  { n: 24, title: "Objects held through every call out", kind: "arc" },
];

const followersOf = (n: number): readonly Entry[] => ENTRIES.filter((entry) => entry.waits?.includes(n));
const entryAt = (key: string): Entry | undefined => ENTRIES.find((entry) => entryKey(entry.n) === key);

// ---------------------------------------------------------------------------
// The questions
// ---------------------------------------------------------------------------

type Effect = "blocks" | "informs";
/** Where a question is: not begun, being tried, leaning to an answer, or answered. */
type Stage = "open" | "running" | "leaning" | "answered";

interface Question {
  asks: string;
  tried?: string;
  session: string;
  options: readonly { label: string; found?: string }[];
  /** Which option the session comes to lean to, and why, from 0. */
  leans: number;
  why: string;
}

const QUESTIONS: Readonly<Record<number, Question>> = {
  8: {
    asks: "Are the fault classes right, and how big is the class of reentry that does not come through the door?",
    session: "slate-heron",
    options: [
      { label: "Yes: at least 90% placed, and reentry through AppKit is under a third", found: "61 of 66 faults placed. 9 are reentry through AppKit." },
      { label: "Placed, but reentry through AppKit is a third or more: naming the calls comes first" },
      { label: "No: the classes need redrawing" },
    ],
    leans: 0,
    why: "The classes hold: 61 of 66 faults have a place, and reentry through AppKit is 9 of them.",
  },
  9: {
    asks: "Can clang's capabilities hold at work and at rest inside an Objective-C method?",
    tried: "Code test: one .m file with -Wthread-safety",
    session: "brisk-larch",
    options: [
      { label: "Yes: a door call inside the bracket is refused", found: "Refused in the C function, and missed in 2 of 3 methods." },
      { label: "Only in C functions", found: "All 4 planted calls in C functions were refused." },
      { label: "No" },
    ],
    leans: 1,
    why: "Clang refuses the call in every C function and misses it in 2 of 3 Objective-C methods.",
  },
  13: {
    asks: "Does a notation of our own hold a real handler?",
    session: "quiet-ferry",
    options: [
      { label: "Yes: the pointer and type-select fit with at most 3 escapes to C each", found: "The pointer needs 2 escapes, and type-select needs 3." },
      { label: "No" },
    ],
    leans: 0,
    why: "Both handlers fit. The pointer needs 2 escapes to C and type-select needs 3.",
  },
  16: {
    asks: "What does a tool built from Apple's fork of LLVM cost?",
    tried: "Code test: one build of clang's libraries, timed",
    session: "amber-wharf",
    options: [
      { label: "Under an hour, and it reads slak with Apple's flags", found: "The build took 41 minutes and read every file of slak." },
      { label: "More than that" },
    ],
    leans: 0,
    why: "The build took 41 minutes, and the tool read every file of slak.",
  },
};

interface Standing {
  stage: Stage;
  effect: Effect;
  /** The option marked and not yet recorded, or the answer once it is. */
  pick?: number;
}

const effectAtFirst = (n: number): Effect => (n === 16 ? "informs" : "blocks");

const standingAt = (n: number, stage: Stage): Standing => ({
  stage,
  effect: effectAtFirst(n),
  ...(stage === "leaning" || stage === "answered" ? { pick: QUESTIONS[n].leans } : {}),
});

const allAt = (stage: Stage): Readonly<Record<number, Standing>> =>
  Object.fromEntries(Object.keys(QUESTIONS).map((n) => [n, standingAt(Number(n), stage)]));

const STAGE_WORDS: Readonly<Record<Stage, string>> = {
  open: "Waiting for an answer",
  running: "Running in a session",
  leaning: "Ready for your answer",
  answered: "Answered",
};

// ---------------------------------------------------------------------------
// What both cards share
// ---------------------------------------------------------------------------

type Go = (where: string) => void;

interface Shared {
  standings: Readonly<Record<number, Standing>>;
  settle: (n: number, change: Partial<Standing>) => void;
  /** The marks whose conversation the user has hidden. Shown is the default, so only these are kept. */
  hidden: ReadonlySet<string>;
  setHidden: (key: string, hide: boolean) => void;
  go: Go;
}

interface Opening {
  shared: Shared;
  onMark: (key: string) => void;
}

function Link({ children, onClick }: { children: React.ReactNode; onClick: () => void }): React.ReactElement {
  return (
    <TugPressable variant="link" className="mk-om-link" onClick={onClick}>
      {children}
    </TugPressable>
  );
}

/** The arc that is running, whose row the sidebar pins under its map. */
const RUNNING = 24;

const ARC_24 = {
  session: "humble-auger",
  arc: "slim-held-objects",
  from: "tangy-mace",
  /** How many steps are done; the next is in hand. */
  done: 3,
  steps: [
    "Sort the calls out by what they hold",
    "Hold the receiver through a send",
    "Hold a row through its redraw",
    "Hold a delegate through its callback",
    "Plant the four faults and refuse them",
    "Run the lab suite on all three systems",
    "Change the laws and the docs",
  ],
};

const RUNNING_WORDS = `Executing ${ARC_24.done + 1} of ${ARC_24.steps.length}`;

/** Where an entry stands, in words. */
function saysOf(entry: Entry, standings: Shared["standings"]): string {
  const standing = standings[entry.n];
  if (entry.n === 7) return "Joined";
  if (entry.n === RUNNING) return RUNNING_WORDS;
  if (entry.kind === "stub") return "Stub";
  if (standing !== undefined) return STAGE_WORDS[standing.stage];
  return entry.kind === "spike" ? STAGE_WORDS.open : "Ready to start";
}

function tileOf(entry: Entry, standings: Shared["standings"]): CycleMapTile {
  const standing = standings[entry.n];
  const waits = (entry.waits ?? []).filter((n) => standings[n]?.effect !== "informs");
  const state =
    entry.kind === "stub"
      ? "stub"
      : entry.n === 7 || standing?.stage === "answered"
        ? "joined"
        : entry.n === RUNNING || standing?.stage === "running"
          ? "running"
          : "ready";
  const says = saysOf(entry, standings);
  return {
    n: entry.n,
    state,
    waits,
    from: ["D"],
    title: entry.title,
    label: `${entry.title} · ${says}`,
    ...(entry.kind === "spike" ? { kind: "spike" as const } : {}),
  };
}

// ---------------------------------------------------------------------------
// A list of entries
// ---------------------------------------------------------------------------

function EntryList({ entries, trailing, shared, onMark }: Opening & { entries: readonly Entry[]; trailing?: (entry: Entry) => string }): React.ReactElement {
  return (
    <ul className="mk-om-list">
      {entries.map((entry) => (
        <li key={entry.n}>
          <TugPressable className="mk-om-next-row" onClick={() => onMark(entryKey(entry.n))}>
            <CycleMapTileFace tile={tileOf(entry, shared.standings)} hues={[]} size="compact" />
            <span className="mk-om-next-title">{entry.title}</span>
            {trailing !== undefined ? <span className="mk-om-quiet">{trailing(entry)}</span> : null}
          </TugPressable>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// An arc's page
// ---------------------------------------------------------------------------

const ARC_7 = {
  wanted:
    "I want safe C and Objective-C in slim and slak, and I want a structure for getting there before anything is built. Build nothing in this session. Read, think, and come back with the structure and a checklist for me to agree to.",
  purpose:
    "Three classes of fault in slim have nothing that catches them, and each has a cheap answer that depends on no open question: storage never freed, a read before a write, and three things slak’s Objective-C may do that its C may not.",
  ended:
    "The audit is done and slim-safe-ground is marked audited. The code does what the brief and the task list asked for. The verify is green: just ci, all 223 proofs, and the lab suite on macOS 15, 26 and 27, with 568 tests passing on each and none skipped.",
  steps: [
    "Plant the eight leaks",
    "Fail a proof that ends with storage held",
    "Fill every local with a pattern",
    "Read slak's Objective-C with libclang",
    "Refuse raw indexing",
    "Refuse unretained pointers",
    "Refuse a dropped BOOL",
  ],
};

interface Said {
  who: "you" | "model";
  turn: string;
  when: string;
  text: string;
}

const CONVERSATION: readonly { title: string; session: string; left: string; said: readonly Said[] }[] = [
  {
    title: "How it came about",
    session: "savory-spell",
    left: "1 turn left out",
    said: [
      { who: "you", turn: "#u1", when: "7:47:17 AM", text: ARC_7.wanted },
      {
        who: "model",
        turn: "#a3",
        when: "8:31:02 AM",
        text: "Three parts wait on no question, so they can land now: leaks, reads before a write, and three refusals for slak’s Objective-C. The rest are questions, and each is short.",
      },
    ],
  },
  {
    title: "The work",
    session: "earthy-moss",
    left: "6 turns left out",
    said: [{ who: "model", turn: "#a8", when: "2:12:40 PM", text: ARC_7.ended }],
  },
];

function Section({ title, from, children }: { title: string; from?: React.ReactNode; children: React.ReactNode }): React.ReactElement {
  return (
    <section className="mk-om-section">
      <div className="mk-om-section-head">
        <h3 className="mk-om-heading">{title}</h3>
        {from !== undefined ? <span className="mk-om-quiet">{from}</span> : null}
      </div>
      {children}
    </section>
  );
}

function Fold({ title, open, onOpenChange, children }: { title: string; open: boolean; onOpenChange: (open: boolean) => void; children: React.ReactNode }): React.ReactElement {
  return (
    <div className="mk-om-section mk-om-ruled">
      <TugFoldHeader className="mk-om-fold" open={open} chevron="leading" chevronSize="sm" onOpenChange={onOpenChange}>
        <span className="mk-om-heading">{title}</span>
      </TugFoldHeader>
      {open ? children : null}
    </div>
  );
}

function ArcPage({ entry, shared, onMark }: Opening & { entry: Entry }): React.ReactElement {
  const key = entryKey(entry.n);
  const kept = !shared.hidden.has(key);
  const [steps, setSteps] = useState(false);
  // A link into the conversation shows it for now, and leaves the kept choice alone.
  const [sought, setSought] = useState<{ turn: string; press: number } | null>(null);
  const shown = kept || sought !== null;
  const conversation = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (sought === null) return;
    conversation.current?.querySelector(`[data-turn="${CSS.escape(sought.turn)}"]`)?.scrollIntoView({ block: "center" });
  }, [sought]);
  const { go, standings } = shared;
  const session = (name: string): React.ReactElement => <Link onClick={() => go(`${CYCLE.project}:${name}`)}>{`${CYCLE.project}:${name}`}</Link>;

  if (entry.n === RUNNING) {
    return (
      <div className="mk-om-body">
        <div className="mk-om-top mk-om-headed">
          <span className="mk-om-title">{entry.title}</span>
          <Track />
        </div>
        <dl className="mk-om-facts">
          <dt>Session</dt>
          <dd>{session(ARC_24.session)}</dd>
          <dt>Arc</dt>
          <dd>
            <TugAtomRef entity={{ kind: "arc", name: ARC_24.arc }} />
          </dd>
          <dt>Started from</dt>
          <dd>{session(ARC_24.from)}</dd>
          <dt>Brief</dt>
          <dd>
            <TugAtomRef entity={{ kind: "file", path: "briefs/slim-held-objects-brief.md", annotate: false }} ellipsis="label" />
          </dd>
        </dl>
        <ol className="mk-om-step-rows">
          {ARC_24.steps.map((step, i) => (
            <TugStepRow key={step} density="compact" state={i < ARC_24.done ? "done" : i === ARC_24.done ? "busy" : "pending"} label={`${i + 1}. ${step}`} />
          ))}
        </ol>
        <div className="mk-om-row">
          <TugPushButton className="mk-om-end" size="sm" emphasis="outlined" onClick={() => go("a confirm, and then the arc stops")}>
            Stop
          </TugPushButton>
        </div>
      </div>
    );
  }

  if (entry.n !== 7) {
    return (
      <div className="mk-om-body">
        <div className="mk-om-top mk-om-headed">
          <span className="mk-om-title">{entry.title}</span>
          <span className="mk-om-quiet">Ready to start</span>
        </div>
      </div>
    );
  }

  const seek = (turn: string): React.ReactElement => (
    <Link onClick={() => setSought((was) => ({ turn, press: (was?.press ?? 0) + 1 }))}>{`${turn} below`}</Link>
  );
  const ready = ENTRIES.filter((one) => one.kind === "arc" && one.n !== 7);
  const questions = ENTRIES.filter((one) => one.kind === "spike" && standings[one.n]?.stage !== "answered");
  const holds = (one: Entry): string => {
    const effect = standings[one.n]?.effect ?? "blocks";
    const count = followersOf(one.n).length;
    if (count === 0) return "";
    return effect === "blocks" ? `Blocks ${count}` : `Informs ${count}`;
  };

  return (
    <div className="mk-om-body">
      <div className="mk-om-top mk-om-headed">
        <span className="mk-om-title">{entry.title}</span>
        <span className="mk-om-quiet">Joined</span>
      </div>
      <dl className="mk-om-facts">
        <dt>Cycle</dt>
        <dd>
          <Link onClick={() => go("the cycle")}>{CYCLE.name}</Link>
        </dd>
        <dt>Arc</dt>
        <dd>
          <TugAtomRef entity={{ kind: "arc", name: "slim-safe-ground" }} />
        </dd>
        <dt>Session</dt>
        <dd>{session("earthy-moss")}</dd>
        <dt>Started from</dt>
        <dd>{session("savory-spell")}</dd>
        <dt>Brief</dt>
        <dd>
          <TugAtomRef entity={{ kind: "file", path: "briefs/slim-safe-ground-brief.md", annotate: false }} ellipsis="label" />
        </dd>
        <dt>From</dt>
        <dd>
          <Link onClick={() => onMark(sketchKey("D"))}>Sketch D</Link>
          {`: ${WANT_D}`}
        </dd>
      </dl>
      <Section title="You wanted" from={seek("#u1")}>
        <blockquote className="mk-om-quote">{ARC_7.wanted}</blockquote>
      </Section>
      <Section title="What the brief set out" from="Its Purpose">
        <p className="mk-om-words">{ARC_7.purpose}</p>
      </Section>
      <Section title="How it ended" from={seek("#a8")}>
        <p className="mk-om-words">{ARC_7.ended}</p>
      </Section>
      <Section title="Next">
        <div className="mk-om-list-group">
          <span className="mk-om-quiet">Running now</span>
          <EntryList entries={ready} shared={shared} onMark={onMark} />
        </div>
        <div className="mk-om-list-group">
          <span className="mk-om-quiet">Questions waiting for an answer</span>
          <EntryList entries={questions} trailing={holds} shared={shared} onMark={onMark} />
        </div>
      </Section>
      <Fold title={`Steps · ${ARC_7.steps.length} of ${ARC_7.steps.length} done`} open={steps} onOpenChange={setSteps}>
        <ol className="mk-om-steps">
          {ARC_7.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </Fold>
      <Fold
        title="Conversation · 3 turns of 10"
        open={shown}
        onOpenChange={(open) => {
          setSought(null);
          shared.setHidden(key, !open);
        }}
      >
        <div className="mk-om-conversation" ref={conversation}>
          {CONVERSATION.map((half) => (
            <Section key={half.title} title={half.title} from={session(half.session)}>
              <SaidRows said={half.said} />
              <Link onClick={() => go("the turns left out, shown in place")}>{`… ${half.left}`}</Link>
            </Section>
          ))}
        </div>
      </Fold>
    </div>
  );
}

/** A running arc's track: how far along, and in words. */
function Track(): React.ReactElement {
  return (
    <span className="mk-om-track">
      <span className="mk-om-track-bar">
        <TugProgressIndicator variant="bar" state="running" value={ARC_24.done} max={ARC_24.steps.length} />
      </span>
      <span className="mk-om-quiet">{RUNNING_WORDS}</span>
    </span>
  );
}

function SaidRows({ said }: { said: readonly Said[] }): React.ReactElement {
  return (
    <>
      {said.map((one) => (
        <div key={one.turn} data-turn={one.turn}>
          <TugTranscriptEntry
            participant={one.who === "you" ? "user" : "assistant"}
            identifier={one.who === "you" ? "You" : "Opus"}
            timestamp={one.when}
            headerTrailing={<span className="mk-om-quiet">{one.turn}</span>}
            body={<div className="mk-om-said">{one.text}</div>}
          />
        </div>
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// A question's page
// ---------------------------------------------------------------------------

const EFFECTS = [
  { value: "blocks", label: "Blocks", tooltip: "What it blocks cannot start until it is answered" },
  { value: "informs", label: "Informs", tooltip: "What it informs can start without the answer" },
];

function QuestionPage({ entry, shared, onMark }: Opening & { entry: Entry }): React.ReactElement {
  const question = QUESTIONS[entry.n];
  const standing = shared.standings[entry.n];
  const radioId = useId();
  const effectId = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: {
      [radioId]: (value) => shared.settle(entry.n, { pick: Number(value) }),
      [effectId]: (value) => shared.settle(entry.n, { effect: value === "informs" ? "informs" : "blocks" }),
    },
  });

  if (question === undefined || standing === undefined) {
    return (
      <div className="mk-om-body">
        <div className="mk-om-top">
          <span className="mk-om-title">{entry.title}</span>
          <span className="mk-om-quiet">{`${STAGE_WORDS.open}. Questions 8, 9, 13 and 16 are drawn whole.`}</span>
        </div>
      </div>
    );
  }

  const { stage, pick, effect } = standing;
  const place = `${CYCLE.project}:${question.session}`;
  const picked = pick !== undefined ? question.options[pick] : undefined;
  // What was found is known once the session has looked.
  const found = stage === "leaning" || stage === "answered";

  return (
    <ResponderScope>
      <div className="mk-om-body" ref={responderRef as (el: HTMLDivElement | null) => void}>
        <div className="mk-om-question">
          <div className="mk-om-top">
            <span className="mk-om-quiet mk-om-headed">{`${entry.title} · ${STAGE_WORDS[stage]}`}</span>
            <span className="mk-om-asks">{question.asks}</span>
            {question.tried !== undefined ? <span className="mk-om-quiet">{question.tried}</span> : null}
          </div>

          {stage === "open" ? (
            <div className="mk-om-row">
              <TugPushButton
                size="sm"
                emphasis="filled"
                role="action"
                subtype="icon-text"
                icon={<Play />}
                onClick={() => {
                  shared.settle(entry.n, { stage: "running" });
                  shared.go(`a new Session card with “/spike ${CYCLE.id}/${entry.n}” in its composer, unsent`);
                }}
              >
                Run in New Session
              </TugPushButton>
            </div>
          ) : null}
          {stage === "running" ? (
            <div className="mk-om-lean">
              <p>
                <Link onClick={() => shared.go(place)}>{place}</Link> is finding out. What it finds is written under each answer.
              </p>
            </div>
          ) : null}
          {stage === "leaning" ? (
            <div className="mk-om-lean">
              <p>
                <span className="mk-om-strong">The session marked the answer it leans to</span>
              </p>
              <p>{question.why}</p>
              <Link onClick={() => shared.go(place)}>{`Talk it over in ${place}`}</Link>
            </div>
          ) : null}

          {stage === "answered" && picked !== undefined ? (
            <>
              <div className="mk-om-answer">
                <span className="mk-om-strong">{picked.label}</span>
                {picked.found !== undefined ? <span>{picked.found}</span> : null}
                <span className="mk-om-quiet">
                  You answered this. It was tried in <Link onClick={() => shared.go(place)}>{place}</Link>.
                </span>
              </div>
              <div className="mk-om-section">
                <span className="mk-om-quiet">Not chosen</span>
                {question.options.map((option, i) => (i === pick ? null : <span key={option.label}>{option.label}</span>))}
              </div>
            </>
          ) : (
            <TugRadioGroup
              size="md"
              aria-label="The answer"
              senderId={radioId}
              value={pick !== undefined ? String(pick) : ""}
              items={question.options.map((option, i) => ({
                value: String(i),
                label: <span className="mk-om-option">{option.label}</span>,
                ...(found && option.found !== undefined ? { description: option.found } : {}),
              }))}
            />
          )}

          <div className="mk-om-row">
            {stage === "answered" ? (
              <TugPushButton size="sm" emphasis="outlined" onClick={() => shared.settle(entry.n, { stage: "open", pick: undefined })}>
                Ask Again
              </TugPushButton>
            ) : (
              <TugPushButton
                size="sm"
                emphasis={stage === "leaning" ? "filled" : "outlined"}
                role="action"
                disabled={pick === undefined}
                onClick={() => shared.settle(entry.n, { stage: "answered" })}
              >
                Record Answer
              </TugPushButton>
            )}
            {stage !== "answered" ? (
              <TugPushButton className="mk-om-end" size="sm" emphasis="ghost" onClick={() => shared.go("a confirm, and then the question is dropped")}>
                Drop
              </TugPushButton>
            ) : null}
          </div>

          <Effects entry={entry} effect={effect} answered={stage === "answered"} senderId={effectId} shared={shared} onMark={onMark} />
        </div>
      </div>
    </ResponderScope>
  );
}

/** What the question does to other work, over the entries it does it to. */
function Effects({
  entry,
  effect,
  answered,
  senderId,
  shared,
  onMark,
}: Opening & { entry: Entry; effect: Effect; answered: boolean; senderId: string }): React.ReactElement {
  const followers = followersOf(entry.n);
  const none = followers.length === 0;
  const heading = effect === "informs" ? "Informing:" : answered ? "No longer blocking:" : "Blocking:";
  return (
    <div className="mk-om-section mk-om-ruled">
      <div className="mk-om-row">
        <TugSegmentedControl
          size="xs"
          items={EFFECTS}
          value={effect}
          senderId={senderId}
          disabled={none || answered}
          aria-label="Whether this question blocks or informs"
        />
        {none ? <span className="mk-om-quiet">Nothing here to block or inform</span> : null}
      </div>
      {none ? null : (
        <div className="mk-om-list-group">
          <span className="mk-om-quiet">{heading}</span>
          <EntryList entries={followers} shared={shared} onMark={onMark} />
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The other pages: a stub, for the far end of the same two words, and a sketch
// ---------------------------------------------------------------------------

function StubPage({ entry, shared, onMark }: Opening & { entry: Entry }): React.ReactElement {
  const before = ENTRIES.filter((one) => entry.waits?.includes(one.n));
  const open = before.filter((one) => shared.standings[one.n]?.stage !== "answered");
  const by = (effect: Effect): readonly Entry[] => open.filter((one) => (shared.standings[one.n]?.effect ?? "blocks") === effect);
  const groups = [
    { heading: "Blocked by:", entries: by("blocks") },
    { heading: "Informed by:", entries: by("informs") },
  ].filter((group) => group.entries.length > 0);
  return (
    <div className="mk-om-body">
      <div className="mk-om-top">
        <span className="mk-om-title mk-om-headed">{entry.title}</span>
        <span className="mk-om-quiet">Stub, promised by memory-safety-brief.md</span>
      </div>
      {groups.map((group) => (
        <div key={group.heading} className="mk-om-list-group">
          <span className="mk-om-quiet">{group.heading}</span>
          <EntryList entries={group.entries} shared={shared} onMark={onMark} />
        </div>
      ))}
    </div>
  );
}

function Page({ mark, shared, onMark }: Opening & { mark: string }): React.ReactElement {
  const entry = entryAt(mark);
  if (entry === undefined) {
    return (
      <div className="mk-om-body">
        <div className="mk-om-top">
          <span className="mk-om-title mk-om-headed">Sketch D</span>
          <p className="mk-om-words">{WANT_D}</p>
        </div>
      </div>
    );
  }
  const Body = entry.kind === "arc" ? ArcPage : entry.kind === "spike" ? QuestionPage : StubPage;
  return <Body entry={entry} shared={shared} onMark={onMark} />;
}

// ---------------------------------------------------------------------------
// The cards
// ---------------------------------------------------------------------------

interface OpenMark {
  key: string;
  closing: boolean;
}

/** One mark is open at a time: a press shuts the one that is, and a press on that one only shuts it. */
function useMarks(first: string): { marks: readonly OpenMark[]; press: (key: string) => void; show: (key: string) => void; closed: (key: string) => void } {
  const [marks, setMarks] = useState<readonly OpenMark[]>([{ key: first, closing: false }]);
  const swap = (key: string, toggles: boolean): void =>
    setMarks((was) => {
      const standing = was.some((mark) => mark.key === key && !mark.closing);
      if (standing && !toggles) return was;
      const shut = was.map((mark) => ({ ...mark, closing: true }));
      return standing ? shut : [...shut.filter((mark) => mark.key !== key), { key, closing: false }];
    });
  return {
    marks,
    press: (key) => swap(key, true),
    show: (key) => swap(key, false),
    closed: (key) => setMarks((was) => was.filter((mark) => mark.key !== key || !mark.closing)),
  };
}

// A question nothing waits on stands on a shelf, as it does on the real map.
const LOOSE = ENTRIES.filter((entry) => entry.kind === "spike" && followersOf(entry.n).length === 0).map((entry) => entry.n);

function CardHead(): React.ReactElement {
  return (
    <div className="mk-om-card-head">
      <TugSessionRow
        presentation="masthead"
        indicator={<CycleRailEmblem read={CYCLE} />}
        indicatorFit="content"
        name={`${CYCLE.project}: ${CYCLE.name}`}
        description="Bring slim closer to the memory safety that Rust and Swift give by default"
        activity="4/5 landed · 10 open questions · 8 stubs. Arc 24 is running"
      />
    </div>
  );
}

/**
 * The sidebar card whose map only picks. What is picked opens under the map,
 * and the running arc's row stands there folded when it is not the one picked.
 */
function SidebarBelow({ shared }: { shared: Shared }): React.ReactElement {
  const [picked, setPicked] = useState<string | null>(null);
  const card = useRef<HTMLDivElement | null>(null);
  const hold = useRef<HTMLDivElement | null>(null);
  const running = entryKey(RUNNING);
  const rows = picked === null || picked === running ? [running] : [picked, running];
  const toggle = (key: string): void => setPicked((was) => (was === key ? null : key));

  // The grip sets the map's height by hand, written to the card and never to state.
  const drag = (down: React.PointerEvent<HTMLDivElement>): void => {
    const grip = down.currentTarget;
    const from = hold.current?.offsetHeight ?? 0;
    const whole = hold.current?.scrollHeight ?? 0;
    grip.setPointerCapture(down.pointerId);
    const move = (at: PointerEvent): void => {
      const next = Math.max(64, Math.min(whole, from + at.clientY - down.clientY));
      card.current?.style.setProperty("--mk-om-map-height", `${next}px`);
    };
    const up = (): void => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
  };

  return (
    <div className="mk-om-card" data-place="sidebar" ref={card}>
      <CardHead />
      <div className="mk-om-map-hold" ref={hold}>
        <CycleMap
          tiles={ENTRIES.map((entry) => tileOf(entry, shared.standings))}
          sketches={SKETCHES}
          shelves={[{ key: "loose", heading: "Questions", members: LOOSE }]}
          emblem={CYCLE.emblem}
          size="full"
          wrap
          chosen={new Set(picked !== null ? [picked] : [])}
          onPress={toggle}
          onClear={() => setPicked(null)}
        />
      </div>
      <div
        className="mk-om-grip"
        role="separator"
        aria-orientation="horizontal"
        aria-label="The map's height"
        onPointerDown={drag}
        onDoubleClick={() => card.current?.style.removeProperty("--mk-om-map-height")}
      >
        <span className="mk-om-grip-bar" />
      </div>
      <div className="mk-om-foot">
        {rows.map((key) => {
          const entry = entryAt(key);
          const open = key === picked;
          return (
            <div key={key} className="mk-om-foot-item" data-open={open ? "" : undefined}>
              <TugFoldHeader className="mk-om-foot-row" open={open} chevron="trailing" chevronSize="sm" onOpenChange={() => toggle(key)}>
                {entry !== undefined ? <CycleMapTileFace tile={tileOf(entry, shared.standings)} hues={[]} size="compact" /> : null}
                <span className="mk-om-foot-name">
                  <span className="mk-om-foot-title">{entry?.title ?? "Sketch D"}</span>
                  {entry?.n === RUNNING ? <Track /> : entry !== undefined ? <span className="mk-om-quiet">{saysOf(entry, shared.standings)}</span> : null}
                </span>
              </TugFoldHeader>
              {open ? <Page mark={key} shared={shared} onMark={setPicked} /> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Card({ place, shared, held }: { place: "full" | "sidebar"; shared: Shared; held: ReturnType<typeof useMarks> }): React.ReactElement {
  const { marks, press, show, closed } = held;
  return (
    <div className="mk-om-card" data-place={place}>
      <CardHead />
      <div className="mk-om-card-body">
        <CycleMap
          tiles={ENTRIES.map((entry) => tileOf(entry, shared.standings))}
          sketches={SKETCHES}
          shelves={[{ key: "loose", heading: "Questions", members: LOOSE }]}
          emblem={CYCLE.emblem}
          size={place === "full" ? "titled" : "full"}
          wrap
          chosen={new Set(marks.filter((mark) => !mark.closing).map((mark) => mark.key))}
          onPress={press}
          onClear={() => {}}
          open={marks.map(
            ({ key, closing }): CycleMapOpen => ({
              key,
              closing,
              body: <Page key={key} mark={key} shared={shared} onMark={show} />,
              onClosed: () => closed(key),
            }),
          )}
          sealsOpen
        />
      </div>
    </div>
  );
}

/** What the run looks like from the session's side. */
function SessionSide({ n, standing }: { n: number; standing: Standing }): React.ReactElement {
  const question = QUESTIONS[n];
  const said: Said[] = [{ who: "you", turn: "#u1", when: "9:02:11 AM", text: `/spike ${CYCLE.id}/${n}` }];
  if (standing.stage === "running") said.push({ who: "model", turn: "#a1", when: "9:02:30 AM", text: `The question: ${question.asks} I’ll try the cheapest test first and write what I find under each answer.` });
  if (standing.stage === "leaning" || standing.stage === "answered") {
    said.push({ who: "model", turn: "#a1", when: "9:40:52 AM", text: `${question.why} I lean to “${question.options[question.leans].label}”. Shall I record that as your answer?` });
  }
  if (standing.stage === "answered" && standing.pick !== undefined) {
    said.push({ who: "you", turn: "#u2", when: "9:44:08 AM", text: `Record “${question.options[standing.pick].label}”.` });
  }
  return (
    <div className="mk-om-card">
      <div className="mk-om-card-head">
        <span className="mk-om-strong">{`${CYCLE.project}:${question.session}`}</span>
      </div>
      <div className="mk-om-card-body">
        {standing.stage === "open" ? <p className="mk-om-note">Not run yet. Press Run in New Session on the question above.</p> : <SaidRows said={said} />}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The mockup
// ---------------------------------------------------------------------------

const SHOWN = [
  { value: entryKey(7), label: "Arc 7" },
  { value: entryKey(9), label: "Question 9" },
  { value: entryKey(16), label: "Question 16" },
  { value: entryKey(18), label: "Stub 18" },
];

const OPENS = [
  { value: "below", label: "Below the Map" },
  { value: "map", label: "In the Map" },
];

const STAGES: readonly { value: Stage; label: string }[] = [
  { value: "open", label: "Not Run" },
  { value: "running", label: "Running" },
  { value: "leaning", label: "Leaning" },
  { value: "answered", label: "Answered" },
];

function MockupOpenedMark(): React.ReactElement {
  const [standings, setStandings] = useState(() => allAt("open"));
  const [stage, setStage] = useState<Stage>("open");
  const [hidden, setHiddenKeys] = useState<ReadonlySet<string>>(new Set());
  const [went, setWent] = useState<string | null>(null);
  const full = useMarks(entryKey(7));
  const sidebar = useMarks(entryKey(13));
  const [opens, setOpens] = useState("below");
  const shownId = useId();
  const stageId = useId();
  const opensId = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: {
      [shownId]: (value) => full.show(value),
      [opensId]: (value) => setOpens(value === "map" ? "map" : "below"),
      [stageId]: (value) => {
        const next = STAGES.find((one) => one.value === value)?.value ?? "open";
        setStage(next);
        setStandings(allAt(next));
      },
    },
  });
  const shared: Shared = {
    standings,
    settle: (n, change) => setStandings((was) => ({ ...was, [n]: { ...was[n], ...change } })),
    hidden,
    setHidden: (key, hide) =>
      setHiddenKeys((was) => {
        const next = new Set(was);
        if (hide) next.add(key);
        else next.delete(key);
        return next;
      }),
    go: setWent,
  };
  const onFull = full.marks.find((mark) => !mark.closing)?.key ?? "";
  const asked = entryAt(onFull);
  const run = asked !== undefined && QUESTIONS[asked.n] !== undefined ? asked.n : 13;

  return (
    <ResponderScope>
      <div className="mk-content" ref={responderRef as (el: HTMLDivElement | null) => void}>
        <section className="mk-section">
          <h2 className="mk-section-title">The full-size card</h2>
          <div className="mk-om-controls">
            <span className="mk-om-control">
              <span className="mk-om-note">Show</span>
              <TugSegmentedControl size="sm" items={SHOWN} value={onFull} senderId={shownId} aria-label="Show" />
            </span>
            <span className="mk-om-control">
              <span className="mk-om-note">Questions are</span>
              <TugSegmentedControl size="sm" items={STAGES.map((one) => ({ ...one }))} value={stage} senderId={stageId} aria-label="Questions are" />
            </span>
          </div>
          <Card place="full" shared={shared} held={full} />
          <p className="mk-om-note" role="status">
            {went !== null ? `That press would open ${went}.` : "Press any mark to open it. A press that would leave the card says here where it would go."}
          </p>
        </section>
        <section className="mk-section">
          <h2 className="mk-section-title">The sidebar card, over the same record</h2>
          <div className="mk-om-controls">
            <span className="mk-om-control">
              <span className="mk-om-note">A mark opens</span>
              <TugSegmentedControl size="sm" items={OPENS} value={opens} senderId={opensId} aria-label="A mark opens" />
            </span>
          </div>
          <p className="mk-om-note">
            Below the map, the map only picks. The running arc’s row is its page, folded: press it and it opens where it stands. Press any
            mark and that entry opens in the same place, over the running row. Drag the grip to give the map more or less room, and
            double-click it for the whole map.
          </p>
          {opens === "below" ? <SidebarBelow shared={shared} /> : <Card place="sidebar" shared={shared} held={sidebar} />}
        </section>
        <section className="mk-section">
          <h2 className="mk-section-title">
            <ExternalLink size={11} aria-hidden="true" /> {`The session that runs question ${run}`}
          </h2>
          <p className="mk-om-note">
            The answer can be recorded on the map or by saying so here. Either way it is yours: the session leans, and never records an
            answer you did not give.
          </p>
          <SessionSide n={run} standing={standings[run]} />
        </section>
      </div>
    </ResponderScope>
  );
}

export const mockup: MockupDef = {
  name: "opened-mark",
  title: "Opened Mark",
  blurb: "How should an opened mark read on the cycle map, and how is a question run and answered from it?",
  icon: "Diamond",
  size: {
    min: { width: 420, height: 420 },
    preferred: { width: 780, height: 940 },
  },
  component: () => <MockupOpenedMark />,
};
