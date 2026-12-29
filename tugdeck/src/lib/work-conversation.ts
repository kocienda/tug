/**
 * work-conversation — an excerpt of the conversation behind an arc or a
 * sketch, as tugcast's `GET /api/conversation` answers it
 * (`work_conversation.rs`).
 *
 * It has two halves: how the work came about, and the work itself. Each is a
 * list of parts, one per line of work, in the order they are read. A part that
 * could not be read says why, and may still hold turns, or the words a sketch
 * kept of it. The server decides what may be read, so nothing here is private.
 *
 * Every shown word is verbatim, and every omission is a mark: a
 * {@link ConversationGap} between turns, and a `left_out` item inside one.
 * {@link leftOutUrl} asks for what a mark stands for.
 *
 * Pure: no React, no DOM, and no store.
 *
 * @module lib/work-conversation
 */

/** One thing in a turn, in the order it happened. */
export type ConversationItem =
  /** The user's own words, whole. */
  | { kind: "said"; text: string }
  /** A stage of an arc began here. */
  | { kind: "stage"; stage: string; arc: string; step?: number }
  /** Something the user landed since the turn before. */
  | { kind: "landing"; text: string }
  /** The model's prose, whole, as markdown. */
  | { kind: "prose"; text: string }
  /** A run of tool calls with nothing said or shown between them. Only in what a mark stands for. */
  | { kind: "tools"; count: number }
  /** What a shown turn leaves out here: passages of the model's prose, and the calls they stood among. */
  | { kind: "left_out"; passages: number; calls: number }
  /** A picture, by the reference its bytes are asked for with. */
  | { kind: "picture"; picture: string; media_type: string; pasted: boolean };

export type ConversationPicture = Extract<ConversationItem, { kind: "picture" }>;
export type ConversationStage = Extract<ConversationItem, { kind: "stage" }>;
export type ConversationLeftOut = Extract<ConversationItem, { kind: "left_out" }>;

/** Turns `first` to `last` of one session. */
export interface ConversationSpan {
  session_id: string;
  first: number;
  last: number;
}

/** The turns that are not shown between two that are. */
export interface ConversationGap {
  turns: number;
  /** How many of them are in a history that is no longer on disk. */
  gone?: number;
  /** Where the rest are, in order. None when all are gone. */
  spans: readonly ConversationSpan[];
}

export interface ConversationTurn {
  /** The segment that holds it: what a link to the turn and a request for its pictures name. */
  session_id: string;
  /** Its number in that segment. */
  number: number;
  /** The id of the record that opened it, by which the Session card knows the same turn. */
  record?: string;
  opened_at?: string;
  /** When it ended. */
  last_at?: string;
  /** The model that answered, by its id. */
  model?: string;
  left_out_before?: ConversationGap;
  /** Its history is no longer on disk and this is the copy that was kept, so its marks cannot be opened. */
  gone?: boolean;
  items: readonly ConversationItem[];
}

/** The session a part is headed by. */
export interface ConversationSession {
  session_id: string;
  callsign?: string;
  project_dir: string;
}

/** Why a part, or some of it, could not be read. */
export type ConversationUnreadable = "private" | "missing" | "unrecorded";

/** One line of work's share of the conversation. */
export interface ConversationPart {
  /** Absent when no session may be named. */
  session?: ConversationSession;
  turns: readonly ConversationTurn[];
  /** What is not shown after the last shown turn, or of the whole part when none is. */
  left_out_after?: ConversationGap;
  unreadable?: ConversationUnreadable;
  /** What a sketch kept of the user's words in turns that are no longer on disk. */
  kept?: readonly { turn: number; words: string }[];
  /** The line is taking a turn on the arc now, which is told whole once it has ended. */
  working?: boolean;
}

/** A picture of the conversation, and the turn it was shown in. */
export interface ConversationPictureShown {
  half: "came_about" | "work";
  session_id: string;
  callsign?: string;
  number: number;
  record?: string;
  opened_at?: string;
  picture: ConversationPicture;
}

export interface WorkConversation {
  came_about: readonly ConversationPart[];
  /** When the turns shown of how it came about were chosen. Absent while a rule shows them. */
  came_about_picked?: string;
  /** Empty for a sketch, and for an arc that has not started. */
  work: readonly ConversationPart[];
  /** Every picture there is, in the order they are read, those in turns that are not shown included. */
  pictures: readonly ConversationPictureShown[];
}

// ── Asking for it ────────────────────────────────────────────────────────────

/** "Conversation · 3 turns of 10": how many turns are shown, of how many there are. */

export function conversationWords({ came_about, work }: Pick<WorkConversation, "came_about" | "work">): string {
  let shown = 0;
  let left = 0;
  for (const part of [...came_about, ...work]) {
    shown += part.turns.length;
    left += part.left_out_after?.turns ?? 0;
    for (const turn of part.turns) left += turn.left_out_before?.turns ?? 0;
  }
  if (shown + left === 0) return "Conversation";
  return `Conversation · ${shown} ${shown === 1 ? "turn" : "turns"}${left > 0 ? ` of ${shown + left}` : ""}`;
}

/** Whose conversation is asked for: a record, never a session or a file. */
export type ConversationSubject = { cycle: string; entry: number } | { sketch: string };

/** Whose conversation an entry is asked for by. Promised work has had none yet, and a spike or a checklist is no arc. */
export const entrySubject = (
  cycle: string,
  entry: { n: number; kind?: unknown; stub?: unknown },
): ConversationSubject | undefined =>
  entry.kind === undefined && entry.stub === undefined ? { cycle, entry: entry.n } : undefined;

const subjectQuery = (subject: ConversationSubject): URLSearchParams =>
  new URLSearchParams(
    "sketch" in subject ? { sketch: subject.sketch } : { cycle: subject.cycle, entry: String(subject.entry) },
  );

export const conversationUrl = (subject: ConversationSubject): string => `/api/conversation?${subjectQuery(subject)}`;

/** Where the turns of one span of a gap are; or, given a `mark`, what that one of the span's first turn stands for, counted from 0. */
export function leftOutUrl(subject: ConversationSubject, { session_id, first, last }: ConversationSpan, mark?: number): string {
  const query = subjectQuery(subject);
  query.set("session", session_id);
  query.set("first", String(first));
  query.set("last", String(last));
  if (mark !== undefined) query.set("mark", String(mark));
  return `/api/conversation/left-out?${query}`;
}

/** Where one picture's bytes are. The subject goes with it, because it is what the server admits the picture by. */
export function conversationPictureUrl(subject: ConversationSubject, session: string, picture: string): string {
  const query = subjectQuery(subject);
  query.set("session", session);
  query.set("picture", picture);
  return `/api/conversation/picture?${query}`;
}

// ── Reading the answer ───────────────────────────────────────────────────────

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string";
const isNumber = (value: unknown): value is number => typeof value === "number";
const isOptional = (value: unknown, is: (value: unknown) => boolean): boolean => value === undefined || is(value);

function isItem(value: unknown): value is ConversationItem {
  if (!isRecord(value)) return false;
  switch (value.kind) {
    case "said":
    case "landing":
    case "prose":
      return isText(value.text);
    case "stage":
      return isText(value.stage) && isText(value.arc) && isOptional(value.step, isNumber);
    case "tools":
      return isNumber(value.count);
    case "left_out":
      return isNumber(value.passages) && isNumber(value.calls);
    case "picture":
      return isText(value.picture) && isText(value.media_type) && typeof value.pasted === "boolean";
    default:
      return false;
  }
}

const isSpan = (value: unknown): boolean =>
  isRecord(value) && isText(value.session_id) && isNumber(value.first) && isNumber(value.last);

const isGap = (value: unknown): value is ConversationGap =>
  isRecord(value) &&
  isNumber(value.turns) &&
  isOptional(value.gone, isNumber) &&
  Array.isArray(value.spans) &&
  value.spans.every(isSpan);

const isTurn = (value: unknown): value is ConversationTurn =>
  isRecord(value) &&
  isText(value.session_id) &&
  isNumber(value.number) &&
  isOptional(value.record, isText) &&
  isOptional(value.opened_at, isText) &&
  isOptional(value.last_at, isText) &&
  isOptional(value.model, isText) &&
  isOptional(value.left_out_before, isGap) &&
  isOptional(value.gone, (gone) => typeof gone === "boolean") &&
  Array.isArray(value.items) &&
  value.items.every(isItem);

const isSession = (value: unknown): value is ConversationSession =>
  isRecord(value) && isText(value.session_id) && isOptional(value.callsign, isText) && isText(value.project_dir);

const isKept = (value: unknown): boolean => isRecord(value) && isNumber(value.turn) && isText(value.words);

const isPart = (value: unknown): value is ConversationPart =>
  isRecord(value) &&
  isOptional(value.session, isSession) &&
  Array.isArray(value.turns) &&
  value.turns.every(isTurn) &&
  isOptional(value.left_out_after, isGap) &&
  isOptional(value.unreadable, (why) => why === "private" || why === "missing" || why === "unrecorded") &&
  isOptional(value.kept, (kept) => Array.isArray(kept) && kept.every(isKept)) &&
  isOptional(value.working, (working) => typeof working === "boolean");

const isPicture = (value: unknown): value is ConversationPictureShown =>
  isRecord(value) &&
  (value.half === "came_about" || value.half === "work") &&
  isText(value.session_id) &&
  isOptional(value.callsign, isText) &&
  isNumber(value.number) &&
  isOptional(value.record, isText) &&
  isOptional(value.opened_at, isText) &&
  isItem(value.picture) &&
  value.picture.kind === "picture";

/**
 * The answer, or null when it is not one. It is taken whole or not at all: a
 * conversation with a piece quietly missing would read as though nothing had
 * been said there.
 */
export function readWorkConversation(value: unknown): WorkConversation | null {
  if (!isRecord(value)) return null;
  const { came_about, came_about_picked, work, pictures } = value;
  if (!Array.isArray(came_about) || !came_about.every(isPart)) return null;
  if (!Array.isArray(work) || !work.every(isPart)) return null;
  if (!Array.isArray(pictures) || !pictures.every(isPicture)) return null;
  if (came_about_picked !== undefined && !isText(came_about_picked)) return null;
  return { came_about, ...(came_about_picked !== undefined ? { came_about_picked } : {}), work, pictures };
}

/** What a mark stands for: turns, or what one turn left out. `gone`: it can no longer be read. */
export type LeftOut =
  | { kind: "turns"; turns: readonly ConversationTurn[] }
  | { kind: "items"; items: readonly ConversationItem[] }
  | { kind: "gone" };

/** The answer at a {@link leftOutUrl}, or null when it is not one. */
export function readLeftOut(value: unknown): LeftOut | null {
  if (!isRecord(value)) return null;
  switch (value.kind) {
    case "turns":
      return Array.isArray(value.turns) && value.turns.every(isTurn) ? { kind: "turns", turns: value.turns } : null;
    case "items":
      return Array.isArray(value.items) && value.items.every(isItem) ? { kind: "items", items: value.items } : null;
    case "gone":
      return { kind: "gone" };
    default:
      return null;
  }
}

// ── Reading it again ─────────────────────────────────────────────────────────

const alike = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/** `now`, with each thing that says what `was` said there being the one that was there. */
function keepAlike<T>(was: readonly T[], now: readonly T[], keep: (was: T, now: T) => T): readonly T[] {
  const kept = now.map((one, i) => (i < was.length ? keep(was[i], one) : one));
  return kept.length === was.length && kept.every((one, i) => one === was[i]) ? was : kept;
}

function keepPart(was: ConversationPart, now: ConversationPart): ConversationPart {
  const turns = keepAlike(was.turns, now.turns, (a, b) => (alike(a, b) ? a : b));
  const part = { ...now, turns };
  return turns === was.turns && alike(was, part) ? was : part;
}

/**
 * A conversation read again, as what was read before with what is new in it.
 * What has not changed is the same object, so nothing already drawn is drawn
 * again, and one with nothing new is the one there was.
 *
 * Turns chosen anew for how it came about wait for the next opening, so what
 * is being read is not exchanged for other turns. One made private since does
 * not wait.
 */
export function mergeConversation(was: WorkConversation, now: WorkConversation): WorkConversation {
  const hidden = now.came_about.some((part) => part.unreadable === "private");
  const chosenAnew = now.came_about_picked !== undefined && now.came_about_picked !== was.came_about_picked;
  const { came_about: told, came_about_picked } = chosenAnew && !hidden ? was : now;
  const came_about = keepAlike(was.came_about, told, keepPart);
  const work = keepAlike(was.work, now.work, keepPart);
  const pictures = keepAlike(was.pictures, now.pictures, (a, b) => (alike(a, b) ? a : b));
  if (came_about === was.came_about && work === was.work && pictures === was.pictures) return was;
  return { came_about, ...(came_about_picked !== undefined ? { came_about_picked } : {}), work, pictures };
}

// ── Laying it out ────────────────────────────────────────────────────────────

/** A shown turn, or a gap, by a key that holds as the conversation goes on. */
export type ConversationPartRow =
  | { key: string; turn: ConversationTurn; gap?: undefined }
  | { key: string; gap: ConversationGap; turn?: undefined };

/**
 * A part's turns with its gaps between them. A gap goes by the turn before it:
 * on a running arc the turn after it is replaced by a newer one, and a gap
 * that has been opened stays open and grows.
 */
export function conversationPartRows(
  { turns, left_out_after }: Pick<ConversationPart, "turns" | "left_out_after">,
  keyOf: (session: string, turn: number) => string,
): ConversationPartRow[] {
  const rows: ConversationPartRow[] = [];
  let after = "";
  const addGap = (gap: ConversationGap | undefined): void => {
    if (gap !== undefined) rows.push({ key: `after ${after}`, gap });
  };
  for (const turn of turns) {
    addGap(turn.left_out_before);
    after = keyOf(turn.session_id, turn.number);
    rows.push({ key: after, turn });
  }
  addGap(left_out_after);
  return rows;
}

/** What one speaker did in a turn without the other between. */
export interface ConversationEntry {
  kind: "entry";
  who: "you" | "model";
  turn: ConversationTurn;
  /** It is the first thing in its turn, so the turn's own time is its time. */
  opens: boolean;
  items: readonly Extract<ConversationItem, { kind: "said" | "prose" | "tools" | "left_out" | "picture" }>[];
}

/** One row of a part, in the order they are read. */
export type ConversationRow =
  | ConversationEntry
  | { kind: "stage"; turn: ConversationTurn; stage: ConversationStage }
  | { kind: "landing"; turn: ConversationTurn; text: string };

/** A part's turns as rows: a stage and a landing each alone, and the rest gathered by who it is from. */
export function conversationRows(turns: readonly ConversationTurn[]): ConversationRow[] {
  return turns.flatMap((turn) => {
    const rows: ConversationRow[] = [];
    let open: { who: ConversationEntry["who"]; items: ConversationEntry["items"][number][] } | null = null;
    let first = true;
    for (const item of turn.items) {
      if (item.kind === "stage" || item.kind === "landing") {
        open = null;
        rows.push(item.kind === "stage" ? { kind: "stage", turn, stage: item } : { kind: "landing", turn, text: item.text });
        // A landing came before the turn; a stage is what opened it.
        if (item.kind === "stage") first = false;
        continue;
      }
      const who = item.kind === "said" || (item.kind === "picture" && item.pasted) ? "you" : "model";
      if (open === null || open.who !== who) {
        open = { who, items: [] };
        rows.push({ kind: "entry", who, turn, opens: first, items: open.items });
        first = false;
      }
      open.items.push(item);
    }
    return rows;
  });
}

/** What a stage's opening is headed. */
export function stageWords({ stage, step }: { stage: string; step?: number }): string {
  switch (stage) {
    case "devise":
      return "Devise a plan";
    case "review":
      return "Review the plan";
    case "audit":
      return "Audit the arc";
    default: {
      const verb = `${stage.slice(0, 1).toUpperCase()}${stage.slice(1)}`;
      return step !== undefined ? `${verb} Step ${step}` : verb;
    }
  }
}

export const toolCallsWords = (count: number): string => (count === 1 ? "1 tool call" : `${count} tool calls`);

/** What a mark inside a turn says it stands for. */
export function leftOutWords({ passages, calls }: { passages: number; calls: number }): string {
  const said = passages > 0 ? [passages === 1 ? "1 passage" : `${passages} passages`] : [];
  return `… ${[...said, ...(calls > 0 ? [toolCallsWords(calls)] : [])].join(", ")}`;
}

/** What a gap says it stands for, and how much of that can no longer be read. */
export function gapWords({ turns, gone = 0 }: ConversationGap): string {
  const count = turns === 1 ? "… 1 turn" : `… ${turns} turns`;
  if (gone === 0) return count;
  return `${count}, ${gone < turns ? `${gone} ` : ""}no longer on this Mac`;
}

/** Why a part, or some of it, is not here. */
export function unreadableWords(part: Pick<ConversationPart, "unreadable" | "turns" | "left_out_after">): string | null {
  const some = part.turns.length > 0 || (part.left_out_after?.spans.length ?? 0) > 0;
  switch (part.unreadable) {
    case undefined:
      return null;
    case "private":
      return some ? "Some of this was in a private session." : "This was in a private session.";
    case "missing":
      return some ? "Some of this session's history is no longer on this Mac." : "This session's history is no longer on this Mac.";
    case "unrecorded":
      return some ? "Tug has no record of the session some of this was in." : "Tug has no record of the session this was in.";
  }
}

/** One picture of the conversation, and the key its thumbnails and its full-size view share. */
export interface ShownPicture {
  key: string;
  picture: ConversationPicture;
  session: string;
  turn: number;
}

export const shownPicture = (picture: ConversationPicture, session: string, turn: number): ShownPicture => ({
  key: `${session}:${picture.picture}`,
  picture,
  session,
  turn,
});

/** Every picture, in the order they are read. */
export const conversationPictures = ({ pictures }: WorkConversation): ShownPicture[] =>
  pictures.map(({ picture, session_id, number }) => shownPicture(picture, session_id, number));
