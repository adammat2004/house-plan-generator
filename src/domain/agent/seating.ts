import { furnitureInRoom, occupy, roomContext } from "../furniture/layout";
import { toFurniture } from "../furniture/furnish";
import { spotFor } from "../furniture/spot";
import { levelKeepOut } from "../geometry/stairs";
import type { Furniture, FurnitureKind, Level, PlanDocument, Room } from "../plan/types";
import { runAll } from "./exteriorTools";

/**
 * Somewhere to sit in a re-planned open plan. The rooms are furnished as
 * kitchens with a dining table, and when that's the whole of the living space
 * too it needs a sofa, clear of the units and the table.
 */

const SOFAS: ReadonlySet<FurnitureKind> = new Set(["sofa_3", "sofa_2", "corner_sofa"]);
const isLivingSpace = (level: Level, room: Room) => room.type === "kitchen_dining" && (/living|lounge|family/i.test(room.name) || !Object.values(level.rooms).some((r) => r.type === "living"));

export function seatOpenPlans(document: PlanDocument, idPrefix: string): PlanDocument {
  let doc = document;
  for (const { id: levelId, rooms } of document.levels) {
    for (const { id: roomId } of Object.values(rooms)) {
      const level = doc.levels.find((l) => l.id === levelId)!;
      const items = furnitureInRoom(level, roomId);
      if (!isLivingSpace(level, level.rooms[roomId]) || items.some((f) => SOFAS.has(f.kind))) continue;
      // An island is worth less than a sofa, where there's only space for one.
      const island = items.filter((f) => f.kind === "kitchen_island");
      for (const out of island.length ? [[], island] : [[]]) {
        const add = seats(doc, level, roomId, items.filter((f) => !out.includes(f)), out, `${idPrefix}${roomId}-`);
        if (!add.length) continue;
        const done = runAll(doc, [{ type: "replaceFurniture", remove: out.map((f) => f.id), add, levelId }], idPrefix);
        if (!done.ok) continue;
        doc = done.document;
        break;
      }
    }
  }
  return doc;
}

const BEDS: ReadonlySet<FurnitureKind> = new Set(["bed_king", "bed_double", "bed_single"]);

/** Bedrooms with no bed in them. */
export const bedless = (document: PlanDocument): Room[] =>
  document.levels.flatMap((level) => Object.values(level.rooms).filter((r) => (r.type === "bedroom" || r.type === "primary_bedroom") && !furnitureInRoom(level, r.id).some((f) => BEDS.has(f.kind))));

/** A bed in every bedroom that lost its own, as when a door that stays opens where it stood. A bed is worth more than what stands in its place. */
export function bedsForAll(document: PlanDocument, idPrefix: string): PlanDocument {
  let doc = document;
  for (const { id: roomId } of bedless(document)) {
    const level = doc.levels.find((l) => l.rooms[roomId])!;
    const items = furnitureInRoom(level, roomId);
    if (!items.length) continue;
    const spare = items.filter((f) => f.kind !== "wardrobe");
    tries: for (const out of [[], ...(spare.length ? [spare] : []), items]) {
      const ctx = roomContext(level, roomId, new Set(out.map((f) => f.id)), levelKeepOut(doc, level.id));
      for (const kind of ["bed_double", "bed_single"] as const) {
        const spot = ctx && spotFor(ctx, items.filter((f) => !out.includes(f)), kind, {});
        const done = spot && runAll(doc, [{ type: "replaceFurniture", remove: out.map((f) => f.id), add: [toFurniture(spot, `${idPrefix}${roomId}-bed`)], levelId: level.id }], idPrefix);
        if (!done || !done.ok) continue;
        doc = done.document;
        break tries;
      }
    }
  }
  return doc;
}

/** A sofa away from the kitchen and the table, then what goes with it. Empty when no sofa fits. */
function seats(doc: PlanDocument, level: Level, roomId: string, standing: Furniture[], out: Furniture[], idPrefix: string): Furniture[] {
  const ctx = roomContext(level, roomId, new Set(out.map((f) => f.id)), levelKeepOut(doc, level.id));
  if (!ctx) return [];
  const made: Furniture[] = [];
  const put = (kind: FurnitureKind) => {
    const spot = spotFor(ctx, [...standing, ...made], kind, { awayFrom: SOFAS.has(kind) ? standing : [] });
    if (!spot) return false;
    occupy(ctx, spot);
    made.push(toFurniture(spot, `${idPrefix}${made.length}`));
    return true;
  };
  if (!put("sofa_3") && !put("sofa_2")) return [];
  put("coffee_table");
  put("tv_unit");
  put("armchair");
  return made;
}

const ESSENTIALS: Array<[string, ReadonlySet<FurnitureKind>]> = [
  ["the sofa", SOFAS],
  ["the dining table", new Set<FurnitureKind>(["dining_set_10", "dining_set_6", "dining_set_4"])],
  ["the TV unit", new Set<FurnitureKind>(["tv_unit"])],
  ["the desk", new Set<FurnitureKind>(["desk"])],
];

/** The main furniture a house had that its new layout has none of. */
export function missingFurniture(from: PlanDocument, to: PlanDocument): string[] {
  const has = (doc: PlanDocument, kinds: ReadonlySet<FurnitureKind>) => doc.levels.some((l) => Object.values(l.furniture ?? {}).some((f) => kinds.has(f.kind)));
  return ESSENTIALS.filter(([, kinds]) => has(from, kinds) && !has(to, kinds)).map(([name]) => name);
}
