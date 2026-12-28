/**
 * work-conversation-view — the conversation behind an arc or a sketch, under
 * the mark that opened it: how the work came about, then the work.
 *
 * Each half is one part per line of work, headed by its session. A part is the
 * user's words and the model's prose, whole and in order, in the Session
 * card's own row and its own markdown, charts and diagrams included. A run of
 * tool calls is one quiet count, a stage's prompt a heading, a landing a line.
 * A part that could not be read says why in a line, and any words the sketch
 * kept of it stand there.
 *
 * It is read-only. A command or a prompt somebody was offered can be copied
 * and not run: the card draws an offer bare, and nothing here gives it a
 * session to run in. A turn's number goes to that turn in its real session.
 *
 * Pictures are small where they were shown, asked for as they scroll into
 * view, and open at full size in the app's one preview, which steps through
 * every picture of the conversation.
 *
 * Laws: [L02] the session's standing and the workspace are read through their
 *       hooks; [L16] pairings declared; [L19] component authoring guide;
 *       [L20] the row, the markdown and the atoms keep their own tokens;
 *       [L31] a picture that cannot be read says so.
 *
 * @module components/arcs/work-conversation-view
 */

import "./work-conversation-view.css";

import React, { createContext, useContext, useLayoutEffect, useMemo, useState } from "react";

import { AnnotationScope } from "@/components/tugways/annotation-scope";
import { useAnnotationPortals } from "@/components/tugways/cards/annotation-portals";
import { PREVIEW_KEY_ATTR, previewThumbnailOf } from "@/components/tugways/cards/open-app-preview";
import { SessionCitation } from "@/components/tugways/cards/session-identity";
import { formatTranscriptTimestamp } from "@/components/tugways/cards/transcript-host-helpers";
import { TugArcSigil } from "@/components/tugways/tug-arc-sigil";
import { TugMarkdownBlock } from "@/components/tugways/tug-markdown-block";
import { TugPressable } from "@/components/tugways/tug-pressable";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugStateLine } from "@/components/tugways/tug-state-line";
import { TugTranscriptEntry } from "@/components/tugways/tug-transcript-entry";
import { NO_SLASH_COMMANDS, useAnnotationContextFor } from "@/components/tugways/use-annotation-context";
import { useCardId } from "@/components/tugways/use-card-state-preservation";
import { useCardIdForSession } from "@/lib/card-session-binding-store";
import { acquireWorkspace, getWorkspace, subscribeWorkspaces } from "@/lib/default-workspace-store";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { requestPreview, type PreviewItem } from "@/lib/preview-request";
import { useCitedSession } from "@/lib/session-citation-store";
import { momentOf } from "@/lib/session-moment";
import { performSessionOpenAct, sessionOpenAct } from "@/lib/session-open";
import {
  conversationPictures,
  conversationPictureUrl,
  conversationRows,
  shownPicture,
  stageWords,
  toolCallsWords,
  unreadableWords,
  type ConversationEntry,
  type ConversationPart,
  type ConversationRow,
  type ConversationSubject,
  type ConversationTurn,
  type ShownPicture,
  type WorkConversation,
} from "@/lib/work-conversation";
import type { HeldRead } from "@/lib/work-conversation-store";

// ── What its parts share ─────────────────────────────────────────────────────

interface Shown {
  subject: ConversationSubject;
  /** Every picture of the conversation: what the full-size view steps through. */
  pictures: readonly ShownPicture[];
}

const ShownContext = createContext<Shown | null>(null);

/**
 * Around everything that shows a piece of one conversation, the recap
 * included.
 */
export function WorkConversationScope({
  subject,
  conversation,
  children,
}: {
  subject: ConversationSubject;
  conversation: WorkConversation | undefined;
  children: React.ReactNode;
}): React.ReactElement {
  const shown = useMemo(
    (): Shown => ({ subject, pictures: conversation !== undefined ? conversationPictures(conversation) : [] }),
    [subject, conversation],
  );
  return <ShownContext.Provider value={shown}>{children}</ShownContext.Provider>;
}

/** Finds the paths, commits, sessions and arcs named in the prose beneath it, against the project it was said in. */
export function ProseProject({ dir, children }: { dir: string; children: React.ReactNode }): React.ReactElement {
  useLayoutEffect(() => acquireWorkspace(dir), [dir]);
  const workspace = useSyncExternalStore(subscribeWorkspaces, () => getWorkspace(dir));
  const annotation = useAnnotationContextFor({
    projectDir: workspace?.projectDir ?? dir,
    workspaceKey: workspace?.workspaceKey ?? null,
    sessionId: null,
    cwd: dir,
    isKnownSlashCommand: NO_SLASH_COMMANDS,
  });
  return <AnnotationScope value={annotation}>{children}</AnnotationScope>;
}

/** Words from a message, drawn as the Session card draws them. */
export function Prose({ text }: { text: string }): React.ReactElement {
  // The markdown takes its text once, so other text is another block.
  return <ProseBlock key={text} text={text} />;
}

function ProseBlock({ text }: { text: string }): React.ReactElement {
  const { onAnnotated, portals } = useAnnotationPortals();
  return (
    <div className="work-conversation-prose" data-passage="">
      <TugMarkdownBlock initialText={text} onAnnotated={onAnnotated} />
      {portals}
    </div>
  );
}

/**
 * A press that goes to a turn in its real session: to the card that has it,
 * or to one that resumes it. A session that can be neither leaves the words
 * as words.
 */
export function SessionTurnLink({
  session,
  at,
  children,
}: {
  session: string;
  /** When the turn opened, by which the session finds it. */
  at?: string;
  children: React.ReactNode;
}): React.ReactElement {
  // Subscribed, so the link follows its session's card opening and closing.
  useCitedSession(session);
  useCardIdForSession(session);
  const act = sessionOpenAct(session);
  if (act === null) return <span className="work-conversation-quiet">{children}</span>;
  return (
    <TugPressable
      variant="link"
      className="cycles-card-mark-link"
      data-slot="work-conversation-turn-link"
      onClick={() => performSessionOpenAct(act, at)}
    >
      {children}
    </TugPressable>
  );
}

// ── Pictures ─────────────────────────────────────────────────────────────────

/** One picture's bytes, as the preview takes them, or null when they cannot be had. */
async function pictureBytes(url: string): Promise<string | null> {
  const answer = await fetch(url);
  if (!answer.ok) return null;
  const blob = await answer.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

const pictureTitle = ({ picture, turn }: ShownPicture): string => `Picture from ${turnName(picture.pasted ? "you" : "model", turn)}`;

/** Pictures side by side, small. A press opens one at full size. */
export function ConversationPictures({ pictures }: { pictures: readonly ShownPicture[] }): React.ReactElement | null {
  const shown = useContext(ShownContext);
  const cardId = useCardId();
  if (shown === null) return null;
  const { subject, pictures: all } = shown;
  const open = (picture: ShownPicture, from: Element): void => {
    requestPreview({
      cardId: cardId ?? "",
      items: all.map((one): PreviewItem => ({ key: one.key, title: pictureTitle(one), source: { kind: "image-bytes", atomId: one.key } })),
      startIndex: Math.max(0, all.findIndex((one) => one.key === picture.key)),
      from,
      locate: (index) => {
        const one = all[index];
        return one !== undefined ? previewThumbnailOf(one.key, document) : null;
      },
      bytes: (key) => {
        const one = all.find((each) => each.key === key);
        return one !== undefined ? pictureBytes(conversationPictureUrl(subject, one.session, one.picture.picture)) : null;
      },
    });
  };
  return (
    <div className="work-conversation-pictures" data-slot="work-conversation-pictures">
      {pictures.map((picture) => (
        <Thumbnail
          key={picture.key}
          picture={picture}
          src={conversationPictureUrl(subject, picture.session, picture.picture.picture)}
          onOpen={(from) => open(picture, from)}
        />
      ))}
    </div>
  );
}

function Thumbnail({
  picture,
  src,
  onOpen,
}: {
  picture: ShownPicture;
  src: string;
  onOpen: (from: Element) => void;
}): React.ReactElement {
  const [gone, setGone] = useState(false);
  if (gone) return <span className="work-conversation-picture work-conversation-quiet">Couldn’t read this picture</span>;
  return (
    <TugPressable
      className="work-conversation-picture"
      data-slot="work-conversation-picture"
      {...{ [PREVIEW_KEY_ATTR]: picture.key }}
      aria-label={`Open ${pictureTitle(picture)}`}
      onClick={(e) => onOpen(e.currentTarget)}
    >
      <img src={src} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setGone(true)} />
    </TugPressable>
  );
}

// ── The conversation ─────────────────────────────────────────────────────────

/** A turn as a session's own rows number it: `#u3` for the user's side, `#a3` for the model's. */
export const turnName = (who: ConversationEntry["who"], turn: number): string => `#${who === "you" ? "u" : "a"}${turn}`;

/** What finds a turn's rows in the conversation: the segment that holds it, and its number there. */
export const turnKey = (session: string, turn: number): string => `${session}:${turn}`;

const WHO = {
  you: { participant: "user", identifier: "You" },
  model: { participant: "assistant", identifier: "Code" },
} as const;

/** Both halves, or the one line that says why there are none yet. */
export function WorkConversationView({
  read,
  retry,
  arc,
}: {
  read: HeldRead<WorkConversation>;
  retry: () => void;
  /** The opened arc's name: a stage of any other says whose it is. */
  arc?: string;
}): React.ReactElement | null {
  if (read.status === "reading") return <WorkConversationReading />;
  if (read.status === "failed") {
    return (
      <div className="work-conversation-failed" data-slot="work-conversation-failed">
        <TugStateLine kind="error" align="start">
          The conversation couldn’t be read.
        </TugStateLine>
        <TugPushButton size="xs" emphasis="outlined" onClick={retry}>
          Try Again
        </TugPushButton>
      </div>
    );
  }
  return <Halves conversation={read.value} arc={arc} />;
}

export function WorkConversationReading({ what = "conversation" }: { what?: "conversation" | "brief" }): React.ReactElement {
  return (
    <TugStateLine kind="busy" align="start" data-slot="work-conversation-reading">
      {`Reading the ${what}…`}
    </TugStateLine>
  );
}

/** Kept from drawing again while the conversation is the same one: the card draws on every frame of the cycle. */
const Halves = React.memo(function Halves({ conversation, arc }: { conversation: WorkConversation; arc: string | undefined }) {
  return (
    <>
      <Half title="How it came about" parts={conversation.came_about} arc={arc} />
      <Half title="The work" parts={conversation.work} arc={arc} />
    </>
  );
});

function Half({
  title,
  parts,
  arc,
}: {
  title: string;
  parts: readonly ConversationPart[];
  arc: string | undefined;
}): React.ReactElement | null {
  if (parts.length === 0) return null;
  return (
    <section className="work-conversation-half" data-slot="work-conversation-half" aria-label={title}>
      <div className="work-conversation-title">{title}</div>
      {parts.map((part, i) => (
        // Two parts may be of one session, and one may name none; their order never changes.
        <Part key={i} part={part} arc={arc} />
      ))}
    </section>
  );
}

function Part({ part, arc }: { part: ConversationPart; arc: string | undefined }): React.ReactElement {
  const { session, turns, kept } = part;
  const unreadable = unreadableWords(part);
  const body = (
    <>
      {session !== undefined ? (
        <div className="work-conversation-session" data-slot="work-conversation-session">
          <SessionCitation
            citedId={session.session_id}
            recordedTag={session.callsign ?? null}
            arc={false}
            {...(turns[0]?.opened_at !== undefined ? { openAt: turns[0].opened_at } : {})}
          />
        </div>
      ) : null}
      {unreadable !== null ? (
        <p className="work-conversation-line" data-slot="work-conversation-unreadable">
          {unreadable}
        </p>
      ) : turns.length === 0 && part.working !== true ? (
        <p className="work-conversation-line">Nothing has been said yet.</p>
      ) : null}
      {(kept ?? []).map(({ turn, words }) => (
        <TugTranscriptEntry
          key={`kept ${turn}`}
          density="compact"
          pinHeader={false}
          {...WHO.you}
          timestamp="Kept by the sketch"
          headerTrailing={<span className="work-conversation-quiet">{turnName("you", turn)}</span>}
          body={<Prose text={words} />}
        />
      ))}
      {turns.map((turn) => (
        <Turn key={turnKey(turn.session_id, turn.number)} turn={turn} arc={arc} />
      ))}
      {part.working === true ? (
        <p className="work-conversation-line" data-slot="work-conversation-working">
          Working on a turn now. It’s shown here when it ends.
        </p>
      ) : null}
    </>
  );
  return (
    <div className="work-conversation-part" data-slot="work-conversation-part">
      {session !== undefined ? <ProseProject dir={session.project_dir}>{body}</ProseProject> : body}
    </div>
  );
}

const timeOf = (turn: ConversationTurn): string | undefined => {
  const at = momentOf(turn.opened_at);
  return at !== null ? formatTranscriptTimestamp(at) : undefined;
};

/** Kept from drawing again while the turn is the same one, so a turn that arrives draws only itself. */
const Turn = React.memo(function Turn({ turn, arc }: { turn: ConversationTurn; arc: string | undefined }) {
  return (
    <>
      {conversationRows([turn]).map((row, i) => (
        <Row key={i} row={row} arc={arc} />
      ))}
    </>
  );
});

function Row({ row, arc }: { row: ConversationRow; arc: string | undefined }): React.ReactElement {
  const { turn } = row;
  if (row.kind === "landing") return <p className="work-conversation-line">{row.text}</p>;
  const link = (who: ConversationEntry["who"]): React.ReactElement => (
    <SessionTurnLink session={turn.session_id} at={turn.opened_at}>
      {turnName(who, turn.number)}
    </SessionTurnLink>
  );
  if (row.kind === "stage") {
    return (
      <TugTranscriptEntry
        density="compact"
        pinHeader={false}
        participant="wheel"
        identifier={
          <span className="work-conversation-stage">
            {stageWords(row.stage)}
            {row.stage.arc !== arc ? <TugArcSigil name={row.stage.arc} /> : null}
          </span>
        }
        timestamp={timeOf(turn)}
        headerTrailing={link("you")}
        body={null}
      />
    );
  }
  return (
    <TugTranscriptEntry
      density="compact"
      pinHeader={false}
      {...WHO[row.who]}
      timestamp={row.opens ? timeOf(turn) : undefined}
      headerTrailing={link(row.who)}
      data-turn={turnKey(turn.session_id, turn.number)}
      data-who={row.who}
      body={<EntryItems entry={row} />}
    />
  );
}

/** What one speaker did, in order, with pictures shown one after another side by side. */
function EntryItems({ entry }: { entry: ConversationEntry }): React.ReactElement {
  const { items, turn } = entry;
  const drawn: React.ReactElement[] = [];
  let run: ShownPicture[] = [];
  const flush = (): void => {
    if (run.length > 0) drawn.push(<ConversationPictures key={run[0].key} pictures={run} />);
    run = [];
  };
  items.forEach((item, i) => {
    if (item.kind === "picture") {
      run.push(shownPicture(item, turn.session_id, turn.number));
      return;
    }
    flush();
    drawn.push(
      item.kind === "tools" ? (
        <div key={i} className="work-conversation-quiet" data-slot="work-conversation-tools">
          {toolCallsWords(item.count)}
        </div>
      ) : (
        <Prose key={i} text={item.text} />
      ),
    );
  });
  flush();
  return <div className="work-conversation-items">{drawn}</div>;
}
