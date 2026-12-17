/**
 * `useAnnotationPortals` — every React surface the annotator's marks earn,
 * collected in one pass.
 *
 * The annotator marks runs in DOM it walks; every entity kind it can mark
 * then wants a React component mounted into it — a session run wants the
 * live citation chip, a commit and a path run want the app's own hover.
 * They are portal hosts discovered by the same walk, so they are collected
 * together: a surface hands `onAnnotated` to its markdown block once, and
 * renders `portals` once, rather than knowing how many kinds currently earn
 * a component. A chart's open report is the fourth collector, beside the
 * session, commit and file ones: its host is stamped by the figure's set
 * panel rather than by the annotator, `useChartReportPortals` finds it in
 * the same pass, and it is announced through the same call.
 *
 * @module components/tugways/cards/annotation-portals
 */

import React from "react";

import { useAnnotationScope } from "@/components/tugways/annotation-scope";
import { useChartReportPortals } from "@/components/tugways/cards/chart-report-portals";
import {
  useCommitTipPortals,
  type CommitMark,
} from "@/components/tugways/cards/commit-tip-portals";
import {
  useFileTipPortals,
  type FileMark,
} from "@/components/tugways/cards/file-tip-portals";
import {
  useSessionCitationPortals,
  type SessionMark,
} from "@/components/tugways/cards/session-citation-portals";
import type { AnnotationContext } from "@/lib/annotator/types";

/**
 * The `onAnnotated` callback to hand a markdown block, and the portals to
 * render.
 *
 * A commit tip has to ask what its sha resolved to, so the hook needs the
 * surface's {@link AnnotationContext}. Pass it when the surface threads one
 * as a prop (the Session transcript); omit it and the hook reads the
 * {@link AnnotationScope} the row already mounts, which is how the Overview
 * hands its context to the markdown block too.
 *
 * `commitMark` and `sessionMark` are the one thing a surface says about how a
 * mark is DRAWN rather than about which marks it has, and they exist for one
 * reason between them: the session description line cannot hold a pill. See
 * {@link useCommitTipPortals} and {@link useSessionCitationPortals} — a
 * surface that takes one of them almost always takes both, because the band
 * is what refuses the box and it refuses every box.
 */
export function useAnnotationPortals(
  annotation?: AnnotationContext | undefined,
  options?: {
    commitMark?: CommitMark;
    sessionMark?: SessionMark;
    fileMark?: FileMark;
    /** What a path's preview item is scoped to: the transcript message its ink is in. */
    previewScope?: string;
  },
): {
  onAnnotated: (container: HTMLElement) => void;
  portals: React.ReactNode;
} {
  const scoped = useAnnotationScope();
  const sessions = useSessionCitationPortals(options?.sessionMark);
  const commits = useCommitTipPortals(
    (annotation ?? scoped)?.resolveCommit,
    options?.commitMark,
  );
  const files = useFileTipPortals(options?.fileMark, options?.previewScope);
  const reports = useChartReportPortals();

  const sessionsAnnotated = sessions.onAnnotated;
  const commitsAnnotated = commits.onAnnotated;
  const filesAnnotated = files.onAnnotated;
  const reportsAnnotated = reports.onAnnotated;
  const onAnnotated = React.useCallback(
    (container: HTMLElement): void => {
      sessionsAnnotated(container);
      commitsAnnotated(container);
      filesAnnotated(container);
      reportsAnnotated(container);
    },
    [sessionsAnnotated, commitsAnnotated, filesAnnotated, reportsAnnotated],
  );

  return {
    onAnnotated,
    portals: (
      <>
        {sessions.portals}
        {commits.portals}
        {files.portals}
        {reports.portals}
      </>
    ),
  };
}
