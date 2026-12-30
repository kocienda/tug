/**
 * transcript-search-index — the query-independent store→text index behind the
 * Session card's Find route.
 *
 * The transcript is a virtualized list: almost every row is unmounted at any
 * moment (`OVERSCAN_COUNT = 3`), so a whole-transcript match count cannot come
 * from the DOM. This module projects **every** data-source row to an ordered
 * list of **search segments**, keyed to the row's flat index, so
 * `transcript-search.searchSegments` can count and order matches over the
 * entire transcript regardless of what is mounted. Painting (a separate
 * concern) then resolves DOM Ranges only for the handful of mounted rows.
 *
 * **"Entire" means the loaded window.** The data source's rows are the store's
 * transcript, which holds the most recent `TRANSCRIPT_TURN_CAP` context turns
 * of a long session and reaches older ones through load previous. Find covers
 * what is loaded; a turn the cap evicted, or one never paged in, is not
 * searched until it is loaded again.
 *
 * **Units mirror the DOM's `data-tugx-findable` containers.** Each projected
 * part corresponds 1:1, in DOM order, with one marked container in the row's
 * rendered cell (`transcript-find-highlighter.ts` walks exactly those). A
 * query is searched per unit on BOTH sides, so a match can never span two
 * containers, and a match is an ADDRESS — a row, a unit, and a character
 * range within it ([P02]) — which the painter resolves rather than re-finds.
 *
 * **What this file writes down is an estimate, and the DOM is the fact**
 * ([P03]). Almost every row is unmounted, so the projection is the only
 * answer there is for most of the transcript; but for a row that IS mounted
 * the painter compares this text against the live container's text before it
 * paints, and where the two disagree the DOM's text is handed back to the
 * engine, which re-searches that row at once. So a projection that is
 * slightly wrong costs a correction rather than a mis-highlight — and
 * `at0602` still fails on every disagreement, because a correction is a
 * defect that happened to be caught.
 *
 * Adding a searchable kind is therefore a three-sided checklist: mark the
 * container, project the same text here in the same order, and add a row
 * carrying that kind to `tests/app-test/find-fidelity-fixture.ts`, which is
 * what `at0602` sweeps.
 *
 * **Assistant text and expanded thinking are tugcast's.** tugcast renders
 * those Messages and keeps their rendered text, so they project as remote
 * units: the find engine asks tugcast for their matches and texts, and this
 * module projects nothing for them up front. Each carries a `project`
 * fallback for a unit tugcast cannot answer.
 *
 * **Fidelity via the shared parse cache.** The other markdown-rendered kinds
 * (user bodies, scheduled wake notes), and the remote units' fallback, are
 * reduced to rendered text by reading through `ensureParsed` — the fallback
 * with the same scope (`codeSessionStore.streamingDocument`) and identity
 * (`turn.${turnKey}.message.${messageKey}.text`) the renderer uses; for
 * static kinds the cache entry is index-owned (first build parses, repeat
 * builds hit). The block HTML is reduced to text with a scratch DOM element
 * (entities decoded), which is why the fidelity check is an app-test, not a
 * pure unit test.
 *
 * The index does **not** depend on the query — only the transcript snapshot
 * and expansion state. Callers rebuild it on those changes and re-run the
 * search over the result on query/options changes.
 *
 * Scope: `user` bodies, `assistant_text`, `assistant_thinking`, rendered
 * `system_note`s (compact divider label, scheduled wake chip). A
 * `system_note` with `source: "other"` has no renderer, so it projects
 * nothing — the index never counts invisible text. Every top-level tool
 * call contributes its HEADER (`toolHeaderParts` — the name and the target)
 * in both collapse states, because the header is on screen in both; a
 * collapsed block's BODY is unmounted by `BlockChrome` and projects
 * nothing, while the charts a Bash call drew stand outside the collapse and
 * project in both. Shell exchanges follow the same split: the header command
 * always, the output only while expanded. Embedded-editor content joins as
 * `editor` segments.
 *
 * **Only what is on screen is counted.** A collapsed thinking block keeps
 * its prose MOUNTED but clipped, so the rule cannot be "is it in the DOM?"
 * — it projects its one-line preview while collapsed and its full prose
 * while expanded, and the DOM marks whichever of the two is hidden with
 * `data-tugx-find-hidden` so the painter skips it. Find never reports a
 * match the reader cannot see.
 *
 * @module components/tugways/cards/transcript-search-index
 */

import { ensureParsed } from "@/lib/markdown/parse-cache";
import { mathStrippedText } from "@/lib/markdown/block-transformers/inline-math-walker";
import { chartFindText } from "@/lib/chart/chart-find-text";
import { placeholderLayers } from "@/lib/markdown/enhance-chart";
import { applyCarriageReturns } from "@/lib/ansi/carriage-return";
import { stripAnsi } from "@/lib/ansi/strip-ansi";
import type { RowSegment } from "@/lib/transcript-search";
import { TUG_ATOM_CHAR } from "@/lib/tug-atom-img";
import { RETAINED_LINE_CAP } from "@/lib/terminal-line-cap";
import { parseGitCommit } from "@/lib/git-commit-parse";
import { refsFindablePaths } from "@/components/tugways/cards/refs-result-view";
import {
  extractTextOutput,
  renderedToolBlock,
  isTugCorrectedCall,
} from "@/components/tugways/cards/session-assistant-renderer-dispatch";
import { toolHeaderParts, toolWellParts } from "@/components/tugways/cards/blocks/tool-header-projection";
import { readWheelRow, wheelTurnFindUnits } from "@/lib/wheel-turn";
import {
  computePreview,
  thinkingCollapseKey,
  THINKING_LABEL,
} from "@/components/tugways/chrome/session-thinking-block";
import {
  BashToolBlock,
  composeTerminalData,
  narrowStructured as narrowBashStructured,
  tryParseBashDiff,
} from "@/components/tugways/cards/blocks/bash-tool-block";
import {
  DefaultToolBlock,
  pickOutputBody,
} from "@/components/tugways/cards/blocks/default-tool-block";
import { ReadToolBlock } from "@/components/tugways/cards/blocks/read-tool-block";
import { collapseDefaultForMessage } from "@/components/tugways/cards/blocks/tool-collapse-defaults";
import { resolveCommandBlockSearchParts } from "@/components/tugways/cards/session-command-block-registry";
import {
  RELOCATION_BOUNDARY_EVENT,
  STAGE_BOUNDARY_EVENT,
  stageBoundaryParts,
} from "@/lib/code-session-store/stages";
import { ROW_CLOSED_BY_DEFAULT } from "@/components/tugways/blocks/transcript-row-context";
import type { MadeGoodMarks } from "@/components/tugways/blocks/made-good-mark";
import { type CheckRecords, redsMadeGood, rowTitle, workLeftChecks } from "@/components/tugways/cards/reds-made-good";
import { type GroupedRow, type HeadedRow, turnRows } from "@/components/tugways/cards/transcript-turn-rows";
import { workedRow, workedTitle } from "@/components/tugways/cards/transcript-worked";
import { basename } from "@/lib/display-path";
import { turnChecks } from "@/lib/transcript-rows/checks";
import { recordsLine, ROW_NAMES, rowFiles, WORKED_NAME } from "@/lib/transcript-rows/head-text";
import { TRANSCRIPT_VIEW_OFF, type TranscriptView } from "@/lib/transcript-view-store";
import type { WorkSummaries } from "@/lib/transcript-rows/work-summary";
import type { ToolBlockExpansionState } from "@/components/tugways/blocks/expansion-state";
import type { ToolUseMessage } from "@/lib/code-session-store/types";
import type { PropertyStore } from "@/lib/property-store";
import type {
  SessionRowDescriptor,
  SessionTranscriptDataSource,
} from "@/lib/session-transcript-data-source";

/** A row's message slice, from a committed turn or the in-flight turn. */
type RowMessages = NonNullable<SessionRowDescriptor["turn"]>["messages"];

// Reused scratch element for HTML→text reduction (entities decoded, tags
// dropped). Created lazily so importing this module never touches the DOM —
// the DOM-free row kinds (compact notes, unrendered notes) never reach it, so
// a pure unit test over those rows stays DOM-free.
let htmlScratch: HTMLDivElement | null = null;

function htmlToText(html: string): string {
  if (typeof document === "undefined") return html;
  if (htmlScratch === null) htmlScratch = document.createElement("div");
  htmlScratch.innerHTML = html;
  // Drop FENCED math: the parse-time `.tugx-katex` placeholder carries the
  // LaTeX source as text (e.g. `\varepsilon_0`). The painter skips the rendered
  // `.tugx-katex` in the DOM, so excluding it here keeps them aligned.
  for (const el of htmlScratch.querySelectorAll(".tugx-katex")) el.remove();
  // A chart: the parse-time `.tugx-chart` placeholder carries the fence's
  // spec as text, which the page never shows. What it shows, once rendered,
  // is the table alternative — a diagram's keyed table, read through the
  // door its placeholder names — and the engine's `find_text` is that table's
  // text in DOM order (or the source itself for a spec the validator
  // refuses, which is what its error surface shows). Before the engine has
  // loaded the projection is "" and the load is started; the painter heals
  // a mounted row from its DOM text ([P03]) once the chart is on screen.
  for (const el of htmlScratch.querySelectorAll(".tugx-chart")) {
    el.replaceWith(document.createTextNode(chartFindText(el.textContent ?? "", placeholderLayers(el))));
  }
  // Drop UNFENCED `$…$` / `$$…$$` math, which cmark leaves as literal text —
  // but only where the renderer's own walk would promote it, which is a
  // question about text-node boundaries rather than about the block's text.
  // `mathStrippedText` is that walk's mirror; see its docblock.
  return mathStrippedText(htmlScratch);
}

/**
 * Reduce markdown source to its rendered text via the shared parse cache.
 * Atom placeholders (`U+FFFC`) are removed from the result: the rendered DOM
 * replaces each with a chip host whose SVG label the painter excludes
 * (`.tug-atom-chip-host`), so the aligned projection is "no text there".
 *
 * **The blocks are joined with nothing** ([P03]). `renderIncremental` gives
 * each parsed block its own `.tugx-md-block` wrapper and sets that wrapper's
 * `innerHTML` to `block.html` verbatim, appending the wrappers into one
 * container with no separator — so the container's text is the concatenation
 * of each block's own rendered text and nothing else. Whatever separation
 * the reader sees between blocks is already inside `block.html` (cmark ends
 * a block-level element with a newline, which survives as a text node), so a
 * join character here would be a separator the DOM does not hold: it shifted
 * every offset after the first block boundary by one, which is the whole of
 * the `at0602` markdown divergence.
 */
function markdownToText(
  streamingStore: PropertyStore,
  identity: string,
  text: string,
): string {
  if (text === "") return "";
  const blocks = ensureParsed(streamingStore, identity, text);
  return blocks
    .map((b) => htmlToText(b.html))
    .join("")
    .split(TUG_ATOM_CHAR)
    .join("");
}

/**
 * A blank terminal line, as the DOM holds it. `buildLineElement` renders an
 * empty line as `&nbsp;` so it keeps its line box instead of collapsing, and
 * that non-breaking space is a real text node the painter's walk reaches — so
 * the projection holds it too.
 */
const TERMINAL_BLANK_LINE = " ";

/**
 * Terminal output as the DOM renders it: stdout lines, then stderr lines
 * (`renderTerminal`'s stream order), ANSI-stripped.
 *
 * Three things here are the DOM's rules rather than this module's, and every
 * one of them was a divergence before it was mirrored ([P03]):
 *
 *  - **Lines are joined with nothing.** `renderTerminal` gives each line its
 *    own `div.tugx-term-line` and the line break is that structure rather
 *    than a character, so `.tugx-term-content`'s text runs the lines
 *    together. A `"\n"` here is a separator the DOM does not hold, and every
 *    offset past the first line boundary would be wrong by one per line. The
 *    honest cost is a query that can match across a line boundary the reader
 *    sees as two lines; the alternative — one findable unit per line — is not
 *    open, because a terminal's internal fold is uncontrolled React state
 *    this index cannot observe, so the unit COUNT would disagree on every
 *    folded terminal.
 *  - **A blank line is a `&nbsp;`**, not nothing.
 *  - **The retention cap keeps the LAST lines**, which is the end
 *    `renderTerminal` keeps; taking the first counted text that scrolling to
 *    the bottom of a long terminal can never reveal.
 *
 * A stream's trailing empty line (from a `\n`-terminated stream) is dropped,
 * exactly as `parseTerminalLines` drops it.
 */
function terminalText(stdout: string, stderr: string): string {
  const lines: string[] = [];
  const pushStream = (raw: string): void => {
    const parts = stripAnsi(raw).split("\n");
    if (parts.length > 0 && parts[parts.length - 1] === "") parts.pop();
    lines.push(...parts);
  };
  if (stdout !== "") pushStream(stdout);
  if (stderr !== "") pushStream(stderr);
  const retained =
    lines.length > RETAINED_LINE_CAP ? lines.slice(-RETAINED_LINE_CAP) : lines;
  return retained
    .map((line) => (line === "" ? TERMINAL_BLANK_LINE : line))
    .join("");
}

/**
 * A Bash call's segments, split by what the collapse does to them: `body` is
 * unmounted while the block is collapsed, and `charts` stand outside the
 * collapse, so they count in both states. A commit receipt carries neither,
 * because `CommitBlock` is unmarked and the block draws no chart beside it.
 */
function bashSegments(
  message: ToolUseMessage,
  toolUseId: string,
): { body: RowSegment[]; charts: RowSegment[] } {
  const input = message.input as Record<string, unknown> | null;
  const command =
    input !== null && typeof input === "object" && typeof input.command === "string"
      ? input.command
      : undefined;
  const structured = narrowBashStructured(message.structuredResult);
  const textOutput = extractTextOutput(message.result);
  const isError = message.status === "error";
  const terminal = composeTerminalData(structured, textOutput, isError);
  // Commit receipt: the body is `CommitBlock`, which is unmarked.
  if (
    message.status === "done" &&
    command !== undefined &&
    /\bgit\b[\s\S]*\bcommit\b/.test(command) &&
    parseGitCommit(command, terminal.stdout ?? "") !== null
  ) {
    return { body: [], charts: [] };
  }
  // Streaming has no body; a diff-routed body renders `DiffBlock`
  // (unmarked). Otherwise the body is the marked terminal — keyed so
  // navigation can open its internal fold.
  if (message.status === "pending") return { body: [], charts: [] };
  const body: RowSegment[] = [];
  if (tryParseBashDiff(terminal.stdout) === null) {
    const text = terminalText(terminal.stdout ?? "", terminal.stderr ?? "");
    if (text !== "") body.push({ kind: "dom", text, key: toolUseId });
  }
  // One unit per `TUG-CHART:` line the composer stripped from stdout — each a
  // `ChartBlock` marked findable, whose text is the chart's table, in the
  // order the lines came.
  const charts: RowSegment[] = terminal.charts.map((source) => ({
    kind: "dom",
    text: chartFindText(source, "any"),
  }));
  return { body, charts };
}

/**
 * Search segments of one EXPANDED tool call's BODY, mirroring what its
 * wrapper marks `data-tugx-findable` below the header (plus `editor`
 * segments for embedded editors). The header is projected separately by
 * `toolHeaderParts` and is not gated on expansion.
 *
 *  - **Bash** (`BashToolBlock`): the terminal body's stdout-then-stderr
 *    text. The wrapper's smart-pick routing is mirrored via the SAME
 *    exported helpers it uses: a streaming call has no body and a
 *    diff-routed body renders `DiffBlock`, which is out of scope. The
 *    `TUG-CHART:` lines are not here: `bashSegments` carries them apart,
 *    because they are on screen in both collapse states.
 *  - **Default-routed tools** (`DefaultToolBlock`): the markdown text
 *    result (`pickOutputBody`'s `markdown` branch) on a `done` call. The
 *    JSON input tree is fold-dependent and stays unsearchable.
 *  - **Read** (`ReadToolBlock`): the file content as an `editor` segment.
 *  - Everything else (bespoke wrappers, hidden tools) contributes nothing.
 */
function toolUseSegments(
  message: ToolUseMessage,
  toolUseId: string,
  streamingStore: PropertyStore,
): RowSegment[] {
  // The factory the transcript will actually mount — drift routes a
  // registered wrapper to `DefaultToolBlock`, so asking the registry by
  // name alone would project a body the DOM never renders.
  const factory = renderedToolBlock(message);
  if (factory === ReadToolBlock) {
    // The Read body is an embedded CodeMirror editor over
    // `structured_result.file.content` — the SAME bytes `composeFileData`
    // feeds `FileBlock`. CM6 virtualizes its DOM, so this is an `editor`
    // segment: counted here, painted/navigated by the editor's own search.
    const structured = message.structuredResult as
      | { file?: { content?: unknown } }
      | null;
    const content =
      structured !== null &&
      typeof structured === "object" &&
      structured.file !== undefined &&
      typeof structured.file.content === "string"
        ? structured.file.content
        : undefined;
    if (content === undefined || content === "") return [];
    return [{ kind: "editor", key: toolUseId, text: content }];
  }
  if (factory === BashToolBlock) {
    return bashSegments(message, toolUseId).body;
  }
  if (factory === DefaultToolBlock && message.status === "done") {
    const output = pickOutputBody(
      message.structuredResult,
      extractTextOutput(message.result),
    );
    if (output.kind === "markdown" && output.text !== "") {
      const identity = `tool.${toolUseId}.result`;
      const projected = markdownToText(streamingStore, identity, output.text);
      return projected === "" ? [] : [{ kind: "dom", text: projected }];
    }
  }
  return [];
}

/**
 * Search segments contributed by one message, in the same order the renderer
 * mounts that message's marked containers (searchable kinds only).
 */
function messageSegments(
  message: RowMessages[number],
  turnKey: string,
  streamingStore: PropertyStore,
  expansion: ToolBlockExpansionState,
  describeCommands: DescribedCommands,
  marks: MadeGoodMarks,
): RowSegment[] {
  switch (message.kind) {
    case "user_message":
      // Rendered by the user row, not the assistant body — projected there.
      return [];
    case "assistant_text": {
      // Renders through `TugMarkdownBlock` subscribed to the SAME streaming
      // path the reducer writes, so this identity hits the renderer-warmed
      // parse cache. Read the live store value first — the in-flight text
      // can be ahead of the committed Message.
      const path = `turn.${turnKey}.message.${message.messageKey}.text`;
      const live = streamingStore.get(path);
      const text = typeof live === "string" ? live : message.text;
      if (text === "") return [];
      return [remoteSegment(message.messageKey, text, () => markdownToText(streamingStore, path, text))];
    }
    case "assistant_thinking": {
      // `SessionThinkingBlock` — the note variant. Its label is always on
      // screen; its prose is not. Unlike a tool block the collapsed body
      // stays MOUNTED (a height animation needs it) but clipped, so the
      // fold decides WHICH text is visible rather than whether any is: the
      // one-line preview while collapsed, the full prose while expanded.
      // The DOM marks the other one `data-tugx-find-hidden`, so this
      // projection and the painter agree.
      const path = `turn.${turnKey}.message.${message.messageKey}.text`;
      const live = streamingStore.get(path);
      const text = typeof live === "string" ? live : message.text;
      // An empty thinking block is `display: none` — no chrome, no label.
      if (text === "") return [];
      const segments: RowSegment[] = [{ kind: "dom", text: THINKING_LABEL }];
      // The transcript always mounts thinking in streaming mode (it threads
      // the streaming store for both live and replayed rows), so the
      // default is expanded — the same value the component resolves with.
      const collapsed = expansion.resolve(thinkingCollapseKey(path), false);
      if (!collapsed) {
        segments.push(remoteSegment(message.messageKey, text, () => markdownToText(streamingStore, path, text)));
        return segments;
      }
      const preview = computePreview(text);
      if (preview !== "") segments.push({ kind: "dom", text: preview });
      return segments;
    }
    case "system_note": {
      if (message.source === "compact") {
        // `SessionCompactionEntry` splits the note on " · ": the label is the
        // boundary's (marked) event span, the token count rides the trailing
        // result summary, which is not searchable. The recap body is unmarked,
        // so it projects nothing in either collapse state.
        const [label] = message.text.split(" · ");
        return label === undefined || label === ""
          ? []
          : [{ kind: "dom", text: label }];
      }
      if (message.source === "scheduled" || message.source === "notice") {
        // The wake-trigger chip and the notice row both render through
        // `TugMarkdownBlock` in static mode; the cache identity here is
        // index-owned (the static renderer parses via `renderIncremental`,
        // not the cache).
        const identity = `turn.${turnKey}.message.${message.messageKey}.note`;
        const projected = markdownToText(streamingStore, identity, message.text);
        return projected === "" ? [] : [{ kind: "dom", text: projected }];
      }
      if (message.source === "arc") {
        // The arc quiet line renders its sentence verbatim in a marked
        // span — no markdown pass, so the projection is the text itself.
        return message.text === "" ? [] : [{ kind: "dom", text: message.text }];
      }
      if (message.source === "relocation") {
        // The directory-change boundary projects its marked event, as a stage
        // boundary does; the directories in its detail are not marked.
        return [{ kind: "dom", text: RELOCATION_BOUNDARY_EVENT }];
      }
      if (message.source === "stage") {
        // The stage boundary's event is a marked container, so it projects —
        // one unit, one part. Its detail (the document) and its model badge
        // are not marked and so are not searchable, which is why neither
        // appears here. The event is composed from the note's own facts by
        // the same function the renderer calls, so the two readings cannot
        // drift; a note that arrived without facts reads the bare floor.
        return [
          {
            kind: "dom",
            text:
              message.stageFacts === undefined
                ? STAGE_BOUNDARY_EVENT
                : stageBoundaryParts(message.stageFacts).event,
          },
        ];
      }
      // `source: "other"` has no marked container — invisible or unmarked
      // text is not searchable.
      return [];
    }
    case "tool_use": {
      // Subagent children render inside their parent Agent block (out of
      // scope). A top-level call's HEADER is on screen in both collapse
      // states — it is the whole block when collapsed — so it projects
      // unconditionally, and so do a Bash call's made-good mark, which stands
      // above the body, and its charts, which stand beneath it, both outside
      // the collapse; only the body, which `BlockChrome` unmounts while
      // collapsed, is expansion-gated.
      if (message.parentToolUseId !== undefined) return [];
      const segments: RowSegment[] = domSegments(toolHeaderParts(message, describeCommands.on, describeCommands.written));
      // An open well stands directly under the header, in both collapse
      // states; a closed one is not mounted.
      if (expansion.isWellOpen(message.toolUseId)) {
        segments.push(...domSegments(toolWellParts(message)));
      }
      const isBash = renderedToolBlock(message) === BashToolBlock;
      if (isBash) segments.push(...markSegments([message], marks));
      const collapsed = expansion.resolve(
        message.toolUseId,
        collapseDefaultForMessage(message),
      );
      if (!collapsed) {
        segments.push(
          ...toolUseSegments(message, message.toolUseId, streamingStore),
        );
      }
      if (isBash) {
        segments.push(...bashSegments(message, message.toolUseId).charts);
      }
      return segments;
    }
    default:
      // shell_exchange never appears in an assistant slice.
      return [];
  }
}

/** Project a user body (markdown-rendered, chips removed). */
function userBodyParts(
  text: string,
  turnKey: string,
  messageKey: string,
  streamingStore: PropertyStore,
): string[] {
  // The renderer paints the body verbatim, so the projection reads the wire
  // text verbatim too — the two must agree or a hit's offsets miss.
  const displayed = text;
  if (displayed === "") return [];
  // Index-owned cache identity — the user body renders via
  // `AtomMarkdownBody` → `TugMarkdownBlock` static mode, which does not
  // populate the shared cache.
  const identity = `turn.${turnKey}.message.${messageKey}.userbody`;
  const projected = markdownToText(streamingStore, identity, displayed);
  return projected === "" ? [] : [projected];
}

/**
 * Project one shell exchange as its two search units — the header command,
 * then the ANSI-stripped output capped at `RETAINED_LINE_CAP` lines (the
 * DOM's `TerminalBlock` retains at most that many, so the projection never
 * counts text no amount of unfolding can reveal). The command rides the
 * header and stays on screen when the exchange is collapsed, so it projects
 * either way; only the output — unmounted with the body — is gated. Shell
 * rows default expanded.
 *
 * A row a BESPOKE command block claims (a `/commit` or `/arc-join` receipt)
 * renders none of that: it parses the output and shows its own arrangement
 * of it. Those rows project what their registration declares — the same text
 * their renderer marks findable — because projecting the raw output would
 * count matches no painter could ever reach.
 */
function shellSegments(
  descriptor: SessionRowDescriptor,
  expansion: ToolBlockExpansionState,
): RowSegment[] {
  const message = descriptor.turn?.messages[0];
  if (message === undefined || message.kind !== "shell_exchange") return [];
  // A bespoke block may fold part of what it parsed (the join boundary folds
  // its whole receipt), so it is handed the row's fold state and projects only
  // what is mounted. The default is `true` where the generic block's is
  // `false`, because the two disagree about what an untouched row shows: a
  // shell exchange defaults expanded, and a boundary defaults folded. Same
  // key, different default, so the two resolves cannot be shared.
  const claimed = resolveCommandBlockSearchParts(
    message,
    expansion.resolve(message.exchangeId, true),
  );
  if (claimed !== null) return domSegments(claimed);
  const segments: RowSegment[] = [];
  if (message.command !== "") {
    segments.push({ kind: "dom", text: message.command });
  }
  if (expansion.resolve(message.exchangeId, false)) return segments;
  if (message.output !== "") {
    // The row's `TerminalBlock` is fed the output with its carriage returns
    // applied (`deriveShellExchangeView`), so the projection is that same
    // terminal's.
    const visible = terminalText(applyCarriageReturns(message.output), "");
    if (visible !== "") {
      // Keyed: the terminal's internal fold can hide the tail of this unit;
      // navigation unfolds it through the card's FindTargetRegistry.
      segments.push({ kind: "dom", text: visible, key: message.exchangeId });
    }
  }
  return segments;
}

/**
 * Project one refs run as its search units ([P03]): the command that ran it,
 * then — while the block is expanded — the file path of each row the block
 * renders. Both sides are marked `data-tugx-findable`: the command rides the
 * block header, the paths are the body kinds' own path elements, opted in by
 * the refs block's `findable`.
 *
 * The command projects in both collapse states because it rides the header
 * and stays on screen; the paths are unmounted with the body, so they are
 * gated exactly as a shell exchange's output is. Refs rows default expanded.
 *
 * Matched LINES are deliberately not projected. Which match rows exist
 * depends on `SearchResultBlock`'s per-file collapse set — React state this
 * index cannot observe — so projecting them would desync the count from the
 * paint the first time a user folds a file.
 */
function refsSegments(
  descriptor: SessionRowDescriptor,
  expansion: ToolBlockExpansionState,
): RowSegment[] {
  const message = descriptor.turn?.messages[0];
  if (message === undefined || message.kind !== "refs_result") return [];
  const segments: RowSegment[] = [];
  if (message.command !== "") {
    segments.push({ kind: "dom", text: message.command });
  }
  if (expansion.resolve(message.runId, false)) return segments;
  for (const path of refsFindablePaths(message)) {
    segments.push({ kind: "dom", text: path });
  }
  return segments;
}

/**
 * A Message tugcast answers find for. Its text is a placeholder until the
 * find engine fills it from tugcast's answer, or from `project` when tugcast
 * has none.
 */
function remoteSegment(unit: string, source: string, project: () => string): RowSegment {
  return { kind: "dom", text: "", remote: { unit, source, project }, pending: true };
}

/** Wrap plain-text parts as `dom` segments. */
function domSegments(parts: string[]): RowSegment[] {
  return parts.map((text) => ({ kind: "dom" as const, text }));
}

/**
 * What decides which text a Bash header shows: the Describe Commands switch,
 * and the lines a side model wrote for calls that had no description of
 * their own, by call.
 */
export interface DescribedCommands {
  on: boolean;
  written: Readonly<Record<string, string>>;
  /** The lines written for whole stretches of work, which a row's head shows. */
  summaries: WorkSummaries;
}

const COMMANDS_NOT_DESCRIBED: DescribedCommands = { on: false, written: {}, summaries: {} };

/**
 * A grouped row's head, in DOM order: its name, its line, and, open, the
 * files of an edit row. Its counts are unmarked, as every header's are, and
 * so is a reading row's list of paths. A stretch of work records has its line
 * alone.
 */
function rowHeadParts(
  row: HeadedRow,
  open: boolean,
  written: DescribedCommands["written"],
  lineOf: (row: GroupedRow) => string | undefined,
): string[] {
  if (row.kind === "records") {
    const words = recordsLine(row.calls, written);
    return words === "" ? [] : [words];
  }
  const line = lineOf(row);
  return [
    ROW_NAMES[row.kind],
    ...(line === undefined ? [] : [line]),
    ...(open && row.kind === "edit" ? rowFiles(row.calls).map((file) => basename(file.path)) : []),
  ];
}

const NO_RECORDS: CheckRecords = { reports: { get: () => null, getSettled: () => null }, jobs: [] };

/** The marks on `calls`, in order: a `MadeGoodMark` is one unit. */
function markSegments(calls: readonly ToolUseMessage[], marks: MadeGoodMarks): RowSegment[] {
  return domSegments(calls.map((call) => marks.get(call.toolUseId)).filter((words) => words !== undefined));
}

/** Ordered search segments of one transcript row. */
function rowSegments(
  descriptor: SessionRowDescriptor,
  streamingStore: PropertyStore,
  expansion: ToolBlockExpansionState,
  describeCommands: DescribedCommands,
  view: TranscriptView,
  records: CheckRecords | null,
): RowSegment[] {
  if (descriptor.kind === "ghost" || descriptor.kind === "held") return [];
  if (descriptor.kind === "shell") {
    return shellSegments(descriptor, expansion);
  }
  if (descriptor.kind === "refs") {
    return refsSegments(descriptor, expansion);
  }
  if (descriptor.kind === "user") {
    const message = descriptor.userMessage;
    if (message === undefined) return [];
    // A stage prompt that reads whole, whoever sent it, is drawn as
    // `SessionWheelTurn`, whose marked containers are these units; the row
    // asks the same `readWheelRow`.
    const wheelTurn = readWheelRow(message);
    if (wheelTurn !== null) return domSegments(wheelTurnFindUnits(wheelTurn));
    return domSegments(
      userBodyParts(
        message.text,
        descriptor.turnKey,
        message.messageKey,
        streamingStore,
      ),
    );
  }
  const messages: RowMessages | undefined =
    descriptor.turn?.messages ?? descriptor.activeTurn?.messages;
  if (
    messages === undefined ||
    descriptor.messageStart === undefined ||
    descriptor.messageEnd === undefined
  ) {
    return [];
  }
  const segments: RowSegment[] = [];
  const slice = messages.slice(descriptor.messageStart, descriptor.messageEnd);
  const rows = turnRows(slice, view, descriptor.turnKey, streamingStore, descriptor.turn !== undefined);
  const { turn } = descriptor;
  const interrupted = turn !== undefined && turn.turnEndReason !== "complete";
  const marks: MadeGoodMarks =
    view.reds_made_good && records !== null ? redsMadeGood(messages, records, interrupted) : new Map();
  const work =
    view.fold_finished && descriptor.workFolded === true
      ? workedRow(slice, descriptor.turnKey, streamingStore, rows)
      : null;
  if (work !== null) {
    const checks = records === null ? null : workLeftChecks(messages, work.calls, records, interrupted);
    const line = workedTitle(work, checks, describeCommands.summaries);
    segments.push(...domSegments(line === undefined ? [WORKED_NAME] : [WORKED_NAME, line]));
  }
  const workHidden = work !== null && expansion.resolve(work.key, ROW_CLOSED_BY_DEFAULT);
  const turnsChecks = view.group_checks ? turnChecks(messages, isTugCorrectedCall) : null;
  const lineOf = (row: GroupedRow): string | undefined =>
    rowTitle(row, turnsChecks, describeCommands.written, describeCommands.summaries, records ?? NO_RECORDS, interrupted)
      .line;
  for (const message of slice) {
    // The parts of a closed fold are mounted and not shown, their heads too.
    if (workHidden && work.folds.has(message.messageKey)) continue;
    if (rows !== null && message.kind === "tool_use" && message.parentToolUseId === undefined) {
      if (!rows.placed.has(message.toolUseId)) continue;
      const row = rows.rowOf.get(message.toolUseId);
      if (row !== undefined) {
        const open = !expansion.resolve(row.key, ROW_CLOSED_BY_DEFAULT);
        if (rows.headBefore.has(message.toolUseId)) {
          segments.push(...domSegments(rowHeadParts(row, open, describeCommands.written, lineOf)));
          // Closed, a row of checks draws its calls' marks with their figures.
          if (!open && row.kind === "check") segments.push(...markSegments(row.calls, marks));
        }
        // A closed row's calls are mounted and not shown.
        if (!open) continue;
      }
    }
    segments.push(
      ...messageSegments(message, descriptor.turnKey, streamingStore, expansion, describeCommands, marks),
    );
  }
  return segments;
}

/**
 * Build the whole-transcript row→segments index: `result[i]` is the ordered
 * list of search segments of data-source row `i` (empty for non-searchable
 * rows). The array length equals `dataSource.numberOfItems()`, so a match's
 * `row` is a valid `scrollToIndex` target. `describeCommands` says which of a
 * Bash header's two texts is on screen, and the index projects that one.
 * `view` is the transcript's switches: calls grouped under a closed row are
 * not on screen, and its head's text stands for them, and so with a finished
 * turn's folded work. `records` are what the marks on reds made good, a row's
 * line at rest, and how
 * a turn left its checks, are read from.
 */
export function buildTranscriptSearchSegments(
  dataSource: SessionTranscriptDataSource,
  streamingStore: PropertyStore,
  expansion: ToolBlockExpansionState,
  describeCommands: DescribedCommands = COMMANDS_NOT_DESCRIBED,
  view: TranscriptView = TRANSCRIPT_VIEW_OFF,
  records: CheckRecords | null = null,
): RowSegment[][] {
  const n = dataSource.numberOfItems();
  const rows: RowSegment[][] = new Array(n);
  for (let i = 0; i < n; i++) {
    rows[i] = rowSegments(dataSource.rowAt(i), streamingStore, expansion, describeCommands, view, records);
  }
  return rows;
}
