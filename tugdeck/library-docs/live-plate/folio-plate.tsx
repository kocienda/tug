/**
 * FolioPlate — a page drawn in the folio's look around a real component.
 *
 * It draws the plate's frame from its description (`plate.ts`): the paper,
 * the title over the window, the window with its caption and statement
 * under it, the column at the right, and the colophon along the foot. Every
 * word is real text in the folio's faces, so it can be selected, found and
 * read aloud; the voices, inks and measures are the generated
 * `folio-plate.css`, and the layout is `folio-plate-layout.css`.
 *
 * The plate is the showcase's own component, not a tugways primitive: it
 * draws in the folio's fixed inks, and the paper changes by `data-paper`
 * alone. What stands in the window is `plate-window.tsx`'s: a live gallery
 * piece its caller draws through `renderPiece`, with the menu that themes it,
 * or a still. The plate never loads the gallery itself, so one plate can be
 * bundled with one piece and nothing else.
 *
 * **It reflows by its own width**, not the screen's: the article is a size
 * container and its grid is the sheet inside it, so a plate set in a narrow
 * column takes the narrow layout as one on a phone does.
 */

import React from "react";

import "./folio-plate.css";
import "./folio-plate-layout.css";

import { columnKind, columnSpacing, type Plate, type PlateColumnItem } from "./plate";
import { PlateWindowFrame } from "./plate-callouts";
import { PlateThemeMenu, PlateWindowContent } from "./plate-window";

function ColumnItem({ item, spaced }: { item: PlateColumnItem; spaced: boolean }) {
  const className = spaced ? "folio-plate-column-item folio-plate-column-spaced" : "folio-plate-column-item";
  if ("heading" in item) return <h2 className={`${className} folio-voice-heading`}>{item.heading}</h2>;
  if ("legend" in item) return <p className={`${className} folio-voice-legend`}>{item.legend}</p>;
  if ("key" in item) return <p className={`${className} folio-voice-key`}>{item.key}</p>;
  if ("param" in item) return <code className={`${className} folio-voice-param`}>{item.param}</code>;
  return (
    <div className={className}>
      <p className="folio-voice-note-head">{item.notes.head}</p>
      {item.notes.lines.map((line, i) => (
        <p key={i} className="folio-voice-note">
          {line}
        </p>
      ))}
    </div>
  );
}

export interface FolioPlateProps {
  plate: Plate;
  /** Draws what stands in a live window for `page`, the window's gallery page id. */
  renderPiece: (page: string) => React.ReactNode;
}

export function FolioPlate({ plate, renderPiece }: FolioPlateProps) {
  const spacing = columnSpacing(plate.column);
  return (
    <article className="folio-plate" data-paper={plate.paper}>
      <div className="folio-plate-sheet">
        <h1 className="folio-plate-title folio-voice-title">{plate.title}</h1>
        <figure className="folio-plate-figure">
          <div className="folio-plate-window-bar">
            {plate.window.piece ? (
              <PlateThemeMenu />
            ) : (
              <p className="folio-plate-still-line folio-voice-statement">This is a picture; there is no interactive version.</p>
            )}
          </div>
          <PlateWindowFrame callouts={plate.window.callouts}>
            <PlateWindowContent window={plate.window} renderPiece={renderPiece} />
          </PlateWindowFrame>
          <figcaption className="folio-plate-words">
            <span className="folio-plate-caption folio-voice-caption">{plate.window.caption}</span>
            <span className="folio-plate-statement folio-voice-statement">{plate.window.statement}</span>
          </figcaption>
        </figure>
        <aside className="folio-plate-column">
          {plate.column.map((item, i) => (
            <ColumnItem key={`${columnKind(item)}-${i}`} item={item} spaced={spacing[i]} />
          ))}
        </aside>
        <footer className="folio-plate-colophon folio-voice-colophon">{plate.colophon}</footer>
      </div>
    </article>
  );
}
