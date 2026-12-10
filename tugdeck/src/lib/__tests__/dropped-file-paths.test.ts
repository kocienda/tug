/**
 * dropped-file-paths.test.ts — a dropped file learns the path the host named.
 *
 * WebKit hides a Finder drag's locations from the page, so the host sends
 * them as `onDragFiles` when the drag enters. These assert that a drop's
 * files come back tagged with those paths, matched by name, and that a file
 * the host did not name carries no path. The host also judges each path, and
 * `hostDraggedFiles` answers with the paths and the verdicts, a missing
 * verdict reading as not openable.
 *
 * @covers tugdeck/src/lib/dropped-file-paths.ts
 */

import { describe, expect, test } from "bun:test";

import {
  droppedFilePath,
  droppedFiles,
  hostDraggedFiles,
  installDroppedFilePathsBridge,
} from "../dropped-file-paths";

type Scope = { __tugBridge?: Record<string, (payload?: unknown) => unknown> };

/** A drag's `DataTransfer` as a drop sees it: files, and no URL flavor. */
function transfer(files: File[]): DataTransfer {
  return {
    files: files as unknown as FileList,
    getData: () => "",
  } as unknown as DataTransfer;
}

function hostSends(paths: string[], openable: boolean[] = paths.map(() => true)): void {
  (globalThis as unknown as Scope).__tugBridge!.onDragFiles!({ paths, openable });
}

describe("droppedFiles", () => {
  test("tags each file with the path the host named for it", () => {
    installDroppedFilePathsBridge();
    hostSends(["/Users/me/Desktop/ER Export response as PDF.pdf", "/tmp/notes.txt"]);
    const pdf = new File(["x"], "ER Export response as PDF.pdf");
    const txt = new File(["y"], "notes.txt");
    const files = droppedFiles(transfer([txt, pdf]));
    expect(files).toEqual([txt, pdf]);
    expect(droppedFilePath(pdf)).toBe("/Users/me/Desktop/ER Export response as PDF.pdf");
    expect(droppedFilePath(txt)).toBe("/tmp/notes.txt");
  });

  test("a file the host did not name carries no path", () => {
    installDroppedFilePathsBridge();
    hostSends([]);
    const file = new File(["x"], "report.pdf");
    droppedFiles(transfer([file]));
    expect(droppedFilePath(file)).toBeUndefined();
  });

  test("a stale path for another name names nothing", () => {
    installDroppedFilePathsBridge();
    hostSends(["/Users/me/Desktop/old.pdf"]);
    const file = new File(["x"], "new.pdf");
    droppedFiles(transfer([file]));
    expect(droppedFilePath(file)).toBeUndefined();
  });
});

describe("hostDraggedFiles", () => {
  test("pairs each path with the host's verdict, in the host's order", () => {
    installDroppedFilePathsBridge();
    hostSends(["/tmp/notes.md", "/tmp/Folder", "/tmp/pic.png"], [true, false, true]);
    expect(hostDraggedFiles()).toEqual([
      { path: "/tmp/notes.md", openable: true },
      { path: "/tmp/Folder", openable: false },
      { path: "/tmp/pic.png", openable: true },
    ]);
  });

  test("a path the host sent no verdict for is not openable", () => {
    installDroppedFilePathsBridge();
    hostSends(["/tmp/a.txt", "/tmp/b.txt"], [true]);
    expect(hostDraggedFiles()).toEqual([
      { path: "/tmp/a.txt", openable: true },
      { path: "/tmp/b.txt", openable: false },
    ]);
  });

  test("a drag with no files names none", () => {
    installDroppedFilePathsBridge();
    hostSends([], []);
    expect(hostDraggedFiles()).toEqual([]);
  });
});
