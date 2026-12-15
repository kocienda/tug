<!-- census: sha256:4046e77202262123d5e6ccf5126b7400b36bd01bf3c95e68c7941589047451a5 -->
TugBox groups controls, and can turn them all off at once. Set `disabled` on a box and every control inside it is disabled, including the controls inside any box nested within it; the controls themselves need to know nothing about it.

A box may draw nothing at all, which is its default: a `plain` box is only the grouping. It may also draw a border, a border with a sunken fill, the labelled frame of a settings group, or, as a `separator`, a single rule with no contents.

Its contents are laid out inside the box's body, never on the box itself. Give the body a flex or grid layout with a class on the box, as `.my-row > .tug-box-body`; a layout set on the box element itself makes its height jump by one gap when styles are recalculated.

## Props

- `label`: Words that name the group, drawn in the border or above the contents.
- `labelPosition`: `legend` draws the label in the border line; `above` draws it as a heading over the contents.
- `variant`: How much the box draws: `plain` nothing, `bordered` a border, `filled` a border and a sunken fill, `group` the labelled frame of a settings group, and `separator` a horizontal rule in place of a box.
- `inset`: Whether the contents are held off the border by padding that follows the size; by default bordered and filled boxes are inset and plain ones are not.
- `rounded`: The corner radius of a bordered or filled box, from `none` to `full`.
- `disabled`: Disables every control inside the box, and inside every box nested within it.
- `size`: The label's type and the inset's padding together, from `sm` to `lg`.
- `resize`: Lets the person drag a bordered or filled box larger or smaller, `horizontal`, `vertical` or `both`.
- `children`: The controls and content the box groups; a `separator` takes none.
