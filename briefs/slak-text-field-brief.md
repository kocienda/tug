<!-- tug-brief: c9f12eef -->
# Slak's text field, on AppKit's field editor

**Purpose:** Slak has no way to type into anything. It needs a text field that looks as `TugInput` does and edits as a native Mac field does.

---

## Purpose {#purpose}

`briefs/slak-foundation-brief.md` promised "The text field, on AppKit's text system, against `TugInput`", and its [B03] made the text system's views the one exception to the rule against AppKit's look. The Workspaces card needs a field for its inline rename and another inside its filter.

Taking the entry up left eight questions, each with a recommendation. The user answered five and let the other three stand:

- On who draws the text at rest: "The field editor approach is the way to go. Text not being edited is rendered with string drawing. I *know* this can be done, since I did it afresh for text components on iOS back in the early days of that system."
- On `TugInput` for looks and AppKit for behaviour: "yes!"
- On the right-click menu: "no context menus yet".
- On the system's text features: "all the things should be configurable. all off by default."
- On a gate at the close: "I'll edit at the close. Close the arc and I'll do that follow-up in commit on main to lock it in."

---

## Evidence {#evidence}

**[F01] Slim has the field's tokens and no field.** `tugslim/core/gen/tokens.c` carries the `tug7-surface-field-*` and `tug7-element-field-*` names, and the selection's. `tugslim/core/slim_components.h` lists six primitives and none is a field. **(verified, the code)**

**[F02] `TugInput`'s look is one stylesheet.** `tugdeck/src/components/tugways/tug-input.css`: heights 28, 32 and 36 px for `sm`, `md` and `lg`; a 1 px border at the small radius; line height 1.4 and letter spacing 0.01em; a weight knob; fills and borders for rest, hover, focus, disabled and read-only; a border colour for invalid, valid and warning that holds through focus; no border when `showBorder` is false; a ghost form that takes its container's type; an inline form one line tall. Fill, ink and border cross-fade over 80 ms. **(verified, the code)**

**[F03] In the deck a field with a live caret wears no ring.** `tugdeck/styles/focus-ring.css` says the ring marks a stop that is parked with no caret, and "no ring beside a live caret". A field being edited shows its focus fill and active border. **(verified, the stylesheets' own account; not watched in the running deck)**

**[F04] A selection in a card has two tokens.** `tugdeck/src/components/tugways/tug-pane.css` sets `::selection` from `--tug7-surface-selection-primary-normal-plain-rest` and `--tug7-element-selection-text-normal-plain-rest`, with a `plain-inactive` surface for a card out of focus. No caret colour is set for a field, so its caret takes the browser's default. **(the tokens verified; the default is inference from the absence of a rule)**

**[F05] AppKit's own fields work the way the user describes.** `NSCell.h` has a cell draw its text at rest and hand a shared field editor to a control being edited, and `fieldEditorForView:` lets a control supply an editor of its own, which "should have isFieldEditor == YES". `+[NSTextView fieldEditor]` makes one. **(the interface verified in the SDK headers; what the editor does is unread)**

**[F06] A field editor reports how editing ended.** `NSText.h`: `fieldEditor` "Indicates whether to end editing on CR, TAB, etc.", and the did-end notification carries an `NSTextMovement` (return, tab, backtab, the arrows, cancel, other). The delegate also has `textView:doCommandBySelector:`, `textView:shouldChangeTextInRange:replacementString:` and `undoManagerForTextView:`. **(verified, the headers)**

**[F07] The delegate can refuse the context menu.** `textView:menu:forEvent:atIndex:` returns a nullable menu. Nil shows nothing on macOS 15, 26 and 27: read in R41. **(verified)**

**[F08] Each system text feature is a property of `NSTextView`.** `NSTextView.h` has continuous spell checking, grammar checking, spelling correction, quote, dash and text replacement, link and data detection, smart insert and delete, text completion, inline prediction, math completion and Writing Tools. Some take a boolean and some a three-way trait whose default is the system's choice. **(verified, the headers)**

**[F09] `SlakView` hosts its own layer tree and has never held a subview.** It sets a root layer before `wantsLayer`. AppKit's guidance, from memory and not checked here, is that a layer-hosting view takes no subviews. In the gallery's scroll page a `SlakView` is the scroll view's document view. **(the code verified, the guidance not)**

**[F10] The display list can already draw a field at rest.** `slim_dl_text_clipped` draws one tracked line cut to a box (`tugslim/core/slim.h`). Nothing draws a caret or a selection, and an editor means nothing needs to. **(verified, the code)**

**[F11] The oracle has no focused state.** `tugdeck/src/slim-oracle.tsx` draws each state at rest and the driver adds hover and active with a real pointer. **(verified, its header)**

**[F12] The reference window has no editable field.** Its only `NSTextField` is the table's cell label (`tugslim/reference/Reference.m`). **(verified, the code)**

---

## Decisions {#decisions}

**[B01] Slak draws the text at rest, and one field editor edits it.** A field is a slak part. Its box, placeholder and text are display-list elements, the text drawn with the string drawing every other component uses. When editing begins, an `NSTextView` made as a field editor is placed over the text's box, and slak stops drawing the text beneath it. When editing ends, the editor is taken away and slak draws the string again. This is the user's design and AppKit's own [F05]. A surface with a hundred fields holds one text view, and only while one is edited.

**[B02] There is no `NSTextField`.** The first recommendation was a real `NSTextField` with its bezel off. [B01] leaves it nothing to do: slak draws what its cell would draw, and the field editor does what it would delegate. What it would have brought, the editing moments and Tab and Return, slak builds from the field editor's notifications [F06] and checks against a native field [B05].

**[B03] The editor is slak's own, one per window, not the window's shared one.** Slak's colours, feature switches and refused menu are settings on the text view, and the window's shared editor also serves any native field in that window. `fieldEditorForView:` is the precedent [F05]. The editor stands in an `NSClipView`, so a line longer than its field scrolls under the caret and is cut to the text's box.

**[B04] The editor is a sibling of the `SlakView`, never its subview** [F09]. A container view holds both, and in a scrolling list the container is the document view, so the editor scrolls with its row. The first step proves this in a plain page and in a scrolled list, before the rest is built on it. If a sibling cannot be made to work, the step says why and the brief is revised.

**[B05] `TugInput` decides the look and AppKit decides the behaviour.** The user: "yes!" So the box, colours, type and states are [F02]'s, and these are a native field's, read first in the reference window, which gains one:

- what a click, a double click, a drag and a Tab select on arrival;
- what Return, Tab, Shift-Tab, Escape and the arrows do, and which movement each reports;
- when editing ends, and what a click elsewhere, a window losing key and a disabled or removed field do to it;
- the order of the editing moments;
- undo, how far it reaches, and whether it outlives the edit;
- what a long line shows at rest and after editing;
- the placeholder while text is being composed in an input method;
- the I-beam's rect, and paste of text with line breaks.

Slak matches each on macOS 15, 26 and 27, and a difference left is written down with a compelling reason, by the rule of `briefs/slak-appkit-parity-brief.md` [B01].

*Read 2026-12-21 (R38 to R41, `tugslim/READING.md`, "A text field"), alike on all three systems:*

- **Arrival.** A click puts the caret where it lands, a double click selects the word, a triple click everything, and a drag selects from the press. Tab, Shift-Tab and `selectText:` select everything.
- **Keys.** Return ends the edit, sends the action and begins again with everything selected. Tab and Shift-Tab end it and move on. Escape does nothing unless the delegate takes `cancelOperation:`. Up and Down go to the line's start and end, and no arrow ends an edit or reports a movement.
- **Ending.** Only the keyboard going elsewhere ends an edit: a click on a row or another field does, and a click on the background or a control that takes no keyboard does not, nor does the window losing key. Disabling the field drops the edit and its text with no notice; hiding or removing it keeps the text and tells did-end. An end the delegate refuses leaves everything as it was.
- **Order.** Should-begin, did-begin and did-change come with the first change and not on arrival. Should-end is asked only of a changed text. Did-end is told at every end but a disabled field's, and the action follows it.
- **Undo.** Typing groups until the caret moves, and nothing is left to undo once the edit ends, Return included.
- **A long line** shows from its start at rest, scrolls while edited, and shows from its start again after.
- **The placeholder** shows while the text is empty, edited or not, and goes while text is composed.
- **The I-beam** covers the text's area, a few points inside the field, at rest and edited, read-only too.
- **Pasted line breaks and tabs are kept** in the value, and the field shows the first line.
- **Tab reaches** an editable field whether Keyboard navigation is on or off, which settles [B08], and never a read-only one.

*Built in `tugslim/slak/SlakSurface.m` and `SlakContainer.m`, each behaviour with a test that names its reading (`tugslim/tests/test_slak_field_edit.m`).* What the readings left to settle:

- **A press is read at the height of the line.** `TugInput`'s box is taller than its line, and the text system takes a point above the glyphs as before all the text and one below as past it. So a click anywhere in the box puts the caret at its x.
- **The I-beam** covers the box from 3 points inside its edges, the native distance, and the whole of a ghost, which has no edge. A disabled field shows the arrow; that was not read.
- **Undo** belongs to the edit and not to the window, so an edit's end empties it. An undo tells the delegate nothing, and the field takes its text all the same.
- **A read-only field is edited in every way but one**, as the native one was read to be at the close (R38-locked): a press puts the editor over it, its text can be selected and copied, its keys and its ends are told, and nothing typed changes it. Tab still passes it by.

*Read again at the close, slak beside the native field, on three systems (`tugslim/READING.md`, "Slak beside the native field").* They agree fact for fact, to the letter a click lands by, save two differences kept for the reasons written there: a native field left in the middle of a composition tells its delegate of a change after it has said the edit is over, and on 26 and 27 a click that begins a native edit turns the I-beam to an arrow until the pointer moves. The take found one fault the tests had passed over: a Tab pressed in a real window went back to the first field.

**[B06] Nothing shifts when editing begins or ends.** The glyphs slak draws and the glyphs the editor draws land on the same pixels, for every size, both themes and 1x and 2x. A test draws a field each way with the caret hidden and compares them. This is the hard part of [B01]: letter spacing, the font, the baseline and smoothing are set by two different pieces of code. Slak's drawing matches WebKit already, so the editor is moved to meet it, not the reverse. A difference that cannot be closed is recorded with its size.

*Settled by the agreement test (`tugslim/tests/test_slak_field.m`).* The two draw the same pixels at every size, in a dark and a light theme, at 1x and 2x, for plain and accented text, Japanese, a line longer than its field, a heavy weight, a ghost and an in-line field. The editor takes the line slak would draw (`slim_text_field_line_at`), cuts it on the same device pixels and puts its baseline on the one slak rounds to. Three differences remain:

- **Rounding.** AppKit draws the editor on clear and lays it over the field, which can round a glyph's edge by up to 2 levels of 255. No glyph moves.
- **Arabic.** In "مرحبا abc", 8 to 19 pixels of some 230 to 950 differ, by up to 128 levels, read on macOS 27 outside the test. The cause was not found.
- **The selection in a window that is not key.** AppKit paints its own grey there whatever colour it is given, so the `plain-inactive` token of [F04] is not used. The grey is light or dark by the view's appearance, so the editor takes the one the theme's ink can be read on, whatever the system's is.

**[B07] A field tells its owner what `NSControl` tells its delegate.** The part takes a delegate with should-begin, did-begin, did-change, should-end and did-end, the last carrying the movement, and a command hook shaped as `control:textView:doCommandBySelector:`. It has a string value, target and action, and `selectText:`. Policy stays with the owner: that Return or a click away commits a rename and Escape cancels it is written by the rename's host, as it is in `cards-space-header.tsx` today, and the gallery shows that case.

*Built as `SlakFieldDelegate` and the field's `selectText:` and `abortEditing` (`tugslim/slak/SlakSurface.h`), in the order read, with tests that name their readings (`tugslim/tests/test_slak_field_delegate.m`).* What it settled:

- **A field in a row belongs to the row.** A list's field stands in one row at a time, by its `row`, and is drawn into that row's item, so it scrolls, animates and goes as the row does and its number follows the list's changes. In no row it is nowhere, and the keyboard it held is the list's.
- **The rename's policy is all in its owner.** Did-end keeps the name and takes the field out of its row, which is also what stops Return from beginning the edit again. The command hook takes `cancelOperation:`, drops the edit with `abortEditing` and gives the keyboard back to the view, since `abortEditing` leaves it with the window as `NSControl`'s does.
- **A click away is a click that takes the keyboard**, by [B05]: on a row, beside the field in its own row, or on another view. One on a control or the background leaves the rename open, as it leaves a native field.
- **When what is edited is gone** (its row removed, the list reloaded, the view out of its window) should-end is asked in the native order and its answer changes nothing. What a native field does with a refusal there was not read.

**[B08] The keyboard passes from the `SlakView` to the editor and back.** A field is a stop in the surface's Tab order, reached whatever the Keyboard navigation setting says if the native field is. While it is edited the editor is first responder and the surface still counts as holding the keyboard, so it stays lit. Tab ends the edit and goes on to the surface's next stop, and out of the view after the last.

**[B09] The looks built are the whole of `TugInput`'s.** The three sizes, the four validation states, placeholder, hover, focus, disabled, read-only, borderless, ghost, inline and the weight knob, drawn by a `slim_text_field_draw` in `tugslim/core/components/`. The selection takes the tokens of [F04]. The caret is the system's own shape and blink, in the field's text colour. A field being edited shows the focus fill and border and no ring [F03]. The 80 ms cross-fade is left out, as the other primitives' transitions are judged at rest.

Where two states meet, `slim_text_field_draw` keeps the stylesheet's cascade, as WebKit draws it. Disabled and read-only repaint everything, so they cover a validation border and a focus, and a borderless field shows their border. The pointer's border covers a validation border, and a focus does not. A ghost field draws its container's line and nothing else in every state. **(verified, the oracle's states on three systems)**

**[B10] Every system text feature is a setting on the field, and every one is off by default.** The user: "all the things should be configurable. all off by default." The set is [F08]'s, each with its own property on the part, applied to the editor as an edit begins and set explicitly to off, never left at the system's default. Input methods, dead keys and dictation are how text is entered and not features in this sense, so they stay. The press-and-hold accent popup is counted with them.

*Built as fourteen properties on the field's part (`tugslim/slak/SlakSurface.h`), handed to the editor as an edit begins.* One changed while its field is edited is the next edit's. Writing Tools asked for is the complete behaviour, never the system's own choice. The accent popup has no property on `NSTextView`, only a default for the whole app; it opens on a held letter's first repeat (R41-hold), so a field without it types the repeat itself, past the input method. A repeat with Option goes the ordinary way, since such a chord may be bound to a command, and whether one can open the popup was not read.

**[B11] There is no context menu.** *Replaced by [B10] of `briefs/slak-menus-brief.md`: a field has slak's own menu of Undo, Redo, Cut, Copy, Paste and Select All, and the delegate's nil still keeps AppKit's from showing. What follows is what was decided and built before it.* The user: "no context menus yet". A right click or Control-click in a field shows nothing, by the delegate's nil if [F07] holds and by the editor's own class if it does not. Cut, copy, paste, select all, undo and redo work from their keys and the menu bar, through the responder chain. Entry 6 of the cycle brings the menu.

*Built by the delegate's nil.* A right click the editor has no menu for climbs to the views around it, so the container stops one on the field's text, and the surface one on any field, from raising a menu that belongs to what the field stands in. A right click on a field at rest begins its edit, as the native field's does. Undo and Redo are answered by the editor itself: AppKit has only the window answer them, with the window's undo manager, and an edit's is its own (R41-undo).

**[B12] It is shown and judged where slak's other pieces are.** The gallery gains a page of every look and a live page of fields: a plain form, a rename inside a scrolling list, and the features of [B10] switched on one by one. The oracle judges the looks against `TugInput`, and gains a focused state [F11] judged on the box with the text and caret left out. Behaviour is compared log against log in the lab, never on the host. Nothing in `Tug.app` changes.

*The live page is `tugslim-gallery --backend slak --page fields` (`tugslim/gallery/fields.m`), and the page of looks `--page text-field`.*

A focused state is recorded empty and the driver focuses the deck's field with the caret hidden, so the whole box is compared with nothing masked out of it.

**[B13] The arc closes without waiting on the user.** It ends when its checks pass. The user then tries the field in the gallery window and makes their own edits on `main`.

---

## Open Questions {#open-questions}

None. The two drawings agree, with the differences listed under [B06]. A sibling editor holds up in a scrolled list [B04], and a nil menu shows nothing on all three systems [B11].

---

## Non-goals {#non-goals}

- **An `NSTextField`, bezel off or not.** [B02].
- **The editor drawing text at rest.** Recommended first, and rejected by the user [B01].
- **A text system of slak's own**, by `NSTextInputClient`. The foundation's [B03] gives editing to AppKit; `tugslim/appkit/SlimTextInput.h` stays unused.
- **The filter field**, with its ✕ and its arrows driving a list. It comes with the components the Workspaces card needs, entry 10, and its ✕ needs icons, entry 8.
- **The combo box, the search field's clear button, and secure entry.**
- **Multi-line text.** A field is one line.
- **Context menus.** [B11]. Since built: [B10] of `briefs/slak-menus-brief.md`.
- **Accessibility.** Entry 15.
- **AppKit's look.** Its bezel, focus ring, fonts and metrics are not matched.

---

## Exit {#exit}

**An arc**, `slak-text-field`. A sketch of its steps, in order:

1. The editor over a slak surface: the container, one field editor, begin and end, in a plain page and in a scrolled list [B01], [B03], [B04].
2. The native field in the reference window, its log lines and drive steps, and the readings of [B05] on three systems, written into `tugslim/READING.md`.
3. `slim_text_field_draw` with every look, its gallery page, and the oracle green on both backends in both themes [B09], [B12].
4. The field as a surface part: text at rest handed to the editor and back, with the agreement test [B06].
5. Selection on arrival, keys, Tab, ending, undo, long lines and the I-beam, as read [B05], [B08].
6. The delegate, value, target and action, and the rename case in a list [B07].
7. The feature settings, all off, and the refused menu [B10], [B11].
8. The live gallery page, and the readings taken again, slak beside the native field, on three systems; `tugslim/READING.md` gains the set and each system's agreement [B12].

The arc closes there [B13].
