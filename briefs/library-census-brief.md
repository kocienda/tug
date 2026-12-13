<!-- tug-brief: 36a3a309 -->
# Library census

**Purpose:** The component library is called a baseline, but the baseline is in nobody's hands: its public surface is spread over 95 files, and the counts this work is steered by came from one-off scripts. This arc makes the baseline a checked-in file and the counts a tool.

---

## Purpose {#purpose}

The user wants to "set the current point as a baseline for further revision, expansion and development", and to "understand where we are today" on the feature CSS that names library classes. Both need an instrument. The findings and shared rulings are in `briefs/component-library-baseline-brief.md`; labels below prefixed *baseline* are that brief's.

---

## Evidence {#evidence}

**[F01] The numbers in the baseline brief came from throwaway scripts.** The prop census (baseline [F02]), the reach count (baseline [F05]) and the token count (baseline [F07]) were each a Python script typed into one session and not kept. Nobody can run them again. **(verified: they exist only in that session's transcript)**

**[F02] A first reach count was wrong by a factor of four.** A grep for `.tug-` in feature CSS gave 1,020 lines; matching only classes a library stylesheet defines gave 246. The difference was features whose own classes wear the prefix. A count is only worth holding a ratchet to when its method is written down and tested. **(verified, both counts run in the session)**

**[F03] The sorting of the 246 was done by reading.** Not reach, placement and true reach (baseline [F05], [B04]) were told apart by a person reading each selector. A rough mechanical test exists: a selector whose last compound carries no library class only uses the library class as an ancestor (35 of 246), and a selector whose last compound is a library root class joined to the consumer's own class is the placement shape. Whether the declarations are placement properties is the other half of the test. **(the 35 by script; the rest by reading)**

**[F04] The component checker is the natural home.** `tugdeck/scripts/component-conformance.ts` already parses each primitive's props interface for its vocabulary rules and runs from `tugdeck/scripts/audit-components.ts` in the lint lane, with its own test suite. **(verified by reading the rule list and `tugdeck/package.json`)**

---

## Decisions {#decisions}

**[B01] The library's public surface is one generated, checked-in file.** For each primitive it lists the exported props with their types, the handle and delegate types, the `data-slot`, and the tier. The lint lane fails when the file is stale. From then on any change to the library's surface, in any arc, is a diff of that file that a reviewer reads, and a session looking for a primitive that fits has one place to read.

**[B02] The census is a mode of the existing checker, not a second tool.** It reuses the checker's parsing, and its tests sit beside the checker's. The baseline brief's prop families ([F02] there) are reproducible from it: a report of every prop name with the components that take it.

**[B03] The reach report gives three numbers and the true reach by target.** Not reach (a class with the `tug-` prefix that no library stylesheet defines, or that the file's own feature defines), placement, and true reach, each per file and in total. Sorting by want stays a person's reading; the tool sorts by target primitive and by file, which is what a want is found from.

**[B04] Placement is decided by a written property list.** A selector is placement when its last compound is a library root joined to or directly under the consumer's own class and every declaration is on the list: the flex-item, grid-item, margin, outer-size and order properties. Anything else is true reach. The list lives in the tool and is stated in the report, so the law arc can cite it and a later stage can argue with it.

**[B05] The token report tells a feature's own token from a library one.** It lists each library-defined `--tugx-*` token assigned in feature CSS with its sites. Which of them are sanctioned knobs is ruled in the law arc; this arc only makes the list.

**[B06] This arc changes no component and holds no ratchet.** It reports. The numbers it prints for the tree as it stands are recorded in the arc, and where they differ from the baseline brief's hand counts the difference is explained there, not smoothed over. The ratchets are the law arc's.

---

## Open Questions {#open-questions}

- Whether the snapshot is one file or one per primitive. One file gives a single diff to read; per-primitive files keep unrelated arcs from conflicting on it. The arc should pick by how the snapshot reads in a join with two arcs open.
- How much type detail the snapshot keeps. A prop's full type text makes every refactor of a union a diff; the prop's name and whether it is optional may be too little to catch a changed meaning.

---

## Non-goals {#non-goals}

- **Fixing anything the census finds.** The adoption arc and the owed stages do that.
- **A census of feature code's props.** Features are not the library's surface.
- **Sorting reach by want mechanically.** A want is a design reading ([B03]).

---

## Exit {#exit}

**An arc**, `library-census`. A likely shape: the snapshot generator and its staleness check, with tests; the prop-name report; the reach classifier with its property list and tests built from real selectors of each of the three kinds; the token report; then the first recorded numbers, set beside the baseline brief's.
