/**
 * arc-recap — what brings an arc back to mind when it is opened: five short
 * blocks, each quoting a record word for word and naming where it is from.
 *
 *   1. **Waiting on you**: the question the arc is stopped on.
 *   2. **You wanted**: the user's own words, then the brief's Purpose.
 *   3. **How it ended**, or **Last said** while it has not landed: the opening
 *      of the model's last message on the arc.
 *   4. **To look at**: the pictures from the work.
 *   5. **Next**: what waits on this arc, or what is ready after it.
 *
 * Promised work has one block of its own instead: the Purpose of the brief
 * that promised it, since nobody has talked about it yet.
 *
 * **Nothing here is written, only found.** A block with nothing to quote is
 * absent. A quotation too long for a recap is cut to its opening and says so
 * ({@link RecapQuote.cut}); it is never reworded, and the whole of it stands
 * in the conversation its source links to.
 *
 * Pure: no React, no DOM, and no store.
 *
 * @module components/arcs/arc-recap
 */

import { fileOf, linkTo, type CycleBriefFile, type CycleEntryLink } from "@/components/arcs/cycles-card-rows";
import type { CycleRead, CycleReadEntry } from "@/components/tugways/cycle-surface/cycle-read";
import type {
  ConversationPart,
  ConversationPicture,
  ConversationTurn,
  WorkConversation,
} from "@/lib/work-conversation";

/** A session, and the turn of it that was quoted when one is known. */
export interface RecapTurn {
  session: string;
  callsign?: string;
  turn?: number;
  /** The id of the record that opened the turn. */
  record?: string;
  /** When the turn opened. */
  at?: string;
}

/** Words from a record, exactly as they stand there. */
export interface RecapQuote {
  text: string;
  /** Only part of what was said is here. */
  cut: boolean;
}

/** A brief's Purpose line, and the brief. */
export interface RecapPurpose {
  text: string;
  brief: CycleBriefFile;
}

/** A picture, and the turn it was shown in. */
export interface RecapPicture {
  picture: ConversationPicture;
  from: RecapTurn;
}

export type RecapBlock =
  | { kind: "waiting"; question: string; from?: RecapTurn }
  | {
      kind: "wanted";
      /** `from` is absent when the words outlived the session they were said in. */
      said?: { quote: RecapQuote; from?: RecapTurn };
      purpose?: RecapPurpose;
    }
  /** `ended` once the arc has landed; otherwise it is only the last thing said. */
  | { kind: "last"; ended: boolean; quote: RecapQuote; from: RecapTurn }
  | { kind: "pictures"; pictures: readonly RecapPicture[] }
  /** `waiting`: these wait on this arc. Otherwise they are ready to start. */
  | { kind: "next"; waiting: boolean; entries: readonly CycleEntryLink[] }
  /** Why a stub was promised: the promising brief's Purpose. */
  | { kind: "promised"; purpose: RecapPurpose };

/** What a recap is made from. The conversation and the brief are absent until they are read. */
export interface RecapSources {
  read: Pick<CycleRead, "entries">;
  entry: CycleReadEntry;
  conversation?: WorkConversation;
  /** The text of the brief {@link recapBrief} names. */
  brief?: string;
}

/** The brief an entry's recap quotes: its own, or the one that promised it. A spike and a checklist have no recap. */
export function recapBrief(entry: CycleReadEntry): string | undefined {
  if (entry.kind !== undefined) return undefined;
  return entry.stub !== undefined ? entry.stub.briefPath : entry.briefPath;
}

/** The recap's blocks, in order. */
export function arcRecap({ read, entry, conversation, brief }: RecapSources): RecapBlock[] {
  if (entry.kind !== undefined) return [];
  if (entry.stub !== undefined) {
    const purpose = purposeOf(brief, entry.stub);
    return purpose !== null ? [{ kind: "promised", purpose }] : [];
  }
  return [
    waitingBlock(entry, conversation),
    wantedBlock(entry, conversation, brief),
    lastBlock(entry, conversation),
    picturesBlock(conversation),
    nextBlock(read, entry),
  ].filter((block) => block !== null);
}

// ── The blocks ───────────────────────────────────────────────────────────────

/** The question an arc is stopped on, waiting for the user; null when it asks nothing. */
export function arcQuestion(entry: Pick<CycleReadEntry, "arcEntry" | "planEntry">): string | null {
  const question = (entry.arcEntry ?? entry.planEntry)?.arc?.question?.trim() ?? "";
  return question !== "" ? question : null;
}

function waitingBlock(entry: CycleReadEntry, conversation: WorkConversation | undefined): RecapBlock | null {
  const question = arcQuestion(entry);
  if (question === null) return null;
  // The arc stops at its asking, so the newest turn is the one that asked.
  const asked = newest(turnsOf(conversation?.work));
  const from = asked !== undefined
    ? asked.from
    : entry.session !== undefined
      ? { session: entry.session, ...(entry.callsign !== undefined ? { callsign: entry.callsign } : {}) }
      : undefined;
  return { kind: "waiting", question, ...(from !== undefined ? { from } : {}) };
}

function wantedBlock(
  entry: CycleReadEntry,
  conversation: WorkConversation | undefined,
  brief: string | undefined,
): RecapBlock | null {
  const said = firstSaid(conversation?.came_about ?? []);
  const purpose = purposeOf(brief, entry);
  if (said === null && purpose === null) return null;
  return {
    kind: "wanted",
    ...(said !== null ? { said } : {}),
    ...(purpose !== null ? { purpose } : {}),
  };
}

function lastBlock(entry: CycleReadEntry, conversation: WorkConversation | undefined): RecapBlock | null {
  const messages = turnsOf(conversation?.work).flatMap(({ turn, from }) => {
    const prose = turn.items.flatMap((item) => (item.kind === "prose" && item.text.trim() !== "" ? [item.text] : []));
    return prose.slice(-1).map((text) => ({ text, from }));
  });
  const last = newest(messages);
  const quote = last !== undefined ? opening(last.text) : null;
  if (last === undefined || quote === null) return null;
  return { kind: "last", ended: entry.state === "joined", quote, from: last.from };
}

function picturesBlock(conversation: WorkConversation | undefined): RecapBlock | null {
  // Every one of the work's, whichever of its turns are shown beneath.
  const pictures = (conversation?.pictures ?? []).flatMap((one) =>
    one.half === "work" ? [{ picture: one.picture, from: fromOf(one.callsign, one) }] : [],
  );
  return pictures.length > 0 ? { kind: "pictures", pictures } : null;
}

function nextBlock(read: Pick<CycleRead, "entries">, entry: CycleReadEntry): RecapBlock | null {
  const waiting = read.entries.filter((other) => other.openWaits.includes(entry.n));
  if (waiting.length > 0) return { kind: "next", waiting: true, entries: waiting.map(linkTo) };
  const ready = read.entries.filter((other) => other.state === "ready" && other.n !== entry.n);
  // What this arc was holding back is what comes after it; failing that, whatever can start.
  const freed = ready.filter((other) => other.waits.includes(entry.n));
  const after = freed.length > 0 ? freed : ready;
  return after.length > 0 ? { kind: "next", waiting: false, entries: after.map(linkTo) } : null;
}

// ── What they quote ──────────────────────────────────────────────────────────

/** The most of one message a recap quotes, in characters. */
const QUOTE_LENGTH = 480;

function turnsOf(parts: readonly ConversationPart[] | undefined): { turn: ConversationTurn; from: RecapTurn }[] {
  return (parts ?? []).flatMap((part) => part.turns.map((turn) => ({ turn, from: fromOf(part.session?.callsign, turn) })));
}

function fromOf(callsign: string | undefined, turn: Pick<ConversationTurn, "session_id" | "number" | "record" | "opened_at">): RecapTurn {
  return {
    session: turn.session_id,
    ...(callsign !== undefined ? { callsign } : {}),
    turn: turn.number,
    ...(turn.record !== undefined ? { record: turn.record } : {}),
    ...(turn.opened_at !== undefined ? { at: turn.opened_at } : {}),
  };
}

/**
 * The one whose turn opened last. Lines that worked an arc side by side are
 * parts one after another, so the last in order need not be the newest. One
 * with no time holds its place after those before it.
 */
function newest<T extends { from: RecapTurn }>(all: readonly T[]): T | undefined {
  const at = ({ from }: T): number => (from.at !== undefined ? Date.parse(from.at) : Number.NaN);
  return all.reduce<T | undefined>((best, one) => (best === undefined || !(at(one) < at(best)) ? one : best), undefined);
}

/**
 * A command that carries no words of the user's: `/compact`, or
 * `/arc live-list @briefs/live-list-brief.md`.
 */
const BARE_COMMAND = /^\/\S+(\s+[\w-]+)?(\s+@\S+)*$/;

/**
 * The first thing the user said on the way to this work. How it came about
 * opens at the sketch's own first source, so this is what they asked for.
 */
function firstSaid(cameAbout: readonly ConversationPart[]): { quote: RecapQuote; from?: RecapTurn } | null {
  for (const part of cameAbout) {
    // Refused by the server already; a private session is never quoted.
    if (part.unreadable === "private") continue;
    const words = [
      // Kept words stand in for the older segments of a part that are gone.
      ...(part.kept ?? []).map((kept) => ({ text: kept.words, from: undefined })),
      ...turnsOf([part]).flatMap(({ turn, from }) =>
        turn.items.flatMap((item) => (item.kind === "said" ? [{ text: item.text, from }] : [])),
      ),
    ];
    for (const { text, from } of words) {
      if (BARE_COMMAND.test(text.trim())) continue;
      const quote = opening(text);
      if (quote !== null) return { quote, ...(from !== undefined ? { from } : {}) };
    }
  }
  return null;
}

/** The Purpose in the text of a brief, with the file it stands in. */
function purposeOf(text: string | undefined, { brief, briefPath }: Pick<CycleReadEntry, "brief" | "briefPath">): RecapPurpose | null {
  const purpose = text !== undefined ? briefPurpose(text) : null;
  return purpose !== null ? { text: purpose, brief: fileOf(briefPath, brief) } : null;
}

/** The brief's `**Purpose:**` paragraph, or null when it has none. */
export function briefPurpose(brief: string): string | null {
  for (const block of blocksOf(brief)) {
    if (block.fenced) continue;
    const purpose = /^\*\*Purpose:\*\*\s*([\s\S]+)$/.exec(block.text)?.[1].trim();
    if (purpose !== undefined && purpose !== "") return purpose;
  }
  return null;
}

interface Block {
  text: string;
  fenced: boolean;
  start: number;
  end: number;
}

/** A message's blocks: what blank lines part, with a fenced block whole. */
function blocksOf(text: string): Block[] {
  const blocks: Block[] = [];
  let open: { start: number; end: number; fence: string | null } | null = null;
  const close = (): void => {
    if (open === null) return;
    const { start, end, fence } = open;
    blocks.push({ text: text.slice(start, end), fenced: fence !== null, start, end });
    open = null;
  };
  let at = 0;
  for (const line of text.split("\n")) {
    const end = at + line.length;
    const fence = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (open?.fence != null) {
      open.end = end;
      const closes = fence !== undefined && fence.startsWith(open.fence) && line.trim() === fence;
      if (closes) close();
    } else if (fence !== undefined) {
      close();
      open = { start: at, end, fence };
    } else if (line.trim() === "") {
      close();
    } else if (open === null) {
      open = { start: at + (line.length - line.trimStart().length), end, fence: null };
    } else {
      open.end = end;
    }
    at = end + 1;
  }
  close();
  return blocks;
}

/**
 * The opening of a message: its first paragraphs, as many whole ones as fit.
 * A first paragraph too long by itself ends at a sentence. A figure or a code
 * block is neither quoted nor cut into, so the quotation stops before one.
 * Null when there are no words to quote.
 */
export function opening(message: string, length: number = QUOTE_LENGTH): RecapQuote | null {
  const blocks = blocksOf(message);
  const first = blocks.findIndex((block) => !block.fenced);
  if (first === -1) return null;
  const start = blocks[first].start;
  if (blocks[first].end - start > length) {
    return { text: sentencesOf(blocks[first].text, length), cut: true };
  }
  let last = first;
  while (last + 1 < blocks.length && !blocks[last + 1].fenced && blocks[last + 1].end - start <= length) last += 1;
  const cut = first > 0 || last < blocks.length - 1;
  // A heading says nothing without what it heads.
  while (cut && last > first && /^#{1,6}\s/.test(blocks[last].text)) last -= 1;
  return { text: message.slice(start, blocks[last].end).trimEnd(), cut };
}

/** As many whole sentences of a paragraph as fit, else as many whole words. */
function sentencesOf(paragraph: string, length: number): string {
  const within = paragraph.slice(0, length);
  const longest = (ends: RegExp): string | undefined =>
    [...paragraph.slice(0, length + 1).matchAll(ends)]
      .map((end) => within.slice(0, end.index).trimEnd())
      .filter((text) => text !== "" && balanced(text))
      .pop();
  return longest(/(?<=[.!?][)"'”’*`]*)\s|\n/g) ?? longest(/\s/g) ?? within;
}

/** Whether a cut leaves no code span or bold run open, which would restyle what follows it. */
const balanced = (text: string): boolean => text.split("`").length % 2 === 1 && text.split("**").length % 2 === 1;
