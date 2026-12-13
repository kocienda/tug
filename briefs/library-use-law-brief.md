<!-- tug-brief: 230676ba -->
# Library use law

**Purpose:** The laws say how a component is built and say nothing of the two moments that decide whether the library stays whole: when feature code needs something drawn, and when something new wants to become a component. This arc writes that law and gives each of its clauses a check.

---

## Purpose {#purpose}

The user: "I want to lay in a new tuglaw that specifies how we write new code and how we must use the existing components when we have a suitable use for them", and "I especially want to create rules for how we add new components when the opportunity arises... to ensure that new code conforms with the models and conventions that we have established."

The findings and shared rulings are in `briefs/component-library-baseline-brief.md`; labels below prefixed *baseline* are that brief's.

---

## Evidence {#evidence}

**[F01] Two laws touch this and neither covers it.** [L19] says every component follows the authoring guide, which governs a component once someone is writing one. [L20] says a composing component never overrides a composed child's tokens, which is stated of components and not of feature stylesheets. No law says feature code must compose a primitive that fits. **(verified by reading `tuglaws/tuglaws.md`)**

**[F02] The way in is one sentence.** `tugdeck/src/spikes/README.md` says of a spike that settles: "Component work moves to `components/tugways/`, durable findings move to `tuglaws/`, and the spike file is deleted." It does not say which tier, what name, which props, what must exist before it lands, or who decides it has settled. The guide's closing checklist covers the building and not the entry. **(verified by reading both)**

**[F03] The checker already has the mechanisms a new rule needs.** A counting ratchet per file and rule, an allowlist whose entries carry a count and a reason and may only fall, a gallery rule that every primitive is shown by exactly one page (G01), and a tier rule that reads imports. **(verified by reading `tugdeck/scripts/component-conformance.ts` and the enforcement brief's resolutions)**

**[F04] The consumer side is unheld today.** Baseline [F04], [F05] and [F07]: raw controls in feature code, about 180 selectors of true reach, and up to 103 assignments of a library token from outside.

**[F05] A project's laws are declared, and that is how an arc learns of them.** `.tugtool/config.toml` lists the laws a plan is cross-checked against under `[tugtool.arc]`, and `tugtool arc config` reports the list. A law that is not on it is not read by the arc stages. **(as the project's instructions state; the list itself was not read in this conversation)**

---

## Decisions {#decisions}

**[B01] The law is L43, with its long form in `tuglaws/library-use.md`.** Baseline [B03]. It takes a row in `tuglaws/INDEX.md` and is added to the declared laws of [F05].

**[B02] Clause one: search first.** A need a primitive answers is met by composing that primitive. A hand-made copy of something the library draws, whether a raw control, a row, a state line or an observer the library wraps, is a defect in the code that holds it. The census snapshot is what a search reads.

**[B03] Clause two: a gap is closed in the primitive, never around it.** When a primitive nearly fits, the primitive changes. The new prop takes its spelling from the vocabulary table, and a new axis adds its row to the table in the same change. Feature code does not restyle a primitive's inside and does not assign a library token that is not a sanctioned knob.

**[B04] Clause three: a consumer may seat a library root.** Baseline [B04]. The law states the placement rule and names the census tool's property list as its definition, so the rule and the count cannot drift apart.

**[B05] Clause four: nothing fits, so spike.** A new shape is explored in a spike, built from primitives, with no name and no API promised. The spike stays until the user confirms the design; nothing graduates on a session's own judgment.

**[B06] Clause five: graduation is the one way in, and it has a checklist.** A component enters the library only with all of these:
- its tier, by the guide's existing store test;
- its name, and props spelled from the vocabulary table;
- its usage model matched to a named sibling already in the library, so a similar task is asked for the same way;
- a gallery page;
- a test that mounts it;
- no allowlist entry of its own.
The findings a spike produced go to the laws, and the spike is deleted.

**[B07] A new primitive is born clean, and the checker refuses one that is not.** A primitive file that did not exist at the baseline may not appear on the allowlist under any rule. The existing entries are debts of the old library; a new one is a choice, and the law does not allow it.

**[B08] Three counting ratchets hold the consumer side.** Raw controls in feature code, true reach, and outside assignment of an unsanctioned library token, each recorded per file with a count that may only fall, by the mechanism of [F03]. The starting counts are whatever the census tool reports for the tree on the day; placement is not counted.

**[B09] The sanctioned knobs are ruled here.** Of the library tokens assigned from outside (baseline [F07]), each is ruled a knob the library offers on purpose, and so documented in its owner's docblock, or an override that is counted. `--tugx-line-box` and the `--tugx-block-*` utilities are knobs already by the guide's own text.

**[B10] Every clause names its check, or says plainly that it is reviewed.** Search-first is held by the raw-control ratchet and otherwise by review. The gap clause is held by the reach and token ratchets. Graduation is held by born-clean, G01 and the test requirement. Where a clause has only a reviewer, the law says so, so that nobody takes a green lint for more than it proves.

**[B11] The law cites no spike.** Baseline [B09]. Its worked example is a primitive already in the library that came in from feature code during the refinement run, traced through the checklist as it would be applied now.

**[B12] The spikes README and the guide point at the law.** The README's exit section and the guide's closing checklist each lose their own account of entry and name `tuglaws/library-use.md` as its one home.

**[B13] No component changes in this arc.** It writes the law, the rules and their starting counts. A rule that would fail the tree as it stands begins at the tree's count. Paying a count down is the adoption arc's and the owed stages'.

---

## Open Questions {#open-questions}

- Whether "a test that mounts it" can be checked mechanically. A test file that names the primitive is checkable and proves little; the audit found tests that mounted nothing. The arc should say what the checker can honestly verify and leave the rest to [B10]'s reviewed column.
- How born-clean knows a file is new. A recorded list of the baseline's primitives is simple and has to be kept; the census snapshot may already be that list.

---

## Non-goals {#non-goals}

- **Paying down any count.** [B13].
- **Rules for how a component is built.** `tuglaws/component-authoring.md` and [L19] own that.
- **A rule for the usage models themselves.** They are written in rename stage 6; [B06] only requires a new component to name its sibling.
- **Graduating the emblems, or citing them.** [B11].

---

## Exit {#exit}

**An arc**, `library-use-law`. A likely shape: the knob rulings of [B09], since they fix what the token ratchet counts; the three ratchets and born-clean, each with tests and its starting counts; the law's text, its index row and its declaration; then the README and the guide pointed at it.
