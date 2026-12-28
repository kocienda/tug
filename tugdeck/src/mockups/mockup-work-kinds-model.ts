/**
 * mockup-work-kinds-model.ts — the made-up project the Work Kinds mockup draws,
 * and the rules it proposes for spikes and checklists on a cycle.
 *
 * Everything here is pure: the state is what a record would hold, and how each
 * entry stands is worked out from it, as a cycle's entries are today. The
 * rules being tried:
 *
 *   - One number sequence for every kind, so `7` names one thing on a cycle
 *     whatever it is, and a wait is a number whatever it waits on.
 *   - A spike asks one question, and is a mockup or a code test. It is
 *     finished when an answer is chosen. An answer may suggest dropping the
 *     arcs it makes pointless; only the user drops them.
 *   - A spike blocks the work after it, or informs it. One that informs is
 *     waited on by nothing, so the work goes on while its question is open.
 *   - A checklist is finished when every item is settled: done, dropped, or
 *     made a sketch. A standing list belongs to the project and never finishes.
 *   - In an ordered list only the first open item can be checked.
 *   - A wait is met when what it names is finished or dropped.
 */

// ---------------------------------------------------------------------------
// The records
// ---------------------------------------------------------------------------

export type WorkKind = "arc" | "spike" | "list" | "stub";

/** The map's own words for how an entry stands. */
export type Standing = "joined" | "running" | "dropped" | "ready" | "waiting" | "stub";

export interface WorkEntry {
  n: number;
  kind: WorkKind;
  title: string;
  waits: readonly number[];
  from: readonly string[];
  /** What an arc or a stub is for, in a line. */
  about?: string;
}

export interface SpikeOption {
  id: string;
  label: string;
  /** What the spike found about it: the evidence the choice rests on. */
  found: string;
  /** The entries this answer suggests dropping. */
  drops?: readonly number[];
}

export interface SpikeRecord {
  question: string;
  /** What was made to find out: a card to look at, or code to run and measure. */
  tried: { by: "card" | "code"; name: string };
  /** Whether it blocks the work after it until it is answered, or only informs that work. */
  blocks: boolean;
  options: readonly SpikeOption[];
  /** The chosen option's id, or null while the question is open. */
  answer: string | null;
}

export type ItemState = "open" | "done" | "dropped" | "sketched";

export interface ListItem {
  id: string;
  text: string;
  state: ItemState;
}

export interface ListRecord {
  ordered: boolean;
  /** Belongs to the project, takes items for as long as it lives, and never finishes. */
  standing: boolean;
  items: readonly ListItem[];
}

export interface WorkState {
  /** An arc that has opened, by number. An arc that has not is absent. */
  arcs: Readonly<Record<number, "running" | "joined">>;
  /** By entry number as a string, or a name of its own for one on no cycle. */
  spikes: Readonly<Record<string, SpikeRecord>>;
  lists: Readonly<Record<string, ListRecord>>;
  /** What the user said to an answer's suggestion to drop an entry, by its number. */
  verdicts: Readonly<Record<number, "drop" | "keep">>;
}

// ---------------------------------------------------------------------------
// The project
// ---------------------------------------------------------------------------

export const CYCLE_NAME = "Offline reading";
export const SKETCH_WANT = "Read without a connection";

/** The spike and the list that belong to the project and to no cycle. */
export const LOOSE_SPIKE = "loose";
export const BUGS = "bugs";

export const ENTRIES: readonly WorkEntry[] = [
  { n: 1, kind: "arc", title: "Save an article", waits: [], from: ["A"], about: "Keeps one article and its images on disk." },
  { n: 2, kind: "spike", title: "Database or flat files", waits: [1], from: ["A"] },
  { n: 3, kind: "arc", title: "Article store", waits: [2], from: ["A"], about: "Holds every saved article, in the shape the spike chose." },
  { n: 4, kind: "arc", title: "Full-text index", waits: [3], from: ["A"], about: "Finds a word in any saved article, inside the database." },
  { n: 5, kind: "spike", title: "When two edits clash", waits: [1], from: ["A"] },
  { n: 6, kind: "arc", title: "Conflict view", waits: [5], from: ["A"], about: "Shows both versions of a note and lets the reader keep one." },
  { n: 7, kind: "list", title: "Before the beta", waits: [3, 6], from: ["A"] },
  { n: 8, kind: "arc", title: "Beta release", waits: [7], from: ["A"], about: "Ships offline reading to the beta group." },
  { n: 9, kind: "list", title: "Loose ends", waits: [1], from: ["A"] },
  { n: 10, kind: "stub", title: "Highlights offline", waits: [], from: ["A"], about: "Promised by the brief for Save an article; not written up yet." },
];

const items = (key: string, ...rows: readonly (readonly [string, ItemState])[]): ListItem[] =>
  rows.map(([text, state], i) => ({ id: `${key}-${i + 1}`, text, state }));

export const START: WorkState = {
  arcs: { 1: "joined" },
  verdicts: {},
  spikes: {
    "2": {
      question: "Which opens a library of 5,000 articles fast enough: one database, or a file for each article?",
      tried: { by: "code", name: "Open 5,000 articles both ways, timed" },
      blocks: true,
      options: [
        { id: "db", label: "One database", found: "Opens in 40 ms. Search comes with it. One damaged file loses the library." },
        {
          id: "files",
          label: "A file for each",
          found: "Opens in 310 ms. Any one article can be copied or restored alone. No search inside the store.",
          drops: [4],
        },
      ],
      answer: null,
    },
    "5": {
      question: "What should a reader see when the same note was edited on two devices?",
      tried: { by: "card", name: "Clashing notes, drawn two ways" },
      blocks: true,
      options: [
        { id: "newest", label: "Newest wins", found: "Simplest to build. Three of five readers lost words they wanted." },
        { id: "both", label: "Keep both", found: "Every reader found their words. It needs a view of its own." },
      ],
      answer: "both",
    },
    [LOOSE_SPIKE]: {
      question: "Is the new page parser worth a cycle of its own?",
      tried: { by: "code", name: "The 12 pages the old parser gets wrong" },
      blocks: false,
      options: [
        { id: "yes", label: "Yes, start one", found: "It reads 9 of the 12 pages the old one gets wrong." },
        { id: "no", label: "No, patch the old one", found: "Two small fixes to the old parser reach 7 of the 12." },
      ],
      answer: null,
    },
  },
  lists: {
    "7": {
      ordered: true,
      standing: false,
      items: items(
        "beta",
        ["Import an old library and count the articles", "open"],
        ["Read for a day with the network off", "open"],
        ["Write the notes for beta readers", "open"],
      ),
    },
    "9": {
      ordered: false,
      standing: false,
      items: items(
        "ends",
        ["The saved mark lags a beat on a slow disk", "open"],
        ["Say how much space an article takes", "done"],
        ["Remove the old download folder setting", "open"],
        ["Captions are lost from saved images", "open"],
      ),
    },
    [BUGS]: {
      ordered: false,
      standing: true,
      items: items(
        "bug",
        ["Scrolling jumps when a wide table loads late", "open"],
        ["The share sheet opens twice on a double press", "open"],
        ["Dates read a day early west of Greenwich", "done"],
        ["Pinned tags lose their order after a restart", "open"],
      ),
    },
  },
};

// ---------------------------------------------------------------------------
// How each entry stands
// ---------------------------------------------------------------------------

export const settled = (item: ListItem): boolean => item.state !== "open";

export const listDone = (list: ListRecord): boolean => !list.standing && list.items.every(settled);

/** Whether an item can be checked now: in an ordered list, only the first open one. */
export function canCheck(list: ListRecord, item: ListItem): boolean {
  if (item.state === "done") return true;
  if (item.state !== "open") return false;
  return !list.ordered || list.items.find((i) => !settled(i))?.id === item.id;
}

/** Every entry, by the waits that block: a wait on a spike that informs gives way to the spike's own. */
export function liveEntries(state: WorkState): readonly WorkEntry[] {
  const byN = new Map(ENTRIES.map((e) => [e.n, e]));
  const through = (n: number): readonly number[] =>
    state.spikes[String(n)]?.blocks === false ? byN.get(n)!.waits.flatMap(through) : [n];
  return ENTRIES.map((e) => ({ ...e, waits: [...new Set(e.waits.flatMap(through))] }));
}

/** The entries the user dropped on an answer's suggestion, each with the spike that suggested it. */
export function droppedBy(state: WorkState): ReadonlyMap<number, number> {
  const out = new Map<number, number>();
  for (const e of ENTRIES) {
    if (e.kind !== "spike") continue;
    const spike = state.spikes[String(e.n)]!;
    for (const n of spike.options.find((o) => o.id === spike.answer)?.drops ?? []) if (state.verdicts[n] === "drop") out.set(n, e.n);
  }
  return out;
}

export function standings(state: WorkState): ReadonlyMap<number, Standing> {
  const dropped = droppedBy(state);
  const finished = (e: WorkEntry): boolean =>
    e.kind === "arc"
      ? state.arcs[e.n] === "joined"
      : e.kind === "spike"
        ? state.spikes[String(e.n)]!.answer !== null
        : e.kind === "list" && listDone(state.lists[String(e.n)]!);
  const byN = new Map(ENTRIES.map((e) => [e.n, e]));
  const met = (n: number): boolean => dropped.has(n) || finished(byN.get(n)!);
  return new Map(
    liveEntries(state).map((e): [number, Standing] => {
      if (finished(e)) return [e.n, "joined"];
      if (dropped.has(e.n)) return [e.n, "dropped"];
      if (e.kind === "stub") return [e.n, "stub"];
      if (e.kind === "arc" && state.arcs[e.n] === "running") return [e.n, "running"];
      return [e.n, e.waits.every(met) ? "ready" : "waiting"];
    }),
  );
}

/** How the cycle counts itself: arcs landed, and every other kind beside them, never in them. */
export function cycleCounts(state: WorkState): string[] {
  const stands = standings(state);
  const of = (kind: WorkKind): WorkEntry[] => ENTRIES.filter((e) => e.kind === kind);
  const landed = of("arc").filter((e) => stands.get(e.n) === "joined").length;
  const asking = of("spike").filter((e) => stands.get(e.n) !== "joined").length;
  const all = of("list").flatMap((e) => state.lists[String(e.n)]!.items);
  const stubs = of("stub").length;
  return [
    `${landed}/${of("arc").length} landed`,
    ...(asking > 0 ? [`${asking} open ${asking === 1 ? "question" : "questions"}`] : []),
    `${all.filter(settled).length}/${all.length} checked`,
    `${stubs} ${stubs === 1 ? "stub" : "stubs"}`,
  ];
}

// ---------------------------------------------------------------------------
// Where each kind stands on the map
// ---------------------------------------------------------------------------

/**
 * The three placements compared:
 *   - `graph`: every spike and list is a mark in the graph.
 *   - `gates`: a spike or list is in the graph while something waits on it;
 *     one nothing waits on stands on a shelf under it, as stubs do.
 *   - `attached`: the graph is arcs alone, and a spike or list hangs from the
 *     arc it blocks or informs, or from the arc it came out of.
 */
export type Placement = "graph" | "gates" | "attached";

export interface PlacedMap {
  /** What the graph draws, with the waits it draws them by. */
  graph: readonly WorkEntry[];
  /** The spikes and lists on a shelf under the graph. */
  shelf: readonly WorkEntry[];
  /** The marks hung from an arc, by the arc's number. */
  hung: ReadonlyMap<number, readonly WorkEntry[]>;
}

export function placeMap(placement: Placement, state: WorkState): PlacedMap {
  const work = liveEntries(state).filter((e) => e.kind !== "stub");
  const waitedOn = (n: number): boolean => work.some((e) => e.waits.includes(n));
  if (placement !== "attached") {
    const shelf = placement === "gates" ? work.filter((e) => e.kind !== "arc" && !waitedOn(e.n)) : [];
    return { graph: work.filter((e) => !shelf.includes(e)), shelf, hung: new Map() };
  }
  const byN = new Map(work.map((e) => [e.n, e]));
  // The arcs a wait comes down to, once what stands between is off the graph.
  const arcsBehind = (e: WorkEntry): number[] => [
    ...new Set(e.waits.flatMap((n) => (byN.get(n)!.kind === "arc" ? [n] : arcsBehind(byN.get(n)!)))),
  ];
  const arcs = work.filter((e) => e.kind === "arc");
  const hung = new Map<number, WorkEntry[]>();
  for (const e of work) {
    if (e.kind === "arc") continue;
    // One that informs still hangs from the arc it informs, so the record's own waits are read.
    const holds = ENTRIES.filter((a) => a.kind === "arc" && a.waits.includes(e.n)).map((a) => a.n);
    for (const n of holds.length > 0 ? holds : arcsBehind(e)) hung.set(n, [...(hung.get(n) ?? []), e]);
  }
  return { graph: arcs.map((a) => ({ ...a, waits: arcsBehind(a) })), shelf: [], hung };
}

// ---------------------------------------------------------------------------
// The gestures
// ---------------------------------------------------------------------------

export type WorkAction =
  | { type: "arc"; n: number; to: "running" | "joined" }
  | { type: "answer"; spike: string; option: string | null }
  | { type: "blocks"; spike: string; blocks: boolean }
  | { type: "verdict"; n: number; to: "drop" | "keep" }
  | { type: "item"; list: string; item: string; to: ItemState }
  | { type: "add"; list: string; text: string }
  | { type: "order"; list: string; ordered: boolean }
  | { type: "reset" };

export function work(state: WorkState, action: WorkAction): WorkState {
  const withList = (key: string, change: (list: ListRecord) => ListRecord): WorkState => ({
    ...state,
    lists: { ...state.lists, [key]: change(state.lists[key]!) },
  });
  switch (action.type) {
    case "arc":
      return { ...state, arcs: { ...state.arcs, [action.n]: action.to } };
    case "answer": {
      // A new answer makes its own suggestions, so what was said to the last one's is forgotten.
      const was = state.spikes[action.spike]!;
      const suggested = new Set(was.options.flatMap((o) => o.drops ?? []));
      return {
        ...state,
        spikes: { ...state.spikes, [action.spike]: { ...was, answer: action.option } },
        verdicts: Object.fromEntries(Object.entries(state.verdicts).filter(([n]) => !suggested.has(Number(n)))),
      };
    }
    case "blocks":
      return {
        ...state,
        spikes: { ...state.spikes, [action.spike]: { ...state.spikes[action.spike]!, blocks: action.blocks } },
      };
    case "verdict":
      return { ...state, verdicts: { ...state.verdicts, [action.n]: action.to } };
    case "item":
      return withList(action.list, (list) => ({
        ...list,
        items: list.items.map((i) => (i.id === action.item ? { ...i, state: action.to } : i)),
      }));
    case "add":
      return withList(action.list, (list) => ({
        ...list,
        items: [...list.items, { id: `${action.list}-added-${list.items.length + 1}`, text: action.text, state: "open" }],
      }));
    case "order":
      return withList(action.list, (list) => ({ ...list, ordered: action.ordered }));
    case "reset":
      return START;
  }
}
