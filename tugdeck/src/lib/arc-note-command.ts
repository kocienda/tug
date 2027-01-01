/**
 * arc-note-command.ts — the one reading of an arc-note row's synthetic
 * command, shared by the layers that must agree on it.
 *
 * An arc gesture's quiet line ([P12]) rides the shell ledger as a row whose
 * command is *rendered from the record* by tugcast's `command_for_line`
 * (`arc step <name> done`, `arc create <name>`, `arc mark <name> built`,
 * `arc commit <name>`) — never echoed from an invocation, so the bare verb
 * head is the synthetic tell: a command a user actually typed spells
 * `tugtool arc …`.
 *
 * **Both heads.** The shell ledger is durable and every row written before
 * the word moved carries `arc …` ([F19]); a matcher that claimed only the
 * new head would turn each of those back into an ordinary shell entry — full
 * row, address badge, exit end-state — in a transcript that had rendered it
 * as a quiet line. Nothing writes the retired head any more.
 *
 * Two layers read that tell and must never drift: the command-block registry
 * (`session-arc-note-block.tsx`, which claims the row for quiet rendering)
 * and the transcript absorption pass (`absorbArcNotes` in the
 * code-session-store reducer, which re-seats a restored row inside the turn
 * it narrated). One regex, imported by both.
 *
 * **One gesture reaches the grammar without reaching the matcher.** An arc's
 * finish already has a row — the `/arc-run` receipt tugcast writes from the
 * record — so `note_for_line` deliberately paints no quiet line for it, and a
 * second one would be the doubling this whole report exists to end ([F09]).
 * What changed is the shape that row takes: on the `complete` outcome
 * `SessionArcReceiptBlock` renders the quiet line itself ([B04]), and it
 * composes `arc done <name>` to read the gesture out of this one grammar
 * rather than spelling `Finished · N stages` a second time. So `arc done` is
 * a gesture {@link arcNoteParts} knows and {@link ARC_NOTE_COMMAND} does not
 * claim: nothing writes that command to the shell ledger.
 *
 * **The Wheel's own lines are arc notes too** ([B01]). A pick-up writes
 * `arc resume <name>` and an ending `arc joined <name>` / `arc discarded
 * <name>` through the same channel, so the matcher claims those verbs and
 * the grammar reads them. A stop is the one Wheel row that stays a receipt.
 *
 * So are the runner's own interstitial facts: a compaction (`arc compact
 * <name>`), a boundary prompted past open background jobs (`arc jobs
 * <name>`), and a model switched mid-stage (`arc model <name>`).
 */

export const ARC_NOTE_COMMAND =
  /^(arc|dash) (create|step|mark|commit|resume|joined|discarded|compact|jobs|model|answer|keep-stopped)\s+\S+/;

/** Whether a shell-ledger command is an arc gesture's synthetic quiet line. */
export function matchesArcNote(command: string): boolean {
  return ARC_NOTE_COMMAND.test(command);
}

/**
 * The lines that answer a stop: a pick-up, a join, a discard, the user's
 * answer to an ask, and the user leaving the arc stopped. Only the `arc`
 * head — nothing ever wrote these verbs under `dash`.
 */
const STOP_ANSWER_COMMAND = /^arc (?:resume|joined|discarded|answer|keep-stopped) (\S+)/;

/**
 * The arc a quiet line says went on past a stop, or `null` when the command
 * is not a pick-up or an ending ([B05]). Read off the synthetic command in
 * either seat — a turn's `source: "arc"` system note carries it as `command`,
 * a between-turns row as the shell row's own command — so the supersession
 * pass asks one question of both.
 */
export function arcAnsweredBy(command: string | undefined): string | null {
  if (command === undefined) return null;
  return STOP_ANSWER_COMMAND.exec(command.trim())?.[1] ?? null;
}

/**
 * Whether a quiet line says its arc was picked back up and went on, rather
 * than that it ended or that its stop was answered some other way.
 */
export function isArcPickUp(command: string | undefined): boolean {
  return command !== undefined && /^arc resume \S/.test(command.trim());
}

/**
 * The line's sentence: the server-derived output (`note_for_line`), or the
 * synthetic command for a row old enough to carry none.
 */
export function arcNoteSentence(message: { command: string; output: string }): string {
  const trimmed = message.output.trim();
  return trimmed !== "" ? trimmed : message.command;
}

/**
 * The glyph an arc gesture takes, named rather than imported ([B04]).
 *
 * This module is pure — it is read by the store layer as well as the row, so
 * it must not pull React or `lucide-react` in. The renderer maps these names
 * to components; the mapping here is the decision about *which* shape a
 * gesture wears, and state is carried by shape rather than by hue.
 */
export type ArcNoteGlyph =
  | "Wrench"
  | "CircleCheck"
  | "CircleMinus"
  | "RotateCcw"
  | "Undo2"
  | "GitCommitHorizontal"
  | "ListChecks"
  | "ShipWheel"
  | "RotateCw"
  | "FoldVertical"
  | "Layers"
  | "Cpu"
  | "Reply"
  | "CirclePause";

/**
 * The parts one arc-note row renders: three weights left to right, plus the
 * shape ([B01], [B03]).
 *
 * `name` is present whenever the *command* read, `label` whenever the
 * sentence read too — so a recognised gesture whose sentence did not parse
 * keeps its name and its shape and carries the sentence whole in `subject`,
 * and a command this module does not recognise renders today's shape, the
 * whole sentence under the wheel with neither. Never a blank row, and never
 * a row that has silently dropped text the server sent.
 */
export interface ArcNoteParts {
  /** The arc's name, its own quiet run at the head of the label node. */
  name: string | null;
  /** The bold verb. */
  label: string | null;
  /** The muted tail: a step's title, a round's sha, the instruction. */
  subject: string | null;
  glyph: ArcNoteGlyph;
}

/** What a recognised command says the gesture was. */
type ArcGesture =
  | "created"
  | "run-through"
  | "step-start"
  | "step-done"
  | "step-withdrawn"
  | "step-reset"
  | "step-reopen"
  | "built"
  | "audited"
  | "finished"
  | "resumed"
  | "joined"
  | "discarded"
  | "compacted"
  | "past-jobs"
  | "model"
  | "answered"
  | "left-stopped"
  | "round";

const GLYPHS: Record<ArcGesture, ArcNoteGlyph> = {
  created: "ShipWheel",
  "run-through": "ListChecks",
  "step-start": "Wrench",
  "step-done": "CircleCheck",
  "step-withdrawn": "CircleMinus",
  "step-reset": "RotateCcw",
  "step-reopen": "Undo2",
  built: "ShipWheel",
  audited: "ShipWheel",
  finished: "ShipWheel",
  // The arc turning over again: the rotate glyph, clockwise, so it is never
  // mistaken for a step parked back (`RotateCcw`).
  resumed: "RotateCw",
  joined: "ShipWheel",
  discarded: "ShipWheel",
  compacted: "FoldVertical",
  "past-jobs": "Layers",
  model: "Cpu",
  // The user's own reply to an ask, and the user leaving the arc where it
  // stood: a reply and a pause, never the wheel, because neither is the
  // Wheel's act.
  answered: "Reply",
  "left-stopped": "CirclePause",
  round: "GitCommitHorizontal",
};

/**
 * Which gesture a synthetic command names, and the arc it names it for.
 *
 * The command is the marker ([F05]): tugcast renders it from the record in
 * `command_for_line`, one-to-one with the marker `note_for_line` composed the
 * sentence from. So the gesture is read here and never parsed back out of the
 * rendered prose — a sentence is the server's output, and re-reading it would
 * be the wrong direction.
 *
 * Both heads are claimed for the same reason the matcher claims both: the
 * shell ledger is durable and rows written before the word moved carry
 * `dash …` ([F19]).
 */
function readCommand(command: string): { gesture: ArcGesture; name: string } | null {
  const tokens = command.trim().split(/\s+/);
  const [head, verb, name, sub, flag] = tokens;
  if (head !== "arc" && head !== "dash") return null;
  if (!name) return null;
  switch (verb) {
    case "create":
      return { gesture: "created", name };
    case "done":
      return { gesture: "finished", name };
    case "resume":
      return { gesture: "resumed", name };
    case "joined":
    case "discarded":
      return { gesture: verb, name };
    case "compact":
      return { gesture: "compacted", name };
    case "jobs":
      return { gesture: "past-jobs", name };
    case "model":
      return { gesture: "model", name };
    case "answer":
      return { gesture: "answered", name };
    case "keep-stopped":
      return { gesture: "left-stopped", name };
    case "commit":
      return { gesture: "round", name };
    case "mark":
      return sub === "built" || sub === "audited" ? { gesture: sub, name } : null;
    case "step":
      switch (sub) {
        case "start":
          return { gesture: flag === "--through" ? "run-through" : "step-start", name };
        case "done":
          return { gesture: "step-done", name };
        case "withdraw":
          return { gesture: "step-withdrawn", name };
        case "reset":
          return { gesture: "step-reset", name };
        case "reopen":
          return { gesture: "step-reopen", name };
        default:
          return null;
      }
    default:
      return null;
  }
}

/**
 * The Wheel's own lines: the word each sentence opens with after its
 * `{arc}: ` prefix, and the label it reads as.
 */
const WHEEL_LINES: Record<"resumed" | "joined" | "discarded", [string, string]> = {
  resumed: ["picked back up", "Picked back up"],
  joined: ["joined", "Joined"],
  discarded: ["discarded", "Discarded"],
};

/**
 * The runner's own lines: each sentence's head after its `{arc}: ` prefix
 * opens with this, and its ` · ` clause is the detail. The head itself is the
 * label — it carries the fact (`model → opus`, `prompted past 2 open
 * background job(s)`) — capitalised as the register's bold verb.
 */
const RUNNER_LINES: Record<"compacted" | "past-jobs" | "model", string> = {
  compacted: "compacted",
  "past-jobs": "prompted past ",
  model: "model → ",
};

/**
 * The sentence with its `{arc}: ` prefix taken off, and its ` — ` tail split
 * away.
 *
 * `note_for_line` prefixes the arc's name to every sentence it composes
 * ([F07]) and joins a tail with an em dash. The prefix is stripped against
 * the name the *command* carried rather than against the first colon in the
 * sentence, so a round whose instruction contains a colon is never cut at the
 * wrong place.
 */
function readSentence(
  sentence: string,
  name: string,
): { head: string; tail: string | null; rest: string } {
  const trimmed = sentence.trim();
  const prefix = `${name}: `;
  const rest = trimmed.startsWith(prefix) ? trimmed.slice(prefix.length) : trimmed;
  const at = rest.indexOf(" — ");
  return at === -1
    ? { head: rest, tail: null, rest }
    : { head: rest.slice(0, at), tail: rest.slice(at + 3) || null, rest };
}

/** The `N/M` a step sentence opens with, when it reads. */
function readFraction(head: string): string | null {
  return /^step (\d+\/\d+)\b/.exec(head)?.[1] ?? null;
}

/**
 * The parts an arc-note row renders, from its synthetic command and the
 * server's sentence ([B01]).
 *
 * The command decides the gesture and the glyph; the sentence supplies the
 * tail, which is the only thing the command cannot carry — a step's title, a
 * round's sha, the verbatim instruction. A command this does not recognise,
 * and a sentence that does not read the way its command says it should, both
 * degrade to today's shape rather than to a blank row.
 */
export function arcNoteParts(command: string, sentence: string): ArcNoteParts {
  const read = readCommand(command);
  const whole = sentence.trim();
  if (!read) return { name: null, label: null, subject: whole || null, glyph: "ShipWheel" };

  const { gesture, name } = read;
  const glyph = GLYPHS[gesture];
  const { head, tail, rest } = readSentence(whole, name);
  /**
   * A sentence that did not read: keep the name and the gesture's shape, and
   * show the sentence WHOLE — `rest`, not `head`. The split into head and
   * tail is only meaningful once the sentence has read the way its command
   * says it should; on this path it has not, so honouring it would drop
   * everything past the em dash on exactly the rows least understood.
   */
  const unread: ArcNoteParts = { name, label: null, subject: rest || null, glyph };

  switch (gesture) {
    case "created":
      return { name, label: "Arc opened", subject: null, glyph };
    case "finished": {
      // `Finished · N stages` is one label rather than a label and a subject:
      // it is the event, not a detail under one, so it keeps the register's
      // own semibold whole ([B09]).
      const stages = /^finished · (.+)$/.exec(head)?.[1];
      return stages ? { name, label: `Finished · ${stages}`, subject: null, glyph } : unread;
    }
    case "built":
    case "audited":
      return { name, label: `Marked ${gesture}`, subject: null, glyph };
    case "resumed":
    case "joined":
    case "discarded": {
      // `<arc>: picked back up · <what moved>` and `<arc>: joined · <the
      // retirement>`: the verb is the label, the clause after its ` · ` the
      // subject. The Wheel's sentence, read in the register's three weights.
      const [verb, label] = WHEEL_LINES[gesture];
      const tail = new RegExp(`^${verb} · (.+)$`).exec(rest)?.[1] ?? null;
      if (tail === null && rest !== verb) return unread;
      return { name, label, subject: tail, glyph };
    }
    case "compacted":
    case "past-jobs":
    case "model": {
      const at = rest.indexOf(" · ");
      const said = at === -1 ? rest : rest.slice(0, at);
      if (!said.startsWith(RUNNER_LINES[gesture])) return unread;
      return {
        name,
        label: said.charAt(0).toUpperCase() + said.slice(1),
        subject: at === -1 ? null : rest.slice(at + 3) || null,
        glyph,
      };
    }
    case "run-through": {
      const through = /^run declared (.+)$/.exec(head)?.[1];
      return through ? { name, label: "Run declared", subject: through, glyph } : unread;
    }
    case "answered": {
      // `<arc>: you answered · <the answer>`: the answer is the subject, read
      // from `rest` so an answer carrying ` — ` is kept whole.
      const answer = /^you answered · (.+)$/.exec(rest)?.[1] ?? null;
      return answer !== null ? { name, label: "You answered", subject: answer, glyph } : unread;
    }
    case "left-stopped":
      return rest === "left stopped"
        ? { name, label: "Left stopped", subject: null, glyph }
        : unread;
    case "round": {
      const sha = /^round ([0-9a-f]+)$/.exec(head)?.[1];
      return sha ? { name, label: `Round ${sha}`, subject: tail, glyph } : unread;
    }
    default: {
      const fraction = readFraction(head);
      if (!fraction) return unread;
      // A done's tail is its round's sha, and the sentence parenthesises it.
      if (gesture === "step-done") {
        return {
          name,
          label: `Step ${fraction} closed`,
          subject: /\(([^)]+)\)$/.exec(head)?.[1] ?? null,
          glyph,
        };
      }
      const WORD: Record<string, string> = {
        "step-start": "",
        "step-withdrawn": " withdrawn",
        "step-reset": " parked",
        "step-reopen": " reopened",
      };
      return { name, label: `Step ${fraction}${WORD[gesture]}`, subject: tail, glyph };
    }
  }
}
