/**
 * library-docs — the component showcase's pages, read from hand-written page
 * sources and the component census.
 *
 * Each documented primitive has one **page source**, a directory
 * `tugdeck/library-docs/pages/<id>/` named by the primitive's census id
 * (`tug-badge`). It holds two files a person writes:
 *
 *  - `page.md` — the primitive's description, in Markdown, and under an
 *    optional `## Props` heading one sentence per prop, keyed by the prop's
 *    name (`` - `emphasis`: How loudly the badge reads. ``);
 *  - `plate.json` — the plate description: which gallery piece the live
 *    plate's window holds, its caption and callouts, and the column beside
 *    it.
 *
 * Everything else on a page is computed: the API table comes from the
 * census entry, with each prop sentence joined to its row by name. The
 * generator writes one page document per page source to
 * `tugdeck/library-docs/generated/<id>.json`, which is checked in and records
 * a hash of the inputs it was made from, so a stale page can be told apart
 * without regenerating it. `tugdeck/library-docs/pages/README.md` is the
 * layout for a person writing a page source.
 *
 * Reading a page source never throws over its content: it returns either the
 * parsed page or every error it found, each naming the repo-relative file and
 * the field, so one run reports every problem at once.
 *
 * Every function here is a pure function of paths and text, so the tests
 * drive them over fixture strings — save the three that read the disk by
 * design: `generatorHash` reads this module's own bytes, and
 * `readPageSource` and `currentInputHash` read a checkout.
 *
 * @module scripts/library-docs
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { gather } from "./component-audit-gather";
import {
  censusEntryJson,
  MEMBER_HEAD,
  type PrimitiveSurface,
  type SurfaceMember,
  type SurfaceType,
} from "./component-census";
import { blankComments } from "./component-conformance";

/** One problem with a page source: the file, the field within it, and what is wrong. */
export interface DocsError {
  /** Repo-relative: `tugdeck/library-docs/pages/tug-badge/plate.json`. */
  file: string;
  /** A JSON path (`window.callouts[1].slot`) or a Markdown locus (`Props: iconsize`). */
  field: string;
  message: string;
}

/** The one-line form an error is reported in. */
export function formatDocsError(e: DocsError): string {
  return `${e.file}: ${e.field}: ${e.message}`;
}

/** One prop sentence of `page.md`: the prop's name and what the page says of it. */
export interface PropSentence {
  name: string;
  sentence: string;
}

/** A parsed `page.md`. */
export interface PageMd {
  /** The description Markdown, trimmed; never empty. */
  description: string;
  /** The prop sentences, in the order the file gives them. */
  props: PropSentence[];
}

const PROPS_HEADING = "## Props";
const PROP_LINE = /^- `([A-Za-z_$][\w$]*(?:-[\w$]+)*)`: (.+)$/;
const COMMENT_LINE = /^<!--.*-->$/;
const FENCE = /^(```|~~~)/;

/**
 * Parse a `page.md`. Leading lines that are blank or a whole one-line HTML
 * comment are skipped. The description is every line up to the `## Props`
 * heading, or the end of the file, trimmed, and must not be empty. Under
 * `## Props` each non-blank line is `` - `<name>`: <sentence> ``, and a name
 * may be given once. Any other `## ` heading is an error; `#` and `###`
 * headings, and anything inside a fenced code block, are prose.
 */
export function parsePageMd(text: string, file: string): { page: PageMd } | { errors: DocsError[] } {
  const errors: DocsError[] = [];
  const fail = (field: string, message: string) => errors.push({ file, field, message });
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length && (lines[i].trim() === "" || COMMENT_LINE.test(lines[i].trim()))) i++;

  const description: string[] = [];
  const props: PropSentence[] = [];
  const seen = new Set<string>();
  let inProps = false;
  let sawProps = false;
  let fence: string | null = null;
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (!inProps) {
      const open = FENCE.exec(line.trimStart());
      if (fence !== null) {
        if (open !== null && open[1] === fence) fence = null;
        description.push(line);
        continue;
      }
      if (open !== null) {
        fence = open[1];
        description.push(line);
        continue;
      }
    }
    if (line.startsWith("## ")) {
      const heading = line.trim();
      if (heading === PROPS_HEADING && !sawProps) {
        sawProps = true;
        inProps = true;
      } else if (heading === PROPS_HEADING) {
        fail(`heading: ${heading}`, "is given twice");
      } else {
        fail(`heading: ${heading}`, `is not a heading a page source takes; only \`${PROPS_HEADING}\` is`);
      }
      continue;
    }
    if (!inProps) {
      description.push(line);
      continue;
    }
    if (line.trim() === "") continue;
    const m = PROP_LINE.exec(line.trimEnd());
    if (m === null) {
      fail(`Props: line ${i + 1}`, "is not `- `<name>`: <sentence>`");
      continue;
    }
    if (seen.has(m[1])) {
      fail(`Props: ${m[1]}`, "is given twice");
      continue;
    }
    seen.add(m[1]);
    props.push({ name: m[1], sentence: m[2].trim() });
  }

  const desc = description.join("\n").trim();
  if (desc === "") fail("description", "is empty; a page opens on its description");
  if (errors.length > 0) return { errors };
  return { page: { description: desc, props } };
}

// ---------------------------------------------------------------------------
// The prose stamp.
//
// A page's prose is reviewed by stamping it: `page.md` carries, as one of its
// leading comment lines, the `censusEntryHash` of its primitive as it stood
// when the prose was last read against it. The gate fails a page whose stamp
// is missing or not the current hash; the re-stamp command writes the current
// one, and running it is the recorded act of review.
// ---------------------------------------------------------------------------

const STAMP_LINE = /^<!-- census: (sha256:[0-9a-f]{64}) -->$/;

/** The stamp line for a census entry hash. */
export function stampLine(hash: string): string {
  return `<!-- census: ${hash} -->`;
}

/** How many leading lines of a `page.md` are blank or a whole one-line comment. */
function leadingLines(lines: string[]): number {
  let i = 0;
  while (i < lines.length && (lines[i].trim() === "" || COMMENT_LINE.test(lines[i].trim()))) i++;
  return i;
}

/** The census hash a `page.md` is stamped with, or `null` when its leading lines carry none. */
export function readStamp(text: string): string | null {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  for (const line of lines.slice(0, leadingLines(lines))) {
    const m = STAMP_LINE.exec(line.trim());
    if (m !== null) return m[1];
  }
  return null;
}

/**
 * A `page.md` stamped with `hash`: its stamp line replaced where it has one
 * among its leading lines, else a stamp line put first. Nothing else moves.
 */
export function stampPage(text: string, hash: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const at = lines.slice(0, leadingLines(lines)).findIndex((l) => STAMP_LINE.test(l.trim()));
  if (at >= 0) lines[at] = stampLine(hash);
  else lines.unshift(stampLine(hash));
  return lines.join("\n");
}

/** One row of the API table: a member of a surface type, with the page's sentence for it. */
export interface ApiRow {
  name: string;
  optional: boolean;
  /** The member's type: its declaration less the `name?:` head, or the whole method signature. */
  type: string;
  /** The declaration as the census records it: `size?: TugSize`. */
  declaration: string;
  /** The page's sentence for this prop, or `null` when `page.md` gives none. */
  sentence: string | null;
}

/** A parent interface's rows, expanded under the type that extends it. */
export interface ApiInherited {
  /** The parent interface's name. */
  from: string;
  /** The keys an `Omit<…>` on the way down took out, in the order written. */
  omit: string[];
  rows: ApiRow[];
}

/** One surface type of the table: an interface with its rows, or a type alias. */
export type ApiType =
  | { name: string; kind: "interface"; extends: string; rows: ApiRow[]; inherited: ApiInherited[] }
  | { name: string; kind: "type"; alias: string };

/** A page document's `api`: the primitive's slots and refs, and every surface type. */
export interface ApiTable {
  dataSlot: string | null;
  slots: string[];
  refs: string[];
  types: ApiType[];
}

/** A member's type text: the declaration less its `name?:` head; a method signature whole. */
export function memberType(m: SurfaceMember): string {
  const head = MEMBER_HEAD.exec(m.text);
  if (head === null || head[4] !== ":") return m.text;
  return m.text.slice(head[0].length).trim();
}

/** Split a type's text at commas at its own level, outside `<>`, `()`, `[]`, `{}` and quotes. */
export function splitTopLevel(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote !== null) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "<" || c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}" || (c === ">" && text[i - 1] !== "=")) depth--;
    else if (c === "," && depth === 0) {
      out.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  const last = text.slice(start).trim();
  if (last !== "") out.push(last);
  return out.filter((s) => s !== "");
}

/**
 * One part of an `extends` clause read as a parent the table can expand: a
 * bare name, or `Omit<Name, "a" | 'b'>` with its omitted keys. `null` for
 * any other heritage (`React.ComponentPropsWithoutRef<"span">`).
 */
export function heritageParent(part: string): { name: string; omit: string[] } | null {
  const bare = /^([A-Za-z_$][\w$]*)$/.exec(part);
  if (bare !== null) return { name: bare[1], omit: [] };
  const omit = /^Omit<([A-Za-z_$][\w$]*),\s*([\s\S]+)>$/.exec(part);
  if (omit === null) return null;
  const keys = [...omit[2].matchAll(/"([^"]*)"|'([^']*)'/g)].map((k) => k[1] ?? k[2]);
  return { name: omit[1], omit: keys };
}

/**
 * The census entry and interface a parent name resolves to: among the
 * entries whose types carry an interface of that name, the one whose `path`
 * is the interface's `declaredIn` when there is one, else the first by id.
 * `null` when no entry carries it.
 */
export function resolveParent(name: string, surface: PrimitiveSurface[]): { entry: PrimitiveSurface; type: SurfaceType } | null {
  const found: { entry: PrimitiveSurface; type: SurfaceType }[] = [];
  for (const entry of [...surface].sort((a, b) => a.id.localeCompare(b.id))) {
    const type = entry.types.find((t) => t.kind === "interface" && t.name === name);
    if (type !== undefined) found.push({ entry, type });
  }
  return found.find((f) => f.entry.path === f.type.declaredIn) ?? found[0] ?? null;
}

/**
 * The API table of one census entry: every surface type in census order, an
 * interface's own members as rows, and beneath it a group of rows for each
 * parent its `extends` clause names that some census entry declares (less
 * any keys an `Omit` took out), each parent's own parents expanded after it,
 * each at most once. Each prop sentence joins to every row whose member name
 * is its name; a sentence that joins to no row is an error at
 * `Props: <name>` in `file`. `expanded` lists the other census entries a
 * parent came from, sorted by id, for the input hash.
 */
export function apiTable(
  entry: PrimitiveSurface,
  surface: PrimitiveSurface[],
  sentences: PropSentence[],
  file: string,
): { api: ApiTable; expanded: PrimitiveSurface[]; errors: DocsError[] } {
  const said = new Map(sentences.map((s) => [s.name, s.sentence]));
  const joined = new Set<string>();
  const row = (m: SurfaceMember): ApiRow => {
    const sentence = said.get(m.name) ?? null;
    if (sentence !== null) joined.add(m.name);
    return { name: m.name, optional: m.optional, type: memberType(m), declaration: m.text, sentence };
  };
  const expanded = new Map<string, PrimitiveSurface>();

  const types: ApiType[] = entry.types.map((t): ApiType => {
    if (t.kind === "type") return { name: t.name, kind: "type", alias: t.alias };
    const inherited: ApiInherited[] = [];
    const visited = new Set<string>([t.name]);
    const expand = (heritage: string, omitted: string[]) => {
      for (const part of splitTopLevel(heritage)) {
        const parent = heritageParent(part);
        if (parent === null || visited.has(parent.name)) continue;
        const found = resolveParent(parent.name, surface);
        if (found === null) continue;
        visited.add(parent.name);
        if (found.entry.id !== entry.id) expanded.set(found.entry.id, found.entry);
        const omit = [...omitted, ...parent.omit.filter((k) => !omitted.includes(k))];
        inherited.push({
          from: parent.name,
          omit,
          rows: found.type.members.filter((m) => !omit.includes(m.name)).map(row),
        });
        expand(found.type.heritage, omit);
      }
    };
    const rows = t.members.map(row);
    expand(t.heritage, []);
    return { name: t.name, kind: "interface", extends: t.heritage, rows, inherited };
  });

  const errors: DocsError[] = sentences
    .filter((s) => !joined.has(s.name))
    .map((s) => ({ file, field: `Props: ${s.name}`, message: `no row of ${entry.id}'s API table is named \`${s.name}\`` }));
  return {
    api: { dataSlot: entry.rootSlot, slots: [...entry.slots], refs: [...entry.refs], types },
    expanded: [...expanded.values()].sort((a, b) => a.id.localeCompare(b.id)),
    errors,
  };
}

// ---------------------------------------------------------------------------
// The plate description.
//
// These types follow, field for field and in the same key order, the plate
// the live plate takes (`Plate` in `tugdeck/library-docs/live-plate/plate.ts`,
// built by its own arc), so one `plate.json` is written for both. Whichever
// of the two lands second imports the other's type and reader in place of
// its own.
// ---------------------------------------------------------------------------

export type PlatePaper = "cream" | "brown";
export type CalloutSide = "left" | "right";

/** The gallery page mounted live in the window, by its `componentId`. */
export interface PlatePiece {
  page: string;
}

export interface PlateCallout {
  /** The `data-slot` of the part, in a live window. */
  slot?: string;
  /** Which part wearing `slot`, counting from 1 in the page's order; the first when absent. */
  nth?: number;
  /** The part's place in a still picture, `[x, y]` fractions from its top left. */
  at?: [number, number];
  name: string;
  note?: string;
  side: CalloutSide;
}

export interface PlateWindow {
  piece?: PlatePiece;
  /** A still image, relative to the page source directory. */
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

/** What validation reads beside the plate: the gallery's registrations, and the disk for a picture. */
export interface PlateGallery {
  /** The text of `tugdeck/src/components/tugways/cards/gallery-registrations.tsx`. */
  registrations: string;
  /** Whether a picture path, relative to the page source directory, names a file. */
  pictureExists(path: string): boolean;
}

/**
 * Every `componentId` the gallery registers: the one in each
 * `registerCard({ … })` block of the registrations source, and the one in
 * each entry of a table a loop hands to `registerCard`, an object literal
 * that names its page by `componentId` and draws it with `render`. A
 * `componentId` in neither (a tab template's) is not a page.
 */
export function registeredComponentIds(registrations: string): string[] {
  const code = blankComments(registrations);
  const out: string[] = [];
  for (const m of code.matchAll(/\bregisterCard\(\s*\{/g)) {
    let depth = 1;
    let i = (m.index ?? 0) + m[0].length;
    let quote: string | null = null;
    for (; i < code.length && depth > 0; i++) {
      const c = code[i];
      if (quote !== null) {
        if (c === "\\") i++;
        else if (c === quote) quote = null;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "{") depth++;
      else if (c === "}") depth--;
    }
    const block = code.slice(m.index ?? 0, i);
    const id = /\bcomponentId:\s*["']([^"']+)["']/.exec(block);
    if (id !== null) out.push(id[1]);
  }
  for (const m of code.matchAll(/\{\s*componentId:\s*["']([^"']+)["'][^{}]*?\brender:/g)) {
    if (!out.includes(m[1])) out.push(m[1]);
  }
  return out;
}

const COLUMN_KINDS = ["heading", "legend", "key", "param", "notes"] as const;

type Json = Record<string, unknown>;

function isObject(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isText(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

/**
 * Read and validate a `plate.json` against its primitive's census entry and
 * the gallery. The shape rules are the live plate's: exactly the fields each
 * level has, `tugplate` the number 1, a known paper and side, the required
 * words non-empty, a window holding exactly one of `piece` and `picture`, a
 * live callout naming a `slot` and a still one an `at` of fractions, and a
 * column item of exactly one kind. Beside them, what only the generator can
 * check: a live callout's slot is the primitive's root slot or one of its
 * other slots, the piece's page is a registered gallery page, and a picture
 * names a file in the page source directory. Every error is collected, with
 * its JSON path as the field; the plate it returns has its keys in the
 * description's own order.
 */
export function validatePlate(
  text: string,
  file: string,
  entry: PrimitiveSurface,
  gallery: PlateGallery,
): { plate: Plate } | { errors: DocsError[] } {
  const errors: DocsError[] = [];
  const fail = (field: string, message: string) => errors.push({ file, field, message });
  const join = (base: string, key: string) => (base === "" ? key : `${base}.${key}`);
  const only = (obj: Json, at: string, keys: readonly string[]) => {
    for (const k of Object.keys(obj)) if (!keys.includes(k)) fail(join(at, k), "is not a field of this shape");
  };
  const words = (obj: Json, at: string, key: string): string => {
    const v = obj[key];
    if (!isText(v)) fail(join(at, key), v === undefined ? "is required" : "must be a non-empty string");
    return isText(v) ? v : "";
  };

  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch (e) {
    return { errors: [{ file, field: "(json)", message: `does not parse: ${(e as Error).message}` }] };
  }
  if (!isObject(input)) return { errors: [{ file, field: "(json)", message: "must be a JSON object" }] };

  only(input, "", ["tugplate", "paper", "title", "window", "column", "colophon"]);
  if (input.tugplate !== 1) fail("tugplate", "must be the number 1");
  let paper: PlatePaper = "cream";
  if (input.paper === "cream" || input.paper === "brown") paper = input.paper;
  else fail("paper", 'must be "cream" or "brown"');
  const title = words(input, "", "title");

  const slots = new Set([...(entry.rootSlot === null ? [] : [entry.rootSlot]), ...entry.slots]);
  const pages = new Set(registeredComponentIds(gallery.registrations));
  const window: PlateWindow = { caption: "", statement: "", callouts: [] };
  const w = input.window;
  if (!isObject(w)) fail("window", w === undefined ? "is required" : "must be an object");
  else {
    only(w, "window", ["piece", "picture", "caption", "statement", "callouts"]);
    const hasPiece = w.piece !== undefined;
    const hasPicture = w.picture !== undefined;
    if (hasPiece === hasPicture) fail("window", "must hold exactly one of `piece` and `picture`");
    if (hasPiece) {
      if (!isObject(w.piece)) fail("window.piece", "must be an object with a `page`");
      else {
        only(w.piece, "window.piece", ["page"]);
        const page = words(w.piece, "window.piece", "page");
        if (page !== "" && !pages.has(page)) fail("window.piece.page", `\`${page}\` is not a componentId the gallery registers`);
        window.piece = { page };
      }
    }
    if (hasPicture) {
      const picture = words(w, "window", "picture");
      if (picture !== "") {
        if (picture.startsWith("/") || picture.split("/").includes("..")) fail("window.picture", "must be a path inside the page source directory");
        else if (!gallery.pictureExists(picture)) fail("window.picture", `\`${picture}\` is not a file beside the page source`);
        window.picture = picture;
      }
    }
    window.caption = words(w, "window", "caption");
    window.statement = words(w, "window", "statement");
    const still = hasPicture && !hasPiece;
    if (w.callouts !== undefined && !Array.isArray(w.callouts)) fail("window.callouts", "must be a list");
    else if (Array.isArray(w.callouts)) {
      w.callouts.forEach((c: unknown, i: number) => {
        const at = `window.callouts[${i}]`;
        if (!isObject(c)) {
          fail(at, "must be an object");
          return;
        }
        only(c, at, ["slot", "nth", "at", "name", "note", "side"]);
        const callout: PlateCallout = { name: "", side: "left" };
        if (still) {
          if (c.slot !== undefined) fail(`${at}.slot`, "names a live part; a picture's callout places its dot by `at`");
          if (c.nth !== undefined) fail(`${at}.nth`, "counts live parts; a picture's callout places its dot by `at`");
          const ok = Array.isArray(c.at) && c.at.length === 2 && c.at.every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1);
          if (c.at === undefined) fail(`${at}.at`, "is required on a picture's callout");
          else if (!ok) fail(`${at}.at`, "must be [x, y], each a fraction from 0 to 1");
          else callout.at = [(c.at as number[])[0], (c.at as number[])[1]];
        } else {
          if (c.at !== undefined) fail(`${at}.at`, "places a dot on a picture; a live callout names its part by `slot`");
          const slot = words(c, at, "slot");
          if (slot !== "" && !slots.has(slot)) {
            fail(`${at}.slot`, `\`${slot}\` is not a slot the census lists for ${entry.id}`);
          }
          callout.slot = slot;
          if (c.nth !== undefined) {
            if (typeof c.nth === "number" && Number.isInteger(c.nth) && c.nth >= 1) callout.nth = c.nth;
            else fail(`${at}.nth`, "must be a whole number from 1");
          }
        }
        callout.name = words(c, at, "name");
        if (c.note !== undefined) {
          if (typeof c.note !== "string") fail(`${at}.note`, "must be a string");
          else callout.note = c.note;
        }
        if (c.side === "left" || c.side === "right") callout.side = c.side;
        else fail(`${at}.side`, 'must be "left" or "right"');
        // Rebuilt so the keys run in the description's own order.
        window.callouts.push({
          ...(callout.slot !== undefined ? { slot: callout.slot } : {}),
          ...(callout.nth !== undefined ? { nth: callout.nth } : {}),
          ...(callout.at !== undefined ? { at: callout.at } : {}),
          name: callout.name,
          ...(callout.note !== undefined ? { note: callout.note } : {}),
          side: callout.side,
        });
      });
    }
  }

  const column: PlateColumnItem[] = [];
  if (!Array.isArray(input.column)) fail("column", input.column === undefined ? "is required" : "must be a list");
  else {
    input.column.forEach((item: unknown, i: number) => {
      const at = `column[${i}]`;
      if (!isObject(item)) {
        fail(at, "must be an object");
        return;
      }
      only(item, at, COLUMN_KINDS);
      const kinds = COLUMN_KINDS.filter((k) => item[k] !== undefined);
      if (kinds.length !== 1) {
        fail(at, `must hold exactly one of ${COLUMN_KINDS.map((k) => `\`${k}\``).join(", ")}`);
        return;
      }
      const kind = kinds[0];
      if (kind !== "notes") {
        column.push({ [kind]: words(item, at, kind) } as PlateColumnItem);
        return;
      }
      const notes = item.notes;
      if (!isObject(notes)) {
        fail(`${at}.notes`, "must be an object with a `head` and `lines`");
        return;
      }
      only(notes, `${at}.notes`, ["head", "lines"]);
      const head = words(notes, `${at}.notes`, "head");
      const lines = notes.lines;
      if (!Array.isArray(lines) || lines.length === 0 || !lines.every(isText)) {
        fail(`${at}.notes.lines`, "must be a non-empty list of non-empty strings");
        return;
      }
      column.push({ notes: { head, lines: lines as string[] } });
    });
  }
  const colophon = words(input, "", "colophon");

  if (errors.length > 0) return { errors };
  const win: PlateWindow = {
    ...(window.piece !== undefined ? { piece: window.piece } : {}),
    ...(window.picture !== undefined ? { picture: window.picture } : {}),
    caption: window.caption,
    statement: window.statement,
    callouts: window.callouts,
  };
  return { plate: { tugplate: 1, paper, title, window: win, column, colophon } };
}

// ---------------------------------------------------------------------------
// The page document and its input hash.
// ---------------------------------------------------------------------------

/** Where the page sources live, relative to the repo root. */
export const PAGES_DIR = "tugdeck/library-docs/pages";
/** Where the page documents are written, relative to the repo root. */
export const GENERATED_DIR = "tugdeck/library-docs/generated";
/** The gallery's registrations, relative to the repo root. */
export const REGISTRATIONS_FILE = "tugdeck/src/components/tugways/cards/gallery-registrations.tsx";

/** A generated page: everything the plate and the API table are drawn from. */
export interface PageDocument {
  tugpage: 1;
  id: string;
  /** The component the primitive exports, or `null` when it exports none. */
  component: string | null;
  inputs: string;
  source: string;
  description: string;
  plate: Plate;
  api: ApiTable;
}

/**
 * The page document's text: its keys in the document's fixed order
 * (`tugpage, id, component, inputs, source, description, plate, api`), two-space
 * indented, with a trailing newline. The object is rebuilt here so the text
 * does not depend on how the caller built it.
 */
export function pageDocument(doc: Omit<PageDocument, "tugpage">): string {
  const out: PageDocument = {
    tugpage: 1,
    id: doc.id,
    component: doc.component,
    inputs: doc.inputs,
    source: doc.source,
    description: doc.description,
    plate: doc.plate,
    api: doc.api,
  };
  return JSON.stringify(out, null, 2) + "\n";
}

/** The hex SHA-256 of this module's own bytes, so a change to how pages are written stales every page. */
export function generatorHash(): string {
  return createHash("sha256").update(fs.readFileSync(import.meta.path)).digest("hex");
}

/** What a page's input hash is taken over. */
export interface PageInputs {
  /** {@link generatorHash}. */
  generator: string;
  /** The primitive's census entry and every entry an expanded parent came from, in any order. */
  census: PrimitiveSurface[];
  /** `page.md`'s text. */
  page: string;
  /** `plate.json`'s text. */
  plate: string;
}

/**
 * A page's input hash: `sha256:` and the hex SHA-256 of
 * `JSON.stringify({ generator, census, page, plate })`, the census entries
 * rebuilt in their canonical form and sorted by id. Anything that would change
 * the page document changes it, so a reader can tell a stale page without
 * regenerating it.
 */
export function pageInputHash(inputs: PageInputs): string {
  const census = [...inputs.census].sort((a, b) => a.id.localeCompare(b.id)).map(censusEntryJson);
  const text = JSON.stringify({ generator: inputs.generator, census, page: inputs.page, plate: inputs.plate });
  return `sha256:${createHash("sha256").update(text).digest("hex")}`;
}

/** A page source as read from disk; a file that is not there is `null`. */
export interface PageSource {
  id: string;
  /** Repo-relative: `tugdeck/library-docs/pages/tug-badge`. */
  dir: string;
  page: string | null;
  plate: string | null;
}

/** Read the page source for `id` under the checkout at `repo`. */
export function readPageSource(repo: string, id: string): PageSource {
  const dir = `${PAGES_DIR}/${id}`;
  const read = (name: string) => {
    const full = path.join(repo, dir, name);
    return fs.existsSync(full) && fs.statSync(full).isFile() ? fs.readFileSync(full, "utf8") : null;
  };
  return { id, dir, page: read("page.md"), plate: read("plate.json") };
}

/** The primitive a page source documents: the census entry of tier `primitive` whose id names it. */
export function primitiveFor(id: string, surface: PrimitiveSurface[]): PrimitiveSurface | null {
  return surface.find((p) => p.id === id && p.tier === "primitive") ?? null;
}

/**
 * Build one page: parse `page.md`, validate `plate.json`, compute the API
 * table and the input hash, and return the document's text — or every error
 * the page source has, each naming its file and field.
 */
export function buildPage(
  source: PageSource,
  surface: PrimitiveSurface[],
  gallery: PlateGallery,
  generator: string = generatorHash(),
): { text: string; inputs: string } | { errors: DocsError[] } {
  const pageFile = `${source.dir}/page.md`;
  const plateFile = `${source.dir}/plate.json`;
  const errors: DocsError[] = [];
  const entry = primitiveFor(source.id, surface);
  if (entry === null) {
    errors.push({ file: source.dir, field: "(id)", message: `no primitive in the census is named \`${source.id}\`` });
  }
  if (source.page === null) errors.push({ file: pageFile, field: "(file)", message: "is missing" });
  if (source.plate === null) errors.push({ file: plateFile, field: "(file)", message: "is missing" });
  if (entry === null || source.page === null || source.plate === null) return { errors };

  const page = parsePageMd(source.page, pageFile);
  if ("errors" in page) errors.push(...page.errors);
  const plate = validatePlate(source.plate, plateFile, entry, gallery);
  if ("errors" in plate) errors.push(...plate.errors);
  const table = apiTable(entry, surface, "page" in page ? page.page.props : [], pageFile);
  errors.push(...table.errors);
  if (errors.length > 0 || "errors" in page || "errors" in plate) return { errors };

  const inputs = pageInputHash({
    generator,
    census: [entry, ...table.expanded],
    page: source.page,
    plate: source.plate,
  });
  const text = pageDocument({
    id: entry.id,
    component: entry.component,
    inputs,
    source: source.dir,
    description: page.page.description,
    plate: plate.plate,
    api: table.api,
  });
  return { text, inputs };
}

/**
 * The input hash a page source's document would be written with, over the
 * census `surface` and the generator hash `generator`: what a reader compares
 * with a page document's recorded `inputs` to tell whether it is stale. `null`
 * when there is no such primitive or a page source file is missing. The hash
 * does not depend on the page source being valid, so a broken page still has
 * one.
 */
export function sourceInputHash(source: PageSource, surface: PrimitiveSurface[], generator: string): string | null {
  const entry = primitiveFor(source.id, surface);
  if (entry === null || source.page === null || source.plate === null) return null;
  const { expanded } = apiTable(entry, surface, [], `${source.dir}/page.md`);
  return pageInputHash({ generator, census: [entry, ...expanded], page: source.page, plate: source.plate });
}

/**
 * {@link sourceInputHash} for the page of `id`, read from the checkout at
 * `repo` (running the census once) with this module's own generator hash.
 */
export function currentInputHash(repo: string, id: string): string | null {
  return sourceInputHash(readPageSource(repo, id), gather(repo, new Set()).primitives, generatorHash());
}
