/**
 * at1017-bullseye-text-column-comfy.test.ts — a Comfy Session card with a very
 * wide image grows to Wide in bullseye and not one line of its text breaks
 * anywhere new.
 *
 * The text keeps the column the Comfy card gave it, centered on the wider
 * card with equal margins, at transcript zoom 1 and at another, while its
 * markdown blocks span the card. Leaving puts back the width, the margins and
 * the lines, and choosing Wide while bullseye is held ends it and gives the
 * text the whole card. `-wide` is the same card where the column is the whole card.
 *
 * @family at1017-bullseye-text-column
 * @covers tugdeck/src/body/bullseye-column.ts
 * @covers tugdeck/src/body/body-chrome-frame.tsx
 * @covers tugdeck/src/lib/pane-chrome-projection.ts
 * @covers tugdeck/src/components/tugways/cards/session-card.css
 * @covers tugdeck/src/components/tugways/tug-transcript-entry.css
 */

import { describe, test } from "bun:test";

import { SHOULD_RUN, TEST_TIMEOUT_MS, keepsItsColumn } from "./bullseye-text-column-fixture";

describe.skipIf(!SHOULD_RUN)("at1017 — bullseye widens a Comfy card and not its text", () => {
  test(
    "the same line breaks before and in bullseye, on equal margins, at two zooms",
    () => keepsItsColumn("at1017-bullseye-text-column-comfy", "comfy", [1, 1.25]),
    TEST_TIMEOUT_MS,
  );
});
