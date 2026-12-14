# Library use

*The long form of [L43]: how feature code uses the tugways component library, and the one way a new component enters it. How a component is built once someone is writing one is [component-authoring.md](component-authoring.md) and [L19]; this document governs the two moments before that, when feature code needs something drawn and when something new wants to become a component.*

The library stays whole only if both moments go one way. Feature code that draws its own copy of a control, or reaches inside a primitive to restyle it, forks the library a file at a time, and nothing in the authoring guide sees it, because the guide reads components and the fork lives in a feature. A component that enters on a session's own judgment, with its own spelling of a prop and its own idea of how a similar task is asked for, forks it from the other side. Five clauses close both doors. Each names the check that holds it, or says plainly that a reviewer holds it, so that nobody takes a green lint for more than it proves.

---

## The five clauses

### 1. Search first

**A need a primitive answers is met by composing that primitive.** A hand-made copy of something the library draws is a defect in the code that holds it: a raw `<button>`, `<input>`, `<textarea>` or `<select>`, a `role="button"` on a plain element, a row, a state line, or an observer the library already wraps (`useMeasure`, the transient dismissal, the responder hooks).

The search reads the census snapshot, `tugdeck/scripts/component-surface.md`, which lists every primitive with its props and its parts; `bun run census:write` regenerates it, and `bun run audit:components` refuses a snapshot that has fallen behind the tree. The gallery shows each primitive at work, one page apiece.

**Held by:** rule **U01 raw-control** in `tugdeck/scripts/component-conformance.ts`, which counts the raw controls and button roles in every feature `.tsx`, per file, under the allowlist ratchet. A copy of a row, a state line or an observer has no shape a checker can tell from honest feature code, so the rest of this clause is **reviewed**.

### 2. A gap is closed in the primitive, never around it

**When a primitive nearly fits, the primitive changes.** The new prop takes its spelling from the vocabulary table in [component-authoring.md](component-authoring.md#prop-vocabulary), and a new axis adds its row to that table in the same change. Feature code does not restyle a primitive's inside, and does not assign a library token that is not a sanctioned knob ([Knobs and overrides](#knobs-and-overrides) below).

**Held by:** rule **U02 reach**, which counts every feature selector of true reach into a primitive, as `component-reach.ts` sorts them, and rule **U03 library-token**, which counts every assignment of a library token from a feature stylesheet that no library stylesheet offers as a knob, as `component-tokens.ts` reads them. Both are per file under the ratchet. Whether a new prop's spelling and its table row are right is **reviewed**.

### 3. A consumer may seat a library root

**Feature CSS may place a primitive, and only place it.** A selector is placement when its last compound is a library root, joined to the consumer's own class, directly under it (`>`) or following it as a sibling (`+`, `~`), and every declaration it holds is on `PLACEMENT_PROPERTIES` in `tugdeck/scripts/component-reach.ts`: a flex or grid item's own properties, margin, outer size, and order. That list *is* the rule's definition, so the rule and the count cannot drift apart; a property added to it is a change to this law, made there.

Everything else that names a library class is true reach, and clause 2 governs it.

**A feature's own element wears the feature's name, never the library's prefix.** `tug-` says the library drew it, so a class a feature styles or writes, or a `data-slot` value it writes, that no library stylesheet defines and no library module writes, takes the feature's own stem: `cycle-map-block`, not `tug-cycle-map-block`. A selector that names the feature's own element is then plainly not reach, and the one that names a library class plainly is.

**Held by:** the same sort that feeds U02. Placement is not counted; it is the sanctioned way to seat a primitive. Rule **U04 feature-prefix** counts every feature name that wears the prefix, as `component-reach.ts`'s `featurePrefixNames` sorts them, and takes no allowlist.

### 4. Nothing fits: spike

**A new shape is explored in a spike, built from primitives, with no name and no API promised.** It lives under `tugdeck/src/spikes/`, never in the gallery and never in the library. The spike stays until the user confirms the design; nothing graduates on a session's own judgment, and a spike that has answered its question is graduated or deleted.

**Held by:** review, and the user. `card-taxonomy.test.ts` refuses a spike registered as a gallery card or a fixture, which keeps the three places apart; that the user confirmed the design is not a thing a checker can read.

### 5. Graduation is the one way in

**A component enters the library only with all of these:**

- **its tier**, by the guide's store test: a primitive imports no domain store, a building block is composed only by primitives, and anything bound to the app's data is a feature ([component-authoring.md](component-authoring.md#public-vs-internal));
- **its name**, `tug-<name>` with `data-slot="tug-<name>"`, and **props spelled from the vocabulary table**;
- **its usage model matched to a named sibling** already in the library, so a similar task is asked for the same way: a press that dispatches the way `TugPushButton`'s does, a fold that opens the way `TugFoldHeader`'s does. The docblock names the sibling;
- **a gallery page** that names it in an `@shows tug-<name>` line;
- **a test that mounts it**;
- **no allowlist entry of its own**, under any rule.

The findings the spike produced go to the laws, and the spike is deleted.

**Held by:**

- **Born clean.** `tugdeck/scripts/component-baseline.json` records the primitives the library held when this law was laid in. A primitive outside it, or a module inside a new primitive's own directory, may not appear on the allowlist under any rule, and `audit:components` refuses the entry. The list only shrinks: the audit refuses an entry whose primitive is gone, and an addition to it is a reviewer's to refuse.
- **G01**, which refuses a primitive no gallery page names, or two do.
- **N01**, which refuses a new primitive that no app-test under `tests/app-test/` names on an `@covers` line. That is as far as a checker honestly reaches toward "a test that mounts it": a unit test has no DOM to mount into, and a test that names a file need not mount it. Whether the named test mounts the primitive and asserts on what it draws is **reviewed**.
- **T01–T04**, which hold the tier and the name.
- The sibling, and the props' spellings, are **reviewed**.

---

## Knobs and overrides

A library token a feature stylesheet assigns is one of two things.

- **A knob** is a token the library offers a host on purpose. It is declared by an `@knob --tugx-<name> — <what a host sets it for>` line in a comment of a library stylesheet that assigns or reads the token. The rule for ruling one: a token the library reads but never sets, or one its owner's comments offer to a host (a density, a geometry, a re-paired resting look), is a knob. `--tugx-line-box` and the `--tugx-block-*` utilities are knobs by the guide's own text.
- **An override** is every other assignment: a state or palette colour, a value the owner tunes for itself, or one a prop already spells (`tone`, `density`, `data-min-height`). An override is what U03 counts.

`bun run census:tokens` lists both. `audit:components` refuses a stale knob, one whose stylesheet neither assigns nor reads the token it tags, so a knob cannot outlive the token it offers. Offering a new knob is a change to the primitive, under clause 2: the tag goes in the owner's stylesheet, beside the rule that reads it.

**A host sets a knob on its own class.** A host that tunes one instance passes its own class through the primitive's `className` and sets the knob there, so the selector names no library class and is not reach. Setting the knob by naming the library root (`.tug-list-view[data-tug-scroll-key=…]`) is counted as reach by U02 even when the rule holds only custom properties, and setting it on an ancestor is wrong wherever a nested instance would inherit it.

---

## What each check proves

| Clause | Checked by | Reviewed |
|---|---|---|
| 1. Search first | U01: raw controls and button roles in feature `.tsx` | hand-made rows, state lines and observers |
| 2. Gap in the primitive | U02: true reach; U03: library tokens that are not knobs | a new prop's spelling and its vocabulary row |
| 3. Placement | the reach sort, against `PLACEMENT_PROPERTIES`; U04: feature names wearing `tug-` | — |
| 4. Spike | `card-taxonomy.test.ts` keeps spikes out of the gallery | that the user confirmed the design |
| 5. Graduation | born clean; G01; N01; T01–T04 | the sibling; that the covering test mounts it |

**The counts start where the tree stood.** U01, U02 and U03 entered the allowlist at what the tree held on the day they were laid in, each per file with its reason; a count may only fall, and one that falls is lowered in the same change. Those entries are debts of the old library, paid down by the arcs that adopt it. A new primitive carries none. U04 stands at zero and takes no allowlist: a new feature name wearing the prefix is refused, not recorded.

---

## Worked example: `TugDictationButton`

`TugDictationButton`, the microphone in a composer's trailing slot, came into the library from feature code during the refinement run: the arc that redrew the library's boundary made it a primitive because both composers, and later the Text card, mount it. It entered as it stood, with one allowlist entry, because bringing it to the guide was its owner's work. Traced through clause 5 as it would be applied now:

- **Tier.** It reads `dictation-store` itself, which is a domain store, so it fails the store test, and T02 holds it on the allowlist with its reason: a leaf subscription, so that a phase edge repaints the mic and not the composer around it. The reason is a real argument. Under this law it is made by changing the guide in its own change, naming a leaf subscription as a sanctioned exception the tier rule reads, or by inverting the dependency so the composer hands the face in. It is never made by an allowlist entry.
- **Name and props.** `tug-dictation-button` and its `data-slot` pass. Its props do not: the vocabulary table spells the chain-dispatch responder `target`, and the mic calls that responder `owner` while `target` names the surface dictation writes into. A graduating mic would spell its dispatch `target` and name the surface for what it is. `size` is an `Extract<>` of `TugSize`, as the table asks.
- **Sibling.** It composes `TugPushButton` and dispatches `toggle-dictation` the way every push button dispatches its action, so the chord, the menu item and the press are one door each onto one handler. Its docblock describes that contract; under this law it would name `TugPushButton` as its sibling outright.
- **Gallery page.** `gallery-tug-composer-accessories.tsx` names it in `@shows tug-dictation-button`, and G01 passes.
- **A test that mounts it.** The dictation app-tests (`at0646`, `at0647`, `at0648`) name it on their `@covers` lines and press the mic in the real app, so N01 passes and the review would too.
- **No allowlist entry.** It fails, and this is the item that decides: as a new primitive, the T02 entry would be refused, and the mic would not land until the tier question was settled in the guide or in the code.

It is in the library today because it is on the baseline, which is where the old library's debts are recorded. The trace shows what entry asks for now: two of the six items would hold it at the door, and both are settled by changing the code or the guide, never by writing down an exception.

---

*References: [L19], [L20], [L43], [component-authoring.md](component-authoring.md), `tugdeck/scripts/component-conformance.ts`.*
