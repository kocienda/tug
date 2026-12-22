<!-- tug-brief: f72b56e9 -->
# Slak's menus: context and popup, drawn by Tug and behaving as AppKit's do

**Purpose:** A slak surface has no menus. A right-click does nothing, a text field refuses its own, and there is no popup button. This brief settles how slak draws, opens, follows and closes a menu with no `NSMenu` in it.

---

## Purpose {#purpose}

`briefs/slak-foundation-brief.md` [B04] ruled `NSMenu` out of slak surfaces, because its frame is the system's and nothing public replaces it, and promised "Menus, context and popup, as slak components in a borderless window". This is that piece.

The foundation called the deck's web menu a specification of the behaviour, and said it had not listed what that menu does. Listed, the deck's menus differ from AppKit's, and from each other [F02]. The user took this brief's recommendation on each of the six matters that were open, and gave the rule for the rest: "For all of these open matters in terms of UI behaviors where there is ambiguity... we should adopt the AppKit conventions."

---

## Evidence {#evidence}

**[F01] The deck has one menu look and three menu components.** `tug-popup-menu.tsx` (a menu dropped from a trigger), `tug-context-menu.tsx` and `tug-editor-context-menu.tsx`, in `tugdeck/src/components/tugways/`, all draw through `tug-menu.css`. The panel has the overlay surface, a 1px border, the `md` radius, the overlay shadow and `xs` padding. An item has the `sm` radius, `xs` by `sm` padding and the `sm` type size, and is filled with the selection colour when highlighted. A disabled item is at half opacity. An item can hold a check column, icon, label, shortcut, a reason shown while disabled, and a submenu chevron. A separator runs the panel's full width, and a section label is `xs` in the subtle ink. **(verified, read from the code)**

**[F02] The deck's menus do not agree on behaviour.** **(verified, read from the code)**

- Arriving: the editor menu fades and grows in over 120 ms; `tug-menu.css` gives the other two no entrance.
- A pick: all three blink the item twice over 350 ms, and by default act when the blink ends.
- Submenus: only the popup menu has them, one level deep. The open submenu changes the instant the pointer reaches a sibling item.
- Keys: the editor menu has its own rules (arrows wrap, Home and End, a 500 ms type-to-select, any other chord closes the menu and goes on). The other two take Radix's.
- Too tall: `tug-menu.css` caps the panel and lets the wheel scroll it.

**[F03] The Workspaces card uses three kinds of menu.** A workspace header's right-click menu (Rename, Duplicate, Delete) is the editor context menu; its theme menu is a `TugPopupMenu`; the card's view picker is a `TugPopupButton`. **(verified, `cards-space-header.tsx`, `cards-card.tsx`)**

**[F04] How a right-click and a Control-click reach a view is read already.** A right press reaches `rightMouseDown:`, and inside it `menuForEvent:`. A Control-click is a left press: `menuForEvent:` is asked first, and when it answers nil the press goes on to `mouseDown:` as an ordinary one (R13 in `tugslim/READING.md`). **(verified)**

**[F05] `menuForEvent:` can only answer with an `NSMenu`.** It returns a nullable `NSMenu`, so a surface with no `NSMenu` can only answer nil, and nil lets a Control-click go on as a press [F04]. **(verified, `NSView.h`)**

**[F06] The keyboard's way to a context menu is `showContextMenuForSelection:`, from macOS 15.** `NSResponder.h` says most apps should not override `contextMenuKeyDown:`; the application turns it into `showContextMenuForSelection:` sent down the responder chain. `NSView`'s own version shows what `menuForEvent:` returns, placed by `selectionAnchorRect`. An accessibility ShowMenu action arrives by the same method. **(verified, SDK)**

**[F07] Slak already follows a press in a loop of its own.** `SlakView`'s `mouseDown:` pulls events in the event-tracking mode until the release, as native controls do. `SlakView` already overrides `rightMouseDown:` to offer the press to the surface. **(verified, `tugslim/slak/SlakView.m`)**

**[F08] A field's native menu is read, and slak's refuses it.** A right-click on a native field at rest begins an edit with everything selected and then opens the menu; one in a field being edited opens the menu and the edit stands (R41-menu). `SlakContainer` answers `textView:menu:forEvent:atIndex:` with nil. **(verified)**

**[F09] No reading of a native menu's tracking exists.** `tugslim/READING.md` runs to R41, and only R13 and R41-menu touch a menu. The reference window has no popup button. The driver can press, drag, hold, right-click, Control-click and type, but has no named place inside an open menu to aim at. **(verified)**

**[F10] The native menus are read, and they agree on the three systems.** R42 to R48, under *Menus* in `tugslim/READING.md`; items are 22 points tall on macOS 15 and 24 on 26 and 27, and nothing else that matters differs. What the decisions below lean on: a menu opens in one step and leaves with a 200 ms fade; a pick blinks once and sends its action after the fade, about 370 ms from the release; a press let go in place leaves the menu open when it was shorter than the double-click interval; the arrows do not wrap; a submenu opens after 200 ms, and the parent keeps the highlight for about 400 ms while the pointer heads for it; a left press outside closes the menu and is spent. **(verified)**

---

## Decisions {#decisions}

**[B01] The look is the deck's, and the behaviour is `NSMenu`'s.** `tug-menu.css` says what a menu looks like [F01]. What it does is read from native menus on macOS 15, 26 and 27 and copied. Where this brief is silent on a behaviour, or the deck and AppKit differ, AppKit's convention is the answer; that is the user's rule. Where the three systems differ, the arc follows the way slak has handled earlier differences and records them in `tugslim/READING.md`. The exceptions are the deck's popup placement [B06] and the deck's one level of submenu [B04].

**[B02] The native menus are read before anything is built.** The reference window gains a context menu on its table, a popup button and a pull-down button, with their items covering [B04] and one menu too tall for the screen. The readings, from R42 on, cover:

- **press:** click to open and click to pick; press, drag and release on an item; release outside; a release straight after opening; a right press held and dragged;
- **highlight:** what is highlighted on opening, over disabled items, separators and labels, and as the pointer leaves;
- **submenus:** the delay before one opens and closes, and the diagonal path toward an open one;
- **keys:** arrows and whether they wrap, Home, End, Page Up and Page Down, Return, Space, Escape, ⌘., Tab, Left and Right with a submenu, type-to-select and its lapse, and a ⌘ chord while open;
- **a pick:** the blink's length, and whether the action is sent before or after the menu goes;
- **closing:** a press outside and whether it also acts on what it landed on, the wheel outside, another app coming forward, the window closing;
- **placement:** near each screen edge, and too tall for the screen.

**[B03] A context menu has one entry in the surface, and `menuForEvent:` is not it.** `rightMouseDown:`, a Control-held left press in `mouseDown:`, and `showContextMenuForSelection:` each ask the surface for its menu at a point. If there is one, it opens and the press is spent; if not, the event goes on as it does today. `menuForEvent:` keeps answering nil, since it can only answer with an `NSMenu` [F05]. This revises the events brief ([B13] and [B20] of `briefs/slak-events-brief.md`), which expected `menuForEvent:` to be the door. `contextMenuKeyDown:` is not overridden [F06]; from the keyboard, the menu is placed by the selected row or the part holding the keyboard.

**[B04] An item holds everything the deck's items hold.** A check, icon, label, shortcut and a disabled item's reason; and the menu holds separators, section labels and submenus one level deep [F01]. The menu is described by plain data, from which the C component draws the display list. A pick is reported through the target-and-action door that slak's controls already use. The shortcut is text on the item, as in the deck.

**[B05] A menu is drawn by slim in a borderless window slak owns.** The window is clear, holds a `SlakView`, stands at the pop-up menu level, and has the system's shadow off. Tug's own shadow is drawn in a transparent margin around the panel. A point in that margin is outside the menu. A submenu is a second such window. No material, corner or border of the system's shows anywhere.

**[B06] A popup button drops its menu below itself, as the deck does.** The menu opens 3 px under the button, left edges aligned, and goes above when there is no room below. AppKit's popup button puts the checked item over the button instead; the user chose the deck's placement as part of the look. The native control that drops a menu below itself is the pull-down button, so where placement bears on behaviour, such as what is highlighted on opening, the pull-down's reading is followed. The popup button is a new slim primitive, `TugPopupButton`'s outlined button with its chevron, lit while its menu is open.

**[B07] The menu's window never becomes key.** The view that opened the menu follows the pointer and the keys in a tracking loop, as it follows a press [F07], and draws the highlight in the menu's window. So the window under it stays key, its first responder and a field's selection are untouched, and the surface does not read as unlit, which `briefs/slak-events-brief.md` [B14] left to this piece. `needsPanelToBecomeKey` then has no part to play.

**[B08] A menu appears at once.** No fade and no growth on opening, though the deck's right-click menu has one [F02]. How it leaves is as the native menu's reading shows: a 200 ms fade, except where a right press outside or its window's closing takes it at once [F10].

**[B09] A menu too tall for the screen scrolls the native way.** It is cut to the room there is, an arrow stands at each end with more beyond it, and it scrolls by the wheel and by the pointer resting on an arrow. A context menu cut at the bottom of the screen first grows upward under a pointer resting on its lower arrow, and scrolls once it has no more room, as the native one does [F10]. The arrows are lucide chevrons in the menu's own ink, since the deck has no look for them.

**[B10] A text field gets its menu.** Undo, Redo, Cut, Copy, Paste and Select All, each enabled by asking the editor, as the menu bar asks it. None of the system's additions are in it: no Look Up, Services, Spelling, AutoFill or Writing Tools. The delegate goes on answering nil, so AppKit's own menu never shows [F08], and slak opens its own on the same press. A right-click at rest begins the edit first, as R41-menu reads. This replaces [B11] of `briefs/slak-text-field-brief.md`.

*Built in the container (`openMenuByPress:`, `tugslim/slak/SlakContainer.h`), which asks the editor's `menuForEvent:` first and gets nil: AppKit selects the word under a press outside the selection there, before it asks the delegate (read on macOS 27, off screen, with no input posted).* Undo and Redo name what they would undo, as the menu bar's items do. The commands wait until the menu is gone, and are done to nothing when the edit went while it was open. One thing is not known: from macOS 15.4 the system may ask the user before an app reads the pasteboard, unless the read is a paste the user made, and whether a Paste picked in a menu that is not AppKit's counts as one has not been read.

**[B11] The rules live in C and are tested with no window.** What is highlighted, what a key does, when a submenu opens, where a menu goes on a screen of a given size, and when it closes are functions beside `slak_input`, with time passed in, as slak's other rules are. The window and the loop only carry events to them.

**[B12] It is judged as every slak piece is.** The gallery gains a page of menus drawn at rest, which `just slim-oracle` compares with WebKit's drawing of `tug-menu.css` in both themes, and a live page with a context menu on a list, a popup button and the fields' menu. The new readings are taken native beside slak. All of it runs in the lab on macOS 15, 26 and 27, never on the host.

---

## Open Questions {#open-questions}

- **Can the driver aim inside an open native menu?** *Answered: yes, through accessibility.* It gives each item's frame and answers while the menu is tracked, so a step names an item by its title (`item:Delete`).
- **How is the deck's menu put in front of the oracle?** *Answered: as a still panel.* The deck's menus open from a press, one at a time, into an overlay outside their trigger, so a page of them open cannot be had from the components. The oracle's page renders the panel in `tug-menu.css`'s classes around `TugMenuItemContent`, the content all three of the deck's menus draw their items with.

---

## Non-goals {#non-goals}

- **`NSMenu` in any form on a slak surface.** Rejected by the foundation's [B04]. The app's menu bar stays `NSMenu`.
- **The deck's own behaviours where AppKit differs.** The instant submenu switch and the 350 ms blink were considered and not taken [B01].
- **The checked item over the popup button.** Considered and rejected [B06].
- **An entrance animation.** Rejected [B08].
- **The system's text services in a field's menu.** Rejected [B10].
- **Submenus deeper than one level.** The deck has none.
- **Changing the deck's web menus** to match AppKit or each other.
- **Tooltips, drag to reorder and VoiceOver.** Each is its own entry on the cycle.
- **Anything in `Tug.app`.** The gallery only, by the foundation's [B08].

---

## Exit {#exit}

**An arc**, `slak-menus`. A sketch of its steps, in order:

1. The native readings [B02]: the reference's menus, the driver's way of aiming inside one, and the results in `tugslim/READING.md`.
2. The menu drawn [B04]: the slim component, its gallery page and the oracle's comparison.
3. The rules in C [B11]: highlight, keys, type-to-select, submenu timing, placement and closing, from step 1's readings.
4. The window and the loop [B05], [B07], with the context menu's entry [B03], live over a list in the gallery.
5. Submenus, and a menu too tall for its screen [B09].
6. The popup button [B06].
7. The field's menu [B10].
8. The readings again, native beside slak, in the lab, with every difference closed or written down.
