/**
 * tool-use.ts — whether the user uses each optional tool: OpenAI Codex, and
 * GitHub and GitLab for Lookout.
 *
 * Each answer is a tugbank Bool in {@link TOOL_USE_DOMAIN} under the tool's
 * own key: `true` is in use, `false` is not, and absent is a question nobody
 * has answered. This module is the deck's only reader and writer of them.
 *
 * What an absent answer means turns on whether setup has finished here. Before
 * it has, nothing is assumed, so the tool is not in use. After it has, the
 * user set Tug up before the question existed, and the tool is offered as it
 * was then: Codex by its readiness, a code host by its login.
 *
 * **Laws:** [L02] the answers and the setup flag enter React through
 * `useTugbankValue`, a `useSyncExternalStore` read.
 *
 * @module lib/tool-use
 */

import type { TaggedValue } from "./tugbank-client";
import { getTugbankClient } from "./tugbank-singleton";
import { useTugbankValue } from "./use-tugbank-value";

/** The tools Tug works without. */
export type ToolId = "codex" | "github" | "gitlab";

/** tugbank domain holding one Bool per {@link ToolId}. */
export const TOOL_USE_DOMAIN = "dev.tugapp.tools";

/** tugbank domain/key recording that the first run of setup has finished. */
export const SETUP_SEEN_DOMAIN = "dev.tugapp.app";
export const SETUP_SEEN_KEY = "setup-seen";

/** What the user said of a tool; `null` when they have not been asked. */
export type ToolAnswer = boolean | null;

function parseToolAnswer(entry: TaggedValue | undefined): ToolAnswer {
  return entry?.kind === "bool" ? entry.value === true : null;
}

/** Whether a stored setup flag says the first run has finished. */
export function parseSetupSeen(entry: TaggedValue | undefined): boolean {
  return entry?.kind === "bool" && entry.value === true;
}

/**
 * Whether Tug offers a tool at all, before asking whether it is ready. A tool
 * nobody has answered for is offered once setup has finished here.
 */
export function toolOffered(answer: ToolAnswer, setupSeen: boolean): boolean {
  return answer ?? setupSeen;
}

/**
 * Whether a tool reads as in use. An answer settles it; with none, a tool on a
 * machine that is set up is in use when it is installed and logged in.
 * `ready` is `null` while its probe has not answered, or when it failed.
 */
export function toolInUse(
  answer: ToolAnswer,
  setupSeen: boolean,
  ready: boolean | null,
): boolean {
  return answer ?? (setupSeen && ready === true);
}

/**
 * The answer to keep when the user leaves setup, or `null` to leave the
 * question open. A first run settles every tool it was not told about as not
 * in use. Later, what was showing is kept, and only on a definite reading: a
 * probe that failed is no evidence, and keeping `false` for it would take a
 * tool away over a bad network.
 */
export function answerOnLeavingSetup(
  answer: ToolAnswer,
  setupSeen: boolean,
  ready: boolean | null,
): ToolAnswer {
  if (answer !== null) return answer;
  return setupSeen ? ready : false;
}

/** The stored answer for `tool`; `null` when absent or tugbank has not loaded. */
export function readToolAnswer(tool: ToolId): ToolAnswer {
  return parseToolAnswer(getTugbankClient()?.get(TOOL_USE_DOMAIN, tool));
}

/** Whether Tug offers `tool` now: {@link toolOffered} over what is stored. */
export function readToolOffered(tool: ToolId): boolean {
  const seen = parseSetupSeen(getTugbankClient()?.get(SETUP_SEEN_DOMAIN, SETUP_SEEN_KEY));
  return toolOffered(readToolAnswer(tool), seen);
}

/** Hear of anything {@link readToolOffered} reads changing. */
export function subscribeToolsOffered(onChange: () => void): () => void {
  return (
    getTugbankClient()?.onDomainChanged((domain) => {
      if (domain === TOOL_USE_DOMAIN || domain === SETUP_SEEN_DOMAIN) onChange();
    }) ?? (() => {})
  );
}

/** Persist the answer for `tool`: an optimistic cache write and a PUT. */
export function writeToolAnswer(tool: ToolId, inUse: boolean): void {
  getTugbankClient()?.put(TOOL_USE_DOMAIN, tool, { kind: "bool", value: inUse }, "tool-use");
}

/** React read of the stored answer for `tool`. */
export function useToolAnswer(tool: ToolId): ToolAnswer {
  return useTugbankValue<ToolAnswer>(TOOL_USE_DOMAIN, tool, parseToolAnswer, null);
}

/** React read of {@link readToolOffered}. */
export function useToolOffered(tool: ToolId): boolean {
  const seen = useTugbankValue(SETUP_SEEN_DOMAIN, SETUP_SEEN_KEY, parseSetupSeen, false);
  return toolOffered(useToolAnswer(tool), seen);
}
