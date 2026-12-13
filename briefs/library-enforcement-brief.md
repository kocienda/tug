<!-- tug-brief: 9a8022c4 -->
# Library enforcement

**Purpose:** The component checker passes a library that does not follow its own guide. Its root-order rule misses roles and state attributes, its tier rule is a list of names, and its allowlist more than doubled during the refinement run. This arc makes the rules check what the guide says, and pays down what the allowlist hides.

---

## Purpose {#purpose}

The refinement run was meant to leave a library that stays in shape by rule. The audit found the rules verify presence more than conformance (`briefs/component-library-audit-brief.md` [F07], [F08], [F09]). Left alone, the library drifts again. Findings and shared rulings are in that brief.

---

## Evidence {#evidence}

The audit brief's [F07], [F08] and [F09] are this arc's evidence. Beyond them:

**[F01] The checker is tested and in the lint lane.** `tugdeck/scripts/component-conformance.ts` runs through `tugdeck/scripts/audit-components.ts` from `scripts/lint-checks.sh:48`, with a 95-test suite that covers the ratchet in both directions; a stale allowlist entry fails. This arc extends a working tool. **(reported)**

**[F02] Allowlist sizes at `2149b96ec`.** T01 12, T02 4, V02 9, L11 5, C01 2, C02 5, C03 5, C04 7, C05 7, C06 8, C07 6, C08 2, V01 4; V03, D02 and G01 are empty. Before the run: T01 23, T02 3, L11 6. **(verified, from `tugdeck/scripts/component-conformance-allowlist.json`)**

**[F03] Feature directories live inside the library directory.** `components/tugways/` holds `cards/`, `chrome/`, `blocks/`, `body-kinds/` and `cycle-surface/` beside the primitives, and no rule reads them. **(verified by listing)**

---

## Decisions {#decisions}

**[B01] The root-order rule sees everything the guide orders.** It fails a primitive that writes `role`, any `aria-*`, or a state-reporting `data-*` before `{...rest}` on its root. The 45 primitives of audit [F07] are fixed in this arc, not allowlisted: the fix is moving lines, and a caller that was relying on overriding one is a finding to report.

**[B02] The tier rule reads imports, not names.** A top-level library module, whatever its name, may not import from `cards/`, `chrome/`, `blocks/`, `body-kinds/`, `cycle-surface/`, `components/chrome/` or a store module. The four modules of audit [F08] that do (`chart-ref-report.tsx`, `chart-report-row-registry.ts`, `session-citation-portals.tsx`, `entity-tips.tsx`) move beside their consumers, as the boundary brief listed them. The hard-coded infrastructure list goes.

**[B03] A primitive that must reach a feature or a store says so on an allowlist with a reason.** `tug-find-bar.tsx`, `tug-pane-banner.tsx`, `tug-sheet/sheet-content.tsx` and `tug-text-card-editor.tsx` are the known cases. Each is either fixed by inverting the dependency (the feature passes in what the primitive needs) or recorded. The rule also covers `use-*` hooks and `hooks/`, which T02 does not read today.

**[B04] A split directory has one door.** Code outside `tug-list-view/`, `tug-sheet/` and `tug-text-editor/` imports the entry file only. The Overview's direct imports of list-view parts are the known breach: the parts it needs are re-exported from the entry, since [L36] says both surfaces share one window implementation on purpose.

**[B05] The ratchet counts.** Each allowlist entry records how many violations it covers, and the check fails when a file's count rises as well as when an entry is no longer needed.

**[B06] Structure rules check position, not presence.** C03 to C07 pass only when the token is where the guide puts it: `data-slot` on the root, the props interface extending the native props, the docblock at the head of the module. C07's "docblock contains `[L19]`" goes, since it proves nothing.

**[B07] The seven primitives promoted as they stood are brought to conformance.** Their 44 entries (audit [F09]) are paid down here. An entry that survives names the reason it cannot be fixed, and the three entries citing landed arcs are fixed or re-reasoned.

**[B08] No behaviour changes.** Moving an attribute after the spread changes nothing unless a caller overrode it; each such caller is listed in the arc's record and ruled on. Moving a module changes imports only.

---

## Open Questions {#open-questions}

- Whether any call site passes `role`, an `aria-*` or a state `data-*` to one of the 45 primitives and relies on winning. A grep per primitive settles it during the arc; a caller that does is either a bug or a missing prop.
- Whether the feature directories of [F03] should leave `components/tugways/` altogether. That is a large move with wide `@covers` churn; this arc holds the boundary by rule where they sit, and the move stays open for the user.

---

## Non-goals {#non-goals}

- **Rules for `@tug-pairings`, `@selector` or [L20] token scope.** The token audit owns those; this arc is the component checker.
- **A rule against feature CSS naming a library class.** Audit [B05] left the selector reach out of this run; a rule with 223 exceptions on day one is an allowlist, not a rule.
- **Vocabulary renames.** The cleanup arc makes them; this arc only makes sure a rule would see them.

---

## Exit {#exit}

**An arc**, `library-enforcement`. A likely shape: the root-order rule with its tests, then the 45 fixes; the import-reading tier rule, then the four moves and the primitive cases of [B03]; the split-directory door; the counting ratchet; the positional structure rules; then the seven promoted primitives. Each rule lands with the fixes it demands, so the lint lane is green at every step.
