/**
 * work-conversation — the conversation behind an arc or a sketch, as tugcast's
 * `GET /api/conversation` answers it (`work_conversation.rs`).
 *
 * It has two halves: how the work came about, and the work itself. Each is a
 * list of parts, one per line of work, in the order they are read. A part that
 * could not be read says why, and may still hold turns, or the words a sketch
 * kept of it. The server decides what may be read, so nothing here is private.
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
  /** A run of tool calls with nothing said or shown between them. */
  | { kind: "tools"; count: number }
  /** A picture, by the reference its bytes are asked for with. */
  | { kind: "picture"; picture: string; media_type: string; pasted: boolean };

export type ConversationPicture = Extract<ConversationItem, { kind: "picture" }>;

export interface ConversationTurn {
  /** The segment that holds it: what a link to the turn and a request for its pictures name. */
  session_id: string;
  /** Its number in that segment. */
  number: number;
  /** The id of the record that opened it, by which the Session card knows the same turn. */
  record?: string;
  opened_at?: string;
  last_at?: string;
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
  unreadable?: ConversationUnreadable;
  /** What a sketch kept of the user's words in turns that are no longer on disk. */
  kept?: readonly { turn: number; words: string }[];
  /** The line is taking a turn on the arc now, which is told whole once it has ended. */
  working?: boolean;
}

export interface WorkConversation {
  came_about: readonly ConversationPart[];
  /** Empty for a sketch, and for an arc that has not started. */
  work: readonly ConversationPart[];
}

// ── Asking for it ────────────────────────────────────────────────────────────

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
    case "picture":
      return isText(value.picture) && isText(value.media_type) && typeof value.pasted === "boolean";
    default:
      return false;
  }
}

const isTurn = (value: unknown): value is ConversationTurn =>
  isRecord(value) &&
  isText(value.session_id) &&
  isNumber(value.number) &&
  isOptional(value.record, isText) &&
  isOptional(value.opened_at, isText) &&
  isOptional(value.last_at, isText) &&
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
  isOptional(value.unreadable, (why) => why === "private" || why === "missing" || why === "unrecorded") &&
  isOptional(value.kept, (kept) => Array.isArray(kept) && kept.every(isKept)) &&
  isOptional(value.working, (working) => typeof working === "boolean");

/**
 * The answer, or null when it is not one. It is taken whole or not at all: a
 * conversation with a piece quietly missing would read as though nothing had
 * been said there.
 */
export function readWorkConversation(value: unknown): WorkConversation | null {
  if (!isRecord(value)) return null;
  const { came_about, work } = value;
  if (!Array.isArray(came_about) || !came_about.every(isPart)) return null;
  if (!Array.isArray(work) || !work.every(isPart)) return null;
  return { came_about, work };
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
 */
export function mergeConversation(was: WorkConversation, now: WorkConversation): WorkConversation {
  const came_about = keepAlike(was.came_about, now.came_about, keepPart);
  const work = keepAlike(was.work, now.work, keepPart);
  return came_about === was.came_about && work === was.work ? was : { came_about, work };
}

// ── Laying it out ────────────────────────────────────────────────────────────

/** What one speaker did in a turn without the other between. */
export interface ConversationEntry {
  kind: "entry";
  who: "you" | "model";
  turn: ConversationTurn;
  /** It is the first thing in its turn, so the turn's own time is its time. */
  opens: boolean;
  items: readonly Extract<ConversationItem, { kind: "said" | "prose" | "tools" | "picture" }>[];
}

/** One row of a part, in the order they are read. */
export type ConversationRow =
  | ConversationEntry
  | { kind: "stage"; turn: ConversationTurn; stage: Extract<ConversationItem, { kind: "stage" }> }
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

/** Why a part, or some of it, is not here. */
export function unreadableWords(part: Pick<ConversationPart, "unreadable" | "turns">): string | null {
  const some = part.turns.length > 0;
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
export const conversationPictures = ({ came_about, work }: WorkConversation): ShownPicture[] =>
  [...came_about, ...work].flatMap((part) =>
    part.turns.flatMap((turn) =>
      turn.items.flatMap((item) => (item.kind === "picture" ? [shownPicture(item, turn.session_id, turn.number)] : [])),
    ),
  );
