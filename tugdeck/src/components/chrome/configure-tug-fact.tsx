/**
 * configure-tug-fact — what Configure Tug's sections are made of: the panel's
 * type roles, its buttons, one line of a section, and the section's frame.
 *
 * The panel has five kinds of text and no others. The title is a section
 * header's own and the eyebrow a group's; here are the other three:
 *
 *   Body       what something is or says: a value, a choice, a question
 *   Secondary  what explains it: a name beside a value, a note, a finding
 *   Badge      where something stands, or what kind of thing it is
 *
 * Body and Secondary are one size and one weight, and only the ink differs. A
 * path is Body in the code face.
 *
 * Laws: [L06] a section's state is `data-state`, and its tone the header's own;
 * [L20], [L43] composes `TugSectionFrame`, `TugLabel`, `TugBadge` and
 * `TugPushButton`, restyling none.
 *
 * @module components/chrome/configure-tug-fact
 */

import "./configure-tug.css";

import { useEffect, useState, type ComponentProps, type ReactElement, type ReactNode } from "react";

import { Circle, CircleCheck } from "lucide-react";

import { getConnection } from "@/lib/connection-singleton";
import { TugBadge } from "../tugways/tug-badge";
import { TugLabel } from "../tugways/tug-label";
import { TugProgressIndicator } from "../tugways/tug-progress-indicator";
import { TugPushButton } from "../tugways/tug-push-button";
import { TugSectionFrame } from "../tugways/tug-section-frame";
import type { TugSheetIconTone } from "../tugways/tug-sheet";
import { useFocusTrap } from "../tugways/use-focus-trap";
import { useFocusManager, useSeedKeyView } from "../tugways/use-focusable";
import {
  ANT_LOGOUT_COMMAND,
  CHATGPT_SIGN_IN_LABEL,
  CONFIGURE_TUG_PROBE_DEADLINE_MS,
} from "./configure-tug-copy";
import {
  SECTIONS,
  standingBadge,
  type LogoutId,
  type LogoutView,
  type SectionState,
  type Standing,
} from "./configure-tug-sections";
import { SetupCommand } from "./setup-command";

type RoleProps = Omit<ComponentProps<typeof TugLabel>, "size" | "volume">;

/**
 * The panel's one Tab walk. The groups are a stop, whose cursor Space folds and
 * Return enters; inside an open group its choices and buttons are the walk.
 */
export const CONFIGURE_FOCUS_GROUP = "configure-tug";

export function Body(props: RoleProps): ReactElement {
  return <TugLabel size="lg" {...props} />;
}

export function Secondary(props: RoleProps): ReactElement {
  return <TugLabel size="lg" volume="calm" {...props} />;
}

/** Where a section stands, for its group's header. */
export function StandingBadge({ standing }: { standing: Standing }): ReactElement {
  const { look, text } = standingBadge(standing);
  const drawn = {
    todo: { emphasis: "filled", role: "action" },
    settled: { emphasis: "tinted", role: "success" },
    offered: { emphasis: "outlined", role: "inherit" },
  } as const;
  return (
    <TugBadge size="md" {...drawn[look]} data-testid={`configure-tug-standing-${standing.id}`}>
      {text}
    </TugBadge>
  );
}

/** One button of the panel. */
export function Verb({
  label,
  onPress,
  main = false,
  danger = false,
  home = false,
  disabled = false,
  focusOrder,
  testId,
}: {
  label: string;
  onPress: () => void;
  /** The one the section is waiting on, so it is filled. */
  main?: boolean;
  /** It takes something away, so it is red. */
  danger?: boolean;
  /** Return presses it, and it wears the double ring. */
  home?: boolean;
  disabled?: boolean;
  /** Its place in the panel's walk, for a button the keyboard is put on. */
  focusOrder?: number;
  testId?: string;
}): ReactElement {
  return (
    <TugPushButton
      focusGroup={CONFIGURE_FOCUS_GROUP}
      focusOrder={focusOrder}
      size="sm"
      emphasis={main ? "filled" : "outlined"}
      role={danger ? "danger" : "action"}
      // OpenAI's button reads exactly as its guidelines give it, case included.
      labelCase={label === CHATGPT_SIGN_IN_LABEL ? "plain" : undefined}
      persistentDefaultRing={home}
      neverDefaultButton={!home}
      disabled={disabled}
      data-testid={testId}
      onClick={onPress}
    >
      {label}
    </TugPushButton>
  );
}

/**
 * One line of a section: its name, where it stands, and what can be done.
 *
 * Work under way draws a bar beneath the line. A line whose button starts such
 * work keeps the bar's room from the start (`bar="room"`), so the section
 * does not grow under the pointer as the work begins.
 */
export function Fact({
  id,
  name,
  detail,
  bar,
  verbs,
  children,
}: {
  /** Names the line for a test. */
  id: string;
  name: string;
  detail: ReactNode;
  bar?: "room" | "running" | ReactElement;
  verbs?: ReactNode;
  /** A command or a note, on lines of its own. */
  children?: ReactNode;
}): ReactElement {
  return (
    <div className="configure-tug-fact" data-fact={id}>
      <div className="configure-tug-fact-line">
        {/* A form row as macOS sets one: the name ends in a colon, and every
            value starts on one edge. */}
        <Secondary align="end" className="configure-tug-fact-name">{`${name}:`}</Secondary>
        <Body className="configure-tug-fact-detail">{detail}</Body>
        {verbs !== undefined ? <span className="configure-tug-fact-verbs">{verbs}</span> : null}
      </div>
      {bar !== undefined ? (
        <div className="configure-tug-fact-bar">
          {bar === "running" ? (
            <TugProgressIndicator variant="bar" state="running" size={6} aria-label="Working" />
          ) : bar === "room" ? null : (
            bar
          )}
        </div>
      ) : null}
      {children !== undefined ? <div className="configure-tug-fact-below">{children}</div> : null}
    </div>
  );
}

/** The command a line asks the user to run, with its Copy and its Recheck. */
export function FactCommand(props: ComponentProps<typeof SetupCommand>): ReactElement {
  return (
    <div className="configure-tug-command">
      <SetupCommand {...props} />
    </div>
  );
}

const STATE_TONE: Record<SectionState, TugSheetIconTone> = {
  needs: "active",
  busy: "active",
  done: "success",
  off: "muted",
};

/**
 * Whether a section is ready: a green check in a circle, or an open ring. Both
 * glyphs are one circle at one size, so becoming ready moves nothing.
 *
 * The circle is as tall as the badge beside it. Lucide leaves a margin round
 * its circle, so the view box is cut to the circle's own edge, stroke included.
 */
function ReadyMark({ ready }: { ready: boolean }): ReactElement {
  const Glyph = ready ? CircleCheck : Circle;
  return (
    <Glyph
      className="configure-tug-ready"
      size={28}
      viewBox="1.2 1.2 21.6 21.6"
      strokeWidth={1.6}
      data-slot="configure-tug-ready"
      data-ready={ready}
      role="img"
      aria-label={ready ? "Ready" : "Not ready"}
    />
  );
}

/**
 * A section, in the library's frame. Its icon's tone says where it stands, and
 * the mark at the header's end says whether it is ready.
 */
export function SetupSection({
  standing,
  ...frame
}: { standing: Standing } & Pick<
  ComponentProps<typeof TugSectionFrame>,
  "icon" | "title" | "description" | "children" | "question" | "footer"
>): ReactElement {
  const { id, state } = standing;
  const { required } = SECTIONS[id];
  return (
    <TugSectionFrame
      {...frame}
      data-section={id}
      data-state={state}
      iconTone={STATE_TONE[state]}
      dimmed={state === "off"}
      trailing={
        <span className="configure-tug-kind">
          <TugBadge
            size="md"
            emphasis={required ? "tinted" : "outlined"}
            role={required ? "action" : "inherit"}
          >
            {required ? "Required" : "Optional"}
          </TugBadge>
          <ReadyMark ready={state === "done"} />
        </span>
      }
    />
  );
}

/**
 * What a section says of its logout, for its frame's `question`: the question
 * itself, the work under way, or what the last one came to.
 */
export function logoutWords(id: LogoutId, view: LogoutView): ReactElement | undefined {
  if (view.words === undefined) return undefined;
  return (
    <div className="configure-tug-logout" role="status" data-testid={`${id}-logout-words`}>
      <Body>{view.words}</Body>
      {view.running ? (
        <TugProgressIndicator variant="bar" state="running" size={6} aria-label="Logging out" />
      ) : null}
      {view.command ? (
        <FactCommand
          command={ANT_LOGOUT_COMMAND}
          testId={`${id}-logout`}
          onRecheck={() => getConnection()?.sendControlFrame("check_auth")}
        />
      ) : null}
    </div>
  );
}

/** After a section's own buttons and before Start or Done, where the walk meets them on screen. */
const ANSWER_ORDER = 0.5;

/**
 * The question's two answers, in place of the section's own buttons. Return is
 * Cancel's, so nothing is logged out of by a key already on its way down.
 *
 * Asked from the keyboard, the walk moves to Cancel as they appear, since the
 * button it stood on has gone. Asked with the pointer it does not: a button the
 * walk stands on takes the double ring down, and its own ring is drawn only
 * while the keyboard is in use, so Return's home would go unmarked.
 *
 * They are a scope of their own, so Escape is Cancel from inside an entered
 * group too, where it would otherwise only step back out to the groups. Tab
 * stays with the two while the question is up; the pointer is not held.
 */
export function LogoutAnswers({
  id,
  onCancel,
  onLogOut,
}: {
  id: LogoutId;
  onCancel: () => void;
  onLogOut: () => void;
}): ReactElement {
  const focusManager = useFocusManager();
  const [byKeyboard] = useState(() => focusManager?.kbfEngaged() ?? false);
  const { FocusModeScope } = useFocusTrap({ active: true, trapped: false, onEscapeDismiss: onCancel });
  useSeedKeyView(byKeyboard ? `${CONFIGURE_FOCUS_GROUP}:${ANSWER_ORDER}` : null);
  return (
    <FocusModeScope>
      <Verb
        label="Cancel"
        onPress={onCancel}
        home
        focusOrder={ANSWER_ORDER}
        testId={`${id}-logout-cancel`}
      />
      <Verb
        label="Log Out"
        onPress={onLogOut}
        main
        danger
        focusOrder={ANSWER_ORDER + 0.1}
        testId={`${id}-logout-confirm`}
      />
    </FocusModeScope>
  );
}

/** The buttons that answer an optional section, and what else it offers in use. */
export function OptionalFooter({
  standing,
  ready,
  overdue,
  onUse,
  onRecheck,
  children,
}: {
  standing: Standing;
  /** Found whole, so using it leaves nothing to set up. */
  ready: boolean;
  /** Nobody answered, so asking again is the way on. */
  overdue: boolean;
  onUse: (inUse: boolean) => void;
  onRecheck: () => void;
  children?: ReactNode;
}): ReactElement {
  const { id, state, looking } = standing;
  const { name } = SECTIONS[id];
  const again = overdue ? (
    <Verb label="Recheck" onPress={onRecheck} testId={`${id}-ask-again`} />
  ) : null;
  if (state !== "off") {
    return (
      <>
        <Verb label={`Stop Using ${name}`} onPress={() => onUse(false)} testId={`${id}-stop`} />
        {again}
        {children}
      </>
    );
  }
  return (
    again ?? (
      <Verb
        label={`${ready ? "Use" : "Set Up"} ${name}`}
        onPress={() => onUse(true)}
        disabled={looking}
        testId={`${id}-use`}
      />
    )
  );
}

/**
 * Whether a question Tug has out has gone unanswered too long ([L33]), and a
 * way to start waiting afresh as it is asked again.
 */
export function useOverdue(waiting: boolean): { overdue: boolean; askedAgain: () => void } {
  const [overdue, setOverdue] = useState(false);
  const [asks, setAsks] = useState(0);
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => setOverdue(true), CONFIGURE_TUG_PROBE_DEADLINE_MS);
    return () => {
      window.clearTimeout(timer);
      setOverdue(false);
    };
  }, [waiting, asks]);
  return { overdue: waiting && overdue, askedAgain: () => setAsks((n) => n + 1) };
}
