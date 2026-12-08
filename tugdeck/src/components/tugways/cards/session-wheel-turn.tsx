/**
 * session-wheel-turn.tsx — a Wheel turn, set as what it is.
 *
 * A stage prompt is composed, not written: `wheel::prompt::compose` builds it
 * from a fixed set of clauses in a fixed order. This is the body the
 * transcript's user row shows for a stage prompt that reads back whole,
 * whether the Wheel sent it or the user did
 * (`readWheelRow` in `lib/wheel-turn.ts`): a headline that says the act in
 * three weights — the verb, the step or document, the arc as its atom — and
 * under it a grid of labelled facts. A prompt that does not read keeps the
 * markdown body, so a clause this file has never met is shown, not dropped.
 *
 * **Every value hangs from one edge.** The label column is a fixed measure,
 * so a caution row, a path and a run of citations all start at the same x, on
 * this turn and on the next one.
 *
 * **The citations are a disclosure, open.** They are the same files on every
 * implement turn of an arc, so they can fold to their count; they start
 * open, one path to a line in the value column, directory dimmed. The rows
 * before them and after them are the same grid, so the disclosure reads as
 * one more row of it. (Chosen in the Wheel Turns spike as "Blend".)
 *
 * **A file is words.** Cited and uncommitted files are plain mono text that
 * opens on a press — no icon, no rule at rest — so twelve of them read as a
 * list rather than a row of buttons. The session is its live atom.
 *
 * **Find.** Each value is a marked container, and `wheelTurnFindUnits`
 * projects exactly those, in this order, for the search index. A change to
 * what is marked here is a change there; `at0602` sweeps a row of this kind.
 *
 * **Paths open.** A cited path is relative to the place the stage works in,
 * so it is opened there: the worktree's copy for an implement or audit
 * stage, the checkout's for devise and review.
 *
 * Laws: [L06] no React state, the row is a pure function of the prompt;
 * [L19] `.tsx`/`.css` pair, `data-slot`, `forwardRef`, `cn()`, `...rest`;
 * [L20] composes `TugArcAtom`, `SessionCitation` and `TugPath`.
 *
 * @module components/tugways/cards/session-wheel-turn
 */

import "./session-wheel-turn.css";

import React from "react";

import { ChevronRight } from "lucide-react";

import { SessionCitation } from "@/components/tugways/cards/session-identity";
import { TugArcAtom } from "@/components/tugways/tug-arc-atom";
import { TugPath } from "@/components/tugways/tug-path";
import { datasetForPayload } from "@/lib/annotator/payloads";
import { ANNOTATION_CLASS } from "@/lib/annotator/types";
import { cn } from "@/lib/utils";
import {
  wheelCommitText,
  wheelTurnFacts,
  wheelTurnHeadline,
  type WheelFact,
  type WheelFactValue,
  type WheelTurn,
} from "@/lib/wheel-turn";

/** Marks a container as one transcript Find unit. */
const FINDABLE = { "data-tugx-findable": "" } as const;

// ---------------------------------------------------------------------------
// Headline
// ---------------------------------------------------------------------------

/** The act: verb, object, an optional caution word, then the arc. */
export function WheelTurnHeadline({ turn }: { turn: WheelTurn }): React.ReactElement {
  const { verb, object, flag } = wheelTurnHeadline(turn);
  return (
    <span className="session-wheel-turn-headline" title={turn.command}>
      {/* One inline sentence, so its spaces are real and Find reads it whole. */}
      <span className="session-wheel-turn-sentence" {...FINDABLE}>
        <span className="session-wheel-turn-verb">{verb}</span>{" "}
        <span className="session-wheel-turn-object">{object}</span>
        {flag !== null ? (
          <>
            {" "}
            <span className="session-wheel-turn-flag">{flag}</span>
          </>
        ) : null}
      </span>
      <TugArcAtom name={turn.arc} nameContent={<span {...FINDABLE}>{turn.arc}</span>} />
    </span>
  );
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

/**
 * A file as plain text that opens on a press. A relative path opens under
 * `root`, the place the stage works in; with no root it cannot be opened and
 * is text alone. `full` shows the directory, dimmed, ahead of the name.
 * The whole span is one Find unit: the name, or the path when `full`.
 */
export function WheelTurnFile({
  path,
  root,
  full,
}: {
  path: string;
  root: string | null;
  full: boolean;
}): React.ReactElement {
  const absolute = path.startsWith("/")
    ? path
    : root !== null
      ? `${root.replace(/\/+$/, "")}/${path}`
      : null;
  const slash = path.lastIndexOf("/");
  const opens =
    absolute !== null
      ? {
          className: cn("session-wheel-turn-file", ANNOTATION_CLASS),
          "data-tug-annotation": "file-path",
          "data-path": datasetForPayload({ kind: "file-path", path: absolute }).path,
          "data-tug-focus": "refuse",
          "data-no-activate": "",
        }
      : { className: "session-wheel-turn-file" };
  return (
    <span {...opens} title={path} {...FINDABLE}>
      {full && slash >= 0 ? (
        <span className="session-wheel-turn-file-dir">{path.slice(0, slash + 1)}</span>
      ) : null}
      <span className="session-wheel-turn-file-name">{slash < 0 ? path : path.slice(slash + 1)}</span>
    </span>
  );
}

/** Files named side by side, by name. */
function Files({ paths, root }: { paths: string[]; root: string | null }): React.ReactElement {
  return (
    <span className="session-wheel-turn-files">
      {paths.map((path) => (
        <WheelTurnFile key={path} path={path} root={root} full={false} />
      ))}
    </span>
  );
}

/** Paths one to a line, directory dimmed. */
function PathList({ paths, root }: { paths: string[]; root: string | null }): React.ReactElement {
  return (
    <ul className="session-wheel-turn-paths">
      {paths.map((path) => (
        <li key={path}>
          <WheelTurnFile path={path} root={root} full />
        </li>
      ))}
    </ul>
  );
}

/** The steps the selection still holds, the one in hand set apart. */
export function WheelTurnSteps({
  inHand,
  through,
}: {
  inHand: number;
  through: number;
}): React.ReactElement {
  const after = through - inHand;
  const numbers = Array.from({ length: after + 1 }, (_, i) => inHand + i);
  return (
    <span className="session-wheel-turn-steps" aria-label={`step ${inHand}, through ${through}`}>
      <span className="session-wheel-turn-steps-run">
        {numbers.map((n) => (
          <span
            key={n}
            className="session-wheel-turn-step"
            data-in-hand={n === inHand ? "" : undefined}
          >
            {n}
          </span>
        ))}
      </span>
      <span className="session-wheel-turn-quiet">
        {after === 0 ? "the last step" : `${after} more after this`}
      </span>
    </span>
  );
}

/** Every cited path in the order the document cited them. */
function citedPaths(value: Extract<WheelFactValue, { kind: "cites" }>): string[] {
  return value.groups.flatMap((group) => group.paths);
}

/** One fact's value, as the row draws it. */
export function WheelTurnValue({
  value,
  root,
}: {
  value: WheelFactValue;
  root: string | null;
}): React.ReactElement {
  switch (value.kind) {
    case "text":
      return <span {...FINDABLE}>{value.text}</span>;
    case "steps":
      return <WheelTurnSteps inHand={value.inHand} through={value.through} />;
    case "path": {
      const dataset = datasetForPayload({ kind: "directory", path: value.path });
      return (
        <TugPath
          className={cn("session-wheel-turn-mono", ANNOTATION_CLASS)}
          path={value.path}
          title={value.path}
          data-tug-annotation="directory"
          data-path={dataset.path}
          data-tug-focus="refuse"
          data-no-activate=""
          {...FINDABLE}
        />
      );
    }
    case "session":
      // The live atom. Like every session chip in the transcript it is not a
      // Find unit: its words are the ledger's, not the prompt's.
      return <SessionCitation citedId={value.id} />;
    case "files":
      return <Files paths={value.paths} root={root} />;
    case "cites":
      return <PathList paths={citedPaths(value)} root={root} />;
    case "commits":
      return (
        <span className="session-wheel-turn-commits">
          {value.commits.map((commit) => (
            <span key={wheelCommitText(commit)} className="session-wheel-turn-commit" {...FINDABLE}>
              {commit.sha !== "" ? (
                <>
                  <span className="session-wheel-turn-mono session-wheel-turn-quiet">
                    {commit.sha}
                  </span>{" "}
                </>
              ) : null}
              <span>{commit.subject}</span>
            </span>
          ))}
        </span>
      );
  }
}

// ---------------------------------------------------------------------------
// Facts
// ---------------------------------------------------------------------------

/** The labelled grid. Renders nothing for an empty list. */
function Grid({ rows, root }: { rows: WheelFact[]; root: string | null }): React.ReactElement | null {
  if (rows.length === 0) return null;
  return (
    <dl className="session-wheel-turn-facts">
      {rows.map((fact) => (
        <React.Fragment key={fact.key}>
          <dt className="session-wheel-turn-label">{fact.label}</dt>
          <dd className="session-wheel-turn-value" data-tone={fact.tone}>
            <WheelTurnValue value={fact.value} root={root} />
          </dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

/**
 * The citations as a disclosure, open: the label in the label column, the
 * paths in the value column beside it. Uncontrolled — a fold is the reader's
 * glance, and a row that remounts starts open again.
 */
function Cites({ fact, root }: { fact: WheelFact; root: string | null }): React.ReactElement | null {
  if (fact.value.kind !== "cites") return null;
  return (
    <details className="session-wheel-turn-cites" open>
      <summary className="session-wheel-turn-cites-summary">
        <span className="session-wheel-turn-label">{fact.label}</span>
        <ChevronRight className="session-wheel-turn-chevron" size={12} aria-hidden />
      </summary>
      <PathList paths={citedPaths(fact.value)} root={root} />
    </details>
  );
}

export interface WheelTurnFactsProps {
  turn: WheelTurn;
}

/** Every fact the turn carries: the grid, the citations, the grid again. */
export function WheelTurnFacts({ turn }: WheelTurnFactsProps): React.ReactElement {
  const facts = wheelTurnFacts(turn);
  const root = turn.place?.path ?? null;
  const at = facts.findIndex((fact) => fact.value.kind === "cites");
  if (at < 0) return <Grid rows={facts} root={root} />;
  return (
    <>
      <Grid rows={facts.slice(0, at)} root={root} />
      <Cites fact={facts[at]} root={root} />
      <Grid rows={facts.slice(at + 1)} root={root} />
    </>
  );
}

// ---------------------------------------------------------------------------
// The row body
// ---------------------------------------------------------------------------

export interface SessionWheelTurnProps
  extends Omit<React.ComponentPropsWithoutRef<"div">, "children"> {
  /** The prompt, read back into its clauses. */
  turn: WheelTurn;
}

export const SessionWheelTurn = React.forwardRef<HTMLDivElement, SessionWheelTurnProps>(
  function SessionWheelTurn({ turn, className, ...rest }, ref) {
    return (
      <div
        ref={ref}
        data-slot="session-wheel-turn"
        data-stage={turn.stage}
        className={cn("session-wheel-turn", className)}
        {...rest}
      >
        <WheelTurnHeadline turn={turn} />
        <WheelTurnFacts turn={turn} />
      </div>
    );
  },
);
