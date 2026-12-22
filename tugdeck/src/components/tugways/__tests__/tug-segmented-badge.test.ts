/**
 * The segmented badge's one decision: what each segment's second line says,
 * and that every segment is handed to the control with one, so the control
 * draws two lines throughout. That the lines reach the DOM is the app-test's
 * claim (`at1001`); there is no DOM substrate under `bun:test`.
 */

import { describe, expect, test } from "bun:test";

import {
  SEGMENTED_BADGE_NO_DETAIL,
  segmentedBadgeDetail,
  segmentedBadgeItems,
} from "../tug-segmented-badge";

describe("segmentedBadgeDetail", () => {
  test("a known detail is shown as given", () => {
    expect(segmentedBadgeDetail({ value: "a", label: "A", detail: "2.1.311" })).toBe("2.1.311");
  });

  test("nothing known is a dash, never an empty line", () => {
    expect(segmentedBadgeDetail({ value: "a", label: "A" })).toBe(SEGMENTED_BADGE_NO_DETAIL);
    expect(segmentedBadgeDetail({ value: "a", label: "A", detail: "" })).toBe(
      SEGMENTED_BADGE_NO_DETAIL,
    );
  });
});

describe("segmentedBadgeItems", () => {
  const items = segmentedBadgeItems([
    { value: "a", label: "A", detail: "1.0" },
    { value: "b", label: "B", disabled: true, tooltip: "Install B" },
  ]);

  test("every segment carries a detail, so the control draws two lines", () => {
    expect(items.every((item) => item.detail !== undefined)).toBe(true);
  });

  test("value, label, disabled and tooltip pass through", () => {
    expect(items.map(({ value, label, disabled, tooltip }) => ({ value, label, disabled, tooltip }))).toEqual([
      { value: "a", label: "A", disabled: undefined, tooltip: undefined },
      { value: "b", label: "B", disabled: true, tooltip: "Install B" },
    ]);
  });
});
