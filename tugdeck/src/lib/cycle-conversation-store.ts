/**
 * What an opened mark's sections keep on a cycle: which marks have their
 * conversation folded away, their summary folded away and their steps shown,
 * and the order every opened mark draws its sections in.
 *
 * A conversation and a summary are shown until someone folds them, and steps
 * are folded until someone shows them; each stays as it was left for that mark
 * alone. That is a fact about the mark and never about a card, so each is a
 * tugbank default keyed by the cycle's id, which every card that opens the
 * mark reads, and which survives a reload. The order is one for every mark:
 * someone who wants the conversation first wants it first everywhere.
 *
 * Reads go through `useSyncExternalStore` ([L02]). The snapshot is one set,
 * or one order, per stored value.
 *
 * Tugbank coordinates:
 *  - domains: `dev.tugapp.cycle.conversation`, `dev.tugapp.cycle.summary`,
 *             `dev.tugapp.cycle.steps`
 *  - key:     `<cycleId>`
 *  - value:   `{ kind: "json", value: string[] }`, the marks' keys
 *
 *  - domain:  `dev.tugapp.cycle.sections`
 *  - key:     `order`
 *  - value:   `{ kind: "json", value: string[] }`, the sections' names
 *
 * @module lib/cycle-conversation-store
 */

import { useCallback } from "react";

import { useSyncExternalStore } from "@/lib/gesture-scope";
import { getTugbankClient } from "@/lib/tugbank-singleton";

/** Tugbank domain that holds each cycle's folded conversations. */
export const CYCLE_CONVERSATION_DOMAIN = "dev.tugapp.cycle.conversation";
/** Tugbank domain that holds each cycle's folded summaries. */
export const CYCLE_SUMMARY_DOMAIN = "dev.tugapp.cycle.summary";
/** Tugbank domain that holds each cycle's shown steps. */
export const CYCLE_STEPS_DOMAIN = "dev.tugapp.cycle.steps";
/** Tugbank domain that holds the order of an opened mark's sections. */
export const CYCLE_SECTIONS_DOMAIN = "dev.tugapp.cycle.sections";

const ORDER_KEY = "order";

const NONE: ReadonlySet<string> = new Set();

/** One set per stored list, so a snapshot is stable until the list is replaced. */
const sets = new WeakMap<object, ReadonlySet<string>>();

function marksOf(raw: unknown): ReadonlySet<string> {
  if (!Array.isArray(raw)) return NONE;
  const known = sets.get(raw);
  if (known !== undefined) return known;
  const set = new Set(raw.filter((key): key is string => typeof key === "string"));
  sets.set(raw, set);
  return set;
}

/** The marks of `cycleId` kept in `domain`. */
function readMarks(domain: string, cycleId: string): ReadonlySet<string> {
  return marksOf(getTugbankClient()?.getValue(domain, cycleId));
}

function subscribeTo(domain: string): (onChange: () => void) => () => void {
  return (onChange) => {
    const client = getTugbankClient();
    if (client === null) return () => {};
    return client.onDomainChanged((changed) => {
      if (changed === domain) onChange();
    });
  };
}

const subscriptions = {
  [CYCLE_CONVERSATION_DOMAIN]: subscribeTo(CYCLE_CONVERSATION_DOMAIN),
  [CYCLE_SUMMARY_DOMAIN]: subscribeTo(CYCLE_SUMMARY_DOMAIN),
  [CYCLE_STEPS_DOMAIN]: subscribeTo(CYCLE_STEPS_DOMAIN),
  [CYCLE_SECTIONS_DOMAIN]: subscribeTo(CYCLE_SECTIONS_DOMAIN),
};

type MarksDomain = typeof CYCLE_CONVERSATION_DOMAIN | typeof CYCLE_SUMMARY_DOMAIN | typeof CYCLE_STEPS_DOMAIN;

function useMarkKept(domain: MarksDomain, cycleId: string, mark: string): boolean {
  const getSnapshot = useCallback(() => readMarks(domain, cycleId).has(mark), [domain, cycleId, mark]);
  return useSyncExternalStore(subscriptions[domain], getSnapshot);
}

function keepMark(domain: MarksDomain, cycleId: string, mark: string, kept: boolean): void {
  const client = getTugbankClient();
  const was = readMarks(domain, cycleId);
  if (client === null || was.has(mark) === kept) return;
  const next = kept ? [...was, mark] : [...was].filter((key) => key !== mark);
  client.put(domain, cycleId, { kind: "json", value: next }, "cycle-conversation-store");
}

/** The marks of `cycleId` whose conversation is folded away. */
export function readConversationsFolded(cycleId: string): ReadonlySet<string> {
  return readMarks(CYCLE_CONVERSATION_DOMAIN, cycleId);
}

/** Whether the conversation of `mark` is folded away. */
export function useConversationFolded(cycleId: string, mark: string): boolean {
  return useMarkKept(CYCLE_CONVERSATION_DOMAIN, cycleId, mark);
}

/** Keep the conversation of `mark` folded away, or shown. */
export function keepConversationFolded(cycleId: string, mark: string, folded: boolean): void {
  keepMark(CYCLE_CONVERSATION_DOMAIN, cycleId, mark, folded);
}

/** The marks of `cycleId` whose summary is folded away. */
export function readSummariesFolded(cycleId: string): ReadonlySet<string> {
  return readMarks(CYCLE_SUMMARY_DOMAIN, cycleId);
}

/** Whether the summary of `mark` is folded away. */
export function useSummaryFolded(cycleId: string, mark: string): boolean {
  return useMarkKept(CYCLE_SUMMARY_DOMAIN, cycleId, mark);
}

/** Keep the summary of `mark` folded away, or shown. */
export function keepSummaryFolded(cycleId: string, mark: string, folded: boolean): void {
  keepMark(CYCLE_SUMMARY_DOMAIN, cycleId, mark, folded);
}

/** The marks of `cycleId` whose steps are shown. */
export function readStepsShown(cycleId: string): ReadonlySet<string> {
  return readMarks(CYCLE_STEPS_DOMAIN, cycleId);
}

/** Whether the steps of `mark` are shown. */
export function useStepsShown(cycleId: string, mark: string): boolean {
  return useMarkKept(CYCLE_STEPS_DOMAIN, cycleId, mark);
}

/** Keep the steps of `mark` shown, or folded away. */
export function keepStepsShown(cycleId: string, mark: string, shown: boolean): void {
  keepMark(CYCLE_STEPS_DOMAIN, cycleId, mark, shown);
}

// ── The order of the sections ────────────────────────────────────────────────

/** The sections under an opened mark's header, in the order they stand until someone moves one. */
export const MARK_SECTIONS = ["steps", "summary", "conversation"] as const;

export type MarkSectionName = (typeof MARK_SECTIONS)[number];

const isSection = (name: unknown): name is MarkSectionName => (MARK_SECTIONS as readonly unknown[]).includes(name);

/**
 * The order the sections stand in, given what was kept: each kept name once,
 * in the kept order, then any section it does not name where it stands by
 * default.
 */
export function arrangeMarkSections(kept: unknown): readonly MarkSectionName[] {
  if (!Array.isArray(kept)) return MARK_SECTIONS;
  const named = kept.filter(isSection).filter((name, i, all) => all.indexOf(name) === i);
  return [...named, ...MARK_SECTIONS.filter((name) => !named.includes(name))];
}

/** One order per stored list, so a snapshot is stable until the list is replaced. */
const orders = new WeakMap<object, readonly MarkSectionName[]>();

/** The order an opened mark's sections stand in. */
export function readMarkSectionOrder(): readonly MarkSectionName[] {
  const raw = getTugbankClient()?.getValue(CYCLE_SECTIONS_DOMAIN, ORDER_KEY);
  if (!Array.isArray(raw)) return MARK_SECTIONS;
  const known = orders.get(raw);
  if (known !== undefined) return known;
  const order = arrangeMarkSections(raw);
  orders.set(raw, order);
  return order;
}

/** The order an opened mark's sections stand in. */
export function useMarkSectionOrder(): readonly MarkSectionName[] {
  return useSyncExternalStore(subscriptions[CYCLE_SECTIONS_DOMAIN], readMarkSectionOrder);
}

/**
 * Keep the sections drawn now in `drawn`'s order. A mark that draws only some
 * of them moves only those: the rest keep their places around them.
 */
export function keepMarkSectionOrder(drawn: readonly string[]): void {
  const client = getTugbankClient();
  if (client === null) return;
  const was = readMarkSectionOrder();
  const moved = drawn.filter(isSection);
  let at = 0;
  const next = was.map((name) => (moved.includes(name) ? moved[at++] : name));
  if (next.every((name, i) => name === was[i])) return;
  client.put(CYCLE_SECTIONS_DOMAIN, ORDER_KEY, { kind: "json", value: next }, "cycle-conversation-store");
}
