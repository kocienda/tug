<!-- census: sha256:01937b32ac44562ee5b7be80d17692ddd7801eee97553a05f46ac37b7684a366 -->
TugSwitch turns one setting on or off, and the change takes effect at once. It is a track with a thumb that slides across it; the track fills with colour while the switch is on.

A switch does not hold its own answer. Pressing it sends a `toggle` action up the responder chain carrying the new value and the switch's `senderId`, and whatever owns the setting changes it and passes `checked` back down. One owner can hold a whole form of switches and tell them apart by sender.

Reach for a switch when the change happens as soon as it is pressed, as in a settings row. When the choice is only applied later, by a button such as Save, a checkbox says that better.

A switch inside a disabled TugBox is disabled with it.

## Props

- `checked`: Whether the switch is on, when its owner holds the value.
- `defaultChecked`: Whether the switch starts on, when it holds its own value.
- `senderId`: A fixed id each `toggle` action carries, so the owner can tell this switch from the others in its form.
- `label`: Text beside the switch; pressing the text presses the switch too.
- `size`: The switch's size, from `xs` to `lg`, matching the checkbox, input and button sizes.
- `disabled`: The switch cannot be pressed and draws itself unavailable.
- `name`: The field name the switch submits under in a form.
- `value`: The value the switch submits in a form while it is on.
- `required`: Marks the switch as required when its form is validated.
- `className`: Extra class names for the switch element.
- `aria-label`: The name assistive technology reads, for a switch with no visible `label`.
- `role`: The colour the track fills with while on; left out, it takes the selection colour, and a role such as `success` or `danger` says what being on means.
- `componentStatePreservationKey`: Keeps the switch's state when its card is saved and restored, under this key.
- `focusGroup`: Joins the switch to a surface's own Tab order under this group name; the surface that owns the order sets it.
- `focusOrder`: The switch's place within its `focusGroup`.
- `focusPolicy`: `accept` makes the switch an ordinary Tab stop; `skip` reaches it only in accessibility mode.
