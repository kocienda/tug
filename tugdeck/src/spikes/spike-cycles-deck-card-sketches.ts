/**
 * spike-cycles-deck-card-sketches.ts — the text of every sketch on the three
 * cycles the Cycles Deck Card spike draws, as `tugtool sketch show` read them
 * on 2026-12-21, by the sketch's id. Each is the sketch's body without its
 * `# Sketch` heading and its source line; `source` is that line's session and
 * turns.
 */

export interface SketchText {
  text: string;
  source: string;
}

const body = (...parts: string[]): string => parts.join("\n\n");
const list = (...items: string[]): string => items.map((item) => `- ${item}`).join("\n");

export const SKETCH_TEXT: Readonly<Record<string, SketchText>> = {
  "0f5392ba": {
    text: body(
      "Make Tug lighter to run, using less memory and responding faster with fewer glitches, by drawing more of it natively while keeping the look it has now.",
      "A small native drawing layer grows from the window's edge inward, and web pages remain only where rich documents and text editing need them.",
      list(
        "A trial window draws a handful of controls natively, straight on the graphics card",
        "The existing themes feed the native controls, so both worlds wear one look",
        "Each native control is compared, pixel by pixel, with the one it replaces",
        "A reading says what each part of Tug costs to run today",
        "The deck canvas goes first in the app, then the costliest read-only surface",
        "Native always holds web, never the reverse, and text editing stays as it is",
      ),
    ),
    source: "session 6df1122a, turns 1–3",
  },
  "09734a45": {
    text: body(
      "Say what it means for slim's drawing to match the deck's, so that the check that compares them can pass, and passes only when nothing a person could see is wrong. The first bar, not one pixel different, turned out to mean copying the rounding habits of Apple's own drawing code, and every page stayed red over differences nobody can see.",
      "The comparison is judged in three parts, for every state of every component, and all three must hold.",
      list(
        "Sizes and positions match exactly.",
        "Flat areas of colour are within two steps of the deck's, which lets through the faint grain Apple's drawing adds and nothing else.",
        "Along edges and letters, no cluster of clearly different pixels is bigger than a few pixels, and no single pixel is far off.",
        "The exact count of differing pixels is still shown, as a reading and no longer as the verdict.",
        "The three real faults the comparison found are fixed: a missing divider line, a misplaced label on the smallest badge, and a list row a hair too tall.",
      ),
    ),
    source: "session 13066647, turns 1–2",
  },
  cf0ebc72: {
    text: body(
      "Make Tug's own controls behave like good Mac citizens when the keyboard, the pointer and the trackpad are used on them, so they feel native before a text field or anything else is added.",
      "Learn what the Mac really does with each kind of input by recording it, then have Tug's controls take part in that instead of deciding beside it.",
      list(
        "A native reference window records every key, click and scroll, to compare against Tug's controls",
        "Keys arrive as the Mac's named commands, honouring the user's own key settings",
        "Scrolling is left wholly to the Mac, and a click no longer tries to stop a glide",
        "Buttons and lists tell their owners what happened, the way native ones do",
        "Hover waits while a list is moving and returns when it stops",
        "A list of hand gestures, each with what it should show",
      ),
    ),
    source: "session f514c87d, turn 1",
  },
  f0583dfd: {
    text: body(
      "Make Tug's own controls the best possible Mac citizens, not only in how they take keys, clicks and scrolling but in everything a native control knows: when its window is in front, when nobody can see it, when it is resized, and what the user's system settings ask of it.",
      "Record what the Mac really does first, by hand at a native window, and only then rebuild Tug's controls to match, so that no decision rests on a guess.",
      list(
        "A native reference window and a matching record of Tug's controls, built before anything changes",
        "A list of hand gestures the user makes once natively and once in Tug, each with what it should show",
        "The brief for the controls is revised from those recordings before its work begins",
        "Controls learn their state from the Mac: front window, active app, visible or hidden, size and screen",
        "Nothing is drawn while nobody can see it, and everything a control watches is let go when it leaves",
        "Each later piece is told what part of the Mac it inherits, with tooltips and accessibility newly promised",
      ),
    ),
    source: "session c22f62fa, turns 11–13",
  },
  "5ce8b3e1": {
    text: body(
      "Make Tug's own controls behave exactly as the Mac's do, so nobody using them can tell the difference and new components can be built on them with confidence.",
      "Find every place they differ from the Mac's controls, change ours to match, and prove each change by recording both side by side.",
      list(
        "A press on a control is followed the way the Mac follows it, holding the app until the release",
        "Typing letters in a list jumps to the matching row, as a Mac list does",
        "Space, the arrows and keys during a press each do what the Mac's controls do",
        "Closing a window in any order is safe",
        "A wider hunt covers every key, every order of events and the awkward edge cases",
        "A final table shows each recording agreeing, or the reason one difference stays",
      ),
    ),
    source: "session 9455444e, turns 1–3",
  },
  a2e1941e: {
    text: body(
      "Finish making slak behave as AppKit's own controls do: close the holes the audit of the parity arc found, read every reading on macOS 15, 26 and 27 and not on 27 alone, and show a pressed look wherever AppKit shows one.",
      "Read native first in the Tart lab on all three systems, pin each native behaviour with a failing test, change slak, and take the reading again, until a pass finds nothing new.",
      list(
        "A lab recipe takes slim readings and runs the slim suite in a guest of each system.",
        "A row's press dragged to another row is read first, with the table's renewed deadline.",
        "The reference says which states a native control draws differently, and slak's components draw each of them in slak's own look.",
        "The tracking loop is hardened in three places and gets a test that runs the real event queue.",
        "Lists that change their rows are promised as a later piece; accessibility stays where the cycle already holds it.",
      ),
    ),
    source: "session 3900adbd, turns 6–7",
  },
  f6bc075b: {
    text: body(
      "Run every slim and slak test in the Tart lab instead of on this Mac: macOS 15, 26 and 27, all three in guests, two at a time, with the results reported back to the Session card that ran them.",
      "The host builds once; a matrix recipe runs the three systems in the two slots the system allows, and the existing recipes become the lab's.",
      list(
        "Two machine-wide slots, which every lab guest takes, app-tests included.",
        "One matrix recipe: Sequoia and Tahoe first, Golden Gate when a slot frees.",
        "One cell per system and item on the calling block, and one ledger suite per system.",
        "`just test-slim`, `just slim-reading` and `just slim-oracle` run in the lab, with no host fallback.",
        "The rule written into `CLAUDE.md` once the recipes exist.",
      ),
    ),
    source: "session 3900adbd, turns 9–10",
  },
  cbaaf1cb: {
    text: body(
      "Let a session run on OpenAI's models through Codex beside Claude Code, signed in with a ChatGPT plan, so a session can be switched from one service to the other.",
      "Codex does the work Claude Code does today, and Tug owns the sign-in and the choice between them.",
      list(
        "A sign-in with ChatGPT sits beside the Claude sign-in, in setup and in Settings",
        "An AI Engine control on the session chooses Claude Code or OpenAI Codex",
        "AI Model Settings shows only the chosen engine's models, and each engine remembers its own",
        "Changing the engine asks first, then carries the conversation across",
        "Approvals, questions, stop and the mode setting work the same on both",
        "What only one engine can do is kept on a list of differences",
      ),
    ),
    source: "session d1412aa1, turns 1–9",
  },
  d6369adf: {
    text: body(
      "Finish the groundwork for running a session on a second AI engine, so that adding one later changes only the places meant to change and never quietly reads Claude Code's files for another engine's session.",
      "Close the gaps a read of the landed groundwork found, with Claude Code still the only engine and nothing visible changing.",
      list(
        "Where a session's history lives is asked without assuming Claude Code's folder.",
        "Every place that knows which session it is reading uses that session's engine.",
        "A new session's engine is saved in one write, not two.",
        "The three lists of known engines are checked against each other.",
        "A new engine cannot start up as Claude Code by accident.",
        "A request an engine cannot answer leaves a trace in the log.",
      ),
    ),
    source: "session 66534065, turns 6–7",
  },
  "6cb33493": {
    text: body(
      "Make a session on OpenAI Codex as dependable and as finished as one on Claude Code, with nothing from the first bringup left broken, missing or owed.",
      "Each fault the review found is fixed where it lives, and the engine choice gets the look and the doors it should have had.",
      list(
        "A Codex session never runs unguarded, never hangs without saying so, and never loses its history",
        "Command output appears as it is produced, and a patch shows every file it changes",
        "Switching engines carries the conversation reliably, sized to the model's real limits",
        "The ChatGPT sign-in can be cancelled and no longer uses the Keychain",
        "The engine choice is a badge that shows each engine's version, on the card and in Settings",
        "The Session menu offers the engine choice",
      ),
    ),
    source: "session d8375950, turns 4–5",
  },
};
