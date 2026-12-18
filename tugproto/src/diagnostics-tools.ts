/**
 * The Diagnostics tools — one manifest, read by the Settings section and
 * checked against tugcast.
 *
 * Diagnostics is one per-instance switch, the tugbank domain
 * `dev.tugapp.diagnostics`: a master key, `enabled`, default off, and one key
 * per switch tool, named by the tool's id. Every tool is a captioned row in
 * Settings → Diagnostics, drawn from this list, and every row is disabled
 * while the master is off. A new tool is a new entry here.
 *
 * tugcast keeps the same ids in `TOOLS` (`tugrust/crates/tugcast/src/
 * diagnostics.rs`), which its gate reads; its test
 * `the_tool_manifest_matches_tugcast` fails when the two lists differ in an
 * id, a kind or a default, so a tool cannot be gated without also getting a
 * row, nor get a row without a gate knowing its id.
 *
 * @module diagnostics-tools
 */

/** The tugbank domain the switch lives in. */
export const DIAGNOSTICS_DOMAIN = "dev.tugapp.diagnostics";

/** The master key in {@link DIAGNOSTICS_DOMAIN}. */
export const DIAGNOSTICS_ENABLED_KEY = "enabled";

/**
 * How a tool's row is drawn.
 *
 * - `switch`: a switch whose key is the tool's id, read under the master.
 * - `state`: shows what is in force and offers no control.
 * - `button`: a button that does one thing now.
 */
export type DiagnosticToolKind = "switch" | "state" | "button";

/** One row of Settings → Diagnostics. */
export interface DiagnosticTool {
  /** The tool's key in the domain, and its id in tugcast's refusals. */
  readonly id: string;
  /** The row's label. */
  readonly label: string;
  /** One sentence under the label: what the tool lets another program do. */
  readonly caption: string;
  /** What it exposes: the routes, globals or controls behind it. */
  readonly exposes: string;
  /** The fuller account the row's info tooltip gives: what it is for, and what it costs to leave on. */
  readonly detail: string;
  /** How the row is drawn. */
  readonly kind: DiagnosticToolKind;
  /** For a `switch`, its value with the master on and no key written. */
  readonly defaultOn: boolean;
}

/** Every tool, in the order Settings shows them. */
export const DIAGNOSTIC_TOOLS: readonly DiagnosticTool[] = [
  {
    id: "run-code",
    label: "Run code in Tug",
    caption: "Lets a program run JavaScript inside Tug's pages and read the answer.",
    exposes: "/api/eval, and the tugtool deck motion reading verbs that ride it",
    detail: "The broadest tool: a program can evaluate any script in any of Tug's pages and read what it returns, including what you have typed and what the transcripts show. Diagnosis tools and the tugtool deck readings are built on it. Turn it off if you only need the other readings.",
    kind: "switch",
    defaultOn: true,
  },
  {
    id: "drive-deck",
    label: "Drive the deck",
    caption: "Lets a program send the deck any action, beyond the scripting verbs that always work.",
    exposes: "every /api/tell action outside the scripting vocabulary",
    detail: "The scripting verbs (open a card, focus a session and the like) always work. This adds every other action the deck understands, so a program can press anything you could press from the menus or the keyboard.",
    kind: "switch",
    defaultOn: true,
  },
  {
    id: "deck-readings",
    label: "Deck readings",
    caption: "Puts the deck's diagnostic readings on its pages for a program to read.",
    exposes: "the deck's diagnostic window globals",
    detail: "Installs the deck's reading handles on every page, such as the motion trace and its frame timings, so a program running code in Tug has something to read. Without it, Run code in Tug still works but finds no readings.",
    kind: "switch",
    defaultOn: true,
  },
  {
    id: "page-list",
    label: "Page and connection list",
    caption: "Lists the pages connected to Tug and what each one is showing.",
    exposes: "/api/pages",
    detail: "Lists every page connected to tugcast, which card or window it belongs to, and its connection state. Useful for finding which page to read or drive.",
    kind: "switch",
    defaultOn: true,
  },
  {
    id: "host-state",
    label: "Host state",
    caption: "Lets a program read the Mac app's windows, cards and launch state.",
    exposes: "/api/host/state",
    detail: "Reports what the Mac app knows: its windows and their frames, the cards each one hosts, and how this launch went. It changes nothing; it only answers.",
    kind: "switch",
    defaultOn: true,
  },
  {
    id: "ledger-readings",
    label: "Ledger readings",
    caption: "Lets a program read the change ledger's census and changesets.",
    exposes: "/api/ink-census, /api/changesets",
    detail: "Reads the change ledger: which session each changed file is attributed to, and the changesets each session recorded.",
    kind: "switch",
    defaultOn: true,
  },
  {
    id: "motion-recording",
    label: "Motion recording",
    caption: "Records every frame of the deck's motion for a program to read.",
    exposes: "the motion recorder and the commit census",
    detail: "Keeps a record of every animation frame and every React commit for a program to read afterwards. It costs time on every frame while on, so leave it off except while measuring motion.",
    kind: "switch",
    defaultOn: false,
  },
  {
    id: "still-loops",
    label: "Still looping animations",
    caption: "Stops animations that loop forever, so frame readings settle.",
    exposes: "the motion guard's loop stilling",
    detail: "Spinners and other animations that never end keep the page drawing, so a reading that waits for frames to settle never finishes. This stills them. Leave it off for normal use: things that should move will not.",
    kind: "switch",
    defaultOn: false,
  },
  {
    id: "trace-all-kinds",
    label: "Trace ring records all kinds",
    caption: "Records every kind of event in the trace ring, not only the ones the app keeps.",
    exposes: "the deck trace ring",
    detail: "The trace ring normally keeps only the event kinds the app needs to explain itself. This records every kind, which fills the ring faster and shortens how far back it reaches.",
    kind: "switch",
    defaultOn: false,
  },
  {
    id: "webkit-features",
    label: "WebKit feature override",
    caption: "Shows whether a WebKit feature override is in force for this launch.",
    exposes: "TUG_WK_FEATURES",
    detail: "Set by launching Tug with TUG_WK_FEATURES in its environment, which turns WebKit features on or off. It is honoured only when Diagnostics was on at launch, and cannot be changed here; relaunch without the variable to clear it.",
    kind: "state",
    defaultOn: false,
  },
  {
    id: "update-feed",
    label: "Update feed override",
    caption: "Shows whether the update feed is overridden for this launch.",
    exposes: "TUG_SPARKLE_FEED, TUG_SPARKLE_LOCAL_ENCLOSURE, TUG_SPARKLE_AUTOPILOT",
    detail: "Set by launching Tug with one of the TUG_SPARKLE variables, which point updates at another feed or a local build and can run the update without asking. Relaunch without them to use the real feed.",
    kind: "state",
    defaultOn: false,
  },
  {
    id: "test-harness",
    label: "Test harness",
    caption: "Shows whether the debug build's test harness socket is armed.",
    exposes: "TUGAPP_TEST_SOCKET, debug builds only",
    detail: "A debug build launched with TUGAPP_TEST_SOCKET listens on that socket for the app-test harness, which can then drive the native app. Release builds never arm it.",
    kind: "state",
    defaultOn: false,
  },
  {
    id: "capture-frames",
    label: "Capture frames",
    caption: "Writes the next thirty composited frames to a folder.",
    exposes: "the host's frame capture",
    detail: "Asks the Mac app to capture thirty frames of this window about 80 ms apart, as the window server painted them, into a folder under /tmp, and shows the folder in Finder. Useful for reading an animation frame by frame.",
    kind: "button",
    defaultOn: false,
  },
  {
    id: "devtools",
    label: "DevTools",
    caption: "Opens the DevTools card.",
    exposes: "the DevTools card",
    detail: "Opens the DevTools card, or raises it if it is open: the deck's log and its telemetry, read live.",
    kind: "button",
    defaultOn: false,
  },
];
