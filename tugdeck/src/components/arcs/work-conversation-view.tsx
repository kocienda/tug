/**
 * work-conversation-view — the conversation behind an arc or a sketch, under
 * the mark that opened it: how the work came about, then the work.
 *
 * Each half is one part per line of work, headed by its session. A part is an
 * excerpt: whole turns, each the user's words and the model's answer verbatim.
 * They are drawn by the Session card's own row, type and markdown, charts and
 * diagrams included, so that what was said looks as it did when it was said.
 * A stage's prompt is its act alone, and a landing is a line.
 *
 * What is left out, between turns or inside one, is a count where it was, and
 * a press shows it there. One whose history is gone says so and is no press.
 * A message taller than most of the card is folded to its opening. Nothing
 * here scrolls by itself: the card is the one scroller.
 *
 * The whole of it is one section of the opened mark (`mark-section`), shown
 * until someone folds it away and kept as they left it for that mark alone
 * (`cycle-conversation-store`). A link into it (`useConversationFold`) shows
 * it for now and keeps nothing.
 *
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
 * Laws: [L02] the session's standing, the workspace and what a mark stands for
 *       are read through their hooks; [L03] a message is measured before it is
 *       painted; [L06] a message's fold is on the DOM; [L16] pairings declared; [L19] component authoring guide;
 *       [L20] the row, the markdown and the atoms keep their own tokens;
 *       [L26] a gap that grows is the same gap; [L31] a picture that cannot
 *       be read says so; [L44] only a press makes any of it shorter.
 *
 * @module components/arcs/work-conversation-view
 */

import "@/components/tugways/cards/session-transcript-type.css";
import "./work-conversation-view.css";

import React, { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";

import { MarkSections, type MarkFoldSection } from "@/components/arcs/mark-section";
import { AnnotationScope } from "@/components/tugways/annotation-scope";
import { useAnnotationPortals } from "@/components/tugways/cards/annotation-portals";
import { AtomMarkdownBody } from "@/components/tugways/cards/atom-markdown-body";
import { PREVIEW_KEY_ATTR, previewThumbnailOf } from "@/components/tugways/cards/open-app-preview";
import { SessionCitation } from "@/components/tugways/cards/session-identity";
import { SessionWheelTurn } from "@/components/tugways/cards/session-wheel-turn";
import { formatTranscriptTimestamp } from "@/components/tugways/cards/transcript-host-helpers";
import { revealWhole } from "@/components/tugways/cycle-surface/cycle-map-reveal";
import { TugFoldHeader } from "@/components/tugways/tug-fold-header";
import { TugMarkdownBlock } from "@/components/tugways/tug-markdown-block";
import { TugPressable } from "@/components/tugways/tug-pressable";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugStateLine } from "@/components/tugways/tug-state-line";
import { formatTurnAddress, TugTranscriptEntry } from "@/components/tugways/tug-transcript-entry";
import { NO_SLASH_COMMANDS, useAnnotationContextFor } from "@/components/tugways/use-annotation-context";
import { useCardId } from "@/components/tugways/use-card-state-preservation";
import { useMeasure } from "@/components/tugways/use-measure";
import { useCardIdForSession } from "@/lib/card-session-binding-store";
import { acquireWorkspace, getWorkspace, subscribeWorkspaces } from "@/lib/default-workspace-store";
import { keepConversationFolded, useConversationFolded } from "@/lib/cycle-conversation-store";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { formatModelLabel } from "@/lib/model-label";
import { requestPreview, type PreviewItem } from "@/lib/preview-request";
import { useCitedSession } from "@/lib/session-citation-store";
import { momentOf } from "@/lib/session-moment";
import { performSessionOpenAct, sessionOpenAct } from "@/lib/session-open";
import type { AtomSegment } from "@/lib/tug-atom-img";
import type { WheelAct, WheelStage, WheelTurn } from "@/lib/wheel-turn";
import {
  conversationPartRows,
  conversationPictures,
  conversationPictureUrl,
  conversationRows,
  conversationWords,
  gapWords,
  leftOutUrl,
  leftOutWords,
  shownPicture,
  stageWords,
  toolCallsWords,
  unreadableWords,
  type ConversationEntry,
  type ConversationGap,
  type ConversationLeftOut,
  type ConversationPart,
  type ConversationRow,
  type ConversationSpan,
  type ConversationStage,
  type ConversationSubject,
  type ConversationTurn,
  type LeftOut,
  type ShownPicture,
  type WorkConversation,
} from "@/lib/work-conversation";
import { leftOuts, useHeldRead, type HeldRead } from "@/lib/work-conversation-store";

// ── What its parts share ─────────────────────────────────────────────────────

interface Shown {
  subject: ConversationSubject;
  /** Every picture of the conversation: what the full-size view steps through. */
  pictures: readonly ShownPicture[];
}

const ShownContext = createContext<Shown | null>(null);

interface ConversationFold {
  open: boolean;
  /** Fold it away or show it, and keep it so. */
  keep: (open: boolean) => void;
  /** Do `then` with the conversation drawn, showing it for now when it is folded away. */
  show: (then: () => void) => void;
  /** Where the conversation is drawn while it is shown. */
  seat: React.RefObject<HTMLDivElement | null>;
}

const FoldContext = createContext<ConversationFold>({ open: true, keep: () => {}, show: (then) => then(), seat: { current: null } });

/** The fold the conversation of the opened mark stands under. */
export const useConversationFold = (): ConversationFold => useContext(FoldContext);

/** The fold of one mark's conversation: what is kept for it, and what a link into it asked for since. */
function useFold(cycle: string, mark: string): ConversationFold {
  const folded = useConversationFolded(cycle, mark);
  const [sought, setSought] = useState<{ reveal: () => void } | null>(null);
  const open = !folded || sought !== null;
  const seat = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (sought === null) return;
    let live = true;
    // The map takes the new height at the end of one frame, so there is room to scroll in the next.
    const reveal = (): void => {
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(sought.reveal);
      });
    };
    // Its section is drawn by the next frame, and is still opening then: it
    // has its whole height only once it has opened.
    let frame = requestAnimationFrame(() => {
      const opening = seat.current?.closest(".tug-accordion-content")?.getAnimations() ?? [];
      if (opening.length === 0) {
        frame = requestAnimationFrame(sought.reveal);
        return;
      }
      void Promise.allSettled(opening.map((one) => one.finished)).then(() => {
        if (live) reveal();
      });
    });
    return () => {
      live = false;
      cancelAnimationFrame(frame);
    };
  }, [sought]);
  const keep = useCallback(
    (shown: boolean): void => {
      setSought(null);
      keepConversationFolded(cycle, mark, !shown);
    },
    [cycle, mark],
  );
  const show = useCallback((then: () => void): void => (open ? then() : setSought({ reveal: then })), [open]);
  return useMemo(() => ({ open, keep, show, seat }), [open, keep, show]);
}

/**
 * Around everything that shows a piece of one conversation, the recap
 * included.
 */
export function WorkConversationScope({
  cycle,
  mark,
  subject,
  conversation,
  children,
}: {
  /** The cycle and the opened mark, whose fold this conversation has. */
  cycle: string;
  mark: string;
  subject: ConversationSubject;
  conversation: WorkConversation | undefined;
  children: React.ReactNode;
}): React.ReactElement {
  const shown = useMemo(
    (): Shown => ({ subject, pictures: conversation !== undefined ? conversationPictures(conversation) : [] }),
    [subject, conversation],
  );
  const fold = useFold(cycle, mark);
  return (
    <ShownContext.Provider value={shown}>
      <FoldContext.Provider value={fold}>{children}</FoldContext.Provider>
    </ShownContext.Provider>
  );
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
export const turnName = (who: ConversationEntry["who"], turn: number): string =>
  formatTurnAddress({ speaker: who === "you" ? "user" : "assistant", turn });

/** What finds a turn's rows in the conversation: the segment that holds it, and its number there. */
export const turnKey = (session: string, turn: number): string => `${session}:${turn}`;

/** A sketch's conversation: both halves as the one section under it, or the one line that says why there are none yet. */
export function WorkConversationView({
  read,
  retry,
}: {
  read: HeldRead<WorkConversation>;
  retry: () => void;
}): React.ReactElement | null {
  const section = useConversationSection(read);
  if (read.status !== "read") return <WorkConversationUnread read={read} retry={retry} />;
  return section !== null ? <MarkSections sections={[section]} /> : null;
}

/** The one line that says why a conversation is not drawn: it is being read, or could not be. */
export function WorkConversationUnread({
  read,
  retry,
}: {
  read: HeldRead<WorkConversation>;
  retry: () => void;
}): React.ReactElement | null {
  if (read.status === "reading") return <WorkConversationReading />;
  if (read.status === "failed") return <Failed what="The conversation" retry={retry} />;
  return null;
}

export function WorkConversationReading({ what = "conversation" }: { what?: "conversation" | "brief" }): React.ReactElement {
  return (
    <TugStateLine kind="busy" align="start" data-slot="work-conversation-reading">
      {`Reading the ${what}…`}
    </TugStateLine>
  );
}

function Failed({ what, retry }: { what: string; retry: () => void }): React.ReactElement {
  return (
    <div className="work-conversation-failed" data-slot="work-conversation-failed">
      <TugStateLine kind="error" align="start">
        {`${what} couldn’t be read.`}
      </TugStateLine>
      <TugPushButton size="xs" emphasis="outlined" onClick={retry}>
        Try Again
      </TugPushButton>
    </div>
  );
}

/** The conversation as a section of the opened mark, once it is read and there is any of it. */
export function useConversationSection(read: HeldRead<WorkConversation> | undefined): MarkFoldSection | null {
  const { open, keep, seat } = useConversationFold();
  if (read?.status !== "read") return null;
  const conversation = read.value;
  if (conversation.came_about.length + conversation.work.length === 0) return null;
  return {
    name: "conversation",
    title: conversationWords(conversation),
    slot: "work-conversation",
    open,
    onOpenChange: keep,
    children: (
      <div ref={seat} className="work-conversation-halves">
        <Halves conversation={conversation} />
      </div>
    ),
  };
}

/** Kept from drawing again while the conversation is the same one: the card draws on every frame of the cycle. */
const Halves = React.memo(function Halves({ conversation }: { conversation: WorkConversation }) {
  return (
    <>
      <Half title="How it came about" parts={conversation.came_about} />
      <Half title="The work" parts={conversation.work} />
    </>
  );
});

function Half({ title, parts }: { title: string; parts: readonly ConversationPart[] }): React.ReactElement | null {
  if (parts.length === 0) return null;
  // One line of work is named at the heading's far end; several name themselves.
  const [only] = parts.length === 1 ? parts : [];
  return (
    <section className="work-conversation-half session-transcript-type" data-type-depth="read" data-slot="work-conversation-half" aria-label={title}>
      <div className="work-conversation-head">
        <h4 className="work-conversation-title">{title}</h4>
        {only !== undefined ? <PartSession part={only} /> : null}
      </div>
      {parts.map((part, i) => (
        // Two parts may be of one session, and one may name none; their order never changes.
        <Part key={i} part={part} named={only !== undefined} />
      ))}
    </section>
  );
}

/** The session a part is of. */
function PartSession({ part: { session, turns } }: { part: ConversationPart }): React.ReactElement | null {
  if (session === undefined) return null;
  return (
    <div className="work-conversation-session" data-slot="work-conversation-session">
      <SessionCitation
        citedId={session.session_id}
        recordedTag={session.callsign ?? null}
        arc={false}
        {...(turns[0]?.opened_at !== undefined ? { openAt: turns[0].opened_at } : {})}
      />
    </div>
  );
}

function Part({ part, named }: { part: ConversationPart; named: boolean }): React.ReactElement {
  const { session, turns, kept } = part;
  const unreadable = unreadableWords(part);
  const body = (
    <>
      {named ? null : <PartSession part={part} />}
      {unreadable !== null ? (
        <p className="work-conversation-line" data-slot="work-conversation-unreadable">
          {unreadable}
        </p>
      ) : turns.length === 0 && part.left_out_after === undefined && part.working !== true ? (
        <p className="work-conversation-line">Nothing has been said yet.</p>
      ) : null}
      {(kept ?? []).map(({ turn, words }) => (
        <TugTranscriptEntry
          key={`kept ${turn}`}
          pinHeader={false}
          participant="user"
          identifier="You"
          timestamp="Kept by the sketch"
          address={{ speaker: "user", turn }}
          body={<Words who="you" text={words} />}
        />
      ))}
      {conversationPartRows(part, turnKey).map(({ key, gap, turn }) =>
        gap !== undefined ? <Gap key={key} gap={gap} /> : turn !== undefined ? <Turn key={key} turn={turn} /> : null,
      )}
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

const timeOf = (stamp: string | undefined): string | undefined => {
  const at = momentOf(stamp);
  return at !== null ? formatTranscriptTimestamp(at) : undefined;
};

/** Kept from drawing again while the turn is the same one, so a turn that arrives draws only itself. */
const Turn = React.memo(function Turn({ turn }: { turn: ConversationTurn }) {
  return (
    <>
      {conversationRows([turn]).map((row, i) => (
        <Row key={i} row={row} />
      ))}
    </>
  );
});

function Row({ row }: { row: ConversationRow }): React.ReactElement {
  const { turn } = row;
  if (row.kind === "landing") return <p className="work-conversation-line">{row.text}</p>;
  // Where the Session card has the turn's address, and set as it is, but it goes to the turn.
  const address = (who: ConversationEntry["who"]): React.ReactElement => (
    <span className="work-conversation-address" data-type-role="measure">
      <SessionTurnLink session={turn.session_id} at={turn.opened_at}>
        {turnName(who, turn.number)}
      </SessionTurnLink>
    </span>
  );
  if (row.kind === "stage") {
    const began = stageTurn(row.stage);
    return (
      <TugTranscriptEntry
        pinHeader={false}
        participant="wheel"
        identifier="Wheel"
        timestamp={timeOf(turn.opened_at)}
        headerTrailing={address("you")}
        body={began !== null ? <SessionWheelTurn turn={began} facts={false} /> : stageWords(row.stage)}
      />
    );
  }
  const you = row.who === "you";
  return (
    <TugTranscriptEntry
      pinHeader={false}
      participant={you ? "user" : "assistant"}
      identifier={you ? "You" : turn.model !== undefined ? formatModelLabel(turn.model) : "Code"}
      // The user's words by when they were sent, a reply by when it ended, as on the Session card.
      timestamp={you ? (row.opens ? timeOf(turn.opened_at) : undefined) : timeOf(turn.last_at)}
      headerTrailing={address(row.who)}
      data-turn={turnKey(turn.session_id, turn.number)}
      data-who={row.who}
      body={<EntryItems entry={row} />}
    />
  );
}

/** A stage's prompt as the Session card reads one back, of which only the act is known here. Null for a stage it does not draw. */
function stageTurn({ stage, arc, step }: ConversationStage): WheelTurn | null {
  const of = (known: WheelStage, act: WheelAct): WheelTurn => ({
    command: `/tugplug:arc-${known}`,
    stage: known,
    arc,
    act,
    remainder: null,
    place: null,
    reaudit: null,
    citations: [],
    commits: [],
    stop: null,
    dirty: null,
  });
  switch (stage) {
    case "devise":
      return of(stage, { kind: "devise", brief: "" });
    case "review":
    case "audit":
      return of(stage, { kind: stage });
    case "implement":
      return of(stage, step !== undefined ? { kind: "step", step } : { kind: "one-step" });
    default:
      return null;
  }
}

/** What one speaker did, in order, with pictures shown one after another side by side. */
function EntryItems({ entry }: { entry: ConversationEntry }): React.ReactElement {
  const { items, turn, who } = entry;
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
        <Calls key={i} count={item.count} />
      ) : item.kind === "left_out" ? (
        <Mark key={i} turn={turn} item={item} />
      ) : (
        <Words key={`${i} ${item.text}`} who={who} text={item.text} />
      ),
    );
  });
  flush();
  return <>{drawn}</>;
}

const Calls = ({ count }: { count: number }): React.ReactElement => (
  <div className="work-conversation-quiet" data-slot="work-conversation-tools">
    {toolCallsWords(count)}
  </div>
);

// ── Words ────────────────────────────────────────────────────────────────────

/** The tallest a message stands before it is folded, in px: about a screen of the card. */
const FOLD_HEIGHT = 480;

/**
 * One message, set as the Session card sets it. One taller than
 * {@link FOLD_HEIGHT} stands folded to that height with a press under it for
 * the rest. It is held to the height from its first frame, so a figure that
 * is drawn late is folded where it comes and nothing on show is taken back.
 * Whether it is open is the reader's glance and lives on the DOM.
 */
function Words({ who, text }: { who: ConversationEntry["who"]; text: string }): React.ReactElement {
  // The markdown is the fold's first child and nothing stands between, which
  // is how the row knows a body that opens with a heading.
  const foldRef = useRef<HTMLDivElement | null>(null);
  const wholeRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    foldRef.current?.style.setProperty("--work-conversation-fold", `${FOLD_HEIGHT}px`);
    wholeRef.current = foldRef.current?.firstElementChild as HTMLElement | null;
  }, []);
  useMeasure(wholeRef, (whole) => foldRef.current?.toggleAttribute("data-tall", whole.offsetHeight > FOLD_HEIGHT), []);
  const onOpenChange = (open: boolean): void => {
    const fold = foldRef.current;
    if (fold === null) return;
    fold.toggleAttribute("data-open", open);
    // Its foot is where the press was, and has gone up past the reader.
    if (!open) revealWhole(fold);
  };
  return (
    <>
      {who === "you" ? (
        <AtomMarkdownBody
          ref={foldRef}
          className="session-card-transcript-user-markdown work-conversation-words"
          text={text}
          atoms={NO_ATOMS}
        />
      ) : (
        <Reply foldRef={foldRef} text={text} />
      )}
      <TugFoldHeader
        className="work-conversation-press work-conversation-rest"
        data-slot="work-conversation-rest"
        chevron="none"
        onOpenChange={onOpenChange}
      >
        <span className="work-conversation-rest-more">Show the rest</span>
        <span className="work-conversation-rest-less">Show less</span>
      </TugFoldHeader>
    </>
  );
}

const NO_ATOMS: readonly AtomSegment[] = [];

function Reply({ foldRef, text }: { foldRef: React.Ref<HTMLDivElement>; text: string }): React.ReactElement {
  const { onAnnotated, portals } = useAnnotationPortals();
  return (
    <div ref={foldRef} className="work-conversation-words" data-passage="">
      <TugMarkdownBlock className="session-card-transcript-code-body" initialText={text} onAnnotated={onAnnotated} />
      {portals}
    </div>
  );
}

// ── What is left out ─────────────────────────────────────────────────────────

/** A mark's words, and under them what it stands for once it is pressed. */
function LeftOutFold({ words, slot, children }: { words: string; slot: string; children: () => React.ReactNode }): React.ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <>
      <TugFoldHeader
        className="work-conversation-press"
        data-slot={slot}
        open={open}
        chevron="trailing"
        chevronSize="2xs"
        chevronClassName="work-conversation-chevron"
        onOpenChange={setOpen}
      >
        {words}
      </TugFoldHeader>
      {open ? children() : null}
    </>
  );
}

/** The turns not shown at a place. With none of them on disk there is nothing to press. */
function Gap({ gap }: { gap: ConversationGap }): React.ReactElement {
  const words = gapWords(gap);
  const { spans } = gap;
  if (spans.length === 0) {
    return (
      <p className="work-conversation-line" data-slot="work-conversation-gap">
        {words}
      </p>
    );
  }
  return (
    <LeftOutFold words={words} slot="work-conversation-gap">
      {() => spans.map((span) => <LeftOutAt key={turnKey(span.session_id, span.first)} span={span} />)}
    </LeftOutFold>
  );
}

/** What a shown turn leaves out at a place inside it. */
function Mark({ turn, item }: { turn: ConversationTurn; item: ConversationLeftOut }): React.ReactElement {
  if (turn.gone === true) {
    return (
      <div className="work-conversation-quiet" data-slot="work-conversation-mark">
        {`${leftOutWords(item)}, no longer on this Mac`}
      </div>
    );
  }
  const mark = turn.items.filter((one) => one.kind === "left_out").indexOf(item);
  const span = { session_id: turn.session_id, first: turn.number, last: turn.number };
  return (
    <LeftOutFold words={leftOutWords(item)} slot="work-conversation-mark">
      {() => <LeftOutAt span={span} mark={mark} />}
    </LeftOutFold>
  );
}

/** One span of a gap, or one mark of a turn, read while it is open. */
function LeftOutAt({ span, mark }: { span: ConversationSpan; mark?: number }): React.ReactElement | null {
  const shown = useContext(ShownContext);
  const url = shown !== null ? leftOutUrl(shown.subject, span, mark) : undefined;
  const read = useHeldRead(leftOuts, url);
  // A gap that grows is read from another address, and what stood for it stays until that answers.
  const [was, setWas] = useState<LeftOut | null>(null);
  const now = read?.status === "read" ? read.value : null;
  if (now !== null && now !== was) setWas(now);
  const leftOut = now ?? was;
  if (url === undefined || read === undefined) return null;
  if (leftOut === null) {
    return read.status === "failed" ? (
      <Failed what="This" retry={() => leftOuts.retry(url)} />
    ) : (
      <TugStateLine kind="busy" align="start">
        Reading what was left out…
      </TugStateLine>
    );
  }
  switch (leftOut.kind) {
    case "gone":
      return (
        <p className="work-conversation-line" data-slot="work-conversation-gone">
          This can no longer be read.
        </p>
      );
    case "turns":
      return (
        <>
          {leftOut.turns.map((turn) => (
            <Turn key={turnKey(turn.session_id, turn.number)} turn={turn} />
          ))}
        </>
      );
    case "items":
      return (
        <>
          {leftOut.items.map((item, i) =>
            item.kind === "prose" ? (
              <Words key={i} who="model" text={item.text} />
            ) : item.kind === "tools" ? (
              <Calls key={i} count={item.count} />
            ) : null,
          )}
        </>
      );
  }
}
