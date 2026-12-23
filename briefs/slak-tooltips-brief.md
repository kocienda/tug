<!-- tug-brief: 8dceb28e -->
# Slak's tooltips: AppKit's behaviour by default, Tug's look and content

**Purpose:** A slak surface has no tooltips. An icon button cannot say its name, a cut-off title cannot be read whole, and a control cannot say why it is disabled. This brief settles how slak draws a tooltip, when it comes and goes, and what it can hold.

---

## Purpose {#purpose}

`briefs/slak-events-brief.md` promised this piece as "Tooltips, drawn by slak, with timing read from a native control". Its [B20] gave the limits: timing and dismissal are read from a native control, and `toolTip` and `addToolTipRect:owner:userData:` are out, because they draw the system's look.

The deck already has a tooltip, `TugTooltip`, whose behaviour was chosen for the web and is not known to match AppKit's. The user settled how the two combine. For timing, placement, animation, keyboard focus and disabled controls: "Follow AppKit for the defaults", with support for custom placements, "custom comings and goings" and custom behaviour. For content: "We do not need to follow AppKit here. Plain text is obvious. The additions we added for Tug would be great to have."

The user also asked that `just slim-demo` be updated with the features this work adds.

---

## Evidence {#evidence}

**[F01] No reading of a native tooltip exists.** `tugslim/READING.md` runs to R48 and none of it touches a tooltip. The delay, how long one stays, whether a second opens faster, where it stands, how it arrives and leaves, what dismisses it, and whether focus or a disabled control shows one are all unread. Nothing in this brief states AppKit's answer to any of them. **(verified)**

**[F02] The deck's look.** `tug-tooltip.css`: the `screen` surface, a 1px border, a 0.375rem radius, the overlay shadow, 0.375rem by 0.625rem of padding, 0.75rem type at a line height of 1.4, and an arrow filled with the ground. Text wraps at 300px, breaking inside a word that is too long. **(verified, read from the code)**

**[F03] The deck's behaviour.** **(verified, `tug-tooltip.tsx`, `tooltip-delay.ts`, `tooltip-dismiss.ts`)**

- The delay is a user setting in milliseconds, 200 by default, with 0 and Never among the choices.
- Every control pays the full delay; there is no faster second tooltip.
- It stands centred 6px above its control with an arrow, and can be put on any side with any alignment.
- It fades and grows in over 100ms, and fades and shrinks out over 80ms.
- Keyboard focus opens it.
- A press, a right-click, the wheel, a scroll of something its control sits in, a command, a menu, or its card or app going away closes it.
- Only one stands at a time, and where one control sits inside another the inner one's wins.

**[F04] What the deck's tooltip holds beyond plain text.** **(verified, `tug-tooltip.tsx`, `entity-tips.tsx`, `entity-tips.css`)**

- **A shortcut badge** beside the text, given as text or read from the command it names.
- **A block of facts** about a commit, a session, a file, an arc or a help page, up to 27rem wide: a semibold title, secondary rows, monospace rows, and for a commit a summary line and a list of its files with a status mark, a path and the counts of lines added and removed.
- **Only when cut off**: shown only if the control's own text is clipped, measured as it opens.
- **Pinned**: a report such as "Stopping…" that stands over its control while an act is under way. It ignores everything that closes a tooltip, shows even when tooltips are off, and takes no pointer.

**[F05] The menus left the window this needs.** `tugslim/slak/SlakMenu.m` draws a panel and Tug's own shadow in a borderless, clear window that never becomes key, and `slak_menu` holds its rules in C with no window. `slak_window_watch.m` reads a window's frame and opacity from the window server, for AppKit's windows and slak's alike. **(verified)**

**[F06] A disabled slak part takes no hover.** `SlakSurface.h` says so, and `briefs/slak-events-brief.md` [B10] decided it. So a tooltip on a disabled control cannot be driven by the hover look. **(verified)**

**[F07] Slim draws text a line at a time.** The display list holds single lines, clipped where asked, and a search of `tugslim/core`, `tugslim/metal` and `tugslim/slak` found no code that breaks text into lines. **(verified by search)**

**[F08] The Workspaces card uses two kinds of tooltip.** Labels on its buttons, and a file's block of facts on a path (`tugdeck/src/components/cards/cards-card.tsx`). **(verified)**

**[F09] The demo has menus and no tooltips.** `tugslim/demo/` has six panes, Tasks, Controls, Text fields, Icons, Themes and Drawing, beside a sidebar and a status bar. Its Controls pane already has popup buttons, submenus and a context menu. **(verified)**

---

## Decisions {#decisions}

**[B01] The look and the content are Tug's, and the default behaviour is AppKit's.** An owner who asks for nothing gets what a native control does, in the deck's bubble. Each default comes from a reading on macOS 15, 26 and 27, and never from memory or from the deck. Where the deck does something else [F03], that is a custom behaviour an owner can ask for [B03] to [B06]. Where the three systems differ, the arc handles it as slak has handled earlier differences and records it in `tugslim/READING.md`.

**[B02] Native tooltips are read before anything is built.** The reference window gains tooltips on its button, its segments, its switch, its table's rows, its text field and a disabled control. `toolTip` is used in that window alone. The readings, from R49 on, cover:

- **arriving:** the delay from rest, what movement restarts it, and whether a pointer that never rests ever opens one;
- **the second one:** the delay on a neighbour while one stands and shortly after it closes, and when that lapses;
- **staying:** whether it goes by itself and after how long, and movement within the control;
- **closing:** leaving the control, a press, a right press, the wheel and a scroll under a still pointer, a key, a menu, another app coming forward, the window closing;
- **opening conditions:** a window that is not key, an app that is not active, keyboard focus, a disabled control, a press held;
- **placement:** against the pointer and the control, near each screen edge, and a text long enough to wrap;
- **look over time:** how it arrives and how it leaves.

**[B03] The delay is a value the owner can set.** Its default is AppKit's, as read. It is given in milliseconds, for a whole surface or for one part, and Never is one of its values, so the shipping app can hand it the user's Tooltip Delay setting. A changed value reaches the next hover. Whether a second tooltip opens sooner follows AppKit.

**[B04] Placement is AppKit's by default, and can be set per part.** The custom placements are the deck's: a side, an alignment and a distance from the part, with or without the arrow. One with no room is moved or flipped to stay on the screen. The arrow belongs to these placements, since it points at a part; the default has it only if AppKit's reading gives it something to point at. One that focus opens has no pointer to stand by, so with the default placement it stands 6 points under its part, left edges level.

**[B05] Arrival and departure are AppKit's by default, and can be set.** An owner can choose none, a fade, or the deck's fade with growth, each with its own durations. Reduced motion is followed as `briefs/slak-events-brief.md` [B17] has it.

**[B06] What opens and closes one is AppKit's by default, and can be set.** Keyboard focus opens one by default only if a native control's does, and an owner can turn that on or off. Turned on, it opens with no delay, as the deck's does. The rules that are Tug's whatever AppKit does are two: one tooltip stands at a time, pinned ones aside [B08], and none stands beside an open menu.

**[B07] A disabled part shows one if a native disabled control does.** The tooltip follows the pointer's place among the parts, separately from the hover look, which a disabled part still never shows [F06].

**[B08] A tooltip holds everything the deck's holds [F04].** That is wrapped plain text, the shortcut badge, the block of facts with a commit's file list, showing only when cut off, and pinning.

- The content is plain data, as a menu's is, from which a C component draws the display list. The kinds of row in a block of facts are the data's; which rows a commit or a file has is the owner's.
- The shortcut is text. Looking it up from a command waits for the data road.
- A pinned tooltip ignores the delay, Never and every closing rule, as the deck's does, and goes when its owner unpins it, its part goes, or its window goes. It has no pointer to stand by, so it is placed against its part.
- Three things about a pinned one were settled in building it. It stands over its part's window alone and moves with it, where an ordinary one stands over everything: it outlives its app going to the back, and must not then lie over another app's windows, as the deck's cannot. While nothing of its part is seen, scrolled away or hidden, neither is it, and it comes back with the part. And while a part has one pinned, that part's own tooltip does not open, since the two would lie on each other.
- Cut off means that a line the part drew in a clipping box is more than half a point wider than the box shows, or starts before it. A row and a segment each answer for their own text.
- The owner can change the content while one stands, and it is measured and drawn again.

**[B09] Any part can have one, and so can a list's row and a single segment.** A row's is asked for as it is about to open, so a list of thousands prepares none. A part's cut-off test asks what the part drew, at that moment. A list whose rows are cells, as the demo's icons are, can have one for each cell.

**[B10] Slim learns to wrap text.** A line-breaking measure in slim gives the lines and their box for a width, breaking inside a word that does not fit, and the component pushes each line as it pushes any other. It is a primitive of slim's and not the tooltip's own, because later components will want it. It is judged against WebKit's line breaks. Two things were settled in building it. Between two ASCII characters WebKit breaks by a table of its own, so a path breaks after a hyphen or a question mark and never after a slash, and slim carries that table; for the rest both ask the system. And the deck draws Japanese and Korean in IBM Plex web fonts cut into hundreds of pieces, which slim does not load, so slim draws them in the system's font: the breaks follow the same rules, but at that font's widths. Loading those fonts is not this arc's.

**[B11] It is drawn in a window slak owns, which takes nothing.** The window is the menus' kind [F05]: borderless, clear, never key, with Tug's shadow in a transparent margin. It passes every pointer event through to what is beneath, so it never takes a press or changes what is hovered. The window under it stays key and its surface stays lit, as `briefs/slak-events-brief.md` [B14] requires. What the menus' window and this one share is written once.

**[B12] The rules live in C and are tested with no window.** When one opens, when the next opens sooner, what closes it, and where it stands on a screen of a given size are functions with time passed in, as `slak_menu`'s are. The surface carries the pointer, the keys and one timer to them. No timer runs while nothing is waiting to open or close.

**[B13] The demo shows every feature this adds.** `just slim-demo` gains:

- **Controls:** a tooltip on each control, some with a shortcut badge, one long enough to wrap, one on a disabled control, and a button whose press pins a report over it for a moment. If native disabled controls show none, the disabled one shows none either.
- **Tooltip settings, on the same pane:** the delay in real milliseconds and Never, the placement, how it comes and goes, and whether focus opens it, each beginning at AppKit's default.
- **Tasks:** a row's full title, only when the title is cut off, and a block of facts in the panel beside the list.
- **Icons:** each icon's name.
- **Themes:** the tooltip follows the theme, as everything in the demo does.

**[B14] It is judged as every slak piece is.** The gallery gains a page of tooltips at rest, in every content [B08] and every side, which `just slim-oracle` compares with WebKit's drawing of the deck's stylesheets in both themes. Its live page gains the reference's tooltips, and the readings of [B02] are taken again, native beside slak. All of it runs in the lab on macOS 15, 26 and 27, never on the host. The demo is a demo and judges nothing.

---

## Open Questions {#open-questions}

- **What AppKit does**, in every item of [B02]. **Answered** by R49 to R55 (`tugslim/READING.md`, *Tooltips*), on macOS 15, 26 and 27, and nothing read contradicts a decision. The defaults they give:
  - [B03] One opens 1.5 s after the pointer enters the part, and moving inside the part does not start the wait again. When one stood within the last 0.5 s, the next opens after 0.3 s.
  - [B04] Its left edge is at the pointer and its top 19 points below, with no arrow. It is moved left to stay on the screen, and put above the pointer, 17 points clear, when it does not fit below. It stays where it opened.
  - [B05] It arrives in one step. After the pointer leaves it stands 0.5 s, then fades over 0.7 s. Everything else that closes one takes it away at once.
  - [B06] A press of either button, any key but a modifier alone, a scroll of what the part is in, a menu, and the app no longer being active each close it. Time alone never does. Keyboard focus opens none, nor does a held press or an app that is not active; a window that is not key shows them.
  - [B07] A native disabled control shows one, so a disabled part does.
  - Two choices are slak's. A native tooltip is left standing when its window is closed by its owner, and slak's goes with its window. When the app is made active under a pointer already at rest on a control, macOS 15 opens one and 26 and 27 do not, and slak follows 26 and 27.
- **Can a tooltip that is up be put in front of the oracle?** **Answered:** no, and it need not be. The deck's opens into an overlay outside its control, so the oracle's page draws a still bubble in the stylesheets' own classes, as the menus' page does, with Radix's arrow in the style its popper gives it (`tugslim/READING.md`, *The tooltip's look*).

---

## Non-goals {#non-goals}

- **The system's tooltip on a slak surface, in any form.** Ruled out by the foundation's [B02].
- **The deck's behaviour as slak's default.** The recommendation to keep the deck's placement, centred above with an arrow, was considered and not taken: AppKit's is the default and the deck's is a choice [B04].
- **A tooltip the pointer can enter or press in.** The deck's cannot be either.
- **Changing the deck's web tooltips.**
- **Reading the user's Tooltip Delay setting, or a command's bound shortcut.** Both need the data road, which is its own entry on the cycle.
- **Tooltips on menu items, and VoiceOver.** Accessibility is its own entry.
- **Anything in `Tug.app`.** The gallery and the demo only.

---

## Exit {#exit}

**An arc**, `slak-tooltips`. A sketch of its steps, in order:

1. The native readings [B02]: the reference's tooltips, the driver's sections, and the results in `tugslim/READING.md`.
2. Text wrapping in slim [B10], with its page for the oracle.
3. The tooltip drawn [B08]: text, badge, arrow and the block of facts, its gallery page and the oracle's comparison.
4. The rules in C [B12], from step 1's readings, with the custom choices of [B03] to [B06].
5. The window and the surface [B11], [B09], [B07]: tooltips on parts, rows and segments, live in the gallery.
6. Showing only when cut off, and pinning [B08].
7. The demo [B13].
8. The readings again, native beside slak, in the lab, with every difference closed or written down.
