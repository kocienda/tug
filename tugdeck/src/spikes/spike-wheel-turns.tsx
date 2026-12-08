/**
 * spike-wheel-turns.tsx — a Wheel turn is composed from clauses we know in
 * advance; what does it look like set as what it is, rather than as prose?
 *
 * A stage prompt is not writing. `wheel::prompt::compose` builds it from at
 * most seven clauses, in a fixed order, each with fixed wording: the ask, the
 * `where:` line, an audit's `re-audit:` line, `citations:`, what changed since
 * the document was written, the stop the arc is resuming from, and what the
 * worktree holds uncommitted. The transcript shows all of that as three or
 * four paragraphs of body text, so a row the reader meets dozens of times an
 * arc is the densest, least scannable thing in the column: a 36-character
 * uuid, an absolute path that wraps, and a comma-run of twelve file paths.
 *
 * The Shipped setting below is the row on main: `SessionWheelTurn`
 * (`components/tugways/cards/session-wheel-turn.tsx`), drawn by the
 * transcript's Wheel row from `lib/wheel-turn.ts`. This spike stays as the
 * place to judge it across the grammar's whole range, beside the prose it
 * replaced and the cuts that might replace it. It reads the prompt's
 * own bytes back into clauses and sets them five ways:
 *
 *   - **Prose**: the prompt as markdown, what the row showed before.
 *   - **Shipped**: the row on main, `SessionWheelTurn` exactly. It was chosen
 *     here as "Blend": the first cut's labelled grid (a "Ledger") for the
 *     steps, the place and the session, the session as its live atom, and
 *     the citations as Brief's disclosure, open by default, one path to a
 *     line aligned to the value column.
 *   - **Brief**, **Names**, **Paths**: one shape, three ways to show the
 *     citations. The shape: the headline; one quiet line for what is the
 *     same on every turn of an arc (the steps left, the place, the session);
 *     then any news (a hand-off, a stale audit, a stop, uncommitted work) as
 *     a paragraph with a run-in label. No columns, and one typeface but
 *     for paths and shas. Brief keeps the citations behind a count, Names
 *     runs their file names inline, Paths lists each path on a line of its
 *     own under the label.
 *
 * The first Ledger was judged on screen and found too busy: a directory
 * column inside the value column, and a file atom with an icon and an
 * underline for each of twelve citations. A Stacked cut (each label on its
 * own line) made a routine turn half a screen tall. Blend kept the Ledger's
 * grid for the facts and took Brief's plain paths for the citations.
 *
 * Every scenario below is a verbatim prompt the composer can produce, one per
 * shape of the grammar, so each treatment is judged across its whole range.
 */

import "./spike.css";
import "./spike-wheel-turns.css";

import React, { useId, useState } from "react";
import { ChevronRight } from "lucide-react";

import type { SpikeDef } from "./spike-registry";
import { TugChoiceGroup, type TugChoiceItem } from "@/components/tugways/tug-choice-group";
import { TugMarkdownBlock } from "@/components/tugways/tug-markdown-block";
import { TugTranscriptEntry } from "@/components/tugways/tug-transcript-entry";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { ANNOTATION_CLASS } from "@/lib/annotator/types";
import { cn } from "@/lib/utils";
import {
  parseWheelTurn,
  selectionSteps,
  wheelCommitText,
  wheelSessionShort,
  wheelTurnFacts,
  wheelTurnHeadline,
  type WheelFact,
  type WheelTurn,
} from "@/lib/wheel-turn";
import { SessionWheelTurn } from "@/components/tugways/cards/session-wheel-turn";
import { TugArcAtom } from "@/components/tugways/tug-arc-atom";

// ---------------------------------------------------------------------------
// Fixtures: verbatim prompts, one per shape the composer produces
// ---------------------------------------------------------------------------

const ARC = "liven-depth-grounding";
const ROOT = "/Users/kocienda/Mounts/u/src/liven";
const WORKTREE = `${ROOT}/.tug/worktrees/${ARC}`;
const SESSION = "4eda35de-4b50-49d3-be9a-9dc93e38e0e3";
const CITATIONS = [
  "notes/liven-method.md",
  "reels/props/car.toml",
  "reels/props/serpent.toml",
  "Sources/LivenKit/Scene.swift",
  "Sources/LivenKit/Shade.swift",
  "reels/shape.liven",
  "reels/out/shape.png",
  "CLAUDE.md",
  "Sources/LivenKit/Meshes.swift",
  "Sources/LivenEngine/Shaders.swift",
  "Sources/LivenKit/Sets.swift",
  "Examples/follow-in-depth.liven",
].join(", ");

const whereImplement = (step: number, through: number, handOff?: string): string =>
  `where: worktree ${WORKTREE} · session ${SESSION} bound · stage implement · Step ${step} in hand, through ${through}` +
  (handOff !== undefined ? ` · its hand-off: ${handOff}` : "");

interface Scenario {
  title: string;
  time: string;
  turn: number;
  text: string;
}

const SCENARIOS: Scenario[] = [
  {
    title: "Implement a step · the common case",
    time: "6:46:46 PM",
    turn: 6,
    text: [
      `/tugplug:arc-implement ${ARC} implement Step 3 and end the turn; Steps 3-6 remain on this arc`,
      whereImplement(3, 6),
      `citations: ${CITATIONS}`,
    ].join("\n\n"),
  },
  {
    title: "Implement the last step",
    time: "7:31:02 PM",
    turn: 9,
    text: [
      `/tugplug:arc-implement ${ARC} implement Step 6 and end the turn; it is the arc's last step`,
      whereImplement(6, 6),
      `citations: ${CITATIONS}`,
    ].join("\n\n"),
  },
  {
    title: "A step still open · the re-ask",
    time: "7:02:19 PM",
    turn: 7,
    text: [
      `/tugplug:arc-implement ${ARC} Step 4 is still open: finish it, close it, and end the turn; Steps 4-6 remain on this arc`,
      whereImplement(4, 6),
    ].join("\n\n"),
  },
  {
    title: "Resume from a hand-off · after a compaction",
    time: "7:14:40 PM",
    turn: 8,
    text: [
      `/tugplug:arc-implement ${ARC} resume Step 5 from its yield: hand-off in the arc record, close it, and end the turn; Steps 5-6 remain on this arc`,
      whereImplement(
        5,
        6,
        "yield: round 7 landed the depth pass; Shade.swift and Shaders.swift are in play; next is the ground-contact shadow and the shape.liven reel",
      ),
      `citations: ${CITATIONS}`,
    ].join("\n\n"),
  },
  {
    title: "Devise",
    time: "6:12:05 PM",
    turn: 1,
    text: [
      `/tugplug:arc-devise a plan for briefs/liven-depth-grounding-brief.md, honoring every [B##] decision it records 🢂 ${ARC}`,
      `where: checkout ${ROOT} · session ${SESSION} bound · stage devise`,
      `citations: ${CITATIONS}`,
    ].join("\n\n"),
  },
  {
    title: "Review",
    time: "6:24:51 PM",
    turn: 2,
    text: [
      `/tugplug:arc-review ${ARC}`,
      `where: checkout ${ROOT} · session ${SESSION} bound · stage review`,
    ].join("\n\n"),
  },
  {
    title: "Re-audit · the mark went stale",
    time: "8:03:27 PM",
    turn: 12,
    text: [
      `/tugplug:arc-audit ${ARC}`,
      `where: worktree ${WORKTREE} · session ${SESSION} bound · stage audit`,
      "re-audit: the audit's mark is stale — a round landed after the audit (staleness: head)",
    ].join("\n\n"),
  },
  {
    title: "Resuming a stopped arc · every clause at once",
    time: "9:40:12 AM",
    turn: 14,
    text: [
      `/tugplug:arc-implement ${ARC} implement Step 4 and end the turn; Steps 4-6 remain on this arc`,
      whereImplement(4, 6),
      `citations: ${CITATIONS}`,
      [
        "what changed in those files since this document was written:",
        "a3f09c21e liven(shade): Split the depth ramp from the tint",
        "5be1d7702 liven(meshes): Give the serpent a ground plane",
        "c07e4419a reels(shape): Re-render after the mesh change",
      ].join("\n"),
      "this arc was stopped in implement — stopped by you; the user answered: keep the ramp linear, the eased one bands on the car; it is resuming",
      "the arc's worktree has uncommitted changes — they are this arc's own, from the step it was stopped in: Sources/LivenKit/Shade.swift, reels/out/depth.png",
    ].join("\n\n"),
  },
];

// ---------------------------------------------------------------------------
// The treatments
// ---------------------------------------------------------------------------

/**
 * The earlier treatments' headline: one sentence over the facts. The shipped
 * row moved the verb into its grid's label column.
 */
function WheelTurnHeadline({ turn }: { turn: WheelTurn }): React.ReactElement {
  const { verb, object, flag } = wheelTurnHeadline(turn);
  return (
    <span className="session-wheel-turn-headline" title={turn.command}>
      <span className="session-wheel-turn-sentence">
        <span className="sp-wt-verb">{verb}</span>{" "}
        <span className="session-wheel-turn-object">{object}</span>
        {flag !== null ? (
          <>
            {" "}
            <span className="session-wheel-turn-flag">{flag}</span>
          </>
        ) : null}
      </span>
      <TugArcAtom name={turn.arc} />
    </span>
  );
}

type Treatment = "shipped" | "ledger" | "brief" | "names" | "paths";

const TREATMENTS: TugChoiceItem[] = [
  { value: "shipped", label: "Prose" },
  { value: "ledger", label: "Shipped" },
  { value: "brief", label: "Brief" },
  { value: "names", label: "Names" },
  { value: "paths", label: "Paths" },
];

const TREATMENT_BLURB: Record<Treatment, string> = {
  shipped: "Before: the prompt's paragraphs as body text, every clause at the same weight.",
  ledger:
    "The row on main, chosen here as Blend: labelled rows for the steps, the place and the session (as its atom), and the citations as a disclosure, open by default, one path to a line.",
  brief:
    "The headline, one quiet line of what never changes within an arc, then any news. Citations are a count; press it for the paths.",
  names:
    "The same, with the cited files' names run inline after their label. Always visible, two or three lines.",
  paths:
    "The same, with every cited path on a line of its own, indented under the label. Always visible, a line per file.",
};

/** How a compact row shows its citations. */
type CiteMode = "count" | "names" | "paths";

/** A file as plain text that opens on a press: no icon, no rule at rest. */
function FileText({
  path,
  root,
  full,
}: {
  path: string;
  root: string | null;
  /** Show the directory, muted, ahead of the name. */
  full: boolean;
}): React.ReactElement {
  const absolute =
    root !== null && !path.startsWith("/") ? `${root.replace(/\/+$/, "")}/${path}` : path;
  const slash = path.lastIndexOf("/");
  return (
    <span
      className={cn("sp-wt-file", ANNOTATION_CLASS)}
      data-tug-annotation="file-path"
      data-path={absolute}
      data-tug-focus="refuse"
      data-no-activate=""
      title={path}
    >
      {full && slash >= 0 ? <span className="sp-wt-file-dir">{path.slice(0, slash + 1)}</span> : null}
      <span className="sp-wt-file-name">{slash < 0 ? path : path.slice(slash + 1)}</span>
    </span>
  );
}

function PathList({ paths, root }: { paths: string[]; root: string | null }): React.ReactElement {
  return (
    <ul className="sp-wt-list">
      {paths.map((path) => (
        <li key={path}>
          <FileText path={path} root={root} full />
        </li>
      ))}
    </ul>
  );
}

/** A paragraph that opens on its label; wrapped lines hang under the text. */
function RunIn({
  label,
  tone,
  children,
}: {
  label: string;
  tone?: "caution";
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <p className="sp-wt-runin" data-tone={tone}>
      <span className="sp-wt-label">{label}</span>
      {children}
    </p>
  );
}

/** The steps left after the one in hand, as a phrase. */
function stepsPhrase(turn: WheelTurn): string | null {
  const steps = selectionSteps(turn);
  if (steps === null) return null;
  const after = steps.through - steps.inHand;
  if (after === 0) return "the last step";
  return after === 1 ? `then ${steps.through}` : `then ${steps.inHand + 1}–${steps.through}`;
}

/** What is the same on every turn of an arc, as one quiet line. */
function Meta({ turn }: { turn: WheelTurn }): React.ReactElement | null {
  const { place } = turn;
  const items: React.ReactNode[] = [];
  const steps = stepsPhrase(turn);
  if (steps !== null) items.push(steps);
  if (place !== null) {
    items.push(
      <span
        className={cn("sp-wt-place", ANNOTATION_CLASS)}
        data-tug-annotation="directory"
        data-path={place.path}
        data-tug-focus="refuse"
        data-no-activate=""
        title={place.path}
      >
        {place.kind === "worktree" ? "in its worktree" : "in the checkout"}
      </span>,
    );
    items.push(<span title={place.session}>session {wheelSessionShort(place.session)}</span>);
  }
  if (items.length === 0) return null;
  return (
    <p className="sp-wt-meta">
      {items.map((item, i) => (
        <React.Fragment key={i}>
          {i > 0 ? <span className="sp-wt-sep"> · </span> : null}
          {item}
        </React.Fragment>
      ))}
    </p>
  );
}

function Names({ paths, root }: { paths: string[]; root: string | null }): React.ReactElement {
  return (
    <>
      {paths.map((path) => (
        <React.Fragment key={path}>
          <FileText path={path} root={root} full={false} />{" "}
        </React.Fragment>
      ))}
    </>
  );
}

/** One fact below the meta line: news, the brief, citations, what changed. */
function CompactFact({
  fact,
  root,
  cites,
}: {
  fact: WheelFact;
  root: string | null;
  cites: CiteMode;
}): React.ReactElement | null {
  const { value } = fact;
  switch (value.kind) {
    case "text":
      return (
        <RunIn label={fact.label} tone={fact.tone}>
          {value.text}
        </RunIn>
      );
    case "files":
      return (
        <RunIn label={fact.label}>
          <Names paths={value.paths} root={root} />
        </RunIn>
      );
    case "cites": {
      const paths = value.groups.flatMap((group) => group.paths);
      if (cites === "names") {
        return (
          <RunIn label={fact.label}>
            <Names paths={paths} root={root} />
          </RunIn>
        );
      }
      if (cites === "paths") {
        return (
          <div className="sp-wt-block">
            <span className="sp-wt-label">{fact.label}</span>
            <PathList paths={paths} root={root} />
          </div>
        );
      }
      return (
        <details className="sp-wt-block sp-wt-more">
          <summary>
            <span className="sp-wt-label">{fact.label}</span>
            <ChevronRight className="sp-wt-chevron" size={12} aria-hidden />
          </summary>
          <PathList paths={paths} root={root} />
        </details>
      );
    }
    case "commits":
      return (
        <div className="sp-wt-block">
          <span className="sp-wt-label">{fact.label}</span>
          <ul className="sp-wt-list">
            {value.commits.map((commit) => (
              <li key={wheelCommitText(commit)}>
                {commit.sha !== "" ? <span className="sp-wt-sha">{commit.sha} </span> : null}
                <span className="sp-wt-subject">{commit.subject}</span>
              </li>
            ))}
          </ul>
        </div>
      );
    // The steps, the place and the session are the meta line's.
    default:
      return null;
  }
}

/** The shape Brief, Names and Paths share. */
function Compact({ turn, cites }: { turn: WheelTurn; cites: CiteMode }): React.ReactElement {
  const facts = wheelTurnFacts(turn);
  const root = turn.place?.path ?? null;
  const row = (fact: WheelFact): React.ReactElement => (
    <CompactFact key={fact.key} fact={fact} root={root} cites={cites} />
  );
  return (
    <div className="sp-wt">
      <WheelTurnHeadline turn={turn} />
      {/* The second line is the same line on every turn, so the eye learns
          to skip it; the labelled lines then run as one group, news first. */}
      <Meta turn={turn} />
      {facts.filter((fact) => fact.exception).map(row)}
      {facts.filter((fact) => !fact.exception).map(row)}
    </div>
  );
}

function Body({ treatment, text }: { treatment: Treatment; text: string }): React.ReactElement {
  const turn = treatment === "shipped" ? null : parseWheelTurn(text);
  // A prompt that does not read is shown as it is shown today.
  if (turn === null) return <TugMarkdownBlock initialText={text} className="sp-wt-prose" />;
  // The row on main, exactly as the transcript mounts it.
  if (treatment === "ledger") return <SessionWheelTurn turn={turn} />;
  return (
    <Compact
      turn={turn}
      cites={treatment === "brief" ? "count" : treatment === "names" ? "names" : "paths"}
    />
  );
}

function SpikeWheelTurns(): React.ReactElement {
  const [treatment, setTreatment] = useState<Treatment>("ledger");
  const treatmentId = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: { [treatmentId]: (v) => setTreatment(v as Treatment) },
  });
  return (
    <ResponderScope>
      <div className="sp-content" ref={responderRef as (el: HTMLDivElement | null) => void}>
        <section className="sp-section">
          <h2 className="sp-section-title">One grammar, five settings</h2>
          <TugChoiceGroup
            className="sp-wt-choice"
            items={TREATMENTS}
            value={treatment}
            senderId={treatmentId}
            size="sm"
          />
          <p className="sp-wt-caption">{TREATMENT_BLURB[treatment]}</p>
        </section>

        {SCENARIOS.map((scenario) => (
          <section className="sp-section" key={scenario.title}>
            <h2 className="sp-section-title">{scenario.title}</h2>
            <div className="sp-wt-column">
              <TugTranscriptEntry
                participant="wheel"
                identifier="Wheel"
                timestamp={scenario.time}
                address={{ speaker: "user", turn: scenario.turn }}
                body={<Body key={treatment} treatment={treatment} text={scenario.text} />}
              />
            </div>
          </section>
        ))}

        <section className="sp-section">
          <h2 className="sp-section-title">What the setting assumes</h2>
          <ul className="sp-wt-notes">
            <li>
              The row is drawn from the prompt's own text, read back clause by clause. A prompt
              that does not read falls back to today's prose, whole, so a wording change in the
              composer can never hide a clause.
            </li>
            <li>
              The slash command is the headline's tooltip, not its lead: the verb says which
              stage, and Copy still writes the prompt as sent.
            </li>
            <li>
              Brief, Names and Paths say the place as a phrase, "in its worktree", with the path
              on hover and the directory a press away: within an arc it never changes, and its
              last component is the arc's own name. The session is its eight-character short id.
            </li>
            <li>
              A file is its name as plain text that opens on a press, with no icon and no rule
              at rest, so twelve of them read as a line of words rather than a row of buttons.
            </li>
          </ul>
        </section>
      </div>
    </ResponderScope>
  );
}

export const spike: SpikeDef = {
  name: "wheel-turns",
  title: "Wheel Turns",
  blurb:
    "A Wheel turn is composed from clauses we know in advance; what does it look like set as what it is, rather than as prose?",
  icon: "ShipWheel",
  size: {
    min: { width: 480, height: 420 },
    preferred: { width: 820, height: 860 },
  },
  component: () => <SpikeWheelTurns />,
};
