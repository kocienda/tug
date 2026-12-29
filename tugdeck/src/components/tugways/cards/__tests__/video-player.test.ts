/**
 * The video player's pure rules: the URL it loads, which asks for the first
 * frame so a paused player shows a picture, and where a seek lands.
 */

import { describe, expect, test } from "bun:test";

import { clipLength, seekTarget, videoUrl } from "../video-player";

describe("videoUrl", () => {
  test("the blob route, versioned, asking for the first frame in a fragment", () => {
    expect(videoUrl("/p/clip.mp4")).toBe(`/api/fs/blob?path=${encodeURIComponent("/p/clip.mp4")}#t=0.001`);
    expect(videoUrl("/p/clip.mp4", "tu-1")).toBe(
      `/api/fs/blob?path=${encodeURIComponent("/p/clip.mp4")}&v=tu-1#t=0.001`,
    );
  });
});

describe("clipLength", () => {
  test("minutes and seconds, and hours once there are any", () => {
    expect(clipLength(83.4)).toBe("1:23");
    expect(clipLength(5)).toBe("0:05");
    expect(clipLength(59.7)).toBe("1:00");
    expect(clipLength(3723)).toBe("1:02:03");
  });

  test("a clip under a second reads as one, and an unknown length as none", () => {
    expect(clipLength(0.2)).toBe("0:01");
    expect(clipLength(Number.NaN)).toBeNull();
    expect(clipLength(Number.POSITIVE_INFINITY)).toBeNull();
    expect(clipLength(0)).toBeNull();
  });
});

describe("seekTarget", () => {
  test("moves by the step, held inside the media", () => {
    expect(seekTarget(10, 5, 60)).toBe(15);
    expect(seekTarget(10, -5, 60)).toBe(5);
    expect(seekTarget(2, -5, 60)).toBe(0);
    expect(seekTarget(58, 5, 60)).toBe(60);
  });

  test("with no duration known yet, only the start bounds it", () => {
    expect(seekTarget(10, 5, Number.NaN)).toBe(15);
    expect(seekTarget(2, -5, Number.NaN)).toBe(0);
  });
});
