/**
 * session-wheel-turn.tsx — a Wheel turn, set as what it is.
 *
 * A stage prompt is composed, not written: `wheel::prompt::compose` builds it
 * from a fixed set of clauses in a fixed order. This is the body the
 * transcript's user row shows for a stage prompt that reads back whole,
 * whether the Wheel sent it or the user did
 * (`readWheelRow` in `lib/wheel-turn.ts`): one grid of labelled rows, the act
 * first — its verb as the label, the step or document and the arc as its
 * value — and the facts under it. A prompt that does not read keeps the
 * markdown body, so a clause this file has never met is shown, not dropped.
 *
 * **Every line hangs from two edges.** The label column is as wide as the
 * turn's longest label and no wider, so no line is indented past what its
 * labels need, and the act, a caution row, a path and a run of citations all
 * start their values at the same x.
 *
 * **The citations fold, and start open.** They are the same files on every
 * implement turn of an arc, so their label is a fold to their count; open,
 * they are one path to a line in the value column, directory dimmed.
 * (Chosen in the Wheel Turns mockup as "Blend".)
 *
 * **A file is words.** Cited and uncommitted files are plain mono text that
 * opens on a press — no icon, no rule at rest — so twelve of them read as a
 * list rather than a row of buttons. The session is its live atom, without
 * the arc the act row already names.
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
import { ArcStopMark } from "@/components/arcs/arc-stop-mark";
import { TugFoldHeader } from "@/components/tugways/tug-fold-header";
import { TugLabel } from "@/components/tugways/tug-label";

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
    case "stop":
      return (
        <ArcStopMark
          stop={value.stop}
          label={<span {...FINDABLE}>{value.stop.word}</span>}
          description={<span {...FINDABLE}>{value.stop.why}</span>}
        />
      );
    case "steps":
      return <WheelTurnSteps inHand={value.inHand} through={value.through} />;
    case "path": {
      const dataset = datasetForPayload({ kind: "directory", path: value.path });
      return (
        <TugPath
          className={cn("session-wheel-turn-mono", ANNOTATION_CLASS)}
          path={value.path}
          layout="inline"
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
      // The arc is the row's own subject, named in its first line, so the
      // chip does not say it a second time.
      return <SessionCitation citedId={value.id} arc={false} />;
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
              <span className="session-wheel-turn-commit-subject">{commit.subject}</span>
            </span>
          ))}
        </span>
      );
  }
}

// ---------------------------------------------------------------------------
// The row: one grid, the act first
// ---------------------------------------------------------------------------

/**
 * The act as the grid's first row: the verb in the label column, what it acts
 * on and the arc in the value column, so the line that says what this turn is
 * hangs from the same two edges as every fact under it.
 */
function ActRow({ turn }: { turn: WheelTurn }): React.ReactElement {
  const { verb, object, flag } = wheelTurnHeadline(turn);
  return (
    <>
      <dt className="session-wheel-turn-label session-wheel-turn-verb" {...FINDABLE}>
        <TugLabel size="2xs" volume="eyebrow" className="session-wheel-turn-label-text">
          {verb}
        </TugLabel>
      </dt>
      <dd className="session-wheel-turn-act" title={turn.command}>
        {/* One inline phrase, so its space is real and Find reads it whole. */}
        <span className="session-wheel-turn-sentence" {...FINDABLE}>
          <span className="session-wheel-turn-object">{object}</span>
          {flag !== null ? (
            <>
              {" "}
              <span className="session-wheel-turn-flag">{flag}</span>
            </>
          ) : null}
        </span>
        <TugArcAtom name={turn.arc} nameContent={<span {...FINDABLE}>{turn.arc}</span>} />
      </dd>
    </>
  );
}

/**
 * Fold or unfold the citations beside this label. The fold is the reader's
 * glance, not the row's state: it lives on the DOM [L06], and a row that
 * remounts starts open again.
 */
function toggleCites(expanded: boolean, event: React.MouseEvent<HTMLButtonElement>): void {
  const value = event.currentTarget.closest("dt")?.nextElementSibling;
  if (!(value instanceof HTMLElement)) return;
  value.toggleAttribute("data-folded", !expanded);
}

/** One labelled fact. The citations' label is also their fold. */
function FactRow({ fact, root }: { fact: WheelFact; root: string | null }): React.ReactElement {
  const cites = fact.value.kind === "cites";
  return (
    <>
      <dt className="session-wheel-turn-label">
        {cites ? (
          <TugFoldHeader
            className="session-wheel-turn-fold"
            defaultOpen
            chevron="trailing"
            chevronSize="2xs"
            chevronClassName="session-wheel-turn-chevron"
            onOpenChange={toggleCites}
          >
            <TugLabel size="2xs" volume="eyebrow" className="session-wheel-turn-label-text">
              {fact.label}
            </TugLabel>
          </TugFoldHeader>
        ) : (
          <TugLabel size="2xs" volume="eyebrow" className="session-wheel-turn-label-text">
            {fact.label}
          </TugLabel>
        )}
      </dt>
      <dd className="session-wheel-turn-value" data-tone={fact.tone}>
        <WheelTurnValue value={fact.value} root={root} />
      </dd>
    </>
  );
}

export interface SessionWheelTurnProps
  extends Omit<React.ComponentPropsWithoutRef<"dl">, "children"> {
  /** The prompt, read back into its clauses. */
  turn: WheelTurn;
  /**
   * Whether the facts stand under the act. `false` is for a reader that knows
   * which stage began and has none of its prompt's other clauses.
   * @default true
   */
  facts?: boolean;
}

export const SessionWheelTurn = React.forwardRef<HTMLDListElement, SessionWheelTurnProps>(
  function SessionWheelTurn({ turn, facts = true, className, ...rest }, ref) {
    const root = turn.place?.path ?? null;
    return (
      <dl
        ref={ref}
        data-slot="session-wheel-turn"
        data-stage={turn.stage}
        className={cn("session-wheel-turn", className)}
        {...rest}
      >
        <ActRow turn={turn} />
        {(facts ? wheelTurnFacts(turn) : []).map((fact) => (
          <FactRow key={fact.key} fact={fact} root={root} />
        ))}
      </dl>
    );
  },
);
