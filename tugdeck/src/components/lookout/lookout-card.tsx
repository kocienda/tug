/**
 * lookout-card.tsx — the Lookout card: the user's open pull requests, in the
 * repos of the projects they have open, with each PR's checks.
 *
 * The card reads one snapshot, tugcast's last read of GitHub through the
 * user's own `gh`, from the page's {@link getLookoutStore}. It draws:
 *
 * - **the mode line** at the top: how the card updates, in words, and the time
 *   of the last read as a clock time, beside a Refresh button that is there in
 *   every mode. Nothing on the card ticks. Under it, when the mode is not what
 *   was asked, the reason: Live refused, or a fall to Manual.
 * - **the `gh` notice** when `gh` is missing or signed out, with the command
 *   that fixes it, to be run in a terminal.
 * - **the list**: one section per repo, each PR's row (title, branch, review
 *   state, mergeability, and its checks in a few words) followed by a row per
 *   check, failures first. A failed check's row carries Hand to Session,
 *   which leaves a prompt naming the check and the command that reads its
 *   log in the PR's linked session's composer, unsent, or opens a new
 *   session in the PR's project holding it. The shell does the placing,
 *   because this card's body can reach no other card, and says in a
 *   bulletin why when it cannot. Checks past those a read carries are a
 *   counted row, and PRs past them a counted line under the list.
 * - **the empty line** where the list would stand when there is nothing in it.
 *
 * Unlike the other rail cards, the root is not the card's scroller: the list
 * is, under a mode line that stays put. Rows are PRs times their checks, a
 * number no viewport bounds, so the list is windowed and mounts only what
 * its scrollport shows ([L36]).
 *
 * The update mode is picked from the pane's `⋯` menu, three checked rows
 * under an Updates heading that this card contributes and answers; tugcast
 * keeps the mode and runs what it causes.
 *
 * Every word comes from `lookout-model.ts`; this file only lays them out. The
 * card's first load asks for one read; after that the mode decides, and
 * Refresh reads in every mode.
 *
 * Laws: [L02] the store enters through `useSyncExternalStore`; [L03] the
 * menu rows are published in a layout effect; [L25] the chrome draws the
 * menu and this card only says what belongs in it; [L06]
 * appearance through CSS and `data-*` attributes; list rows compose
 * `TugListRow` inside `TugListView`, the empty line is `TugStateLine`.
 *
 * @module components/lookout/lookout-card
 */

import "./lookout-card.css";

import React, { useEffect, useLayoutEffect, useMemo } from "react";
import { ExternalLink, RefreshCw } from "lucide-react";

import { useSyncExternalStore } from "@/lib/gesture-scope";
import { getLookoutStore } from "@/lib/lookout-store";
import { bodyVisibilityStore } from "@/lib/body-visibility-store";
import { openUrlInOS } from "@/lib/os-open";
import {
  TugListView,
  type TugListViewCellProps,
  type TugListViewCellRenderer,
} from "@/components/tugways/tug-list-view";
import { StaticListDataSource } from "@/components/tugways/static-list-data-source";
import { TugListRow } from "@/components/tugways/tug-list-row";
import { TugSectionLabel } from "@/components/tugways/tug-section-label";
import { TugStateLine } from "@/components/tugways/tug-state-line";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { RAIL_LIST_PRESENTATION } from "@/components/tugways/rail-list-presentation";
import { useResponder } from "@/components/tugways/use-responder";
import { useCardChromeTeardown } from "@/components/tugways/use-card-chrome-teardown";
import { dispatchCommand } from "@/command-dispatch";
import { paneTitleBarItemsStore } from "@/lib/pane-title-bar-items-store";
import type { ActionEvent } from "@/components/tugways/responder-chain";
import {
  TugRailCard,
  TugRailCardContent,
  TugRailCardToolbar,
} from "@/components/tugways/tug-rail-card-shell";
import {
  buildLookoutRows,
  canHand,
  checksSummary,
  HAND_TO_SESSION,
  handOf,
  emptyLine,
  ghNotice,
  hiddenPrsLine,
  LOOKOUT_MODE_COMMANDS,
  lookoutMenuItems,
  modeLine,
  outcomeWords,
  prDescription,
  prSessionLabel,
  type LookoutRow,
} from "./lookout-model";

/** The card's focus group: the Refresh button and each Hand to Session. */
const LOOKOUT_FOCUS_GROUP = "lookout-card";

type LookoutDataSource = StaticListDataSource<LookoutRow>;

const LOOKOUT_SPEC = {
  id: (row: LookoutRow) => row.id,
  kind: (row: LookoutRow) => row.kind,
  role: (row: LookoutRow) => row.role,
};

// ── Cells ──────────────────────────────────────────────────────────────────

const RepoCell: TugListViewCellRenderer<LookoutDataSource> = function RepoCell({
  index,
  dataSource,
}: TugListViewCellProps<LookoutDataSource>): React.ReactElement {
  const row = dataSource.itemAt(index);
  return (
    <TugSectionLabel
      className="lookout-repo"
      data-slot="lookout-repo"
      label={{ name: row.kind === "repo" ? row.repo : "" }}
    />
  );
};

const PrCell: TugListViewCellRenderer<LookoutDataSource> = function PrCell({
  index,
  dataSource,
}: TugListViewCellProps<LookoutDataSource>): React.ReactElement {
  const row = dataSource.itemAt(index);
  if (row.kind !== "pr") return <></>;
  const pr = row.pr;
  const summary = checksSummary(pr.checks, pr.checksHidden, pr.checksState);
  const session = prSessionLabel(pr);
  return (
    <TugListRow
      variant="flush"
      className="lookout-pr"
      title={`#${pr.number} ${pr.title}`}
      description={
        <>
          {session === null ? (
            prDescription(pr)
          ) : (
            <>
              <span
                className="lookout-pr-session"
                data-lookout-session={pr.session?.lineId}
                data-via={pr.session?.via}
              >
                {session}
              </span>
              {` · ${prDescription(pr)}`}
            </>
          )}
        </>
      }
      trailing={
        <>
          <TugPushButton
            size="2xs"
            emphasis="ghost"
            icon={<ExternalLink size={11} />}
            className="lookout-open"
            focusGroup={LOOKOUT_FOCUS_GROUP}
            aria-label={`Open #${pr.number} on GitHub`}
            onClick={() => openUrlInOS(pr.url)}
          >
            GitHub
          </TugPushButton>
          <span className="lookout-checks-summary" data-tone={summary.tone}>
            {summary.text}
          </span>
        </>
      }
      data-lookout-row="pr"
      data-pr={`${pr.repo}#${pr.number}`}
      data-draft={pr.isDraft ? "true" : undefined}
    />
  );
};

const CheckCell: TugListViewCellRenderer<LookoutDataSource> = function CheckCell({
  index,
  dataSource,
}: TugListViewCellProps<LookoutDataSource>): React.ReactElement {
  const row = dataSource.itemAt(index);
  if (row.kind !== "check") return <></>;
  const { check, pr } = row;
  return (
    <TugListRow
      variant="flush"
      indent="lg"
      className="lookout-check"
      title={check.name}
      titleSize="sm"
      trailing={
        <>
          {canHand(check) ? (
            <TugPushButton
              size="2xs"
              emphasis="ghost"
              className="lookout-hand"
              focusGroup={LOOKOUT_FOCUS_GROUP}
              onClick={() => dispatchCommand(HAND_TO_SESSION, { ...handOf(pr, check) })}
            >
              Hand to Session
            </TugPushButton>
          ) : null}
          <span className="lookout-check-outcome" data-outcome={check.outcome}>
            {outcomeWords(check.outcome)}
          </span>
        </>
      }
      data-lookout-row="check"
      data-pr={`${pr.repo}#${pr.number}`}
      data-outcome={check.outcome}
    />
  );
};

const MoreCell: TugListViewCellRenderer<LookoutDataSource> = function MoreCell({
  index,
  dataSource,
}: TugListViewCellProps<LookoutDataSource>): React.ReactElement {
  const row = dataSource.itemAt(index);
  if (row.kind !== "more") return <></>;
  return (
    <TugListRow
      variant="flush"
      indent="lg"
      className="lookout-more"
      title={row.text}
      titleSize="sm"
      data-lookout-row="more"
      data-pr={`${row.pr.repo}#${row.pr.number}`}
    />
  );
};

const LOOKOUT_CELL_RENDERERS: Record<string, TugListViewCellRenderer<LookoutDataSource>> = {
  repo: RepoCell,
  pr: PrCell,
  check: CheckCell,
  more: MoreCell,
};

// ── The card ───────────────────────────────────────────────────────────────

/** The Lookout card's content. */
export function LookoutContent({ cardId }: { cardId: string }): React.ReactElement {
  const store = getLookoutStore();
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);

  // The card's first load reads once; the store asks at most once per page.
  useEffect(() => {
    store.requestFirstRead();
  }, [store]);

  // Tell tugcast whether the card is on screen, as the host says of this
  // body: while it is, Automatic reads each tick the user is at the
  // machine, which is how a PR opened anywhere is found. Unmounted, it is
  // not on screen. A side effect, not a render input, so it subscribes to
  // the store directly ([L22]).
  useEffect(() => {
    const report = (): void => store.reportShown(bodyVisibilityStore.getSnapshot().shown);
    report();
    const unsubscribe = bodyVisibilityStore.subscribe(report);
    return () => {
      unsubscribe();
      store.reportShown(false);
    };
  }, [store]);

  const rows = useMemo(
    () => buildLookoutRows(snapshot.prs),
    [snapshot.prs, snapshot.mode],
  );
  const dataSource = useMemo(() => new StaticListDataSource(rows, LOOKOUT_SPEC), [rows]);
  const notice = ghNotice(snapshot);
  const empty = emptyLine(snapshot);
  const hidden = hiddenPrsLine(snapshot);
  const line = modeLine(snapshot);

  // The pane's `⋯` menu: the update modes, the one that holds checked. The
  // title bar sends a row's command to this card's content responder.
  const mode = snapshot.mode;
  useLayoutEffect(() => {
    paneTitleBarItemsStore.set(cardId, lookoutMenuItems(mode));
  }, [cardId, mode]);
  useCardChromeTeardown(cardId, "titleBarItems");

  const modeActions = useMemo(
    () =>
      Object.fromEntries(
        LOOKOUT_MODE_COMMANDS.map(({ mode: row, commandId }) => [
          commandId,
          (_event: ActionEvent) => store.setMode(row),
        ]),
      ),
    [store],
  );
  const { ResponderScope, responderRef } = useResponder({
    id: `${cardId}-card-content`,
    kind: "card-content",
    actions: modeActions,
  });

  return (
    <ResponderScope>
      <TugRailCard
        ref={responderRef}
        className="lookout-card"
        data-testid="lookout-card"
        data-lookout-card-id={cardId}
        data-reading={snapshot.reading ? "true" : undefined}
        // The list is the scroller here, not the root, so the host's crossing
        // cover treats the card as one face.
        crossingScroller={false}
        // Focusable root, so a card focused with nothing else to ring has a
        // target to land on.
        tabIndex={-1}
      >
        <TugRailCardContent className="lookout-card-content">
          <TugRailCardToolbar className="lookout-mode-line" data-slot="lookout-mode-line">
            <span className="lookout-mode" data-slot="lookout-mode" title={line.modeTitle ?? undefined}>
              {line.mode}
            </span>
            <span className="lookout-read" data-slot="lookout-read">
              {line.read}
            </span>
            <TugPushButton
              size="2xs"
              subtype="icon-text"
              emphasis="ghost"
              icon={<RefreshCw size={12} />}
              className="lookout-refresh"
              focusGroup={LOOKOUT_FOCUS_GROUP}
              onClick={() => store.refresh()}
            >
              Refresh
            </TugPushButton>
          </TugRailCardToolbar>
          {notice !== null ? (
            <div className="lookout-notice" data-slot="lookout-gh-notice" role="status">
              <span className="lookout-notice-text">{notice.text}</span>
              {notice.command !== null ? (
                <code className="lookout-notice-command" data-slot="lookout-gh-command">
                  {notice.command}
                </code>
              ) : null}
            </div>
          ) : null}
          {snapshot.error !== null ? (
            <TugStateLine kind="error" align="start" data-lookout-line="error">
              {snapshot.error}
            </TugStateLine>
          ) : null}
          {empty !== null ? (
            <TugStateLine
              kind={empty.busy ? "busy" : "empty"}
              data-lookout-line="empty"
            >
              {empty.text}
            </TugStateLine>
          ) : null}
          {rows.length > 0 ? (
            <TugListView<LookoutDataSource>
              componentStatePreservationKey="lookout-card"
              dataSource={dataSource}
              cellRenderers={LOOKOUT_CELL_RENDERERS}
              rowVariant="flush"
              interactive={false}
              {...RAIL_LIST_PRESENTATION}
              // Windowed, so the list scrolls itself ([L36]); the rail
              // presentation's rows, striping and text size stay.
              presentation="default"
              className="lookout-list"
            />
          ) : null}
          {hidden !== null ? (
            <TugStateLine kind="empty" align="start" data-lookout-line="hidden">
              {hidden}
            </TugStateLine>
          ) : null}
        </TugRailCardContent>
      </TugRailCard>
    </ResponderScope>
  );
}
