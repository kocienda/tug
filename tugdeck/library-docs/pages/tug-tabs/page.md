<!-- census: sha256:b56cf7d5a3ebe7cb9cc63e04dbbb71145524d237228ae776e5f67d98ca397fa0 -->
TugTabs is a strip of tabs over a fixed set of views: a press on a tab shows its view. The strip runs across the top of its views, or down their side as a section list.

The strip holds no selection of its own. Picking a tab, by a press or from the keyboard, sends a `selectTab` action up the responder chain carrying the tab's `value`, and the owner of the views shows that view and passes the new `value` back down.

Each tab is an entry in `items`: a `value`, a `label`, and optionally an `icon`, a `tooltip`, and `disabled`, which dims the tab and keeps both presses and the keyboard off it. A tab with no icon is given a plain diamond, so every tab draws one.

Authored into a focus group, the strip is a single stop in the Tab order: the arrow keys move between tabs and switch the view as they go, so the selected tab is always the one under the keyboard.

A strip too narrow for its tabs gives way in two stages. First the tabs that are not selected shrink to their icons, each showing its label as a tooltip; then tabs leave the strip from the right, and a "+N" menu at its end reaches them. The selected tab always stays whole.

## Props

- `items`: The tabs, in strip order; each gives the `value` it selects, its `label`, and optionally an `icon`, a `tooltip` and `disabled`.
- `value`: The `value` of the selected tab; the owner changes it in answer to `selectTab`.
- `senderId`: A fixed id each `selectTab` action carries, so an owner of several strips can tell them apart.
- `orientation`: `horizontal` lays the strip across the top of its views; `vertical` runs it down their side.
- `focusGroup`: Joins the strip to a surface's own Tab order as one stop, inside which the arrow keys move between tabs; without it the strip takes no keyboard stop.
- `focusOrder`: The strip's place within its `focusGroup`.
- `focusPolicy`: `accept` makes the strip an ordinary Tab stop; `skip` reaches it only in accessibility mode.
