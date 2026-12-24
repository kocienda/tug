/**
 * overview-card.tsx — the **Overview** card: the app's narration channel, read as
 * a transcript.
 *
 * One scrolling column of posts, oldest at the top, newest at the bottom, in
 * the order they were written. Three voices share it — the Observer, which
 * digests session work as it happens; the Operator, which answers questions;
 * and the user, who asks them. The channel is app-wide, not per-session: a
 * post names the session it narrates through its refs rather than by living
 * inside that card.
 *
 * The rows are a transcript: each post is a {@link TugTranscriptEntry} wearing
 * the Session card's own attribution line — its icon size, its gutter, its
 * identifier, its stamp, its header surface, overridden nowhere. The narrated
 * session's citation leads the provenance strip under the body; copy sits in
 * the Z1B footer beneath that, where the Session card puts copy. Post bodies are
 * markdown, rendered by the transcript's own {@link TugMarkdownBlock}; ⌘C and
 * the right-click menu work per row through the shared transcript cell wiring
 * and reconstruct markdown from the rendered DOM.
 *
 * **The prose is annotated, not matched.** A post body goes through the
 * markdown pipeline, whose enhancer chain runs the app's own content
 * annotator over every block: it scans the text and marks every path and
 * every sha it finds, against resolvers pointed at that post's own
 * `projectDir`. So a file named in a sentence is clickable because it is in
 * the sentence, and a backticked one is clickable because it is backticked.
 * The refs the model listed alongside its prose are a SEPARATE list, written
 * independently and overlapping only by accident; they are used for one
 * thing, the trailing provenance strip, and only for the entries the prose
 * never named ({@link unmentionedRefs}).
 *
 * That split is the correction to what this did before: a bespoke matcher
 * placed atoms by looking for the ref list's targets inside the body, so a
 * mention the model had not also listed stayed dead text while an unrelated
 * listed ref was appended as a chip — the prose and the atoms describing
 * two different things. The annotator has no such blind spot.
 *
 * A trailing ref is the app's own {@link TugAtomRef} — the read-only atom
 * skin, glyph plus a name — resolved through {@link resolveOverviewRef} and
 * wrapped in the full annotation payload so the registry's click and context
 * menu are its gesture; an unconfirmed ref is inert with the reason on its
 * tooltip. A commit ref names itself — `commit:<8ch>` — because unlike an
 * inline mention it has no sentence around it, and its hover carries the
 * commit's subject, author and files.
 *
 * The composer is the session prompt-entry's core: a {@link TugEntryShell}
 * holding the CM6 {@link TugTextEditor} substrate (with `@` file-atom
 * completion) and the Z5-style submit button in the toolbar's trailing slot.
 * No Z2 status bar, no Z4A route picker, no Z4B indicators — just the field
 * and the button.
 *
 * ⌃⌘[ / ⌃⌘] step the column one post at a time, the Session transcript's own
 * chord over this card's column and its own selection rule
 * ({@link computePageNavigation}). The card answers the registry's
 * `PREVIOUS_TURN` / `NEXT_TURN` on its `card-content` responder, which is what
 * makes the gesture work from anywhere focus sits in the rail.
 *
 * The column follows its live edge while the reader is at it, and says so: the
 * shared {@link TugJumpToBottomButton} floats over the column whenever they
 * are not, and clicking it jumps back and re-engages. Follow-state has one
 * writer (`setFollowing`), which moves the ref and the button's `data-visible`
 * in the same statement, and one geometric reading (`atBottom`). The pin is
 * driven by a `ResizeObserver` as well as by the render, because a
 * transcript's height moves for reasons no render reports — markdown settling,
 * an annotator verdict landing, the composer growing a row under the typing.
 *
 * Laws: [L02] the channel enters through `useOverview`'s
 * `useSyncExternalStore`; [L06] the follow-the-bottom scroll and the
 * composer's `data-empty` bridge are DOM writes, never React state; [L12] the
 * card's selection boundary is `CardHost`'s per-card registration — the
 * transcript needs no second entry; [L19]/[L20] module docstring, exported
 * props, `data-slot`, tokens scoped to the card's own slot.
 *
 * @module components/overview/overview-card
 */

import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { commitRefField } from "@/lib/atom-identity-attrs";
import { afterGesture, gestureScope, useSyncExternalStore } from "@/lib/gesture-scope";
import { layoutRectOf, pageZoomStore } from "@/lib/page-zoom-store";
import { EditorView } from "@codemirror/view";
import { ArrowUp, Check, Folder } from "lucide-react";

import { BlockCopyButton } from "@/components/tugways/body-kinds/affordances/block-copy-button";
import { formatDurationMs } from "@/components/tugways/cards/session-card-telemetry-renderers";
import {
  formatTranscriptTimestamp,
  useTranscriptCellMenu,
  type CopyMarkdownResolver,
  type CopyPlainResolver,
} from "@/components/tugways/cards/transcript-host-helpers";
import { TugBadge } from "@/components/tugways/tug-badge";
import { TugEntryShell } from "@/components/tugways/tug-entry-shell";
import {
  TugComposerFindBar,
  type TugComposerFindBarHandle,
} from "@/components/tugways/tug-composer-find-bar";
import { useFindBarHost } from "@/components/tugways/tug-find-bar";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugMarkdownBlock } from "@/components/tugways/tug-markdown-block";
import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugAtomRef } from "@/components/tugways/tug-atom-ref";
import { TugCommitAtom } from "@/components/tugways/tug-commit-atom";
import { AttachmentPreview } from "@/components/tugways/cards/attachment-preview";
import { SessionCitation } from "@/components/tugways/cards/session-identity";
import {
  TugTextEditor,
  type TugTextEditorHandle,
} from "@/components/tugways/tug-text-editor";
import {
  TugTranscriptEntry,
  TugTranscriptEntryPin,
  type Participant,
} from "@/components/tugways/tug-transcript-entry";
import { TugJumpToBottomButton } from "@/components/tugways/tug-jump-to-bottom-button";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import { useResponder } from "@/components/tugways/use-responder";
import { useCardId } from "@/components/tugways/use-card-state-preservation";
import { TugDictationButton } from "@/components/tugways/tug-dictation-button";
import {
  dictationStore,
  useDictationFace,
  useDictationFocusRelease,
} from "@/lib/dictation-store";
import { isDictationAvailable } from "@/lib/dictation-bridge";
import { computePageNavigation } from "@/components/tugways/tug-list-view";
import {
  createTopPostStore,
  overviewCellTops,
  overviewPrependPush,
  overviewReaderLeftEdge,
  PENDING_TOP_POST,
  type TopPostStore,
} from "./overview-window";
import { useOverviewWindow } from "./use-overview-window";
import {
  atomDecorationField,
  atomsMayHaveChanged,
  getAtomsInState,
  removeAtomById,
} from "@/components/tugways/editor-kit/atom-decoration";
import { setAttributeOnChange } from "@/lib/dom-attribute";
import { AnnotationScope } from "@/components/tugways/annotation-scope";
import { clipboardOriginProps } from "@/lib/clipboard-origin";
import { useAnnotationPortals } from "@/components/tugways/cards/annotation-portals";
import {
  ANNOTATION_CLASS,
  type AnnotationContext,
} from "@/lib/annotator/types";
import { commitResolverFor } from "@/lib/annotator/commit-resolution";
import { commitTip, arcTip, fileTip, helpTip } from "@/components/tugways/cards/entity-tips";
import { helpDocTitle, helpRefLabel, readHelpRefTarget } from "@/lib/help-docs";
import { TugTooltip } from "@/components/tugways/tug-tooltip";
import { dispatchCommand } from "@/command-dispatch";
import { fileNameResolverFor } from "@/lib/annotator/file-name-resolution";
import { useAnnotationClicks } from "@/components/tugways/use-annotation-clicks";
import { attachSelectionExtension } from "@/components/tugways/selection-extension";
import { overviewInsertTarget } from "@/components/overview/overview-insert-target";
import { useComposerDrop } from "@/components/tugways/use-composer-drop";
import {
  coerceOverviewDraftPayload,
  forwardOverviewDraft,
  isEmptyDraft,
  overviewDraftHolder,
  takeShellOverviewDraft,
} from "@/components/overview/overview-composer-draft";
import { sharedPromptHistoryStore, type PromptHistoryStore } from "@/lib/prompt-history-store";
import {
  OVERVIEW_CARD_ID,
  OVERVIEW_HISTORY_ROUTE,
} from "@/lib/overview-card-id";
import { subscribeAppendFailures } from "@/lib/prompt-history-api";
import { rehydrateDraftAttachments } from "@/lib/attachment-upload";
import { pathResolutionStore } from "@/lib/annotator/path-resolution";
import { dataAttributesForPayload, type HelpPayload } from "@/lib/annotator/payloads";
import {
  NO_SLASH_COMMANDS,
  useAnnotationContextFor,
} from "@/components/tugways/use-annotation-context";
import { endStateBadgeFor } from "@/lib/code-session-store/end-state";
import {
  acquireWorkspace,
  getWorkspace,
  subscribeWorkspaces,
} from "@/lib/default-workspace-store";
import {
  createAtomBytesStore,
  type AtomBytesStore,
} from "@/lib/atom-bytes-store";
import { EditorSettingsStore } from "@/lib/editor-settings-store";
import {
  overviewAttachmentBytesStore,
  hydrateOverviewAttachments,
} from "@/lib/overview-attachment-bytes";
import { FeedStore } from "@/lib/feed-store";
import { FileTreeStore } from "@/lib/filetree-store";
import { getConnection } from "@/lib/connection-singleton";
import { unmentionedRefs } from "@/lib/overview-body-segments";
import {
  resolveOverviewRef,
  type OverviewRefResolution,
  type OverviewRefRoot,
} from "@/lib/overview-ref-resolve";
import {
  getOverviewStore,
  useOverview,
  visibleOverviewPosts,
  LOAD_OLDER_PX,
  type OverviewPostEntry,
} from "@/lib/overview-store";
import { paneTitleBarItemsStore } from "@/lib/pane-title-bar-items-store";
import { selectionToTranscriptPlainSubstrate, selectionToTranscriptSubstrate } from "@/lib/markdown/serialize-selection";
import { buildSlashCommandLine } from "@/lib/slash-commands";
import type { AtomSegment } from "@/lib/tug-atom-img";
import type { AtomPathRoots } from "@/lib/atom-file-path";
import type { CompletionProvider, HistoryProvider } from "@/lib/tug-text-types";
import { createMentionProvider } from "@/components/tugways/cards/completion-providers/mentions";
import {
  FeedId,
  type OverviewAuthor,
  type OverviewInputAttachment,
  type OverviewRef,
} from "@/protocol";
import { TugStateLine } from "@/components/tugways/tug-state-line";
import "./overview-card.css";
import "@/components/tugways/cards/z1b-copy-cluster.css";


/** How close to the bottom still counts as "following", in px. Slack for a
 *  sub-pixel scroll height and for the reader who nudged the wheel once. */
const FOLLOW_SLACK_PX = 24;

/**
 * The card's focus group — one group for every stop the card offers, walked
 * in the order the eye reads them. The composer's two controls (field, then
 * submit) are the stops; the transcript's posts are not stops yet.
 */
const OVERVIEW_FOCUS_GROUP = "overview-card";

/** Props for {@link OverviewContent}. */
export interface OverviewContentProps {
  /** The host card's id — the card's own identity, stamped for tests. */
  cardId: string;
}

/** Human-readable name of each voice — the row's identifier. */
const AUTHOR_LABEL: Record<OverviewAuthor, string> = {
  observer: "Observer",
  operator: "Operator",
  user: "You",
};

/** The transcript participant each Overview voice renders as. */
const AUTHOR_PARTICIPANT: Record<OverviewAuthor, Participant> = {
  observer: "observer",
  operator: "operator",
  user: "user",
};

let _overviewHistory: { store: PromptHistoryStore; provider: HistoryProvider } | null = null;

/**
 * The Overview composer's history provider — one per page and store. The
 * card is single-instance, so a remount is the same composer coming back,
 * and its walk (the words typed before arrowing into history) comes back
 * with it ([L23]).
 */
function overviewHistoryProvider(store: PromptHistoryStore): HistoryProvider {
  if (_overviewHistory?.store !== store) {
    _overviewHistory = {
      store,
      provider: store.createRouteProvider(OVERVIEW_CARD_ID, OVERVIEW_HISTORY_ROUTE),
    };
  }
  return _overviewHistory.provider;
}

/**
 * A post's time, in the reader's locale — {@link formatTranscriptTimestamp},
 * the Session transcript's own stamp, down to the seconds and the U+2236
 * separator. A post from today shows its clock alone, an older post names its
 * day, which matters more here than there: the Overview spans days. The full
 * stamp always rides the `title`.
 */
function useTimeFormats(): {
  short: (at: Date) => string;
  full: Intl.DateTimeFormat;
} {
  return useMemo(
    () => ({
      short: (at: Date) => formatTranscriptTimestamp(at.getTime()),
      full: new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeStyle: "medium",
      }),
    }),
    [],
  );
}

/**
 * The wrapper attributes a resolved ref's atom wears — the annotation
 * contract, FULLY stamped: kind plus the payload's whole dataset
 * ({@link dataAttributesForPayload}), which is what lets the delegated
 * click layer and the row's context menu read a real payload back off the
 * element. A kind attribute alone is a half-stamped annotation, and the
 * reader treats those as misses — the bug this stamping replaced.
 */
function annotationProps(
  ref: OverviewRef,
  resolution: OverviewRefResolution,
): Record<string, unknown> {
  const marks = {
    "data-overview-ref-kind": ref.kind,
    "data-overview-ref-target": ref.target,
  };
  if (resolution.state === "actionable") {
    return {
      ...marks,
      className: ANNOTATION_CLASS,
      "data-tug-annotation": resolution.payload.kind,
      ...dataAttributesForPayload(resolution.payload),
      // Opening a card must not move DOM focus with the press.
      "data-tug-focus": "refuse",
      "data-no-activate": "",
    };
  }
  return marks;
}

/**
 * What a ref's hover says, and in which bubble — never the OS's.
 *
 * A resolved ref is an entity and gets the entity tip its kind already has:
 * a commit's is {@link commitTip}, everything else names a path and gets
 * {@link fileTip}. An unresolved one is not describing an entity at all —
 * it is reporting on a lookup — so it speaks in the plain label bubble, the
 * same one every other hint in the app uses.
 */
function refTip(
  ref: OverviewRef,
  resolution: OverviewRefResolution,
): { content: React.ReactNode; variant: "label" | "entity" } {
  if (resolution.state === "pending") {
    return {
      content: `${ref.kind}: ${ref.target} — checking…`,
      variant: "label",
    };
  }
  if (resolution.state !== "actionable") {
    return {
      content: `${ref.kind}: ${ref.target} — ${resolution.reason}`,
      variant: "label",
    };
  }
  if (ref.kind === "commit" && resolution.facts !== undefined) {
    const { payload } = resolution;
    return {
      content: commitTip({
        sha: ref.target,
        subject: resolution.facts.subject,
        author: resolution.facts.author,
        date: resolution.facts.date,
        files: resolution.facts.files,
        projectDir:
          payload.kind === "commit-sha" && payload.project !== undefined
            ? payload.root
            : undefined,
      }),
      variant: "entity",
    };
  }
  return { content: fileTip({ path: ref.target }), variant: "entity" };
}

/**
 * One trailing ref atom — provenance the prose did not spell out.
 *
 * A post's `refs` is a **placed array**, so every entry in it is an atom, and
 * an atom has two skins. This row is read-only ink — nothing here can be
 * selected, deleted or dragged where it sits — so it wears the read-only
 * skin, {@link TugAtomRef}: glyph plus a name, no box. The box is the
 * *editable* skin's and means "manipulable in place", which is why the same
 * value still arrives boxed in a composer. The row was never the defect; the
 * prose beside it was, for looking like nothing. See
 * `tuglaws/entity-presentation.md`.
 *
 * **A commit is the exception, and it is not one of the two skins at all.** A
 * commit has its own atom now ({@link TugCommitAtom}) — the pill the session
 * and arc beside it wear — because a point in history is a different kind of
 * thing from a path, and drawing the two identically was what made a refs row
 * carrying both read as one undifferentiated run. The pill is not the editable
 * skin returning by the back door: it is read-only ink like everything else in
 * this row, and it carries a box because that is what a commit's mark IS.
 *
 * The skin renders **presentationally** here: the wrapper span below already
 * carries the full annotation contract and the pending/unresolvable tooltip
 * states, so a skin that also stamped its own would duplicate the contract
 * and nest a mark inside a mark. The affordance still arrives for free —
 * `tug-atom-ref.css` keys cursor and hover off an annotated wrapper, and
 * {@link annotationProps} stamps one only for an `actionable` resolution, so
 * a pending or unresolvable ref renders inert with its reason on the tooltip
 * and no prop had to be threaded to say so. The pill cannot key off the
 * wrapper that way — its states are attributes on the mark itself — so the
 * commit branch reads the same resolution and hands it down as `interactive`
 * and `missing`, which is the same fact travelling by the one route the pill
 * has.
 *
 * A session — not a file-shaped thing at all — renders as the live
 * {@link SessionCitation}, exactly as a session atom does in a transcript
 * body: the dot is information no other form carries.
 */
function RefAtom({
  chipRef,
  root,
}: {
  chipRef: OverviewRef;
  root: OverviewRefRoot | null;
}): React.ReactElement {
  // A session ref is a CITATION, and it renders as one: the session atom, the
  // callsign, the same chip every foreign surface shows. The chip owns the
  // whole gesture, including whether to offer it.
  if (chipRef.kind === "session") {
    // Every citation in view draws the session's live dot; one scrolled out of
    // view is stilled by the off-screen rule and resumes when it comes back.
    return <SessionCitation citedId={chipRef.target} />;
  }
  // An arc ref branches BEFORE resolution, because an arc name is not a path
  // and must never be resolved as one: `resolveOverviewRef` would look it up
  // in the repo, come back unresolvable, and render the chip inert with a
  // not-found tip — the promised click dead, and the reason for it wrong.
  //
  // Both spellings, because `overview_posts.refs` is stored JSON and every ref
  // written before the word moved carries the retired one ([F19]). The entity
  // handed to the skin is the arc kind either way.
  if (chipRef.kind === "arc" || chipRef.kind === "dash") {
    return (
      <TugTooltip
        variant="entity"
        align="start"
        content={arcTip({ name: chipRef.target })}
      >
        <span
          // The Arcs rail is where an arc's join is already offered, so the click
          // reveals it rather than inventing a second landing surface.
          onClick={() => {
            dispatchCommand("reveal-arcs");
          }}
          // Same contract the file skin's own marks carry: revealing the rail
          // activates the target pane, and this chip must not also activate
          // the pane it sits in.
          data-no-activate=""
          data-tug-focus="refuse"
        >
          <TugAtomRef entity={{ kind: "arc", name: chipRef.target }} />
        </span>
      </TugTooltip>
    );
  }
  // A help ref branches before resolution for the arc's reason: its target
  // names a passage of the bundled help, not a path, so resolving it in the
  // repo would only find it missing. Its target was checked against the
  // documents before the post was written; one that does not read as a help
  // passage stays plain, offering nothing it cannot open.
  if (chipRef.kind === "help") {
    const seed = readHelpRefTarget(chipRef.target);
    if (seed === null) {
      return <TugAtomRef entity={{ kind: "help", label: chipRef.target }} />;
    }
    const label = helpRefLabel(seed);
    const payload: HelpPayload = { kind: "help", ...seed };
    return (
      <TugTooltip
        variant="entity"
        align="start"
        content={helpTip({
          document: helpDocTitle(seed.doc, null),
          ...(seed.anchor === undefined ? {} : { passage: label }),
        })}
      >
        <span
          // The whole annotation contract, so the row's delegated click layer
          // opens the help card at the passage — brought forward and scrolled
          // when it is already on the deck — and the rule and the hover come
          // from the annotation sheet.
          className={ANNOTATION_CLASS}
          data-tug-annotation="help"
          {...dataAttributesForPayload(payload)}
          data-no-activate=""
          data-tug-focus="refuse"
          data-overview-ref-kind="help"
          data-overview-ref-target={chipRef.target}
        >
          <TugAtomRef entity={{ kind: "help", label }} />
        </span>
      </TugTooltip>
    );
  }
  const resolution = resolveOverviewRef(chipRef, root);
  const isDir =
    resolution.state === "actionable" &&
    resolution.payload.kind === "directory";
  // The label is the skin's own: a basename for a file, `commit:<8>` for a
  // commit. An atom stands with no sentence around it, so a bare hash names
  // nothing a reader can use and the word belongs in the label — which is
  // also the spelling copy already uses, so selection and menu agree.
  //
  // A commit takes its own pill and reads the resolution itself. `actionable`
  // is the state where this row's wrapper opens the commit's own card, so that
  // is the one that earns the pointer cursor; `inert` is a sha no project here
  // has, and the pill answers it by keeping its shape and dashing its border
  // rather than degrading to a bare label — a reader still needs to know what
  // kind of thing failed to resolve. `pending` is neither: a probe in flight
  // is not a failure, and a mark that flashed dashed on the way to resolving
  // would report one.
  //
  // The register is the default `prose`, and it is not an oversight that a
  // block-shaped row takes the running-text one: a session ref in this same
  // row is a `SessionCitation` that takes the same default, and two pills
  // side by side at 22px and 24px is precisely the drift the register table
  // exists to prevent. The row's density is one decision for the whole row —
  // when it moves, it moves for both marks at once.
  const skin =
    chipRef.kind === "commit" ? (
      <TugCommitAtom
        sha={chipRef.target}
        project={
          resolution.state === "actionable" && resolution.payload.kind === "commit-sha"
            ? resolution.payload.project
            : undefined
        }
        root={
          resolution.state === "actionable" && resolution.payload.kind === "commit-sha"
            ? resolution.payload.root
            : undefined
        }
        interactive={resolution.state === "actionable"}
        missing={resolution.state === "inert"}
      />
    ) : (
      <TugAtomRef
        entity={{ kind: "file", path: chipRef.target, annotate: false }}
        // The glyph families are the atom vocabulary's own: a folder a folder,
        // everything else a file.
        icon={isDir ? <Folder /> : undefined}
      />
    );
  const marked = (
    // No `data-tugx-wrapped` — that mark is for a run the annotator split
    // out of prose, whose affordance has to be painted onto the text. An atom
    // has its own shape and its own hover, exactly as in a transcript body.
    <span {...annotationProps(chipRef, resolution)}>{skin}</span>
  );
  // Every ref describes itself in the app's own bubble, not the OS's —
  // whichever kind it is and whichever state its lookup is in.
  const tip = refTip(chipRef, resolution);
  return (
    <TugTooltip variant={tip.variant} align="start" content={tip.content}>
      {marked}
    </TugTooltip>
  );
}

/**
 * The annotator's inputs for one post, bound to that post's OWN repository.
 *
 * The Session transcript's {@link useAnnotationContext} reads its project
 * from the card's session binding, which the Overview has none of: the card
 * is app-wide and each post narrates a different session. So the root is the
 * post's, acquired from its `projectDir`, and every post gets a context
 * pointing at the repo its prose was written about — which is what lets a
 * post from a closed session, read days later, still resolve.
 *
 * No command catalog: with no live session there is no authoritative list,
 * and an unconfirmable command stays plain text, which is the right answer
 * rather than a missing one.
 */
function useOverviewAnnotation(root: OverviewRefRoot | null): AnnotationContext {
  const projectDir = root?.projectDir ?? null;
  return useAnnotationContextFor({
    projectDir,
    workspaceKey: root?.workspaceKey ?? null,
    // Null, as the post's refs ask: one post's prose and its refs must not
    // read one hash two ways.
    sessionId: null,
    // Relative paths in the prose are relative to the narrated session's
    // project, the same root its refs were spelled under.
    cwd: projectDir,
    isKnownSlashCommand: NO_SLASH_COMMANDS,
  });
}

/**
 * A post body, rendered as markdown and annotated by the app's own content
 * annotator.
 *
 * The body is markdown — the Session transcript's markdown, through the
 * transcript's own primitive ({@link TugMarkdownBlock} in static
 * `initialText` mode): the same pulldown-cmark parse, the same DOMPurify
 * sanitize, the same enhancer chain. So a backticked name is a code span
 * rather than three literal characters, a bare URL is an anchor, and a
 * fence is a fence.
 *
 * The annotation comes with it. `renderIncremental`'s enhancer chain runs
 * `annotateContent` over every block it builds, so paths and shas are found
 * by scanning the prose and marked where each resolver confirms them: a file
 * that stats, a commit git can show. A mention is clickable because it is IN
 * the sentence, not because the model also listed it — the difference from
 * the bespoke matcher this replaced, which could only ever find targets the
 * ref list already named. Inline `<code>` gets the same treatment through
 * `classifyInlineCode`, which is what makes a backticked path clickable by
 * being backticked.
 *
 * The block reads its {@link AnnotationContext} off the {@link AnnotationScope}
 * the row already mounts — no prop to thread. Static mode is correct: a post
 * never changes after it is written, and the pending→answer swap is a React
 * key change ([L26]) that remounts the block outright.
 *
 * Nothing here places anything: the marks land in the prose where the prose
 * put them. The click and the context menu are serviced by the transcript
 * root's delegated listener, reading the same dataset every annotated
 * element in the app carries.
 */
function OverviewPostBody({
  post,
  bodyRef,
}: {
  post: OverviewPostEntry;
  bodyRef?: React.MutableRefObject<HTMLElement | null>;
}): React.ReactElement {
  // A session named in the prose becomes the live citation chip, and a
  // confirmed sha gets the app's own commit hover — both portaled into the
  // runs the annotator marked. Driven by the block's own `onAnnotated`, so
  // collection cannot run before the pass that creates the spans ([P06]).
  const { onAnnotated, portals } = useAnnotationPortals();
  return (
    <div
      className="overview-post-body"
      ref={(el) => {
        if (bodyRef !== undefined) bodyRef.current = el;
      }}
    >
      <TugMarkdownBlock
        key={post.key}
        className="overview-post-body-md"
        initialText={post.body}
        onAnnotated={onAnnotated}
      />
      {portals}
      <OverviewPostAttachments post={post} />
    </div>
  );
}

/**
 * The pictures a question was asked with, under its prose — the Session
 * transcript's own attachment strip, on this channel's posts.
 *
 * It IS that component ({@link AttachmentPreview}), not a second one that
 * looks like it: the same tiles, the same `image-N` captions, the same
 * click-to-enlarge sheet with ←/→ paging and Copy. Two things differ, and both
 * are declarations rather than a second implementation.
 *
 * Where the bytes come from: a session card's attachment lives in that card's
 * in-memory bytes store from the moment it was dropped; a Overview post is
 * history, read back days later, so its bytes rest on disk and are fetched
 * from there ({@link hydrateOverviewAttachments}) into the channel's own store,
 * keyed by the path itself.
 *
 * And how much room the surface has: `compact`, because this is a rail. A tile
 * sized for a card's measure is most of this column's width, and the
 * comfortable sheet opens wall-to-wall on it.
 *
 * Read-only, so no `deletable`: a picture already in the channel is as final
 * as the sentence beside it.
 *
 * The fetch is asked for in a layout effect rather than during the render that
 * needs it ([L03]) — the strip is already subscribed to the store, so a tile
 * with no pixels yet is a reserved slot that fills in when the read lands.
 */
function OverviewPostAttachments({
  post,
}: {
  post: OverviewPostEntry;
}): React.ReactElement | null {
  const bytesStore = overviewAttachmentBytesStore();
  const attachments = post.attachments;
  useLayoutEffect(() => {
    hydrateOverviewAttachments(attachments);
  }, [attachments]);
  // The path is the atom id — it is what the bytes are keyed by, and it is
  // stable for the life of the post. The caption is the same contiguous
  // `image-N` the composer's own strip shows, so a picture is called the same
  // thing while it is being sent and after it has been.
  const atoms = useMemo<AtomSegment[]>(
    () =>
      attachments.map((attachment, i) => ({
        kind: "atom",
        type: "image",
        label: `image-${i + 1}`,
        value: `image-${i + 1}`,
        id: attachment.path,
      })),
    [attachments],
  );
  if (atoms.length === 0) return null;
  return (
    <AttachmentPreview
      atoms={atoms}
      bytesStore={bytesStore}
      density="compact"
      className="overview-post-attachments"
      data-testid="overview-post-attachments"
    />
  );
}

/**
 * The Overview's Z1B — the end-state row under a post's body, built from the
 * Session card's own parts at the Session card's own sizes: the `OK` badge
 * (`endStateBadgeFor`, so the word and the role are the transcript's, not a
 * second vocabulary), the `•` separators, an elapsed reading where there is
 * one, and the text+icon COPY.
 *
 * A post is `complete` by construction — it exists because it was written, so
 * there is no interrupted or errored post to report.
 *
 * Elapsed is reported for the Operator alone. The Operator's post is an ANSWER
 * — the reader asked for it and waited on it, so how long it took is part of
 * what happened. A Observer post was never waited on: it arrives unbidden, and
 * its clock is the writing machinery's, not the reader's, so a duration on it
 * is a number about nobody. This is not the header stamp's rule: every post is
 * stamped, because WHEN a post arrived is a fact about all of them. How long
 * one took to write is a fact about an answer. A user's question was typed
 * rather than run and carries no elapsed at all, so its row reads
 * `[OK] • [COPY]` — exactly as the Session transcript's user half does, and now
 * the Observer's does too.
 */
function OverviewPostZ1B({
  post,
  children,
}: {
  post: OverviewPostEntry;
  children?: React.ReactNode;
}): React.ReactElement {
  const badge = endStateBadgeFor("complete");
  const elapsedMs = post.author === "operator" ? post.elapsedMs : null;
  return (
    <div className="overview-post-z1b" data-slot="overview-post-z1b">
      <TugBadge
        size="md"
        emphasis="ghost"
        role={badge.role}
        icon={<Check size={14} aria-hidden="true" />}
        iconGap={5}
      >
        {badge.text}
      </TugBadge>
      {elapsedMs !== null ? (
        <>
          <TugLabel size="xs" volume="calm" aria-hidden>
            •
          </TugLabel>
          <TugLabel size="xs">{formatDurationMs(elapsedMs)}</TugLabel>
        </>
      ) : null}
      <TugLabel
        size="xs"
        volume="calm"
        aria-hidden
        className="overview-post-z1b-separator z1b-separator"
      >
        •
      </TugLabel>
      {/* The wrapper is the Session Z1B's: it cancels the button's intrinsic
          padding so COPY sits at the row's own gap from the `•` rather than
          a gap plus a button's worth of air. */}
      <span className="overview-post-z1b-copy z1b-copy-cluster">
        <BlockCopyButton
          size="xs"
          getText={() => post.body}
          aria-label="Copy post"
          data-slot="overview-post-copy"
        />
      </span>
      {children}
    </div>
  );
}

/**
 * The workspace roots the visible posts resolve their refs under, plus the
 * re-render tick their verdicts arrive on.
 *
 * Each distinct `projectDir` gets a browse hold ({@link acquireWorkspace} —
 * refcount-free, cached for the app's life, the Open Quickly shape), and the
 * returned lookup answers with the acquired `{workspaceKey, projectDir}`
 * pair once the hold lands. [L02]: readiness and every resolver verdict
 * enter React through one `useSyncExternalStore` whose snapshot is the sum
 * of the stores' monotonic versions — a probe's answer bumps a version,
 * the sum moves, the waiting atoms re-render.
 */
function useOverviewRefRoots(
  posts: readonly OverviewPostEntry[],
): {
  rootFor: (projectDir: string | null) => OverviewRefRoot | null;
  version: number;
} {
  const dirs = useMemo(() => {
    const set = new Set<string>();
    for (const post of posts) {
      // Every rooted post, refs or not: the annotator needs the root for
      // PROSE mentions — a user question's typed path, an answer whose ref
      // list happens to be empty — and gating on refs left those posts'
      // paths unresolvable, rendering as dead text.
      if (post.projectDir !== null) {
        set.add(post.projectDir);
      }
    }
    return Array.from(set).sort();
  }, [posts]);
  const dirsKey = dirs.join("\n");

  // [L03] — holds must be requested before the lookups that wait on them.
  useLayoutEffect(() => {
    for (const dir of dirs) acquireWorkspace(dir);
    // dirsKey IS dirs, serialized for dependency identity.
  }, [dirsKey]); // eslint-disable-line react-hooks/exhaustive-deps -- `dirsKey` is `dirs`, serialized for identity

  // Which dirs have landed matters to the subscription itself: a workspace
  // arriving mints that project's resolvers, and the subscription has to
  // reach them — so readiness re-keys the subscribe and the store swap
  // resubscribes.
  const readyKey = dirs.filter((dir) => getWorkspace(dir) !== null).join("\n");
  const subscribe = useCallback(
    (listener: () => void): (() => void) => {
      const unsubs = [
        subscribeWorkspaces(listener),
        pathResolutionStore.subscribe(listener),
      ];
      for (const dir of dirs) {
        const ws = getWorkspace(dir);
        if (ws === null) continue;
        const names = fileNameResolverFor(ws.projectDir, ws.workspaceKey);
        if (names !== null) unsubs.push(names.subscribe(listener));
        const commits = commitResolverFor(ws.projectDir, ws.workspaceKey);
        if (commits !== null) unsubs.push(commits.subscribe(listener));
      }
      return () => {
        for (const unsub of unsubs) unsub();
      };
    },
    // Both keys are the arrays they serialize, which is the point: identity
    // for the hook, content for the closure.
    [dirsKey, readyKey], // eslint-disable-line react-hooks/exhaustive-deps -- the keys are the arrays they serialize, per the note above
  );
  const getSnapshot = useCallback((): number => {
    let sum = pathResolutionStore.version();
    for (const dir of dirs) {
      const ws = getWorkspace(dir);
      if (ws === null) continue;
      sum += 1;
      sum +=
        fileNameResolverFor(ws.projectDir, ws.workspaceKey)?.version() ?? 0;
      sum += commitResolverFor(ws.projectDir, ws.workspaceKey)?.version() ?? 0;
    }
    return sum;
  }, [dirsKey]); // eslint-disable-line react-hooks/exhaustive-deps -- `dirsKey` is `dirs`, serialized for identity
  const version = useSyncExternalStore(subscribe, getSnapshot);

  const rootFor = useCallback(
    (projectDir: string | null): OverviewRefRoot | null => {
      if (projectDir === null) return null;
      const ws = getWorkspace(projectDir);
      return ws === null
        ? null
        : { projectDir: ws.projectDir, workspaceKey: ws.workspaceKey };
    },
    [readyKey], // eslint-disable-line react-hooks/exhaustive-deps -- `readyKey` is the ready list, serialized for identity
  );
  return { rootFor, version };
}

/**
 * One post. Memoized against the post, its root's two fields and the ref
 * resolution version, so a publish that adds a post renders that post alone:
 * the root is minted fresh on every lookup and compared by what it holds, and
 * the version is what a resolver verdict re-renders the rows through.
 */
const OverviewPostRow = React.memo(OverviewPostRowBody, (a, b) =>
  a.post === b.post &&
  a.formats === b.formats &&
  a.refVersion === b.refVersion &&
  a.root?.projectDir === b.root?.projectDir &&
  a.root?.workspaceKey === b.root?.workspaceKey,
);

function OverviewPostRowBody({
  post,
  root,
  formats,
}: {
  post: OverviewPostEntry;
  root: OverviewRefRoot | null;
  formats: ReturnType<typeof useTimeFormats>;
  /** The ref resolution version; read by the memo, not by the row. */
  refVersion: number;
}): React.ReactElement {
  // Per-row ⌘C / right-click Copy — the same cell wiring the Session
  // transcript's rows use, resolvers included, so the same prose copies the
  // same way on both cards. Copy gives the selection as plain text and Copy
  // as Markdown gives the markdown that produced it; both are reconstructed
  // from the DOM by the transcript's own walk, and the hook writes the
  // clipboard off them ([P03]/[P05] in `transcript-host-helpers.ts`).
  const resolveCopyMarkdown = useCallback<CopyMarkdownResolver>(
    (bodyEl, selection) => selectionToTranscriptSubstrate(selection, bodyEl),
    [],
  );
  const resolveCopyPlain = useCallback<CopyPlainResolver>(
    (bodyEl, selection) => selectionToTranscriptPlainSubstrate(selection, bodyEl),
    [],
  );
  const { ResponderScope, cellProps, bodyRef, menu } = useTranscriptCellMenu({
    resolveCopyMarkdown,
    resolveCopyPlain,
    // Insert Atom into Prompt, on the Overview's own composer. The item is
    // the registry's, unchanged; what used to filter it out was the absence
    // of a `CodeSessionStore`, which was never what the gesture needed.
    insertTarget: overviewInsertTarget(),
  });
  const annotation = useOverviewAnnotation(root);
  // A ref the prose already names is already clickable where the reader is
  // reading — the annotator marked it in the sentence — so a chip for it
  // would be the same thing twice. What is left is provenance the sentence
  // never got to.
  //
  // The narrated session leads that list. It is the first thing the post
  // rests on, and this strip is where the things a post rests on are named —
  // so it is a ref here like any other, rendered by the same `RefAtom` that
  // draws a cited session anywhere else. It used to ride the header instead,
  // beside the clock, which is a single flex line shared with a chip of no
  // fixed width: whatever the atom could not give up, the clock paid for by
  // breaking "7:10:22 PM" across two lines. Truncating the atom harder only
  // moved the loss around. Here the row is the atom's own and wraps, so the
  // atom fits whatever it says, and the header holds nothing that varies.
  const chipRefs = useMemo(() => {
    const rest = unmentionedRefs(post.body, post.refs).filter(
      (r) => !(r.kind === "session" && r.target === post.sessionId),
    );
    return post.sessionId === null
      ? rest
      : [{ kind: "session" as const, target: post.sessionId }, ...rest];
  }, [post]);
  return (
    <ResponderScope>
      {/* Per POST, not per card: the Overview is app-wide and each post
          narrates a different session, so the root a copy carries is the one
          that post's prose was written against — the same root its own
          annotator resolves paths with. `closest()` takes the nearest stamp,
          so this wins for its own subtree without anyone coordinating. */}
      <div
        className="overview-cell"
        data-author={post.author}
        data-post-key={post.key}
        {...clipboardOriginProps(root?.projectDir ?? null)}
        {...cellProps}
      >
        <AnnotationScope value={annotation}>
          <TugTranscriptEntry
            className="overview-post"
            density="compact"
            pinHeader={false}
            controlsLayout="column"
            {...overviewAttribution(post, formats)}
            body={<OverviewPostBody post={post} bodyRef={bodyRef} />}
            trailing={
              <>
                {chipRefs.length > 0 ? (
                  // Its OWN row, and ABOVE the Z1B: these atoms are the end of
                  // the CONTENT — the rest of what the post rests on, which the
                  // prose ran out of room to name — and the Z1B is the row's
                  // footer, under everything the post says. Below the footer
                  // they read as debris after the end; above it they read as
                  // the last thing the post tells you.
                  //
                  // A row of their own for the reason they are not in the Z1B's
                  // flex: sharing it queued the atoms after OK / elapsed / COPY
                  // and wrapped them wherever the width ran out, so where a chip
                  // landed said nothing about what it was.
                  <div className="overview-post-refs">
                    {chipRefs.map((r) => (
                      <RefAtom
                        key={`${r.kind}:${r.target}`}
                        chipRef={r}
                        root={root}
                      />
                    ))}
                  </div>
                ) : null}
                <OverviewPostZ1B post={post} />
              </>
            }
          />
        </AnnotationScope>
        {menu}
      </div>
    </ResponderScope>
  );
}

/**
 * A post's attribution — who spoke and when — as the row draws it and as the
 * column's pinned header draws it over the row, from one place.
 */
function overviewAttribution(
  post: OverviewPostEntry,
  formats: ReturnType<typeof useTimeFormats>,
): { participant: Participant; identifier: React.ReactNode; timestamp: React.ReactNode } {
  const at = new Date(post.atMs);
  const authorLabel = AUTHOR_LABEL[post.author];
  // The wake reason explains why this post exists at all — background to the
  // sentence, so it rides the identifier's tooltip rather than the row.
  const identifierTitle =
    post.wakeReason !== null
      ? `${authorLabel} — ${post.wakeReason}`
      : undefined;
  return {
    participant: AUTHOR_PARTICIPANT[post.author],
    identifier: <span title={identifierTitle}>{authorLabel}</span>,
    // Every voice is stamped, the Observer included. A post's place in the
    // column says what came before it; the clock says WHEN, which is the
    // question a rail of narration is most often asked — "was that just now,
    // or this morning?" — and the sequence cannot answer it. The elapsed
    // reading in the Z1B is a different fact and stays the Operator's alone.
    timestamp: (
      <time dateTime={at.toISOString()} title={formats.full.format(at)}>
        {formats.short(at)}
      </time>
    ),
  };
}

/**
 * The column's one pinned header: the top post's attribution, drawn over the
 * scrollport where that post's sticky pin used to sit, through the same pin
 * component the row draws. Which post is a store, read here ([L02]) and set
 * only when the top post changes; where it sits and whether it shows are DOM
 * writes by `OverviewContent` ([L06]), so a scroll never renders this.
 *
 * `aria-hidden`, and no identifier id: it repeats text already in the column.
 * `onTopChange` runs after a new post's attribution commits, so the geometry
 * is placed against the header that will paint rather than the one before.
 */
const OverviewPinnedHeader = React.memo(React.forwardRef<
  HTMLDivElement,
  {
    store: TopPostStore;
    posts: readonly OverviewPostEntry[];
    formats: ReturnType<typeof useTimeFormats>;
    onTopChange: () => void;
  }
>(function OverviewPinnedHeader({ store, posts, formats, onTopChange }, ref) {
  const key = useSyncExternalStore(store.subscribe, store.get);
  useLayoutEffect(() => {
    onTopChange();
  }, [key, onTopChange]);
  let attribution: {
    participant: Participant;
    identifier: React.ReactNode;
    timestamp?: React.ReactNode;
  } | null = null;
  if (key === PENDING_TOP_POST) {
    attribution = { participant: "operator", identifier: AUTHOR_LABEL.operator };
  } else if (key !== null) {
    const post = posts.find((p) => p.key === key);
    if (post !== undefined) attribution = overviewAttribution(post, formats);
  }
  return (
    <div
      ref={ref}
      className="overview-pinned-header"
      data-testid="overview-pinned-header"
      data-visible="false"
      aria-hidden="true"
    >
      {attribution !== null ? (
        <div className="tug-transcript-entry overview-post" data-participant={attribution.participant} data-density="compact">
          <TugTranscriptEntryPin {...attribution} stuck />
        </div>
      ) : null}
    </div>
  );
}));

/**
 * How far an entry's top must have passed the scrollport top before the
 * pinned header shows: the entry's own stuck threshold, so sub-pixel layout
 * jitter at rest never reads as scrolled past.
 */
const PINNED_HEADER_EPSILON_PX = 1;

/**
 * The Overview card's content ([L25]: the pane owns geometry and chrome; this
 * owns the surface inside it).
 */
export function OverviewContent({
  cardId,
}: OverviewContentProps): React.ReactElement {
  const { posts: heldPosts, status, pendingRequestId, clearedThrough } = useOverview();
  // The column shows what was written since the reader last cleared it. The
  // store keeps the rest, because a Session card's masthead still reads it.
  const posts = useMemo(
    () => visibleOverviewPosts(heldPosts, clearedThrough),
    [heldPosts, clearedThrough],
  );
  // The rail's `⋯` menu: Clear, behind a confirm popover the title bar raises
  // ([L25] — the chrome renders it; this card only says it belongs there).
  useLayoutEffect(() => {
    paneTitleBarItemsStore.set(cardId, [
      {
        commandId: TUG_ACTIONS.CLEAR_OVERVIEW,
        placement: "menu",
        confirm: { message: "Clear the Overview?", confirmLabel: "Clear" },
      },
    ]);
    return () => paneTitleBarItemsStore.set(cardId, null);
  }, [cardId]);
  // The Overview carries no content marker. It is a stream — its rendered
  // height is a function of the height it is given — so there is no finished
  // height on it to read, and Resize Sidebars to Fit stands it at a fraction
  // of the run instead ([B10]). Measuring one would close the loop the
  // no-measurement rule was written against.
  const formats = useTimeFormats();
  const { rootFor, version: refVersion } = useOverviewRefRoots(posts);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // Whether the reader is at the bottom, sampled BEFORE the new post is laid
  // out — reading it afterwards would always say "no", since the arriving row
  // is exactly what pushed the bottom away.
  //
  // POSITION, not intent. The Session transcript's `SmartScroll` follows a
  // reader's INTENT: a wheel-up disengages the moment it happens, wherever it
  // lands, and only a gesture that ends at the bottom re-engages. This column
  // asks the simpler question — "is the live edge under the eye right now" —
  // because a rail has no gesture vocabulary to disambiguate and no restore
  // target to defend. The two models agree everywhere except the flick that
  // starts and ends inside the slack, which here does not disengage. That is
  // the whole of the difference and it is deliberate; anything more is
  // `SmartScroll`, which belongs to the list view it drives.
  const followingRef = useRef(true);
  // The affordance that follow-state drives: shown exactly when the reader is
  // NOT at the live edge. Held as a DOM ref because the state it reflects is
  // appearance, not data ([L06]) — see `setFollowing`.
  const jumpButtonRef = useRef<HTMLButtonElement | null>(null);
  // The transcript's height as of the PREVIOUS committed render, and the key
  // of the post that led it. Written at the end of every layout pass, read at
  // the top of the next: together they say "older rows were prepended, and
  // this much taller", which is exactly what the scroll compensation needs.
  // Deliberately not written from the scroll handler — a prepend fires no
  // scroll event, so a ref written there would hold whatever the last human
  // scroll saw. It IS written from the resize observer below, because a row
  // that grows after its layout pass moves the same height the compensation
  // measures against; leaving it stale there would have the next prepend
  // count that growth a second time.
  const prevScrollHeightRef = useRef(0);
  // The `scrollTop` as of the same moments, and as of every scroll event: a
  // position that has moved since, with no scroll to say so, is the engine's
  // scroll anchoring answering a change above the reader.
  const prevScrollTopRef = useRef(0);
  const prevFirstKeyRef = useRef<string | null>(null);
  // The `scrollTop` this card last WROTE while pinning to the live edge, so a
  // scroll event can be read for whose act it was. Every pin goes through
  // `pinToBottom`, which is the only place this moves. Infinite until the
  // first pin: before this card has written a position, no scroll event can
  // be this card's, and one that arrives (the cold-boot restore's) must be
  // free to say the reader is not at the bottom.
  const pinTopRef = useRef(Number.POSITIVE_INFINITY);
  // The viewport height that pin was taken at: a taller viewport since clamps
  // `scrollTop` down by the difference, which is layout, not the reader.
  const pinClientHeightRef = useRef(0);

  // The posts as of this render, for the gesture paths that read them later.
  const overviewPostsRef = useRef(posts);
  overviewPostsRef.current = posts;
  // ---- The pinned header ----
  //
  // One header for the column, drawn over the scrollport, in place of a
  // sticky pin per post. Each pass finds the top post — the first mounted
  // cell whose bottom is below the scrollport top — and places the header
  // exactly where that post's sticky pin would sit: shown once the post's
  // head has scrolled past the top, at the top, and pushed up by however far
  // the post's bottom edge has come within a pin's height of it. That is
  // sticky `top: 0` resolved against the entry, as DOM writes ([L06]).
  //
  // All reads, then all writes, once per frame. When the top post changes,
  // the header is hidden and the new key set; the header's commit of the new
  // attribution runs the pass again, so it is never placed showing the
  // post before. While a settle's motion gate is closed the pass waits for
  // it to open, like the re-window.
  const topPostStore = useMemo(createTopPostStore, []);
  const pinnedHeaderRef = useRef<HTMLDivElement | null>(null);
  // The window's drain hold takes its reading of the reader's post from this
  // pass, the one place that already reads the top post's rect each frame.
  // Set once the window hook has run, below.
  const noteTopPostRef = useRef<(key: string | null, offset: number) => void>(() => {});
  // Find the top post and hand the window its reading. The pass below does
  // this once a frame; the scroll handler does it as well, because a reader
  // who scrolls and a page of older posts that lands before the next frame
  // would otherwise hold the reader where they were a scroll ago (at0367).
  const readTopPost = useCallback(
    (el: HTMLDivElement): { portTop: number; top: HTMLElement | null; topRect: DOMRect | null } => {
      const portTop = layoutRectOf(el).top;
      let top: HTMLElement | null = null;
      let topRect: DOMRect | null = null;
      for (const cell of el.querySelectorAll<HTMLElement>(":scope > .overview-cell")) {
        const rect = layoutRectOf(cell);
        if (rect.bottom > portTop) {
          top = cell;
          topRect = rect;
          break;
        }
      }
      noteTopPostRef.current(
        top === null || topRect === null || top.dataset.pending !== undefined
          ? null
          : (top.dataset.postKey ?? null),
        topRect === null ? 0 : portTop - topRect.top,
      );
      return { portTop, top, topRect };
    },
    [],
  );
  const placePinnedHeader = useCallback((): void => {
    const el = scrollRef.current;
    const header = pinnedHeaderRef.current;
    if (el === null || header === null) return;
    const { portTop, top } = readTopPost(el);
    const entry = top?.querySelector<HTMLElement>(".tug-transcript-entry") ?? null;
    const pin = entry?.querySelector<HTMLElement>(".tug-transcript-entry__pin") ?? null;
    if (top === null || entry === null || pin === null) {
      header.dataset.visible = "false";
      topPostStore.set(null);
      return;
    }
    const key = top.dataset.pending !== undefined ? PENDING_TOP_POST : (top.dataset.postKey ?? null);
    if (key !== topPostStore.get()) {
      header.dataset.visible = "false";
      topPostStore.set(key);
      return;
    }
    const entryRect = layoutRectOf(entry);
    const pinRect = layoutRectOf(pin);
    const visible = entryRect.top < portTop - PINNED_HEADER_EPSILON_PX;
    if (visible) {
      const width = `${pinRect.width}px`;
      if (header.style.width !== width) header.style.width = width;
      const shift = Math.min(0, entryRect.bottom - portTop - pinRect.height);
      // Where the header lands is snapped to the device-pixel grid, as layout
      // snaps a sticky box; a fractional translate would draw the pushed
      // header's text a sub-pixel off where the sticky pin drew it. Snapped
      // UP, never to the nearest: a scrollport whose top falls between
      // device pixels (37.362px on a 2× deck) would have the header rounded
      // down past it, and the sliver above it is a window onto the posts
      // scrolling behind. The pane body clips at the scrollport top, so
      // whatever the floor puts above it is cut off.
      const devicePx = window.devicePixelRatio * pageZoomStore.getFactor();
      const snapped = Math.floor((portTop + shift) * devicePx) / devicePx - portTop;
      header.style.transform = `translateY(${snapped}px)`;
    }
    header.dataset.visible = String(visible);
  }, [topPostStore, readTopPost]);
  const pinnedRafRef = useRef(0);
  const schedulePinnedHeader = useCallback((): void => {
    if (pinnedRafRef.current !== 0) return;
    pinnedRafRef.current = requestAnimationFrame(() => {
      pinnedRafRef.current = 0;
      if (gestureScope.isMotionHeld()) afterGesture(placePinnedHeader);
      else placePinnedHeader();
    });
  }, [placePinnedHeader]);
  useEffect(
    () => () => {
      cancelAnimationFrame(pinnedRafRef.current);
    },
    [],
  );
  // Every commit can move the top post: a re-window, a post arriving.
  useLayoutEffect(() => {
    schedulePinnedHeader();
  });

  /**
   * The one writer of follow-state. Every place that decides the reader is or
   * is not at the live edge goes through here, so the intent and the
   * affordance can never disagree — the button's `data-visible` is written in
   * the same statement that moves the ref, straight onto the DOM node ([L06]).
   *
   * The scroller's `data-tug-scroll-state` moves in the same statement, for
   * the same reason one step out: `captureRegionScrolls` reads that attribute
   * at every save moment, and `{atBottom: true}` is what tells the restore
   * path to re-pin to the LIVE edge rather than replay the saved pixel. A
   * column that was following when the bag was taken has grown by the time the
   * bag comes back, so the saved pixel names a place in the middle of it.
   */
  const setFollowing = useCallback((next: boolean): void => {
    followingRef.current = next;
    const btn = jumpButtonRef.current;
    if (btn !== null) btn.dataset.visible = String(!next);
    const el = scrollRef.current;
    if (el === null) return;
    // Omitted rather than written false when the reader is up in history:
    // absent meta is exactly the raw-pixel restore, which is the right
    // restore for a position the reader chose.
    if (next) el.dataset.tugScrollState = JSON.stringify({ atBottom: true });
    else delete el.dataset.tugScrollState;
  }, []);

  /**
   * Pin to the live edge, and remember where that put us.
   *
   * Every write of `scrollTop` that means "follow the newest post" goes
   * through here, because `onScroll` has to be able to tell this card's own
   * write apart from the reader's gesture — see the handler.
   */
  const pinToBottom = useCallback((el: HTMLDivElement): void => {
    el.scrollTop = el.scrollHeight;
    pinTopRef.current = el.scrollTop;
    pinClientHeightRef.current = el.clientHeight;
  }, []);

  /** Is the live edge under the eye? The one geometric reading, spelled once. */
  const atBottom = useCallback(
    (el: HTMLDivElement): boolean =>
      el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_SLACK_PX,
    [],
  );

  // Height changes that no render tells us about.
  //
  // The pin below runs on the posts array, which is the ONLY thing a
  // render-driven effect can see — and a transcript's height moves for
  // reasons that are not a new post. A post's markdown settles a beat after
  // it mounts; an annotator verdict lands and a ref becomes an atom; the
  // narrated session's citation resolves and a chip appears in a header
  // (`at0368` watches exactly that arrive); the composer grows a row under
  // the user's typing and takes that row out of this track; the allocator
  // widens the rail and every paragraph rewraps. Each of those moves the live
  // edge away from a reader who is following it, with no render to notice —
  // so the observer notices instead, and re-pins on the real geometry.
  //
  // It is also where follow-state is RE-ENGAGED, which is the half a pin
  // alone cannot do: geometry moves in both directions, and a change that
  // brings the edge back under a reader who had left it must be read as
  // arriving at the bottom. See the body.
  //
  // The window's observer (`useOverviewWindow`) watches the scroller for its
  // own box (the viewport) and every cell for theirs (the content), which
  // together are every way this column's scroll height can change, and calls
  // this from each delivery once the window's ledger has taken it. It is held
  // by the motion gate, so a pin it makes lands after a settle, not in it.
  const isFollowing = useCallback((): boolean => followingRef.current, []);
  const onGeometry = useCallback(
    (el: HTMLDivElement): void => {
      if (followingRef.current) {
        pinToBottom(el);
      } else {
        // The other direction, and the one a resize is the only cause of: a
        // geometry change can put the live edge back under the eye without
        // any scroll event to say so. The rail animates from Stack to Split
        // and the column gets taller than its content; a pane drag does the
        // same; a collapsing row shortens the content under a reader who was
        // above it, and the browser clamps `scrollTop` silently. In each of
        // those the reader ends up AT the bottom while this card still
        // believes they are away from it — so the button hovers over the
        // newest post offering to take them where they already are, and the
        // next post does not follow. Re-read the geometry instead of
        // remembering it — and where the read says the edge is back under the
        // eye, close the slack the same way the following branch does, so
        // "following" always means resting ON the edge rather than within
        // 24px of it.
        const back = atBottom(el);
        setFollowing(back);
        if (back) pinToBottom(el);
      }
      prevScrollHeightRef.current = el.scrollHeight;
      prevScrollTopRef.current = el.scrollTop;
      schedulePinnedHeader();
    },
    [setFollowing, atBottom, pinToBottom, schedulePinnedHeader],
  );

  // ---- The window ----
  //
  // The column mounts the posts near the scrollport and stands spacers in for
  // the rest; the spacers keep `scrollHeight` and `scrollTop` exact, which is
  // all this card's follow, prepend and paging models read.
  const {
    column,
    renderColumn,
    ledger,
    metrics,
    estimateExtent,
    scrollTick,
    noteTopPost,
    holding,
    releaseHold,
  } = useOverviewWindow(scrollRef, posts, { isFollowing, onGeometry });
  noteTopPostRef.current = noteTopPost;

  // Cold-boot restore, the half `captureRegionScrolls` cannot do alone.
  //
  // `CardHost` saves this scroller by key and replays the saved `scrollTop`
  // on every path that rebuilds the card — Maker ▸ Reload, a cross-pane move,
  // an HMR remount — and it RETRIES that write on every subtree mutation
  // until the position sticks. For a column that was resting on the live edge
  // the saved pixel is the bottom AS IT WAS: the Overview keeps growing while
  // the bag sits, so replaying it lands the reader in the middle of history
  // with the jump button up, and the retry loop re-lands them there each time
  // a post arrives. That is the same trap `TugListView` documents, and this
  // takes the same way out — the at-bottom case is claimed here and answered
  // by re-pinning to the edge that exists now.
  //
  // Only that case. A reader parked in history saves no `atBottom` meta, and
  // the un-preventDefaulted event falls through to the host's raw write,
  // which is the correct restore for a position the reader chose. [L03] — the
  // listener must be live before the first restore beat, which arrives in the
  // same commit as the mount.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el === null) return;
    // Publish the state the card is CONSTRUCTED in. `followingRef` starts
    // true, and a column that is never scrolled would otherwise be saved with
    // no meta at all — the one case this whole path exists for.
    setFollowing(followingRef.current);
    const onRegionScrollSet = (event: Event): void => {
      const meta = (event as CustomEvent<{ meta?: unknown }>).detail.meta;
      const savedAtBottom =
        typeof meta === "object" &&
        meta !== null &&
        (meta as { atBottom?: unknown }).atBottom === true;
      if (!savedAtBottom) return;
      event.preventDefault();
      setFollowing(true);
      pinToBottom(el);
    };
    el.addEventListener("tug-region-scroll-set", onRegionScrollSet);
    return () => {
      el.removeEventListener("tug-region-scroll-set", onRegionScrollSet);
    };
  }, [setFollowing, pinToBottom]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el === null) return;
    const firstKey = column.firstKey;
    // A prepend leaves the old first post in the column, below what arrived.
    // A new first key with the old one gone is the front trim at the row cap,
    // and that is not a prepend: the column's growth then is the post that
    // arrived at the bottom less the one that left the top, and pushing by it
    // walked the reader by a post at every arrival. The window's drain hold
    // owns the reader's line across a trim.
    const prevFirst = prevFirstKeyRef.current;
    const prepended =
      prevFirst !== null &&
      firstKey !== null &&
      firstKey !== prevFirst &&
      overviewPostsRef.current.some((p) => p.key === prevFirst);
    if (followingRef.current) {
      // [L06]: following the newest post is a scroll write, not React state.
      pinToBottom(el);
    } else if (prepended && !holding()) {
      // Older history arrived above the reader. Push the viewport down by
      // exactly what was inserted, so the line being read stays under the
      // eye. Guarded on `followingRef` because the follow effect above owns
      // `scrollTop` in the other case, and one property cannot have two
      // owners — in practice a reader up in history is never following, so
      // the guard states that invariant rather than adding a condition.
      // A drain hold owns it too: posts prepended with heights still to
      // measure are held by the window, which re-lands the reader's post as
      // they resolve.
      //
      // WebKit's scroll anchoring may have done it already: the commit's
      // layout moved `scrollTop` on its own to keep the anchor post under
      // the eye. Whatever it moved since this card last saw the position is
      // taken off the push, or the insert is counted twice (at0367).
      const anchored = el.scrollTop - prevScrollTopRef.current;
      el.scrollTop += overviewPrependPush(el.scrollHeight - prevScrollHeightRef.current, anchored);
    }
    prevScrollHeightRef.current = el.scrollHeight;
    prevScrollTopRef.current = el.scrollTop;
    prevFirstKeyRef.current = firstKey;
    // Keyed on the posts as rendered, not as stored: a post that arrived
    // under a held commit is followed by the commit after the gate opens,
    // which renders it, and keying on the data would see no change there.
    // `pendingRequestId` is a dependency because the in-flight wave is a ROW:
    // it mounts under the last post and pushes the live edge down exactly as
    // an arriving post does. Without it the placeholder for the answer the
    // reader just asked for could appear below the fold.
  }, [column.firstKey, column.lastKey, pendingRequestId, pinToBottom, holding]);

  // Annotation gestures — the Session transcript's own delegated layer,
  // `useAnnotationClicks`, mounted over the Overview's scroller. The atoms
  // here are FULLY stamped (payload dataset, not just a kind), so the layer
  // reads a real payload back off whatever element the press lands on. The
  // insert target is the composer at the bottom of this rail, so a click that
  // seeds a prompt seeds THIS one; a slash or shell command still declines,
  // because the Overview target offers no `insertCommand` and the Overview
  // protocol has no commands to run.
  useAnnotationClicks(scrollRef, { insertTarget: overviewInsertTarget() });

  // A selection made in a post extends as the transcript's does: ⇧-click and
  // the ⇧-arrow family, whatever holds DOM focus. [L03] — live before the
  // first press it services.
  useLayoutEffect(() => {
    const root = scrollRef.current;
    if (root === null) return;
    return attachSelectionExtension(root);
  }, []);

  const onScroll = (): void => {
    const el = scrollRef.current;
    if (el === null) return;
    // A scroll EVENT is not a scroll GESTURE. Pinning writes `scrollTop`, and
    // the event that write queues is delivered on a later frame, against
    // whatever the column has become in the meantime — one post taller, one
    // settled paragraph taller — so the position it carries reads as "away
    // from the bottom" when nobody moved anything. Reading that back as the
    // reader leaving is how a following column silently stopped following,
    // permanently: the re-engage branch of the resize observer only fires on
    // a geometry change that brings the edge back, and growth never does.
    //
    // So only a scroll that went UP from where this card last pinned, by more
    // than the slack, can disengage. Content growing under a pin leaves
    // `scrollTop` where the pin put it — the pin is the reference, not the
    // bottom, and the bottom has already moved. A reader's wheel-up is below
    // it by however far they scrolled, which is the one thing that means they
    // left. "Below it" is never one pixel: a `scrollTop` re-rounded under the
    // pin as the column grows reads as below it too, and that alone was enough
    // to drop the follow. See `overviewReaderLeftEdge`.
    if (!followingRef.current) {
      setFollowing(atBottom(el));
    } else if (
      overviewReaderLeftEdge({
        scrollTop: el.scrollTop,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        pinTop: pinTopRef.current,
        pinClientHeight: pinClientHeightRef.current,
        slack: FOLLOW_SLACK_PX,
      })
    ) {
      setFollowing(false);
    }
    // The reader's line as of this scroll, for a page that lands before the
    // next frame's pass: see `readTopPost`, and `prevScrollTopRef`.
    readTopPost(el);
    prevScrollTopRef.current = el.scrollTop;
    // Near the top, ask for the page before this one. The store owns every
    // guard — nothing to ask for, nothing to anchor on, a request already
    // out — because this fires many times per scroll gesture.
    if (el.scrollTop < LOAD_OLDER_PX) getOverviewStore()?.loadOlder();
    // And re-window against where the scroll put the reader.
    scrollTick();
    schedulePinnedHeader();
  };

  /**
   * The affordance's own gesture: back to the live edge, and following again.
   *
   * `setFollowing` FIRST, so the write below is already the act of a
   * following column rather than a jump that the next arriving post has to
   * re-decide. The scroll then fires `onScroll`, which reads the landing
   * position and confirms it — a jump that somehow lands short corrects
   * itself rather than leaving the button hidden over a column that is not at
   * its edge.
   */
  const jumpToBottom = useCallback((): void => {
    const el = scrollRef.current;
    if (el === null) return;
    releaseHold();
    setFollowing(true);
    pinToBottom(el);
  }, [setFollowing, pinToBottom, releaseHold]);

  /**
   * Home and ⌃⇧⌘[ — the top of the loaded column, the mirror of
   * {@link jumpToBottom}, as the Session card's `FIRST_TURN` is the mirror of
   * its `LAST_TURN`.
   *
   * Follow-bottom is released FIRST, so the write below is the reader leaving
   * the live edge and no arriving post pulls them back down. The top is the
   * top of what is loaded: landing there is under `LOAD_OLDER_PX`, so the
   * scroll that write fires asks for the page before it, and that page goes
   * in above the reader with the reading line held, as any reader's scroll to
   * the top would have it. A second press goes on to the new top.
   */
  const jumpToTop = useCallback((): void => {
    const el = scrollRef.current;
    if (el === null) return;
    releaseHold();
    setFollowing(false);
    el.scrollTop = 0;
  }, [setFollowing, releaseHold]);

  /**
   * Step the column one POST — the Session transcript's ⌃⌘[ / ⌃⌘], read here.
   *
   * The selection is the transcript's own
   * ({@link computePageNavigation}): the entry currently flush at the top is
   * the current one, down advances to the next and pins its top flush, up
   * snaps a mid-entry view back to the current entry's top before stepping
   * past it, and a down press already on the last entry means the live
   * bottom. Sharing that function is the point — a second rule for what "the
   * next post" means would be a second navigation model on one gesture.
   *
   * The geometry is read from real rects wherever a post is mounted. A post
   * the window left out has no rect, so its top comes from the ledger, with
   * the column's `row-gap` and the first post's margin counted in — those
   * belong to no cell's box, and a sum that left them out would drift by a
   * gap per post. A step to an unmounted post is the same `scrollTop` write,
   * and the window mounts it on the tick the scroll brings.
   *
   * The scroll is a plain `scrollTop` write ([L06]) — the Overview's column is
   * an ordinary scroller, not a `SmartScroll`-driven list view — and the
   * follow-bottom intent is this card's follow-state, set through its one
   * writer so the affordance and the saved scroll-state move with it. The
   * press states its intent rather than leaving `onScroll` to infer it from
   * where the write happened to land.
   */
  const pageByPost = useCallback((direction: "up" | "down"): void => {
    const el = scrollRef.current;
    if (el === null) return;
    // Layout px, so the final delta lands in `scrollTop` as it reads.
    const portTop = layoutRectOf(el).top;
    const firstMargin = metrics.current?.firstMargin ?? 0;
    // A post the window has never measured stands in at the estimate, as it
    // does in its spacer.
    const estimate = estimateExtent();
    const mounted = new Map<string, HTMLElement>();
    for (const cell of el.querySelectorAll<HTMLElement>(":scope > .overview-cell")) {
      const key = cell.dataset.postKey;
      if (key !== undefined) mounted.set(key, cell);
    }
    const posts = overviewPostsRef.current;
    const tops = overviewCellTops(
      posts.map((p) => ledger.get(p.key) ?? estimate),
      firstMargin,
      el.scrollTop,
    ).map((top, i) => {
      const cell = mounted.get(posts[i]!.key);
      return cell === undefined ? top : layoutRectOf(cell).top - portTop;
    });
    // The in-flight answer's placeholder is a row of the column too.
    const pending = el.querySelector<HTMLElement>(":scope > .overview-cell[data-pending]");
    if (pending !== null) tops.push(layoutRectOf(pending).top - portTop);
    const result = computePageNavigation({
      direction,
      cellTops: tops,
    });
    if (result.kind === "none") return;
    // The press moves the reader, so a drain hold no longer speaks for them.
    releaseHold();
    if (result.kind === "bottom") {
      setFollowing(true);
      pinToBottom(el);
      return;
    }
    const targetTop = tops[result.index];
    if (targetTop === undefined) return;
    setFollowing(false);
    el.scrollTop += targetTop;
  }, [setFollowing, pinToBottom, ledger, metrics, estimateExtent, releaseHold]);

  /** One post of the column, as the window renders it. */
  const renderPost = (post: OverviewPostEntry): React.ReactElement => (
    <OverviewPostRow
      key={post.key}
      post={post}
      root={rootFor(post.projectDir)}
      formats={formats}
      refVersion={refVersion}
    />
  );

  // ⌃⌘[ / ⌃⌘] — the Session card's transcript chord, on this card's column.
  //
  // The commands are `PREVIOUS_TURN` / `NEXT_TURN` from the registry, routed
  // `key-card`: the chord is delivered to whichever card the user is in, and a
  // card answers it by registering a handler on its `card-content` responder.
  // So this is the whole wiring — no second binding, no chord of its own, and
  // it works from anywhere focus sits in the rail, the composer included.
  //
  // Their menu items are the Session menu's and validate on a session card
  // being frontmost, so with the Overview frontmost those rows dim. That is
  // exactly what `disabledChord: "detach"` is for: the dimmed item releases
  // the key equivalent, the chord reaches the web view, and the key card —
  // this one — is asked. The registry's own comment calls that the shadowable
  // case; this card is a shadow.
  const {
    ResponderScope: CardContentResponderScope,
    responderRef: cardContentResponderRef,
  } = useResponder({
    id: `${cardId}-card-content`,
    kind: "card-content",
    actions: {
      [TUG_ACTIONS.PREVIOUS_TURN]: () => {
        pageByPost("up");
      },
      [TUG_ACTIONS.NEXT_TURN]: () => {
        pageByPost("down");
      },
      // Home and ⌃⇧⌘[ — the top of the loaded column.
      [TUG_ACTIONS.FIRST_TURN]: () => {
        jumpToTop();
      },
      // The jump-to-latest button's press, End and ⌃⇧⌘] — the column's live
      // edge.
      [TUG_ACTIONS.LAST_TURN]: () => {
        jumpToBottom();
      },
      // The `⋯` menu's Clear, after its confirm popover. The title bar
      // sends it here, to this card's content, in this card's own page.
      [TUG_ACTIONS.CLEAR_OVERVIEW]: () => {
        getOverviewStore()?.clearView();
      },
    },
  });

  return (
    <CardContentResponderScope>
      <div
        ref={cardContentResponderRef as (el: HTMLDivElement | null) => void}
        className="overview-card"
        data-slot="overview-card"
        data-testid="overview-card"
        data-overview-card-id={cardId}
        // Focusable root so `transferFocusForActivation` → `applyBagFocus` has a
        // target to land the ring on when the card is focused.
        tabIndex={-1}
      >
        {/* The transcript's REGION, not the scroller: the jump affordance
            floats over the column, so it needs a positioned ancestor that
            does not scroll with what it floats over. The session card's
            `.control-bar-region` plays the same part for the same
            reason. */}
        <div className="overview-transcript-region">
          <div
            className="overview-transcript"
            data-testid="overview-transcript"
            data-tug-scroll-key="overview-transcript"
            ref={scrollRef}
            onScroll={onScroll}
          >
            {posts.length === 0 ? (
              <TugStateLine
                className="overview-empty"
                kind={status === "ready" ? "empty" : "busy"}
                role="status"
              >
                {status === "ready" ? "None" : "Loading…"}
              </TugStateLine>
            ) : (
              renderColumn(renderPost)
            )}
            {pendingRequestId !== null ? (
              // [L26]: keyed exactly as the answer will be, so the placeholder
              // becomes the answer in place rather than being torn down and a new
              // row built where it stood.
              <div
                key={`req:operator:${pendingRequestId}`}
                className="overview-cell"
                data-author="operator"
                data-pending=""
                data-testid="overview-pending-row"
              >
                <TugTranscriptEntry
                  className="overview-post"
                  density="compact"
                  pinHeader={false}
                  controlsLayout="column"
                  participant="operator"
                  identifier={AUTHOR_LABEL.operator}
                  // The transcript's in-flight wave, not a sentence: "working" is
                  // said in the Session card's language, the same three bars its
                  // own Z1C paints while a turn runs.
                  body={
                    <div className="overview-post-pending">
                      <TugProgressIndicator
                        variant="wave"
                        state="running"
                        tone="inherit"
                        aria-label="Working…"
                        aria-live="polite"
                        data-testid="overview-pending-wave"
                      />
                    </div>
                  }
                />
              </div>
            ) : null}
          </div>
          <OverviewPinnedHeader
            ref={pinnedHeaderRef}
            store={topPostStore}
            posts={posts}
            formats={formats}
            onTopChange={placePinnedHeader}
          />
          {/* Mounted unconditionally ([L26]) — the show / hide is the CSS fade
            on `data-visible`, which `setFollowing` writes. Mounting it behind
            the condition would make every arrival at and departure from the
            live edge a React reconciliation. */}
          <TugJumpToBottomButton ref={jumpButtonRef} />
        </div>
        <div
          className="overview-composer-slot"
          data-testid="overview-composer-slot"
        >
          <OverviewComposer pending={pendingRequestId !== null} />
        </div>
      </div>
    </CardContentResponderScope>
  );
}

/**
 * `@` file completion for the composer, against the bootstrap workspace: the
 * Overview is app-wide, so it has no per-card project binding; an unrooted
 * FILETREE query falls through to tugcast's bootstrap workspace, which is the
 * right default for a channel that narrates the whole app. Lazy singleton —
 * one feed subscription however many times the card mounts.
 */
let _fileCompletionProvider: CompletionProvider | null = null;
let _fileCompletionStore: FileTreeStore | null = null;
function overviewFileCompletionProvider(): CompletionProvider {
  if (_fileCompletionProvider !== null) return _fileCompletionProvider;
  const conn = getConnection();
  if (conn === null) return ((_q: string) => []) as CompletionProvider;
  const feedStore = new FeedStore(conn, [FeedId.FILETREE]);
  _fileCompletionStore = new FileTreeStore(feedStore, FeedId.FILETREE);
  _fileCompletionProvider = _fileCompletionStore.getFileCompletionProvider();
  return _fileCompletionProvider;
}

/**
 * The composer's whole `@` provider: those files, then sessions and commits.
 * The Overview has no project and no session of its own, so nothing ranks a
 * session ahead by project, none is left out as the one being typed in, and
 * commits are the bootstrap workspace's — the same repository the files are
 * read from. A lazy singleton with the file provider's lifetime: the card is
 * app-wide, so what it holds on the connection is held for the page.
 */
let _mentionProvider: CompletionProvider | null = null;
function overviewMentionProvider(): CompletionProvider {
  if (_mentionProvider !== null) return _mentionProvider;
  if (getConnection() === null) return overviewFileCompletionProvider();
  _mentionProvider = createMentionProvider({
    files: overviewFileCompletionProvider(),
    projectDir: () => overviewCompletionRoot() ?? "",
    ownSessionId: () => null,
  }).provider;
  return _mentionProvider;
}

/**
 * The absolute directory an `@` mention in the Overview's composer is
 * relative to — the bootstrap workspace, learned from the answers the
 * completion provider above is reading anyway ([B10]).
 *
 * It is the same store, so the root a chip's gestures address against and the
 * root its value was counted from cannot disagree; naming the directory a
 * second way here would be a second chance to name it wrong. `null` until an
 * answer has landed, which resolves as the honest unresolved rather than as a
 * guess.
 */
function overviewCompletionRoot(): string | null {
  return _fileCompletionStore?.answeredRoot() ?? null;
}

/**
 * The card's editor settings — the user's font, size, and Return policy, read
 * from the same tugbank domain every Session card's composer reads. A lazy
 * singleton for the reason the completion provider is one: the card is
 * app-wide and single-instance, and one store means one tugbank subscription
 * however many times the card mounts.
 */
let _editorStore: EditorSettingsStore | null = null;
function overviewEditorStore(): EditorSettingsStore {
  _editorStore ??= new EditorSettingsStore();
  return _editorStore;
}

/**
 * The composer's own image bytes — what a drop or a paste lands in, between
 * the moment it is composed and the moment the question is sent.
 *
 * A lazy app-scoped singleton for the reason the completion provider and the
 * editor settings are ones: the card is app-wide and single-instance. It is
 * NOT the transcript's store ({@link overviewAttachmentBytesStore}): these are
 * bytes on their way up, keyed by the atom ids the drop pipeline minted, and
 * those are bytes on their way back down, keyed by the paths tugcast rested
 * them at. Two directions, two keyspaces, and a send hands off from one to
 * the other by clearing its entry.
 */
let _composerBytesStore: AtomBytesStore | null = null;
function overviewComposerBytesStore(): AtomBytesStore {
  _composerBytesStore ??= createAtomBytesStore();
  return _composerBytesStore;
}

/**
 * Ask the Operator something — the session prompt-entry's core editing
 * experience, without its session-bound chrome.
 *
 * The shell is {@link TugEntryShell} (the composer/find-bar structural
 * primitive): the CM6 {@link TugTextEditor} substrate as the input area —
 * which brings the clipboard and undo responders with it ([L11]), plus `@`
 * file-atom completion — and the Z5-style submit button alone in the
 * toolbar's trailing slot. Return does here what the user's editor setting
 * says it does in the Session composer — at the shipped `newline` that means
 * Shift+Return submits, and the button says so by wearing the chord ring
 * ([#chord-ring]): dashed while the promise is conditional, solid for exactly
 * as long as Shift is held alone. Atoms flatten to their values on the wire.
 *
 * **Images are attachments, not text.** Dropping or pasting one lands the
 * substrate's whole image pipeline — the same one the Session composer runs:
 * the file is downsampled, its bytes are staged in the composer's bytes store
 * under a freshly minted atom id, an `image-N` chip lands at the caret, and
 * the {@link AttachmentPreview} strip below the field shows the thumbnail
 * with a ✕ on it. That strip is the Session composer's Z4C zone, in this
 * shell's `accessoryRow` slot; the ✕ dispatches `REMOVE_ATTACHMENT` up the
 * chain and this component answers it ([L11]), because it owns the editor
 * document and the bytes. On submit the bytes ride the question up and the
 * post that comes back names the files they came to rest in.
 *
 * A picture with no words is a question — "what is this?" is what the
 * screenshot is for — so the submit gate is the pair, not the text.
 *
 * Emptiness is the `data-empty` DOM bridge on the shell root, written from a
 * substrate update listener and read by CSS to dim the submit — never React
 * state ([L06], the prompt entry's own technique). An attached image counts
 * as not-empty for it: the button must be live for a question that is only a
 * picture.
 *
 * One question at a time: while an answer is outstanding the field is
 * disabled and says so. The store enforces the same rule — this is the
 * affordance, not the guarantee.
 */
function OverviewComposer({
  pending,
}: {
  pending: boolean;
}): React.ReactElement {
  const editorRef = useRef<TugTextEditorHandle | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  // Hands the draft to the app-scoped holder on every change (set below,
  // beside the draft's preservation); a ref because the update listener
  // closes over it once.
  const forwardDraftRef = useRef<() => void>(() => {});
  // The user's editor settings — the same store the Session card's composer
  // reads, so Return means here whatever it means there ([L02]).
  const editorStore = overviewEditorStore();
  const editorSettings = useSyncExternalStore(
    editorStore.subscribe,
    editorStore.getSnapshot,
  );
  // Bind the shell for the editor CSS-variable cascade
  // (`--tug-font-family-editor` / `--tug-font-size-editor` / the line
  // metrics). The card has one editor, so the shell is the right root; the
  // composer's own rule then takes a pixel off the bound size.
  useLayoutEffect(() => {
    const el = shellRef.current;
    if (el === null) return;
    editorStore.bind(el, () => {});
    return () => editorStore.unbind();
  }, [editorStore]);

  // The chord that fires the send button when a plain Return does not
  // ([#chord-ring]). `resolveEnterAction` flips the base action on Shift, so
  // at the shipped `newline` setting it is SHIFT+Return that submits — and the
  // shell's default ring says so by painting dashed until Shift is held alone.
  // `undefined` (the `submit` setting) leaves the ring solid, which is then
  // true. Derived, never spelled by hand, so the ring and the key agree.
  const returnAction = editorSettings.returnKeyAction;
  const submitChord = returnAction === "newline" ? "shift" : undefined;

  const bytesStore = overviewComposerBytesStore();
  // The live card id, and not `OVERVIEW_CARD_ID`: that is the card's
  // *componentId*, while the dictation store's modal-hold release is keyed on
  // the card id the deck mints each time the rail is shown. Handing over the
  // componentId would name a key nothing registers under, so the release would
  // silently never fire. `null` is the rail put away, and then there is no
  // composer to dictate into.
  const composerCardId = useCardId();
  const dictationFace = useDictationFace(composerCardId ?? "");
  const dictationOwned =
    composerCardId !== null &&
    dictationFace.mode !== "idle" &&
    dictationFace.mode !== "refused";
  // Table T03's "focus leaves the composer", on the entry shell root rather
  // than the field, so the Z5 mic tap does not read as leaving ([F05]).
  useDictationFocusRelease(composerCardId, dictationOwned, shellRef);
  // Table T03's "card dismissed": the rail being put away is this composer's
  // unmount, and `endIfOwnedBy` keeps it from ending a session the Session
  // composer has since taken.
  useLayoutEffect(() => {
    if (composerCardId === null) return;
    return () => {
      dictationStore.endIfOwnedBy(composerCardId, "dismissed");
    };
  }, [composerCardId]);
  // The image atoms currently in the document — external state (CodeMirror's
  // atom field) crossing into React so the strip below the field reflects
  // every drop, paste and delete ([L02]: the update listener is the bridge,
  // the strip is a pure projection of what it publishes).
  const [composeImageAtoms, setComposeImageAtoms] = React.useState<
    readonly AtomSegment[]
  >([]);
  // Structural key of that list, so a keystroke does not re-render the strip.
  // A ref because the listener closes over it exactly once — the substrate
  // reads `extensions` at mount and never again.
  const composeAtomsKeyRef = useRef("");
  // The atoms and images the document held at the last walk, so a keystroke
  // beside the chips reads emptiness without walking again.
  const composeAtomCountRef = useRef(0);
  const composeImageCountRef = useRef(0);

  // The one extension the composer contributes: the `data-empty` bridge and
  // the strip's atom sync, on the same update. They are one listener because
  // they answer the same question — what is in the document now — and
  // emptiness has to account for a picture: a question that is only an image
  // must not dim its own send button.
  const substrateBridge = useMemo(
    () =>
      EditorView.updateListener.of((update) => {
        if (!update.docChanged) return;
        // The walk runs only when the change could have moved which atoms
        // stand; a keystroke beside the chips keeps the strip as it was.
        if (
          !atomsMayHaveChanged(update) &&
          update.state.field(atomDecorationField).size === composeAtomCountRef.current
        ) {
          setAttributeOnChange(
            shellRef.current,
            "data-empty",
            String(update.state.doc.length === 0 && composeImageCountRef.current === 0),
          );
          forwardDraftRef.current();
          return;
        }
        const positioned = getAtomsInState(update.state);
        composeAtomCountRef.current = positioned.length;
        // Numbered by position in the document rather than by the label the
        // atom stored, so the strip reads right the instant one is added or
        // removed — before the chips themselves are renumbered.
        const images = positioned
          .map((p) => p.segment)
          .filter((segment) => segment.type === "image")
          .map((segment, i) => {
            const name = `image-${i + 1}`;
            return segment.label === name && segment.value === name
              ? segment
              : { ...segment, label: name, value: name };
          });
        let key = "";
        for (const atom of images) key += `${atom.id ?? ""}|${atom.label}|`;
        if (key !== composeAtomsKeyRef.current) {
          composeAtomsKeyRef.current = key;
          setComposeImageAtoms(images);
        }
        composeImageCountRef.current = images.length;
        setAttributeOnChange(
          shellRef.current,
          "data-empty",
          String(update.state.doc.length === 0 && images.length === 0),
        );
        forwardDraftRef.current();
      }),
    [],
  );

  const completionProviders = useMemo<Record<string, CompletionProvider>>(
    () => ({ "@": overviewMentionProvider() }),
    [],
  );

  // The roots an `@` mention's value is addressed against, for the atoms the
  // substrate stamps ([B10]). A mention's value is root-relative — that is
  // what the file index reports — while every gesture on the chip speaks
  // absolute only, so without this a chip in this field carried no payload at
  // all: `payloadForAtom` returns null for a relative value with no root, and
  // an inert chip offers neither Open nor Reveal ([F08], read from the code
  // rather than inferred).
  //
  // Read live at atom-mount time ([L07]) rather than frozen: the root arrives
  // with the first FILETREE answer, which may land after a chip already has.
  // There is no `cwd` half to give — that is a session's, and this composer
  // has no session.
  const atomPathRoots = useCallback(
    (): AtomPathRoots => ({ projectDir: overviewCompletionRoot(), cwd: null }),
    [],
  );

  // An image that could not be attached says so where the question is being
  // asked — in the field's own placeholder-adjacent notice row — and clears
  // on the next document change. The Session card raises a pane bulletin for
  // this; the Overview has no pane chrome of its own to raise one in, and a
  // notice inside the composer is where the reader is already looking.
  const [attachmentError, setAttachmentError] = React.useState<string | null>(
    null,
  );
  const onAttachmentError = useCallback((message: string): void => {
    setAttachmentError(message);
  }, []);
  useLayoutEffect(() => {
    if (attachmentError === null) return;
    setAttachmentError(null);
    // Cleared by the next composition change, which is what `composeImageAtoms`
    // moving means — a successful attach, or the removal of the chip that
    // landed in place of the rejected one.
  }, [composeImageAtoms]); // eslint-disable-line react-hooks/exhaustive-deps -- cleared by the next composition change, per the note above

  // [L11] responder side of the strip's ✕: this component owns the editor
  // document and the composer's bytes, so it is what performs a removal the
  // preview's controls only ask for.
  const removeAttachment = useCallback(
    (atomId: string): void => {
      const view = editorRef.current?.view() ?? null;
      if (view !== null) removeAtomById(view, atomId);
      bytesStore.delete(atomId);
    },
    [bytesStore],
  );
  // The composer's submit, which is rebuilt every render and defined below;
  // ⇧⌘D's send fires after the host's `ended` and reads it here ([L07]).
  const submitRef = useRef<() => void>(() => {});

  // The composer's find bar ([B03]) — the Overview's first — opened by ⌥⌘F
  // with the caret here and docked under the shell. Its session lives with
  // the bar, so closing it ends the search.
  const [findOpen, setFindOpen] = useState(false);
  const findBarRef = useRef<TugComposerFindBarHandle | null>(null);
  const findOpenRef = useRef(findOpen);
  findOpenRef.current = findOpen;
  const openFind = useCallback((): void => {
    if (findOpenRef.current) findBarRef.current?.focusQuery();
    else setFindOpen(true);
  }, []);
  const closeFind = useCallback((): void => {
    // Only a bar that held the keyboard hands it back to the field.
    const heldKeyboard = findBarRef.current?.holdsKeyboard() ?? false;
    setFindOpen(false);
    if (heldKeyboard) editorRef.current?.focus();
  }, []);
  // The bar's dismissal arrives as `close-find` ([L11]); this host answers it.
  const ComposerFindHost = useFindBarHost(closeFind);
  const getFindView = useCallback(
    (): EditorView | null => editorRef.current?.view() ?? null,
    [],
  );

  const { ResponderScope: ComposerResponderScope, responderRef } = useResponder({
    id: "overview-composer",
    actions: {
      // ⌥⌘F — find and replace in the question being typed. Always claimed
      // with the caret here; `validateAction` enables it from the field's own
      // read-only state, so a waiting composer leaves the item disabled.
      [TUG_ACTIONS.FIND_REPLACE]: openFind,
      // ⌘G / ⇧⌘G with the caret in the question step its own find bar. The
      // Overview has no transcript, so there is no other search for them to
      // mean; with the bar closed they are validated off below.
      [TUG_ACTIONS.FIND_NEXT]: () => {
        findBarRef.current?.findNext();
      },
      [TUG_ACTIONS.FIND_PREVIOUS]: () => {
        findBarRef.current?.findPrevious();
      },
      // ⌥⌘G / ⌥⇧⌘G with the caret in the question rather than in its find
      // bar, which answers them itself. Gated below on the bar's replace row.
      [TUG_ACTIONS.FIND_REPLACE_NEXT]: () => {
        findBarRef.current?.replaceNext();
      },
      [TUG_ACTIONS.FIND_REPLACE_ALL]: () => {
        findBarRef.current?.replaceAll();
      },
      [TUG_ACTIONS.REMOVE_ATTACHMENT]: (event) => {
        if (typeof event.value !== "string") return;
        removeAttachment(event.value);
      },
      // ⌘D — the mic on a key ([B01]), under exactly the three conditions
      // that mount the Z5 button: a card id, a `dictation` handle on the
      // insert target, and the host's own handler. The rail put away has no
      // card id and so claims no chord, which is the same gate the button
      // renders under.
      ...(composerCardId !== null &&
      overviewInsertTarget().dictation !== undefined &&
      isDictationAvailable()
        ? {
            [TUG_ACTIONS.TOGGLE_DICTATION]: (): void => {
              const handle = overviewInsertTarget().dictation;
              if (handle === undefined) return;
              dictationStore.toggle(composerCardId, composerCardId, handle);
            },
          }
        : {}),
      // ⇧⌘D — finish the mic and send what it heard, registered only while
      // this composer owns it, so the walk is the menu item's gate.
      ...(dictationOwned && composerCardId !== null
        ? {
            [TUG_ACTIONS.STOP_DICTATION_AND_SEND]: (): void => {
              dictationStore.finishThen(composerCardId, () => {
                submitRef.current();
              });
            },
          }
        : {}),
      // Escape closes a live mic first ([P09]). Spread in conditionally,
      // because the chain marks an action handled iff the key is present — an
      // unconditional handler would swallow the Escape the editor's own
      // completion dismiss needs when there is no mic to close.
      ...(dictationOwned && composerCardId !== null
        ? {
            [TUG_ACTIONS.CANCEL_DIALOG]: (): void => {
              dictationStore.endIfOwnedBy(composerCardId, "escape");
            },
          }
        : {}),
    },
    // Find and Replace… reads the field's view at the moment the menu asks;
    // the undo-menu plugin requests a recompute when its read-only moves.
    validateAction: (action) => {
      if (action === TUG_ACTIONS.FIND_REPLACE) {
        const view = editorRef.current?.view() ?? null;
        return view !== null && !view.state.readOnly;
      }
      if (
        action === TUG_ACTIONS.FIND_REPLACE_NEXT ||
        action === TUG_ACTIONS.FIND_REPLACE_ALL
      ) {
        return findBarRef.current?.replaceShown() ?? false;
      }
      if (action === TUG_ACTIONS.FIND_NEXT || action === TUG_ACTIONS.FIND_PREVIOUS) {
        return findBarRef.current !== null;
      }
      return true;
    },
  });

  // A jot dropped on the composer — over the field or its chrome — makes the
  // field first responder, ready for Shift-Return
  // (focus-language.md § Drag and the keyboard).
  const landJotDrop = useCallback((): void => {
    overviewInsertTarget().raise();
    editorRef.current?.focusKeepingSelection();
  }, []);

  // The composer's drop surface, the Session entry's own — so a jot dragged
  // out of the Jots card lands here at the drop point, with the same accept
  // ring and drop caret an image gets ([B08]). No `onFiles`: an image over
  // this composer is the substrate's own host-level pipeline, which already
  // runs, and the rail's chrome takes no file drop of its own.
  const composerDropView = useCallback(
    (): EditorView | null => editorRef.current?.view() ?? null,
    [],
  );
  const composerDrop = useComposerDrop({
    view: composerDropView,
    insertTarget: overviewInsertTarget(),
    onJotDrop: landJotDrop,
  });

  // ── Prompt history ───────────────────────────────────────────────────────
  //
  // The substrate's keymap already carries the whole gesture set — Cmd-Up and
  // Cmd-Down at the document edges, Opt-Up and Opt-Down as a position-
  // independent walk — and walks whatever provider the host passes. The
  // Overview passed none, which is the only reason it had no history. So it
  // becomes a client of the one store the Session cards share, keyed on the
  // card id as a synthetic session and on its own route, so its corpus is its
  // own and no Overview question is ever recalled inside a session ([B03]).
  //
  // The corpus is machine-global, and that is right: the ledger is global by
  // doctrine and the Overview narrates the whole app, so a question asked
  // from one project is worth recalling from another ([B04]).
  const historyStore = sharedPromptHistoryStore();
  useSyncExternalStore(historyStore.subscribe, historyStore.getSnapshot);
  // One provider per page, not per mount: the walk it holds — the words
  // typed before arrowing into history — must outlive a remount the way the
  // draft does ([L23]). Across pages the shell's hold carries it.
  const historyProvider = useMemo(
    () => overviewHistoryProvider(historyStore),
    [historyStore],
  );

  // Re-seed the composer's bytes store from stored history attachments, so a
  // recalled prompt shows its pictures and can be sent again after a cold
  // launch. Store→store wiring in a callback ([L22], [L24]): the history
  // store's own subscription, not a `useSyncExternalStore` → effect round
  // trip. Every image atom gets a marker whether or not it has a path —
  // seeding only the path-bearing ones would leave the rest reading as "still
  // processing" — and the path-bearing ones are then handed to rehydration,
  // which reads the original back and replaces the marker with real bytes.
  useLayoutEffect(() => {
    const reseed = (): void => {
      const seeded: Record<
        string,
        { content: string; mediaType: string; path?: string }
      > = {};
      for (const entry of historyStore.getSessionEntries(OVERVIEW_CARD_ID)) {
        for (const atom of entry.atoms) {
          if (atom.type !== "image" || atom.id === undefined) continue;
          if (bytesStore.get(atom.id) !== null) continue;
          bytesStore.put(atom.id, {
            content: "",
            mediaType: "",
            path: atom.path,
          });
          if (atom.path !== undefined) {
            seeded[atom.id] = { content: "", mediaType: "", path: atom.path };
          }
        }
      }
      // After every marker is in place, never during — rehydration re-reads
      // the store to decide whether the atom is still live.
      if (Object.keys(seeded).length > 0) {
        rehydrateDraftAttachments(seeded, bytesStore);
      }
    };
    reseed();
    return historyStore.subscribe(reseed);
  }, [historyStore, bytesStore]);

  // An append that has outlived its fast retry rungs is the user's question
  // not yet on disk. The Session card raises a pane bulletin for this; the
  // Overview has no pane chrome of its own, so it says so in the composer's
  // own notice row — the one an unattachable image already speaks through,
  // which is where the reader is already looking ([B03]).
  useLayoutEffect(
    () =>
      subscribeAppendFailures((notice) => {
        // The channel is app-wide — every composer's outbox publishes to it —
        // and this row speaks for the Overview's field. A session's prompt
        // failing to persist is that card's sentence to say, not this one's.
        if (notice.sessionId !== OVERVIEW_CARD_ID) return;
        const excerpt =
          notice.text.length > 60 ? `${notice.text.slice(0, 60)}…` : notice.text;
        // A failure notice is an event, not a store snapshot, so it cannot be
        // read through the door's `useSyncExternalStore`; `afterGesture` keeps
        // it out of a gesture's first frame should the two coincide.
        afterGesture(() =>
          setAttachmentError(
            `Prompt history isn't saving — still retrying "${excerpt}".`,
          ),
        );
      }),
    [],
  );

  // The rested-path backfill ([B05]). The Overview sends its bytes inline in
  // the question frame rather than through the upload route, so there is no
  // upload receipt to complete a history row from — but the answering post
  // IS that receipt: it comes back keyed by `request_id` with an
  // `attachments` list, in composition order, naming the absolute path
  // tugcast rested each picture at. Patch those paths onto the row's image
  // atoms and a recalled prompt is resubmittable rather than merely legible.
  //
  // A row whose post never comes back — the rail hidden before the answer, a
  // dropped connection — keeps a path-less atom and recalls as legible only,
  // the same degradation the Session accepts for an upload that never landed.
  const restedPathWaitsRef = useRef(
    new Map<string, { historyEntryId: string; atomIds: readonly string[] }>(),
  );
  const restedPathUnsubRef = useRef<(() => void) | null>(null);
  const drainRestedPaths = useCallback((): void => {
    const waits = restedPathWaitsRef.current;
    const posts = getOverviewStore()?.getSnapshot().posts ?? [];
    for (const [requestId, wait] of [...waits]) {
      const question = posts.find(
        (p) =>
          p.requestId === requestId &&
          p.author === "user" &&
          p.attachments.length > 0,
      );
      if (question === undefined) continue;
      wait.atomIds.forEach((atomId, i) => {
        const rested = question.attachments[i];
        if (rested === undefined) return;
        historyStore.patchAtomPath(wait.historyEntryId, atomId, rested.path);
      });
      waits.delete(requestId);
    }
    if (waits.size === 0 && restedPathUnsubRef.current !== null) {
      restedPathUnsubRef.current();
      restedPathUnsubRef.current = null;
    }
  }, [historyStore]);
  const registerRestedPathWait = useCallback(
    (requestId: string, historyEntryId: string, atomIds: readonly string[]) => {
      if (atomIds.length === 0) return;
      restedPathWaitsRef.current.set(requestId, { historyEntryId, atomIds });
      const store = getOverviewStore();
      if (store !== null && restedPathUnsubRef.current === null) {
        restedPathUnsubRef.current = store.subscribe(drainRestedPaths);
      }
      // The echo may already have landed between the send and here.
      drainRestedPaths();
    },
    [drainRestedPaths],
  );
  useLayoutEffect(
    () => () => {
      restedPathUnsubRef.current?.();
      restedPathUnsubRef.current = null;
    },
    [],
  );

  // Whether the held draft has been taken up yet. Until it has, an empty
  // field is not evidence the user discarded anything — it is a composer
  // that has not yet been handed what it is holding — so nothing is
  // forwarded in that window.
  const draftSeededRef = useRef(false);

  // The app-scoped half of the draft's home is the shell's: this module's
  // holder is this page's, and a body's page goes with its card when the rail
  // is hidden. Every change of the words goes to it, and the pictures with
  // them whenever they have moved since the last; nothing goes before the
  // held draft is taken up, for the reason `draftSeededRef` gives.
  //
  // A let-go goes only once this page has said words: the shell's draft may
  // reach a body after its mount, and an empty field before then is not the
  // user discarding it.
  const bytesMovedRef = useRef(true);
  const saidWordsRef = useRef(false);
  forwardDraftRef.current = () => {
    if (!draftSeededRef.current) return;
    const draft = editorRef.current?.captureState() ?? null;
    // Mid-walk the field shows a recalled entry; the words typed before
    // walking are in the walk, so it rides every proposal ([L23]).
    const walk = historyProvider.captureWalk?.() ?? undefined;
    // An empty draft lets the hold go, pictures and all, so the pictures
    // still owe the next draft that has something in it.
    if (isEmptyDraft(draft) && walk === undefined) {
      bytesMovedRef.current = true;
      if (!saidWordsRef.current) return;
      saidWordsRef.current = false;
      forwardOverviewDraft(null);
      return;
    }
    const moved = bytesMovedRef.current;
    bytesMovedRef.current = false;
    saidWordsRef.current = true;
    forwardOverviewDraft(draft, moved ? bytesStore.snapshot() : undefined, undefined, walk);
  };
  useEffect(
    () =>
      bytesStore.subscribe(() => {
        bytesMovedRef.current = true;
        forwardDraftRef.current();
      }),
    [bytesStore],
  );

  // ── Draft preservation ───────────────────────────────────────────────────
  //
  // The user's words are theirs, and a composer that loses them because a rail
  // was put away or the app quit is a defect ([B09]). They are not the card's
  // to keep: hiding the rail destroys the card ([F07], measured), every
  // workspace has an Overview card of its own, and the draft is one. So the
  // card registers no state preservation at all — a per-card bag is how a
  // deleted draft came back from another space's card on every relaunch —
  // and the shell holds the draft and persists it (`overview.draft`;
  // `overview-composer-draft.ts` is where that is written down). The
  // substrate stays `preserveState={false}` below for the same reason.
  //
  // A composer arriving on a rail the user just showed again, or on a
  // relaunch, mounts with the draft they left in it.
  //
  // A passive effect rather than a layout one, and that is the whole of why
  // it works: `restoreEditState` refuses a view whose `contentDOM` is not
  // connected yet, and during the mount commit — where a layout effect runs —
  // it is not. After the paint it is, so the restore takes.
  //
  // In a body the page is the card's, so the draft is the shell's, and its
  // snapshot may reach this page after the mount. It is taken when it comes,
  // unless the field has words of its own by then: the user's typing. Across
  // a relaunch its pictures arrive as references, and the read-back below is
  // what makes them bytes again.
  useEffect(() => {
    const held = overviewDraftHolder.get();
    draftSeededRef.current = true;
    if (held !== null) {
      editorRef.current?.restoreState(held);
      return;
    }
    return takeShellOverviewDraft((shellHeld) => {
      if (overviewDraftHolder.get() !== null) return;
      const editor = editorRef.current;
      if (editor === null || !isEmptyDraft(editor.captureState())) return;
      const restored = coerceOverviewDraftPayload(shellHeld);
      if (restored.attachmentBytes !== undefined) {
        bytesStore.restore(restored.attachmentBytes);
        rehydrateDraftAttachments(restored.attachmentBytes, bytesStore);
      }
      if (restored.historyWalk !== undefined) {
        historyProvider.restoreWalk?.(restored.historyWalk);
      }
      if (restored.draft === null) return;
      overviewDraftHolder.set(restored.draft);
      editor.restoreState(restored.draft);
    });
  }, [bytesStore, historyProvider]);

  const submit = (): void => {
    if (pending) return;
    // Before the draft is read: a submit carries the settled text and never the
    // provisional tail, which the release drops (Table T03).
    if (composerCardId !== null) {
      dictationStore.endIfOwnedBy(composerCardId, "submitted");
    }
    const store = getOverviewStore();
    if (store === null) return;
    const state = editorRef.current?.captureState();
    if (state === undefined) return;
    // Atoms flatten to their values — an `@`-completed path survives as the
    // path the Operator can act on. An image atom is NOT flattened (the
    // builder drops it): its payload is the picture, and it travels as an
    // attachment beside the words rather than as the words `image-1`.
    const text = buildSlashCommandLine(
      state.text,
      state.atoms.map((a) => ({
        position: a.position,
        segment: { type: a.type, value: a.value },
      })),
    ).trim();
    // In document order, which is the order the model is shown them in and
    // the order the post's own strip will draw them. An atom whose bytes are
    // gone contributes nothing rather than an empty image block.
    const sent: string[] = [];
    const attachments: OverviewInputAttachment[] = [];
    for (const atom of state.atoms) {
      if (atom.type !== "image" || atom.id === undefined) continue;
      const bytes = bytesStore.get(atom.id);
      if (bytes === null || bytes.content.length === 0) continue;
      sent.push(atom.id);
      attachments.push({ mediaType: bytes.mediaType, data: bytes.content });
    }
    // The same captured atoms a third time, for their other half. The flattened
    // text says the path in a sentence; these say it as a claim the pipeline can
    // check against the tree before it looks anything up. `file` is the only
    // non-image atom this composer can make — its sole completion source is the
    // `@` file provider — so the type test and "non-image" are the same set.
    const refs: OverviewRef[] = state.atoms
      .filter((a) => a.type === "file" && a.value !== "")
      .map((a) => ({ kind: "file" as const, target: a.value }));
    if (text === "" && attachments.length === 0) return;
    const requestId = store.submitQuestion(text, attachments, refs);
    if (requestId === null) return;
    // Record the question in the Overview's own corpus, keyed on the card id
    // and this composer's route. Captured before the clear below, so the row
    // holds what was asked rather than the empty field that follows it.
    //
    // `projectPath` is the workspace the `@` provider completes against —
    // the bootstrap one, learned from the answers that provider is already
    // reading ([B04]), which is the same root a chip in this field addresses
    // against. Empty until an answer has landed, because an invented path
    // would be worse than none. The row says where the question was asked;
    // nothing recalls by it, so an empty one costs the corpus nothing.
    //
    // Every image atom goes in path-less: the bytes rode the question frame
    // inline, so nothing has rested them yet. The wait registered below is
    // what completes them.
    const historyEntryId = `${OVERVIEW_CARD_ID}-${Date.now()}`;
    historyStore.push({
      id: historyEntryId,
      sessionId: OVERVIEW_CARD_ID,
      projectPath: overviewCompletionRoot() ?? "",
      route: OVERVIEW_HISTORY_ROUTE,
      text: state.text,
      atoms: state.atoms.map((a) => ({
        position: a.position,
        type: a.type,
        label: a.label,
        value: a.value,
        id: a.id,
        ...commitRefField(a.commit),
      })),
      timestamp: Date.now(),
    });
    // In the order the attachments went out, which is the order the post's
    // own list comes back in — that pairing is what makes the patch correct.
    registerRestedPathWait(requestId, historyEntryId, sent);
    // The question comes back off the wire as a post; the field's job is
    // done. `clear` fires the update listener, which resets `data-empty`.
    editorRef.current?.clear();
    // And the draft the field held is spent with it — a question that has been
    // asked must not come back the next time the rail does.
    overviewDraftHolder.set(null);
    // Submitting returns the history cursor to the end of the list, so the
    // next Cmd-Up starts from this question rather than wherever the reader
    // had browsed to. The draft is the now-empty field.
    historyProvider.resetToDraft({ text: "", atoms: [], selection: null });
    // And the bytes' job is done with it: what the post shows from here on is
    // read from where tugcast rested them, not from this store. Holding them
    // would keep every screenshot ever composed alive for the app's life.
    for (const id of sent) bytesStore.delete(id);
  };
  submitRef.current = submit;

  return (
    // The scope is what puts this component on the chain between the preview
    // strip and the card, so the ✕'s `REMOVE_ATTACHMENT` walk finds the thing
    // that owns the document ([L11]).
    <ComposerResponderScope>
    <TugEntryShell
      ref={(el) => {
        shellRef.current = el;
        responderRef(el);
      }}
      className="overview-composer"
      data-slot="overview-composer"
      data-testid="overview-composer"
      data-empty="true"
      {...composerDrop}
      accessoryRow={
        composeImageAtoms.length > 0 || attachmentError !== null ? (
          <div
            className="overview-composer-attachments"
            data-slot="overview-composer-attachments"
            // Chrome, like the toolbar: a click on a tile or its ✕ must not
            // take the keyboard away from the field being typed in.
            data-tug-focus="refuse"
          >
            {composeImageAtoms.length > 0 ? (
              <AttachmentPreview
                atoms={composeImageAtoms}
                bytesStore={bytesStore}
                deletable
                // The rail's tier, the same one the posts above wear — a
                // picture must not change size when it is sent.
                density="compact"
                data-testid="overview-composer-attachment-strip"
                focusGroup={OVERVIEW_FOCUS_GROUP}
                // After the field, the mic and the send button — the three
                // stops a question is asked with.
                focusOrderBase={3}
              />
            ) : null}
            {attachmentError !== null ? (
              <TugLabel
                size="xs"
                role="danger"
                className="overview-composer-attachment-error"
                data-testid="overview-composer-attachment-error"
                aria-live="polite"
              >
                {attachmentError}
              </TugLabel>
            ) : null}
          </div>
        ) : undefined
      }
      toolbarTrailing={
        <>
          {/* The mic, before the send button — so the walk runs field, mic,
              send, tiles (Spec S06). Renders nothing when the rail has no card
              id, which is the rail put away. */}
          {composerCardId !== null && (
            <TugDictationButton
              composerId={composerCardId}
              target={overviewInsertTarget()}
              owner="overview-composer"
              size="sm"
              focusGroup={OVERVIEW_FOCUS_GROUP}
              focusOrder={1}
            />
          )}
          <TugPushButton
            subtype="icon"
            // `sm` — the Find bar's size, not the Session composer's `lg`. Both
            // are one line of entry in a narrow rail, and a 36px button beside a
            // single-line field reads as a button rail with a field above it.
            size="sm"
            iconSize="md"
            emphasis="filled"
            role="action"
            className="overview-composer-send"
            data-testid="overview-composer-send"
            data-tug-entry-default=""
            data-default-chord={submitChord}
            aria-label="Ask the Operator"
            focusGroup={OVERVIEW_FOCUS_GROUP}
            focusOrder={2}
            disabled={pending}
            onClick={submit}
            icon={<ArrowUp size={16} strokeWidth={2.5} />}
          />
        </>
      }
    >
      <TugTextEditor
        ref={(delegate) => {
          editorRef.current = delegate;
          // And the rail's insert target, which is how a menu pick or a click
          // several components away reaches this field. Bound here rather
          // than in an effect so an insert parked against an unmounted
          // composer drains in the same commit the editor arrives in.
          overviewInsertTarget().bind(delegate);
        }}
        className="overview-composer-field"
        data-testid="overview-composer-field"
        variant="flush"
        lineWrap
        markdownTextStyling
        maxRows={8}
        preserveState={false}
        returnAction={returnAction}
        numpadEnterAction={editorSettings.numpadEnterAction}
        placeholder={
          pending
            ? "Waiting for an answer…"
            : "Ask Tug about how the app works or about your projects, recent or historical."
        }
        aria-label="Ask the Operator"
        focusGroup={OVERVIEW_FOCUS_GROUP}
        focusOrder={0}
        disabled={pending}
        completionProviders={completionProviders}
        atomPathRoots={atomPathRoots}
        historyProvider={historyProvider}
        onSubmit={submit}
        extensions={substrateBridge}
        // What turns a dropped or pasted image into an attachment rather than
        // a filename: the substrate's own pipeline downsamples it, stages the
        // bytes here, and lands the chip.
        attachmentBytesStore={bytesStore}
        onAttachmentError={onAttachmentError}
        onJotDrop={landJotDrop}
      />
    </TugEntryShell>
    {findOpen ? (
      <ComposerFindHost>
      <TugComposerFindBar
        ref={findBarRef}
        getView={getFindView}
        cardRootRef={shellRef}
        focusGroup={OVERVIEW_FOCUS_GROUP}
        // Past the field, the mic, the send button and every tile: the bar
        // searches what those stops compose, so it follows them.
        focusOrderBase={100}
        data-slot="overview-composer-find-bar"
        inputTestId="overview-composer-find-input"
        replacementTestId="overview-composer-replace-input"
      />
      </ComposerFindHost>
    ) : null}
    </ComposerResponderScope>
  );
}
