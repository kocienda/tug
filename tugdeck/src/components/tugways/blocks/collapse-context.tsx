/**
 * History-collapse contexts for tool blocks ([P02] of the
 * resume-performance plan).
 *
 * Replayed (historical) tool blocks mount header-only; the body
 * materializes on expand. Two contexts carry the mechanism:
 *
 *  - `ToolBlockExpansionContext` — the card-scoped
 *    `ToolBlockExpansionState` (sparse expansion overrides), provided
 *    by the transcript host, which also persists it under one [A9]
 *    key. `null` outside a transcript (gallery, standalone) — the
 *    provider below then keeps purely local state.
 *  - `ToolBlockCollapseContext` — the per-block collapse handle
 *    `{ collapsed, toggle }`, provided by `ToolBlockHistoryCollapse`
 *    and consumed by `BlockChrome`, which renders the disclosure
 *    affordance and withholds the body subtree while collapsed.
 *    `null` for live blocks — the chrome then renders exactly as
 *    before this mechanism existed.
 *
 * `ToolBlockHistoryCollapse` wraps a dispatched tool-block element at
 * the transcript's dispatch site. The wrapper is what keeps [L26]
 * intact: the block component's type and key never change across
 * collapse → expand; the body is a child subtree that appears.
 *
 * The same mechanism is expected to serve live-turn collapsing later
 * (the transcript is noisy live, too): nothing here assumes
 * "historical" beyond the `defaultCollapsed` value the dispatch site
 * passes.
 *
 * Laws: [L24] — the expansion boolean is local-data (wrapper-owned
 * `useState`, registry-written-through, [A9]-persisted at the host);
 * [L26] — stable mount identity across collapse/expand; [L02]/[L06]
 * untouched (no store subscription, no appearance-by-React-state —
 * the boolean changes WHICH subtree exists, not how it looks).
 *
 * @module components/tugways/blocks/collapse-context
 */

import React from "react";
import { useSyncExternalStore } from "@/lib/gesture-scope";

import { ToolBlockExpansionState } from "./expansion-state";

/** Card-scoped expansion overrides; provided by the transcript host. */
export const ToolBlockExpansionContext =
  React.createContext<ToolBlockExpansionState | null>(null);

/**
 * The dispatching tool call's id, provided by the transcript renderer
 * around every top-level tool block. `BlockChrome` reads it so its
 * `data-tool-use-id` is present on **every** tool root — not only the
 * collapse-wrapped ones, which alone get an id from
 * `ToolBlockCollapseContext`. This is what lets the COPY walk address
 * any tool block from the DOM ([P01]). No DOM element — a transparent
 * provider — so it doesn't perturb the transcript's block layout.
 */
export const ToolUseIdContext = React.createContext<string | null>(null);

/** A subscription to nothing, for a block outside any transcript. */
const subscribeToNothing = (): (() => void) => () => {};

/**
 * Whether a block's well is open, and the setter its disclosure calls. The
 * well is the part of a block that opens under its header by a press of its
 * own, apart from the body's fold (a Bash block's holds its whole command).
 *
 * In a transcript the boolean lives in the card's
 * {@link ToolBlockExpansionState}, keyed by tool use id beside the block's
 * fold, so it survives a windowed unmount and a reload and Find's index
 * hears it change. It enters React through `useSyncExternalStore` ([L02]).
 * Outside a transcript (a gallery, a standalone mount), or for a block with
 * no id, it is the component's own local state ([L24]).
 */
export function useToolBlockWell(toolUseId: string | undefined): {
  open: boolean;
  setOpen: (next: boolean) => void;
} {
  const expansion = React.useContext(ToolBlockExpansionContext);
  const held = expansion !== null && toolUseId !== undefined;
  const stored = useSyncExternalStore(
    expansion?.subscribe ?? subscribeToNothing,
    () => held && expansion.isWellOpen(toolUseId),
  );
  const [local, setLocal] = React.useState(false);
  const setOpen = React.useCallback(
    (next: boolean): void => {
      if (expansion !== null && toolUseId !== undefined) {
        expansion.setWellOpen(toolUseId, next);
      } else {
        setLocal(next);
      }
    },
    [expansion, toolUseId],
  );
  return { open: held ? stored : local, setOpen };
}

/**
 * Ambient lifecycle / identity / timing metadata for the tool call a
 * block renders. Provided ONCE by the transcript renderer around every
 * top-level tool block (where the `ToolUseMessage` is in scope) via
 * {@link ToolCallMetaProvider}, so the chrome, the header, and any
 * future block-subtree consumer read it straight from context instead
 * of each of the ~dozen tool blocks re-threading it through
 * `BlockChrome` props. That re-threading was the wart: a new ambient
 * datum (a live clock, a token count, …) meant editing every block.
 * Now it is a one-line change — add a field here and supply it at the
 * single provider site; no tool block touches it.
 *
 * `null` outside a provider (a standalone / gallery mount), so consumers
 * must tolerate its absence.
 */
export interface ToolCallMeta {
  toolUseId: string;
  toolName: string;
  /** Raw call status — `"pending"` while the call is in flight. */
  status: "pending" | "done" | "error";
  /**
   * Wall-clock ms the call began (the `tool_use` message's `createdAt`).
   * Drives the running block's live elapsed clock; meaningful only while
   * `status === "pending"` (a committed/replayed call is not live).
   */
  startedAtMs: number;
  /**
   * How long the call must have run before its clock shows. Absent, the clock
   * shows from the start.
   */
  clockFromMs?: number;
  /**
   * Recorded wall time of the completed call — the `ToolUseMessage`'s
   * `toolWallMs` (ms between `tool_use` and the matching `tool_result`).
   * `null` while pending (the live clock covers that) and for a call
   * whose turn ended before its result landed. Once set, the header
   * freezes its timing to this figure so a resting block still reports
   * how long it took.
   */
  toolWallMs: number | null;
}

export const ToolCallMetaContext = React.createContext<ToolCallMeta | null>(
  null,
);

/** Read the ambient {@link ToolCallMeta}; `null` outside a provider. */
export function useToolCallMeta(): ToolCallMeta | null {
  return React.useContext(ToolCallMetaContext);
}

/**
 * Provide {@link ToolCallMeta} to a tool block's subtree. Memoizes the
 * value on its primitive fields so a transcript re-render doesn't churn
 * every header; the single provider site (the transcript loop) supplies
 * the fields from the `ToolUseMessage`.
 */
export function ToolCallMetaProvider({
  toolUseId,
  toolName,
  status,
  startedAtMs,
  toolWallMs,
  children,
}: ToolCallMeta & { children: React.ReactNode }): React.ReactElement {
  const meta = React.useMemo<ToolCallMeta>(
    () => ({ toolUseId, toolName, status, startedAtMs, toolWallMs }),
    [toolUseId, toolName, status, startedAtMs, toolWallMs],
  );
  return (
    <ToolCallMetaContext.Provider value={meta}>
      {children}
    </ToolCallMetaContext.Provider>
  );
}

export interface ToolBlockCollapseHandle {
  /** Whether the block is currently collapsed (body unmounted). */
  collapsed: boolean;
  /** Toggle to `next`. Wired to the chrome's disclosure affordance. */
  toggle: (next: boolean) => void;
  /**
   * The block is open, and was opened while its call ran. The chrome of a
   * block that shows its call's output keeps the box that output opened in,
   * so the call's end does not change the block's height. A fold ends it: the
   * block opened again after its call has ended shows its body whole.
   */
  openedRunning: boolean;
  /**
   * The block's stable tool-call id. The chrome stamps it as
   * `data-tool-use-id` on its root so tests (and the dev panel) can
   * address a specific block across windowed unmount/remount.
   */
  toolUseId: string;
  /**
   * Markdown for the whole tool call (command + result) — what the
   * collapsed header's Copy button writes ([P09]). Supplied by the
   * dispatch site (which holds the `ToolUseMessage`) so collapsed Copy
   * yields the same payload as the expanded block and a selection copy.
   * `undefined` when none was provided.
   */
  copyText?: string | (() => string);
}

/**
 * Per-block collapse handle consumed by `BlockChrome`. `null`
 * means "this block does not participate" — the chrome renders no
 * disclosure and always mounts its body.
 */
export const ToolBlockCollapseContext =
  React.createContext<ToolBlockCollapseHandle | null>(null);

export interface ToolBlockHistoryCollapseProps {
  /** Stable tool-call id — the expansion-override key. */
  toolUseId: string;
  /**
   * The collapsed value when the user has expressed no preference.
   * Historical blocks pass `true`; a future live policy passes
   * whatever it decides.
   */
  defaultCollapsed?: boolean;
  /**
   * Markdown for the whole tool call (command + result), surfaced on the
   * collapse handle for the collapsed header's Copy button ([P09]).
   */
  copyText?: string | (() => string);
  children: React.ReactNode;
}

/**
 * Owns one block's collapse boolean: seeded from the card's expansion
 * overrides (so a windowed remount or a cold boot lands in the
 * user's last-chosen state), written through on toggle.
 */
export const ToolBlockHistoryCollapse: React.FC<
  ToolBlockHistoryCollapseProps
> = ({ toolUseId, defaultCollapsed = true, copyText, children }) => {
  const expansion = React.useContext(ToolBlockExpansionContext);
  const running = React.useContext(ToolCallMetaContext)?.status === "pending";
  const [collapsed, setCollapsed] = React.useState<boolean>(() =>
    expansion !== null
      ? expansion.resolve(toolUseId, defaultCollapsed)
      : defaultCollapsed,
  );
  const [openedRunning, setOpenedRunning] = React.useState<boolean>(
    () => !collapsed && (running || expansion?.isOpenedRunning(toolUseId) === true),
  );
  // Written here rather than on the toggle alone, so a block that mounts open
  // while its call runs is remembered when it is windowed out and back.
  React.useLayoutEffect(() => {
    expansion?.setOpenedRunning(toolUseId, openedRunning);
  }, [expansion, toolUseId, openedRunning]);
  const handle = React.useMemo<ToolBlockCollapseHandle>(
    () => ({
      collapsed,
      toggle: (next: boolean) => {
        expansion?.set(toolUseId, next, defaultCollapsed);
        setCollapsed(next);
        setOpenedRunning(!next && running);
      },
      openedRunning,
      toolUseId,
      copyText,
    }),
    [collapsed, openedRunning, running, expansion, toolUseId, defaultCollapsed, copyText],
  );
  return (
    <ToolBlockCollapseContext.Provider value={handle}>
      {children}
    </ToolBlockCollapseContext.Provider>
  );
};
