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
 * This spike reads the prompt's own bytes back into clauses
 * (`spike-wheel-turns-parse.ts`) and sets them three ways:
 *
 *   - **As shipped**: the prompt as markdown, the baseline.
 *   - **Ledger**: a headline that says the act in three weights (verb, the
 *     step or document, the arc), then a hairline-quiet grid of labelled
 *     facts. Citations are grouped under the directory they share, so the
 *     file names line up as a column instead of running as a paragraph.
 *   - **Folded**: the headline alone, one line, with the routine facts (place,
 *     session, citations) behind a native disclosure. What is not routine, a
 *     step still open, a hand-off, a stale audit, a stop, uncommitted work,
 *     stays outside the fold, because that is the part worth reading.
 *
 * Every scenario below is a verbatim prompt the composer can produce, one per
 * shape of the grammar, so each treatment is judged across its whole range.
 */

import "./spike.css";
import "./spike-wheel-turns.css";

import React, { useId, useState } from "react";
import { ChevronRight } from "lucide-react";

import type { SpikeDef } from "./spike-registry";
import {
  parseWheelTurn,
  selectionSteps,
  type WheelTurn,
} from "./spike-wheel-turns-parse";
import { TugArcAtom } from "@/components/tugways/tug-arc-atom";
import { TugAtomRef } from "@/components/tugways/tug-atom-ref";
import { TugChoiceGroup, type TugChoiceItem } from "@/components/tugways/tug-choice-group";
import { TugMarkdownBlock } from "@/components/tugways/tug-markdown-block";
import { TugPath } from "@/components/tugways/tug-path";
import { TugTranscriptEntry } from "@/components/tugways/tug-transcript-entry";
import { useResponderForm } from "@/components/tugways/use-responder-form";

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
// The headline: the act, in three weights
// ---------------------------------------------------------------------------

/** The verb, what it acts on, and a caution word when the act is a repeat. */
function headline(turn: WheelTurn): { verb: string; object: React.ReactNode; flag: string | null } {
  switch (turn.act.kind) {
    case "step":
      return { verb: "Implement", object: `Step ${turn.act.step}`, flag: null };
    case "one-step":
      return { verb: "Implement", object: "one step", flag: null };
    case "still-open":
      return { verb: "Finish", object: `Step ${turn.act.step}`, flag: "still open" };
    case "resume":
      return { verb: "Resume", object: `Step ${turn.act.step}`, flag: "from its hand-off" };
    case "devise":
      return {
        verb: "Devise",
        object: (
          <>
            a plan from{" "}
            <TugAtomRef entity={{ kind: "file", path: turn.act.brief, annotate: false }} />
          </>
        ),
        flag: null,
      };
    case "review":
      return { verb: "Review", object: "the plan", flag: null };
    case "audit":
      // No flag: the row under the headline says why, in the same tone.
      return { verb: turn.reaudit !== null ? "Re-audit" : "Audit", object: "the arc", flag: null };
  }
}

/** The steps the selection still holds, the one in hand set apart. */
function StepRun({ turn }: { turn: WheelTurn }): React.ReactElement | null {
  const steps = selectionSteps(turn);
  if (steps === null) return null;
  const after = steps.through - steps.inHand;
  const numbers = Array.from({ length: after + 1 }, (_, i) => steps.inHand + i);
  return (
    <span className="sp-wt-steps" aria-label={`step ${steps.inHand}, through ${steps.through}`}>
      <span className="sp-wt-steps-run">
        {numbers.map((n) => (
          <span key={n} className="sp-wt-step" data-in-hand={n === steps.inHand ? "" : undefined}>
            {n}
          </span>
        ))}
      </span>
      <span className="sp-wt-steps-note">
        {after === 0 ? "the last step" : `${after} more after this`}
      </span>
    </span>
  );
}

function Headline({ turn }: { turn: WheelTurn }): React.ReactElement {
  const { verb, object, flag } = headline(turn);
  return (
    <span className="sp-wt-headline" title={turn.command}>
      <span className="sp-wt-verb">{verb}</span>
      <span className="sp-wt-object">{object}</span>
      {flag !== null ? <span className="sp-wt-flag">{flag}</span> : null}
      <TugArcAtom name={turn.arc} />
    </span>
  );
}

// ---------------------------------------------------------------------------
// The facts: a labelled grid
// ---------------------------------------------------------------------------

function Fact({
  label,
  tone,
  children,
}: {
  label: string;
  tone?: "caution";
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <>
      <dt className="sp-wt-label">{label}</dt>
      <dd className="sp-wt-value" data-tone={tone}>
        {children}
      </dd>
    </>
  );
}

/** Citations grouped under the directory they share, in first-seen order. */
function Citations({ paths }: { paths: string[] }): React.ReactElement {
  const groups = new Map<string, string[]>();
  for (const path of paths) {
    const slash = path.lastIndexOf("/");
    const dir = slash < 0 ? "" : path.slice(0, slash + 1);
    groups.set(dir, [...(groups.get(dir) ?? []), path]);
  }
  return (
    <span className="sp-wt-cites">
      {[...groups].map(([dir, files]) => (
        <React.Fragment key={dir}>
          <span className="sp-wt-cite-dir">{dir === "" ? "./" : dir}</span>
          <span className="sp-wt-cite-files">
            {files.map((path) => (
              <TugAtomRef key={path} entity={{ kind: "file", path, annotate: false }} />
            ))}
          </span>
        </React.Fragment>
      ))}
    </span>
  );
}

/** Whether the turn carries a fact that is not routine. */
function hasExceptions(turn: WheelTurn): boolean {
  return (
    (turn.place?.handOff ?? null) !== null ||
    turn.reaudit !== null ||
    turn.stop !== null ||
    turn.dirty !== null
  );
}

/** The rows worth reading on every turn that has them. */
function ExceptionRows({ turn }: { turn: WheelTurn }): React.ReactElement {
  const { place, reaudit, stop, dirty } = turn;
  const handOff = place?.handOff ?? null;
  return (
    <>
      {handOff !== null ? <Fact label="Hand-off">{handOff}</Fact> : null}
      {reaudit !== null ? (
        <Fact label="Why" tone="caution">
          {reaudit}
        </Fact>
      ) : null}
      {stop !== null ? (
        <Fact label="Stopped" tone="caution">
          in {stop.stage} — {stop.reason}
        </Fact>
      ) : null}
      {stop?.answer != null ? <Fact label="You said">{stop.answer}</Fact> : null}
      {dirty !== null ? (
        <Fact label="Uncommitted">
          <span className="sp-wt-cite-files">
            {dirty.split(", ").map((path) => (
              <TugAtomRef key={path} entity={{ kind: "file", path, annotate: false }} />
            ))}
          </span>
        </Fact>
      ) : null}
    </>
  );
}

/** The rows that are the same shape on every turn. */
function RoutineRows({ turn, steps }: { turn: WheelTurn; steps: boolean }): React.ReactElement {
  const { place, citations, commits } = turn;
  const hasSteps = steps && selectionSteps(turn) !== null;
  return (
    <>
      {hasSteps ? (
        <Fact label="Steps">
          <StepRun turn={turn} />
        </Fact>
      ) : null}
      {place !== null ? (
        <>
          <Fact label={place.kind === "worktree" ? "Worktree" : "Checkout"}>
            <TugPath className="sp-wt-mono" path={place.path} title={place.path} />
          </Fact>
          <Fact label="Session">
            <span className="sp-wt-mono" title={place.session}>
              {place.session.slice(0, 8)}
            </span>
            <span className="sp-wt-quiet"> bound</span>
          </Fact>
        </>
      ) : null}
      {citations.length > 0 ? (
        <Fact label={`Cites ${citations.length}`}>
          <Citations paths={citations} />
        </Fact>
      ) : null}
      {commits.length > 0 ? (
        <Fact label="Changed">
          <span className="sp-wt-commits">
            {commits.map((commit) => (
              <React.Fragment key={commit.sha + commit.subject}>
                <span className="sp-wt-mono sp-wt-quiet">{commit.sha.slice(0, 9)}</span>
                <span>{commit.subject}</span>
              </React.Fragment>
            ))}
          </span>
        </Fact>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// The treatments
// ---------------------------------------------------------------------------

type Treatment = "shipped" | "ledger" | "folded";

const TREATMENTS: TugChoiceItem[] = [
  { value: "shipped", label: "As shipped" },
  { value: "ledger", label: "Ledger" },
  { value: "folded", label: "Folded" },
];

const TREATMENT_BLURB: Record<Treatment, string> = {
  shipped: "Today: the prompt's paragraphs as body text, every clause at the same weight.",
  ledger:
    "The act as a headline, then every fact on a labelled row. Nothing is hidden; the eye lands on the verb and the step and can stop there.",
  folded:
    "The headline is the whole row. Place, session and citations are one press away; a hand-off, a stale audit, a stop or uncommitted work is never folded.",
};

function Body({ treatment, text }: { treatment: Treatment; text: string }): React.ReactElement {
  const turn = treatment === "shipped" ? null : parseWheelTurn(text);
  // A prompt that does not read is shown as it is shown today.
  if (turn === null) return <TugMarkdownBlock initialText={text} className="sp-wt-prose" />;
  if (treatment === "ledger") {
    return (
      <div className="sp-wt">
        <Headline turn={turn} />
        {/* One grid, so every value, caution or not, hangs from one edge. */}
        <dl className="sp-wt-facts">
          <ExceptionRows turn={turn} />
          <RoutineRows turn={turn} steps />
        </dl>
      </div>
    );
  }
  const count = turn.citations.length;
  return (
    <div className="sp-wt">
      <details className="sp-wt-fold">
        <summary className="sp-wt-summary">
          <ChevronRight className="sp-wt-chevron" size={14} aria-hidden />
          <Headline turn={turn} />
          <StepRun turn={turn} />
          {count > 0 ? <span className="sp-wt-count">{count} cited</span> : null}
        </summary>
        <dl className="sp-wt-facts">
          <RoutineRows turn={turn} steps={false} />
        </dl>
      </details>
      {hasExceptions(turn) ? (
        <dl className="sp-wt-facts">
          <ExceptionRows turn={turn} />
        </dl>
      ) : null}
    </div>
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
          <h2 className="sp-section-title">One grammar, three settings</h2>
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
              The session is its eight-character short id with the uuid on hover. The worktree
              path elides in the middle and keeps its tail, which is the arc's name.
            </li>
            <li>
              Citations group under their directory, so twelve paths read as a handful of rows of
              file names. A shared directory is said once.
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
