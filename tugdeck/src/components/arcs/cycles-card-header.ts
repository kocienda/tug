/**
 * cycles-card-header — the three lines at the top of a full-size Cycles & Arcs
 * card: what it is on, what that is for, and how it stands.
 *
 * With one cycle on the card they are that cycle's: its emblem, project and
 * name; what its first sketch wants; and its count, with the arc that most
 * needs the user named after it. With several they are the card's choice, the
 * names of what it holds, and the counts together, and each cycle keeps its
 * own head below. A card on all open cycles while one is open is on one cycle.
 *
 * The wants are quoted from the sketches; nothing here is written about the
 * work. A line with nothing to say says so, as the tier never loses a line.
 *
 * Pure: no React, no DOM, and no store.
 *
 * @module components/arcs/cycles-card-header
 */

import { arcQuestion } from "@/components/arcs/arc-recap";
import { cyclesChoiceLabel, type CyclesCardItem, type CyclesCardScope } from "@/components/arcs/cycles-card-scope";
import { cycleCountText, cycleWireCounts } from "@/components/tugways/cards/session-cycle-shade-model";
import { cycleProjectName, cycleWhenText, listed, type CycleRead, type CycleReadEntry } from "@/components/tugways/cycle-surface/cycle-read";
import type { DocumentMastheadPayload } from "@/lib/card-title-store";
import type { CycleCounts } from "@/lib/cycle-count-words";

/** The card's name while it has no cycle of its own to be named by. */
export const CYCLES_CARD_TITLE = "Cycles & Arcs";
const CARD_ICON = "GitBranch";

/** The header of a card drawing `items`, which `scope` chose. */
export function cyclesCardHeader(scope: CyclesCardScope, items: readonly CyclesCardItem[]): DocumentMastheadPayload {
  if (items.length === 1) return oneCycle(items[0]!, scope);
  const title = scope.all ? "All Open Cycles" : items.length > 0 ? cyclesChoiceLabel(scope) : CYCLES_CARD_TITLE;
  if (items.length === 0) {
    return card({ title, description: null, icon: CARD_ICON }, scope.all ? "No open cycles" : "No cycle chosen");
  }
  const counted = items.flatMap((item) => countsOf(item) ?? []);
  const reads = items.flatMap((item) => (item.kind === "open" ? [item.read] : []));
  return card({
    title,
    description: items.map(nameOf).join(", "),
    icon: CARD_ICON,
    detail: standing(counted.length > 0 ? cycleCountText(sum(counted)) : null, needs(reads, true)),
  });
}

function oneCycle(item: CyclesCardItem, scope: CyclesCardScope): DocumentMastheadPayload {
  switch (item.kind) {
    case "open": {
      const { read } = item;
      return card(
        {
          title: named(read.project ?? cycleProjectName(read.projectDir), read.name),
          description: firstWant(read.sketches),
          emblem: emblemOf(read),
          detail: standing(read.landedText, read.finished ? "Finished" : needs([read], false)),
        },
        NO_WANT,
      );
    }
    case "closed": {
      const { cycle } = item;
      return card(
        {
          title: named(cycle.project, cycle.name),
          description: firstWant(cycle.cycle.sketches ?? []),
          emblem: emblemOf({ ...cycle.cycle, landedText: cycle.landedText }),
          detail: standing(cycle.landedText, `Closed ${cycleWhenText(cycle.closedAt)}`),
        },
        NO_WANT,
      );
    }
    case "shelved":
      return card(
        {
          title: named(item.cycle.project, item.cycle.name),
          description: null,
          emblem: emblemOf(item.cycle),
          detail: item.cycle.landedText,
        },
        "Shelved",
      );
    case "missing": {
      const dir = scope.held.find((one) => one.id === item.id)?.dir;
      return card(
        { title: dir !== undefined ? named(cycleProjectName(dir), item.name) : item.name, description: null, icon: CARD_ICON },
        item.reading ? "Reading…" : "In no open project",
      );
    }
  }
}

const NO_WANT = "No sketch says what this is for";

/** The payload, with `standIn` on the second line when there is nothing to put there. */
function card(lines: Omit<DocumentMastheadPayload, "kind">, standIn?: string): DocumentMastheadPayload {
  return {
    kind: "card-masthead",
    ...lines,
    ...(lines.description === null && standIn !== undefined ? { description: standIn, descriptionStandIn: true } : {}),
  };
}

const named = (project: string, name: string): string => `${project}: ${name}`;

const nameOf = (item: CyclesCardItem): string =>
  item.kind === "open" ? item.read.name : item.kind === "missing" ? item.name : item.cycle.name;

function emblemOf({
  id,
  emblem,
  tint,
  landedText,
}: Pick<CycleRead, "id" | "emblem" | "tint" | "landedText">): NonNullable<DocumentMastheadPayload["emblem"]> {
  return { id, ...(emblem !== undefined ? { emblem } : {}), ...(tint !== undefined ? { tint } : {}), landedText };
}

/** What the first sketch still on the cycle wants, on one line; null when none says. */
function firstWant(sketches: readonly { want?: string; dropped?: unknown }[]): string | null {
  for (const { want, dropped } of sketches) {
    const words = want?.replace(/\s+/g, " ").trim() ?? "";
    if (dropped === undefined && words !== "") return words;
  }
  return null;
}

// ── How it stands ────────────────────────────────────────────────────────────

const standing = (count: string | null, then: string | null): string | null =>
  [count, then].filter((part) => part !== null).join(". ") || null;

function countsOf(item: CyclesCardItem): CycleCounts | null {
  if (item.kind === "open") return item.read;
  if (item.kind === "closed") return cycleWireCounts(item.cycle.cycle);
  return item.kind === "shelved" ? item.cycle : null;
}

function sum(all: readonly CycleCounts[]): CycleCounts {
  const of = (key: keyof CycleCounts): number => all.reduce((total, one) => total + one[key], 0);
  return {
    landed: of("landed"),
    total: of("total"),
    questions: of("questions"),
    checked: of("checked"),
    items: of("items"),
    stubs: of("stubs"),
  };
}

/** What an arc can be waiting for, the most pressing first: the test, and the words after one arc's name and after several. */
const NEEDS: readonly { is: (entry: CycleReadEntry) => boolean; one: string; many: string }[] = [
  { is: (e) => arcQuestion(e) !== null, one: "is waiting on you", many: "are waiting on you" },
  { is: (e) => e.track !== null && e.track.stopped !== null, one: "is stopped", many: "are stopped" },
  { is: waitsToJoin, one: "is waiting to be joined", many: "are waiting to be joined" },
  { is: (e) => e.state === "running", one: "is running", many: "are running" },
  { is: (e) => e.state === "ready", one: "is ready to start", many: "are ready to start" },
];

/** Its run is over and nobody is working it, so what is left is the user's join. */
function waitsToJoin({ track, arcEntry }: CycleReadEntry): boolean {
  if (track === null || track.phase !== "join" || track.live) return false;
  return arcEntry?.stage !== "joining" && arcEntry?.stage !== "landing";
}

/** The arcs that most need the user, by number, each `of` its cycle on a card that holds several. */
function needs(reads: readonly CycleRead[], of: boolean): string | null {
  const arcs = reads.flatMap((read) =>
    read.entries.filter((entry) => entry.kind === undefined).map((entry) => ({ entry, cycle: read.name })),
  );
  for (const { is, one, many } of NEEDS) {
    const found = arcs.filter(({ entry }) => is(entry));
    if (found.length === 0) continue;
    const who = of
      ? listed(found.map(({ entry, cycle }, i) => `${i === 0 ? "Arc" : "arc"} ${entry.n} of ${cycle}`))
      : `${found.length === 1 ? "Arc" : "Arcs"} ${listed(found.map(({ entry }) => entry.n))}`;
    return `${who} ${found.length === 1 ? one : many}`;
  }
  return null;
}
