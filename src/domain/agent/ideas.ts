import { BRIEF_LIMITS, type HouseBrief } from "../brief/schema";
import { assessHouse, LIGHT_RATIO, neighbourRooms, roomRegion, roomWalls, type AssessedRoom } from "../design/analysis";
import { STYLE_LOOKS, tasteOf, type StyleLook, type Taste } from "../design/taste";
import { extensionParts, storeysOf } from "../exterior/extensions";
import { compassSide, rearSideOf, streetSide, type StreetSide } from "../exterior/facing";
import { furnitureInRoom } from "../furniture/layout";
import { levelOf } from "../plan/levels";
import type { FurnitureKind, Id, Level, PlanDocument, Room, RoomType } from "../plan/types";
import { matchingPreset, type ExteriorPresetId } from "../project/exterior";
import { INTERIOR_STYLE_LABEL, type Appearance } from "../project/schema";
import type { Site } from "../project/site";
import { wallsFacing } from "./exteriorTools";
import { hasGarageDoor } from "./garage";
import type { ToolRegistry } from "./registry";
import type { HouseSizing } from "./replanHouse";
import type { AgentContext } from "./request";
import { windowRooms } from "./windowRooms";

/**
 * What the assistant suggests before it's asked: ideas for this house, in the
 * place the person is in, about what they've picked. An idea is read off the
 * house (a front door with no porch, a dark bedroom), and carries the tool
 * call that would do it. `workingIdeas` tries that call on a copy of the
 * house and drops the idea when it fails, so nothing is suggested that the
 * assistant couldn't build here.
 *
 * To suggest something new, add it to the list for its place, likeliest
 * first. An idea whose tool isn't in the registry is never shown.
 */

export type IdeaPlace = AgentContext["tab"];
export const IDEA_ICONS = ["room", "bed", "bath", "desk", "sofa", "sun", "garden", "stairs", "door", "window", "house", "paint", "car", "storage"] as const;
export type IdeaIcon = (typeof IDEA_ICONS)[number];

export interface Idea {
  /** What it does. Two ideas with one id are two ways to do it; the first that works is shown. */
  id: string;
  place: IdeaPlace;
  icon: IdeaIcon;
  /** The idea in a few words. */
  title: string;
  /** Why it suits this house, or what it would look like. */
  why: string;
  /** The message sent when it's picked: a request that says everything the tool call does. */
  ask: string;
  try: { tool: string; input: Record<string, unknown> };
  /** What the house must have afterwards, when the tool can succeed without quite doing what was asked. */
  gives?: { bedrooms: number };
  /** Whether it's about what the person has picked, not the house as a whole. */
  picked?: boolean;
}

export interface IdeaHouse {
  document: PlanDocument;
  appearance: Appearance;
  brief: HouseBrief;
  site?: Site;
  sizing?: HouseSizing;
  /** What's picked, when something is. */
  focus?: AgentContext["focus"];
}

const KITCHENS: ReadonlySet<RoomType> = new Set(["kitchen", "kitchen_dining"]);
const BEDS: ReadonlySet<RoomType> = new Set(["bedroom", "primary_bedroom"]);
const BATHS: ReadonlySet<RoomType> = new Set(["bathroom", "ensuite"]);
/** Rooms people sit, cook, work or sleep in, which want daylight. */
const LIVED_IN: ReadonlySet<RoomType> = new Set(["living", "kitchen", "kitchen_dining", "dining", "office", "bedroom", "primary_bedroom"]);
const TABLES: ReadonlySet<FurnitureKind> = new Set(["dining_set_4", "dining_set_6"]);

/** The words the app itself names rooms with; a name made of anything else is one the person chose. */
const USUAL_WORDS = new Set("room living kitchen dining bedroom master primary main guest family bathroom shower ensuite wc utility hall landing office study home storage store wardrobe walk-in garage snug lounge pantry open-plan plant".split(" "));

/** A room's name in the middle of a sentence: "the kitchen", "bedroom 2", "the open-plan kitchen", "Ava's room". */
export function inSentence(name: string): string {
  const words = name.toLowerCase().split(/[\s/]+/).filter(Boolean);
  if (!words.every((w) => USUAL_WORDS.has(w) || /^\d+$/.test(w))) return name;
  if (name.includes("/")) return words.includes("kitchen") && words.includes("living") ? "the open-plan kitchen" : words.includes("kitchen") ? "the kitchen-diner" : `the ${words.join("-")}`;
  const plain = words.map((w) => (w === "wc" ? "WC" : w)).join(" ");
  return /\d$/.test(plain) ? plain : `the ${plain}`;
}
const area = (r: AssessedRoom) => `${Math.round(r.area)} m²`;

interface Facts {
  house: IdeaHouse;
  ground: Level;
  /** Largest first. */
  rooms: AssessedRoom[];
  has: (...types: RoomType[]) => boolean;
  /** The largest room of these uses. */
  find: (types: ReadonlySet<RoomType> | RoomType) => AssessedRoom | undefined;
  bedrooms: AssessedRoom[];
  levelOf: (id: Id) => Level;
  /** Window area per m² of a room's floor. */
  light: (r: AssessedRoom) => number;
  furnitureIn: (r: AssessedRoom) => ReadonlySet<FurnitureKind>;
  /** What the person said they like, and what suits it. */
  taste: Taste;
  suits: StyleLook | undefined;
  /** Why an idea suits their style, or `otherwise` when they haven't said. */
  because: (otherwise: string) => string;
}

function factsOf(house: IdeaHouse): Facts {
  const { document } = house;
  const rooms = assessHouse(document).rooms;
  const glass = new Map<Id, number>();
  for (const level of document.levels) {
    for (const [windowId, roomId] of windowRooms(level)) {
      const w = level.openings[windowId];
      glass.set(roomId, (glass.get(roomId) ?? 0) + w.width * w.height);
    }
  }
  const floor = (id: Id) => levelOf(document, id)!;
  const taste = tasteOf(house.brief, house.appearance);
  const suits = taste.style ? STYLE_LOOKS[taste.style] : undefined;
  return {
    taste,
    suits,
    because: (otherwise) => (suits && taste.style ? `Suits the ${INTERIOR_STYLE_LABEL[taste.style].toLowerCase()} look you like` : otherwise),
    house,
    ground: document.levels[0],
    rooms,
    has: (...types) => rooms.some((r) => types.includes(r.type)),
    find: (types) => rooms.find((r) => (typeof types === "string" ? r.type === types : types.has(r.type))),
    bedrooms: rooms.filter((r) => BEDS.has(r.type)),
    levelOf: floor,
    light: (r) => (glass.get(r.id) ?? 0) / r.area,
    furnitureIn: (r) => new Set(furnitureInRoom(floor(r.id), r.id).map((f) => f.kind)),
  };
}

const roomData = (f: Facts, r: AssessedRoom): Room => f.levelOf(r.id).rooms[r.id];
const mainBedroom = (f: Facts) => f.rooms.find((r) => r.type === "primary_bedroom") ?? f.bedrooms[0];

/** The first of each list, then the second of each, and so on. */
function inTurn(lists: Idea[][]): Idea[] {
  const longest = Math.max(0, ...lists.map((l) => l.length));
  return Array.from({ length: longest }, (_, i) => lists.flatMap((l) => l[i] ?? [])).flat();
}

// ── Ideas any place can use for one room ──────────────────────────────────

/** More daylight: a window on each outside side of the room, to try in turn. */
function daylight(f: Facts, r: AssessedRoom, place: IdeaPlace): Idea[] {
  const sides = [...new Set(roomWalls(f.levelOf(r.id), r.id).filter((w) => w.external).map((w) => w.side))];
  const name = inSentence(r.name);
  return sides.map((side) => ({
    id: `light-${r.id}`,
    place,
    icon: "sun",
    title: `Bring more light into ${name}`,
    why: f.light(r) === 0 ? "It has no window of its own yet" : `Its windows are small for ${area(r)}`,
    ask: `Add another window to ${name}, on its ${side} wall`,
    try: { tool: "add_window", input: { roomId: r.id, side } },
  }));
}

const goal = (r: AssessedRoom, id: string, goalId: string, icon: IdeaIcon, title: string, why: string, ask = title): Idea => ({
  id: `${id}-${r.id}`,
  place: "plan",
  icon,
  title,
  why,
  ask,
  try: { tool: "improve_room", input: { roomId: r.id, goal: goalId } },
});

const partition = (from: AssessedRoom, id: string, type: RoomType, size: [number, number], icon: IdeaIcon, title: string, why: string, ask: string, name?: string): Idea => ({
  id,
  place: "plan",
  icon,
  title,
  why,
  ask,
  try: { tool: "add_room", input: { fromRoomId: from.id, type, widthM: size[0], depthM: size[1], ...(name ? { name } : {}) } },
});

// ── Layout ────────────────────────────────────────────────────────────────

function openUp(f: Facts, r: AssessedRoom): Idea[] {
  const near = new Set(neighbourRooms(f.levelOf(r.id), r.id));
  const day: RoomType[] = ["living", "kitchen", "kitchen_dining", "dining"];
  // Not for someone who has said they like separate rooms.
  if (!day.includes(r.type) || f.taste.space === "separate") return [];
  return f.rooms
    .filter((o) => near.has(o.id) && day.includes(o.type) && !(o.type === "living" && r.type === "living"))
    .map((o) => ({
      id: `open-${[r.id, o.id].sort().join("-")}`,
      place: "plan",
      icon: "sofa",
      title: `Open ${inSentence(r.name)} into ${inSentence(o.name)}`,
      why: `They're side by side, and would make one space of about ${Math.round(r.area + o.area)} m²`,
      ask: `Take out the wall between ${inSentence(r.name)} and ${inSentence(o.name)} to make one open-plan space`,
      try: { tool: "merge_rooms", input: { roomA: r.id, roomB: o.id } },
    }));
}

function wardrobe(r: AssessedRoom): Idea[] {
  if (r.area < 13) return [];
  const name = inSentence(r.name);
  return [partition(r, `wardrobe-${r.id}`, "storage", [1.8, 2], "storage", `Give ${name} a walk-in wardrobe`, `At ${area(r)} it can spare a corner`, `Add a walk-in wardrobe, about 1.8 by 2 m, in a corner of ${name}`, "Walk-in wardrobe")];
}

const ensuite = (f: Facts, r: AssessedRoom): Idea[] =>
  neighbourRooms(f.levelOf(r.id), r.id).some((id) => f.levelOf(id).rooms[id].type === "ensuite") ? [] : [goal(r, "ensuite", "add_ensuite", "bath", `Add an ensuite to ${inSentence(r.name)}`, "A bathroom of its own, off the bedroom")];

function toOffice(f: Facts): Idea[] {
  if (f.has("office") || f.bedrooms.length < 3) return [];
  const r = f.bedrooms.at(-1)!;
  return [{ id: "office", place: "plan", icon: "desk", title: `Turn ${inSentence(r.name)} into a home office`, why: `It's the smallest of your ${f.bedrooms.length} bedrooms`, ask: `Turn ${inSentence(r.name)} into a home office`, try: { tool: "set_room_type", input: { roomId: r.id, type: "office" } } }];
}

function planRoomIdeas(f: Facts, r: AssessedRoom): Idea[] {
  const name = inSentence(r.name);
  const out: Idea[] = [];
  if (BEDS.has(r.type)) out.push(...ensuite(f, r), ...wardrobe(r));
  out.push(...openUp(f, r));
  if (KITCHENS.has(r.type) && !f.furnitureIn(r).has("kitchen_island")) out.push(goal(r, "island", "add_kitchen_island", "room", `Fit an island in ${name}`, "Somewhere to cook, sit and talk"));
  if (LIVED_IN.has(r.type) && f.light(r) < LIGHT_RATIO) out.push(...daylight(f, r, "plan"));
  if (r.type !== "hall") out.push(goal(r, "larger", "make_larger", "room", `Make ${name} bigger`, `It's ${area(r)} now; the rooms beside it would give a little`));
  if (r.type === "bedroom" && !f.has("office") && f.bedrooms.length > 1) out.push({ id: `office-${r.id}`, place: "plan", icon: "desk", title: `Make ${name} a home office`, why: `You'd still have ${f.bedrooms.length - 1} bedroom${f.bedrooms.length > 2 ? "s" : ""}`, ask: `Turn ${name} into a home office`, try: { tool: "set_room_type", input: { roomId: r.id, type: "office" } } });
  return out;
}

function planIdeas(f: Facts): Idea[] {
  const { document } = f.house;
  const out: Idea[] = [];
  const kitchen = f.find(KITCHENS);
  const living = f.find("living");
  const main = mainBedroom(f);
  const downstairs = f.rooms.filter((r) => f.ground.rooms[r.id]);
  if (kitchen) out.push(...openUp(f, kitchen));
  const relay = (id: string, title: string, why: string, ask: string, rooms: Record<string, number>): Idea => ({ id, place: "plan", icon: "sofa", title, why, ask, try: { tool: "replan_house", input: { rooms } }, gives: { bedrooms: f.bedrooms.length } });
  if (f.taste.space === "open" && kitchen && living) out.push(relay("all-open", "Lay it out open plan", "Kitchen, dining and living in one, as you like it", "Lay the house out again with an open-plan kitchen, dining and living space and the same bedrooms", { open_plan: 1 }));
  if (f.taste.space === "separate" && kitchen && !living) out.push(relay("separate", "Give the living room its own door", "Separate rooms, as you like them", "Lay the house out again with a separate living room and a kitchen-diner, and the same bedrooms", { open_plan: 0 }));
  if (!downstairs.some((r) => r.type === "wc" || r.type === "bathroom") && !downstairs.some((r) => r.type === "ensuite" && document.levels.length === 1)) {
    for (const from of downstairs.filter((r) => ["hall", "utility", "living", "kitchen_dining", "kitchen"].includes(r.type)).sort((a, b) => Number(b.type === "hall") - Number(a.type === "hall"))) {
      out.push(partition(from, "wc", "wc", [1, 1.8], "bath", "Add a downstairs toilet", "There isn't one on the ground floor yet", `Add a downstairs toilet, about 1 by 1.8 m, in a corner of ${inSentence(from.name)}`));
    }
  }
  if (main && !f.has("ensuite")) out.push(...ensuite(f, main));
  if (document.levels.length === 1) out.push({ id: "floor", place: "plan", icon: "stairs", title: "Add an upstairs", why: "More bedrooms and a bathroom, with stairs up from the hall", ask: "Add a floor upstairs with bedrooms and a bathroom", try: { tool: "add_floor", input: {} } });
  out.push(...toOffice(f));
  if (main) out.push(...wardrobe(main));
  const dark = f.rooms.filter((r) => LIVED_IN.has(r.type) && r.area > 6 && f.light(r) < LIGHT_RATIO * 0.75).sort((a, b) => f.light(a) - f.light(b))[0];
  if (dark) out.push(...daylight(f, dark, "plan"));
  if (kitchen && !f.furnitureIn(kitchen).has("kitchen_island")) out.push(goal(kitchen, "island", "add_kitchen_island", "room", `Fit an island in ${inSentence(kitchen.name)}`, "Somewhere to cook, sit and talk"));
  if (!f.has("utility")) {
    for (const from of [kitchen, living, ...f.rooms.filter((r) => r.type === "garage")]) {
      if (from) out.push(partition(from, "utility", "utility", [1.8, 2.2], "storage", "Add a utility room", `Keeps the washing out of ${kitchen ? inSentence(kitchen.name) : "the way"}`, `Add a utility room, about 1.8 by 2.2 m, in a corner of ${inSentence(from.name)}`));
    }
  }
  if (kitchen && !f.has("storage")) out.push(partition(kitchen, "pantry", "storage", [1.4, 1.6], "storage", "Add a walk-in pantry", `Shelves for everything, off ${inSentence(kitchen.name)}`, `Add a walk-in pantry, about 1.4 by 1.6 m, in a corner of ${inSentence(kitchen.name)}`, "Pantry"));
  const beds = f.bedrooms.length;
  if (beds > 0 && beds < BRIEF_LIMITS.maxBedrooms)
    out.push({ id: "bedrooms", place: "plan", icon: "bed", title: `Go up to ${beds + 1} bedrooms`, why: "Lays the rooms out again to make space; Undo brings this plan back", ask: `Lay the house out again with ${beds + 1} bedrooms`, try: { tool: "replan_house", input: { bedrooms: beds + 1 } }, gives: { bedrooms: beds + 1 } });
  if (!f.house.site?.plot && assessHouse(document).outside && f.ground.envelope.wallIds.length === 4)
    out.push({ id: "shape", place: "plan", icon: "house", title: "Try it as an L-shaped house", why: "Two wings round a corner of the garden, with the same rooms", ask: "Lay the house out again as an L shape with the same rooms", try: { tool: "replan_house", input: { shape: "L" } }, gives: { bedrooms: beds } });
  out.push({ id: "stairs", place: "plan", icon: "stairs", title: "Move the stairs into the hall", why: "Out of the room they come down in now", ask: "Move the stairs into the hall", try: { tool: "move_stairs", input: {} } });
  if (living && living.area < 35) out.push(goal(living, "larger", "make_larger", "sofa", `Make ${inSentence(living.name)} bigger`, `It's ${area(living)} now; the rooms beside it would give a little`));
  if (kitchen && kitchen.area < 35) out.push(goal(kitchen, "larger", "make_larger", "room", `Make ${inSentence(kitchen.name)} bigger`, `It's ${area(kitchen)} now; the rooms beside it would give a little`));
  if (main && main.area < 20) out.push(goal(main, "larger", "make_larger", "bed", `Make ${inSentence(main.name)} bigger`, `It's ${area(main)} now; the rooms beside it would give a little`));
  return out;
}

// ── Outside ───────────────────────────────────────────────────────────────

const outside = (id: string, icon: IdeaIcon, title: string, why: string, ask: string, tool: string, input: Record<string, unknown>): Idea => ({ id, place: "exterior", icon, title, why, ask, try: { tool, input } });
const SIDE_WORDS: Record<StreetSide, string> = { front: "the front", back: "the back", left: "the left side", right: "the right side" };

/** Ideas for one side of the house, for a wall that's picked. */
function wallIdeas(f: Facts, compass: "north" | "south" | "east" | "west"): Idea[] {
  const side = streetSide(compass, rearSideOf(f.ground));
  const where = SIDE_WORDS[side];
  const walls = wallsFacing(f.ground, compass).map((id) => f.ground.walls[id]);
  const facing = (finish: string) => walls.every((w) => (w.finish ?? f.house.appearance.exterior) === finish);
  const out: Idea[] = [];
  if (!facing("stone")) out.push(outside(`stone-${side}`, "paint", `Face ${where} in stone`, "The other walls keep what they have", `Face ${where} of the house in stone`, "set_wall_finish", { finish: "stone", side: compass }));
  out.push(outside(`glass-${side}`, "window", `Bigger windows on ${where}`, side === "back" ? "More of the garden from inside" : "Larger panes, set lower", `Make the windows on ${where} of the house larger`, "resize_windows", { size: "large", side: compass }));
  if (!facing("timber")) out.push(outside(`timber-${side}`, "paint", `Clad ${where} in timber`, "Warm boards against the rest of the house", `Clad ${where} of the house in timber`, "set_wall_finish", { finish: "timber", side: compass }));
  out.push(outside(`bay-${side}`, "window", `Put a bay window on ${where}`, "Standing out under a small roof of its own", `Turn a window on ${where} into a bay window`, "add_bay_window", { side, at: "centre" }));
  out.push(outside(`chimney-${side}`, "house", `Build a chimney on ${where}`, "A brick stack rising past the roof", `Add a brick chimney on ${where} of the house`, "add_chimney", { side: compass }));
  return out;
}

function extensionIdeas(f: Facts, extensionId: Id): Idea[] {
  const x = extensionParts(f.ground).find((p) => p.extension.id === extensionId);
  if (!x) return [];
  const change = (id: string, icon: IdeaIcon, title: string, why: string, ask: string, input: Record<string, unknown>) => outside(`${id}-${extensionId}`, icon, title, why, ask, "update_extension", { extensionId, ...input });
  const deeper = Math.round((x.depth + 1.5) * 10) / 10;
  const storeys = storeysOf(f.house.document, extensionId);
  return [
    ...(storeys < f.house.document.levels.length ? [change("taller", "house", "Add a storey to the extension", "A room upstairs over it, as tall as the house there", `Make this extension ${["", "", "two", "three"][storeys + 1]} storeys`, { storeys: storeys + 1 })] : []),
    ...(x.extension.roof.form !== "lean_to" ? [change("lean-to", "house", "Give the extension a lean-to roof", "One slope, running down from the house", "Give this extension a lean-to roof", { roof: "lean_to" })] : []),
    change("deeper", "garden", "Make the extension deeper", `${deeper.toFixed(1)} m out from the house instead of ${x.depth.toFixed(1)} m`, `Make this extension ${deeper.toFixed(1)} m deep`, { depthM: deeper }),
    ...(x.extension.roof.form !== "gabled" ? [change("gable", "house", "Give the extension a gabled roof", "A pitched roof with a proper gable", "Give this extension a gabled roof", { roof: "gabled" })] : []),
    change("clad", "paint", "Clad the extension in timber", "So it stands apart from the house", "Clad this extension in timber", { finish: "timber" }),
  ];
}

function outsideIdeas(f: Facts): Idea[] {
  const { document, appearance: look } = f.house;
  const rear = rearSideOf(f.ground);
  const front = compassSide("front", rear);
  const back = compassSide("back", rear);
  const elements = document.levels.flatMap((l) => Object.values(l.elements ?? {}));
  const has = (kind: string) => elements.some((e) => e.kind === kind);
  const grounds = Object.values(f.ground.grounds ?? {});
  const upstairs = document.levels.length > 1;
  const pitched = look.roofForm === "hipped" || look.roofForm === "gabled";
  const plain = (level: Level) => !Object.values(level.walls).some((w) => w.finish);
  const main = mainBedroom(f);
  const out: Idea[] = [];
  if (!has("porch")) out.push(outside("porch", "door", "Add a porch over the front door", "The front door has no shelter yet", "Add a porch with a gabled roof over the front door", "add_porch", {}));
  if (upstairs && !has("balcony")) {
    if (main && !f.ground.rooms[main.id]) out.push(outside("balcony", "garden", `Give ${inSentence(main.name)} a balcony`, "Glass doors opening onto the view", `Add a balcony off ${inSentence(main.name)}, with glass doors onto it`, "add_balcony", { roomId: main.id }));
    out.push(outside("balcony", "garden", "Add a balcony over the garden", "Glass doors opening onto the view", "Add a balcony upstairs at the back, over the garden", "add_balcony", {}));
  }
  if (plain(f.ground) && look.exterior !== "stone") out.push(outside("stone-front", "paint", "Face the front in stone", "The other walls keep what they have", "Face the front of the house in stone", "set_wall_finish", { finish: "stone", side: front }));
  if (!Object.keys(f.ground.extensions ?? {}).length) out.push(outside("garden-room", "sun", "Build a garden room at the back", "A glazed extension, 5 × 4 m, opening off the house", "Build a 5 by 4 m extension at the back of the house as a garden room", "add_extension", { side: back, widthM: 5, depthM: 4 }));
  if (!hasGarageDoor(f.ground) && !f.has("garage") && !grounds.some((g) => g.kind === "garage")) {
    for (const side of ["right", "left"] as const) out.push(outside("garage", "car", "Add a double garage", `On the ${side}, with a drive to the street`, `Add a double garage on the ${side} of the house`, "add_garage", { side, cars: 2 }));
  }
  const now = matchingPreset(look);
  const restyle = (id: ExteriorPresetId, title: string, why: string, ask: string) => (now === id ? [] : [outside(`look-${id}`, "house", title, f.suits?.outside === id ? "Goes with the look you like inside" : why, ask, "set_house_look", { preset: id })]);
  const looks = [
    ...restyle("farmhouse", "Try it as a modern farmhouse", "White walls, a steep gable and black frames", "Restyle the outside as a modern farmhouse"),
    ...restyle("mediterranean", "Try it as a Mediterranean villa", "Warm render under a shallow clay-tile roof", "Restyle the outside in a Mediterranean style"),
    ...restyle("modern", "Try it sleek and modern", "A flat roof, dark render and black frames", "Restyle the outside as modern"),
    ...restyle("scandinavian", "Try it Scandinavian", "Timber cladding under a low gable", "Restyle the outside in a Scandinavian style"),
    ...restyle("japanese", "Try it as a Japanese house", "Deep eaves, plaster between dark posts and a veranda", "Restyle the outside as a Japanese house"),
    ...restyle("ski_chalet", "Try it as a ski chalet", "Timber over stone, a broad low gable and a balcony", "Restyle the outside as a ski chalet"),
    ...restyle("neoclassical", "Try it as a neoclassical villa", "White walls, tall columns and a balustrade on the roof", "Restyle the outside as a neoclassical villa"),
    ...restyle("mid_century", "Try it mid-century modern", "A floating flat roof over timber and brick", "Restyle the outside as a mid-century modern house"),
    ...restyle("coastal", "Try it as a house by the sea", "Pale blue walls, grey frames and a yellow door", "Restyle the outside in a coastal style"),
    ...restyle("traditional_brick", "Try it in traditional brick", "Red brick under a hipped slate roof", "Restyle the outside in traditional red brick"),
  ].sort((a, b) => Number(b.try.input.preset === f.suits?.outside) - Number(a.try.input.preset === f.suits?.outside));
  out.push(...looks.slice(0, 1));
  if (upstairs && plain(document.levels.at(-1)!) && look.exterior !== "timber") out.push(outside("timber-top", "paint", "Clad the upstairs in timber", "Warm boards over plain walls below", "Clad the top floor in timber and leave the ground floor as it is", "set_wall_finish", { finish: "timber", floor: document.levels.length - 1 }));
  out.push(outside("glass-back", "window", "Bigger windows onto the garden", "More light and more of the view", "Make the windows at the back of the house larger", "resize_windows", { size: "large", side: back }));
  if (pitched && !has("dormer")) out.push(outside("dormers", "house", "Add two dormers at the front", "Small gabled windows in the roof", "Add two dormer windows to the front of the roof", "add_dormers", { side: front, count: 2 }));
  if (!grounds.some((g) => g.kind === "patio")) out.push(outside("patio", "garden", "Lay a big patio for eating outside", "Timber decking by the garden doors, 7 × 4 m", "Add a 7 by 4 m timber deck patio by the garden doors", "add_to_garden", { kind: "patio", widthM: 7, depthM: 4, surface: "decking" }));
  if (!has("chimney") && pitched) for (const side of ["left", "right"] as const) out.push(outside("chimney", "house", "Build a brick chimney", `On the ${side} side, rising past the roof`, `Add a brick chimney on the ${side} side of the house`, "add_chimney", { side: compassSide(side, rear), finish: "brick" }));
  if (!Object.values(f.ground.openings).some((o) => o.kind === "window" && o.bay)) for (const at of ["left", "right"] as const) out.push(outside("bay", "window", "Turn a front window into a bay", "It stands out under a small roof of its own", `Turn the ${at} front window into a bay window`, "add_bay_window", { side: "front", at }));
  if (!look.doorColour || look.doorColour === "white") out.push(outside("door", "door", "Paint the front door navy", "A bit of colour as you arrive", "Paint the front door navy", "set_house_look", { frontDoor: "navy" }));
  out.push(...looks.slice(1, 2));
  out.push(outside("sash", "window", "Sash windows with shutters", "A traditional front", "Give the front windows sash glazing and shutters", "set_window_style", { style: "sash", shutters: true, side: front }));
  out.push(...looks.slice(2));
  return out;
}

// ── Inside ────────────────────────────────────────────────────────────────

const inside = (id: string, r: AssessedRoom, icon: IdeaIcon, title: string, why: string, ask: string, tool: string, input: Record<string, unknown>): Idea => ({ id: `${id}-${r.id}`, place: "interior", icon, title, why, ask, try: { tool, input: { roomId: r.id, ...input } } });

function insideRoomIdeas(f: Facts, r: AssessedRoom): Idea[] {
  const name = inSentence(r.name);
  const room = roomData(f, r);
  const holds = f.furnitureIn(r);
  const paint = (colour: string, words: string, why: string) => (room.wallColour ? [] : [inside("paint", r, "paint", `Paint ${name} ${words}`, why, `Paint the walls of ${name} ${words}`, "set_room_finishes", { walls: colour })]);
  const floor = (material: string, title: string, why: string, ask: string) => (room.floorMaterial === material ? [] : [inside("floor", r, "room", title, why, ask, "set_room_finishes", { floor: material })]);
  const add = (id: string, kind: FurnitureKind, icon: IdeaIcon, title: string, why: string, ask: string) => (holds.has(kind) ? [] : [inside(id, r, icon, title, why, ask, "add_furniture", { kind })]);
  const suited = f.suits?.floor;
  const suitedFloor =
    suited && (room.floorMaterial !== suited.material || room.floorTone !== suited.tone)
      ? [inside("floor", r, "room", `Lay ${suited.words} in ${name}`, f.because(""), `Lay a floor of ${suited.words} in ${name}`, "set_room_finishes", { floor: suited.material, ...(suited.tone ? { floorTone: suited.tone } : {}) })]
      : [];
  const out: Idea[] = [];
  if (KITCHENS.has(r.type)) {
    const [colour, words] = f.suits?.cabinets ?? (["sage", "Sage"] as const);
    const [worktop, top] = f.suits?.worktop ?? (["marble", "marble"] as const);
    out.push(inside("cabinets", r, "paint", `${words} cabinets, ${top} worktops`, f.because(`A new look for ${name}, same layout`), `Make the kitchen units in ${name} ${words.toLowerCase()} with ${top} worktops`, "set_furniture_colour", { kinds: ["kitchen_run", "kitchen_island", "worktop"], colour, worktop }));
    out.push(...add("island", "kitchen_island", "room", `Put an island in ${name}`, "Somewhere to cook, sit and talk", `Add a kitchen island to ${name}`));
    if (r.type === "kitchen_dining" && ![...TABLES].some((k) => holds.has(k))) out.push(...add("table", "dining_set_6", "room", `Add a table for six to ${name}`, "There's nowhere to eat in it yet", `Add a dining table for six to ${name}`));
    out.push(...floor("stone", `Lay a stone floor in ${name}`, "Hard-wearing, and good by the garden", `Lay a stone floor in ${name}`));
  }
  if (r.type === "living") {
    // Wood is what it has already unless another floor was chosen, so the change is its shade.
    if (f.suits) out.push(...suitedFloor);
    else if (!room.floorTone) out.push(inside("floor", r, "room", `Dark wood floors in ${name}`, "Richer than the usual oak", `Lay dark wood boards in ${name}`, "set_room_finishes", { floor: "boards", floorTone: "dark" }));
    out.push(...add("books", "bookcase", "storage", `Add a bookcase to ${name}`, "Somewhere for books and pictures", `Add a bookcase to ${name}`));
    if (f.suits) out.unshift(...paint(...f.suits.wall, f.because("")));
    else out.push(...paint("forest", "dark green", "Deep and cosy in the evening"));
    const [seats, seatWords] = f.suits?.seats ?? (["terracotta", "terracotta"] as const);
    out.push(inside("sofa", r, "sofa", `${seatWords.charAt(0).toUpperCase()}${seatWords.slice(1)} sofas in ${name}`, f.because("Something warmer to sit on"), `Make the sofas and armchairs in ${name} ${seatWords}`, "set_furniture_colour", { kinds: ["sofa_3", "sofa_2", "armchair"], colour: seats }));
    out.push(...add("armchair", "armchair", "sofa", `Add an armchair to ${name}`, "A corner to read in", `Add an armchair to ${name}`));
  }
  if (BEDS.has(r.type)) {
    if (f.suits) out.push(...paint(...f.suits.bedroom, f.because("")));
    else out.push(...paint(r.type === "primary_bedroom" ? "navy" : "sage", r.type === "primary_bedroom" ? "navy" : "sage green", r.type === "primary_bedroom" ? "Dark and restful, like a good hotel" : "Soft, and easy to live with"));
    out.push(...floor("carpet", `Put carpet in ${name}`, "Warm underfoot first thing", `Lay carpet in ${name}`));
    out.push(...add("desk", "desk", "desk", `Add a desk to ${name}`, "There's a free spot for one", `Add a desk to ${name}`));
    out.push(...add("armchair", "armchair", "sofa", `Add an armchair to ${name}`, "A quiet place to sit", `Add an armchair to ${name}`));
  }
  if (BATHS.has(r.type)) {
    out.push(...floor("stone", `Lay stone in ${name}`, "Makes it feel like a spa", `Lay a stone floor in ${name}`), ...paint("sage", "sage green", "Calm and fresh"));
  }
  if (r.type === "office") {
    out.push(...paint("forest", "dark green", "Like an old library"), ...add("books", "bookcase", "storage", `Add a bookcase to ${name}`, "A wall of books behind the desk", `Add a bookcase to ${name}`), ...add("armchair", "armchair", "sofa", `Add an armchair to ${name}`, "For reading away from the desk", `Add an armchair to ${name}`));
  }
  if (r.type === "dining") {
    out.push(...paint("clay", "terracotta", "Glows by candlelight"), ...add("sideboard", "sideboard", "storage", `Add a sideboard to ${name}`, "For plates, and somewhere to serve from", `Add a sideboard to ${name}`));
  }
  if (r.type === "hall") {
    out.push(...floor("tile", `Tile ${name}`, "Stands up to muddy shoes", `Lay a tiled floor in ${name}`), ...paint("ochre", "ochre", "A warm welcome"));
  }
  if (LIVED_IN.has(r.type) && f.light(r) < LIGHT_RATIO) out.push(...daylight(f, r, "interior"));
  if (!out.some((i) => i.id.startsWith("paint"))) out.push(...paint("linen", "warm beige", "Softer than plain white"));
  if (LIVED_IN.has(r.type)) {
    const plant = add("plant", "plant", "garden", `Add a plant to ${name}`, "A bit of green", `Add a plant to ${name}`);
    out.push(...plant);
  }
  return out;
}

/** One idea from each room in turn, the rooms people care most about first, so they aren't all about the kitchen. */
function insideIdeas(f: Facts): Idea[] {
  const rooms = [f.find(KITCHENS), f.find("living"), mainBedroom(f), f.find("bathroom"), f.find("dining"), f.find("office"), f.find("ensuite"), f.bedrooms.find((r) => r.type === "bedroom")];
  const lists = [...new Set(rooms)].flatMap((r) => (r ? [insideRoomIdeas(f, r)] : []));
  return inTurn(lists);
}

// ── Putting them together ─────────────────────────────────────────────────

/** The ideas worth trying for a house in one place (or a bit of everything), likeliest first: about what's picked, then the rest of the house. Not checked yet. */
export function ideasFor(house: IdeaHouse, place: IdeaPlace | "any"): Idea[] {
  if (place === "any") return inTurn([ideasFor(house, "exterior"), ideasFor(house, "interior"), ideasFor(house, "plan")]);
  const f = factsOf(house);
  const { focus } = house;
  const picked = focus?.kind === "room" ? f.rooms.find((r) => r.id === focus.id) : undefined;
  const about =
    place === "exterior"
      ? focus?.kind === "wall" && focus.side
        ? wallIdeas(f, focus.side)
        : focus?.kind === "extension"
          ? extensionIdeas(f, focus.id)
          : []
      : picked && roomRegion(f.levelOf(picked.id), picked.id)
        ? place === "plan"
          ? planRoomIdeas(f, picked)
          : insideRoomIdeas(f, picked)
        : [];
  const rest = place === "plan" ? planIdeas(f) : place === "exterior" ? outsideIdeas(f) : insideIdeas(f);
  return [...about.map((idea) => ({ ...idea, picked: true })), ...rest];
}

/** Whether the assistant could do an idea here: its own tool, tried on a copy of the house, makes a change. */
export function ideaWorks(idea: Idea, house: IdeaHouse, registry: ToolRegistry): boolean {
  const tool = registry.get(idea.try.tool);
  const input = tool?.input.safeParse(idea.try.input);
  if (!tool || !input?.success) return false;
  try {
    const made = tool.run({ document: house.document, appearance: house.appearance, brief: house.brief, ...(house.site ? { site: house.site } : {}), ...(house.sizing ? { sizing: house.sizing } : {}), idPrefix: "idea-" }, input.data);
    if (!made.ok || made.kind !== "change" || (made.document === house.document && !made.appearance)) return false;
    // Laying the house out again can drop things that were added by hand: a person can ask for that, but it isn't suggested.
    if (made.data?.notKept) return false;
    return !idea.gives || assessHouse(made.document).bedrooms === idea.gives.bedrooms;
  } catch (error) {
    console.error(`Trying the idea "${idea.title}" failed`, error);
    return false;
  }
}

/** The ideas that work, one at a time, so a caller can stop or let the screen draw between them. */
export function* workingIdeas(house: IdeaHouse, place: IdeaPlace | "any", registry: ToolRegistry): Generator<Idea | null> {
  const seen = new Set<string>();
  for (const idea of ideasFor(house, place)) {
    if (seen.has(idea.id)) continue;
    const works = ideaWorks(idea, house, registry);
    if (works) seen.add(idea.id);
    yield works ? idea : null;
  }
}
