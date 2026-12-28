# Mockups

A **mockup** is an exploratory design surface on the deck. It is where you try a layout, a typography question, a new card shape, or a comparison between two treatments — against real components, with none of it being a commitment.

A mockup is not a component demo. The Component Gallery (`components/tugways/cards/gallery-registrations.tsx`) is the home for exemplary uses of established `Tug*` components: it shows proper usage and the range of an API, and every card in it is meant to be read as documentation. A mockup shows an idea. A mockup whose design the user confirms graduates into the library, and the component it becomes gets its gallery page then; how is [`tuglaws/library-use.md`](../../../tuglaws/library-use.md#5-graduation-is-the-one-way-in).

A mockup is also not a test fixture. A card whose only consumer is the app-test harness lives in `tugdeck/src/fixtures/`.

## Making one

One file plus two lines.

Write `mockup-<name>.tsx` in this directory:

```tsx
/**
 * mockup-<name>.tsx — <the question this mockup explores>.
 */

import "./mockup.css";

import React from "react";

import type { MockupDef } from "./mockup-registry";

function Mockup<Name>(): React.ReactElement {
  return (
    <div className="mk-content">
      <section className="mk-section">
        <h2 className="mk-section-title">A section</h2>
        {/* the idea */}
      </section>
    </div>
  );
}

export const mockup: MockupDef = {
  name: "<name>",
  title: "<Title>",
  blurb: "<the one-line question, shown on the index row>",
  component: () => <Mockup<Name> />,
};
```

Then add two lines to `mockup-registry.tsx` — the `import`, and the entry in `MOCKUPS`:

```tsx
import { mockup as nameMockup } from "./mockup-<name>";

export const MOCKUPS: readonly MockupDef[] = [
  // …
  nameMockup,
];
```

Where the entry lands in the array does not matter: the registry sorts `MOCKUPS` by title, so the index card always lists mockups alphabetically. That is the whole registration. The family, the accepted families, the size policy, the category, and the closable flag are answered once in `mockup-registry.tsx` for every mockup at once. Override `size` on the `MockupDef` if your mockup needs unusual room; set `kbfAtRest: true` only if the mockup's subject *is* the focus language.

`/mockup-card` does all of the above for you.

## Styling

`mockup.css` gives you `.mk-content`, `.mk-section`, and `.mk-section-title`. Anything else goes in your own sibling `mockup-<name>.css`, the same way a component owns its stylesheet ([L16]).

Never use the gallery's own class vocabulary or import `gallery.css`. A mockup that reaches into the gallery's stylesheet is still a gallery card, and detaching from that borrowed infrastructure is the entire point of this directory. (A drift test greps this directory for gallery classes, so the rule is enforced rather than remembered.) Use design tokens, never raw hex ([L15]).

Compose existing `Tug*` components rather than hand-rolling equivalents ([L20]) — that is true even in a mockup, and especially in a mockup, because a mockup that hand-rolls a list is exploring the wrong thing.

## Getting to it on the deck

**Maker ▸ New Mockups Card** in a debug build, or **File ▸ New Mockups Card** in a release build made with `just app-release`, opens the Mockups index: one row per mockup, showing its title and blurb. Clicking a row opens that mockup in a new card of its own, placed beside the index.

## Getting out

Two exits, both good:

- **Graduate it.** Only once the user has confirmed the design. How a component enters the library has one home, [`tuglaws/library-use.md`](../../../tuglaws/library-use.md#5-graduation-is-the-one-way-in) ([L43]), and the mockup file is deleted when it does. A settled mockup kept as permanent furniture is just a gallery card in the wrong room.
- **Delete it.** Remove the file and its two registry lines. A mockup nobody is exploring any more is not documentation of anything.

**A mockup stays until the user has seen the real surfaces built from it and confirmed them.** The work that builds those surfaces joining is not that confirmation, so no plan retires a mockup as its last step.

**Retiring mockups removes their content, never the mechanism.** `mockup-registry.tsx`, `mockup-home.tsx`, `mockup.css`, this file, the `/mockup-card` skill and the menu item stay when the last mockup goes.

One after-effect worth knowing: deleting a mockup that is open in somebody's saved layout means that pane is dropped on next launch, with a `[DeckManager] filterRegisteredCards: dropping card …` console warning. That is correct behavior — `filterDeckStateByRegistration` removes cards whose componentId no longer resolves and then removes panes left empty — but a pane vanishing is worth having been told about rather than discovering.
