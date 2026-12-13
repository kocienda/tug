/**
 * spike-session-emblems.tsx — which hundred marks can tell every session on
 * the deck apart when each is drawn in a seal's ring?
 *
 * A session card is to wear an **emblem**: a small picture in the same ring an
 * arc's lane number wears (`TugSeal`, as `ArcLaneSeal` sizes it), given out
 * when the card is made, so a session can be picked out across every workspace
 * by its mark alone. This spike proposes the set and puts it under the
 * conditions that decide whether it works: the ring's real sizes, a crowd of
 * all hundred at once, the mark beside a lane number, and the pairs most likely
 * to be mistaken for each other.
 *
 * How the set was chosen. About three hundred lucide icons were drawn at 11px
 * in an 18px ring, and a mark was kept only when it passed four tests:
 *
 * 1. **It reads at 11px.** Interior detail is gone at that size, so the mark
 *    has to be carried by its outline.
 * 2. **It has one plain name.** "The anchor session" has to be sayable, and
 *    the name has to be the first one a reader would reach for.
 * 3. **It means nothing in the product already.** No lock, bell, gear, pin,
 *    flask or sparkle, and no letter, digit or typographic sign, which a seal
 *    already uses for a sketch's letter and an arc's lane number.
 * 4. **It is not a circle.** A round mark inside a round ring reads as a
 *    second ring, so compass, target, globe and the faces are out.
 *
 * Growing the set to a hundred relaxed two of those tests: the floor is 18px,
 * and the capsule and the atom draw the emblem bare, so a round mark no longer
 * reads as a second ring (Globe is the one round mark in the set). Then every
 * mark was drawn in the capsule beside every other, and one of each pair a
 * reader could mistake was replaced: Axe for Hammer, Feather for Leaf,
 * Lollipop for Shell, Kayak for Scissors, Turtle for Car, Drop for Flame,
 * Flower for Atom, Balloon for Bulb, Martini for Cone, Banana for Moon,
 * Carrot for Rocket, Helm for Snow, and others. A fifth test came out of it:
 *
 * 5. **It has no twin in the set.** Two marks that share a silhouette at
 *    14px are one mark, however different they are at 48px.
 *
 * The hundred stand in twenty families of five. The families are there for
 * the reader's memory and for giving emblems out: taking each new session's
 * emblem from the family least used on the deck keeps neighbours unlike each
 * other.
 *
 * @module spikes/spike-session-emblems
 */

import "./spike.css";
import "./spike-session-emblems.css";

import React from "react";
import {
  Amphora,
  Anchor,
  Apple,
  Atom,
  Bath,
  Bike,
  Bird,
  Bone,
  Bug,
  Bus,
  Camera,
  CandyCane,
  Car,
  Castle,
  Cat,
  Cherry,
  ChessKnight,
  Clapperboard,
  Cloud,
  Coffee,
  Crown,
  Dice5,
  Dna,
  Drum,
  Factory,
  Fish,
  Flag,
  Flame,
  Footprints,
  Gem,
  Ghost,
  Gift,
  Glasses,
  Globe,
  GraduationCap,
  Hammer,
  Hand,
  HardHat,
  Headphones,
  Heart,
  Helicopter,
  Hexagon,
  Hourglass,
  House,
  IceCreamCone,
  Joystick,
  Key,
  Landmark,
  Leaf,
  Lightbulb,
  Luggage,
  Magnet,
  Map as MapIcon,
  Milk,
  Moon,
  Mountain,
  Music,
  Origami,
  Palette,
  PartyPopper,
  PawPrint,
  PiggyBank,
  Pizza,
  Plane,
  Puzzle,
  Rabbit,
  Rainbow,
  Ribbon,
  Rocket,
  Rose,
  Sailboat,
  Scale,
  Scissors,
  Scroll,
  Shell,
  Shield,
  Shirt,
  Shrimp,
  Signpost,
  Skull,
  Snowflake,
  Spade,
  Sprout,
  Star,
  Sun,
  Sword,
  Telescope,
  Tent,
  Ticket,
  Tornado,
  Tractor,
  TreePalm,
  TreePine,
  Trophy,
  Umbrella,
  Utensils,
  VenetianMask,
  Wheat,
  Worm,
  Zap,
  type LucideIcon,
} from "lucide-react";

import { ArcLaneSeal } from "@/components/arcs/arc-lane-seal";
import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";
import { sessionSessionPhaseVisual } from "@/lib/code-session-store/session-phase-visual";
import { TugArcSigil } from "@/components/tugways/tug-arc-sigil";
import { TugSeal } from "@/components/tugways/tug-seal";

import type { SpikeDef } from "./spike-registry";

// ---------------------------------------------------------------------------
// The set
// ---------------------------------------------------------------------------

/** One emblem: a stable id, the one word it is called by, and its picture. */
interface Emblem {
  /** Stable, lowercase. What a session record would store. */
  id: string;
  /** The one word a reader calls it by. */
  name: string;
  icon: LucideIcon;
}

interface EmblemFamily {
  name: string;
  emblems: readonly Emblem[];
}

const e = (id: string, name: string, icon: LucideIcon): Emblem => ({ id, name, icon });

/** The proposed hundred: twenty families of five, the first fifty first. */
const FAMILIES: readonly EmblemFamily[] = [
  {
    name: "Sea",
    emblems: [
      e("anchor", "Anchor", Anchor),
      e("boat", "Boat", Sailboat),
      e("fish", "Fish", Fish),
      e("shell", "Shell", Shell),
      e("shrimp", "Shrimp", Shrimp),
    ],
  },
  {
    name: "Sky",
    emblems: [
      e("sun", "Sun", Sun),
      e("moon", "Moon", Moon),
      e("star", "Star", Star),
      e("cloud", "Cloud", Cloud),
      e("bolt", "Bolt", Zap),
    ],
  },
  {
    name: "Air",
    emblems: [
      e("snow", "Snow", Snowflake),
      e("rainbow", "Rainbow", Rainbow),
      e("umbrella", "Umbrella", Umbrella),
      e("tornado", "Tornado", Tornado),
      e("rocket", "Rocket", Rocket),
    ],
  },
  {
    name: "Plants",
    emblems: [
      e("leaf", "Leaf", Leaf),
      e("pine", "Pine", TreePine),
      e("palm", "Palm", TreePalm),
      e("sprout", "Sprout", Sprout),
      e("rose", "Rose", Rose),
    ],
  },
  {
    name: "Land",
    emblems: [
      e("mountain", "Mountain", Mountain),
      e("flame", "Flame", Flame),
      e("tent", "Tent", Tent),
      e("castle", "Castle", Castle),
      e("temple", "Temple", Landmark),
    ],
  },
  {
    name: "Food",
    emblems: [
      e("apple", "Apple", Apple),
      e("cherry", "Cherry", Cherry),
      e("cone", "Cone", IceCreamCone),
      e("pizza", "Pizza", Pizza),
      e("wheat", "Wheat", Wheat),
    ],
  },
  {
    name: "Creatures",
    emblems: [
      e("bird", "Bird", Bird),
      e("cat", "Cat", Cat),
      e("bug", "Bug", Bug),
      e("paw", "Paw", PawPrint),
      e("ghost", "Ghost", Ghost),
    ],
  },
  {
    name: "Treasure",
    emblems: [
      e("key", "Key", Key),
      e("crown", "Crown", Crown),
      e("gem", "Gem", Gem),
      e("heart", "Heart", Heart),
      e("trophy", "Trophy", Trophy),
    ],
  },
  {
    name: "Tools",
    emblems: [
      e("hammer", "Hammer", Hammer),
      e("scissors", "Scissors", Scissors),
      e("sword", "Sword", Sword),
      e("shield", "Shield", Shield),
      e("hex", "Hex", Hexagon),
    ],
  },
  {
    name: "Things",
    emblems: [
      e("bulb", "Bulb", Lightbulb),
      e("hourglass", "Hourglass", Hourglass),
      e("glasses", "Glasses", Glasses),
      e("note", "Note", Music),
      e("bike", "Bike", Bike),
    ],
  },
  {
    name: "Games",
    emblems: [
      e("dice", "Dice", Dice5),
      e("puzzle", "Puzzle", Puzzle),
      e("spade", "Spade", Spade),
      e("knight", "Knight", ChessKnight),
      e("joystick", "Joystick", Joystick),
    ],
  },
  {
    name: "Party",
    emblems: [
      e("gift", "Gift", Gift),
      e("popper", "Popper", PartyPopper),
      e("mask", "Mask", VenetianMask),
      e("ribbon", "Ribbon", Ribbon),
      e("cane", "Cane", CandyCane),
    ],
  },
  {
    name: "Study",
    emblems: [
      e("atom", "Atom", Atom),
      e("telescope", "Telescope", Telescope),
      e("globe", "Globe", Globe),
      e("cap", "Cap", GraduationCap),
      e("dna", "DNA", Dna),
    ],
  },
  {
    name: "Show",
    emblems: [
      e("drum", "Drum", Drum),
      e("headphones", "Headphones", Headphones),
      e("camera", "Camera", Camera),
      e("clapper", "Clapper", Clapperboard),
      e("ticket", "Ticket", Ticket),
    ],
  },
  {
    name: "Travel",
    emblems: [
      e("plane", "Plane", Plane),
      e("car", "Car", Car),
      e("bus", "Bus", Bus),
      e("tractor", "Tractor", Tractor),
      e("helicopter", "Helicopter", Helicopter),
    ],
  },
  {
    name: "Craft",
    emblems: [
      e("palette", "Palette", Palette),
      e("scale", "Scale", Scale),
      e("helmet", "Helmet", HardHat),
      e("hand", "Hand", Hand),
      e("factory", "Factory", Factory),
    ],
  },
  {
    name: "Home",
    emblems: [
      e("house", "House", House),
      e("shirt", "Shirt", Shirt),
      e("piggy", "Piggy", PiggyBank),
      e("bath", "Bath", Bath),
      e("luggage", "Luggage", Luggage),
    ],
  },
  {
    name: "Kitchen",
    emblems: [
      e("cup", "Cup", Coffee),
      e("utensils", "Utensils", Utensils),
      e("milk", "Milk", Milk),
      e("amphora", "Amphora", Amphora),
      e("magnet", "Magnet", Magnet),
    ],
  },
  {
    name: "Critters",
    emblems: [
      e("rabbit", "Rabbit", Rabbit),
      e("worm", "Worm", Worm),
      e("crane", "Crane", Origami),
      e("bone", "Bone", Bone),
      e("footprints", "Footprints", Footprints),
    ],
  },
  {
    name: "Quest",
    emblems: [
      e("map", "Map", MapIcon),
      e("scroll", "Scroll", Scroll),
      e("flag", "Flag", Flag),
      e("signpost", "Signpost", Signpost),
      e("skull", "Skull", Skull),
    ],
  },
];

const EMBLEMS: readonly Emblem[] = FAMILIES.flatMap((family) => family.emblems);

const byId = (id: string): Emblem => {
  const found = EMBLEMS.find((emblem) => emblem.id === id);
  if (found === undefined) throw new Error(`no emblem "${id}"`);
  return found;
};

/**
 * The groups inside the hundred a reader is most likely to mix up, each with
 * what the members share. These are the ones to look at before agreeing to
 * the set.
 */
const NEAR_GROUPS: readonly { shared: string; ids: readonly string[] }[] = [
  { shared: "Spokes from a centre", ids: ["sun", "snow", "atom"] },
  { shared: "A peak", ids: ["mountain", "tent", "pine", "crown", "temple"] },
  { shared: "A leaning stroke", ids: ["sword", "rocket", "key", "cane", "dna", "plane"] },
  { shared: "A bowl on a stem", ids: ["trophy", "cone", "umbrella", "palm"] },
  { shared: "Ears and a tail", ids: ["cat", "rabbit", "paw"] },
  { shared: "On wheels", ids: ["bike", "car", "bus", "tractor"] },
  { shared: "Two rounds", ids: ["cherry", "glasses", "bike", "scissors", "footprints"] },
  { shared: "A rounded body", ids: ["apple", "heart", "shield", "ghost", "bulb", "hex"] },
  { shared: "A box", ids: ["gift", "dice", "castle", "factory", "luggage", "clapper"] },
];

/** A deck's worth of sessions, for the identity-line section. */
const MOCK_SESSIONS: readonly { emblem: string; callsign: string; arc?: string; lane?: number }[] = [
  { emblem: "anchor", callsign: "mighty-cabin", arc: "sheet-split", lane: 3 },
  { emblem: "bolt", callsign: "odd-kiln" },
  { emblem: "pine", callsign: "curly-apple", arc: "list-view-split", lane: 1 },
  { emblem: "ghost", callsign: "quiet-harbor", arc: "text-editor-split", lane: 12 },
  { emblem: "key", callsign: "brisk-lantern" },
];

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

type EmblemSize = 14 | 18 | 22 | 26;

interface EmblemSealProps {
  emblem: Emblem;
  /** The ring's diameter in px. 18 is the lane seal's; 22 is `TugSeal`'s own. */
  size?: EmblemSize;
  /** A series hue for the ring's edge, 1 to 8. Absent, the data tone. */
  hue?: number;
  /** The picture's stroke on lucide's 24-unit grid. */
  stroke?: number;
  /** Draw the ring on the raised ground instead of the host's. */
  raised?: boolean;
}

/** One emblem in a seal's ring. The ring, its edge and its hues are `TugSeal`'s. */
function EmblemSeal({ emblem, size = 22, hue, stroke = 2, raised = false }: EmblemSealProps): React.ReactElement {
  const Icon = emblem.icon;
  return (
    <TugSeal
      className="sp-emblem"
      data-size={size}
      data-ground={raised ? "raised" : undefined}
      role="img"
      aria-label={emblem.name}
      title={emblem.name}
      {...(hue !== undefined ? { hue } : {})}
    >
      <Icon size="1em" strokeWidth={stroke} aria-hidden="true" />
    </TugSeal>
  );
}

/** An emblem over its name. */
function NamedEmblem({ emblem }: { emblem: Emblem }): React.ReactElement {
  return (
    <span className="sp-emblem-named">
      <EmblemSeal emblem={emblem} size={22} />
      <span className="sp-emblem-name">{emblem.name}</span>
    </span>
  );
}

const SIZES: readonly { size: EmblemSize; note: string }[] = [
  { size: 14, note: "14px: below the floor, for reference" },
  { size: 18, note: "18px: the smallest an emblem goes" },
  { size: 22, note: "22px: the sweet spot" },
  { size: 26, note: "26px: large, for a dialog or an alert" },
];

// ---------------------------------------------------------------------------
// The lockup: the phase dot and the emblem as one mark
// ---------------------------------------------------------------------------

/**
 * The capsule: the session's real pulsing dot, driven through the same phase
 * map the identity line uses, and its emblem, in one stadium outline. The dot
 * sits in the left end and the emblem in the right, unringed.
 *
 * The pair, the bead and the split capsule were tried beside it and retired.
 */

/** The phases worth judging the lockup in, by the session phase keys. */
const LOCKUP_PHASES: readonly { key: string; label: string; emblem: string }[] = [
  { key: "idle", label: "Idle", emblem: "anchor" },
  { key: "streaming", label: "Working", emblem: "bolt" },
  { key: "awaiting_approval", label: "Asking", emblem: "pine" },
  { key: "background", label: "Background", emblem: "ghost" },
  { key: "done", label: "Done", emblem: "key" },
  { key: "errored", label: "Errored", emblem: "cherry" },
];

type LockupHeight = 22 | 26;

/** The session's pulsing dot, in the box the identity line gives it. */
function PhaseDot({ phase, size }: { phase: string; size: number }): React.ReactElement {
  return (
    <TugProgressIndicator
      variant="pulsing-dot"
      size={size}
      phase={phase}
      phaseVisual={sessionSessionPhaseVisual}
      aria-hidden
    />
  );
}

interface LockupProps {
  emblem: Emblem;
  phase: string;
  height?: LockupHeight;
}

/** The dot and the emblem as one mark: the capsule. */
function Lockup({ emblem, phase, height = 22 }: LockupProps): React.ReactElement {
  const Icon = emblem.icon;
  return (
    <span
      className="sp-lockup"
      data-height={height}
      role="img"
      aria-label={`${emblem.name}, ${phase}`}
      title={`${emblem.name} · ${phase}`}
    >
      <span className="sp-lockup-dot">
        <PhaseDot phase={phase} size={16} />
      </span>
      <span className="sp-lockup-emblem">
        <Icon size="1em" strokeWidth={2} aria-hidden="true" />
      </span>
    </span>
  );
}

/**
 * A mock session atom: the pill's skin, its dot at the chip's own size (6px
 * in a 12px box), the emblem, and the reference. The pill is already an
 * enclosure, so the emblem goes in bare, with no ring of its own.
 */
function MockAtom({ emblem, phase, label }: { emblem: Emblem; phase: string; label: string }): React.ReactElement {
  const Icon = emblem.icon;
  // The emblem is grouped with the name, not with the dot: in an atom the
  // emblem says WHICH session, so it is set against the name it stands for,
  // and the dot keeps its own distance as the session's state.
  return (
    <span className="sp-lockup-atom">
      <PhaseDot phase={phase} size={12} />
      <span className="sp-lockup-atom-named">
        <span className="sp-lockup-atom-emblem">
          <Icon size="1em" strokeWidth={2} aria-hidden="true" />
        </span>
        <span className="sp-lockup-atom-label">{label}</span>
      </span>
    </span>
  );
}
function LockupSections(): React.ReactElement {
  return (
    <>
      <section className="sp-section">
        <h2 className="sp-section-title">The capsule: phase dot and emblem as one mark</h2>
        <div className="sp-emblem-block">
          {([22, 26] as const).map((height) => (
            <div key={height} className="sp-lockup-grid">
              <span className="sp-emblem-label sp-lockup-grid-height">{height}px</span>
              {LOCKUP_PHASES.map((phase) => (
                <span key={phase.key} className="sp-lockup-cell">
                  <Lockup emblem={byId(phase.emblem)} phase={phase.key} height={height} />
                  {height === 22 ? <span className="sp-emblem-name">{phase.label}</span> : null}
                </span>
              ))}
            </div>
          ))}
        </div>
      </section>

      <section className="sp-section">
        <h2 className="sp-section-title">In a masthead line, at 26px</h2>
        <div className="sp-emblem-lines">
          {MOCK_SESSIONS.map((session, index) => {
            const phase = LOCKUP_PHASES[(index + 1) % LOCKUP_PHASES.length];
            return (
              <div key={session.callsign} className="sp-lockup-masthead">
                <Lockup emblem={byId(session.emblem)} phase={phase.key} height={26} />
                <span className="sp-lockup-masthead-title">Split the sheet into modules</span>
                <span className="sp-emblem-label">tug/{session.callsign}</span>
              </div>
            );
          })}
        </div>
      </section>

      <section className="sp-section">
        <h2 className="sp-section-title">In a session atom, which is 22px tall</h2>
        <div className="sp-emblem-block">
          <div className="sp-emblem-crowd">
            {LOCKUP_PHASES.map((phase, index) => (
              <MockAtom
                key={phase.key}
                emblem={byId(phase.emblem)}
                phase={phase.key}
                label={`tug/${MOCK_SESSIONS[index % MOCK_SESSIONS.length].callsign}`}
              />
            ))}
          </div>
          <p className="sp-lockup-prose">
            Asked <MockAtom emblem={byId("pine")} phase="awaiting_approval" label="tug/curly-apple" /> to
            hold until <MockAtom emblem={byId("bolt")} phase="streaming" label="tug/odd-kiln" /> lands
            its round, then to rebase onto it.
          </p>
        </div>
      </section>
    </>
  );
}

const STROKES: readonly number[] = [1.5, 2, 2.5];

function SpikeSessionEmblems(): React.ReactElement {
  return (
    <div className="sp-content">
      <LockupSections />

      <section className="sp-section">
        <h2 className="sp-section-title">The set: a hundred emblems, twenty families of five</h2>
        <div className="sp-emblem-families">
          {FAMILIES.map((family) => (
            <div key={family.name} className="sp-emblem-family">
              <span className="sp-emblem-label">{family.name}</span>
              <div className="sp-emblem-row">
                {family.emblems.map((emblem) => (
                  <NamedEmblem key={emblem.id} emblem={emblem} />
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="sp-section">
        <h2 className="sp-section-title">All hundred at once, at each working size</h2>
        {SIZES.map(({ size, note }) => (
          <div key={size} className="sp-emblem-block">
            <span className="sp-emblem-label">{note}</span>
            <div className="sp-emblem-crowd">
              {EMBLEMS.map((emblem) => (
                <EmblemSeal key={emblem.id} emblem={emblem} size={size} />
              ))}
            </div>
          </div>
        ))}
      </section>

      <section className="sp-section">
        <h2 className="sp-section-title">In a session&rsquo;s identity line, beside a lane number</h2>
        <div className="sp-emblem-lines">
          {MOCK_SESSIONS.map((session) => (
            <div key={session.callsign} className="sp-emblem-line">
              <EmblemSeal emblem={byId(session.emblem)} size={18} />
              <span className="sp-emblem-callsign">{session.callsign}</span>
              {session.arc !== undefined ? (
                <TugArcSigil name={session.arc} data-slot="sp-emblem-arc" />
              ) : null}
              {session.lane !== undefined ? <ArcLaneSeal n={session.lane} /> : null}
            </div>
          ))}
        </div>
      </section>

      <section className="sp-section">
        <h2 className="sp-section-title">The ring&rsquo;s edge and ground</h2>
        <div className="sp-emblem-block">
          <span className="sp-emblem-label">Plain edge: the picture alone carries identity</span>
          <div className="sp-emblem-crowd">
            {EMBLEMS.slice(0, 25).map((emblem) => (
              <EmblemSeal key={emblem.id} emblem={emblem} size={22} />
            ))}
          </div>
        </div>
        <div className="sp-emblem-block">
          <span className="sp-emblem-label">Series hue on the edge: eight hues, a second cue</span>
          <div className="sp-emblem-crowd">
            {EMBLEMS.slice(0, 25).map((emblem, index) => (
              <EmblemSeal key={emblem.id} emblem={emblem} size={22} hue={(index % 8) + 1} />
            ))}
          </div>
        </div>
        <div className="sp-emblem-block">
          <span className="sp-emblem-label">On the raised ground: a disc, for a mark over a busy surface</span>
          <div className="sp-emblem-crowd">
            {EMBLEMS.slice(0, 25).map((emblem, index) => (
              <EmblemSeal key={emblem.id} emblem={emblem} size={22} hue={(index % 8) + 1} raised />
            ))}
          </div>
        </div>
      </section>

      <section className="sp-section">
        <h2 className="sp-section-title">Stroke weight, at 18px</h2>
        {STROKES.map((stroke) => (
          <div key={stroke} className="sp-emblem-block">
            <span className="sp-emblem-label">
              {stroke}
              {stroke === 2 ? " (lucide's own)" : ""}
            </span>
            <div className="sp-emblem-crowd">
              {EMBLEMS.slice(0, 25).map((emblem) => (
                <EmblemSeal key={emblem.id} emblem={emblem} size={18} stroke={stroke} />
              ))}
            </div>
          </div>
        ))}
      </section>

      <section className="sp-section">
        <h2 className="sp-section-title">Nearest neighbours: the groups most likely to be mixed up</h2>
        <div className="sp-emblem-near">
          {NEAR_GROUPS.map((group) => (
            <div key={group.shared} className="sp-emblem-near-group">
              <span className="sp-emblem-label">{group.shared}</span>
              <div className="sp-emblem-crowd">
                {group.ids.map((id) => (
                  <EmblemSeal key={id} emblem={byId(id)} size={18} />
                ))}
              </div>
              <div className="sp-emblem-crowd">
                {group.ids.map((id) => (
                  <EmblemSeal key={id} emblem={byId(id)} size={26} />
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export const spike: SpikeDef = {
  name: "session-emblems",
  title: "Session Emblems",
  blurb: "Which hundred marks can tell every session on the deck apart, each drawn in a seal's ring?",
  icon: "Anchor",
  size: {
    min: { width: 420, height: 350 },
    preferred: { width: 760, height: 720 },
  },
  component: () => <SpikeSessionEmblems />,
};
