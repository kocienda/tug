/**
 * lookout-card.tsx — the Lookout card: the user's open pull requests, in the
 * repos of the projects they have open, with each PR's checks.
 *
 * The card reads one snapshot, tugcast's last read of GitHub through the
 * user's own `gh` and of GitLab through their own `glab`, from the page's
 * {@link getLookoutStore}. With both in use, a segmented control narrows the
 * list to one, and the choice is saved with the card. It draws the design the
 * `lookout-look` mockup settled:
 *
 * - **the status header**: a dot and a word or two for how the card updates
 *   (the sentence behind them on hover), when it last read, and Refresh as an
 *   icon. Nothing on the card ticks.
 * - **the stop**, which takes the whole card when `gh` is missing, signed
 *   out, or not answering: the glyph and the title centred, what to do and
 *   the command that does it left-aligned under them, the command in a
 *   copyable well, and Check Again at the bottom right.
 * - **the strips** under the header for trouble with PRs on hand: a failed
 *   read or a spent rate limit, with Retry, over the last good tiles dimmed;
 *   and live events off, information rather than an alert, with GitHub's
 *   reason behind Why?.
 * - **a tile per PR**: its checks as a bar of segments across the top, the
 *   repo and number, the title, the branch and its session, the badges that
 *   ask something of the user, a row per failed check carrying Hand to
 *   Session, and the rest of its checks as one line of counts beside
 *   GitHub. Hand to Session leaves a prompt naming the check and the command
 *   that reads its log in the PR's linked session's composer, unsent, or
 *   opens a new session in the PR's project holding it; the shell does the
 *   placing, because this card's body can reach no other card.
 * - **the empty state** where the tiles would stand: placeholder tiles on
 *   the first read, that neither service is in use, with a button to
 *   Configure Tug, and otherwise what was looked at and found empty.
 *
 * Nothing on the card is smaller than 12 px, text, badges and buttons alike.
 *
 * Unlike the other rail cards, the root is not the card's scroller: the list
 * of tiles is, under a header that stays put. PRs are a number no viewport
 * bounds, so the list is windowed and mounts only what its scrollport shows
 * ([L36]); it measures each tile's height itself.
 *
 * The update mode is picked from the pane's `⋯` menu, two checked rows
 * under an Updates heading that this card contributes and answers; tugcast
 * keeps the mode and runs what it causes.
 *
 * Every word comes from `lookout-model.ts`; this file only lays them out. The
 * card's first load asks for one read; after that the mode decides, and
 * Refresh reads in every mode.
 *
 * Laws: [L02] the store enters through `useSyncExternalStore`; [L03] the
 * menu rows are published in a layout effect; [L25] the chrome draws the
 * menu and this card only says what belongs in it; [L06] appearance through
 * CSS and `data-*` attributes; [L11] the filter dispatches and this card
 * answers it; [L23] the filter's choice is saved with the card; the tiles
 * compose `TugBadge` and `TugPushButton` inside `TugListView`.
 *
 * @module components/lookout/lookout-card
 */

import "./lookout-card.css";

import React, { useEffect, useId, useLayoutEffect, useMemo, useState } from "react";
import {
  CircleCheck,
  CircleX,
  ClockAlert,
  Copy,
  ExternalLink,
  Info,
  KeyRound,
  RefreshCw,
  Terminal,
  TriangleAlert,
} from "lucide-react";

import { useSyncExternalStore } from "@/lib/gesture-scope";
import { getLookoutStore, type LookoutPr } from "@/lib/lookout-store";
import { bodyVisibilityStore } from "@/lib/body-visibility-store";
import { openUrlInOS } from "@/lib/os-open";
import {
  TugListView,
  type TugListViewCellProps,
  type TugListViewCellRenderer,
} from "@/components/tugways/tug-list-view";
import { StaticListDataSource } from "@/components/tugways/static-list-data-source";
import { TugBadge, type TugBadgeRole } from "@/components/tugways/tug-badge";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { RAIL_LIST_PRESENTATION } from "@/components/tugways/rail-list-presentation";
import { useResponder } from "@/components/tugways/use-responder";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { TugSegmentedControl } from "@/components/tugways/tug-segmented-control";
import {
  useComponentStatePreservation,
  useSavedComponentState,
} from "@/components/tugways/use-component-state-preservation";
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
  checksBar,
  checksTally,
  emptyState,
  failedChecks,
  filterByForge,
  filteredEmpty,
  FORGE_FILTERS,
  forgeName,
  formatClock,
  isPublicHost,
  prHostPrefix,
  prTitle,
  shortRepo,
  ghStop,
  parseForgeFilter,
  prMark,
  prRef,
  showsForgeFilter,
  type ForgeFilter,
  HAND_TO_SESSION,
  handOf,
  hiddenPrsLine,
  LOOKOUT_MODE_COMMANDS,
  lookoutMenuItems,
  prFlags,
  prSessionLabel,
  statusLine,
  tilesStale,
  troubleStrips,
  worstOutcome,
  type LookoutRow,
  type LookoutStop,
  type LookoutStrip,
  type PrFlag,
} from "./lookout-model";

/** The card's focus group: Refresh and every button on the card. */
const LOOKOUT_FOCUS_GROUP = "lookout-card";

type LookoutDataSource = StaticListDataSource<LookoutRow>;

const LOOKOUT_SPEC = {
  id: (row: LookoutRow) => row.id,
  kind: (row: LookoutRow) => row.kind,
  role: (row: LookoutRow) => row.role,
};

// ── A PR's tile ────────────────────────────────────────────────────────────

const FLAG_ROLE: Record<PrFlag["tone"], TugBadgeRole> = {
  neutral: "inherit",
  caution: "caution",
  success: "success",
  danger: "danger",
};

/** The tile: the checks bar, the PR, its flags, its failures, its counts. */
function PrTile({ pr }: { pr: LookoutPr }): React.ReactElement {
  const session = prSessionLabel(pr);
  const flags = prFlags(pr);
  const id = `${prHostPrefix(pr)}${prRef(pr)}`;
  return (
    <div className="lookout-tile" data-lookout-row="pr" data-pr={id} data-outcome={worstOutcome(pr)} data-draft={pr.isDraft ? "true" : undefined}>
      <div className="lookout-bar" aria-hidden="true">
        {checksBar(pr).map((outcome, i) => (
          <span key={i} className="lookout-seg" data-outcome={outcome} />
        ))}
      </div>
      <div className="lookout-eyebrow" title={id}>
        <span className="lookout-where">
          {isPublicHost(pr.host) ? null : <span className="lookout-host">{pr.host} · </span>}
          {shortRepo(pr.repo)}
        </span>{" "}
        <span className="lookout-number">
          {prMark(pr)}
          {pr.number}
        </span>
      </div>
      <div className="lookout-title">{prTitle(pr)}</div>
      <div className="lookout-meta">
        <span className="lookout-branch">{pr.headRef}</span>
        {session !== null ? (
          <span className="lookout-pr-session" data-lookout-session={pr.session?.lineId} data-via={pr.session?.via}>
            {session}
          </span>
        ) : null}
      </div>
      {flags.length > 0 ? (
        <div className="lookout-flags" data-slot="lookout-flags">
          {flags.map((flag) => (
            <TugBadge
              key={flag.text}
              size="md"
              emphasis={flag.tone === "neutral" ? "outlined" : "tinted"}
              role={FLAG_ROLE[flag.tone]}
            >
              {flag.text}
            </TugBadge>
          ))}
        </div>
      ) : null}
      {failedChecks(pr).map((check, i) => (
        <div
          key={`${i}:${check.name}`}
          className="lookout-check"
          data-lookout-row="check"
          data-pr={id}
          data-outcome={check.outcome}
        >
          <CircleX size={14} className="lookout-check-glyph" aria-hidden="true" />
          <span className="lookout-check-words">
            <span className="lookout-check-name">{check.name}</span>
            {check.reason !== null ? (
              <span className="lookout-check-reason" data-slot="lookout-check-reason">
                {check.reason}
              </span>
            ) : null}
          </span>
          {canHand(check) ? (
            <TugPushButton
              size="xs"
              emphasis="tinted"
              role="danger"
              className="lookout-hand"
              focusGroup={LOOKOUT_FOCUS_GROUP}
              onClick={() => dispatchCommand(HAND_TO_SESSION, { ...handOf(pr, check) })}
            >
              Hand to Session
            </TugPushButton>
          ) : null}
        </div>
      ))}
      <div className="lookout-foot">
        <span className="lookout-tally" data-slot="lookout-tally">
          {checksTally(pr)}
        </span>
        <TugPushButton
          size="xs"
          emphasis="ghost"
          icon={<ExternalLink size={12} />}
          className="lookout-open"
          focusGroup={LOOKOUT_FOCUS_GROUP}
          aria-label={`Open ${prMark(pr)}${pr.number} on ${forgeName(pr.forge)}`}
          onClick={() => openUrlInOS(pr.url)}
        >
          {forgeName(pr.forge)}
        </TugPushButton>
      </div>
    </div>
  );
}

const TileCell: TugListViewCellRenderer<LookoutDataSource> = function TileCell({
  index,
  dataSource,
}: TugListViewCellProps<LookoutDataSource>): React.ReactElement {
  const row = dataSource.itemAt(index);
  return (
    <div className="lookout-tile-cell">
      <PrTile pr={row.pr} />
    </div>
  );
};

const LOOKOUT_CELL_RENDERERS: Record<string, TugListViewCellRenderer<LookoutDataSource>> = {
  pr: TileCell,
};

// ── The stop ───────────────────────────────────────────────────────────────

const STOP_ICON: Record<LookoutStop["kind"], React.ReactNode> = {
  missing: <Terminal size={22} />,
  signedOut: <KeyRound size={22} />,
  unknown: <ClockAlert size={22} />,
};

/** The command in a well, with the button that copies it. */
function CommandWell({ command }: { command: string }): React.ReactElement {
  return (
    <div className="lookout-command">
      <Terminal size={14} className="lookout-command-prompt" aria-hidden="true" />
      <code className="lookout-command-text" data-slot="lookout-gh-command">
        {command}
      </code>
      <TugPushButton
        size="sm"
        subtype="icon"
        emphasis="ghost"
        icon={<Copy size={14} />}
        focusGroup={LOOKOUT_FOCUS_GROUP}
        aria-label={`Copy ${command}`}
        onClick={() => void navigator.clipboard?.writeText(command)}
      />
    </div>
  );
}

/** The stop is the card: nothing else can be shown while `gh` cannot read. */
function StopCard({ stop, onAgain }: { stop: LookoutStop; onAgain: () => void }): React.ReactElement {
  const { download } = stop;
  return (
    <div className="lookout-stop" data-slot="lookout-gh-notice" data-stop={stop.kind} data-tone={stop.tone} role="alert">
      <div className="lookout-stop-head">
        <span className="lookout-stop-disc" aria-hidden="true">
          {STOP_ICON[stop.kind]}
        </span>
        <div className="lookout-stop-title">{stop.title}</div>
      </div>
      <p className="lookout-stop-message">{stop.message}</p>
      {stop.command !== null ? <CommandWell command={stop.command} /> : null}
      {stop.detail !== null ? <code className="lookout-stop-detail">{stop.detail}</code> : null}
      <div className="lookout-stop-actions">
        {download !== null ? (
          <TugPushButton
            size="sm"
            emphasis="outlined"
            role="action"
            className="lookout-download"
            focusGroup={LOOKOUT_FOCUS_GROUP}
            onClick={() => openUrlInOS(download)}
          >
            Download
          </TugPushButton>
        ) : null}
        <TugPushButton
          size="sm"
          emphasis="filled"
          role="action"
          icon={<RefreshCw size={14} />}
          className="lookout-again"
          focusGroup={LOOKOUT_FOCUS_GROUP}
          onClick={onAgain}
        >
          {stop.action}
        </TugPushButton>
      </div>
    </div>
  );
}

// ── Strips ─────────────────────────────────────────────────────────────────

const STRIP_ICON: Record<LookoutStrip["kind"], React.ReactNode> = {
  error: <TriangleAlert size={15} />,
  rateLimit: <ClockAlert size={15} />,
  eventsOff: <Info size={15} />,
  notice: <TriangleAlert size={15} />,
};

/** One strip under the header; Why? shows the reason it holds back. */
function Strip({ strip, onRetry }: { strip: LookoutStrip; onRetry: () => void }): React.ReactElement {
  const [open, setOpen] = useState(false);
  const showDetail = strip.detail !== null && (strip.action !== "why" || open);
  return (
    <div
      className="lookout-strip"
      data-slot="lookout-strip"
      data-strip={strip.kind}
      data-tone={strip.tone}
      role={strip.tone === "info" ? "status" : "alert"}
    >
      <span className="lookout-strip-icon" aria-hidden="true">
        {STRIP_ICON[strip.kind]}
      </span>
      <span className="lookout-strip-words">
        <span className="lookout-strip-text">{strip.text}</span>
        {showDetail ? <span className="lookout-strip-detail">{strip.detail}</span> : null}
      </span>
      {strip.action === "retry" ? (
        <TugPushButton size="xs" emphasis="ghost" focusGroup={LOOKOUT_FOCUS_GROUP} onClick={onRetry}>
          Retry
        </TugPushButton>
      ) : null}
      {strip.action === "why" ? (
        <TugPushButton
          size="xs"
          emphasis="ghost"
          focusGroup={LOOKOUT_FOCUS_GROUP}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? "Hide" : "Why?"}
        </TugPushButton>
      ) : null}
    </div>
  );
}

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

  // The filter is the user's choice, so a rebuilt card opens on it ([L23]).
  const savedForge = useSavedComponentState<string>("lookout-card-forge");
  const [forge, setForge] = useState<ForgeFilter>(() =>
    parseForgeFilter(typeof savedForge === "string" ? savedForge : "all"),
  );
  useComponentStatePreservation({
    componentStatePreservationKey: "lookout-card-forge",
    captureState: () => forge,
  });
  const rows = useMemo(() => buildLookoutRows(filterByForge(snapshot, forge)), [snapshot, forge]);
  const dataSource = useMemo(() => new StaticListDataSource(rows, LOOKOUT_SPEC), [rows]);
  const stop = ghStop(snapshot);
  const strips = troubleStrips(snapshot);
  const empty = emptyState(snapshot) ?? filteredEmpty(snapshot, forge);
  const hidden = hiddenPrsLine(snapshot);
  const line = statusLine(snapshot, formatClock, forge);
  const refresh = (): void => store.refresh();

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

  const forgeSender = useId();
  const { ResponderScope: FilterScope, responderRef: filterRef } = useResponderForm({
    parentId: `${cardId}-card-content`,
    selectValue: {
      [forgeSender]: (value) => setForge(parseForgeFilter(value)),
    },
  });

  return (
    <ResponderScope>
      <TugRailCard
        ref={responderRef}
        className="lookout-card"
        data-testid="lookout-card"
        data-lookout-card-id={cardId}
        data-reading={snapshot.reading ? "true" : undefined}
        // A failed read keeps the last tiles, dimmed.
        data-stale={tilesStale(snapshot) ? "true" : undefined}
        // The list is the scroller here, not the root, so the host's crossing
        // cover treats the card as one face.
        crossingScroller={false}
        // Focusable root, so a card focused with nothing else to ring has a
        // target to land on.
        tabIndex={-1}
      >
        <TugRailCardContent className="lookout-card-content">
          <TugRailCardToolbar className="lookout-header" data-slot="lookout-mode-line" data-status={line.status}>
            <span className="lookout-status" title={line.title}>
              <span className="lookout-dot" aria-hidden="true" />
              <span className="lookout-mode" data-slot="lookout-mode">
                {line.word}
              </span>
            </span>
            <span className="lookout-read" data-slot="lookout-read">
              {line.read}
            </span>
            <TugPushButton
              size="sm"
              subtype="icon"
              emphasis="ghost"
              icon={<RefreshCw size={14} />}
              className="lookout-refresh"
              focusGroup={LOOKOUT_FOCUS_GROUP}
              aria-label="Refresh"
              onClick={refresh}
            />
          </TugRailCardToolbar>
          {stop !== null ? <StopCard stop={stop} onAgain={refresh} /> : null}
          {stop === null && showsForgeFilter(snapshot) ? (
            <FilterScope>
              <div ref={filterRef as (el: HTMLDivElement | null) => void} className="lookout-filter">
                <TugSegmentedControl
                  size="sm"
                  items={[...FORGE_FILTERS]}
                  value={forge}
                  senderId={forgeSender}
                  focusGroup={LOOKOUT_FOCUS_GROUP}
                  aria-label="Show requests from"
                  data-testid="lookout-forge-filter"
                />
              </div>
            </FilterScope>
          ) : null}
          {strips.map((strip) => (
            // Notices repeat a kind, so their words tell them apart; the
            // others keep one mount while their words change ([L26]).
            <Strip
              key={strip.kind === "notice" ? `notice:${strip.text}` : strip.kind}
              strip={strip}
              onRetry={refresh}
            />
          ))}
          {stop === null && empty !== null ? (
            empty.kind === "reading" ? (
              <div className="lookout-skeleton" data-lookout-line="empty" aria-busy="true" aria-label="Reading">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="lookout-skel-tile">
                    <span className="lookout-skel-line" data-w="short" />
                    <span className="lookout-skel-line" data-w="long" />
                    <span className="lookout-skel-line" data-w="mid" />
                  </div>
                ))}
              </div>
            ) : (
              <div className="lookout-empty" data-lookout-line="empty" data-empty={empty.kind}>
                {empty.kind === "noPrs" ? <CircleCheck size={26} className="lookout-empty-icon" aria-hidden="true" /> : null}
                <div className="lookout-empty-title">{empty.title}</div>
                {empty.where !== null ? <div className="lookout-empty-where">{empty.where}</div> : null}
                {empty.kind === "notInUse" ? (
                  <TugPushButton
                    size="sm"
                    emphasis="outlined"
                    role="action"
                    className="lookout-configure"
                    focusGroup={LOOKOUT_FOCUS_GROUP}
                    onClick={() => dispatchCommand("configure-tug", { group: "git" })}
                  >
                    Configure
                  </TugPushButton>
                ) : null}
              </div>
            )
          ) : null}
          {stop === null && rows.length > 0 ? (
            <TugListView<LookoutDataSource>
              componentStatePreservationKey="lookout-card"
              dataSource={dataSource}
              cellRenderers={LOOKOUT_CELL_RENDERERS}
              rowVariant="flush"
              interactive={false}
              {...RAIL_LIST_PRESENTATION}
              // Windowed, so the list scrolls itself ([L36]).
              presentation="default"
              className="lookout-list"
            />
          ) : null}
          {stop === null && hidden !== null ? (
            <div className="lookout-hidden" data-lookout-line="hidden">
              {hidden}
            </div>
          ) : null}
        </TugRailCardContent>
      </TugRailCard>
    </ResponderScope>
  );
}
