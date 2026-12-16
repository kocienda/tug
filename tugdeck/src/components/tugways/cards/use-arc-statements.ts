/**
 * `useArcStatements` — make the statements of arcs in one markdown block live.
 *
 * A `tugarcs` fence is drawn by the markdown enhance pass, which knows nothing
 * of the card it is in, so the frame it builds names each arc and says nothing
 * of where it stands. This hook is the card's half: handed to the block as
 * `onAnnotated`, it adopts the frames after every pass and writes each row
 * from the cycles of the card's project, and, for an arc no entry names, from
 * what the project's arc log says became of it.
 *
 * **The card's project is its canonical workspace key, never its raw
 * directory** ([L29]). One checkout has many spellings (`/u/src/tug` and
 * `/Users/…/Mounts/u/src/tug` are one directory), and a card opened under one
 * read no cycle of a project the aggregate listed under the other: every row
 * fell through to the arc log, and a landed arc read "Not queued". The key is
 * matched against a project's `workspace_key` and a cycle's `project_dir`,
 * both of which the server writes through its gateway.
 *
 * It also says when the statement will be refused. Every arc has a brief of
 * its own: a refusal the parse found rides the frame, and one the cycles show
 * (a brief another arc already carries) is computed here on each sync from
 * the cycles the card already reads, releasing what the reader releases, the
 * card's own session's queued entries the fence no longer names.
 *
 * Laws:
 *  - [L22] the stores drive DOM writes, so they are observed directly and
 *    nothing round-trips through a render.
 *  - [L06] a row's state is its `data-state` and its word, written by the
 *    sync, never React state.
 *  - [L03] the store subscriptions are made in a layout effect, before the
 *    first pass could read them; a store attached after mount is adopted
 *    when it arrives, by its attach signal rather than a timer.
 *  - [L07] the sync reads the project, the session and the container
 *    through refs.
 *  - [L27] both subscriptions hand back a release, called when the block
 *    unmounts or the project changes.
 *
 * @module components/tugways/cards/use-arc-statements
 */

import React from "react";

import { arcCitationStore } from "@/lib/arc-citation-store";
import {
  arcRowReading,
  entryForArc,
  landedCycles,
  statementRefusal,
  type ArcRowReading,
} from "@/lib/arc-statement";
import { getChangesetAllStore, whenChangesetAllStoreAttached } from "@/lib/changeset-all-store";
import type { CycleWire } from "@/lib/changeset-types";
import { cycleIndex } from "@/lib/cycle-store";
import {
  ARC_STATEMENT_ROW_CLASS,
  arcStatementFrames,
  syncArcStatementFrame,
} from "@/lib/markdown/enhance-arc-statement";

const NO_CYCLES: readonly CycleWire[] = Object.freeze([]);

function trimSlash(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

/**
 * Whether a cycle of canonical `cycleDir` is the project of a card whose
 * canonical workspace key is `key`: the same checkout, or an arc's worktree
 * inside it, whose cycles are its checkout's. Both sides are the gateway's
 * form ([L29]); a raw directory on either side is the bug this exists to end.
 */
export function isCycleOfProject(cycleDir: string, key: string): boolean {
  const cycle = trimSlash(cycleDir);
  const card = trimSlash(key);
  return card === cycle || card.startsWith(`${cycle}/.tug/worktrees/`);
}

/**
 * Subscribe `sync` to the aggregate's changes: now when the store is
 * attached, else when it is, syncing once on adoption so the frames read the
 * cycles it arrived with. Returns the release, which also cancels a wait.
 */
export function subscribeProjectCycles(sync: () => void): () => void {
  let release: (() => void) | null = null;
  let released = false;
  const adopt = (): void => {
    const store = getChangesetAllStore();
    if (released || store === null) return;
    release = store.subscribe(sync);
    sync();
  };
  const store = getChangesetAllStore();
  if (store !== null) {
    release = store.subscribe(sync);
    return () => {
      released = true;
      release?.();
    };
  }
  const cancel = whenChangesetAllStoreAttached(adopt);
  return () => {
    released = true;
    cancel();
    release?.();
  };
}

/** The cycles of the project keyed `key`, from the aggregate as it stands. */
function projectCycles(key: string): readonly CycleWire[] {
  const store = getChangesetAllStore();
  if (store === null) return NO_CYCLES;
  return cycleIndex(store.getSnapshot()).all.filter((cycle) => isCycleOfProject(cycle.project_dir, key));
}

/**
 * The closed cycles of the project at `root` a row may read its arc from,
 * from the aggregate as it stands. The join that lands a run's last arc
 * closes its cycle, which leaves the open list in that same frame, so the
 * closed list is where that arc's entry reads joined.
 */
function projectLandedCycles(key: string): readonly CycleWire[] {
  const store = getChangesetAllStore();
  if (store === null) return NO_CYCLES;
  return store
    .getSnapshot()
    .projects.filter((project) => isCycleOfProject(project.workspace_key, key))
    .flatMap((project) => landedCycles(project));
}

/**
 * `workspaceKey` is the card's project in its canonical form, the key its
 * binding carries; with none, no row can be read and the frames stay as the
 * enhance pass built them.
 *
 * `sessionId` is the card's session, the one the reader records as having
 * stated a fence; null when the card has none.
 *
 * Returns the callback to hand `TugMarkdownBlock` as `onAnnotated`.
 */
export function useArcStatements(
  workspaceKey: string | null,
  sessionId: string | null,
): (container: HTMLElement) => void {
  const root = React.useRef(workspaceKey);
  root.current = workspaceKey;
  const session = React.useRef(sessionId);
  session.current = sessionId;

  /** The container last annotated. */
  const container = React.useRef<HTMLElement | null>(null);

  const sync = React.useCallback((): void => {
    const el = container.current;
    const at = root.current;
    if (el === null || at === null || at === "") return;
    const frames = arcStatementFrames(el);
    if (frames.length === 0) return;
    const cycles = projectCycles(at);
    const landed = projectLandedCycles(at);
    const read = (name: string): ArcRowReading => {
      if (entryForArc(name, cycles) !== null) return arcRowReading({ name }, cycles, { status: "pending" });
      // An arc no open cycle names may be the last of a run that has closed.
      if (entryForArc(name, landed) !== null) return arcRowReading({ name }, landed, { status: "pending" });
      // An arc no entry names is asked of the arc log. The answer is pending
      // until the store's notification, which syncs the frame again.
      arcCitationStore.request(at, name);
      return arcRowReading({ name }, cycles, arcCitationStore.getAnswer(at, name));
    };
    for (const frame of frames) {
      const arcs = Array.from(frame.querySelectorAll<HTMLElement>(`.${ARC_STATEMENT_ROW_CLASS}`)).flatMap((row) =>
        row.dataset.arc !== undefined && row.dataset.brief !== undefined
          ? [{ name: row.dataset.arc, brief: row.dataset.brief }]
          : [],
      );
      const refusal = frame.dataset.vetRefusal ?? statementRefusal(arcs, cycles, session.current);
      syncArcStatementFrame(frame, read, refusal);
    }
  }, []);

  const onAnnotated = React.useCallback(
    (el: HTMLElement): void => {
      container.current = el;
      sync();
    },
    [sync],
  );

  // A cycle moving and an arc's fate arriving both move a row.
  React.useLayoutEffect(() => {
    const releaseCycles = subscribeProjectCycles(sync);
    const releaseFates = arcCitationStore.subscribe(sync);
    sync();
    return () => {
      releaseCycles();
      releaseFates();
    };
  }, [workspaceKey, sync]);

  React.useLayoutEffect(
    () => () => {
      container.current = null;
    },
    [],
  );

  return onAnnotated;
}
