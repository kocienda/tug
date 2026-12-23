/**
 * at1017-bullseye-text-column-wide.test.ts — a card its user set to Wide is
 * never made narrower by bullseye, and neither is its text.
 *
 * The column is the card's own width, so the text stands exactly where it
 * stood, at transcript zoom 1 and at another. `-comfy` is the card whose
 * bullseye has room to spare.
 *
 * @family at1017-bullseye-text-column
 * @covers tugdeck/src/body/bullseye-column.ts
 * @covers tugdeck/src/components/tugways/cards/session-card.css
 */

import { describe, test } from "bun:test";

import { SHOULD_RUN, TEST_TIMEOUT_MS, keepsItsColumn } from "./bullseye-text-column-fixture";

describe.skipIf(!SHOULD_RUN)("at1017 — bullseye leaves a Wide card's text alone", () => {
  test(
    "the same line breaks and the same margins before and in bullseye, at two zooms",
    () => keepsItsColumn("at1017-bullseye-text-column-wide", "wide", [1, 0.9]),
    TEST_TIMEOUT_MS,
  );
});
