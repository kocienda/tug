# Chord Tiers

*Chord assignment is an algebra, not a list. Two base tiers and two operators generate every modifier set Tug uses, so every chord's shape is explainable in one sentence — and a chord whose shape cannot be derived is a chord that was assigned by whoever got there first.*

*Cross-references: `[D##]` → [design-decisions.md](design-decisions.md). `[L##]` → [tuglaws.md](tuglaws.md). Authoring contract: [commands.md](commands.md). Menu projection and the generated chord table: [menus.md](menus.md). Naming: [action-naming.md](action-naming.md).*

---

## Why an algebra

[L30] made every chord a registry fact, which fixed *where* chords live without saying anything about *which* chord a command should get. So the chords themselves accreted: a command took whatever was free near a mnemonic letter, and the modifier stack grew by one whenever plain ⌘ was already taken. The result read as a list of memorized facts, and a list is unexplainable by construction — a user cannot predict an unfamiliar chord, and an author cannot tell a good grant from a bad one.

The algebra replaces the list. Each modifier set has a meaning, meanings compose, and a proposed chord is checked by deriving it rather than by scanning for a collision. Collision-checking still happens (`lintChordCollisions`), but it answers a different question: the lint says the chord is *available*, the algebra says the chord is *right*.

The algebra was already half-latent in shipped bindings — ⌘V → ⌥⌘V → ⌥⇧⌘V, ⌘Z → ⇧⌘Z, ⌘W → ⌥⌘W — which is the argument for adopting it rather than inventing something. Writing it down moved nine chords ([D126]) and explained the rest.

---

## The two base tiers

**⌘ — the universal tier.** Verbs any Mac user already knows (Save, Find, Copy, Close, Quit) plus the highest-frequency Tug verbs (Focus Prompt ⌘K, Reveal Stack ⌘R). Its digits are places: ⌘1–9 are slots, ⌘0 is actual size — see "The digit row" below for what a digit means across tiers.

**⌃⌘ — the Tug tier.** Tug's own machinery: surfaces, shades, modes, themes, app-specific features. This is where Tug gets to be Tug without colliding with thirty years of ⌘ convention. ⌃⌘F Full Screen is the macOS-conventional resident that anchors the tier and proves ⌃⌘ letters reach the web view intact.

## The two operators

Each operator adds one modifier and keeps the key.

**⇧ — the counterpart.** Reverse, widen, or undo the base command: ⌘Z → ⇧⌘Z Redo, ⌘G → ⇧⌘G Find Previous, ⌘S → ⇧⌘S Save As.

**⌥ — the variant.** Same verb, altered object or form: ⌘W Close → ⌥⌘W Close All, ⌘V Paste → ⌥⌘V Paste as Quote, ⌘N New Session → ⌥⌘N New Text File, ⌘H Hide → ⌥⌘H Hide Others.

⌘M Minimize → ⌥⌘M Fold Session was the *form* half of that rule rather than the verb half, and the derivation was sound: ⌘M puts the window away and keeps it; ⌥⌘M puts the card's body away and keeps it. The two verbs differ because the objects do — a window leaves the screen for the Dock, a folded card stays on the wall reporting — but the gesture is the same shape aimed at the smaller object, which is what this tier is for. The key was ⌘M's rather than an F-shaped one because every F is spoken for: ⌘F is Find, a ⌥ twist of it has to read as a variant of opening the find bar (see the ⌘F entry below), and ⌃⌘F is Full Screen.

**The derivation landed on a chord Tug cannot bind.** AppKit synthesizes Minimize All as the ⌥-alternate of Window ▸ Minimize, so ⌥⌘M resolves at the system's menu layer before Tug's Session menu ever sees it — the same situation as the ⌃⌥⌘ reservation below, and a chord that never arrives is indistinguishable from a command that does not exist. The paragraph above stays because its *why not F* argument is still true and is what stops ⌥⌘F being re-proposed; what it no longer describes is where Fold lives.

**Fold Card is ⌃⌘Y**, in the Tug tier, beside ⌃⌘B Bullseye in View: the fold is the pane's, and every content card takes it. It began as Fold Session, in the Session menu beside that menu's own ⌃⌘C and ⌃⌘H, and kept its chord when it moved, because the reading is about a fold and not about a session. A base tier takes a reading rather than a derivation, and this one's reading is the **glyph**: a Y is a fold drawn — two arms meet and continue as one stem, which is the open card closing down onto the one bar the folded card is. Every other letter in this tier is an initial (C changes, H history, I AI, U usage, V visualize; X is the second letter of explain, the first being taken); a shape is a different kind of reading and is recorded as one so the next reader knows it was chosen rather than left over. ⌃⌘M was not available and was not to be taken: it is Generate a Commit Message, and a `menuEligible` grant there would resolve before the composer's scoped binding could see the keydown.

## The composed sets

Composed sets are never assigned fresh — each one *means* its composition, and a chord that lands in one without a base to compose from is a chord in the wrong tier.

| Set | Reading |
|---|---|
| ⌥⇧⌘ | Both twists at once. "…as Plain Text" is always ⌥⇧⌘ (⌥⇧⌘C, ⌥⇧⌘V — the latter matching macOS "Paste and Match Style" exactly). On the bracket row it is Go ▸ Back / Forward ⌥⇧⌘[/], a seat the user chose over the slot nudge the algebra derived there ([D232]); on the arrow row it is free in full, and recorded free rather than spent ([D184]). It also holds the chords the hand chose rather than the algebra: Resize Sidebars to Fit ⌥⇧⌘S and Equalize All Heights ⌥⇧⌘E, recorded under "A chord has to be typable" below. |
| ⌃⇧⌘ | The counterpart of a Tug-tier command. Disclaim All ⌃⇧⌘A, against Claim All ⌃⌘A — the same key, the opposite bulk verb of the Changes shade ([D175]). |
| ⌃⌥⌘ | The variant or advanced form of a Tug-tier command — the "super-advanced" tier. **Closed to derivation, and granted only by exception on a key checked against the outside claimant.** The set is spoken for outside Tug, recorded below. Cycle Permission Mode ⌃⌥⌘P is the tier's debut resident, since permission modes govern agent autonomy, the quintessential expert feature. Nudge Card Left / Right ⌃⌥⌘[ / ⌃⌥⌘] are the two granted by exception ([D232]): Back / Forward held them first, the nudge took them when the user moved that pair to ⌥⇧⌘[/], and both keys were read to be free of the claimant. Resize Sidebars to Fit sat here, on ⌃⌥⌘R and then ⌃⌥⌘S, and left when both were found to be keys the tier's outside claimant already holds. The tier briefly held the Changes shade's bulk verbs; [D175] returned those to the tiers [D126] derived for them. |

## The digit row

**A digit indexes an ordered set; the tier says which set.** ⌘1–9 and ⌃⌘1–6 index the same ordered set — the deck's slots — and the tier alone says which reading of it: ⌘*n* sends the card to slot *n*, ⌃⌘*n* sends the reader there. The same gesture (reach for the *n*th thing) read against the tier's own subject: the ⌘ tier arranges the deck, the ⌃⌘ tier is Tug's machinery for how you are standing in front of it. ⌘0 stays actual size, which is the zoom family's own zero rather than an index into anything.

This generalizes the older wording, "digits are places" ([D130]). Places was only ever true of the tier that had digits; stated flatly it made ⌃⌘ digits unreachable by derivation. The narrower reading survives inside the new one — ⌘*n* *is* a place — and the wider one is what makes the second row explainable rather than remembered. It has since come all the way back around: the ⌃⌘ digits are places too now, read as *where the reader stands* rather than *where the card goes*, which is the tightest form the rule has taken.

The rule that keeps this from becoming a pool: a digit family must be an **ordered set the user already sees in that order**. Slots run left to right across the deck, and the flow strip draws that order at the bottom of the canvas while a reader is using it. A family whose order is arbitrary has no business on the digit row, because the whole value of a digit is that you can predict which one before you press it.

**⌥⌘1–3 was once proposed for the card widths, and R1 is why it failed.** ⌥ is the variant operator, so ⌥⌘*n* must read as a variant of ⌘*n* — a variant of Move Card to Slot *n*. Card width is a different verb on a different property, so the composed set had no base to compose from: the modifier stack would have been climbed purely because plain ⌘ digits were taken, which is the accretion R1 exists to stop. The widths went to ⌃⌘1–3 instead, and later gave those up as well ("The card widths gave the digits up", below) — the digit row belongs to the deck's slots on both its tiers.

## Arrows are geometry, brackets are series

**An arrow points at a place; a bracket steps a series.** The two key classes are the algebra's other axis: the tier says whose vocabulary a chord speaks, and the key class says what kind of motion it is. This is the same move the digit row makes one row over — a rule stated about the key class rather than about whichever family got there first — and it is what makes an unfamiliar arrow or bracket chord guessable instead of memorized.

**The arrow bands, read by tier.** ⌃⌘ arrows move the **furniture**: ⌃⌘←/→ opens the rail on that side, ⌃⌘↑/↓ moves a card up its slot. ⌥⌘ arrows move the **reader** through that same geometry: ⌥⌘←/→/↑/↓ hand the keyboard to the card that is spatially in that direction. On the ←/→ pair the two read as a pair — ⌃⌘← opens the left side, ⌥⌘← walks into it — and that pairing is the mnemonic the whole family rests on, since the chord points where you are going.

| Band | Reading | Occupancy |
|---|---|---|
| ⌃⌘ arrows | Move the furniture — the Tug tier's own layout verbs. | Closed. ←/→ the rail pair, ↑/↓ `move-in-slot`. |
| ⌃⇧⌘ arrows | The ⇧-extreme of a furniture move. | ↑/↓ Move Card to Top/Bottom; ←/→ free. |
| ⌥⌘ arrows | Move the reader through the geometry. | Closed. All four Focus Card Left / Right / Above / Below ([D184]). |
| ⌥⇧⌘ arrows | The ⇧-extreme of a reader move. | Free, all four, and recorded free rather than spent ([D184]). |

**Brackets step a series, and the tier says which series.** ⇧⌘[/] the lateral card ring, ⌥⌘[/] the stack ring, ⌥⇧⌘[/] the focus trail — the cards the reader had focused, in time order ([D232]) — ⌃⌘[/] the transcript's turns with ⌃⇧⌘[/] its extremes, and ⌃⌥⌘[/] the slot nudge. `[` is back and `]` is forward in every one of them, which is exactly what let the later families land on the row and be guessed rather than learned.

### The turn family lives on the brackets

Previous / Next Turn are **⌃⌘[ / ⌃⌘]** and First / Last Turn **⌃⇧⌘[ / ⌃⇧⌘]**. They were ⌥⌘↑/↓ and ⌥⇧⌘↑/↓, and they moved so directional card focus could take the whole ⌥⌘ arrow band ([D184]).

**The derivation is the band reading, not the vacancy.** Stepping turns is stepping a series — a transcript is an ordered run and nothing about moving through it is spatial — so the arrows were the wrong key class for the family all along, and the arrow shape was carrying a resemblance rather than a meaning. On the brackets it keeps every property the arrows gave it: `[` is back, `]` is forward, and ⇧ is the extreme sharing its base's key, which satisfies R1 outright rather than being exempted from it under R2.

**Neither set collides with CodeMirror, and that is load-bearing.** `defaultKeymap` binds `Mod-[` / `Mod-]` to `indentLess` / `indentMore` and Tug installs that keymap in the composer and the text card — which is why plain ⌘[/] cannot carry this family whatever the free pool reserves it for. The ⌃⌘ and ⌃⇧⌘ compositions are untouched by it, so the chords still fire with the caret in the composer. That is the property the arrow binding had and the one that matters most here, since a reader steps back through turns with the prompt still under their hands.

**The family moves as a unit.** Splitting it across two key classes would leave First/Last with no base to be the extreme of. The cost is muscle memory, and it is paid back at the card: a Session card contributes the four verbs to its own title-bar menu, each row rendering its current chord, so the card shows the reader where the verb went.

**⌥⇧⌘↑/↓ is freed and stays free.** It is recorded as available rather than spent in the same change that vacates it, because the extremes of focus travel — Focus Topmost / Bottommost — are deliberately not commands: `move-in-slot` keeps all four of its chords, which is worth more than the extremes would be. A later grant on that band must derive as the ⇧-extreme of a ⌥⌘ arrow, which is what the band now means.

## The closed sets

**Plain ⌥ letters are closed forever.** They type glyphs — ⌥e is é, ⌥n is ñ — and a binding there breaks text entry for anyone who uses the option layer as designed.

**Plain ⌃ letters are closed forever.** They belong to the text caret: the emacs set, of which ⌃U and ⌃W are declared substrate currency in `ACTIONS_OUTSIDE_THE_TABLE` ([commands.md](commands.md), "What is not a command").

One non-printing exception is grandfathered, and grandfathered is the whole justification — it would not be granted today: **⌥⇥** Cycle Focus Mode. (⌃` Cycle Panes was the other, until the Window-menu rework ([D129]) retired the command and returned the chord to the closed set.)

---

## The rules

**R1 — The pairing rule.** A ⇧- or ⌥-composed chord must share its key with the base command it twists. If a proposed chord has no base to vary, it is either a plain-⌘ candidate or a ⌃⌘ Tug-tier command. The modifier stack is never climbed merely because plain ⌘ was taken; that is exactly the accretion the algebra exists to stop.

**R2 — The arrows exemption.** Arrow chords are exempt from R1. ⌘↑/↓ is text and selection currency in the composer, so the ⌥⌘ arrows carrying directional card focus have no ⌘ base to pair with, exactly as the ⌃⌘ arrows carrying `move-in-slot` have none. ⇧ still means "to the extreme" on arrows, which is how ⌃⇧⌘↑/↓ reads as Move Card to Top/Bottom. What an arrow band *means* is the band reading below, and the exemption is only about R1's pairing.

**R3 — The scarcity rule.** Plain ⌘'s remaining free slots go only to commands a user hits many times an hour. Everything else enters through its semantic tier. A plain-⌘ grant spends a finite resource, so the frequency claim is part of the grant, not an afterthought.

**R4 — Closed sets stay closed.** Plain ⌥ letters and plain ⌃ letters are not a pool. A command that "really wants" one wants a different chord.

**R5 — ⌘. parity.** Wherever ⎋ *dismisses a surface or backs out of a mode* — alerts, sheets, popovers, placards, context menus, overlays, lightboxes, completion popups — ⌘. does the same thing. This is a law of the app, not a per-component choice, and it is satisfied by the shared registry-backed matcher `isCancelChordEvent` (`keymap-registry.ts`), never by a hand-authored `metaKey && key === "."` test. The line has one exclusion: ⎋ that *reverts an in-field edit* (the filter field, the value input, the slider's in-flight scrub) stays Escape-only. That ⎋ is form-control currency inside a typing surface — it edits the value rather than leaving the surface — and ⌘. there would be both surprising and outside macOS convention.

**R6 — Menu placement is a chord decision.** A menu-eligible chord resolves at the native menu layer before any scoped binding ([commands.md](commands.md), four-layer resolution), so a chord grant records both its tier justification *and* its `menuEligible`/`scope` choice. One decision, not two: choosing the menu is choosing to preempt every scoped binding regardless of focus.

---

## The free pool

Plain ⌘, for future grants under R3.

| Slot | Standing |
|---|---|
| ⌘D, ⌘Y | Safest — weak conventions elsewhere. |
| ~~⌘E~~ | **Spent** — `find-selection`, Use Selection for Find. The honest use the slot was held for; see below. |
| ⌘B, ⌘U | Hold in reserve — bold/underline, and Tug renders markdown. |
| ⌘P | Hold in reserve — the print reflex is strong. The only accepted repurposing is a command palette. Its ⌥ variant is granted: ⌥⌘P Show Markdown Preview, below. |
| ~~⌘'~~ | **Spent** — `increase-quote-level`, Increase Quote Level, with ⇧⌘' Decrease Quote Level as its counterpart; see below. |
| ⌘; ⌘\ | Free punctuation. |
| ⌘[ ⌘] | Reserved for a back/forward navigation concept, and unable to carry one. The concept arrived as Go ▸ Back / Forward and landed on ⌥⇧⌘[ / ⌥⇧⌘] ([D232], "The back and forward chords" below) for the same reason turn navigation could not sit here. CodeMirror's `defaultKeymap` binds `Mod-[` / `Mod-]` to `indentLess` / `indentMore`, and Tug installs that keymap in both the composer and the text card, so a promoted ⌘[ would kill dedent app-wide and a scoped one would be dead in the composer — the one surface turn stepping is used from ([D184]). |

Plain-⌘ digits are fully spent: ⌘1–9 are slots, ⌘0 is actual size. ⌃⌘1–6 take the reader to those same slots; ⌃⌘7–9 and ⌃⌘0 are free, and free for an *ordered set* under the digit-row rule above — not as loose slots. (⌃⌘7–9 are really the tail of the Go to Slot set, held for an arrangement wider than six-up rather than open for anything else.)

**Freed by [D126]** and returned to the pool: ⇧⌘P, ⇧⌘C, ⇧⌘H, ⇧⌘M, ⌥⌘T, ⌘I.

**Show Markdown Preview is ⌥⌘P.** R1's ⌥ variant of a base that is held rather than bound: plain ⌘P stays in reserve for print, and the ⌥ variant of print is Print Preview, which is what the command shows — a Text card's Markdown buffer as it will read rather than as it is typed. Xcode puts its preview canvas on the same chord, so the hand that knows one finds the other. The grant does not spend the reserve: a future Print or command palette on ⌘P would have this as its variant, which is the pairing R1 asks for. Under R6 it is `menuEligible` at global scope, on View ▸ Show Markdown Preview: the row's gate lights only over a Text card whose effective file type is Markdown, and it keeps the chord while dark, so a press over any other card is refused at the menu bar rather than falling through to a scoped binding that might one day want it.

---

## macOS reserved — never bind

⌘Space, ⌘⇥, ⌘` · ⌃↑ ⌃↓ ⌃← ⌃→, ⌃Space · ⌃⌘Q (lock screen), ⌃⌘D (dictionary), ⌃⌘Space (emoji) · ⇧⌘3 ⇧⌘4 ⇧⌘5 (screenshots), ⇧⌘Q (log out), ⇧⌘/ (Help search) · ⌥⌘⎋ (force quit).

---

## ⌃⌥⌘ is spoken for outside Tug

**No chord is derived onto ⌃⌥⌘, and a grant there is made only on a key checked against the claimant's plist, never assumed.** The set is claimed machine-wide on the user's own Mac — Keyboard Maestro drives special-character entry from it — so a Tug grant there is a chord that never arrives, indistinguishable from the keyboard from a command that does not exist.

This is recorded as a standing constraint rather than as a note on one feature, because the algebra keeps **deriving** onto the set: ⌃⌥⌘ reads as the variant of a Tug-tier command, so any "the same move, one step further" reading lands there honestly and then dies. Directional card focus is the case that made it worth writing down — ⌥-as-variant over ⌃⌘↑/↓ reads exactly as *the same move, the reader instead of the card*, which is the derivation the ⌥⌘ arrows had to be granted in place of ([D184]).

**One resident is grandfathered** — ⌃⌥⌘P Cycle Permission Mode — and grandfathered is the whole of its standing rather than evidence the set works. It is reachable from its menu row and it is rebindable.

**Two are granted by exception: ⌃⌥⌘[ Nudge Card Left and ⌃⌥⌘] Nudge Card Right** ([D232]). This section used to say a second resident would not be granted; the user reversed that for Go ▸ Back / Forward, which held these keys first, and the reversal is recorded here rather than left to be inferred from the registry. When the user then moved Back / Forward to ⌥⇧⌘[/], the slot nudge's seat, the nudge took the two keys Back / Forward left, so the exception still covers exactly these two. The grant rests on a reading, not on a hope. On 2026-11-16 `~/Library/Application Support/Keyboard Maestro/Keyboard Maestro Macros.plist`, read with `plutil -p`, carried 18 hot keys on `Modifiers 6400` — ⌃⌥⌘ — and no hot key in any modifier set on KeyCode 33 (`[`) or KeyCode 30 (`]`). So both chords reach Tug. It is a reading of one file on one day: a macro added later on either key would swallow the chord exactly as ⌃⌥⌘R and ⌃⌥⌘S were swallowed, and the verbs would fall back to their menu rows and to whatever the user rebinds them to.

**The rule that survives is narrower and still true.** The algebra's derivations onto the set stay refused, because a derivation says nothing about which key the claimant holds. What may land here is a grant with its own reason for being on this set, on a key somebody opened the plist and checked, with the date of the reading written beside it.

**The tier had a second resident until 2026-09-17, and it had never once fired.** Resize Sidebars to Fit held ⌃⌥⌘R, then moved to ⌃⌥⌘S; the claimant holds both. Keyboard Maestro's Global Macro Group carries a `rocket` macro on KeyCode 15 and a `modifier: shift` macro on KeyCode 1, each with `Modifiers 6400` — ⌃⌥⌘ — so every press of either chord was swallowed by a system hot-key registration before Tug's menu bar was ever consulted. Nothing in Tug was wrong: the registry stated the binding, `codeToKeyEquivalent` converted it, and `applyCommandChords` wrote it onto the Window row, where an app-test asserts it to this day. The chord simply never arrived, which is why the verb was reachable only from its menu row and read as a command that half-existed. **Grandfathering is standing, not function** — a resident here works only on a key the claimant happens to have left alone, and ⌃⌥⌘P is that and nothing more. Resize Sidebars to Fit left, and where it landed is the next section.

## A chord has to be typable

**A hand shape the user will not form is as dead as a chord the OS eats**, and the algebra can see neither. The section above is about keys claimed by another program; this one is about the same failure arriving from the other direction — a chord that is delivered, correct, and never pressed, because reaching it is worse than reaching for the menu. Both produce a verb whose only real door is its menu row.

**Resize Sidebars to Fit is the case.** Off dead ⌃⌥⌘S it went to **⌃⇧⌘S**, the counterpart tier, which is where the algebra puts it: the same key as its ⌃⌘S base, the opposite thing to do with a rail, beside Disclaim All ⌃⇧⌘A standing against Claim All ⌃⌘A. The derivation was right and the chord lasted a day — ⌃⇧⌘ on the left of the board is a shape the user will not make. It sits on **⌥⇧⌘S** instead, a **grant with a reading rather than a derivation**: the constant is the *key*, since every sidebar verb is on S, and the set is whichever one the machine and the hand both leave free. The composed-set rule's warning about climbing the modifier stack for want of a free seat is real, and this is the exception it admits, recorded with its reason rather than dressed as a derivation it is not.

**The rule this leaves behind:** propose the derived chord, then ask whether the hand will form it. When the answer is no, say so and grant the typable one *as a grant* — the algebra ranks readings, and the user ranks reaches. R1's ban on climbing the stack stands for every chord chosen for room; this exception is for a chord chosen for the hand.

## Worked example: the nine moves of [D126]

The algebra's first application. Each row's rationale is a derivation, not a preference.

| Command | Was | Is | Derivation |
|---|---|---|---|
| `select-composer-route:prompt` | ⇧⌘P | **⌃⌘P** | Route selection is Tug machinery — Tug tier. ⇧ was carrying nothing; there is no ⌘P base for Prompt to be the counterpart of. |
| `cycle-permission-mode` | ⌃⌘P | **⌃⌥⌘P** | The advanced form of a Tug-tier command, and the tier's debut resident. Vacating ⌃⌘P is what lets Prompt Route land on its own tier. |
| `toggle-changes-view` | ⇧⌘C | **⌃⌘C** | A shade toggle is Tug machinery. |
| `toggle-history-view` | ⇧⌘H | **⌃⌘H** | The twin of Changes; it moves with it. |
| `commit-auto-message` | ⇧⌘M | **⌃⌘M** | Joins the Changes cluster on one tier: ⌃⌘C the shade, ⌃⌘M the message, ⌃⌘A the claim. Stays composer-scoped. |
| `claim-all-changes` | — | **⌃⌘A** | New. One mnemonic neighborhood with ⌃⌘C and ⌃⌘M. *Displaced to ⌃⌥⌘A by [D172], returned by [D175].* |
| `disclaim-all-changes` | — | **⌃⇧⌘A** | New. R1: the ⇧-counterpart of ⌃⌘A, sharing its key, one finger from its pair. *Displaced to ⌃⌥⌘D by [D172], returned by [D175].* |
| `run-slash-command:visualize-data` | — | **⌃⌘V** | New. V for Visualize, an initial: the Visualize Data sheet is Tug's own surface, and it toggles as ⌃⌘U does. It is read by tier rather than by base, as ⌃⌘C sits over ⌘C, so ⌘V Paste and ⌥⌘V Paste as Quote are not its neighbours. |
| `run-slash-command:explain-code` | — | **⌃⌘X** | New. X for eXplain, the letter the word is heard by: E is taken by ⌃⌘E, and ⌃⌘D is the system's Look Up in a text view. The Explain Code sheet is Tug's own surface beside Visualize Data, and it toggles as that one does. It is read by tier rather than by base, so ⌘X Cut is not its neighbour. |
| `next-theme` | ⌥⌘T | **⌃⌘T** | Themes are Tug machinery. ⌥ was carrying nothing — there is no ⌘T base of which Next Theme is a variant. *Now ⇧⌘T.* |
| `insert-file` | ⌘I | **⌃⌘I** | Inserting a file reference into the composer is Tug machinery, not a many-times-an-hour universal verb (R3), and the move frees ⌘I from its italic baggage. |

**Claim All and Disclaim All are not an inverse on one set.** Claim acts on what is *not yet* this session's — the unattributed and orphaned buckets together — and Disclaim on what *is*. ⇧-as-counterpart was carrying "the opposite bulk verb of this shade", not "the same set, reversed". R1 promises a shared key and an opposite sense; it does not promise set inversion, and this pair is the reason to say so out loud.

**Ratified unchanged:** the ⌥⌘↑/↓ + ⌥⇧⌘↑/↓ turn family (R2). *⌥⌘/ Show DevTools was ratified here too, as a wink against ⌘/ Command Picker; the key has since been granted to Un/Comment Lines and DevTools has no chord — see the ⌥⌘/ grant under Known anomalies.* *What was ratified there was the R2 exemption, not the arrow shape: the turn family later moved to the bracket row ([D184]), where R1 is satisfied outright.*

---

## The ⌃⌘ reading, and the rail pair inside it

**⌃⌘ carries Tug's layout and card-posture vocabulary** — how the deck is arranged and how a card stands on it. The rail pair below is one *family* within that reading, not the whole of it.

This widens an earlier wording that named the tier's letters as the sidebar-toggle grammar outright. That was the same mistake "digits are places" made on the digit row ([D130]): true of the family that happened to be there first, and stated flatly it made the next honest grant underivable — bullseye is a card's posture on the deck, unmistakably Tug's own layout machinery, and under the narrow reading it would have had to be either a sidebar toggle (which it is not) or an unexplainable exception. The wider reading is what the promotion below then rested on: a rail toggle is layout vocabulary whatever key it takes, so it could leave the letters entirely and stay on this tier.

### The rail pair and the sidebar letters

**The keyboard addresses the RAIL, not the card standing on it.**

| Command | Chord | Derivation |
|---|---|---|
| `toggle-rail:left` | **⌃⌘←** | Tug tier: a rail is layout vocabulary, alongside ⌃⌘↑/↓ `move-in-slot`, whose vertical axis these complete horizontally. Arrows are R1-exempt under R2, and the mnemonic is the geometry itself — the chord points at the edge it opens. |
| `toggle-rail:right` | **⌃⌘→** | As above, the other edge. |
| `new-jot` | **⌘J** | Plain-⌘ under R3: capture is reached mid-thought, many times a day, and a jot you must open a card to write is a jot you don't write. Claims ⌘J out of the free pool — an honest use, though not the jump/go-to one the pool's annotation anticipated. A capture verb is not a toggle, which is what leaves ⌃⌘J free for the Jots card. |

⌃⌘ arrows are neither bound in Tug nor on the macOS never-bind list, which reserves **plain** ⌃-arrows for Spaces and Mission Control rather than the ⌘ composition — the argument `move-in-slot` already made on the vertical pair. Both are `menuEligible` with **empty** Swift key equivalents, so `applyCommandChords` writes them and both stay rebindable; see the shade-toggle anomaly below for what the alternative costs.

**⌃⌘⟨letter⟩ names a sidebar card, one letter per card.** The two families do not compete: **the pair addresses a SIDE of the deck, a letter addresses a CARD.** The letters are a complete set rather than an open-ended one — the sidebar holds five cards and registration is a boot step, so every card has a letter and there is no sixth to derive a grant for. Three of the five are initials; Cards and Arcs are not, each for a reason the table gives.

| Card | Chord | Derivation |
|---|---|---|
| Arcs | **⌃⌘R** | Not its initial — A is Claim All, and a promoted ⌃⌘A would kill that composer-scoped binding outright ([D175]). R is the noun's own second letter. ⌘R is Reveal Stack and ⌃⌘R is not a variant of it, which the tier permits: the ⌃⌘ band is read by tier rather than by base, exactly as ⌃⌘C sits over ⌘C Copy. |
| Cards | **⌃⌘W** | Not its initial — C is the Changes shade. W is taken against this card's coming rename to **Workspaces**, so the letter is right slightly before its noun is. |
| Jots | **⌃⌘J** | Its own initial, and a pair with ⌘J New Jot read through the tiers rather than through R1: plain-⌘ *captures* a jot (R3 — reached mid-thought, many times a day), ⌃⌘ *shows the card* that holds them. |
| Layout | **⌃⌘L** | Its own initial. |
| Overview | **⌃⌘O** | Its own initial. |

**A promoted chord displaces, and the question is only which side moves.** A `menuEligible` chord becomes an AppKit key equivalent, and AppKit resolves those before the web view ever sees the keydown — so a promoted ⌃⌘A leaves a composer-scoped ⌃⌘A dead even inside the composer. There is no sharing to arrange: one of the two moves or it dies silently. [D172] moved the verbs, to ⌃⌥⌘A and ⌃⌥⌘D. [D175] moved the **card** instead, to ⌃⌘R — because the mnemonic cluster (⌃⌘C the shade, ⌃⌘M the message, ⌃⌘A the claim) is worth more than a card's initial, and of the two claims on the key a card's letter is the more arbitrary. Claim All is back on **⌃⌘A** and Disclaim All on **⌃⇧⌘A**.

**Disclaim All cannot take ⌃⌘D, and the scope is the reason.** ⌃⌘D is macOS Look Up, on the never-bind list above — and Look Up is live *in a text field*, which is precisely the surface this binding is scoped to. A responder binding there would be fighting the system in the one place it is least likely to win, so the ⇧-counterpart carries it instead: the same key as its pair, the opposite sense. The ⇧ means "the opposite bulk verb of this shade", not set inversion — Claim acts on what is not yet this session's, Disclaim on what is — which is exactly what R1 promises and exactly where it stops.

**A chord per side does not grow at all**, which is the pair's own argument: five sidebar cards need the same two keys three do, and two is closed because the deck has two edges. The letters are closed for a contingent reason — the card set is five — where the pair's is structural, so **a sixth sidebar card is the letter family's to answer for.**

**Both families run the same three-state ladder**, the pair addressing it one place up. A rail that is not showing opens and takes the keyboard; a rail showing but not holding it takes it; a rail that holds it goes away. The member the keyboard lands on is the side's **z-frontmost**, which is the one answer well defined in both arrangements — stacked it is the member you can see, split it is the one the stack badge's picker checkmarks. Showing a rail brings back the members that were standing when it was hidden, recorded at the hide; the side's stored order and shares are untouched throughout, so nothing about the arrangement is spent by the round trip ([L23]).

---

## The Go to Slot row

⌃⌘⟨digit⟩ names a slot and takes the reader to it.

**Named for the arrival, not the geometry.** The band travels to put the named slot as near the middle as the strip allows, and the clamp pins the strip's two ends flush — so the first and last slot come to rest against their end rather than in the middle. That is the right behaviour (the strip is already showing everything it has that way), which makes *Center Slot 1* a row that cannot do what its label says. A reader who typed it and watched slot 1 land at the left edge would reasonably conclude the command was broken. *Go to* promises arrival and nothing more, which is the whole of what the verb owes. The arithmetic is still `stripCenterOffset` — the function centers and then clamps, and naming a function for its rule is not the same as naming a menu row for its outcome.

**The arrival is answered.** Choosing the row or typing the chord flashes what it landed on — the pane's accent ring if a card stands there, the vacancy badge's if the place is empty. The band moving is the only thing this verb does, and on a deck of similar cards that is not enough to tell a reader which one they asked for; the flash is the same answer `assign-slot` gives when a card is sent somewhere.

| Command | Chord | Derivation |
|---|---|---|
| `go-to-slot:1` | **⌃⌘1** | Tug tier: where the reader stands in the arrangement is Tug's own layout vocabulary, alongside ⌃⌘←/→ and the sidebar letters. The digit is the slot's own number. |
| `go-to-slot:2` … `go-to-slot:6` | **⌃⌘2**–**⌃⌘6** | As above. Six because six-up is the largest arrangement. |

**This is the digit-row rule at its tightest.** ⌘*n* and ⌃⌘*n* index the *same* ordered set — the deck's slots — and the tier alone says which reading: ⌘*n* sends the CARD to a place, ⌃⌘*n* sends the READER there. Same set, same digits, one modifier of difference.

Six rows rather than the slot family's nine, and for the opposite reason. ⌘1–9 is bound in full so an out-of-range digit is inert rather than beeping; these are menu rows, and a row for a slot no arrangement can hold is a permanently dark row.

The gate is the **arrangement's**, not the selection's: travel moves the band and touches no card, so the row is live on a deselected deck, and dark under fit — where every anchor is inside the band already and there is nothing to travel to.

**These are `menuEligible` with empty Swift key equivalents** (Go ▸ Go to Slot *n*), so `applyCommandChords` writes them and all six stay rebindable — the discipline the rail pair follows, and the one the shade toggles below do not.

R6 says the menu placement is half the grant, so: promoting these preempts every scoped binding on ⌃⌘1–6, and that is the intent. It is safe here precisely where it was not for the slot family — ⌘1–9 stay chord-only because surfaces like the PDF viewer decline them by hand to leave the digits with the deck, and a menu item would take that choice away from every surface that comes after. Nothing in the app claims ⌃⌘ digits: no viewer, no text surface, no CM6 keymap.

### The card widths gave the digits up

⌃⌘1/2/3 named the three content widths until the row above took them ([D130] is unchanged; only its chord is gone). The argument is about *rate*, not importance: a card is given its size once and read at it for the rest of the session, while a reader crosses an overflowing arrangement many times an hour. A chord is not a label for how much a command matters — it is a claim on a scarce row of keys, and the scarce row goes to what the hand reaches for.

Slim / Comfy / Wide keep their **Window-menu rows** and the title bar's width popup, which are the doors a once-a-session verb wants; the rows are check-markable, which is the shape the popup already has, and that visible current value is worth more to this verb than a no-look chord was. The registry entries carry `bindings: []` — a command with no *default* chord, not one that refuses a chord — so the keymap pane can still bind them, and the Swift items are still constructed with empty key equivalents so whatever the table says is what gets written.

*Three commands and not one cycling command* still holds for the widths, and the reasoning survives the demotion: the set is static and small, and a cycle you have to know your place in is one you have to look at — the same argument that makes Next Card in Stack a true ring rather than a swap.

## The quote chords

⌘' adds one Markdown quote level (`> `) to every line the selection touches, and ⇧⌘' takes one off. A bare caret acts on its own line.

| Command | Chord | Derivation |
|---|---|---|
| `increase-quote-level` | **⌘'** | Plain-⌘ under R3, out of the free pool's punctuation. Quoting is reached many times an hour in a markdown prompt, where a quoted block is how a reader hands back what was said. Mail has Increase Quote Level on ⌘' too. |
| `decrease-quote-level` | **⇧⌘'** | R1: the ⇧-counterpart of ⌘', on the same key and doing the opposite. It renders as ⌘" because a shifted-pair key spends its ⇧ on the character, the rule Previous Card (⌘{) reads by. |

**Why not Mail's ⌥⌘'.** Mail puts Decrease Quote Level on ⌥⌘'. Here ⌥ is the variant operator, and removing a quote level is no variant of adding one: it is the opposite. Taking Mail's chord would have recorded an anomaly to buy a resemblance.

**Promotion to Text ▸ Increase / Decrease Quote Level is R6's half of the grant.** Both are `menuEligible` with empty Swift key equivalents, like the case pair, so `applyCommandChords` writes them and both stay rebindable. Only the CM6 editors handle the pair, so the items are dark on every other surface.

## Known anomalies

Recorded so a reader takes them as debt rather than as precedent.

*(Resolved: Cascade ⌃⌥C and Tile ⌃⌥T once sat here — ⌃⌥ with no ⌘, a set the algebra does not generate, invisible to the keymap pane. The menu-by-menu audit resolved the anomaly by deletion: both commands were removed with the Window-menu rework ([D129]), the Layouts system being how Tug arranges the deck.)*

**⌥⌘/ Un/Comment Lines is the user's grant, not a derivation.** Every editor puts commenting on the slash key, and in a code card it is reached many times an hour. ⌘/ is the command picker's, so the comment command takes the ⌥ slot beside it, the way BBEdit's Un/Comment sits on its slash. Un/Comment Lines is no "variant" of the picker in any sense R1 recognizes, so the seat is recorded as a grant, as ⌥⌘U / ⌥⌘L are. The key was Show DevTools', ratified earlier as a wink against ⌘/; the user took it back because DevTools is a debug-only Maker item that no longer needs a shortcut, and it now has no default chord. Un/Comment Block takes ⇧⌥⌘/, the shifted seat on the same key, also a grant: line and block comments share the slash key in BBEdit and Xcode, and the shift says "the other kind of comment". Both items are `menuEligible` with an empty Swift key equivalent, so `applyCommandChords` writes the chord and it stays rebindable; where the language has no line comment (Markdown, the prompt) the item is dark and the chord is eaten with a beep.

**⌥⌘U / ⌥⌘L are a mnemonic pair, not a derivation.** Make Uppercase and Make Lowercase are text-editing verbs on the ⌘ tier's own subject, but R1 wants a ⌘U and a ⌘L for ⌥ to twist and there is neither: ⌘U is held in reserve for underline in the free pool, and ⌘L was Focus Cards, which lowercasing a selection is no variant of. The grant rests on the initials — U for upper, L for lower — and on the symmetry, each chord teaching the other the way the rail pair does. The debt it leaves is on ⌘U: if the reserve is ever spent on Underline, ⌥⌘U will read as *that* command's variant and the pair will have to move together. Both are `menuEligible` with empty Swift key equivalents, so `applyCommandChords` writes them and both stay rebindable.

**⌘T is a plain-⌘ grant that only exists in debug builds** (`maker.newCardInPane`, New Card in Active Pane). It would not survive R3 in a release menu; it survives because the Maker menu is not in one.

**The shade toggles' menu claim cannot be detached.** `toggle-changes-view` and `toggle-history-view` each carry a registry binding that is *not* `menuEligible` **and** a Swift construction literal on their menu item. So `menuChords()` never claims `session.toggleChanges` / `session.toggleHistory`, and therefore never publishes the `null` that would detach the construction literal. A user who rebinds either command leaves the old chord standing on the menu item, where AppKit keeps eating it before the web view sees a keydown — the rebind appears to do nothing. This is pre-existing and not introduced by [D126], but it is the one place where "every chord is the user's to move" is not yet true end to end, so it is named here rather than left for a reader to infer.

---

## Cross-References

- [L30] — every user-invocable command is a registry entry; every emitter goes through the two funnels
- [D126] — the adoption of this algebra and the nine moves it drove
- [D130] — the digit row generalized, and the card-width chords it granted
- [D184] — arrows are geometry and brackets are series: directional card focus on the ⌥⌘ arrows, the turn family's move to the bracket row, and the ⌃⌥⌘ reservation
- [D232] — Go ▸ Back / Forward on ⌥⇧⌘[ / ⌥⇧⌘], the slot nudge's move to ⌃⌥⌘[ / ⌃⌥⌘] as the exception to that reservation, and the focus trail the pair steps
- [commands.md](commands.md) — the authoring contract: the entry shape, "Adding a command", the four-layer chord resolution order, the lints
- [menus.md](menus.md) — the menuState wire contract and the generated chord table
- `tugdeck/src/components/tugways/command-registry.ts` — the table and `lintChordCollisions`
- `tugdeck/src/components/tugways/keymap-registry.ts` — `resolveChord`, `commandShortcut`, `isCancelChordEvent`
- `tugdeck/src/components/tugways/chord-format.ts` — chord identity (`chordMatchesEvent`), display (`formatChord`), and the Swift key-equivalent conversion

---

## The bullseye chord

⌃⌘B puts the focused card in **bullseye** — centred in the band at a reading width, with every other surface receded — and takes it back out ([D131]).

| Command | Chord | Derivation |
|---|---|---|
| `toggle-bullseye` | **⌃⌘B** | Tug tier: a card's *posture* on the deck is Tug's own layout machinery, alongside the Go to Slot row above and ⌃⌘←/→. |

**Why not plain ⌘.** R3. Bullseye is a deliberate posture change — you enter it to read or write for a while — not a verb hit many times an hour, so it has no claim on a finite plain-⌘ slot.

**Why not a composed set.** R1. ⌥⌘B or ⇧⌘B would have to read as a variant of ⌘B, and there is no ⌘B command to vary: ⌘B is **held in reserve** for bold in the free pool, because Tug renders markdown. A composed chord with no base to twist is exactly what R1 rejects.

**B is free on the tier**, and free of macOS too — the reserved ⌃⌘ set is ⌃⌘Q (lock screen), ⌃⌘D (dictionary), ⌃⌘Space (emoji), and ⌃⌘F (full screen), which the tier already hosts as its anchoring resident.

**Promotion to View ▸ Bullseye is R6's half of the grant**, and here the preemption is the point rather than a cost: a menu item's key equivalent is claimed by AppKit before the web view sees the keydown, so no scoped binding can decline ⌃⌘B. A deck-level posture is not a surface's to refuse. The item carries an **empty** key equivalent so `applyCommandChords` writes the chord from the table and it stays rebindable — the discipline the rail pair and the Go to Slot row follow.

**Tier occupancy after this grant.** ⌃⌘ letters in use: A, B, C, F, G, H, I, K, M, P, T, U — J, L and O returned to the pool when the per-card sidebar toggles gave their chords up to the rail pair. ⌃⌘ digits: 1–3 (the card widths); 4–9 and 0 free, and free only for an *ordered set* under the digit-row rule. ⌃⌘ arrows: all four in use — ↑/↓ `move-in-slot`, ←/→ the rail pair.

---

## The find-selection chord

⌘E makes the selection the find query and runs it: the find bar appears if it is not already up, seeded with the selected text and landed on the first match.

| Command | Chord | Derivation |
|---|---|---|
| `find-selection` | **⌘E** | The free pool held ⌘E for a Find-adjacent claim, and this is the claim it was held for — outside Tug, ⌘E *is* Use Selection for Find (AppKit's `NSFindPanelActionSetFindString`, and every editor that copies it). |

**Why not the ⌃⌘ tier.** Finding is a universal verb, not Tug machinery — it sits with ⌘F and ⌘G, whose family it completes.

**Why not a composed set.** R1 would want ⌘F's key, but a ⇧ or ⌥ twist of Find has to read as a *variant of opening the find bar*, and this is not one: it names what to search for. The reserved-slot convention is the stronger claim, and R1 explicitly sends a chord with no base to twist back to plain ⌘.

**R3 is satisfied by the gesture's frequency, not the command's grandeur.** Search-for-the-thing-I-am-looking-at is reached constantly while reading a transcript or a file, and the alternative is copy, ⌘F, paste — three chords for one intent.

**Promotion to Edit ▸ Find ▸ Use Selection for Find is R6's half of the grant**, alongside its three siblings. The item carries a construction-time `"e"` key equivalent, matching the rest of the Find submenu — and inheriting the same rebind debt the shade toggles are named for under Known anomalies.

**Its gate is focus-granular, not selection-granular**, and that is a consequence of R6 rather than a shortcut. A mirrored gate is computed when the menuState is pushed; dragging out a selection pushes nothing. A gate that asked "is there a selection?" would therefore still read *disabled* with the text sitting right there — and because the chord is a menu key equivalent, AppKit would eat ⌘E with a beep before the web view saw the keydown. So the item is live wherever a find surface is focused and an empty selection is a no-op at the responder, which is the answer Edit ▸ Delete already gives for the same reason.

**Not a toggle.** ⌘F summons and dismisses; ⌘E only ever seeds. A bar already up is re-seeded in place, because "search for this" can never mean "stop searching".

---

## The find-and-replace chord

⌥⌘F opens the find bar with its replace row showing, over the editable text the caret is in.

| Command | Chord | Derivation |
|---|---|---|
| `find-replace` | **⌥⌘F** | R1's ⌥ twist of ⌘F. The rule this file states for that twist — it "has to read as a variant of opening the find bar" — is exactly what Find and Replace is: the same bar, one row taller. It is why ⌥⌘F was never given to Fold, and this is the claim it was kept for. |

**Not ⇧⌘F.** A ⇧ twist reads as the reverse or the larger of its base, the way ⇧⌘G is Find Previous; replacing is neither. ⌥ is the tier's "variant" modifier.

**Nothing below the menu takes it.** CodeMirror's `defaultKeymap`, which the Text card and every composer install, binds no `Alt-Mod-f`, so the chord reaches the chain from inside an editor.

**Promotion to Edit ▸ Find ▸ Find and Replace… is R6's half of the grant**, beside its four siblings, with a construction-time `"f"` key equivalent under `[.command, .option]` — the same spelling the rest of the submenu uses, and the same rebind debt.

**Its gate is the surface's.** Only a surface whose text can be replaced into registers the handler, so the item is disabled over a transcript or a help document. A Text card gone read-only validates it false from its document's state, and a composer validates it from its editor view's own `readOnly`, so every cause that stands a composer down disables it alike. Neither can go stale between menuState pushes: the editors' undo-menu plugin requests a recompute whenever a view's `readOnly` moves.

---

## The replace chords

⌥⌘G replaces the active match and steps to the next; ⌥⇧⌘G replaces every match. Both act on the replace-capable find bar that is open.

| Command | Chord | Derivation |
|---|---|---|
| `find-replace-next` | **⌥⌘G** | R1's ⌥ variant of ⌘G Find Next: the same step through the matches, replacing the one it leaves. |
| `find-replace-all` | **⌥⇧⌘G** | ⌥⌘G widened to every match — ⇧ in its "widen" reading, not its "reverse" one, which ⇧⌘G Find Previous already holds on the plain tier. |

**The debug gallery gave ⌥⌘G up.** Maker ▸ New Component Gallery Card held it as a construction-time key equivalent in debug builds only, outside the registry, which is why the free-seat survey missed it. A debug-only creator yields to a find command every user has, and it now has no key equivalent, as New Mockups Card has none.

**Nothing below the menu takes them.** CodeMirror's `searchKeymap` puts go-to-line on `Mod-Alt-g`, but no Tug editor installs `searchKeymap` — only the `search()` state extension — so both chords reach the chain from inside an editor.

**Promotion to Edit ▸ Find ▸ Replace and Replace All is R6's half of the grant**, after Find and Replace…, with construction-time `"g"` key equivalents under `[.command, .option]` and `[.command, .option, .shift]`, spelled the way the rest of the submenu is.

**The gate is the bar, not the match.** The items are live while a replace-capable bar is open with its replace row — answered by the bar's responder with the caret in the bar and by the host that owns the bar otherwise — and the bar republishes the menu state as the row comes and goes. Whether there is anything to replace is deliberately not part of the gate: a press with nothing to replace arrives and is refused visibly on the bar's count chip, rather than being eaten as a dark menu item.

---

## The lateral bracket family

The bracket keys carry three commands here, and they carry the same axis in all three: left and right along the deck.

| Command | Chord | Derivation |
|---|---|---|
| `previous-tab` / `next-tab` | **⇧⌘[ / ⇧⌘]** | The base pair. Moves *attention* laterally across the cards. |
| `previous-stack-card` / `next-stack-card` | **⌥⌘[ / ⌥⌘]** | R1: the ⌥-variant of the base — the same lateral motion taken through the depth of one slot's stack instead of across the deck. |
| `nudge-slot:left` / `nudge-slot:right` | **⌃⌥⌘[ / ⌃⌥⌘]** | A grant by exception, not a derivation. R1 with both twists put it on ⌥⇧⌘[/]; the user gave that seat to Go ▸ Back / Forward and the nudge took ⌃⌥⌘[/], the seat Back / Forward left ([D232]). |

**Why it left the composed set.** ⌥⇧⌘ is defined as both twists at once, and a nudge is exactly that reading: it moves what ⇧⌘[/] moves *over*. The derivation was right and the nudge held the seat until the user wanted it for Back / Forward, a verb pressed many times an hour, over a deliberate rearrangement. So the two pairs swapped, and the nudge's seat is recorded as a grant rather than dressed as the derivation it no longer follows.

**Why not plain ⌘[/].** The free pool reserves it for a future back/forward concept, and R3 does not override a reservation — rearranging the deck is a deliberate act, not a many-times-an-hour verb.

**⌃⌘[/] was the recorded fallback** if the R1 reading had been rejected: brackets are free on the Tug tier, and a slot is Tug's own layout vocabulary. The R1 reading held, so the nudge never took it — and the set is spent now regardless: ⌃⌘[/] carries Previous / Next Turn and ⌃⇧⌘[/] First / Last Turn ([D184]). The bracket row has six families on it and one axis reading, which the band doctrine above states; the focus trail stands on ⌥⇧⌘[/] and the nudge on ⌃⌥⌘[/] ("The back and forward chords", below).

**The nudge's chord reaches the web view, and that was checked rather than assumed.** When it sat on ⌥⇧⌘[/], ⌥⌘[/] one modifier away were menu-promoted, which raised the question of whether AppKit's key-equivalent scan would claim the ⌥⇧⌘ press too. It does not, and the same holds on ⌃⌥⌘[/] beside the promoted ⌥⌘[/] and ⌥⇧⌘[/]: the scan matches modifier masks exactly, so a promoted chord shadows itself and not its composed neighbours. Worth stating because the opposite was briefly believed and written down — the misreading came from a page-level `keydown` probe, which cannot see a chord the keymap already matched and consumed (`responder-chain-provider.tsx` calls `stopImmediatePropagation` on a handled match). **A probe of that shape can never distinguish "AppKit ate it" from "we handled it"; only pressing the chord and watching the deck can.**

**Unpromoted, deliberately.** The nudge acts on the *layout selection* — a fact about the Cards card's list, not about the frontmost card — and a mirrored `validate` is computed when the menuState is pushed, which a selection change does not push. A menu item would therefore be permanently enabled and intermittently inert.

**Refusal is a group property.** A nudge moves the whole selection or none of it; one member already against the travel edge refuses all of them, and the blocked member's border flashes. Per-member clamping would pile the selection onto the end slot — destroying the arrangement the gesture exists to preserve.

---

## The back and forward chords

Go ▸ Back and Forward step the **focus trail**: the cards the reader had focused, in the order they focused them, wherever those cards now stand — another workspace included ([D232]).

| Command | Chord | Derivation |
|---|---|---|
| `go-back` / `go-forward` | **⌥⇧⌘[ / ⌥⇧⌘]** | A grant the user chose, not a derivation. The key is the constant: a trail is a series, brackets step a series, and `[` is back on every family the row holds. The set was the slot nudge's, given to this pair; promoted, it renders ⌥⌘{ / ⌥⌘}, a shifted-pair key spending its ⇧ on the character. |

**Why not plain ⌘[/].** The free pool held the pair for exactly this concept, and it cannot carry it. CodeMirror's `defaultKeymap` binds `Mod-[` / `Mod-]` to `indentLess` / `indentMore`, and Tug installs that keymap in the composer and the text card. Back and Forward are menu rows, so the chord would be promoted, and a promoted ⌘[ kills dedent app-wide; a scoped one would be dead in the composer, where the reader most often is. The reservation named the right concept on a key the editor already owned.

**Why this set.** The pair landed first on ⌃⌥⌘[/], the one ⌘-bearing set the bracket row had left: ⇧⌘ the lateral ring, ⌥⌘ the stack ring, ⌥⇧⌘ the slot nudge, ⌃⌘ and ⌃⇧⌘ the turns. ⌃⌥ with no ⌘ is a set the algebra does not generate and the keymap pane cannot see ("Known anomalies"). The user then moved it to ⌥⇧⌘[/], putting the verb pressed many times an hour on the shape the hand prefers and the rarer nudge on ⌃⌥⌘[/], which "⌃⌥⌘ is spoken for outside Tug" closes to derivation and the claimant's plist showed free on both bracket keys. The row still holds six families on six sets.

**Neither seat reads as its tier's composition, and neither is claimed to.** ⌥⇧⌘ is both twists of the lateral ring, which stepping the trail is not, and ⌃⌥⌘ is the advanced form of a Tug-tier command, which a nudge is not. Both are recorded as grants made for the key and the hand, the way ⌥⇧⌘S is, so a later reader does not take either as precedent for deriving onto its set.

**Promoted to the Go menu's first group**, where Finder puts the same pair, and under R6 the promotion is total: `menuEligible` at global scope, each row constructed with an empty key equivalent so `applyCommandChords` writes the chord and both stay rebindable. Each row is gated on whether the trail has a standing card behind or ahead of the cursor. A dark row keeps its chord, so a press at either end of the trail reaches the web view and is answered with the border flash on the focused pane, the refusal the directional-focus chords give.

---

## The split family

A slot holds a run of vertical space, and the cards standing in it either take turns in that run or divide it. Seven chords say so: one that decides which, four that move a card within it, and two that divide the run equally again.

| Command | Chord | Derivation |
|---|---|---|
| `toggle-slot-split` | **⌃⌘/** | Tug tier: dividing a slot is Tug's own layout vocabulary, alongside the Go to Slot row, ⌃⌘B Bullseye and the ⌃⌘←/→ rail pair. The slash is the division sign, which is what the verb does to a slot — a glyph rather than an initial, and only ⌘/ and ⌥⌘/ exist on that key. It held **⌃⌘S** until Hide Sidebars took the letter as its own initial. |
| `move-in-slot:up` / `:down` | **⌃⌘↑ / ⌃⌘↓** | R1's base pair on the vertical axis, in the tier that owns the slot. Arrows are R1-exempt under R2. |
| `move-in-slot:top` / `:bottom` | **⌃⇧⌘↑ / ⌃⇧⌘↓** | The counterpart set of the ⌃⌘ base: top and bottom are the ⇧-extreme of up and down, exactly the shape ⌃⇧⌘[/] First/Last Turn has one key class over. |
| `equalize-heights` | **⌃⌘E** | Tug tier, beside ⌃⌘/ on the same slot: a slot's division is layout vocabulary. E for *Equalize*, an initial, on a letter the tier had free and macOS reserves nothing on. |
| `equalize-all-heights` | **⌥⇧⌘E** | A grant with a reading rather than a derivation ("A chord has to be typable"), on the shape ⌃⌘S / ⌥⇧⌘S already makes: the key is the constant and ⌥⇧⌘ is the deck-wide form. ⌃⇧⌘E is where the algebra puts the counterpart; the hand would not form it. |

**Why ⌃⌘ arrows are available.** The macOS never-bind list reserves *plain* ⌃-arrows for Spaces and Mission Control — not the ⌘ composition. The vertical pair was unbound in Tug when this family took it, and the horizontal pair was still unbound when the rail promotion took that; all four are spent now, and the tier's arrows are a closed set. Checked against the registry rather than assumed in both cases, and pinned by the routing-drift guard, which fails on any chord the table gains without being declared.

**The arrows are never dead on an unsplit slot,** and that is why they mean two things. Split, the members divide the run and up is up: the chord moves a member's place in the order and the frames swap pins. Stacked, nothing is above anything — every member draws the same rect — so the only ordering the eye can read is z, and up is toward the front. One chord, one meaning per arrangement. A chord that worked only after another chord had been pressed would be a chord the user has to remember the state of.

**Promoted to the View menu**, unlike the nudge pair and ⌘1–9. The objection that kept the family off it was real: it acts on the *layout selection*, a fact about the Cards card's list rather than about the frontmost card, so a mirrored `validate` had nothing to read that would tell a live gesture from a dead one. That was answerable, and the answer costs a fact. `menu.slot` resolves the **same ladder the handlers walk** — the selection, else the row the Cards list's cursor stands on, else the first responder — so an item is live exactly when its chord would act. The two inputs that move without a deck mutation, the selection store and the cursor, each push a menu-state flush; a fact that went stale on either would dim a live item, and a dimmed item's key equivalent is swallowed by AppKit before the web view sees it, which would take the chord down with it.

That last sentence is the whole cost of a promotion and it applies to this family too: ⌃⌘/ and the ⌃⌘ arrows now leave the JS funnel and are claimed globally by the menu bar, above every surface — including a text editor's caret. `disabledChord: "keep"`, as the Go to Slot row does: nothing else in the funnel wants these chords, so there is nothing for a detach to hand them back to.

**Refusal is visible.** ⌃⌘/ on a slot holding one card has nothing to divide, and a member already at the end it was sent to has nowhere to go; both flash the pane's border rather than returning quietly. A chord that does nothing and says nothing cannot be told from a chord that never arrived.

**The slot family lives in View, not Window** — Split or Stack Slot, the four Move Card rows and the equalize pair, in one section between the card postures and the sidebar verbs, because a slot's arrangement is neither one card nor a rail, and View is where how the content is shown is decided. ⌃⌘E resolves the same ladder ⌃⌘/ does and is gated on `menu.slot.canEqualize` — a split slot with two members standing, the terms the stack badge offers *Equalize Heights* on. ⌥⇧⌘E names no card, so it takes no selection gate: it is live whenever any slot on the deck is split two deep, and it writes every one of them in a single commit. Rails are not slots and take no part; Resize Sidebars to Fit is theirs.

## The sidebar verbs

Two verbs address the rails **as rails** rather than a card standing on one: one takes both of the deck's edges away and puts them back, and one resizes what is left standing on them. A rail is always divided and its sashes are the hand's ([D183]), so the resize happens on request and nothing else touches a sash.

| Command | Chord | Derivation |
|---|---|---|
| `toggle-sidebars` | **⌃⌘S** | Tug tier: a rail is layout vocabulary, the ⌃⌘←/→ pair's own tier — that pair addresses one side and this addresses both. S for *Sidebars*, an initial, on the letter Split or Stack Slot vacated for ⌃⌘/. |
| `resize-sidebars-to-fit` | **⌥⇧⌘S** | A grant with a reading rather than a derivation ("A chord has to be typable"): the key is the constant — every sidebar verb is on S — and the set is the one the machine and the hand both leave free. ⌃⇧⌘S is where the algebra puts it; the hand would not form it. |

**The resize took three seats before this one, and none of them worked.** It held **⌃⌥⌘R** — a grant with a reading, R for *Resize*, because ⌃⌘R is the Arcs card and no variant of it — then **⌃⌥⌘S**, when Hide Sidebars taking ⌃⌘S gave the ⌃⌥⌘ tier a base for it to be the advanced form of, then **⌃⇧⌘S**, the counterpart reading, which is the truest one the algebra offers: hiding a rail and fitting one are opposite things to do with the same object rather than one taken a step further. The first two were eaten by Keyboard Maestro and never reached Tug at all; the third arrived and went unpressed, because ⌃⇧⌘ on the left of the board is not a shape this user's hand makes. What survives all three is the **key** — S, with ⌃⌘S — and ⌥⇧⌘ is what the machine and the hand leave. See the two sections above: one about keys claimed from outside, one about shapes the hand declines.

**Two states, not the pair's three.** ⌃⌘←/→ is a summons: it brings a side back *and* takes the keyboard to it, and hides only the side already holding the keyboard. ⌃⌘S is about room to read in, so it hides whatever is standing and shows what the last hide took away, moving no focus in either direction. Showing puts back **only what a hide recorded** — a side with no such memory is left alone, because opening its default member would mint a rail the gesture never took away; with no side remembering anything, the press means "open what each side would open".

**Both promoted to the View menu**, standing together above the sidebar-card rows, and the promotion is total under R6: the items preempt every scoped binding on ⌃⌘S and ⌥⇧⌘S, which is intended, because the rails are the deck's own geometry and no focused surface should be able to decline a verb about them. Both ungated — the toggle always has one of its two directions to go, and a rail with two members always has a division to write while one with fewer has nothing to divide either way. Each item is constructed with an **empty** key equivalent, so `applyCommandChords` writes the chord from the registry and both stay rebindable end to end. The toggle's row is titled by its gate — *Hide Sidebars* with a rail standing, *Show Sidebars* without — so it never names a verb it cannot perform.
