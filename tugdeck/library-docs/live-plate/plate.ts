/**
 * plate.ts — a live plate's description, and the strict reader that takes
 * one from JSON.
 *
 * A live plate is a page drawn in the folio's look around a real component
 * (`tuglaws/folio.md`). Its description follows a folio sheet's wherever the
 * two agree, so someone who has written a sheet can write a plate: the same
 * `paper`, `title`, `column` and `colophon`, and a window with a `caption`,
 * a `statement` and `callouts`. Where they differ the plate says so in its
 * own words:
 *
 * - **One window, not rows of them.** A plate shows one component.
 * - **The window holds a `piece` or a `picture`.** A `piece` names the
 *   gallery page of the one component the plate shows, which the plate
 *   mounts live; a `picture` is the still a primitive that cannot draw on
 *   the web shows.
 * - **A callout names its part by `slot`** — the `data-slot` the part
 *   carries in the live page — and `nth`, which of the parts wearing that
 *   slot it is, counting from 1 in the page's order, when there are
 *   several. A still window's callout places its dot by `at`, fractions of
 *   the picture as a sheet's are.
 *
 * Like a sheet, a description gives no coordinates on the page: the plate's
 * layout places every part.
 */

export type PlatePaper = "cream" | "brown";
export type CalloutSide = "left" | "right";

/** The gallery page mounted live in the window. */
export interface PlatePiece {
  /** The gallery page's component id, as `gallery.html?page=` takes it. */
  page: string;
}

export interface PlateCallout {
  name: string;
  note?: string;
  side: CalloutSide;
  /** The `data-slot` of the part, in a live window. */
  slot?: string;
  /** Which part wearing `slot`, counting from 1 in the page's order; the first when absent. */
  nth?: number;
  /** The part's place in a still picture, `[x, y]` fractions from its top left. */
  at?: [number, number];
}

export interface PlateWindow {
  piece?: PlatePiece;
  picture?: string;
  caption: string;
  statement: string;
  callouts: PlateCallout[];
}

export interface PlateNotes {
  head: string;
  lines: string[];
}

export type PlateColumnItem =
  | { heading: string }
  | { legend: string }
  | { key: string }
  | { param: string }
  | { notes: PlateNotes };

export interface Plate {
  tugplate: 1;
  paper: PlatePaper;
  title: string;
  window: PlateWindow;
  column: PlateColumnItem[];
  colophon: string;
}

/** What reading a description found: the plate, or null and every error with its path. */
export interface PlateReading {
  plate: Plate | null;
  errors: string[];
}

const COLUMN_KINDS = ["heading", "legend", "key", "param", "notes"] as const;

type Json = Record<string, unknown>;

function isObject(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isText(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

/** Collects errors as it walks, each with the path to the field at fault. */
class Reader {
  readonly errors: string[] = [];

  fail(path: string, why: string): void {
    this.errors.push(`${path}: ${why}`);
  }

  /** Refuses keys the shape does not have, so a misspelt field is an error rather than a silent absence. */
  only(obj: Json, path: string, keys: readonly string[]): void {
    for (const k of Object.keys(obj)) {
      if (!keys.includes(k)) this.fail(`${path}.${k}`, "is not a field of this shape");
    }
  }

  text(obj: Json, path: string, key: string): string {
    const v = obj[key];
    if (!isText(v)) this.fail(`${path}.${key}`, v === undefined ? "is required" : "must be a non-empty string");
    return isText(v) ? v : "";
  }

  optionalText(obj: Json, path: string, key: string): string | undefined {
    if (obj[key] === undefined) return undefined;
    return this.text(obj, path, key);
  }
}

function readPiece(r: Reader, v: unknown, path: string): PlatePiece | undefined {
  if (!isObject(v)) {
    r.fail(path, "must be an object with a `page`");
    return undefined;
  }
  r.only(v, path, ["page"]);
  return { page: r.text(v, path, "page") };
}

function readAt(r: Reader, v: unknown, path: string): [number, number] | undefined {
  const ok =
    Array.isArray(v) &&
    v.length === 2 &&
    v.every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1);
  if (!ok) {
    r.fail(path, "must be [x, y], each a fraction from 0 to 1");
    return undefined;
  }
  return [v[0] as number, v[1] as number];
}

function readCallout(r: Reader, v: unknown, path: string, still: boolean): PlateCallout {
  const callout: PlateCallout = { name: "", side: "left" };
  if (!isObject(v)) {
    r.fail(path, "must be an object");
    return callout;
  }
  r.only(v, path, ["name", "note", "side", "slot", "nth", "at"]);
  callout.name = r.text(v, path, "name");
  const note = r.optionalText(v, path, "note");
  if (note !== undefined) callout.note = note;
  if (v.side === "left" || v.side === "right") callout.side = v.side;
  else r.fail(`${path}.side`, 'must be "left" or "right"');

  if (still) {
    if (v.slot !== undefined) r.fail(`${path}.slot`, "names a live part; a picture's callout places its dot by `at`");
    if (v.nth !== undefined) r.fail(`${path}.nth`, "counts live parts; a picture's callout places its dot by `at`");
    if (v.at === undefined) r.fail(`${path}.at`, "is required on a picture's callout");
    else {
      const at = readAt(r, v.at, `${path}.at`);
      if (at) callout.at = at;
    }
  } else {
    if (v.at !== undefined) r.fail(`${path}.at`, "places a dot on a picture; a live callout names its part by `slot`");
    const slot = r.text(v, path, "slot");
    if (slot) callout.slot = slot;
    if (v.nth !== undefined) {
      if (typeof v.nth === "number" && Number.isInteger(v.nth) && v.nth >= 1) callout.nth = v.nth;
      else r.fail(`${path}.nth`, "must be a whole number from 1");
    }
  }
  return callout;
}

function readWindow(r: Reader, v: unknown, path: string): PlateWindow {
  const win: PlateWindow = { caption: "", statement: "", callouts: [] };
  if (!isObject(v)) {
    r.fail(path, "must be an object");
    return win;
  }
  r.only(v, path, ["piece", "picture", "caption", "statement", "callouts"]);
  const hasPiece = v.piece !== undefined;
  const hasPicture = v.picture !== undefined;
  if (hasPiece === hasPicture) r.fail(path, "must hold exactly one of `piece` and `picture`");
  if (hasPiece) win.piece = readPiece(r, v.piece, `${path}.piece`);
  if (hasPicture) {
    const picture = r.text(v, path, "picture");
    if (picture) win.picture = picture;
  }
  win.caption = r.text(v, path, "caption");
  win.statement = r.text(v, path, "statement");
  if (v.callouts !== undefined) {
    if (!Array.isArray(v.callouts)) r.fail(`${path}.callouts`, "must be a list");
    else win.callouts = v.callouts.map((c, i) => readCallout(r, c, `${path}.callouts[${i}]`, hasPicture && !hasPiece));
  }
  return win;
}

function readColumnItem(r: Reader, v: unknown, path: string): PlateColumnItem | null {
  if (!isObject(v)) {
    r.fail(path, "must be an object");
    return null;
  }
  const kinds = COLUMN_KINDS.filter((k) => v[k] !== undefined);
  r.only(v, path, COLUMN_KINDS);
  if (kinds.length !== 1) {
    r.fail(path, `must hold exactly one of ${COLUMN_KINDS.map((k) => `\`${k}\``).join(", ")}`);
    return null;
  }
  const kind = kinds[0];
  if (kind !== "notes") {
    const text = r.text(v, path, kind);
    return { [kind]: text } as PlateColumnItem;
  }
  const notes = v.notes;
  const notesPath = `${path}.notes`;
  if (!isObject(notes)) {
    r.fail(notesPath, "must be an object with a `head` and `lines`");
    return null;
  }
  r.only(notes, notesPath, ["head", "lines"]);
  const head = r.text(notes, notesPath, "head");
  const lines = notes.lines;
  if (!Array.isArray(lines) || lines.length === 0 || !lines.every(isText)) {
    r.fail(`${notesPath}.lines`, "must be a non-empty list of non-empty strings");
    return null;
  }
  return { notes: { head, lines: lines as string[] } };
}

/** Reads a description strictly: every error, each with its path, or the plate. */
export function readPlate(input: unknown): PlateReading {
  const r = new Reader();
  if (!isObject(input)) return { plate: null, errors: ["plate: must be a JSON object"] };
  r.only(input, "plate", ["tugplate", "paper", "title", "window", "column", "colophon"]);
  if (input.tugplate !== 1) r.fail("plate.tugplate", "must be the number 1");
  let paper: PlatePaper = "cream";
  if (input.paper === "cream" || input.paper === "brown") paper = input.paper;
  else r.fail("plate.paper", 'must be "cream" or "brown"');
  const title = r.text(input, "plate", "title");
  const window = readWindow(r, input.window, "plate.window");
  const column: PlateColumnItem[] = [];
  if (!Array.isArray(input.column)) r.fail("plate.column", "must be a list");
  else
    input.column.forEach((item, i) => {
      const read = readColumnItem(r, item, `plate.column[${i}]`);
      if (read) column.push(read);
    });
  const colophon = r.text(input, "plate", "colophon");
  if (r.errors.length > 0) return { plate: null, errors: r.errors };
  return { plate: { tugplate: 1, paper, title, window, column, colophon }, errors: [] };
}

/** Which of the five kinds a column item is. */
export function columnKind(item: PlateColumnItem): (typeof COLUMN_KINDS)[number] {
  return COLUMN_KINDS.find((k) => k in item)!;
}

/**
 * Whether each column item stands after a blank line: the folio's rule that
 * a heading or a run of notes after anything else is preceded by one blank
 * legend line.
 */
export function columnSpacing(column: readonly PlateColumnItem[]): boolean[] {
  return column.map((item, i) => {
    if (i === 0) return false;
    const kind = columnKind(item);
    return kind === "heading" || kind === "notes";
  });
}
