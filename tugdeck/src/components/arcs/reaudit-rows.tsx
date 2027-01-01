/**
 * `ReauditRows` — one line per surface of the engine's re-audit, with the
 * headline and the running figure that go with them.
 *
 * Presentational: they draw what a {@link ReauditModel} carries and read
 * nothing else. The transcript's re-audit block and the ARC cell's popover
 * both wear them, so a re-audit reads the same wherever it is met.
 *
 * A surface with no checks is not a row: those are named together on one
 * line under the rows, since nothing about any of them will change.
 *
 * Each row carries its status on `data-status`, and the status's colour and
 * glyph are the stylesheet's ([L06]): nothing here holds appearance in React
 * state. A running row's mark is the progress indicator's own running pose,
 * and its elapsed text is the one place a clock is read — through
 * `useLiveTick` ([L02]), in a leaf that mounts only while a row is running,
 * so a settled re-audit holds no interval open.
 *
 * @module components/arcs/reaudit-rows
 */

import type React from "react";

import { TugCommitShaText } from "@/components/tugways/tug-commit-sha-text";
import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";
import { useCardId } from "@/components/tugways/use-card-state-preservation";
import { useLiveTick } from "@/lib/live-tick";
import { requestCommitCard } from "@/lib/open-commit-in-card";
import {
  isUnchecked,
  reauditProgress,
  surfaceResult,
  surfaceTime,
  type ReauditHeadlineFacts,
  type ReauditModel,
  type ReauditSurface,
} from "@/lib/reaudit-row";
import "./reaudit-rows.css";

/** The glyph a settled row leads with, by status. */
const STATUS_GLYPH: Readonly<Record<string, string>> = {
  pending: "·",
  pass: "✓",
  fail: "✗",
  skipped: "–",
};

/** The tone a glyph wears, by status. */
const STATUS_TONE: Readonly<Record<string, "good" | "bad" | "muted">> = {
  pass: "good",
  fail: "bad",
};

/** The base's new tip as the commit's own atom, which opens the commit's card. */
export function ReauditCommit({ sha, root }: { sha: string; root: string }): React.ReactElement {
  const hostCardId = useCardId();
  return (
    <TugCommitShaText
      sha={sha}
      root={root}
      onPress={() => requestCommitCard({ root, sha }, undefined, hostCardId)}
    />
  );
}

/** What moved the base: `main moved to <commit>` and its cause. */
export function ReauditHeadline({
  facts,
  root,
}: {
  facts: ReauditHeadlineFacts;
  /** The repository the commit is in. */
  root: string;
}): React.ReactElement {
  return (
    <p className="reaudit-headline" data-type-depth="inner" data-type-role="line" data-slot="reaudit-headline">
      {facts.base} moved
      {facts.sha.length > 0 ? (
        <>
          {" to "}
          <ReauditCommit sha={facts.sha} root={root} />
        </>
      ) : null}
      {facts.cause !== null ? (
        <>
          {" "}
          <span data-tugx-findable="">{facts.cause}</span>
        </>
      ) : null}
    </p>
  );
}

/** A live re-audit's fraction and clock, ticking. Mount it only while live. */
export function ReauditProgress({ model }: { model: ReauditModel }): React.ReactElement {
  const now = useLiveTick();
  return (
    <span className="reaudit-progress" data-type-role="measure" data-slot="reaudit-progress">
      {reauditProgress(model, now) ?? ""}
    </span>
  );
}

/** The line naming the surfaces that had no checks, or null when none did. */
export function uncheckedLine(surfaces: readonly ReauditSurface[]): string | null {
  const names = surfaces.filter(isUnchecked).map((s) => s.name);
  return names.length === 0 ? null : `Not checked: ${names.join(", ")}`;
}

/** A running row's elapsed time, ticking. */
function RunningTime({ surface }: { surface: ReauditSurface }): React.ReactElement {
  const now = useLiveTick();
  return (
    <span className="reaudit-row-time" data-type-role="measure">
      {surfaceTime(surface, now) ?? ""}
    </span>
  );
}

/** One surface. */
function ReauditRow({ surface }: { surface: ReauditSurface }): React.ReactElement {
  const running = surface.status === "running";
  const result = surfaceResult(surface);
  const failed = surface.status === "fail";
  return (
    <li className="reaudit-row" data-status={surface.status}>
      <span
        className="reaudit-row-mark"
        data-type-role="literal"
        data-type-tone={STATUS_TONE[surface.status] ?? "muted"}
        aria-hidden="true"
      >
        {running ? (
          <TugProgressIndicator variant="pulsing-dot" state="running" size={8} />
        ) : (
          (STATUS_GLYPH[surface.status] ?? "·")
        )}
      </span>
      <span className="reaudit-row-name" data-type-role="name" data-tugx-findable="">
        {surface.name}
      </span>
      {/* A count of what it checked; a stopped one says why, in words. */}
      <span className="reaudit-row-result" data-type-role={surface.status === "skipped" ? "aside" : "measure"}>
        {result ?? ""}
      </span>
      {running ? (
        <RunningTime surface={surface} />
      ) : (
        <span className="reaudit-row-time" data-type-role="measure">
          {surfaceTime(surface, 0) ?? ""}
        </span>
      )}
      {failed && (surface.title !== null || surface.message !== null) ? (
        <span className="reaudit-row-failure" data-type-role="line" data-tugx-findable="">
          {[surface.title, surface.message].filter((part) => part !== null).join(" — ")}
        </span>
      ) : null}
    </li>
  );
}

/** The surfaces, in plan order, so no row moves as another lands. Nothing at
 *  all when there are none. */
export function ReauditRows({
  surfaces,
}: {
  surfaces: readonly ReauditSurface[];
}): React.ReactElement | null {
  if (surfaces.length === 0) return null;
  const checked = surfaces.filter((s) => !isUnchecked(s));
  const unchecked = uncheckedLine(surfaces);
  return (
    <div className="reaudit-surfaces" data-type-depth="inner">
      {checked.length > 0 ? (
        <ul className="reaudit-rows" data-slot="reaudit-rows">
          {checked.map((surface) => (
            <ReauditRow key={surface.name} surface={surface} />
          ))}
        </ul>
      ) : null}
      {unchecked !== null ? (
        <p
          className="reaudit-unchecked"
          data-type-role="aside"
          data-slot="reaudit-unchecked"
          data-tugx-findable=""
        >
          {unchecked}
        </p>
      ) : null}
    </div>
  );
}
