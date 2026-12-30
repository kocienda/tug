/**
 * mockup-transcript-proposals-figures.ts — the figures the Transcript
 * Proposals mockup draws, as the specs the Session card's own renderer takes.
 *
 * Every number is measured: the counts from the 14 most recent sessions of
 * this project (65 turns, 1,464 tool calls), the timings and outcomes from
 * two of their turns.
 */

const spec = (value: unknown): string => JSON.stringify(value);

/** What the 1,464 calls did. */
export const CALLS_BY_KIND = spec({
  tugchart: 1,
  form: "bar",
  orient: "horizontal",
  title: "Half of all tool calls only read",
  subtitle: "1,464 calls in 65 turns of 14 recent sessions",
  unit: "calls",
  format: "int",
  categories: ["Reading", "Editing", "Tests", "Checks and builds", "Work records", "Everything else"],
  series: [{ name: "calls", values: [759, 239, 144, 114, 93, 115] }],
});

/** How many blocks a turn stacks up. */
export const CALLS_PER_TURN = spec({
  tugchart: 1,
  form: "bullet",
  title: "One turn in ten stacks 45 blocks or more",
  unit: "tool blocks in a turn",
  format: "int",
  items: [
    { label: "Median turn", value: 16, range: [0, 93] },
    { label: "Three in four", value: 37, range: [0, 93] },
    { label: "Nine in ten", value: 45, range: [0, 93] },
    { label: "The longest", value: 93, range: [0, 93] },
  ],
});

/** The redrawn turn's four check runs. */
export const TURN_CHECKS = spec({
  tugchart: 1,
  form: "dots",
  title: "Green before the change and green after it, with 8 tests added",
  rows: [
    { label: "Type check", items: ["good", "good"] },
    { label: "Unit tests, 398 then 406", items: ["good", "good"] },
  ],
});

/** A harder turn's checks: an audit that met one red test. */
export const AUDIT_CHECKS = spec({
  tugchart: 1,
  form: "dots",
  title: "One app-test was red twice, then green once the test app was rebuilt",
  rows: [
    { label: "The repair's 19 tests", items: ["good"] },
    { label: "Whole verify", items: ["bad", "good"] },
    { label: "at1050 alone", items: ["bad", "bad", "good"] },
    { label: "21 selected app-tests", items: ["good"] },
  ],
});

/** Where the redrawn turn's four minutes went, in seconds from its start. */
export const TURN_TIME = spec({
  tugchart: 1,
  form: "spans",
  title: "Writing the change took a third of the turn's four minutes",
  unit: "seconds",
  format: "secs",
  items: [
    { label: "Reading", start: 0, end: 68 },
    { label: "Baseline checks", start: 68, end: 93 },
    { label: "Reading the waits", start: 93, end: 118 },
    { label: "Writing the change", start: 118, end: 195, status: "accent" },
    { label: "Checks", start: 195, end: 214, status: "good" },
    { label: "Commit and close", start: 214, end: 241 },
  ],
});

/** One real session's ten turns, by how long each ran. */
export const SESSION_TURNS = spec({
  tugchart: 1,
  form: "bar",
  title: "Two of this session's ten turns took over half its time",
  subtitle: "A ten-turn session of the same week, 50 minutes of work",
  unit: "time in the turn",
  format: "secs",
  categories: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"],
  series: [{ name: "time", values: [106, 327, 18, 1134, 29, 328, 675, 63, 145, 201] }],
});

const LAYOUT = "tugdeck/src/components/tugways/cycle-surface/cycle-map-layout.ts";

/** What the redrawn turn's answer describes in three paragraphs. */
export const PLANES = spec({
  tugdiagram: 1,
  form: "flow",
  title: "A cycle's entries split into two planes, with a port for every wait that crosses",
  columns: [
    [{ id: "cycle", name: "A cycle's entries", sub: "implied waits dropped first" }],
    [
      {
        id: "briefed",
        name: "Briefed plane",
        sub: "entries with a brief",
        rows: [
          { name: "Entries and their seals" },
          {
            key: 1,
            name: "Port for a stub",
            lit: "caution",
            what: "Stands for a stub that a briefed entry waits on.",
            where: LAYOUT,
          },
        ],
      },
      {
        id: "stubs",
        name: "Stubs' plane",
        sub: "promised, not yet briefed",
        rows: [
          { name: "Stubs, with no seal" },
          {
            key: 2,
            name: "Port for a briefed entry",
            lit: "caution",
            what: "Stands for a briefed entry a stub waits on, and survives a fold.",
            where: LAYOUT,
          },
        ],
      },
    ],
    [{ id: "engine", name: "Layout engine", sub: "as it was" }],
  ],
  edges: [
    { from: "cycle", to: "briefed" },
    { from: "cycle", to: "stubs" },
    { from: "briefed", to: "engine" },
    { from: "stubs", to: "engine" },
  ],
  legend: [{ tone: "caution", text: "a wait that crosses between the planes" }],
});
