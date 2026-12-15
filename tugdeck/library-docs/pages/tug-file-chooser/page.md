<!-- census: sha256:3181576e53f7ceba16dfe7cdc3d897474afc07afe865d3ef57c54a6e5bbc2cd3 -->
TugFileChooser is a field for a path on disk. As the person types, it offers the folders and files that complete what they have typed; beside the field, a Browse button opens the Mac's own open panel.

The keys are those of a completion list. The up and down arrows move the highlight, Return takes the highlighted path, and Tab takes it too, going on into a folder to list what is inside it. Escape closes the list, and Return with the list closed submits the field.

Everything the field does is reported up the responder chain under its `senderId`. A `set-value` in its `change` phase carries each edit, and the owner sets `value` from it; a `set-value` in its `commit` phase says the field has come to rest on a path, once a completion is taken, Return is pressed, focus leaves, or the open panel returns. That commit is where a path that is kept, such as a setting, is written. `useFileChooserHost` answers all three reports for an owner that wants plain callbacks.

The completions come from the app's server, and the open panel from the Mac, so outside Tug.app the field draws and takes typing but offers no completions, and the Browse button is hidden.

## Props

- `base`: The folder a relative path is completed and opened under.
- `kind`: `directory` offers only folders; `file` offers files too, with folders kept in the list so the person can go down toward a file.
- `showBrowse`: Whether the Browse button is shown; it is hidden outside Tug.app whatever this says.
- `browseFocusOrder`: Gives the Browse button a Tab stop of its own in the field's `focusGroup`, at this place; without it the button is outside the Tab order.
- `value`: The path in the field; the owner sets it from each `change` report.
- `senderId`: A fixed id every report from the field carries, so its owner can tell it from other fields.
- `seed`: Items of the owner's own, such as recent projects, listed above the completions from disk.
- `menuMode`: Lets a click, the arrow key or a chevron open the list on the `seed` before anything is typed.
- `onOpenChange`: Called when the list opens or closes.
- `placeholder`: The faint text the empty field shows.
- `aria-label`: The name assistive technology reads for the field.
- `size`: The field's size, `sm`, `md` or `lg`, with its Browse button sized to match.
- `autoFocus`: Puts the caret in the field when it first appears.
- `className`: Extra class names for the field's outer element.
- `overlaySlot`: The `data-slot` of the completion list, for styling it apart from other lists.
- `portalContainer`: The element the completion list is drawn into, for a field inside a modal dialog, where a list drawn elsewhere could not be clicked.
- `disabled`: The field takes no typing and draws itself unavailable.
- `focusGroup`: Joins the field to a surface's own Tab order under this group name; while its list is open Tab takes the highlight, and while it is closed Tab leaves.
- `focusOrder`: The field's place within its `focusGroup`.
- `chevronFocusOrder`: Gives the `menuMode` chevron a Tab stop of its own in the `focusGroup`, at this place.
- `inputRef`: A ref to the field's text input, for an owner that focuses or measures it.
