<!-- tug-brief: bb665a30 -->
# Retire the `vids` drivers from the harness

**Purpose:** Once `vids` films every shot through Liven, Tug still carries eleven video drivers in its test tree that nothing runs. They should go.

---

## Purpose {#purpose}

Tug's app-test tree holds a `video/` folder of drivers written for `vids`, from before `vids` kept its own. The direction brief, `briefs/filming-direction-brief.md`, moves the filming of Tug to Liven. What is left in Tug is test code that is no test, kept alive by nothing.

---

## Evidence {#evidence}

**[F01] `tests/app-test/video/` holds eleven `vd-*.test.ts` drivers.** They import `site-clips/_site-clips.ts` and run only when `TUGAPP_APP_TEST=1`, `TUG_SITE_CLIPS_OUT` and `TUG_SITE_CLIPS_MODE` are all set. **(verified)**

**[F02] Their docblocks name tools that no longer exist.** `vd-canvas` names `tools/shot.py` and `tools/assemble.py`; the tool is `vid shot`, and `vids` runs its own copies under `drivers/` in its checkout. **(verified)**

**[F03] The helper and the burst verb have other users and stay.** About 35 `sc-*.test.ts` drivers under `tests/app-test/site-clips/` film the Tug site's clips through `_site-clips.ts`, and ordinary tests use `captureBurst` and `captureWindow` (`at0817-stage-cut-judge.test.ts`, `at0818-stage-skeletons.test.ts`, `at0863-stale-card-cut-picture.test.ts`, the `readings/` files, `body-grounding/` rows). **(verified)**

**[F04] `vids` reaches the helper through a symlink.** Its drivers import `./tug/site-clips/_site-clips`, where `drivers/tug` links to Tug's `tests/app-test`. That is `vids`' dependency, and `briefs/shoots-brief.md` in `vids` removes it. **(verified)**

---

## Decisions {#decisions}

**[B01] `tests/app-test/video/` is deleted.** The drivers are not tests, `vids` does not run these copies, and after the move nothing films Tug this way for `vids`.

**[B02] `_site-clips.ts`, `captureBurst` and `captureWindow` are left alone.** They serve the site's clips and real tests ([F03]). An earlier draft of this work had them going; reading the tree showed that was wrong.

---

## Open Questions {#open-questions}

None. Whether the site's clips move to Liven is an open question of the direction brief, and it does not change this arc.

---

## Non-goals {#non-goals}

- **Removing clip mode, the subject door, the site-clips helper or any capture verb.** [B02].
- **Moving the site's clips.** Not discussed, and not this arc.
- **Doing this before `vids` has moved.** The copies are dead already, but deleting them first would remove the last working reference while `vids`' own drivers are being rewritten.

---

## Exit {#exit}

**An arc**, opened after `briefs/shoots-brief.md` in `vids` has landed. Its first steps:

- Delete `tests/app-test/video/`, and run `just app-test-covers-check`.
- Remove the folder's mentions from `tuglaws/app-test-harness.md`, `tests/app-test/README.md` and the docblock of `site-clips/_site-clips.ts`.
