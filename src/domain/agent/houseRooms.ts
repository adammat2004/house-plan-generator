import { OPEN_KITCHEN, type RoomPicks, cleanPicks, pickedBathrooms, pickedBedrooms, pickedSpaces, pickedSuites, reconcilePicks } from "../brief/rooms";
import { BRIEF_LIMITS, normaliseBrief, withPicks, type HouseBrief, type HouseShape, type PreferenceId } from "../brief/schema";
import { roomRegion } from "../design/analysis";
import { extensionParts } from "../exterior/extensions";
import type { Id, PlanDocument, Room, RoomType } from "../plan/types";

/**
 * The rooms a house has, as the planners are asked for them. Read off the
 * house rather than the brief, which stays as it was when rooms are added,
 * merged or renamed by hand.
 */

/** Below this a bedroom is asked for as a single, m². */
const SINGLE_BELOW = 9.5;
/** Room types no brief can ask for, so laying the house out again loses them. */
const UNPLANNED: ReadonlySet<RoomType> = new Set(["storage", "other"]);
/** Cupboards the planners make themselves where a corner is left over: nobody chose them. */
const PLANNERS_OWN = /^(store|storage|wardrobe)( \d+)?$/i;

export const isBedroom = (type: RoomType) => type === "bedroom" || type === "primary_bedroom";
export const isBathroom = (type: RoomType) => type === "bathroom" || type === "ensuite" || type === "wc";

/** The rooms that stand in extensions, which go back on with them. */
export const extensionRooms = (document: PlanDocument): ReadonlySet<Id> => new Set(document.levels.flatMap((l) => extensionParts(l).map((x) => x.extension.roomId)));

const roomsOf = (document: PlanDocument, levels = document.levels) => levels.flatMap((level) => Object.values(level.rooms).map((room) => ({ level, room })));

export interface RoomCounts {
  bedrooms: number;
  /** Ensuites and WCs among them. */
  bathrooms: number;
  wcs: number;
}

/** How many bedrooms and bathrooms a house has. */
export function countRooms(document: PlanDocument): RoomCounts {
  const count = (test: (type: RoomType) => boolean) => roomsOf(document).filter((r) => test(r.room.type)).length;
  return { bedrooms: count(isBedroom), bathrooms: count(isBathroom), wcs: count((t) => t === "wc") };
}

export interface HouseRooms {
  picks: RoomPicks;
  /** Rooms someone made that the planners have no word for (a plant room). */
  unplanned: Room[];
}

/** The house's rooms as picks, its extensions' left out. */
export function picksOfHouse(document: PlanDocument): HouseRooms {
  const extended = extensionRooms(document);
  const all = roomsOf(document).filter((r) => !extended.has(r.room.id));
  const count = (...types: RoomType[]) => all.filter((r) => types.includes(r.room.type)).length;
  const primary = Math.min(1, count("primary_bedroom"));
  const beds = all.filter((r) => isBedroom(r.room.type)).map((r) => roomRegion(r.level, r.room.id)?.clearArea ?? SINGLE_BELOW);
  const others = Math.max(0, beds.length - primary);
  const singles = Math.min(others, all.filter((r) => r.room.type === "bedroom" && (roomRegion(r.level, r.room.id)?.clearArea ?? SINGLE_BELOW) < SINGLE_BELOW).length);
  // Every bedroom but a single can have an ensuite and a dressing room; more of them than that are bathrooms and stores.
  const suites = primary ? primary + others - singles : 0;
  const ensuite = Math.min(suites, count("ensuite"));
  // The basement's own shower and plant rooms come with it; what it was dug for is asked for.
  const below = document.basement ? roomsOf(document, [document.basement]) : [];
  const leisure = (type: RoomType) => count(type) + below.filter((r) => r.room.type === type).length;
  const living = count("living");
  const shared = all.filter((r) => r.room.type === "kitchen_dining");
  // A kitchen and dining room is also the living space when it's called one, or when there's no other.
  const open = shared.some((r) => /living|lounge|family/i.test(r.room.name)) || (shared.length > 0 && !living);
  return {
    picks: cleanPicks({
      master_bedroom: primary,
      double_bedroom: others - singles,
      single_bedroom: singles,
      ensuite,
      family_bathroom: count("bathroom") + count("ensuite") - ensuite,
      wc: count("wc"),
      open_plan: open ? 1 : 0,
      kitchen_dining: !open && shared.length ? 1 : 0,
      kitchen: count("kitchen"),
      dining_room: count("dining"),
      living_room: living,
      office: count("office"),
      utility: count("utility"),
      garage: count("garage"),
      dressing_room: Math.min(suites, count("dressing")),
      pantry: count("pantry"),
      library: leisure("library"),
      playroom: leisure("playroom"),
      gym: leisure("gym"),
      pool: leisure("pool"),
      spa: leisure("spa"),
      cinema: leisure("cinema"),
      games_room: leisure("games"),
      wine_cellar: leisure("wine_cellar"),
    }),
    unplanned: all.filter((r) => UNPLANNED.has(r.room.type) && !PLANNERS_OWN.test(r.room.name)).map((r) => r.room),
  };
}

/** What to change about a house's rooms; anything left out stays as the house has it. */
export interface RoomsChange {
  /** Totals, extensions' rooms aside. */
  bedrooms?: number;
  bathrooms?: number;
  /** How many of each kind of room, for the kinds that should change. */
  rooms?: RoomPicks;
  storeys?: 1 | 2 | 3;
  /** Whether it has a basement, for the leisure rooms to go in. */
  basement?: boolean;
  shape?: HouseShape;
  targetArea?: number;
  roomSizes?: HouseBrief["roomSizes"];
  preferences?: PreferenceId[];
}

/** Picks with some kinds set: an open plan takes in the kitchen, dining and one living room, and splitting one gives them back. */
export function setPicks(now: RoomPicks, set: RoomPicks): RoomPicks {
  const next: RoomPicks = { ...now };
  const given = (id: keyof RoomPicks) => set[id] !== undefined;
  if (set.open_plan && !now.open_plan) {
    for (const id of OPEN_KITCHEN) next[id] = 0;
    next.living_room = Math.max(0, (now.living_room ?? 0) - 1);
  } else if (set.open_plan === 0 && now.open_plan) {
    if (!given("kitchen") && !given("kitchen_dining")) next.kitchen_dining = 1;
    next.living_room = Math.max(1, now.living_room ?? 0);
  } else if ((set.kitchen || set.kitchen_dining) && now.open_plan && !given("open_plan")) {
    // A kitchen of its own ends the open plan it was part of.
    next.open_plan = 0;
    next.living_room = Math.max(1, now.living_room ?? 0);
  }
  if (set.kitchen_dining) [next.kitchen, next.dining_room] = [0, 0];
  if (set.kitchen && !given("kitchen_dining")) {
    if (next.kitchen_dining && !given("dining_room")) next.dining_room = 1;
    next.kitchen_dining = 0;
  }
  for (const [id, n] of Object.entries(set)) next[id as keyof RoomPicks] = n;
  return cleanPicks(next);
}

/** The brief for the house as it is with a change made to its rooms. */
export function briefForChange(brief: HouseBrief, house: RoomPicks, change: RoomsChange): HouseBrief {
  // More ensuites than the house has bedrooms for now need the new bedrooms there first, and its single rooms made into doubles.
  const suites = Math.max(change.rooms?.ensuite ?? 0, change.rooms?.dressing_room ?? 0);
  const roomy: RoomPicks = suites && change.bedrooms ? reconcilePicks(house, { bedrooms: Math.min(BRIEF_LIMITS.maxBedrooms, change.bedrooms), bathrooms: pickedBathrooms(house), spaces: pickedSpaces(house) }) : { ...house };
  const small = Math.min(roomy.single_bedroom ?? 0, Math.max(0, suites - pickedSuites(roomy)));
  if (small && roomy.master_bedroom && change.rooms?.single_bedroom === undefined) Object.assign(roomy, { single_bedroom: roomy.single_bedroom! - small, double_bedroom: (roomy.double_bedroom ?? 0) + small });
  let picks = change.rooms ? setPicks(roomy, change.rooms) : house;
  const spaces = withPicks(brief, picks).requiredSpaces;
  picks = reconcilePicks(picks, {
    bedrooms: Math.min(BRIEF_LIMITS.maxBedrooms, change.bedrooms ?? pickedBedrooms(picks)),
    bathrooms: Math.min(BRIEF_LIMITS.maxBathrooms, change.bathrooms ?? pickedBathrooms(picks)),
    spaces,
  });
  const { storeys: _storeys, basement: had, targetArea, ...rest } = brief;
  void _storeys;
  const basement = change.basement ?? had;
  // A size the old rooms were planned to says nothing about the new ones.
  const area = change.targetArea ?? (change.bedrooms === undefined && change.bathrooms === undefined && !change.rooms && !change.storeys ? targetArea : undefined);
  return normaliseBrief(
    withPicks(
      {
        ...rest,
        ...(change.storeys && change.storeys > 1 ? { storeys: change.storeys } : {}),
        ...(basement ? { basement } : {}),
        ...(area ? { targetArea: area } : {}),
        ...(change.shape ? { houseShape: change.shape } : {}),
        ...(change.roomSizes ? { roomSizes: { ...brief.roomSizes, ...change.roomSizes } } : {}),
        preferences: [...brief.preferences, ...(change.preferences ?? [])],
      },
      picks,
    ),
  );
}
