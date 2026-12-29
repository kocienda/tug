/**
 * arc-recap-view — the recap of an opened arc (`arc-recap`), drawn: each block
 * a section under its own heading, with where its words are from at the
 * heading's far end.
 *
 * What was said is quoted from the conversation beneath, so its source goes
 * there, to the words in their place, and shows the conversation for now when
 * it is folded away. A question the arc is stopped on is answered in its
 * session, so that one goes to the session.
 *
 * Laws: [L16] pairings declared; [L19] component authoring guide; [L20] the
 *       markdown and the atoms keep their own tokens.
 *
 * @module components/arcs/arc-recap-view
 */

import "./arc-recap-view.css";

import React, { useState } from "react";

import type { RecapBlock, RecapTurn } from "@/components/arcs/arc-recap";
import type { CycleBriefFile } from "@/components/arcs/cycles-card-rows";
import { MarkSection } from "@/components/arcs/mark-section";
import {
  ConversationPictures,
  Prose,
  ProseProject,
  SessionTurnLink,
  turnKey,
  turnName,
  useConversationFold,
} from "@/components/arcs/work-conversation-view";
import { CycleEntryGroup } from "@/components/tugways/cycle-surface/cycle-entry-list";
import { revealWhole } from "@/components/tugways/cycle-surface/cycle-map-reveal";
import type { CycleRead } from "@/components/tugways/cycle-surface/cycle-read";
import { TugAtomRef } from "@/components/tugways/tug-atom-ref";
import { TugPressable } from "@/components/tugways/tug-pressable";
import { shownPicture, type ConversationEntry } from "@/lib/work-conversation";

/** The most pictures a recap shows before it is asked for the rest: the newest, which show the work as it ended. */
const RECAP_PICTURES = 8;

export interface ArcRecapViewProps {
  blocks: readonly RecapBlock[];
  /** The project the arc is of, against which its brief's words are read. */
  projectDir: string;
  /** The cycle, whose tiles the entries it names wear. */
  read: Pick<CycleRead, "tiles">;
}

export function ArcRecapView({ blocks, projectDir, read }: ArcRecapViewProps): React.ReactElement | null {
  if (blocks.length === 0) return null;
  return (
    <ProseProject dir={projectDir}>
      <div className="arc-recap" data-slot="arc-recap">
        {blocks.map((block) => (
          <BlockView key={block.kind} block={block} read={read} />
        ))}
      </div>
    </ProseProject>
  );
}

function BlockView({ block, read }: { block: RecapBlock; read: ArcRecapViewProps["read"] }): React.ReactElement {
  switch (block.kind) {
    case "waiting":
      return (
        <Titled
          kind={block.kind}
          title="Waiting on you"
          from={
            block.from !== undefined ? (
              <SessionTurnLink session={block.from.session} at={block.from.at}>
                Answer in its session
              </SessionTurnLink>
            ) : undefined
          }
        >
          <div className="arc-recap-question">
            <Prose text={block.question} />
          </div>
        </Titled>
      );
    case "wanted":
      return (
        <Titled
          kind={block.kind}
          title="You wanted"
          cut={block.quote.cut}
          from={block.from !== undefined ? <InPlace from={block.from} who="you" /> : "Kept by the sketch"}
        >
          <blockquote className="arc-recap-quote">
            <Prose text={block.quote.text} />
          </blockquote>
        </Titled>
      );
    case "purpose":
      return (
        <Titled kind={block.kind} title="What the brief set out" from="Its Purpose">
          <Prose text={block.purpose.text} />
        </Titled>
      );
    case "last":
      return (
        <Titled
          kind={block.kind}
          title={block.ended ? "How it ended" : "Last said"}
          cut={block.quote.cut}
          from={<InPlace from={block.from} who="model" />}
        >
          <Prose text={block.quote.text} />
        </Titled>
      );
    case "pictures":
      return <PicturesBlock block={block} />;
    case "next":
      return (
        <Titled kind={block.kind} title="Next">
          {block.groups.map(({ heading, entries }) => (
            <CycleEntryGroup
              key={heading}
              heading={heading}
              read={read}
              entries={entries}
              trailing={(n) => entries.find((entry) => entry.n === n)?.said}
            />
          ))}
        </Titled>
      );
    case "promised":
      return (
        <Titled
          kind={block.kind}
          title="Why it was promised"
          from={
            <>
              The Purpose of <BriefAtom brief={block.purpose.brief} />
            </>
          }
        >
          <Prose text={block.purpose.text} />
        </Titled>
      );
  }
}

/** A block, with where its words are from, and that there are more of them there. */
function Titled({
  kind,
  title,
  cut = false,
  from,
  children,
}: {
  kind: RecapBlock["kind"];
  title: string;
  cut?: boolean;
  from?: React.ReactNode;
  children: React.ReactNode;
}): React.ReactElement {
  const source =
    from !== undefined ? (
      <span data-slot="arc-recap-source">
        {cut ? "Excerpt · " : null}
        {from}
      </span>
    ) : undefined;
  return (
    <MarkSection title={title} from={source} data-slot="arc-recap-block" data-block={kind}>
      {children}
    </MarkSection>
  );
}

/** A press that scrolls to the words where they stand in the conversation beneath: the user's first in that turn, or the model's last. */
function InPlace({ from, who }: { from: RecapTurn; who: ConversationEntry["who"] }): React.ReactElement | null {
  const { show } = useConversationFold();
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
      onClick={(e) => {
        const el = e.currentTarget;
        show(() => reveal(el));
      }}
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
  const some = pictures.length > RECAP_PICTURES && !all;
  return (
    <Titled
      kind={block.kind}
      title={`To look at · ${pictures.length}`}
      from={
        some ? (
          <>
            {`The last ${RECAP_PICTURES} · `}
            <TugPressable variant="link" className="cycles-card-mark-link" data-slot="arc-recap-all-pictures" onClick={() => setAll(true)}>
              {`Show all ${pictures.length}`}
            </TugPressable>
          </>
        ) : undefined
      }
    >
      <ConversationPictures pictures={some ? pictures.slice(-RECAP_PICTURES) : pictures} />
    </Titled>
  );
}

/** A brief, as its file's atom. One no longer on disk is named, and opens nothing. */
export function BriefAtom({ brief }: { brief: CycleBriefFile }): React.ReactElement {
  if (!("path" in brief)) return <span className="cycles-card-mark-words cycles-card-mark-quiet">{brief.name}</span>;
  return <TugAtomRef entity={{ kind: "file", path: brief.path }} ellipsis="label" />;
}
