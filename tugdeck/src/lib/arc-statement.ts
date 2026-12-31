/**
 * arc-statement — what a `tugarcs` fence declares, and what each of its rows
 * reads against the cycle.
 *
 * A session that lays out a run of arcs states it in one `tugarcs` fence, and
 * tugcast queues the arcs when the answer ends. The card draws the same fence
 * as the run it declares, so it parses the spec by the same rules the core
 * does: this is the TypeScript twin of `tugarc-core`'s `statement::parse_fence`,
 * and the two are held equal by one shared fixture
 * (`src/lib/__tests__/fixtures/arc-statements.json`), whose cases both suites
 * read. The warnings are worded for a reader of this side and only their count
 * is compared.
 *
 * {@link arcRowReading} is what a row says: the arc's entry on its project's
 * cycles when one names it, else what the arc log says became of it, else that
 * it is not queued. It is pure over the values it is handed, so the hook that
 * makes the frames live reads the stores and this decides.
 *
 * Every arc has a brief of its own. A statement that breaks that rule is
 * still drawn, as refused: {@link parseArcStatement} keeps the arcs beside
 * the refusal `vetArcs` gave, and {@link statementRefusal} is the twin of the
 * core's held-brief check over the cycles the card already has, so a fence
 * the reader will refuse at turn end reads refused while it streams.
 *
 * @module lib/arc-statement
 */

import type { CitedArcAnswer } from "@/lib/arc-citation-store";
import type { CycleEntryWire, CycleWire, ProjectChangeset } from "@/lib/changeset-types";

/** One arc a statement names. */
export interface StatedArc {
  name: string;
  /** The brief's path, relative to the project root, or absolute for a brief in another project. */
  brief: string;
  label?: string;
  /** Absent: waits on the arc before it. Empty: waits on nothing. */
  after?: string[];
}

/** What a fence's text parses to. */
export type ArcStatementParse =
  /**
   * A drawable statement. `refused` is set when the reader would refuse it
   * whole (`<path>: <reason>`), and `arcs` are then the arcs it named.
   */
  | { arcs: StatedArc[]; warnings: string[]; refused?: string }
  /** `<path>: <reason>`, the path naming the field at fault. */
  | { error: string };

/** The most arcs a statement is read for. */
export const MAX_STATED_ARCS = 40;

/** The longest a label may be, in characters, before it is warned of. */
export const MAX_ARC_LABEL = 60;

const ARC_KEYS = new Set(["name", "brief", "label", "after"]);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Parse a `tugarcs` fence's body. Everything the spec can be repaired from is
 * repaired, each repair one warning; what cannot be drawn is an error.
 */
export function parseArcStatement(text: string): ArcStatementParse {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch (e) {
    return { error: `$: not JSON: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (!isObject(root)) return { error: "$: not an object" };
  // serde_json refuses a `\u` escape that leaves half a surrogate pair, and
  // `JSON.parse` keeps it; the twins agree on the stricter reading.
  if (holdsLoneSurrogate(root)) return { error: "$: not JSON: a lone surrogate escape" };
  if (!("tugarcs" in root)) return { error: "tugarcs: missing" };
  if (root.tugarcs !== 1) return { error: "tugarcs: must be 1" };
  if (!("arcs" in root)) return { error: "arcs: missing" };
  const arcs = root.arcs;
  if (!Array.isArray(arcs)) return { error: "arcs: not an array" };
  if (arcs.length === 0) return { error: "arcs: empty" };

  const warnings: string[] = [];
  for (const key of Object.keys(root)) {
    if (key !== "tugarcs" && key !== "arcs") warnings.push(`${key}: unknown key, ignored`);
  }

  // Every arc is checked for drawability before any is repaired, so a spec
  // with an undrawable arc past the fortieth is still refused.
  for (let i = 0; i < arcs.length; i++) {
    const arc: unknown = arcs[i];
    if (!isObject(arc)) return { error: `arcs[${i}]: not an object` };
    for (const field of ["name", "brief"]) {
      if (!(field in arc)) return { error: `arcs[${i}].${field}: missing` };
      if (typeof arc[field] !== "string") return { error: `arcs[${i}].${field}: not a string` };
    }
  }
  if (arcs.length > MAX_STATED_ARCS) {
    warnings.push(`arcs: ${arcs.length} arcs, only the first ${MAX_STATED_ARCS} are read`);
  }

  const out: StatedArc[] = [];
  const seen = new Set<string>();
  arcs.slice(0, MAX_STATED_ARCS).forEach((value: unknown, i) => {
    const obj = value as Record<string, unknown>;
    const name = obj.name as string;
    const brief = obj.brief as string;
    for (const key of Object.keys(obj)) {
      if (!ARC_KEYS.has(key)) warnings.push(`arcs[${i}].${key}: unknown key, ignored`);
    }
    if (seen.has(name)) {
      warnings.push(`arcs[${i}].name: ${name} is given twice, left out`);
      return;
    }
    seen.add(name);
    const arc: StatedArc = { name, brief };

    const label = obj.label;
    if (typeof label === "string") {
      if ([...label].length > MAX_ARC_LABEL) {
        warnings.push(`arcs[${i}].label: longer than ${MAX_ARC_LABEL} characters`);
      }
      arc.label = label;
    } else if (label !== undefined && label !== null) {
      warnings.push(`arcs[${i}].label: not a string, left out`);
    }

    const after = obj.after;
    if (Array.isArray(after)) {
      const names: string[] = [];
      after.forEach((item: unknown, j) => {
        if (typeof item !== "string") {
          warnings.push(`arcs[${i}].after[${j}]: not a string, left out`);
        } else if (item === name) {
          warnings.push(`arcs[${i}].after[${j}]: ${name} waits on itself, left out`);
        } else if (names.includes(item)) {
          warnings.push(`arcs[${i}].after[${j}]: ${item} is given twice, left out`);
        } else {
          names.push(item);
        }
      });
      arc.after = names;
    } else if (after !== undefined && after !== null) {
      warnings.push(`arcs[${i}].after: not an array, left out`);
    }
    out.push(arc);
  });

  const vetted = vetArcs(out);
  if ("error" in vetted) {
    // Refused whole, but drawable: the rows are the arcs it named, so the
    // card can say which run was refused and why.
    const kept = keptArcs(out);
    return { arcs: kept.arcs, warnings: [...warnings, ...kept.warnings], refused: vetted.error };
  }
  return { arcs: vetted.arcs, warnings: [...warnings, ...vetted.warnings] };
}

const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

function holdsLoneSurrogate(value: unknown): boolean {
  if (typeof value === "string") return LONE_SURROGATE.test(value);
  if (Array.isArray(value)) return value.some(holdsLoneSurrogate);
  if (isObject(value)) {
    return Object.entries(value).some(([k, v]) => LONE_SURROGATE.test(k) || holdsLoneSurrogate(v));
  }
  return false;
}

/** A brief path in the one spelling entries compare in: trimmed, any leading `./` off. */
export function normalBrief(brief: string): string {
  let path = brief.trim();
  while (path.startsWith("./")) path = path.slice(2);
  return path;
}

/**
 * Whether a brief path climbs through a `..` part, so the file it names
 * depends on where it is read from. A brief in another project is named by
 * its absolute path instead.
 */
function climbs(brief: string): boolean {
  return brief.split("/").includes("..");
}

/**
 * Whether an `after` name names a record outside the cycle rather than an
 * arc: a `brief:`, `sketch:` or `entry:` prefix, or a `/`, none of which an
 * arc name can hold. The same rule as tugarc-core's `waits::names_a_record`.
 */
export function namesARecord(name: string): boolean {
  const t = name.trim();
  return t.startsWith("brief:") || t.startsWith("sketch:") || t.startsWith("entry:") || t.includes("/");
}

/**
 * What a statement keeps of its arcs: the twin of the core's `statement::vet`,
 * the one rule its check and its reader also run. Each brief is normalized and
 * one empty or climbing through `..` is left out, an absolute path kept for
 * the disk check to answer for; an `after` naming no arc of
 * the statement is kept and warned of, unless it names a record outside the
 * cycle (`brief:`, `sketch:`, `entry:` or `<cycle>/<n>`), which the disk
 * check answers for; two arcs naming one brief, and waits that loop among
 * the statement's own arcs, refuse it whole.
 */
export function vetArcs(arcs: StatedArc[]): { arcs: StatedArc[]; warnings: string[] } | { error: string } {
  const { indexed: kept, warnings } = keepBriefs(arcs);
  const names = new Set(kept.map(([, a]) => a.name));
  for (const [i, arc] of kept) {
    for (const n of arc.after ?? []) {
      if (!names.has(n) && !namesARecord(n)) {
        warnings.push(`arcs[${i}].after: ${n} is not in this statement, so it must already be on the cycle`);
      }
    }
  }
  for (let k = 0; k < kept.length; k++) {
    const [j, arc] = kept[k];
    const first = kept.slice(0, k).find(([, a]) => a.brief === arc.brief);
    if (first !== undefined) {
      return {
        error: `arcs[${j}].brief: ${arc.brief} is also the brief of ${first[1].name}; every arc needs a brief of its own`,
      };
    }
  }
  const at = statementLoop(kept.map(([, a]) => a));
  if (at !== null) {
    const [i, arc] = kept[at];
    return { error: `arcs[${i}].after: the waits close a loop through ${arc.name}` };
  }
  return { arcs: kept.map(([, a]) => a), warnings };
}

/** The arcs whose briefs are kept, each brief normalized, with their indices. */
function keepBriefs(arcs: StatedArc[]): { indexed: Array<[number, StatedArc]>; warnings: string[] } {
  const warnings: string[] = [];
  const indexed: Array<[number, StatedArc]> = [];
  arcs.forEach((arc, i) => {
    const brief = normalBrief(arc.brief);
    if (brief === "") {
      warnings.push(`arcs[${i}].brief: empty, left out`);
      return;
    }
    if (climbs(brief)) {
      warnings.push(
        `arcs[${i}].brief: ${brief} climbs through \`..\`, left out: name a brief in another project by its absolute path`,
      );
      return;
    }
    indexed.push([i, { ...arc, brief }]);
  });
  return { indexed, warnings };
}

/** The arcs a refused statement is drawn with: every arc whose brief is kept. */
function keptArcs(arcs: StatedArc[]): { arcs: StatedArc[]; warnings: string[] } {
  const { indexed, warnings } = keepBriefs(arcs);
  return { arcs: indexed.map(([, a]) => a), warnings };
}

/** The index of an arc on a loop through the waits: its `after`, else the arc before it. */
function statementLoop(arcs: StatedArc[]): number | null {
  const index = new Map(arcs.map((a, k) => [a.name, k]));
  const deps = arcs.map((a, k) =>
    a.after !== undefined
      ? a.after.flatMap((n) => (index.has(n) ? [index.get(n) as number] : []))
      : k > 0
        ? [k - 1]
        : [],
  );
  const mark = new Array<number>(arcs.length).fill(0);
  const visit = (k: number): number | null => {
    if (mark[k] === 1) return k;
    if (mark[k] === 2) return null;
    mark[k] = 1;
    for (const d of deps[k]) {
      const at = visit(d);
      if (at !== null) return at;
    }
    mark[k] = 2;
    return null;
  };
  for (let k = 0; k < arcs.length; k++) {
    const at = visit(k);
    if (at !== null) return at;
  }
  return null;
}

/** The slash command that opens an arc, without its slash. */
export const ARC_COMMAND = "arc";

/** What follows the command's name when it opens a stated arc: the arc's name, then its brief. */
export function arcCommandArgs(arc: Pick<StatedArc, "name" | "brief">): string {
  return `${arc.name} @${arc.brief}`;
}

/** The command that opens a stated arc, as the brief skill writes it. */
export function arcCommandText(arc: Pick<StatedArc, "name" | "brief">): string {
  return `/${ARC_COMMAND} ${arcCommandArgs(arc)}`;
}

/** The slash command that briefs a stub, without its slash. */
export const BRIEF_COMMAND = "brief";

/**
 * What follows the command's name when it briefs a stub: the
 * entry's cycle and its number, as `7a1b2c3d/4`. The Brief button and the
 * command an opened row prints both compose it here, so they cannot differ.
 */
export function briefCommandArgs(entry: { cycle: string; n: number }): string {
  return `${entry.cycle}/${entry.n}`;
}

/** The command that briefs a stub, as it is typed: `/brief 7a1b2c3d/4`. */
export function briefCommandText(entry: { cycle: string; n: number }): string {
  return `/${BRIEF_COMMAND} ${briefCommandArgs(entry)}`;
}

/**
 * What follows the command's name when the Brief button leaves it in a new
 * session's prompt: a sentence a person reads, naming the work, the entry and
 * its cycle, with the address the skill takes up in parentheses at its end,
 * as `Write the brief for “Lists that change”, entry 18 of the Native drawing
 * layer cycle (d26e2d9d/18).` The bare address is what a person types; this is
 * what a person reads before pressing Return.
 */
export function briefPromptArgs(entry: { cycle: string; n: number; text?: string; cycleName?: string }): string {
  const text = entry.text?.trim() ?? "";
  const name = entry.cycleName?.trim() ?? "";
  const work = text !== "" ? `“${text}”, entry ${entry.n}` : `entry ${entry.n}`;
  const cycle = name !== "" ? `the ${name} cycle` : "its cycle";
  return `Write the brief for ${work} of ${cycle} (${briefCommandArgs(entry)}).`;
}

/** The slash command that finds out a question's answer, without its slash. */
export const SPIKE_COMMAND = "spike";

/** What follows the command's name: the question's entry on its cycle, or the question's own id when it is on none. */
export function spikeCommandArgs(spike: { id: string; cycle?: string; n?: number }): string {
  return spike.cycle !== undefined && spike.n !== undefined ? `${spike.cycle}/${spike.n}` : spike.id;
}

/**
 * What follows the command's name when the Spike button leaves it in a new
 * session's prompt: a sentence a person reads, ending on the address in
 * parentheses, as `Run the spike “Swift tokens”, entry 10 of the Memory safety
 * cycle (16cb427f/10).` `title` is what the question is called on its cycle.
 */
export function spikePromptArgs(spike: {
  id: string;
  title: string;
  cycle?: string;
  n?: number;
  cycleName?: string;
}): string {
  const name = spike.cycleName?.trim() ?? "";
  const place =
    spike.cycle !== undefined && spike.n !== undefined
      ? `, entry ${spike.n} of ${name !== "" ? `the ${name} cycle` : "its cycle"}`
      : "";
  return `Run the spike “${spike.title.trim()}”${place} (${spikeCommandArgs(spike)}).`;
}

/**
 * The name `/arc` gives an arc handed a brief and no name: the brief's file
 * stem, with a trailing `-brief` removed. `briefs/one-door-brief.md` is
 * `one-door`.
 */
export function arcNameFromBrief(brief: string): string {
  const file = brief.slice(brief.lastIndexOf("/") + 1);
  const stem = file.endsWith(".md") ? file.slice(0, -3) : file;
  return stem.endsWith("-brief") && stem.length > "-brief".length ? stem.slice(0, -"-brief".length) : stem;
}

/**
 * The arc a cycle's entry opens as: the name it was queued under, else the
 * one `/arc` would derive from its brief.
 */
export function entryStatedArc(entry: { name?: string; brief: string }): Pick<StatedArc, "name" | "brief"> {
  const brief = normalBrief(entry.brief);
  return { name: entry.name !== undefined && entry.name !== "" ? entry.name : arcNameFromBrief(brief), brief };
}

/** Where a stated arc stands. */
export type ArcRowState = "ready" | "waiting" | "running" | "joined" | "dropped" | "none" | "refused";

/** What one row of a drawn statement reads. */
export interface ArcRowReading {
  state: ArcRowState;
  /** The word the row shows. */
  word: string;
  /** Whether the row offers the command that opens the arc. */
  command: boolean;
}

const ENTRY_READINGS: Readonly<Record<CycleEntryWire["state"], ArcRowReading>> = {
  ready: { state: "ready", word: "Ready", command: true },
  waiting: { state: "waiting", word: "Waiting", command: true },
  running: { state: "running", word: "Running", command: false },
  joined: { state: "joined", word: "Landed", command: false },
  // A spike or a checklist, which no arc is named for.
  done: { state: "joined", word: "Settled", command: false },
  dropped: { state: "dropped", word: "Dropped", command: false },
  // Drawn as waiting, with no command: no brief is written for it to open.
  stub: { state: "waiting", word: "Waiting", command: false },
};

const NOT_QUEUED: ArcRowReading = { state: "none", word: "Not queued", command: true };

/** What a row reads when its statement was refused: there is nothing to open. */
export const REFUSED: ArcRowReading = { state: "refused", word: "Refused", command: false };

function settled(entry: CycleEntryWire): boolean {
  return entry.state === "joined" || entry.state === "done" || entry.state === "dropped";
}

/**
 * The entry on `cycles` named for `name`: an unsettled one when there is one,
 * else the one with the highest number.
 */
export function entryForArc(name: string, cycles: readonly CycleWire[]): CycleEntryWire | null {
  let best: CycleEntryWire | null = null;
  for (const cycle of cycles) {
    for (const entry of cycle.entries) {
      if (entry.name !== name) continue;
      if (best === null) {
        best = entry;
        continue;
      }
      const open = !settled(entry);
      const bestOpen = !settled(best);
      if (open !== bestOpen ? open : entry.n > best.n) best = entry;
    }
  }
  return best;
}

/**
 * The closed cycles of `project` a stated arc's row may be read from: each
 * with only the entries whose arc is not live in the project now. A name is
 * unique only inside one generation, so an arc opened again under a name a
 * closed cycle's entry wears is the new arc, and that entry is not its row.
 * A cycle left with no entry is left out.
 */
export function landedCycles(
  project: Pick<ProjectChangeset, "closed_cycles" | "changesets" | "document_arcs">,
): readonly CycleWire[] {
  const closed = project.closed_cycles ?? [];
  if (closed.length === 0) return closed;
  const live = new Set<string>();
  for (const entry of project.changesets) if (entry.kind === "arc") live.add(entry.display_name);
  for (const entry of project.document_arcs ?? []) live.add(entry.display_name);
  if (live.size === 0) return closed;
  return closed.flatMap((cycle) => {
    const entries = cycle.entries.filter((entry) => entry.name === undefined || !live.has(entry.name));
    if (entries.length === cycle.entries.length) return [cycle];
    return entries.length === 0 ? [] : [{ ...cycle, entries }];
  });
}

/**
 * What a stated arc's row reads. `cycles` are the cycles of the session's
 * project; `fate` is the arc log's answer for the name, consulted only when no
 * entry names the arc.
 */
export function arcRowReading(
  arc: Pick<StatedArc, "name">,
  cycles: readonly CycleWire[],
  fate: CitedArcAnswer,
): ArcRowReading {
  const entry = entryForArc(arc.name, cycles);
  if (entry !== null) return ENTRY_READINGS[entry.state];
  if (fate.status === "found") {
    if (fate.fate === "joined") return ENTRY_READINGS.joined;
    if (fate.fate === "live") return ENTRY_READINGS.running;
    return { state: "dropped", word: "Discarded", command: false };
  }
  return NOT_QUEUED;
}

/** The name an entry holds its brief under: its arc's while that runs or has joined, else the queued name. */
function holderName(entry: CycleEntryWire): string | null {
  const opened = entry.state === "running" || entry.state === "joined";
  const name = opened ? entry.arc?.name : entry.name;
  return name !== undefined && name !== "" ? name : null;
}

/**
 * Whether `brief`, normalized as a statement gives it, is `entry`'s: its
 * absolute path, or the relative one of a brief in the cycle's own project.
 * Two projects may each have a brief at the same relative path, so an entry
 * in another is never matched by one.
 */
function isBriefOf(entry: CycleEntryWire, brief: string): boolean {
  if (!brief.startsWith("/")) return entry.project === undefined && normalBrief(entry.brief) === brief;
  if (entry.brief_path === brief) return true;
  return entry.project !== undefined && `${entry.project}/${normalBrief(entry.brief)}` === brief;
}

/**
 * The entry holding `arc`'s brief against it: the twin of the core's
 * `brief_holder`, over wire entries. The first entry, across `cycles` in
 * order, on the same brief, not dropped, with a holder name, and not the
 * arc's own queued entry (`ready` or `waiting`, queued under its name or
 * listed as it). The core compares brief ids; the wire is compared by path
 * ({@link isBriefOf}).
 */
export function briefHolder(arc: Pick<StatedArc, "name" | "brief">, cycles: readonly CycleWire[]): CycleEntryWire | null {
  const brief = normalBrief(arc.brief);
  for (const cycle of cycles) {
    for (const entry of cycle.entries) {
      if (!isBriefOf(entry, brief) || entry.state === "dropped") continue;
      if (holderName(entry) === null) continue;
      const queued = entry.state === "ready" || entry.state === "waiting";
      if (queued && (entry.name === arc.name || entry.listed_as === arc.name)) continue;
      return entry;
    }
  }
  return null;
}

/**
 * The held-brief refusal of a statement, worded as the core words it; null
 * when no brief is held. Only arcs no entry names are checked, since an arc
 * already on a cycle reads its entry. An entry `ownSession` stated, still
 * queued, and named by none of the frame's arcs holds nothing: the fence that
 * replaces it releases it, as the reader does.
 */
export function statementRefusal(
  arcs: ReadonlyArray<Pick<StatedArc, "name" | "brief">>,
  cycles: readonly CycleWire[],
  ownSession: string | null,
): string | null {
  const names = new Set(arcs.map((a) => a.name));
  const held =
    ownSession === null
      ? cycles
      : cycles.map((cycle) => ({
          ...cycle,
          entries: cycle.entries.filter(
            (e) =>
              !(
                e.stated_by?.session === ownSession &&
                (e.state === "ready" || e.state === "waiting") &&
                !names.has(e.name ?? "")
              ),
          ),
        }));
  for (let i = 0; i < arcs.length; i++) {
    const arc = arcs[i];
    if (entryForArc(arc.name, cycles) !== null) continue;
    const holder = briefHolder(arc, held);
    if (holder === null) continue;
    return `arcs[${i}].brief: ${normalBrief(arc.brief)} already carries arc ${holderName(holder)}; write a brief of its own for ${arc.name}`;
  }
  return null;
}

/** A refusal in words: the leading `arcs[i].field: ` path removed. */
export function refusalWords(refusal: string): string {
  return refusal.replace(/^arcs\[\d+\](?:\.[a-z_]+(?:\[\d+\])?)?: /, "");
}
