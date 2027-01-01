/**
 * cycles-card-detail — what an opened mark holds on the full-size Cycles &
 * Arcs card, across the card under the mark's row.
 *
 * An entry says everything the product knows about it, in one column. Its
 * header never folds: its whole title and how it stands, with its verbs in
 * the top right corner beside them (`CycleMarkTop`), its named
 * rows (`cycles-card-rows`), what blocks it and what it blocks
 * (`cycle-relations`), and the keeper's account of it. Under the header are
 * its sections, one accordion (`mark-section`): its steps, a summary of how it
 * came about and where it stands, and its conversation. Each folds, and each
 * is carried by its header above or below the others; the order they are set
 * down in is kept for every mark, and what is folded for each mark alone
 * (`cycle-conversation-store`). The verbs and the steps are the ones every
 * cycle surface draws, so they do and look what they do and look elsewhere.
 *
 * A spike or a checklist holds the body every surface opens it to
 * (`SpikeBody`, `ChecklistBody`), and its rows after it. A spike's body heads
 * the mark, since its question says more than its title, and stands the verbs
 * in its corner, where any other entry has them.
 *
 * A sketch holds its full text, with a button that copies it, under its own
 * named rows; then what the sidebar's reading of it holds, from the same parts
 * (`cycle-sketch`): a waiting proposal and its answers, its earlier versions,
 * the keeper's account, and Drop. At its foot is the conversation it came
 * from.
 *
 * Opening a mark shows the keeper's changes to it, so they are marked seen, as
 * they are when the sidebar opens one.
 *
 * Anything with an atom is drawn as that atom, and answers a press as it does
 * anywhere: the arc, the session running it, the commit it joined as, and its
 * brief, whose text is its own document's and is not repeated here. A sketch
 * is its circled letter. Another entry is a link, `18 · Title`; that and a
 * sketch's letter open the mark they name (`onMark`), and with Shift beside
 * the ones that are open.
 *
 * The map draws the frame and the motion (`cycle-map-opening`). What stands
 * inside is a read-only document: its text is selected by a drag and copied,
 * and the atoms in it answer a press and a right-click.
 *
 * An arc also says how it came about: its summary, and the conversation that
 * launched it and the one that worked it. Both are read
 * when it opens, and are drawn together once they are. While it runs, each turn
 * is added as it ends (`keep-reading` holds the reading still). Promised work, which
 * nobody has talked about yet, says what the brief that promised it is for.
 *
 * Laws: [L02] the arc's record, its conversation, a drop's refusal and the seen changes are read
 *       through their hooks; [L16] pairings declared; [L19] component authoring guide;
 *       [L20] the atoms, the verbs and the step list keep their own tokens;
 *       [L31] a Drop that is refused says why under the verbs.
 *
 * @module components/arcs/cycles-card-detail
 */

import "./cycles-card-detail.css";

import React, { useCallback, useContext, useEffect, useMemo, useRef } from "react";

import { arcRecap, recapBrief, type RecapBlock } from "@/components/arcs/arc-recap";
import { ArcRecapView, BriefAtom } from "@/components/arcs/arc-recap-view";
import { ArcStepItems } from "@/components/arcs/arc-step-list";
import {
  cycleEntryNoSteps,
  cycleEntryRows,
  cycleEntryStanding,
  cycleSketchRows,
  cycleStepsWords,
  type CycleEntryRow,
  type CycleSketchRow,
} from "@/components/arcs/cycles-card-rows";
import { KeepReading } from "@/components/arcs/keep-reading";
import { MarkSection, MarkSections, type MarkFoldSection } from "@/components/arcs/mark-section";
import {
  useConversationSection,
  WorkConversationReading,
  WorkConversationScope,
  WorkConversationUnread,
  WorkConversationView,
} from "@/components/arcs/work-conversation-view";
import { BlockCopyButton } from "@/components/tugways/body-kinds/affordances/block-copy-button";
import { recordBody } from "@/components/tugways/cards/session-arc-record";
import { ChecklistBody } from "@/components/tugways/cycle-surface/checklist-body";
import { CYCLE_WORK_GONE, CycleArcVerbs } from "@/components/tugways/cycle-surface/cycle-arc-line";
import { CycleRelations } from "@/components/tugways/cycle-surface/cycle-entry-list";
import { CycleMarkTop } from "@/components/tugways/cycle-surface/cycle-mark-top";
import { CycleNameAtom } from "@/components/tugways/cycle-surface/cycle-name-atom";
import { CycleHostPartsContext, CycleKeeperBlocks, CycleSessionChip, CycleSourceLine, CycleStartedFromLine, CycleWorkedByChips, type CycleHostParts } from "@/components/tugways/cycle-surface/cycle-parts";
import { cycleDropName, type CycleRead, type CycleReadEntry, type CycleReadSketch } from "@/components/tugways/cycle-surface/cycle-read";
import { cycleRelationsAfter, cycleRelationsBefore } from "@/components/tugways/cycle-surface/cycle-relations";
import { CYCLE_SKETCH_DROPPED, CycleSketchDrop, CycleSketchVersions, CycleSketchWant } from "@/components/tugways/cycle-surface/cycle-sketch";
import { SpikeBody } from "@/components/tugways/cycle-surface/spike-body";
import { useCycleEntrySteps } from "@/components/tugways/cycle-surface/use-cycle-entry-steps";
import { TugArcAtom } from "@/components/tugways/tug-arc-atom";
import { TugCommitShaText } from "@/components/tugways/tug-commit-sha-text";
import { TugPressable } from "@/components/tugways/tug-pressable";
import { TugPopupListFrame, TugPopupListScroller } from "@/components/tugways/tug-popup-list";
import { TugSeal } from "@/components/tugways/tug-seal";
import { TugTooltip } from "@/components/tugways/tug-tooltip";
import { useAnnotationClicks } from "@/components/tugways/use-annotation-clicks";
import { useAnnotationMenu } from "@/components/tugways/use-annotation-menu";
import { ReadOnlyTextHostContext, useReadOnlyTextSurface } from "@/components/tugways/use-read-only-text-surface";
import { dataAttributesForPayload } from "@/lib/annotator/payloads";
import { ANNOTATION_CLASS } from "@/lib/annotator/types";
import { atomRegisterVars } from "@/lib/atom-register";
import { useCycleDropRefusal } from "@/lib/cycle-drop";
import type { ArcStep } from "@/lib/changeset-types";
import {
  keepMarkSectionOrder,
  keepStepsShown,
  keepSummaryFolded,
  useMarkSectionOrder,
  useStepsShown,
  useSummaryFolded,
  type MarkSectionName,
} from "@/lib/cycle-conversation-store";
import { markCycleSeen, useCycleSeen } from "@/lib/cycle-seen-store";
import { requestCommitCard } from "@/lib/open-commit-in-card";
import { entrySubject, type ConversationSubject } from "@/lib/work-conversation";
import type { WorkConversation } from "@/lib/work-conversation";
import { briefTexts, useHeldRead, useWorkConversation, type HeldRead } from "@/lib/work-conversation-store";

/** What an opened mark may hold that answers a right-click with a menu of its own: some atoms, and an arc's verbs. */
const PARTS_WITH_MENUS =
  '[data-slot="cycle-atom"], [data-slot="tug-commit-sha-text"], [data-slot="tug-session-identity"], [data-slot="cycle-arc-verbs"]';

/** Everything an opened mark holds: its head, and what stands under it. */
export function CycleOpenedMark(props: CycleMarkBodyProps): React.ReactElement {
  const documentRef = useRef<HTMLDivElement | null>(null);
  const annotation = useAnnotationMenu({ originRef: documentRef });
  const { ResponderScope, responderRef, menu } = useReadOnlyTextSurface(documentRef, {
    annotation,
    ownMenus: PARTS_WITH_MENUS,
  });
  useAnnotationClicks(documentRef, {});
  const setDocument = useCallback(
    (el: HTMLDivElement | null): void => {
      documentRef.current = el;
      responderRef(el);
    },
    [responderRef],
  );
  // A row that names another entry opens it, wherever in the mark it stands.
  const host = useContext(CycleHostPartsContext);
  const { onMark } = props;
  const parts = useMemo((): CycleHostParts => ({ ...host, onMark }), [host, onMark]);
  return (
    <ResponderScope>
      <div ref={setDocument} className="cycles-card-opened" data-slot="cycles-card-opened">
        {/* This is the document, so the markdown in it leaves Select All, Copy and the menu to it. */}
        <ReadOnlyTextHostContext.Provider value={true}>
          <CycleHostPartsContext.Provider value={parts}>
            <CycleMarkHead read={props.read} mark={props.mark} />
            <CycleMarkBody {...props} />
          </CycleHostPartsContext.Provider>
        </ReadOnlyTextHostContext.Provider>
      </div>
      {menu}
    </ResponderScope>
  );
}

/** What heads an opened sketch: what it wants. An entry's body draws its own head, with its verbs in the corner. */
function CycleMarkHead({ read, mark }: { read: CycleRead; mark: string }): React.ReactElement | null {
  const sketch = read.sketches.find((s) => s.key === mark);
  if (sketch === undefined) return null;
  return <MarkTitle>{sketch.want !== "" ? sketch.want : `Sketch ${sketch.letter}`}</MarkTitle>;
}

function MarkTitle({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <span className="cycles-card-mark-title" data-slot="cycles-card-mark-title">
      {children}
    </span>
  );
}

interface CycleMarkBodyProps {
  read: CycleRead;
  /** The opened mark's key: an entry's or a sketch's. */
  mark: string;
  /** Open another mark of this cycle, by its key. */
  onMark: (key: string, beside: boolean) => void;
  /** The body was still waiting on the arc's record or its conversation when it was drawn, and now has it: it may be taller. */
  onSettled: () => void;
}

/** What stands under it. */
function CycleMarkBody({ read, mark, onMark, onSettled }: CycleMarkBodyProps): React.ReactElement | null {
  const seen = useCycleSeen(read.id);
  useEffect(() => {
    const ids = read.keeper.acts.filter((act) => act.on === mark && !seen.has(act.id)).map((act) => act.id);
    if (ids.length > 0) markCycleSeen(read.id, ids);
  }, [read, mark, seen]);
  const entry = read.entries.find((e) => e.key === mark);
  if (entry !== undefined) return <EntryBody read={read} entry={entry} onMark={onMark} onSettled={onSettled} />;
  const sketch = read.sketches.find((s) => s.key === mark);
  return sketch !== undefined ? <SketchBody key={mark} read={read} sketch={sketch} onMark={onMark} onSettled={onSettled} /> : null;
}

/** Tell the card once what a body was waiting to read has been drawn. */
function useSettled(unsettled: boolean, onSettled: () => void): void {
  const waited = useRef(unsettled);
  useEffect(() => {
    if (waited.current && !unsettled) onSettled();
    waited.current = unsettled;
  }, [unsettled, onSettled]);
}

function SketchBody({
  read,
  sketch,
  onMark,
  onSettled,
}: Omit<CycleMarkBodyProps, "mark"> & { sketch: CycleReadSketch }): React.ReactElement {
  const { id } = sketch;
  const subject = useMemo((): ConversationSubject | undefined => (id !== undefined ? { sketch: id } : undefined), [id]);
  const { read: talk, retry } = useWorkConversation(subject);
  useSettled(talk?.status === "reading" && !talk.again, onSettled);
  return (
    <div className="cycles-card-mark" data-slot="cycles-card-mark">
      {sketch.dropped === true ? (
        <div className="cycles-card-mark-standing" data-slot="cycles-card-mark-standing">
          {CYCLE_SKETCH_DROPPED}
        </div>
      ) : null}
      <MarkRows rows={cycleSketchRows(read, sketch)} read={read} onMark={onMark} />
      <MarkSection
        title="Sketch"
        from={
          sketch.text !== "" ? (
            <BlockCopyButton data-slot="cycles-card-mark-copy" aria-label="Copy Sketch" getText={() => sketch.text} />
          ) : undefined
        }
        data-slot="cycles-card-mark-text"
      >
        {recordBody(sketch.text)}
      </MarkSection>
      <CycleSketchWant sketch={sketch} read={read} />
      <CycleSketchVersions sketch={sketch} />
      <CycleKeeperBlocks read={read} on={sketch.key} />
      <CycleSketchDrop sketch={sketch} read={read} />
      {subject !== undefined && talk !== undefined ? (
        <WorkConversationScope cycle={read.id} mark={sketch.key} subject={subject} conversation={talk.status === "read" ? talk.value : undefined}>
          <WorkConversationView read={talk} retry={retry} />
        </WorkConversationScope>
      ) : null}
    </div>
  );
}

/** A mark's named rows. */
function MarkRows({
  rows,
  read,
  onMark,
}: Pick<CycleMarkBodyProps, "read" | "onMark"> & {
  rows: readonly (CycleEntryRow | CycleSketchRow)[];
}): React.ReactElement {
  return (
    <dl className="cycles-card-mark-rows" data-slot="cycles-card-mark-rows">
      {rows.map((row) => (
        <React.Fragment key={row.name}>
          <dt>{row.name}</dt>
          <dd data-row={row.name}>
            <RowContent row={row} read={read} onMark={onMark} />
          </dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

function EntryBody({
  read,
  entry,
  onMark,
  onSettled,
}: Omit<CycleMarkBodyProps, "mark"> & { entry: CycleReadEntry }): React.ReactElement {
  const { steps, record, awaiting } = useCycleEntrySteps(entry, read, true);
  const refusal = useCycleDropRefusal(read.id, cycleDropName(entry));
  const none = cycleEntryNoSteps(entry, steps.length, record);
  // A closed cycle's record has no Drop, and nothing on it acts.
  const { onDrop } = useContext(CycleHostPartsContext);
  const acts = onDrop !== undefined;
  const { n, kind, stub, spike } = entry;
  const subject = useMemo(() => entrySubject(read.id, { n, kind, stub }), [read.id, n, kind, stub]);
  const { read: talk, retry } = useWorkConversation(subject, entry.state === "running");
  const brief = useHeldRead(briefTexts, recapBrief(entry));
  // The recap quotes both, so it waits for both rather than fill in as they come.
  const reading = (talk?.status === "reading" && !talk.again) || brief?.status === "reading";
  const conversation = talk?.status === "read" ? talk.value : undefined;
  const briefText = brief?.status === "read" ? brief.value : undefined;
  const recap = useMemo(
    () => (reading ? [] : arcRecap({ read, entry, conversation, brief: briefText })),
    [reading, read, entry, conversation, briefText],
  );
  useSettled(awaiting || reading, onSettled);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const standing = cycleEntryStanding(entry);
  const body = (
    <div ref={bodyRef} className="cycles-card-mark" data-slot="cycles-card-mark" data-state={entry.state}>
      {spike !== undefined ? (
        <SpikeBody
          spike={spike}
          projectDir={read.projectDir}
          place={{ read, entry }}
          lead={entry.title !== spike.question ? `${entry.title} · ${standing}` : standing}
          acts={acts}
          verbs={<CycleArcVerbs entry={entry} read={read} />}
          verbsAt="corner"
        />
      ) : (
        <CycleMarkTop verbs={<CycleArcVerbs entry={entry} read={read} />}>
          <MarkTitle>{entry.title}</MarkTitle>
          <div className="cycles-card-mark-standing" data-slot="cycles-card-mark-standing">
            {standing}
            {entry.stub?.takenBy !== undefined ? <CycleSessionChip session={entry.stub.takenBy} /> : null}
          </div>
        </CycleMarkTop>
      )}
      {refusal !== null ? (
        <div className="cycles-card-mark-refused" data-slot="cycles-card-mark-refused" role="status">
          {refusal}
        </div>
      ) : null}
      {entry.checklist !== undefined ? (
        <ChecklistBody list={entry.checklist} projectDir={read.projectDir} titled={entry.title} acts={acts} />
      ) : entry.kind !== undefined && spike === undefined ? (
        <div className="cycles-card-mark-standing">{CYCLE_WORK_GONE}</div>
      ) : null}
      <MarkRows rows={cycleEntryRows(read, entry)} read={read} onMark={onMark} />
      {/* What a question blocks is its body's to say, under the control that sets it. */}
      <CycleRelations
        read={read}
        relations={[...cycleRelationsBefore(read, entry), ...(spike === undefined ? cycleRelationsAfter(read, entry) : [])]}
      />
      {steps.length === 0 && none !== null ? <div className="cycles-card-mark-standing">{none}</div> : null}
      <CycleKeeperBlocks read={read} on={entry.key} />
      {reading ? <WorkConversationReading what={subject !== undefined ? "conversation" : "brief"} /> : null}
      <EntrySections read={read} entry={entry} steps={steps} recap={recap} talk={reading ? undefined : talk} />
      {talk !== undefined && !reading ? <WorkConversationUnread read={talk} retry={retry} /> : null}
    </div>
  );
  return subject !== undefined ? (
    <WorkConversationScope cycle={read.id} mark={entry.key} subject={subject} conversation={conversation}>
      <KeepReading of={conversation} within={bodyRef}>
        {body}
      </KeepReading>
    </WorkConversationScope>
  ) : (
    body
  );
}

/**
 * The sections under an entry's header, each drawn only when it has something
 * to hold: its steps, folded to how many are done until they are asked for,
 * its summary, and its conversation. They stand in the order someone set them
 * down in, which is one order for every mark.
 */
function EntrySections({
  read,
  entry,
  steps,
  recap,
  talk,
}: {
  read: CycleRead;
  entry: CycleReadEntry;
  steps: readonly ArcStep[];
  recap: readonly RecapBlock[];
  talk: HeldRead<WorkConversation> | undefined;
}): React.ReactElement | null {
  const order = useMarkSectionOrder();
  const stepsShown = useStepsShown(read.id, entry.key);
  const summaryFolded = useSummaryFolded(read.id, entry.key);
  const conversation = useConversationSection(talk);
  const sections: Record<MarkSectionName, MarkFoldSection | null> = {
    steps:
      steps.length > 0
        ? {
            name: "steps",
            title: cycleStepsWords(steps),
            slot: "cycles-card-mark-steps",
            open: stepsShown,
            onOpenChange: (open) => keepStepsShown(read.id, entry.key, open),
            children: (
              <TugPopupListFrame variant="item" layout="flush">
                <TugPopupListScroller>
                  <ArcStepItems steps={steps} live={entry.state === "running"} />
                </TugPopupListScroller>
              </TugPopupListFrame>
            ),
          }
        : null,
    summary:
      recap.length > 0
        ? {
            name: "summary",
            title: "Summary",
            slot: "cycles-card-mark-summary",
            open: !summaryFolded,
            onOpenChange: (open) => keepSummaryFolded(read.id, entry.key, !open),
            children: <ArcRecapView blocks={recap} projectDir={entry.arcProject ?? read.projectDir} read={read} />,
          }
        : null,
    conversation,
  };
  const drawn = order.flatMap((name) => sections[name] ?? []);
  return <MarkSections sections={drawn} onReorder={keepMarkSectionOrder} />;
}

function RowContent({
  row,
  read,
  onMark,
}: {
  row: CycleEntryRow | CycleSketchRow;
  read: CycleRead;
  onMark: (key: string, beside: boolean) => void;
}): React.ReactElement {
  switch (row.name) {
    case "Cycle":
      return (
        <CycleNameAtom
          id={read.id}
          name={read.name}
          projectDir={read.projectDir}
          atom={{
            emblem: read.emblem,
            tint: read.tint,
            landed: read.landed,
            total: read.total,
            stubs: read.stubs,
            countText: read.landedText,
          }}
        />
      );
    case "Project":
      return (
        <TugTooltip content={row.dir}>
          <span className="cycles-card-mark-words">{row.text}</span>
        </TugTooltip>
      );
    case "Arc":
      return (
        <span className="cycles-card-mark-atoms">
          {row.arc !== undefined ? (
            <TugTooltip content={row.arc} truncated=".tug-session-identity-arc-name">
              <TugArcAtom
                className={ANNOTATION_CLASS}
                name={row.arc}
                data-tug-annotation="arc"
                {...dataAttributesForPayload({
                  kind: "arc",
                  name: row.arc,
                  root: row.root,
                  ...(row.commit !== undefined ? { joinSha: row.commit } : {}),
                })}
              />
            </TugTooltip>
          ) : null}
          {row.session !== undefined ? <CycleSessionChip session={row.session} /> : null}
          {row.commit !== undefined ? <CommitAtom root={row.root} sha={row.commit} /> : null}
        </span>
      );
    case "Session":
      // The row holds session atoms and nothing else, so it publishes the
      // register for an atom standing alone.
      return (
        <span className="cycles-card-mark-atoms cycles-card-mark-alone" style={atomRegisterVars("alone")}>
          <CycleWorkedByChips sessions={row.sessions} />
        </span>
      );
    case "Started from":
      return (
        <span className="cycles-card-mark-atoms">
          <CycleStartedFromLine from={row.from} />
        </span>
      );
    case "Brief":
    case "Promised by":
      return <BriefAtom brief={row.brief} />;
    case "From":
    case "Follows":
    case "Followed by":
      return (
        <span className="cycles-card-mark-list">
          {row.sketches.map((sketch) => (
            <SketchRef key={sketch.key} sketch={sketch} hue={read.hues.get(sketch.letter)} onMark={onMark} />
          ))}
        </span>
      );
    case "Group":
    case "Gate":
      return <span className="cycles-card-mark-words">{row.text}</span>;
    case "Source":
      return (
        <span className="cycles-card-mark-list">
          {row.sources.map((source) => (
            <span key={`${source.session}-${source.turn}`} className="cycles-card-mark-atoms">
              <CycleSourceLine source={source} />
            </span>
          ))}
        </span>
      );
    case "Entries":
      if (row.entries.length === 0) return <span className="cycles-card-mark-words cycles-card-mark-quiet">None yet</span>;
      return (
        <span className="cycles-card-mark-list">
          {row.entries.map((link) => (
            <span key={link.key} className="cycles-card-mark-words">
              <TugPressable
                variant="link"
                className="cycles-card-mark-link"
                data-slot="cycles-card-mark-link"
                data-to={link.key}
                onClick={(e) => onMark(link.key, e.shiftKey)}
              >
                {link.text}
              </TugPressable>
            </span>
          ))}
        </span>
      );
  }
}

/** The commit an arc joined as. A press opens its card. */
function CommitAtom({ root, sha }: { root: string; sha: string }): React.ReactElement {
  return <TugCommitShaText sha={sha} root={root} onPress={() => requestCommitCard({ root, sha })} />;
}

/** A sketch, as its circled letter, and what it wants beside it. A press on the letter opens it. */
function SketchRef({
  sketch,
  hue,
  onMark,
}: {
  sketch: CycleReadSketch;
  hue: number | undefined;
  onMark: (key: string, beside: boolean) => void;
}): React.ReactElement {
  return (
    <span className="cycles-card-mark-sketch">
      <TugPressable
        className="cycles-card-mark-letter"
        data-slot="cycles-card-mark-sketch"
        data-to={sketch.key}
        aria-label={`Sketch ${sketch.letter}`}
        onClick={(e) => onMark(sketch.key, e.shiftKey)}
      >
        <TugSeal pressable hue={hue}>
          {sketch.letter}
        </TugSeal>
      </TugPressable>
      <span className="cycles-card-mark-want">{sketch.want}</span>
    </span>
  );
}
