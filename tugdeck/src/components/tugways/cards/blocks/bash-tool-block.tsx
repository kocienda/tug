/**
 * `BashToolBlock` — Layer-2 wrapper for the Bash tool.
 *
 * Composes `BlockChrome` (header / footer / status) around a
 * smart-picked body kind — usually `TerminalBlock`, but `DiffBlock`
 * when the output looks like a unified diff. Per [Spec S03] / [Table
 * T02]:
 *
 *   - **Header:** terminal icon + tool name "Bash" + the shell
 *     command pulled from `input.command` (truncated with hover-
 *     expand via CSS — no JS state).
 *   - **Body:** `TerminalBlock` fed from
 *     `tool_use_structured.{stdout,stderr}` when present, otherwise
 *     falling back to the plain-text `tool_result.output`. When that
 *     stdout looks like a unified diff (i.e. `git diff`, `git show`,
 *     `git log -p`), `DiffBlock` renders instead — see the
 *     diff-routing helpers below.
 *   - **Footer badges:** "(no output)" hint for empty-success cases and
 *     `durationMs` when known. The exit code and `interrupted` reading
 *     live in the header's result summary, not the footer — repeating
 *     them at the bottom read as a tiny duplicate. The footer chrome is
 *     hidden entirely when neither would render (the dominant
 *     `exit 0 + has output` case).
 *
 * Streaming behavior:
 *
 *   - `status === "streaming"` → header still shows whatever input
 *     fragment has arrived (typically an empty `command` until
 *     enough of the input has streamed in); the body is `null` (the
 *     header dot is the in-flight signal). Once the running command
 *     reports its own progress (`tugtool report`, `tugtool test
 *     run`), the latest report rides the chrome's live band
 *     ({@link BashLiveBand}) — between header and body, so it reads
 *     while the block is collapsed. A report that names its unit
 *     (`file`, `test`, `phase`) is drawn there as a running
 *     {@link ReportPanel}; one that does not is the one line.
 *   - A run that named its unit settles when the call returns: a
 *     collapsed block shows the verdict strip ({@link ReportStrip}) on
 *     the live band — the running panel settled in place, its rows kept
 *     and the band's height crossed rather than cut — and the expanded
 *     body is the finished panel with the command's output folded at its
 *     foot. A settled run is a view
 *     the page keeps, not part of the record — a block restored without
 *     one renders its output as it always did.
 *   - A call that became a background job — a `run_in_background`
 *     launch, or a foreground call the harness moved to the background
 *     at its `timeout` instead of killing it — keeps the live reading
 *     after its result returns: the in-flight dot, the live band with
 *     the run's latest report, and a header summary saying it is in the
 *     background. The block reads its job row from the session's JOBS
 *     ledger (`useJobForToolUse`), and settles when the row ends.
 *   - `status === "ready"` → steady-state render.
 *   - `status === "error"` → chrome paints the error stripe, the
 *     plain-text `tool_result.output` (if any) renders as the inline
 *     error message, and the body still renders the structured /
 *     text output below in case it's diagnostic.
 *
 * Preview mode (`preview === true`):
 *
 *   - The permission dialog mounts this wrapper as the approve/deny
 *     preview of a *pending* `Bash` call. The command has not run, so
 *     the body is `null` and the "(no output)" footer hint is held —
 *     only the header + command (the thing being approved) renders.
 *     See `ToolBlockProps.preview`.
 *
 * Registration:
 *
 *   `session-assistant-renderer-dispatch.ts` imports this module
 *   eagerly and calls `registerToolBlock("bash", BashToolBlock)`
 *   from its own initialization block. Routing the registration
 *   through dispatch (rather than self-registering at the bottom of
 *   this module) avoids the import cycle: this module imports types
 *   from dispatch / the chrome, and the dispatch imports this
 *   wrapper — at top level, the chain has to flow one direction.
 *   Real callers reach `BashToolBlock` via
 *   `resolveToolBlock("Bash")` from the dispatch.
 *
 * Laws:
 *  - [L06] no React state for appearance — chrome owns DOM
 *    attributes; body composition is pure props.
 *  - [L19] file pair (`.tsx` + `.css`), exported props interface,
 *    `data-slot="bash-tool-block"` (delegated to the chrome's
 *    `rootSlot`).
 *  - [L20] reuses the chrome's `--tugx-block-*` and the body's
 *    `--tugx-term-*`; introduces no new tokens beyond the
 *    bash-specific footer-badge slots already in
 *    `--tugx-term-exit-*` and `--tugx-term-interrupted-*`.
 *
 * Decisions:
 *  - [D05] two-layer hybrid — body kind owns the prose-rendering
 *    cost, wrapper owns chrome.
 *
 * @module components/tugways/cards/blocks/bash-tool-block
 */

import "./bash-tool-block.css";

import React from "react";
import { Square } from "lucide-react";

import { useAnnotatedElement, useAnnotationScope } from "@/components/tugways/annotation-scope";

import {
  TerminalBlock,
  type TerminalData,
} from "@/components/tugways/body-kinds/terminal-block";
import { DiffBlock } from "@/components/tugways/body-kinds/diff-block";
import { ChartBlock } from "@/components/tugways/body-kinds/chart-block";
import { splitChartLines } from "@/lib/chart/chart-lines";
import { FIGURE_NATURAL_WIDTH_PROPERTY } from "@/lib/chart/render-chart";
import { parseUnifiedDiffText } from "@/lib/diff/parse-unified-diff";
import type { DiffHunk } from "@/lib/diff/types";
import {
  CommitBlock,
  CommitHeaderTarget,
  parseGitCommit,
  type CommitData,
} from "@/components/tugways/body-kinds/commit-block";

import { BlockChrome } from "../../blocks/block-chrome";
import { ToolHeaderDetail } from "../../blocks/tool-header-detail";
import {
  BlockNoticeBand,
  NOTICE_GLYPH_SIZE,
  type BlockNotice,
} from "../../blocks/block-notice";
import { TugIconButton } from "../../tug-icon-button";
import { TugProgressIndicator } from "../../tug-progress-indicator";
import { useHasJobProgress, useReport, useReportStore, useSettledRun } from "../../blocks/report-context";
import { jobProgressFraction, jobProgressParts, type JobProgressParts } from "@/lib/job-progress-model";
import { ToolLiveOutput } from "../../blocks/tool-live-output";
import { useJobForToolUse } from "@/lib/code-session-store/hooks/use-job-for-tool-use";
import { formatReportLine, type Report } from "@/lib/report-store";
import { useLiveTick } from "@/lib/live-tick";
import { stripCallIdPrefix } from "@/lib/call-id-prefix";
import { ReportPanels, ReportStrips, isPanelReport } from "./report-panel";
import { BlockHeightCrossing } from "./block-height-crossing";
import type { ToolResultSummary } from "../../blocks/tool-result-summary";
import type { ToolBlockProps } from "../../blocks/types";

// ---------------------------------------------------------------------------
// Wire-shape narrowings — the structured_result for Bash carries
// stdout / stderr / interrupted + a few flags we don't surface yet.
// The shape is from the v2.1.x stream-json catalog
// (`test-09-bash-auto-approved.jsonl`) and matches Anthropic's
// CC `Bash` tool emission.
// ---------------------------------------------------------------------------

/** Bash tool input (from `tool_use.input`). */
export interface BashToolInput {
  command?: string;
  description?: string;
  /** Optional timeout in ms — not surfaced in the chrome today. */
  timeout?: number;
}

/** Bash tool structured result (from `tool_use_structured`). */
export interface BashStructuredResult {
  stdout?: string;
  stderr?: string;
  interrupted?: boolean;
  isImage?: boolean;
  noOutputExpected?: boolean;
}

// ---------------------------------------------------------------------------
// Helpers — narrow the wrapper-side `unknown` props to the Bash shapes.
// ---------------------------------------------------------------------------

export function narrowBashInput(value: unknown): BashToolInput {
  if (value === null || typeof value !== "object") return {};
  const v = value as Record<string, unknown>;
  return {
    command: typeof v.command === "string" ? v.command : undefined,
    description: typeof v.description === "string" ? v.description : undefined,
    timeout: typeof v.timeout === "number" ? v.timeout : undefined,
  };
}

export function narrowStructured(value: unknown): BashStructuredResult {
  if (value === null || typeof value !== "object") return {};
  const v = value as Record<string, unknown>;
  return {
    stdout: typeof v.stdout === "string" ? v.stdout : undefined,
    stderr: typeof v.stderr === "string" ? v.stderr : undefined,
    interrupted:
      typeof v.interrupted === "boolean" ? v.interrupted : undefined,
    isImage: typeof v.isImage === "boolean" ? v.isImage : undefined,
    noOutputExpected:
      typeof v.noOutputExpected === "boolean" ? v.noOutputExpected : undefined,
  };
}

/**
 * The body's terminal data plus the charts its stdout carried: every
 * `TUG-CHART:` line is stripped from `stdout` and kept here as a source,
 * at most `CHART_LINE_LIMIT` of them, with the count of the rest.
 */
export interface BashTerminalData extends TerminalData {
  charts: string[];
  chartsDropped: number;
}

/**
 * Compose the `TerminalData` payload for the body. Prefer the
 * structured result; fall back to `textOutput` for `stdout` if the
 * structured shape is absent (older catalogs / drift). The `TUG-CHART:`
 * lines come out of stdout here, so the block and the search index — the
 * two callers — see the same terminal text and the same charts.
 */
export function composeTerminalData(
  structured: BashStructuredResult | undefined,
  textOutput: string | undefined,
  isError: boolean,
): BashTerminalData {
  const raw =
    structured?.stdout ?? (textOutput !== undefined ? textOutput : "");
  const { text: stdout, charts, dropped } = splitChartLines(raw);
  const stderr = structured?.stderr ?? "";
  const interrupted = structured?.interrupted === true;
  // Synthesize an exit code: Anthropic's Bash tool result carries
  // `is_error` rather than the underlying shell exit code, so 0
  // signals success and any other indicator (1) signals failure.
  // The actual code is unknown; the badge color is what matters
  // (zero subtle / nonzero strong per [Table T02]).
  const exitCode = interrupted ? undefined : isError ? 1 : 0;
  return {
    stdout,
    stderr,
    exitCode,
    interrupted: interrupted ? true : undefined,
    charts,
    chartsDropped: dropped,
  };
}

/**
 * Synthesize a footer-badge prop bundle for `TerminalBlock` to skip
 * — `BashToolBlock`'s chrome owns the post-mortem badges so we
 * deliberately do NOT pass `exitCode` / `interrupted` into the body.
 * The body just shows stdout/stderr; the chrome footer holds the
 * post-mortem signals.
 */
function bodyDataWithoutFooter(data: TerminalData): TerminalData {
  return { stdout: data.stdout, stderr: data.stderr };
}

// ---------------------------------------------------------------------------
// Unified-diff detection
//
// Smart-pick routing: when the bash output looks like a unified diff (i.e.
// the user ran `git diff`, `git show`, `git log -p`, or any pipeline that
// emits the standard diff shape), the wrapper renders `DiffBlock` instead
// of `TerminalBlock`. The check is heuristic-then-parse:
//
//  1. `isUnifiedDiffOutput(text)` — fast string scan, scoped to the first
//     ~2 KB so a 10 MB log doesn't pay the full regex cost.
//  2. `parseUnifiedDiffText(text)` — actually parses the hunks. If the
//     heuristic matched but no hunks come out (false positive), fall back
//     to `TerminalBlock` so nothing renders blank.
//
// The fallback is what makes this safe to enable by default: the worst
// case for benign bash output is "still renders as terminal" — never a
// regression. Streaming is excluded; partial output can include an `@@`
// marker mid-line and we'd rather wait for the complete payload.
// ---------------------------------------------------------------------------

/**
 * How many leading bytes of `textOutput` the detection regex inspects.
 * Bounded so a multi-MB bash log doesn't pay the full scan cost — the
 * markers we're looking for (commit header, `diff --git`, first `@@`)
 * always appear in the first few lines of a real diff.
 */
const DIFF_DETECT_SCAN_LIMIT = 2048;

/** `diff --git ` line — only `git diff` / `git show` / `git log -p` emit this. */
const DIFF_GIT_PREFIX_RE = /^diff --git /m;
/** Unified-diff hunk header — `@@ -<n>[,<n>] +<n>[,<n>] @@`. */
const HUNK_HEADER_RE = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/m;
/** `commit <sha>` opener for `git show` / `git log -p`; 7–40 hex chars. */
const COMMIT_HEADER_RE = /^commit [0-9a-f]{7,40}\b/m;

/**
 * Heuristic gate: does the bash output look like a unified diff?
 *
 * Scans the first ~2 KB for any of three markers — `diff --git `, a
 * full `@@ -n,n +n,n @@` hunk header, or `commit <sha>` at line start.
 * The parser runs after the gate and is the source of truth — this
 * check exists only to skip the parse cost for the dominant non-diff
 * case.
 *
 * Returns false for `undefined` / empty strings.
 */
export function isUnifiedDiffOutput(text: string | undefined): boolean {
  if (text === undefined || text.length === 0) return false;
  const slice = text.length > DIFF_DETECT_SCAN_LIMIT
    ? text.slice(0, DIFF_DETECT_SCAN_LIMIT)
    : text;
  return (
    DIFF_GIT_PREFIX_RE.test(slice) ||
    HUNK_HEADER_RE.test(slice) ||
    COMMIT_HEADER_RE.test(slice)
  );
}

/**
 * Try to parse the bash output as a unified diff. Returns the hunks
 * when the heuristic matches AND the parser yields at least one hunk;
 * returns `null` when either condition fails so the caller falls
 * back to `TerminalBlock`.
 */
export function tryParseBashDiff(
  text: string | undefined,
): DiffHunk[] | null {
  if (!isUnifiedDiffOutput(text)) return null;
  const hunks = parseUnifiedDiffText(text!);
  return hunks.length > 0 ? hunks : null;
}

/**
 * A running report panel on the shared 1 Hz {@link useLiveTick}: the running
 * phase's time and the "to go" projection are elapsed readings, and a panel
 * that only re-rendered on a report left them frozen between reports. Mounted
 * only while a panel runs, so a settled block and the one-line band pay no tick.
 */
function LiveReportPanel({ run, toolUseId }: { run: Report; toolUseId: string }): React.ReactElement {
  const now = useLiveTick();
  return (
    <div data-slot="bash-report-panel" className="bash-report-panel">
      <ReportPanels entry={run} state="running" nowMs={now} laneKey={toolUseId} />
    </div>
  );
}

/**
 * The running command's latest progress report, as one line on the notice
 * band's surface. It leads with a ring filled to `done / total` when the
 * report carries a total, and with the `progress` tone's spinner when it
 * does not; both paint in the header dot's running role. It subscribes to
 * its own call's entry, so a report a second re-renders this band and
 * nothing else; with no report yet it renders nothing, and the block looks
 * as it always has.
 */
export const BashLiveBand: React.FC<{ toolUseId: string }> = ({ toolUseId }) => {
  const progress = useReport(toolUseId);
  if (progress !== null && isPanelReport(progress)) return <LiveReportPanel run={progress} toolUseId={toolUseId} />;
  if (progress?.text === undefined) return <BashJobProgress toolUseId={toolUseId} />;
  const ring =
    progress.total !== undefined ? (
      <TugProgressIndicator
        variant="ring"
        size={NOTICE_GLYPH_SIZE}
        tone="action"
        state="running"
        value={progress.done}
        max={progress.total}
        aria-label="Progress"
      />
    ) : undefined;
  return (
    <div data-slot="bash-live-band" className="bash-live-band">
      <BlockNoticeBand
        tone="progress"
        maxLines={1}
        icon={ring}
        text={formatReportLine(progress)}
      />
    </div>
  );
};

/**
 * A running background job's download, as its output says it is going: a bar
 * filled to the reading's fraction, the file's name and the percent over it,
 * and how much of how much, the rate and the time left under it. tugcast
 * reads them from the job's output; nothing the command does has to change.
 *
 * It stands in only where the command reports nothing of its own: a command's
 * own report is what it says it is doing, and wins. With no reading yet it
 * renders nothing. The bar and the words are painted from the store onto
 * their elements, since a reading lands several times a second [L06]; only
 * whether there is one enters React [L02]. At the job's end the store drops
 * the reading, and the band goes with it.
 */
export const BashJobProgress: React.FC<{ toolUseId: string }> = ({ toolUseId }) => {
  const store = useReportStore();
  const shown = useHasJobProgress(toolUseId);
  const [bar, setBar] = React.useState<HTMLSpanElement | null>(null);
  const [band, setBand] = React.useState<HTMLDivElement | null>(null);
  React.useLayoutEffect(() => {
    if (store === null || bar === null || band === null) return;
    const paint = (): void => {
      const reading = store.getJobProgress(toolUseId);
      if (reading === null) return;
      const fraction = jobProgressFraction(reading);
      if (fraction === null) {
        bar.style.removeProperty("--tugx-progress-indicator-value");
        bar.removeAttribute("data-painted");
        bar.removeAttribute("aria-valuenow");
      } else {
        bar.style.setProperty("--tugx-progress-indicator-value", String(fraction));
        bar.setAttribute("data-painted", "");
        bar.setAttribute("aria-valuenow", String(Math.round(fraction * 100)));
      }
      const parts = jobProgressParts(reading);
      for (const el of band.querySelectorAll<HTMLElement>("[data-part]")) {
        el.textContent = parts[el.dataset.part as keyof JobProgressParts];
      }
    };
    paint();
    return store.subscribe(toolUseId, paint);
  }, [store, bar, band, toolUseId]);
  if (!shown) return null;
  return (
    <div ref={setBand} data-slot="bash-job-progress" className="bash-job-progress">
      <div className="bash-job-progress-row">
        <span data-part="title" className="bash-job-progress-title" />
        <span data-part="percent" className="bash-job-progress-percent" />
      </div>
      <TugProgressIndicator
        ref={setBar}
        variant="bar"
        state="running"
        size={6}
        aria-label="Download progress"
        className="bash-job-progress-bar"
      />
      <div className="bash-job-progress-row bash-job-progress-facts">
        <span data-part="amount" />
        <span data-part="rate" />
        <span data-part="left" className="bash-job-progress-left" />
      </div>
    </div>
  );
};

/**
 * Stop the background job this call became, from its own block. It sends the
 * same request the JOBS popover's row does and flips nothing itself: the block
 * settles, and this button leaves, when the wire says the job has ended.
 */
export const BashStopJob: React.FC<{ onStop: () => void }> = ({ onStop }) => (
  <TugIconButton
    data-slot="bash-stop-job"
    icon={<Square strokeWidth={3} />}
    aria-label="Stop background command"
    tooltip="Stop this command"
    role="danger"
    emphasis="filled"
    size="2xs"
    onClick={() => onStop()}
  />
);

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/**
 * Write on a Bash block's root the widest natural width among its figures,
 * read off the figure that has just drawn and its neighbours. The CSS widens
 * the frame by it where the card has room to spare ([L06]).
 */
function tellBlockItsWidestFigure(figure: HTMLElement): void {
  const block = figure.closest<HTMLElement>('[data-slot="bash-tool-block"]');
  const region = figure.parentElement;
  if (block === null || region === null) return;
  let widest = 0;
  for (const child of region.children) {
    if (!(child instanceof HTMLElement)) continue;
    widest = Math.max(widest, Number.parseFloat(child.style.getPropertyValue(FIGURE_NATURAL_WIDTH_PROPERTY)) || 0);
  }
  if (widest === 0) block.style.removeProperty(FIGURE_NATURAL_WIDTH_PROPERTY);
  else block.style.setProperty(FIGURE_NATURAL_WIDTH_PROPERTY, `${widest}px`);
}

export const BashToolBlock: React.FC<ToolBlockProps> = ({
  toolUseId,
  toolName,
  input,
  structuredResult,
  textOutput,
  isError = false,
  durationMs,
  status,
  phase,
  caution,
  session,
  preview = false,
}) => {
  // The hook opens every readable call with an export of its own id; that is
  // the hook's, so the block shows and copies the command without it.
  const bashInput = React.useMemo(() => {
    const raw = narrowBashInput(input);
    return raw.command === undefined ? raw : { ...raw, command: stripCallIdPrefix(raw.command, toolUseId) };
  }, [input, toolUseId]);
  const structured = React.useMemo(
    () => narrowStructured(structuredResult),
    [structuredResult],
  );
  const terminalData = React.useMemo(
    () => composeTerminalData(structured, textOutput, isError),
    [structured, textOutput, isError],
  );
  const bodyData = React.useMemo(
    () => bodyDataWithoutFooter(terminalData),
    [terminalData],
  );

  const commandRef = useAnnotatedElement<HTMLElement>([bashInput.command]);
  // A chart's refs resolve through the transcript's context, as its prose does.
  const chartAnnotation = useAnnotationScope() ?? undefined;

  // A run that named its unit, settled when this call returned. Its panel
  // takes the body, its strip the collapsed band.
  const settledRun = useSettledRun(toolUseId);
  // The background job this call became, if any: a `run_in_background`
  // launch, or a foreground call the harness moved to the background at
  // its `timeout` instead of killing it. Either way the command is still
  // running after the call returned, so the block keeps the live reading
  // a running call has — the in-flight dot, the live band with the run's
  // latest report — until the job's row ends, and only then settles. The
  // header says which it is, so a block whose result reads "moved to the
  // background" is not mistaken for a call that finished.
  const job = useJobForToolUse(session, toolUseId);
  const jobRunning = job?.status === "running";
  const live = status === "streaming" || jobRunning;
  const settled = !preview && !live && settledRun !== null ? settledRun : null;
  const callFailed = isError || status === "error";
  const wallSecs = durationMs !== undefined ? durationMs / 1000 : undefined;

  // The command renders on the header's wrapping command row. While the
  // block is collapsed it clamps to `--tugx-toolheader-clamp-lines` via the
  // header's clamp, which `ToolHeaderDetail` wears (a long heredoc would otherwise
  // fill the whole collapsed header); expanding shows the full command above
  // the output, so nothing is ever lost.
  // `data-tugx-findable` opts the command text into transcript Find. It is
  // header text, so it stays searchable while the block is collapsed;
  // `tool-header-projection` projects it in both states. (The commit-receipt
  // variant replaces the command row entirely, and projects only its name.)
  // The paths inside the command line are annotated in place, so a file a
  // command names opens on a click like a file named anywhere else. The
  // ref scans the rendered `<code>`; the command text is its only input.
  const command = bashInput.command !== undefined ? (
    <ToolHeaderDetail ref={commandRef} data-slot="bash-tool-block-command">
      {bashInput.command}
    </ToolHeaderDetail>
  ) : undefined;

  // On error, the failure rides the notice band so it's readable while
  // collapsed; the full output still renders in the body below (one expand
  // away), so the clamped band never hides detail.
  // A settled run's verdict strip says how it ended, so the error band
  // would only repeat its first line.
  const notice: BlockNotice | undefined =
    settled === null && status === "error" && textOutput !== undefined && textOutput.length > 0
      ? { tone: "error", text: textOutput }
      : undefined;

  // Whether the footer would surface anything visible. The exit code and
  // the `interrupted` reading now live in the header's result summary, so
  // the footer no longer repeats them — it carries only the "(no output)"
  // hint and the duration, the two signals the header doesn't show.
  const noBody =
    (terminalData.stdout?.length ?? 0) === 0 &&
    (terminalData.stderr?.length ?? 0) === 0 &&
    terminalData.charts.length === 0 &&
    status !== "streaming";
  // In preview mode the command has not run — there is no result yet, so
  // the "(no output)" hint would read as a finished, output-less call. Hold
  // it (and the empty body below) so the preview shows only the command.
  const showNoOutputHint =
    !preview &&
    noBody &&
    terminalData.exitCode === 0 &&
    terminalData.interrupted !== true;
  const showDuration = durationMs !== undefined;
  const hasFooterContent = showNoOutputHint || showDuration;
  const footerBadges = hasFooterContent ? (
    <BashFooterBadges
      durationMs={durationMs}
      showNoOutputHint={showNoOutputHint}
    />
  ) : undefined;

  // Body selection. On error, the chrome's error band already shows
  // the failure message (from `textOutput`); rendering a TerminalBlock
  // fed by the same `textOutput` fallback would duplicate the same
  // text. So on error, only render the body when the structured
  // result carries genuinely-distinct stdout / stderr (a process that
  // wrote to its own streams before failing).
  //
  // Diff-routing: when the (already-composed) stdout looks like a
  // unified diff AND the parser yields at least one hunk, render
  // `DiffBlock` instead of `TerminalBlock`. Excluded for streaming
  // (incomplete output may include a stray `@@` marker mid-line) and
  // for the error-with-no-body branch (chrome already shows the
  // failure text). Memoize on the body's stdout so the parse runs
  // once per result, not on every parent re-render.
  const diffHunks = React.useMemo<DiffHunk[] | null>(() => {
    if (status === "streaming") return null;
    return tryParseBashDiff(bodyData.stdout);
  }, [bodyData.stdout, status]);

  // Commit-routing: a successful `git commit` renders the commit receipt
  // (`CommitBlock`) instead of a terminal dump — the same smart-pick idea as
  // diff-routing. Gated on a `ready` status (excludes streaming and the
  // error branch) and on `parseGitCommit` recognizing the `[branch hash]`
  // stdout line, so a failed / dry-run / non-commit command falls through to
  // the normal terminal rendering. The message comes from the command's
  // `-m`, the branch / hash / diffstat from stdout.
  const commit = React.useMemo<CommitData | null>(() => {
    if (status !== "ready") return null;
    const cmd = bashInput.command;
    if (cmd === undefined || !/\bgit\b[\s\S]*\bcommit\b/.test(cmd)) return null;
    return parseGitCommit(cmd, bodyData.stdout ?? "");
  }, [status, bashInput.command, bodyData.stdout]);

  let body: React.ReactNode;
  if (preview) {
    // Preview (permission dialog): the command has not run. Render the
    // header + command only — no body. The result-side surfaces are
    // suppressed because there is no result to show yet.
    body = null;
  } else if (commit !== null) {
    // Git commit receipt — summary + branch/hash badges in the header
    // (see the chrome props below), stat badges + message disclosure here.
    body = <CommitBlock commit={commit} />;
  } else if (status === "streaming") {
    // No body while streaming — the header's lifecycle dot is the
    // in-flight signal ([D02]).
    body = null;
  } else if (
    terminalData.charts.length > 0 &&
    (bodyData.stdout?.length ?? 0) === 0 &&
    (bodyData.stderr?.length ?? 0) === 0
  ) {
    // The stdout was only its charts, which stand outside the body, so an
    // expand would reveal an empty terminal.
    body = null;
  } else if (diffHunks !== null) {
    body = (
      <DiffBlock
        data={{ source: "hunks", hunks: diffHunks }}
        embedded
        className="bash-tool-block-diff"
        componentStatePreservationKey={`${toolUseId}-body`}
      />
    );
  } else {
    body = (
      <TerminalBlock
        data={bodyData}
        embedded
        findable
        className="bash-tool-block-terminal"
        componentStatePreservationKey={`${toolUseId}-body`}
      />
    );
  }
  if (settled !== null && commit === null) {
    body = (
      <div data-slot="bash-report-panel" className="bash-report-panel">
        <ReportPanels
          entry={settled}
          state="finished"
          nowMs={0}
          callFailed={callFailed}
          {...(wallSecs !== undefined ? { wallSecs } : {})}
          output={body}
          foldKey={`${toolUseId}-run-folds`}
          laneKey={toolUseId}
        />
      </div>
    );
  }
  // The charts the stdout carried, one `ChartBlock` each beneath the body,
  // in stdout order, on screen whether or not the block is collapsed: a
  // chart is the answer the command was run for. Not in preview (the command
  // has not run) and not while streaming (the body is withheld too); a
  // tool's stdout may carry a drawing, so the door takes any layer. Each root
  // is a Find unit, which the index projects after the terminal's.
  const charts =
    !preview && status !== "streaming" && commit === null && terminalData.charts.length > 0 ? (
      <div data-slot="bash-tool-block-charts" className="bash-tool-block-charts">
        {terminalData.charts.map((source, i) => (
          <ChartBlock
            key={i}
            source={source}
            layers="any"
            findable
            annotation={chartAnnotation}
            onDrawn={tellBlockItsWidestFigure}
          />
        ))}
        {terminalData.chartsDropped > 0 ? (
          <span data-slot="bash-tool-block-charts-dropped" className="bash-tool-block-charts-dropped">
            {terminalData.chartsDropped} more chart{terminalData.chartsDropped === 1 ? "" : "s"} not shown
          </span>
        ) : null}
      </div>
    ) : null;

  // Header one-line result: only `interrupted`. No exit-code badge — the
  // Anthropic Bash result carries `is_error`, not the real shell exit code,
  // so any number we'd show is a synthesized placeholder (always "1"). The
  // real code lives in the error output (e.g. "Exit code 2"), now surfaced in
  // the collapse-visible notice band, so a fabricated "exit 1" in the header
  // would directly contradict it. On failure the lifecycle dot carries the
  // danger color and the notice carries the detail; on success the result is
  // implicit (no "exit 0" noise).
  const resultSummary: ToolResultSummary | undefined =
    terminalData.interrupted === true
      ? { kind: "text", text: "interrupted" }
      : job !== undefined
        ? { kind: "text", text: jobRunning ? "in background" : `${job.status} in background` }
        : undefined;

  // Commit receipt reshapes the chrome: the "Git Commit" name + the
  // summary/branch/hash header line (CommitHeaderTarget) replace the raw
  // command row, and the body's stat badges carry the result, so the
  // exit-summary and footer are suppressed. This is the `receipt` block
  // variant — it reads the tool defaults today (no receipt-specific emphasis
  // authored yet); the `[data-variant="receipt"]` scope is where any accent
  // treatment would land without touching this wrapper.
  if (commit !== null) {
    return (
      <BlockChrome
        rootSlot="bash-tool-block"
        variant="receipt"
        toolName="Git Commit"
        identity={<CommitHeaderTarget commit={commit} />}
        status={status}
        phase={phase}
        caution={caution}
        copyText={`${commit.hash} ${commit.summary}`}
      >
        {body}
      </BlockChrome>
    );
  }

  // The band under the header: the running report while the call is live,
  // the settled run's strip once it returns.
  const band: React.ReactNode =
    live && !preview ? (
      <>
        <BashLiveBand toolUseId={toolUseId} />
        <ToolLiveOutput toolUseId={toolUseId} />
      </>
    ) : settled !== null ? (
      <div data-slot="bash-report-strip" className="bash-report-strip">
        <ReportStrips
          entry={settled}
          callFailed={callFailed}
          {...(wallSecs !== undefined ? { wallSecs } : {})}
          foldKey={`${toolUseId}-strip-folds`}
          laneKey={toolUseId}
        />
      </div>
    ) : null;

  return (
    <BlockChrome
      rootSlot="bash-tool-block"
      toolName={toolName}
      command={command}
      resultSummary={resultSummary}
      status={status}
      phase={jobRunning ? "in_flight" : phase}
      caution={caution}
      notice={notice}
      liveBand={
        // One crossing box holds the band from live to settled, so the call's
        // return crosses whatever height the band gives up rather than
        // cutting it out from under a transcript that follows the bottom.
        band !== null ? (
          <BlockHeightCrossing crossKey={live && !preview ? "live" : "settled"} data-slot="bash-band-crossing">
            {band}
          </BlockHeightCrossing>
        ) : undefined
      }
      headerActionsLeading={
        jobRunning && !preview && session !== undefined ? (
          <BashStopJob onStop={() => session.stopJob(job.jobId)} />
        ) : undefined
      }
      footerBadges={footerBadges}
      figures={charts}
    >
      {body}
    </BlockChrome>
  );
};

// ---------------------------------------------------------------------------
// Footer badges — bash-specific, painted from --tugx-term-* tokens
// the body kind already declares (no new --tugx-block-bash-*
// vocabulary needed; the wrapper rides the body's color tokens).
// ---------------------------------------------------------------------------

interface BashFooterBadgesProps {
  durationMs?: number;
  showNoOutputHint: boolean;
}

/**
 * Compose the footer badge row. Two signals can land here:
 *
 *   1. `(no output)` hint — the command succeeded with no stdout /
 *      stderr. Surfaced so the row doesn't read as "missing data"
 *      when the command had nothing to print (e.g. `cd /tmp`).
 *   2. `durationMs` — appended on the right when known.
 *
 * The exit code and the `interrupted` reading are NOT footer signals —
 * the header's result summary already shows them, so repeating them here
 * is redundant (and the "exit N" badge in particular read as a second,
 * tiny duplicate at the bottom of the block).
 *
 * The caller (`BashToolBlock`) is expected to pass `undefined` for
 * `footerBadges` when neither of these would render — that hides the
 * footer chrome entirely so successful runs with output don't paint
 * an empty bar.
 */
const BashFooterBadges: React.FC<BashFooterBadgesProps> = ({
  durationMs,
  showNoOutputHint,
}) => {
  const elements: React.ReactNode[] = [];
  if (showNoOutputHint) {
    elements.push(
      <span
        key="no-output"
        data-slot="bash-tool-block-no-output"
        className="bash-tool-block-no-output"
      >
        (no output)
      </span>,
    );
  }
  if (durationMs !== undefined) {
    elements.push(
      <span
        key="duration"
        data-slot="bash-tool-block-duration"
        className="bash-tool-block-duration"
      >
        {formatBashDuration(durationMs)}
      </span>,
    );
  }
  if (elements.length === 0) return null;
  return <>{elements}</>;
};

/** Compact duration formatter — mirrors `TerminalBlock`'s
 *  `formatDuration` semantics but inlined here so the footer doesn't
 *  cross-import a sibling body's implementation detail. */
export function formatBashDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

