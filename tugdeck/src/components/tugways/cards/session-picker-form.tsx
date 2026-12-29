/**
 * session-picker-form — the Choose Session panel's component.
 *
 * Moved out of `session-card.tsx` so the dependency runs one way: the card and
 * its registration reach the picker through `session-picker-panel.tsx`'s
 * factory, and nothing here reaches back.
 *
 * Component-only on purpose — it is a Fast Refresh boundary, and the picker is
 * a surface people edit. The factory that builds it, and the notice mapper it
 * uses, are their own modules for that reason.
 *
 * There is no project step. The panel is one list of sessions grouped by
 * project — the workspace's own projects first and unfolded, the recents after
 * them folded — and the project a session opens in is a consequence of the row
 * picked, never a prior decision: each group carries its own "New session in
 * X" row. Under the list stands the project directory strip — Browse, a path
 * field and its chevron — always: with nothing edited the field shows the
 * directory Open goes to and follows the list's selection, and an edit or a
 * Browse makes the field the selection, which is how a session starts in a
 * directory the list does not know. When projects live in the default project
 * directory the list also carries a "New project in X…" row, and while that is
 * the selection a name field takes the strip's place: Open then makes the
 * project and starts the session in it. Which groups, which rows, and where a
 * stale selection falls back to are pure functions in
 * `session-picker-groups.ts` and `session-picker-rows.ts`; this component
 * holds the user's choices and draws.
 *
 * Under limited height the list is the one thing that gives: the sheet lays
 * its body out as a column ([`bodyScroll`]), and the list's cap is the room
 * left rather than a fixed height, down to a floor of three rows. The strip
 * never gives up height.
 *
 * @module components/tugways/cards/session-picker-form
 */

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { Trash2 } from "lucide-react";

import { TugFileChooser, useFileChooserHost } from "../tug-file-chooser";
import { TugPushButton } from "../tug-push-button";
import { TugSheetActions } from "../tug-sheet-actions";
import { TugInlineAlert } from "../tug-inline-alert";
import { TugLabel } from "../tug-label";
import { useTugConfirm } from "../use-tug-confirm";
import {
  TugListView,
  type TugListViewDelegate,
  type TugListViewHandle,
} from "../tug-list-view";
import { TugProgressIndicator } from "../tug-progress-indicator";
import { TugFilterField } from "@/components/tugways/tug-filter-field";
import { useAttachedFilter } from "@/components/tugways/attached-filter";
import { useOptionalResponder } from "../use-responder";
import { useFocusManager } from "../use-focusable";
import { rowGridOrder, type SpatialOrder } from "../spatial-order";
import { useSpatialOrder } from "../use-spatial-order";
import type { ActionEvent } from "../responder-chain";
import { TUG_ACTIONS } from "../action-vocabulary";
import { logSessionLifecycle } from "@/lib/session-lifecycle-log";
import type { PickerNotice } from "@/lib/picker-notice-store";
import type { CardSessionMode } from "@/lib/card-session-binding-store";
import type { ResumeDisplayMetadata } from "@/lib/session-restore";
import { getTugbankClient } from "@/lib/tugbank-singleton";
import { putSessionRecentProjects } from "@/settings-api";
import { getSessionLedgerStore } from "@/lib/session-ledger-store";
import { makeDirectory } from "@/lib/fs-mkdir";
import { useHostTools } from "@/lib/host-tools-store";
import { makeProject } from "@/lib/new-project";
import { useCanonicalDirs } from "@/lib/canonical-dir-store";
import {
  GROUPED_CELL_RENDERERS,
  GroupedPickerCellProvider,
} from "./session-picker-cells";
import {
  defaultOpenDirs,
  isLiveSessionRow,
  refreshPickerListings,
  useNewProjectParent,
  usePickerGroups,
} from "./session-picker-groups";
import { NewProjectField } from "./session-picker-new-project";
import { shouldShowNoGitNotice } from "./repo-notice";
import {
  effectiveSelection,
  groupOfSelection,
  pickerRowsFrom,
  pickerSelectionOf,
  pickerSelectionRowId,
  usePickerRowsDataSource,
  PICKER_PAGE_SIZE,
  type PickerRowSelection,
  type PickerSelection,
} from "./session-picker-rows";
import {
  RECENT_PROJECTS_DOMAIN,
  RECENT_PROJECTS_KEY,
  useRecents,
} from "@/lib/session-picker-seed";
import { notifyPickerDrawn } from "./session-picker-quiet";
import { notifySheetContentChanged } from "@/components/tugways/tug-sheet";
import { TugStateLine } from "@/components/tugways/tug-state-line";
import { noticeContent } from "./session-picker-notice-content";

export interface SessionProjectPickerFormProps {
  /**
   * Notice surfaced above the form when the picker is re-presented
   * after a session failure (e.g. a resume that didn't take, a
   * canceled restore, or a restore timeout). The notice carries the
   * reason so the user sees it in the same picker that lets them
   * choose what to do next. `null` when the picker is opening fresh.
   */
  notice: PickerNotice | null;
  onOpen: (
    projectDir: string,
    sessionMode: CardSessionMode,
    sessionId: string,
    /**
     * Resume display metadata from the selected ledger row (Spec S03
     * of the resume-performance plan) — what the replay progress
     * affordance can say from t=0. `undefined` for new-mode opens.
     */
    display?: ResumeDisplayMetadata,
  ) => void;
  onCancel: () => void;
  /**
   * Invoked when the user clicks Retry on a notice that carries
   * `staleTugSessionId` + `staleProjectDir`. Re-fires the restore via
   * `fireRestore` — the card flips from picker back to
   * `SessionRestoring` and the whole cycle runs again. `null` on a
   * fresh-picker notice that doesn't carry retry context.
   */
  onRetryRestore: (() => void) | null;
  /**
   * Invoked when the user accepts a `paid_login` notice ([B08]): the
   * session was refused because it would run on a pay-per-token login, and
   * this confirms that login and opens the session. `null` for every other
   * notice.
   */
  onConfirmPaidLogin: (() => void) | null;
}

/** Stable empty set — the no-groups-toggled value. */
const EMPTY_STRING_SET: ReadonlySet<string> = new Set<string>();

/** Stable empty map — no project has paged in more than its first sessions. */
const EMPTY_COUNTS: ReadonlyMap<string, number> = new Map<string, number>();

/**
 * The one key a band, a Show more row or the New project row takes from the
 * picker's default action: Enter folds the band, pages in the row's next
 * sessions, or moves to the project's name.
 */
const BAND_CAPTURE_KEYS: readonly string[] = ["Enter"];

/**
 * The rows the Sessions list's height floor holds under limited height — a
 * band, a New session row and one session. A list with fewer is shorter than
 * that floor, so it takes none and stands at its own height.
 */
const LIST_FLOOR_ROWS = 3;

/** `formatValue` for the picker's scan-progress bar — "465 of 1,022". */
function formatScanProgressValue(value: number, max: number): string {
  return `${value.toLocaleString()} of ${max.toLocaleString()}`;
}

/**
 * Persistent-cycling focus group for the session picker ([P13] persistent).
 * The picker lives inside a `TugSheet`, which already pushes a trapped engine
 * focus mode (`useFocusTrap`); authoring the picker's controls into this one
 * group makes them stops in that mode's Tab walk, read top to bottom: filter →
 * Sessions → the project directory strip (Browse, the path field, its
 * chevron) → Move-all-to-Trash → Cancel → Open. A disabled stop drops out of
 * the walk via the engine's interactive filter.
 *
 * The orders are the stops' focus-keys (`session-picker-cycle:<order>`), a
 * contract the app-tests address by string, so the stops kept from the
 * single-project sheet keep their numbers. The strip sits between Sessions and
 * Trash on screen, so it takes fractional orders there: Browse leads the
 * field, as it does on the line. A new project's name field stands in the
 * strip's place, so it is the path field's stop.
 */
const PICKER_CYCLE_GROUP = "session-picker-cycle";
const PICKER_ORDER_FILTER = 1;
const PICKER_ORDER_SESSIONS = 2;
const PICKER_ORDER_BROWSE = 2.25;
const PICKER_ORDER_PATH = 2.5;
const PICKER_ORDER_CHEVRON = 2.75;
const PICKER_ORDER_TRASH_ALL = 3;
const PICKER_ORDER_CREATE = 3.5;
const PICKER_ORDER_CANCEL = 4;
const PICKER_ORDER_OPEN = 5;
/** Stable focus-key (`group:order`) of a picker stop. */
const pickerFocusKey = (order: number): string =>
  `${PICKER_CYCLE_GROUP}:${order}`;

/**
 * The Choose Session sheet's arrow order — the sheet's stops laid out as the
 * rows they read as on screen, so Cancel / Open get a real horizontal ring and
 * the list's interior arrows rove its rows, crossing to the row above or below
 * only off the cursor's edge. Every key is a module constant, so the order is
 * too.
 */
const PICKER_SPATIAL_ORDER: SpatialOrder = rowGridOrder([
  [pickerFocusKey(PICKER_ORDER_FILTER)],
  [pickerFocusKey(PICKER_ORDER_SESSIONS)],
  [
    pickerFocusKey(PICKER_ORDER_BROWSE),
    pickerFocusKey(PICKER_ORDER_PATH),
    pickerFocusKey(PICKER_ORDER_CHEVRON),
  ],
  [pickerFocusKey(PICKER_ORDER_TRASH_ALL)],
  [
    pickerFocusKey(PICKER_ORDER_CREATE),
    pickerFocusKey(PICKER_ORDER_CANCEL),
    pickerFocusKey(PICKER_ORDER_OPEN),
  ],
]);

export function SessionProjectPickerForm({
  notice,
  onOpen,
  onCancel,
  onRetryRestore,
  onConfirmPaidLogin,
}: SessionProjectPickerFormProps) {
  const focusManager = useFocusManager();
  // Declared against the sheet's own trap, read from the enclosing
  // `FocusModeScope`.
  useSpatialOrder(PICKER_SPATIAL_ORDER);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const defaultFocusPlacedRef = useRef(false);
  // The form's outer DOM node — scopes the trash popover's anchor lookup to
  // the picker's own subtree.
  const formRootRef = useRef<HTMLDivElement | null>(null);
  const formResponderId = useId();

  // The user's pick: a row of the list, or the project directory field
  // (`field`) once it has been edited or browsed.
  const [chosen, setChosen] = useState<PickerSelection | null>(null);

  // The directory typed or browsed into the project directory field. While it
  // is non-empty it is a group — its own, last in the list, when the list does
  // not know it — and unfolded, so what it already holds is in view before a
  // session is started there. An edit makes the field the selection.
  const [typedPath, setTypedPath] = useState("");
  const takeField = useCallback((value: string): void => {
    setTypedPath(value);
    setChosen({ kind: "field" });
  }, []);
  const DirectoryHost = useFileChooserHost({
    onChange: takeField,
    onSubmit: () => submit(),
  });
  const typedDir = typedPath.trim();

  // External state via `useSyncExternalStore` ([L02]): the workspace's bound
  // projects, the recents, and every group's listing.
  const groups = usePickerGroups(typedDir);
  const recents = useRecents();
  // A path's identity for comparison is the server's canonical spelling
  // ([L29]): groups are keyed by it, so the typed directory and a recent are
  // matched to their group through it, never by the spelling they carry.
  const canonicalOf = useCanonicalDirs();
  const typedKey = typedDir === "" ? "" : canonicalOf(typedDir);

  // Which groups are unfolded: the workspace's (or the first group, when no
  // card is bound) and the typed directory, each flipped by the user's toggles.
  // Derived at render rather than seeded into state, so the first render — the
  // one the arriving card measures — already has the right groups open.
  const [toggled, setToggled] = useState<ReadonlySet<string>>(EMPTY_STRING_SET);
  const defaultOpen = useMemo(() => new Set(defaultOpenDirs(groups)), [groups]);
  const isExpanded = useCallback(
    (dir: string): boolean =>
      (defaultOpen.has(dir) || dir === typedKey) !== toggled.has(dir),
    [defaultOpen, typedKey, toggled],
  );
  const toggleGroup = useCallback((dir: string): void => {
    setToggled((prev) => {
      const next = new Set(prev);
      if (next.has(dir)) next.delete(dir);
      else next.add(dir);
      return next;
    });
  }, []);
  // Fold or unfold one group outright: the toggle that leaves `dir` the way
  // asked, or none when it already is.
  const setGroupExpanded = useCallback(
    (dir: string, open: boolean): void => {
      if (isExpanded(dir) !== open) toggleGroup(dir);
    },
    [isExpanded, toggleGroup],
  );

  // The filter field's query — transient local UI state, never persisted.
  const [filterQuery, setFilterQuery] = useState("");

  // How many sessions each project shows: its first page until a Show more row
  // adds another. Held for one opening of the sheet, like the fold state.
  const [shownCounts, setShownCounts] =
    useState<ReadonlyMap<string, number>>(EMPTY_COUNTS);
  const shownCount = useCallback(
    (dir: string): number => shownCounts.get(dir) ?? PICKER_PAGE_SIZE,
    [shownCounts],
  );

  const newProjectParent = useNewProjectParent();
  const rows = useMemo(
    () => pickerRowsFrom(groups, isExpanded, filterQuery, shownCount, newProjectParent),
    [groups, isExpanded, filterQuery, shownCount, newProjectParent],
  );
  const dataSource = usePickerRowsDataSource(rows);

  // The selection Open acts on: the field's, or the picked row while the list
  // still shows it, else the nearest row that it does ([Spec S03]'s snap-back,
  // as a derivation rather than an effect writing state back).
  const selection = effectiveSelection(rows, chosen);
  const selectedGroup = groupOfSelection(groups, selection);
  const typedGroup =
    typedKey === "" ? null : (groups.find((g) => g.projectDir === typedKey) ?? null);
  // While the field owns the selection, the band of the directory it names is
  // the row drawn selected, so the list and the field name the same directory.
  const fieldOwns = selection?.kind === "field";
  const typedBandId =
    typedGroup === null
      ? null
      : pickerSelectionRowId({ kind: "group", projectDir: typedGroup.projectDir });
  const selectedRowId =
    selection === null
      ? null
      : selection.kind === "field"
        ? typedBandId
        : pickerSelectionRowId(selection);
  // What the field shows: its own text while it owns the selection, else the
  // project directory of the list's selection — derived here, never copied
  // into state, so the field cannot disagree with where Open goes.
  const fieldValue = fieldOwns ? typedPath : (selection?.projectDir ?? "");

  // A pick in the list returns the field to following. The typed directory is
  // kept only while the pick is inside its group; otherwise it is retired — a
  // group the list knows on its own stays folded or unfolded as it stood.
  const selectRow = (next: PickerRowSelection): void => {
    setChosen(next);
    if (typedKey === "" || next.projectDir === typedKey) return;
    if (
      typedGroup !== null &&
      typedGroup.typed !== true &&
      isExpanded(typedKey) !== (defaultOpen.has(typedKey) !== toggled.has(typedKey))
    ) {
      toggleGroup(typedKey);
    }
    setTypedPath("");
  };
  // The list's delegate is memoized on the data source alone, so it reaches
  // the latest `selectRow` through this ref rather than a stale closure.
  const selectRowRef = useRef(selectRow);
  selectRowRef.current = selectRow;

  // The listing frame this render drew is in the DOM once this runs, and
  // nothing before it can say so: the store's tick precedes the render, and the
  // sheet's `ResizeObserver` follows it by a frame. So this is where the sheet
  // is asked to re-measure and the deck is told the picker has drawn — the
  // ready callback of [L04] ([L03]: a layout effect, so it lands before paint).
  //
  // The list's ROWS are the exception: the data source is told of new rows
  // from a layout effect, so the list redraws them in the commit after this
  // one. The list says when it has — `onRenderedRangeChange` fires from its
  // own layout effect once the new window is in the DOM, and the row count is
  // part of what it compares — so the same two calls ride that too. Without
  // it the sheet measures the rows the list has not drawn yet, and once the
  // panel stands at its cap no box moves when they land: the claim sticks at
  // the capped height, short of what the picker wants.
  const pickerDrew = useCallback((): void => {
    const root = formRootRef.current;
    if (root !== null) notifySheetContentChanged(root);
    notifyPickerDrawn();
  }, []);
  useLayoutEffect(() => {
    pickerDrew();
  }, [rows, pickerDrew]);

  // Re-validate each group's listing once per picker open. The ledger store
  // fetches a path once per connection, and terminal sessions and other
  // out-of-band JSONL writers push nothing — without this a list freezes at
  // whatever the first open saw. Stale-while-revalidate: cached rows stay on
  // screen while the scan runs ([L02] — the store owns the state; this is an
  // event kick, not a state mirror).
  const refreshedDirsRef = useRef<Set<string>>(new Set());
  useLayoutEffect(() => {
    const store = getSessionLedgerStore();
    if (store === null) return;
    refreshPickerListings(store, groups, refreshedDirsRef.current);
    // A repository the reader has unfolded does not wait its turn.
    for (const group of groups) {
      if (group.folder !== undefined && isExpanded(group.projectDir)) {
        store.getSnapshot(group.projectDir);
      }
    }
  }, [groups, isExpanded]);

  // ---- Trash: one session ----
  //
  // The per-row trash button dispatches `request-trash-session` with
  // `{ sessionId }` through the chain; the handler below marks the row
  // pending and asks, anchored to the row's trash button ([D14]).
  const findSessionRow = useCallback(
    (sessionId: string) => {
      for (const group of groups) {
        const row = group.listed.find((r) => r.session_id === sessionId);
        if (row !== undefined) return { group, row };
      }
      return null;
    },
    [groups],
  );

  const trashSession = useCallback(
    (sessionId: string): void => {
      const store = getSessionLedgerStore();
      if (store === null) return;
      const found = findSessionRow(sessionId);
      // Live-in-Tug and terminal-live rows are untrashable (the cell hides the
      // control; this is the defensive backstop — the supervisor refuses both).
      if (found === null || isLiveSessionRow(found.row)) return;
      // Always pass the project dir: external rows (no ledger row server-side)
      // need it to locate the JSONL; ledger rows ignore it.
      void store.trashSession(sessionId, found.row.project_dir);
      setChosen((prev) =>
        prev?.kind === "session-resume" && prev.sessionId === sessionId
          ? { kind: "session-new", projectDir: found.group.projectDir }
          : prev,
      );
    },
    [findSessionRow],
  );

  const [pendingTrashSessionId, setPendingTrashSessionId] = useState<
    string | null
  >(null);

  // One confirm for the per-row trash and the recent-project removal, each
  // anchored to the button that asked ([D14]).
  const { ask, confirmPopover } = useTugConfirm({ side: "left" });

  // The chain's `request-trash-session`, narrowed defensively ([L07]). The
  // anchor is the requesting row's trash button, found inside this form's own
  // subtree: the row's `data-session-id` plus the button's `data-slot`
  // survive reordering and virtualization recycle.
  const handleRequestTrashSession = useCallback(
    (event: ActionEvent) => {
      const v = event.value;
      if (
        v === null ||
        typeof v !== "object" ||
        !("sessionId" in v) ||
        typeof (v as { sessionId: unknown }).sessionId !== "string"
      ) {
        return;
      }
      const sessionId = (v as { sessionId: string }).sessionId;
      const escaped =
        typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape(sessionId)
          : sessionId;
      const selector = `[data-session-id="${escaped}"] [data-slot="tug-icon-button"]`;
      const anchor = formRootRef.current?.querySelector<HTMLElement>(selector) ?? null;
      if (anchor === null) return;
      setPendingTrashSessionId(sessionId);
      void ask(
        { message: "Move to Trash?", confirmLabel: "Trash", confirm: { role: "danger" } },
        { anchor },
      ).then((ok) => {
        setPendingTrashSessionId(null);
        if (ok) trashSession(sessionId);
      });
    },
    [ask, trashSession],
  );

  // The TOLERANT form ([P09]): a render outside the chain — a fixture, a
  // gallery — draws the picker rather than throwing out of it.
  const {
    ResponderScope: PickerFormResponderScope,
    responderRef: pickerFormResponderRef,
  } = useOptionalResponder({
    id: formResponderId,
    actions: {
      [TUG_ACTIONS.REQUEST_TRASH_SESSION]: handleRequestTrashSession,
    },
  });

  // The form's root carries both the responder's `data-responder-id` and our
  // own `formRootRef`.
  const setFormRootRef = useCallback(
    (el: HTMLDivElement | null): void => {
      formRootRef.current = el;
      pickerFormResponderRef(el);
    },
    [pickerFormResponderRef],
  );

  // ---- Remove a recent project ----
  //
  // A recent project's band carries a remove button; its click hands this form
  // the button as the confirm's anchor, through the cell context.
  const [pendingRemoveDir, setPendingRemoveDir] = useState<string | null>(null);

  // Every recent that is this directory goes, whatever its spelling ([L29]):
  // a band stands for the directory, and leaving a second spelling behind
  // would put the band straight back. Optimistically update the tugbank cache
  // (so the list re-renders at once), then persist.
  const removeRecent = useCallback(
    (dir: string): void => {
      const next = recents.filter((p) => canonicalOf(p) !== dir);
      getTugbankClient()?.setLocalValue(RECENT_PROJECTS_DOMAIN, RECENT_PROJECTS_KEY, {
        kind: "json",
        value: { paths: next },
      });
      putSessionRecentProjects(next);
    },
    [recents, canonicalOf],
  );

  const requestRemoveRecent = useCallback(
    (dir: string, anchor: HTMLElement): void => {
      setPendingRemoveDir(dir);
      void ask(
        {
          message: "Remove from recent projects?",
          confirmLabel: "Remove",
          confirm: { role: "danger" },
        },
        { anchor },
      ).then((ok) => {
        setPendingRemoveDir(null);
        if (ok) removeRecent(dir);
      });
    },
    [ask, removeRecent],
  );

  // ---- Trash: every session in the selection's project ----
  const trashAll = useCallback((): void => {
    const store = getSessionLedgerStore();
    if (store === null || selectedGroup === null) return;
    let any = false;
    for (const row of selectedGroup.listed) {
      if (isLiveSessionRow(row)) continue;
      void store.trashSession(row.session_id, selectedGroup.projectDir);
      any = true;
    }
    if (any) {
      setChosen({ kind: "session-new", projectDir: selectedGroup.projectDir });
    }
  }, [selectedGroup]);

  // Trash All drops its question from its own button, above it.
  const { ask: askTrashAll, confirmTrigger: trashAllConfirmTrigger } = useTugConfirm({ side: "top" });
  const handleTrashAllClick = useCallback(async (): Promise<void> => {
    const trashableNow = selectedGroup?.trashable ?? 0;
    const ok = await askTrashAll(
      {
        message: trashableNow > 1 ? "Move all sessions to Trash?" : "Move to Trash?",
        confirmLabel: "Trash",
        confirm: { role: "danger" },
      },
      "trigger",
    );
    if (ok === true) trashAll();
  }, [trashAll, selectedGroup, askTrashAll]);

  // ---- Where Open goes ----
  const openDir =
    selection === null
      ? ""
      : selection.kind === "field"
        ? (typedGroup?.projectDir ?? typedDir)
        : selection.projectDir;
  const openGroup = fieldOwns ? typedGroup : selectedGroup;
  const dirMissing = openGroup?.status === "missing";

  // ---- New project: name it, make it, open a session in it ----
  const namesProject = selection?.kind === "project-new";
  const [projectName, setProjectName] = useState("");
  const [makingProject, setMakingProject] = useState(false);
  // Why the last name was refused; an edit of the name takes it away.
  const [projectRefusal, setProjectRefusal] = useState<string | null>(null);
  const noGit = shouldShowNoGitNotice(useHostTools());
  const editProjectName = useCallback((name: string): void => {
    setProjectName(name);
    setProjectRefusal(null);
  }, []);
  // The row's click and its Enter move the keyboard to the name field, which
  // the pick may only now be drawing: the effect places it once it is there.
  const wantsNameRef = useRef(false);
  const askProjectName = useCallback((parent: string): void => {
    wantsNameRef.current = true;
    selectRowRef.current({ kind: "project-new", projectDir: parent });
  }, []);
  useLayoutEffect(() => {
    if (!wantsNameRef.current || !namesProject) return;
    wantsNameRef.current = false;
    if (noGit) return;
    focusManager?.place(null, {
      kind: "focus-key",
      focusKey: pickerFocusKey(PICKER_ORDER_PATH),
    });
  }, [chosen, namesProject, noGit, focusManager]);
  // Two presses of Return before a render are one project.
  const makingRef = useRef(false);
  // Cancel stays live while the project is made, and a sheet that has gone
  // opens nothing: the project is on disk, for the next sheet to list.
  const mountedRef = useRef(false);
  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const openNewProject = async (parent: string): Promise<void> => {
    const name = projectName.trim();
    if (name === "" || makingRef.current) return;
    makingRef.current = true;
    setMakingProject(true);
    const made = await makeProject(parent, name);
    makingRef.current = false;
    if (!mountedRef.current) return;
    setMakingProject(false);
    if ("refusal" in made) {
      setProjectRefusal(made.refusal);
      return;
    }
    const sessionId = crypto.randomUUID();
    logSessionLifecycle("picker.submit", {
      project_dir: made.path,
      session_mode: "new",
      session_id: sessionId,
      resume_candidate_id: null,
    });
    onOpen(made.path, "new", sessionId);
  };

  const openDisabled = namesProject
    ? noGit || makingProject || projectName.trim() === ""
    : openDir === "" || dirMissing;

  // ---- Create: make the missing directory, then re-list it ----
  // The button is in the row unless a new project is being named, and enabled only while the directory Open
  // would go to is missing. A success re-asks the directory's listing, whose
  // `dir_exists` flips the group out of `missing` and so dims the button and
  // enables Open; a failure says so where the missing-directory label sits.
  const [creating, setCreating] = useState(false);
  const [createFailedDir, setCreateFailedDir] = useState<string | null>(null);
  const createDisabled = !dirMissing || openDir === "" || creating;
  const handleCreate = useCallback(async (): Promise<void> => {
    if (!dirMissing || openDir === "") return;
    const dir = openDir;
    setCreating(true);
    const ok = await makeDirectory(dir);
    setCreating(false);
    setCreateFailedDir(ok ? null : dir);
    if (ok) getSessionLedgerStore()?.refresh(dir);
  }, [dirMissing, openDir]);
  const createFailed = dirMissing && createFailedDir === openDir;

  const submit = (): void => {
    if (selection === null || openDisabled) return;
    if (selection.kind === "project-new") {
      void openNewProject(selection.projectDir);
      return;
    }
    let mode: CardSessionMode = "new";
    let sessionId: string = crypto.randomUUID();
    let resumeCandidateId: string | null = null;
    let display: ResumeDisplayMetadata | undefined;
    if (selection.kind === "session-resume") {
      resumeCandidateId = selection.sessionId;
      const found = findSessionRow(selection.sessionId);
      if (found !== null && !isLiveSessionRow(found.row)) {
        mode = "resume";
        sessionId = found.row.session_id;
        display = {
          title: found.row.name ?? found.row.last_user_prompt ?? null,
          turnCount: found.row.turn_count,
        };
      }
    }
    logSessionLifecycle("picker.submit", {
      project_dir: openDir,
      session_mode: mode,
      session_id: sessionId,
      resume_candidate_id: resumeCandidateId,
    });
    onOpen(openDir, mode, sessionId, display);
  };
  // The delegate is not memoized on `submit`, so a double-click
  // reaches the latest `submit` through this ref rather than a stale closure.
  const submitRef = useRef(submit);
  submitRef.current = submit;

  // Page in a project's next sessions — a Show more row's click and its Enter.
  // The first newly shown session that can be picked takes the selection and
  // the cursor, so the reader carries on down the list from where it grew. The
  // new rows start at the index the Show more row holds now: it is the row
  // they replace.
  const showMore = useCallback(
    (dir: string): void => {
      const group = groups.find((g) => g.projectDir === dir);
      if (group === undefined) return;
      const from = Math.min(shownCount(dir), group.rows.length);
      const to = Math.min(from + PICKER_PAGE_SIZE, group.rows.length);
      if (to === from) return;
      setShownCounts((prev) => new Map(prev).set(dir, to));
      const moreIndex = dataSource.indexOfId(
        pickerSelectionRowId({ kind: "more", projectDir: dir }),
      );
      for (let i = from; i < to; i += 1) {
        const row = group.rows[i];
        if (isLiveSessionRow(row)) continue;
        selectRowRef.current({
          kind: "session-resume",
          projectDir: dir,
          sessionId: row.session_id,
        });
        if (moreIndex !== undefined) {
          pickerListRef.current?.moveCursorTo(moreIndex + (i - from));
        }
        return;
      }
      // Every newly shown session is open elsewhere: the project keeps the
      // selection, on its New session row.
      selectRowRef.current({ kind: "session-new", projectDir: dir });
    },
    [groups, shownCount, dataSource],
  );

  // Enter on a band folds or unfolds it, as a disclosure row's does, and on a
  // Show more row pages in its next sessions; on the New project row it moves
  // to the name field. The list captures Enter only
  // while one of those is the selection; on every other row it falls through
  // to the picker's default action, Open.
  //
  // ⌘← folds the selection's project and ⌘→ unfolds it, from the band or from
  // any row inside it — Finder's list-view pair. Folding from inside the group
  // hides the selected row, so the selection and the cursor move up onto the
  // band, which keeps its index: it is above every row the fold removes. While
  // a filter holds a query every matching group is shown open and the fold
  // state is not what the reader sees, so the pair stands down.
  const takesEnter = selection?.kind === "group" || selection?.kind === "more" || namesProject;
  const handleListKey = useCallback(
    (event: KeyboardEvent): boolean => {
      if (event.key === "Enter") {
        if (selection?.kind === "more") {
          showMore(selection.projectDir);
          return true;
        }
        if (selection?.kind === "project-new") {
          askProjectName(selection.projectDir);
          return true;
        }
        if (selection?.kind !== "group") return false;
        toggleGroup(selection.projectDir);
        return true;
      }
      const fold = event.key === "ArrowLeft";
      if (
        !(fold || event.key === "ArrowRight") ||
        !event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey ||
        filterQuery.trim() !== "" ||
        selection === null ||
        selection.kind === "field" ||
        selection.kind === "project-new"
      ) {
        return false;
      }
      const dir = selection.projectDir;
      setGroupExpanded(dir, !fold);
      if (fold && selection.kind !== "group") {
        const band: PickerSelection = { kind: "group", projectDir: dir };
        setChosen(band);
        const bandIndex = dataSource.indexOfId(pickerSelectionRowId(band));
        if (bandIndex !== undefined) pickerListRef.current?.moveCursorTo(bandIndex);
      }
      return true;
    },
    [
      selection,
      toggleGroup,
      setGroupExpanded,
      filterQuery,
      dataSource,
      showMore,
      askProjectName,
    ],
  );

  // ---- The list ----
  // The list's delegate: the pick, the open, and the keys the list declined.
  const delegate = useMemo<TugListViewDelegate>(
    () => ({
      // A single-select list commits as its cursor lands, so this is both the
      // click and the arrow. A band's click never reaches here — the band
      // swallows it to fold — so a band is picked only by the cursor resting
      // on it, which reads as "this project". A pick here takes the selection
      // back from the project directory field.
      listViewDidSelect: (index) => {
        const next = pickerSelectionOf(dataSource.rowAt(index));
        if (next !== null) selectRowRef.current(next);
      },
      // A double-click opens the row it lands on: its first click selected the
      // row, so `submit` already acts on it. Only a session row opens this way
      // — a band's clicks fold it.
      listViewDidActivate: (index) => {
        const next = pickerSelectionOf(dataSource.rowAt(index));
        if (next?.kind !== "session-new" && next?.kind !== "session-resume") return;
        submitRef.current();
      },
      listViewDidDeclineKey: handleListKey,
    }),
    [dataSource, handleListKey],
  );

  const cellContextValue = useMemo(
    () => ({
      selectedRowId,
      pendingTrashSessionId,
      pendingRemoveDir,
      filterQuery,
      onToggleGroup: toggleGroup,
      onRemoveRecent: requestRemoveRecent,
      onShowMore: showMore,
      onNewProject: askProjectName,
    }),
    [
      selectedRowId,
      pendingTrashSessionId,
      pendingRemoveDir,
      filterQuery,
      toggleGroup,
      requestRemoveRecent,
      showMore,
      askProjectName,
    ],
  );

  // The filter field reports each keystroke and cursors the list from the caret
  // ([P08]); Escape and Enter are the field's and the picker's own.
  const pickerListRef = useRef<TugListViewHandle>(null);
  const pickerFilter = useAttachedFilter(() => pickerListRef.current);
  // The filter is a question put to the list, so a query takes the selection
  // back from the project directory field: it falls to the first match, as it
  // does from a row the filter hides, and the field follows it.
  const handleFilterQuery = useCallback((query: string): void => {
    setFilterQuery(query);
    if (query.trim() !== "") {
      setChosen((prev) => (prev?.kind === "field" ? null : prev));
    }
  }, []);
  const filterDelegate = useMemo(
    () => ({
      filterFieldDidChangeValue: handleFilterQuery,
      ...pickerFilter.delegate,
    }),
    [pickerFilter, handleFilterQuery],
  );

  // The directory the field names is brought into view when the field takes
  // the selection or names a new directory: its group's last row first, then
  // its band, so a group taller than the list shows from its top. The list
  // has drawn this render's rows by the time a passive effect runs; a layout
  // effect would address rows it has not been handed yet. The cursor moves
  // with it, so Tab back into the list lands where the field left off.
  const typedBandIndex =
    fieldOwns && typedBandId !== null ? dataSource.indexOfId(typedBandId) : undefined;
  const typedGroupRowCount =
    typedBandIndex === undefined || typedGroup === null
      ? 0
      : rows.filter(
          (r) => r.kind !== "project-new" && r.group.projectDir === typedGroup.projectDir,
        ).length;
  useEffect(() => {
    if (typedBandIndex === undefined) return;
    const list = pickerListRef.current;
    if (list === null) return;
    list.moveCursorTo(typedBandIndex + typedGroupRowCount - 1);
    list.moveCursorTo(typedBandIndex);
  }, [typedBandIndex, typedGroupRowCount]);

  // The scan hint speaks for the groups that are open: a folded group's scan
  // changes its count, not what the reader is looking at.
  const scanningGroup =
    groups.find((g) => g.scanning && isExpanded(g.projectDir)) ?? null;

  const trashable = selectedGroup?.trashable ?? 0;
  const trashAllLabel =
    selectedGroup === null
      ? "Move all sessions to Trash"
      : `Move all sessions in ${selectedGroup.name} to Trash`;
  // The list omits prompt-free sessions, but the sweep takes every session in
  // the project — so the tooltip names both halves.
  const trashAllTooltip =
    trashable > 0
      ? `${trashable} ${trashable === 1 ? "session" : "sessions"}, plus all empty sessions`
      : "All empty sessions";

  // Default focus ([P12]): the key view rests on the Sessions list the moment
  // it has a row, its cursor on the selection — the first group's New session
  // row — so one Return opens a new session in the workspace's project. The
  // seed is the engine KEY VIEW, not a bare `.focus()`, so the focus engine
  // stays the single owner ([P13]); placed once ([L03]: before paint).
  const hasRows = rows.length > 0;
  useLayoutEffect(() => {
    if (focusManager === null || defaultFocusPlacedRef.current || !hasRows) return;
    defaultFocusPlacedRef.current = true;
    focusManager.place(
      null,
      { kind: "focus-key", focusKey: pickerFocusKey(PICKER_ORDER_SESSIONS) },
      { modality: "keyboard" },
    );
  }, [hasRows, focusManager]);

  return (
    <PickerFormResponderScope>
      <div ref={setFormRootRef} className="session-card-picker-form">
        {notice !== null &&
          (() => {
            const content = noticeContent(notice);
            return (
              <div
                data-testid="session-card-picker-notice"
                data-notice-category={notice.category}
              >
                <TugInlineAlert
                  title={content.title}
                  message={content.message}
                  tone={content.tone}
                  icon={content.icon}
                  live="alert"
                  trailing={
                    notice.category === "paid_login" && onConfirmPaidLogin !== null ? (
                      <TugPushButton
                        emphasis="outlined"
                        role="action"
                        onClick={onConfirmPaidLogin}
                        data-testid="session-card-picker-notice-confirm-paid-login"
                      >
                        Use This Login
                      </TugPushButton>
                    ) : onRetryRestore !== null ? (
                      <TugPushButton
                        emphasis="outlined"
                        role={content.tone === "danger" ? "danger" : "action"}
                        onClick={onRetryRestore}
                        data-testid="session-card-picker-notice-retry"
                      >
                        Retry
                      </TugPushButton>
                    ) : undefined
                  }
                />
              </div>
            );
          })()}
        <GroupedPickerCellProvider value={cellContextValue}>
          <div className="session-card-picker-section">
            <span className="session-card-picker-label">
              Sessions
              {scanningGroup !== null ? (
                <span
                  className="session-card-picker-scanning"
                  role="status"
                  aria-live="polite"
                  data-testid="session-card-picker-scanning"
                >
                  {scanningGroup.scanProgress !== undefined &&
                  scanningGroup.scanProgress.total > 0 ? (
                    <TugProgressIndicator
                      variant="bar"
                      size={6}
                      tone="action"
                      state="running"
                      label="Scanning…"
                      glyphPosition="right"
                      value={Math.min(
                        scanningGroup.scanProgress.parsed,
                        scanningGroup.scanProgress.total,
                      )}
                      max={scanningGroup.scanProgress.total}
                      showValue
                      formatValue={formatScanProgressValue}
                      className="session-card-picker-scanning-bar"
                      aria-label="Scanning sessions"
                    />
                  ) : (
                    "scanning sessions…"
                  )}
                </span>
              ) : null}
              <TugFilterField size="sm"
                className="session-card-picker-filter"
                delegate={filterDelegate}
                attachment={pickerFilter}
                placeholder="Filter sessions"
                data-testid="session-card-picker-filter"
                focusGroup={PICKER_CYCLE_GROUP}
                focusOrder={PICKER_ORDER_FILTER}
              />
            </span>
            <div
              className="session-card-picker-sessions-host"
              data-sparse={rows.length < LIST_FLOOR_ROWS ? "true" : undefined}
            >
              {hasRows ? (
                <TugListView
                  sizing="content"
                  ref={pickerListRef}
                  dataSource={dataSource}
                  delegate={delegate}
                  cellRenderers={GROUPED_CELL_RENDERERS}
                  componentStatePreservationKey="session-card-picker-sessions"
                  rowVariant="flush"
                  // Adjacent cells share their borders. The list stands at its
                  // rows up to about eight session rows and two bands, then
                  // scrolls.
                  frame="muted"
                  inset="none"
                  maxHeight="34rem"
                  className="session-card-picker-sessions-list session-card-picker-list-view"
                  focusGroup={PICKER_CYCLE_GROUP}
                  focusOrder={PICKER_ORDER_SESSIONS}
                  attachedFilter={pickerFilter}
                  singleSelect
                  activateOnDoubleClick
                  initialSelectedIndex={
                    selectedRowId === null
                      ? undefined
                      : dataSource.indexOfId(selectedRowId)
                  }
                  captureKeys={takesEnter ? BAND_CAPTURE_KEYS : undefined}
                  onRenderedRangeChange={pickerDrew}
                />
              ) : (
                // A whisper: the empty section reads as a quiet hint.
                <TugStateLine
                  data-testid="session-card-picker-sessions-empty"
                  volume="whisper"
                >
                  {filterQuery.trim() !== ""
                    ? "No match in the sessions shown"
                    : "No sessions match"}
                </TugStateLine>
              )}
            </div>
            {namesProject ? (
              <NewProjectField
                value={projectName}
                onChange={editProjectName}
                onSubmit={submit}
                refused={projectRefusal !== null}
                making={makingProject}
                noGit={noGit}
                focusGroup={PICKER_CYCLE_GROUP}
                focusOrder={PICKER_ORDER_PATH}
              />
            ) : (
              <label
                className="session-card-picker-field"
                data-testid="session-card-picker-directory"
                data-owns-selection={fieldOwns ? "true" : undefined}
              >
                <span className="session-card-picker-label">
                  Project directory
                </span>
                <DirectoryHost>
                  <TugFileChooser
                    size="sm"
                    inputRef={inputRef}
                    value={fieldValue}
                    base={fieldValue.trim() !== "" ? fieldValue.trim() : "/"}
                    kind="directory"
                    placeholder="/path/to/project"
                    aria-label="Project directory"
                    focusGroup={PICKER_CYCLE_GROUP}
                    focusOrder={PICKER_ORDER_PATH}
                    browseFocusOrder={PICKER_ORDER_BROWSE}
                    chevronFocusOrder={PICKER_ORDER_CHEVRON}
                  />
                </DirectoryHost>
              </label>
            )}
            <div
              className="session-card-picker-trash-all"
              data-disabled={trashable === 0 ? "true" : undefined}
              title={trashAllTooltip}
            >
              <TugLabel
                volume="proposal"
                data-testid="session-card-picker-trash-all-label"
              >
                {trashAllLabel}
              </TugLabel>
              {trashAllConfirmTrigger(
                <TugPushButton
                  subtype="icon"
                  emphasis="ghost"
                  role="danger"
                  icon={<Trash2 size={16} aria-hidden="true" />}
                  onClick={handleTrashAllClick}
                  disabled={trashable === 0}
                  aria-label={trashAllLabel}
                  data-testid="session-card-picker-trash-all"
                  focusGroup={PICKER_CYCLE_GROUP}
                  focusOrder={PICKER_ORDER_TRASH_ALL}
                />,
              )}
            </div>
          </div>
        </GroupedPickerCellProvider>
        <TugSheetActions>
          <div className="session-card-picker-dir-create">
            {/* It makes a missing directory; beside a new project's name it
                would read as the way to make the project, which is Open. */}
            {!namesProject && (
              <TugPushButton
                size="sm"
                emphasis="outlined"
                role="action"
                onClick={() => void handleCreate()}
                disabled={createDisabled}
                focusGroup={PICKER_CYCLE_GROUP}
                focusOrder={PICKER_ORDER_CREATE}
                data-testid="session-card-picker-create"
              >
                Create
              </TugPushButton>
            )}
            {dirMissing && (
              <TugLabel
                className="session-card-picker-dir-warning"
                volume="calm"
                data-testid="session-card-picker-dir-warning"
              >
                {createFailed
                  ? "Couldn't create directory"
                  : "Directory doesn't exist"}
              </TugLabel>
            )}
            {namesProject && projectRefusal !== null && (
              <TugLabel
                className="session-card-picker-dir-warning"
                volume="calm"
                maxLines={2}
                data-testid="session-card-picker-project-refusal"
              >
                {projectRefusal}
              </TugLabel>
            )}
          </div>
          <TugPushButton
            size="sm"
            emphasis="outlined"
            role="action"
            onClick={onCancel}
            focusGroup={PICKER_CYCLE_GROUP}
            focusOrder={PICKER_ORDER_CANCEL}
          >
            Cancel
          </TugPushButton>
          <TugPushButton
            size="sm"
            emphasis="primary"
            role="action"
            onClick={submit}
            disabled={openDisabled}
            focusGroup={PICKER_CYCLE_GROUP}
            focusOrder={PICKER_ORDER_OPEN}
            persistentDefaultRing
            data-testid="session-card-picker-open"
          >
            Open
          </TugPushButton>
        </TugSheetActions>
        {confirmPopover}
      </div>
    </PickerFormResponderScope>
  );
}
