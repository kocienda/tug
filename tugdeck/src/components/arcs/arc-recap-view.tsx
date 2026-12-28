/**
 * arc-recap-view — the recap of an opened arc (`arc-recap`), drawn: each block
 * under its own heading, which says where its words are from.
 *
 * What was said is quoted from the conversation beneath, so its source goes
 * there, to the words in their place. A question the arc is stopped on is
 * answered in its session, so that one goes to the session.
 *
 * Laws: [L16] pairings declared; [L19] component authoring guide; [L20] the
 *       markdown and the atoms keep their own tokens.
 *
 * @module components/arcs/arc-recap-view
 */

import "./arc-recap-view.css";

import React, { useState } from "react";

import type { RecapBlock, RecapPurpose, RecapTurn } from "@/components/arcs/arc-recap";
import type { CycleBriefFile } from "@/components/arcs/cycles-card-rows";
import { ConversationPictures, Prose, ProseProject, SessionTurnLink, turnKey, turnName } from "@/components/arcs/work-conversation-view";
import { revealWhole } from "@/components/tugways/cycle-surface/cycle-map-reveal";
import { TugAtomRef } from "@/components/tugways/tug-atom-ref";
import { TugPressable } from "@/components/tugways/tug-pressable";
import { shownPicture, type ConversationEntry } from "@/lib/work-conversation";

/** The most pictures a recap shows before it is asked for the rest: the newest, which show the work as it ended. */
const RECAP_PICTURES = 8;

export interface ArcRecapViewProps {
  blocks: readonly RecapBlock[];
  /** The project the arc is of, against which its brief's words are read. */
  projectDir: string;
  /** Open another mark of this cycle, by its key. */
  onMark: (key: string, beside: boolean) => void;
}

export function ArcRecapView({ blocks, projectDir, onMark }: ArcRecapViewProps): React.ReactElement | null {
  if (blocks.length === 0) return null;
  return (
    <ProseProject dir={projectDir}>
      <div className="arc-recap" data-slot="arc-recap">
        {blocks.map((block) => (
          <BlockView key={block.kind} block={block} onMark={onMark} />
        ))}
      </div>
    </ProseProject>
  );
}

function BlockView({ block, onMark }: { block: RecapBlock; onMark: ArcRecapViewProps["onMark"] }): React.ReactElement {
  switch (block.kind) {
    case "waiting":
      return (
        <Titled kind={block.kind} title="Waiting on you">
          <div className="arc-recap-question">
            <Prose text={block.question} />
          </div>
          {block.from !== undefined ? (
            <SessionTurnLink session={block.from.session} at={block.from.at}>
              Answer in its session
            </SessionTurnLink>
          ) : null}
        </Titled>
      );
    case "wanted":
      return (
        <Titled kind={block.kind} title="You wanted">
          {block.said !== undefined ? (
            <>
              <blockquote className="arc-recap-quote">
                <Prose text={block.said.quote.text} />
              </blockquote>
              <Source cut={block.said.quote.cut}>
                {block.said.from !== undefined ? <InPlace from={block.said.from} who="you" /> : "Kept by the sketch"}
              </Source>
            </>
          ) : null}
          {block.purpose !== undefined ? <Purpose purpose={block.purpose} /> : null}
        </Titled>
      );
    case "last":
      return (
        <Titled kind={block.kind} title={block.ended ? "How it ended" : "Last said"}>
          <Prose text={block.quote.text} />
          <Source cut={block.quote.cut}>
            <InPlace from={block.from} who="model" />
          </Source>
        </Titled>
      );
    case "pictures":
      return <PicturesBlock block={block} />;
    case "next":
      return (
        <Titled kind={block.kind} title={block.waiting ? "Next · waiting on this" : "Next · ready to start"}>
          {block.entries.map((entry) => (
            <TugPressable
              key={entry.key}
              variant="link"
              className="cycles-card-mark-link"
              data-slot="arc-recap-next"
              data-to={entry.key}
              onClick={(e) => onMark(entry.key, e.shiftKey)}
            >
              {entry.text}
            </TugPressable>
          ))}
        </Titled>
      );
    case "promised":
      return (
        <Titled kind={block.kind} title="Why it was promised">
          <Purpose purpose={block.purpose} />
        </Titled>
      );
  }
}

/** What a brief says it is for, and which brief says it. */
function Purpose({ purpose }: { purpose: RecapPurpose }): React.ReactElement {
  return (
    <>
      <Prose text={purpose.text} />
      <Source>
        The Purpose of <BriefAtom brief={purpose.brief} />
      </Source>
    </>
  );
}

function Titled({ kind, title, children }: { kind: RecapBlock["kind"]; title: string; children: React.ReactNode }): React.ReactElement {
  return (
    <div className="arc-recap-block" data-slot="arc-recap-block" data-block={kind}>
      <div className="arc-recap-title">{title}</div>
      {children}
    </div>
  );
}

/** Where a block's words are from, and that there are more of them there. */
function Source({ cut = false, children }: { cut?: boolean; children: React.ReactNode }): React.ReactElement {
  return (
    <div className="arc-recap-source" data-slot="arc-recap-source">
      {cut ? "Excerpt · " : null}
      {children}
    </div>
  );
}

/** A press that scrolls to the words where they stand in the conversation beneath: the user's first in that turn, or the model's last. */
function InPlace({ from, who }: { from: RecapTurn; who: ConversationEntry["who"] }): React.ReactElement | null {
  const { session, turn } = from;
  if (turn === undefined) return null;
  const reveal = (el: Element): void => {
    const rows = el
      .closest('[data-slot="cycles-card-opened"]')
      ?.querySelectorAll<HTMLElement>(`[data-turn="${CSS.escape(turnKey(session, turn))}"][data-who="${who}"]`);
    if (rows === undefined || rows.length === 0) return;
    if (who === "you") {
      revealWhole(rows[0]);
      return;
    }
    const passages = [...rows].flatMap((row) => [...row.querySelectorAll<HTMLElement>("[data-passage]")]);
    revealWhole(passages.pop() ?? rows[rows.length - 1]);
  };
  return (
    <TugPressable
      variant="link"
      className="cycles-card-mark-link"
      data-slot="arc-recap-in-place"
      onClick={(e) => reveal(e.currentTarget)}
    >
      {`${turnName(who, turn)} below`}
    </TugPressable>
  );
}

function PicturesBlock({ block }: { block: Extract<RecapBlock, { kind: "pictures" }> }): React.ReactElement {
  const [all, setAll] = useState(false);
  const pictures = block.pictures.flatMap(({ picture, from }) =>
    from.turn !== undefined ? [shownPicture(picture, from.session, from.turn)] : [],
  );
  const rest = pictures.length - RECAP_PICTURES;
  return (
    <Titled kind={block.kind} title={`To look at · ${pictures.length}`}>
      <ConversationPictures pictures={all ? pictures : pictures.slice(-RECAP_PICTURES)} />
      {rest > 0 && !all ? (
        <Source>
          {`The last ${RECAP_PICTURES} · `}
          <TugPressable variant="link" className="cycles-card-mark-link" data-slot="arc-recap-all-pictures" onClick={() => setAll(true)}>
            {`Show all ${pictures.length}`}
          </TugPressable>
        </Source>
      ) : null}
    </Titled>
  );
}

/** A brief, as its file's atom. One no longer on disk is named, and opens nothing. */
export function BriefAtom({ brief }: { brief: CycleBriefFile }): React.ReactElement {
  if (!("path" in brief)) return <span className="cycles-card-mark-words cycles-card-mark-quiet">{brief.name}</span>;
  return <TugAtomRef entity={{ kind: "file", path: brief.path }} ellipsis="label" />;
}
