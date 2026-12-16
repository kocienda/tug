/**
 * `prompt-offer-text` — the text a `tugprompt` offer sends, and where it
 * sends it.
 *
 * A `tugprompt` fence is a prompt the model wrote for the user to give to a
 * session. A model that hard-wraps a paragraph inside a fence puts real
 * newlines in it, and a composer takes every one of them as a break, so a
 * paragraph pasted from it breaks partway through its sentences. Every way
 * out of an offer — Use here, Open in New Session, Copy — sends the text through
 * {@link reflowPrompt}, which joins the lines inside a paragraph into one and
 * leaves the structure of the prompt exactly as written: blank lines, list
 * items, headings, quotes, tables, hard breaks, and the inside of any code
 * the prompt quotes.
 *
 * A fence's opening line may name the checkout the prompt runs in, as
 * `project=<absolute path>`; {@link parsePromptFenceInfo} reads it.
 *
 * Pure: no DOM, no store.
 *
 * @module lib/prompt-offer-text
 */

/** What a `tugprompt` fence's opening line says beyond its language. */
export interface PromptFenceInfo {
  /** The absolute path of the checkout the prompt runs in, or `null` when
   *  the fence names none (or names one that is not absolute), in which case
   *  the prompt runs in the card's own project. */
  project: string | null;
}

/** One `key=value` attribute of an info string; the value bare or quoted. */
const INFO_ATTR = /([A-Za-z][\w-]*)=(?:"([^"]*)"|'([^']*)'|(\S+))/g;

/**
 * Read a `tugprompt` fence's info string — the text after the opening
 * fence, language included or not — for the project it names.
 *
 * `tugprompt project=/work/eucit` names `/work/eucit`; a path with a space
 * in it is quoted, `project="/work/my app"`. A relative path names nothing,
 * because a prompt's project has to mean the same checkout wherever the
 * transcript is read.
 */
export function parsePromptFenceInfo(info: string | null | undefined): PromptFenceInfo {
  let project: string | null = null;
  if (info) {
    for (const m of info.matchAll(INFO_ATTR)) {
      if (m[1].toLowerCase() !== "project") continue;
      const value = (m[2] ?? m[3] ?? m[4] ?? "").trim();
      project = value.startsWith("/") ? value.replace(/(.)\/+$/, "$1") : null;
    }
  }
  return { project };
}

/** A code fence's opening line: indent, then three or more backticks or
 *  tildes. A backtick fence's info string may hold no backtick. */
const FENCE_OPEN = /^(\s*)(`{3,}|~{3,})(.*)$/;
/** A list item's marker, after any indentation. */
const LIST_ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])(?:\s|$)/;
/** An ATX heading. */
const HEADING = /^\s{0,3}#{1,6}(?:\s|$)/;
/** A thematic break, or a setext heading's underline. */
const RULE = /^\s{0,3}(?:(?:[-*_][ \t]*){3,}|=+[ \t]*)$/;
/** A block quote line. */
const QUOTE = /^\s{0,3}>/;
/** A table row. */
const TABLE_ROW = /^\s*\|/;
/** A line ending in a hard break: two spaces, or a backslash. */
const HARD_BREAK = /(?: {2,}|\\)$/;

/** Whether a line starts a block of its own, rather than continuing the
 *  paragraph or list item above it. */
function startsBlock(line: string): boolean {
  return (
    LIST_ITEM.test(line) ||
    HEADING.test(line) ||
    RULE.test(line) ||
    QUOTE.test(line) ||
    TABLE_ROW.test(line)
  );
}

/** Whether a line, once written, can take the next line onto its end:
 *  paragraph text or a list item's text, never a structural line. */
function takesContinuation(line: string): boolean {
  if (line.trim() === "" || HARD_BREAK.test(line)) return false;
  if (HEADING.test(line) || RULE.test(line) || QUOTE.test(line)) return false;
  if (TABLE_ROW.test(line)) return false;
  return true;
}

/** Leading spaces, a tab counting as four. */
function indentOf(line: string): number {
  let n = 0;
  for (const ch of line) {
    if (ch === " ") n += 1;
    else if (ch === "\t") n += 4;
    else break;
  }
  return n;
}

/**
 * A prompt with every hard-wrapped paragraph joined onto one line.
 *
 * A line joins the one above it when that one is paragraph or list-item text
 * and this one starts no block of its own; the two meet at one space, and
 * the joined line keeps the first line's indentation. Everything else is
 * written as it came:
 *
 * - a blank line, which ends the paragraph;
 * - a list item, heading, rule, quote or table row, which starts its own
 *   line;
 * - a line ending in a hard break, whose newline is the author's;
 * - the inside of a fenced code block, to its closing fence (or to the end,
 *   when it never closes), and an indented code block after a blank line.
 *
 * Line endings are normalised to `\n`, and trailing whitespace on a line
 * that took a join is trimmed. The text's own leading and trailing blank
 * lines are kept, since what a sender does with them is the sender's call.
 */
export function reflowPrompt(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  /** The closing fence the current code block waits for, or null. */
  let fence: { char: string; length: number } | null = null;
  /** Inside an indented code block. */
  let indentedCode = false;
  /** Whether the last written line may take the next one onto its end. */
  let open = false;
  /** Whether the last non-blank block was a list item, which makes an
   *  indented paragraph after a blank its continuation, not code. */
  let inList = false;
  let prevBlank = true;

  for (const line of lines) {
    if (fence) {
      out.push(line);
      const m = FENCE_OPEN.exec(line);
      if (
        m &&
        m[2][0] === fence.char &&
        m[2].length >= fence.length &&
        m[3].trim() === ""
      ) {
        fence = null;
      }
      continue;
    }

    const blank = line.trim() === "";

    if (indentedCode) {
      if (blank || indentOf(line) >= 4) {
        out.push(line);
        prevBlank = blank;
        continue;
      }
      indentedCode = false;
    }

    if (blank) {
      out.push(line);
      open = false;
      prevBlank = true;
      continue;
    }

    const opener = FENCE_OPEN.exec(line);
    if (opener && !(opener[2][0] === "`" && opener[3].includes("`"))) {
      out.push(line);
      fence = { char: opener[2][0], length: opener[2].length };
      open = false;
      prevBlank = false;
      continue;
    }

    if (prevBlank && !inList && indentOf(line) >= 4) {
      out.push(line);
      indentedCode = true;
      open = false;
      prevBlank = false;
      continue;
    }

    if (open && !startsBlock(line)) {
      const head = out[out.length - 1].replace(/\s+$/, "");
      const joined = `${head} ${line.trim()}`;
      out[out.length - 1] = joined;
      open = takesContinuation(joined);
      prevBlank = false;
      continue;
    }

    out.push(line);
    if (LIST_ITEM.test(line)) inList = true;
    else if (indentOf(line) === 0 && !startsBlock(line)) inList = false;
    else if (HEADING.test(line) || RULE.test(line)) inList = false;
    open = takesContinuation(line);
    prevBlank = false;
  }

  return out.join("\n");
}
