<!-- tug-brief: bd131c00 -->
# Retire the hand ports in `tug-site`'s `tug-ui/`

**Purpose:** The site holds hand-written copies of app components. Once the real components mount on the site, the copies are a second implementation to keep in step, so remove them.

The shared findings and decisions are in `library-showcase-brief.md` in the tug checkout, cited here as "direction".

---

## Purpose {#purpose}

The user, on the hand ports: "Don't understand the issue here if we have code that we can retire. We should do so."

---

## Evidence {#evidence}

**[F01] `src/components/tug-ui/` holds 14 Astro files**: `ArcFlow`, `ArcTrack`, `Button`, `ButtonDemo`, `ChoiceGroup`, `ChoiceGroupDemo`, `CommitAtom`, `ComponentPanel`, `ConfirmDemo`, `Indicators`, `PulseDot`, `SessionAtom`, `Sparkline` and `Wave`. **(verified, listed at `02e09cd`)**

**[F02] At least one is a declared port.** `Button.astro` opens "the app's TugPushButton, ported", re-states its emphases, roles and sizes as its own types, and styles itself from the site's theme table. **(verified, read; the other thirteen were not read)**

**[F03] Where each is used was not checked.** Which pages mount which port, and which ports have a real primitive that runs on the web, are both unknown here. **(not verified)**

---

## Decisions {#decisions}

**[B01] A port is retired where the real component can stand in for it**: its original is a library primitive, that primitive is in the exported bundle, and it runs on the web. Each page that used the port mounts the real component in its place, and the port's file is deleted.

**[B02] A file with no library original stays.** Some of the fourteen may be the site's own drawings and not ports. The arc sorts all fourteen first and reports the sort; only ports are in scope.

**[B03] A port whose original is not yet exported stays until it is**, and the arc names it. The showcase exports five primitives at first, so this arc may retire few; what it leaves is listed, so the remaining-pages work can finish the job.

**[B04] A page must look and behave as it did, or better.** A real component that cannot do what a port's demo did on a page (a scripted state change, say) is a reason to leave that port and say why, not to drop the demo.

**[B05] The site's own theme table goes only if nothing still reads it.** It is not removed to make the retirement look complete.

---

## Open Questions {#open-questions}

- **Whether to wait for more exports.** If the sort in [B02] shows most ports' originals are outside the pilot five, the user may prefer to run this arc after the remaining pages are exported. The sort is cheap and comes first, so the choice can be made on it.

---

## Non-goals {#non-goals}

- **Porting anything new by hand.**
- **Redesigning the pages that used the ports.**

---

## Exit {#exit}

**An arc, `tug-ui-retire`**, in the `tug-site` checkout, which waits on `showcase-site-pages`. A first shape:

1. Sort the fourteen files: port with a web-ready original, port without one yet, or the site's own.
2. For each of the first kind, replace its uses with the real component and delete it.
3. Check each changed page against how it looked before.
4. Report what was retired and what is left, with the reason for each.
