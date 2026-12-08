/**
 * session-wheel-turn.tsx — a Wheel turn, set as what it is.
 *
 * A stage prompt is composed, not written: `wheel::prompt::compose` builds it
 * from a fixed set of clauses in a fixed order. This is the body the
 * transcript's Wheel row shows for a prompt that reads back whole
 * (`readWheelRow` in `lib/wheel-turn.ts`): a headline that says the act in
 * three weights — the verb, the step or document, the arc as its atom — and
 * under it a grid of labelled facts. A prompt that does not read keeps the
 * markdown body, so a clause this file has never met is shown, not dropped.
 *
 * **Every value hangs from one edge.** The label column is a fixed measure,
 * so a caution row, a path and a run of citations all start at the same x, on
 * this turn and on the next one.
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
 * [L20] composes `TugArcAtom`, `TugAtomRef` and `TugPath`.
 *
 * @module components/tugways/cards/session-wheel-turn
 */

import "./session-wheel-turn.css";

import React from "react";

import { TugArcAtom } from "@/components/tugways/tug-arc-atom";
import { TugAtomRef } from "@/components/tugways/tug-atom-ref";
import { TugPath } from "@/components/tugways/tug-path";
import { datasetForPayload } from "@/lib/annotator/payloads";
import { ANNOTATION_CLASS } from "@/lib/annotator/types";
import { cn } from "@/lib/utils";
import {
  wheelCommitText,
  wheelSessionShort,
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

/** A cited file, opened in the place the stage works in when that is known. */
function FileRef({ path, root }: { path: string; root: string | null }): React.ReactElement {
  if (root === null || path.startsWith("/")) {
    const absolute = path.startsWith("/");
    return (
      <TugAtomRef
        entity={{ kind: "file", path, annotate: absolute }}
        // A skin that does not stamp itself is not marked for Find either.
        {...(absolute ? {} : FINDABLE)}
      />
    );
  }
  return <TugAtomRef entity={{ kind: "file", path: `${root.replace(/\/+$/, "")}/${path}` }} />;
}

function Files({ paths, root }: { paths: string[]; root: string | null }): React.ReactElement {
  return (
    <span className="session-wheel-turn-files">
      {paths.map((path) => (
        <FileRef key={path} path={path} root={root} />
      ))}
    </span>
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

function Value({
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
      return (
        <>
          <span className="session-wheel-turn-mono" title={value.id} {...FINDABLE}>
            {wheelSessionShort(value.id)}
          </span>
          <span className="session-wheel-turn-quiet"> bound</span>
        </>
      );
    case "files":
      return <Files paths={value.paths} root={root} />;
    case "cites":
      return (
        <span className="session-wheel-turn-cites">
          {value.groups.map((group) => (
            <React.Fragment key={group.dir}>
              <span className="session-wheel-turn-cite-dir" {...FINDABLE}>
                {group.dir}
              </span>
              <Files paths={group.paths} root={root} />
            </React.Fragment>
          ))}
        </span>
      );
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

export interface WheelTurnFactsProps {
  turn: WheelTurn;
  /** The rows to list. Defaults to every fact the turn carries. */
  facts?: WheelFact[];
}

/** The labelled grid. Renders nothing for an empty list. */
export function WheelTurnFacts({ turn, facts }: WheelTurnFactsProps): React.ReactElement | null {
  const rows = facts ?? wheelTurnFacts(turn);
  if (rows.length === 0) return null;
  const root = turn.place?.path ?? null;
  return (
    <dl className="session-wheel-turn-facts">
      {rows.map((fact) => (
        <React.Fragment key={fact.key}>
          <dt className="session-wheel-turn-label">{fact.label}</dt>
          <dd className="session-wheel-turn-value" data-tone={fact.tone}>
            <Value value={fact.value} root={root} />
          </dd>
        </React.Fragment>
      ))}
    </dl>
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
