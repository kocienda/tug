/**
 * emblems.ts — the hundred emblems a callsign is drawn from.
 *
 * Every cycle, and every session on no cycle, owns one emblem, given when it
 * is made and unique among everything open on the deck. A record stores the
 * emblem's **id**, which never changes; a reader says its **name**, and a
 * label reads it. The picture is a lucide icon.
 *
 * How the set was chosen. About three hundred lucide icons were drawn small,
 * and a mark was kept only when it passed these tests:
 *
 * 1. **It reads small.** Interior detail is gone at a seal's size, so the
 *    mark has to be carried by its outline. The floor is 18px.
 * 2. **It has one plain name.** "The anchor session" has to be sayable, and
 *    the name has to be the first one a reader would reach for.
 * 3. **It means nothing in the product already.** No lock, bell, gear, pin,
 *    flask or sparkle, and no letter, digit or typographic sign, which a seal
 *    already uses for a sketch's letter and an arc's lane number.
 *    No emblem's picture may be drawn anywhere else in the app, and a test
 *    holds that line: an emblem means its owner and nothing else. Seven once
 *    broke it, and were retired for marks from their own families: Shell
 *    (shell output) for Snail, Star (a recommended answer) for Satellite,
 *    Bolt (web fetch) for Wind, Rocket (Configure Tug) for Drone, Hammer (an
 *    arc's implement phase) for Shovel, Hourglass (the usage limit) for Lamp,
 *    Lightbulb (a thinking block) for Backpack.
 * 4. **It is not a circle.** A round mark inside a round ring reads as a
 *    second ring. The capsule and the atom draw the emblem bare, so the rule
 *    was relaxed once the set grew to a hundred; Globe is the one round mark.
 * 5. **It has no twin in the set.** Two marks that share a silhouette at
 *    14px are one mark, however different they are at 48px. Every mark was
 *    drawn beside every other, and one of each pair a reader could mistake
 *    was replaced: Axe for Hammer, Feather for Leaf, Lollipop for Shell, Kayak
 *    for Scissors, Turtle for Car, Drop for Flame, Flower for Atom, Martini
 *    for Cone, Banana for Moon, Carrot for Rocket, Helm for Snow.
 *
 * The hundred stand in twenty families of five. The families are there for the
 * reader's memory and for giving emblems out: taking each newcomer's emblem
 * from the family least used on the deck keeps neighbours unlike each other.
 *
 * Reopening the set needs a new reason, such as an emblem that fails on the
 * deck. An id, once given out, is never renamed or reused for another picture:
 * records hold it. A retired id is simply no longer in the set, and a record
 * still holding one is given a fresh emblem the next time it is opened or
 * projected, as a record with none is.
 *
 * @module lib/emblems
 */

import {
  Amphora,
  Anchor,
  Apple,
  Atom,
  Backpack,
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
  Drone,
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
  Hand,
  HardHat,
  Headphones,
  Heart,
  Helicopter,
  Hexagon,
  House,
  IceCreamCone,
  Joystick,
  Key,
  Lamp,
  Landmark,
  Leaf,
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
  Rose,
  Sailboat,
  Satellite,
  Scale,
  Scissors,
  Scroll,
  Shield,
  Shirt,
  Shovel,
  Shrimp,
  Signpost,
  Skull,
  Snail,
  Snowflake,
  Spade,
  Sprout,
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
  Wind,
  Worm,
  type LucideIcon,
} from "lucide-react";

/** One emblem: a stable id, the one word it is called by, and its picture. */
export interface Emblem {
  /** Stable and lowercase. What a record stores. */
  readonly id: string;
  /** The one word a reader calls it by. */
  readonly name: string;
  readonly icon: LucideIcon;
}

/** Five emblems that share a theme, kept together for giving out. */
export interface EmblemFamily {
  readonly name: string;
  readonly emblems: readonly Emblem[];
}

const e = (id: string, name: string, icon: LucideIcon): Emblem => ({ id, name, icon });

/** The hundred, in twenty families of five. The order is the giving-out order. */
export const EMBLEM_FAMILIES: readonly EmblemFamily[] = [
  {
    name: "Sea",
    emblems: [
      e("anchor", "Anchor", Anchor),
      e("boat", "Boat", Sailboat),
      e("fish", "Fish", Fish),
      e("snail", "Snail", Snail),
      e("shrimp", "Shrimp", Shrimp),
    ],
  },
  {
    name: "Sky",
    emblems: [
      e("sun", "Sun", Sun),
      e("moon", "Moon", Moon),
      e("satellite", "Satellite", Satellite),
      e("cloud", "Cloud", Cloud),
      e("wind", "Wind", Wind),
    ],
  },
  {
    name: "Air",
    emblems: [
      e("snow", "Snow", Snowflake),
      e("rainbow", "Rainbow", Rainbow),
      e("umbrella", "Umbrella", Umbrella),
      e("tornado", "Tornado", Tornado),
      e("drone", "Drone", Drone),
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
      e("shovel", "Shovel", Shovel),
      e("scissors", "Scissors", Scissors),
      e("sword", "Sword", Sword),
      e("shield", "Shield", Shield),
      e("hex", "Hex", Hexagon),
    ],
  },
  {
    name: "Things",
    emblems: [
      e("backpack", "Backpack", Backpack),
      e("lamp", "Lamp", Lamp),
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

/** All hundred, family by family. */
export const EMBLEMS: readonly Emblem[] = EMBLEM_FAMILIES.flatMap((family) => family.emblems);

const BY_ID: ReadonlyMap<string, Emblem> = new Map(EMBLEMS.map((emblem) => [emblem.id, emblem]));

/**
 * The emblem a record's id names, or `undefined` for an id this build does not
 * know (a record written by a later build, or none at all).
 */
export function emblemById(id: string | null | undefined): Emblem | undefined {
  return id == null ? undefined : BY_ID.get(id);
}

/** How many tints an emblem can take: the chart's eight series hues. */
export const EMBLEM_TINTS = 8;

/**
 * An emblem's tint, as a record carries it: a series hue 1 to
 * {@link EMBLEM_TINTS}, or null for the ink. Anything else (a tint a later
 * build added, a stray value) is the ink, never a guess at another hue.
 */
export function emblemTint(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= EMBLEM_TINTS ? value : null;
}

/** One element of an emblem's picture: a tag and its attributes, on a 24px grid. */
export type EmblemNodeElement = readonly [string, Readonly<Record<string, string | number>>];

/** An emblem's picture as data: the elements its lucide icon draws. */
export type EmblemNode = readonly EmblemNodeElement[];

const NODES = new Map<string, EmblemNode>();

/**
 * The elements an emblem's picture is drawn from, read from its own lucide
 * icon, so a renderer that cannot mount the component (the canvas bake) draws
 * the same geometry the live pill does rather than a second copy of it.
 *
 * A lucide icon is a `forwardRef` whose render only builds an element and
 * passes its node as `iconNode`, so calling the render reads the node without
 * mounting anything. `emblems.test` holds this against every emblem.
 */
export function emblemNode(emblem: Emblem): EmblemNode {
  const known = NODES.get(emblem.id);
  if (known !== undefined) return known;
  const render = (emblem.icon as unknown as { render?: (props: object, ref: null) => unknown }).render;
  const element = render?.({}, null) as { props?: { iconNode?: unknown } } | undefined;
  const raw = element?.props?.iconNode;
  const node: EmblemNode = Array.isArray(raw)
    ? raw.map(([tag, attrs]: [string, Record<string, string | number>]) => {
        const { key: _key, ...rest } = attrs;
        return [tag, rest] as const;
      })
    : [];
  NODES.set(emblem.id, node);
  return node;
}
