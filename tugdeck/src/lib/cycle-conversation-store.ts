/**
 * Which marks of a cycle have their conversation folded away.
 *
 * A conversation is shown until someone folds it, and stays as they left it
 * for that mark alone. That is a fact about the mark and never about a card,
 * so the marks folded are a tugbank default keyed by the cycle's id, which
 * every card that opens the mark reads, and which survives a reload.
 *
 * Reads go through `useSyncExternalStore` ([L02]). The snapshot is one set
 * per stored value.
 *
 * Tugbank coordinates:
 *  - domain: `dev.tugapp.cycle.conversation`
 *  - key:    `<cycleId>`
 *  - value:  `{ kind: "json", value: string[] }`, the marks' keys
 *
 * @module lib/cycle-conversation-store
 */

import { useCallback } from "react";

import { useSyncExternalStore } from "@/lib/gesture-scope";
import { getTugbankClient } from "@/lib/tugbank-singleton";

/** Tugbank domain that holds each cycle's folded conversations. */
export const CYCLE_CONVERSATION_DOMAIN = "dev.tugapp.cycle.conversation";

const NONE: ReadonlySet<string> = new Set();

/** One set per stored list, so a snapshot is stable until the list is replaced. */
const sets = new WeakMap<object, ReadonlySet<string>>();

function foldedOf(raw: unknown): ReadonlySet<string> {
  if (!Array.isArray(raw)) return NONE;
  const known = sets.get(raw);
  if (known !== undefined) return known;
  const set = new Set(raw.filter((key): key is string => typeof key === "string"));
  sets.set(raw, set);
  return set;
}

/** The marks of `cycleId` whose conversation is folded away. */
export function readConversationsFolded(cycleId: string): ReadonlySet<string> {
  return foldedOf(getTugbankClient()?.getValue(CYCLE_CONVERSATION_DOMAIN, cycleId));
}

function subscribe(onChange: () => void): () => void {
  const client = getTugbankClient();
  if (client === null) return () => {};
  return client.onDomainChanged((domain) => {
    if (domain === CYCLE_CONVERSATION_DOMAIN) onChange();
  });
}

/** Whether the conversation of `mark` is folded away. */
export function useConversationFolded(cycleId: string, mark: string): boolean {
  const getSnapshot = useCallback(() => readConversationsFolded(cycleId).has(mark), [cycleId, mark]);
  return useSyncExternalStore(subscribe, getSnapshot);
}

/** Keep the conversation of `mark` folded away, or shown. */
export function keepConversationFolded(cycleId: string, mark: string, folded: boolean): void {
  const client = getTugbankClient();
  const was = readConversationsFolded(cycleId);
  if (client === null || was.has(mark) === folded) return;
  const next = folded ? [...was, mark] : [...was].filter((key) => key !== mark);
  client.put(CYCLE_CONVERSATION_DOMAIN, cycleId, { kind: "json", value: next }, "cycle-conversation-store");
}
