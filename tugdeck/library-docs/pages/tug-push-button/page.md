<!-- census: sha256:7a7be7e1e4962461e532edcbbe8e9404dee97a68de10ac0e9a800e1d6d271e0c -->
TugPushButton is the button that does something: Save, Cancel, Join, Delete. Its label is set in capitals and spaced a little apart, so it reads as a call to act rather than as a piece of text.

How loudly it asks is its `emphasis`, and what kind of act it is, its `role`. An ordinary act is outlined; the one act a surface recommends is `primary`, and Return presses it; an act that destroys something takes the `danger` role. The two are chosen apart, so a quiet button can still be a dangerous one.

A press either calls `onClick` or sends an `action` up the responder chain. A chain button asks the chain whether anything can take its action, and when nothing can it draws itself unavailable rather than disappearing.

A button never steals focus when it is clicked: the caret and the selection stay where they were. While its work is in flight it says so with `activity` instead of being disabled, and when it is given `pressed` it becomes a toggle that stays lit while it is on.

## Props

- `pressed`: Makes the button a toggle and says whether it is on; the button lights while it is on, and with `pressed` left out it is an ordinary action button.
- `labelCase`: `caps` sets the label in spaced capitals, the call-to-action voice; `plain` keeps the label's own case, for a button that names a thing as it is written.
- `subtype`: `text` for a label alone, `icon` for a square glyph alone, `icon-text` for a glyph before a label.
- `emphasis`: How loudly the button asks, from `ghost` through `outlined` and `tinted` to `filled`; `primary` marks the act the surface recommends, and `inverse` is a ghost that swaps the page's two colours under the hand, for a glyph among filled marks.
- `role`: Which kind of act it is, and so which colour it takes: `action` for an ordinary act, `accent` for the one the eye should find first, `danger` for one that destroys, and `agent`, `data` and `option` for those domains.
- `size`: The button's height, padding and type together, from `2xs` in a dense row to `lg`.
- `labelSize`: Sets the label in another size's type while the button keeps the box of its `size`.
- `iconSize`: Draws the glyph at another size's glyph while the button keeps the box of its `size`.
- `fillFollowsFocus`: In a row of filled buttons that the keyboard cycles through, only the focused one keeps its fill, so the one lit stop is the one Return will press.
- `showLabel`: On an `icon-text` button, `false` hides the label so the button is its glyph alone, and `engaged` shows the label only while the button is hovered or focused.
- `layout`: `single` for one line; `label-top` and `content-top` stack a small caption and the content as two lines.
- `label`: The small caption a two-line layout shows beside its content.
- `onClick`: Called when the button is pressed; use it or `action`, never both.
- `action`: The action the button sends up the responder chain when pressed; while nothing on the chain can take it, the button draws itself unavailable.
- `target`: Sends the `action` to the responder with this id instead of the button's own parent.
- `value`: The payload an `action` carries to whatever handles it.
- `senderId`: A fixed id the sent action carries, so a handler can tell apart two buttons that send the same action.
- `disabled`: The button cannot be pressed and draws itself unavailable.
- `refused`: The button draws itself unavailable but can still be pressed, so the surface can say why it refused.
- `children`: The label.
- `icon`: The glyph an `icon` or `icon-text` button shows.
- `activity`: What the button shows while its work is in flight: `busy` keeps it pressable and swaps in the `activityIcon`, and `loading` blanks it under a spinner and takes no press until the work returns.
- `activityIcon`: The glyph shown in place of `icon` while an `activity` is on.
- `trailing`: Something drawn after the label, such as the chevron of a button that opens a list.
- `aria-label`: The name assistive technology reads, required on an `icon` button, which has no visible label.
- `confirmation`: After a press the button shows this glyph or label for a moment, then returns to rest, the way a Copy button reads Copied.
- `isConfirming`: Lets the owner say when the `confirmation` shows, for an act whose success is only known after it returns.
- `widthStabilize`: Gives the button the width of its longer label as well, so a label that changes does not shift the buttons beside it.
- `rounded`: The corner radius; by default it follows the size.
- `minWidth`: A floor on the width, so a short label like OK holds a target as wide as its neighbours in an action row.
- `className`: Extra class names for the button element.
- `asChild`: Renders the button's behaviour onto its single child element instead of a button of its own.
- `focusGroup`: Joins the button to a surface's own Tab order under this group name; the surface that owns the order sets it, not the call site.
- `focusOrder`: The button's place within its `focusGroup`.
- `focusPolicy`: `accept` makes the button an ordinary Tab stop; `skip` reaches it only in accessibility mode.
- `persistentDefaultRing`: Keeps the default button's ring lit the whole time it is shown, for a surface where Return always presses this button.
- `neverDefaultButton`: Keeps a filled or primary button from becoming the target of Return, for a button that only borrows the filled look.
- `stealsFocusOnClick`: Lets a click move focus onto the button, for the rare button that should itself become the focused control.
- `menuTrigger`: Marks a button that opens a menu, so the arrow keys and typed letters open it as they do a popup button.
- `popoverOpen`: Draws the button active while a popover it opened from outside a popover trigger is showing.
