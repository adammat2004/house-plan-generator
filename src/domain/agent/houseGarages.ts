import type { RoomPicks } from "../brief/rooms";
import type { GarageWish } from "../design/attachedGarage";
import { ROOM_KINDS } from "../design/roomRules";
import { applyCommand, type PlanCommand } from "../commands";
import { GARAGE_DOUBLE, GROUND_LIMITS } from "../exterior/catalog";
import { groundsOf, resizeGround } from "../exterior/grounds";
import { extensionParts } from "../exterior/extensions";
import { compassSide, rearSideOf } from "../exterior/facing";
import type { Ground, Id, PlanDocument } from "../plan/types";
import { runAll } from "./exteriorTools";

/**
 * The garages a house laid out again should have. One built onto the house
 * is carried onto the new layout like any extension, so when garages are
 * part of what's changing, it has to be settled first which of them stay:
 * otherwise a house asked to lose its garage keeps it, and one asked for a
 * double keeps the single as well.
 */

type GaragePick = "garage" | "double_garage";

/** A garage standing on its own this wide is for two cars, m. */
const DOUBLE_WIDE = 5;

/** A garage door wider than this is for two cars, m. */
const DOUBLE_FROM = 4;

const pickOf = (cars: 1 | 2): GaragePick => (cars === 2 ? "double_garage" : "garage");

interface BuiltGarage {
  extensionId: Id;
  cars: 1 | 2;
  side?: "left" | "right";
}

/** The garages built onto the house, left to right as they were added. */
function builtGarages(document: PlanDocument): BuiltGarage[] {
  const level = document.levels[0];
  const rear = rearSideOf(level);
  return extensionParts(level).flatMap((x): BuiltGarage[] => {
    if (level.rooms[x.extension.roomId]?.type !== "garage") return [];
    const door = Object.values(level.openings).find((o) => o.kind === "door" && o.garage && [x.sideAId, x.sideBId, x.frontWallId].includes(o.wallId));
    const side = (["left", "right"] as const).find((s) => compassSide(s, rear) === x.facing);
    return [{ extensionId: x.extension.id, cars: door && door.width > DOUBLE_FROM ? 2 : 1, ...(side ? { side } : {}) }];
  });
}

/** How many of each garage are asked for, or null when garages aren't part of the change. Asking for one kind alone means that one instead of the other. */
function askedFor(change: RoomPicks | undefined, now: Record<GaragePick, number>): Record<GaragePick, number> | null {
  const { garage, double_garage: double } = change ?? {};
  if (garage === undefined && double === undefined) return null;
  if (garage !== undefined && double !== undefined) return { garage, double_garage: double };
  if (garage !== undefined) return { garage, double_garage: 0 };
  return { garage: double ? 0 : now.garage, double_garage: double! };
}

export interface GaragePlan {
  /** The house to carry things over from, without the garages it's to lose. */
  from: PlanDocument;
  /** The picks to lay the house out with: a garage only where it stays a room inside the house. */
  picks: RoomPicks;
  /** The change with its garages taken out, as they're settled here. */
  rooms: RoomPicks | undefined;
  /** Garages to build on. */
  add: GarageWish[];
  /** Every garage outside the house's own walls, for the brief. */
  outside: RoomPicks;
  /** The floor those take, as a brief's target area counts it, m². */
  area: number;
}

/** Which garages stay, go and are built on, for a change to the rooms of a house with these picks inside it. */
export function planGarages(document: PlanDocument, picks: RoomPicks, change: RoomPicks | undefined, idPrefix: string): GaragePlan {
  const built = builtGarages(document);
  const inside = picks.garage ?? 0;
  const count = (cars: 1 | 2) => built.filter((g) => g.cars === cars).length;
  const alone = groundsOf(document.levels[0]).filter((g) => g.kind === "garage");
  const doubles = alone.filter((g) => g.width >= DOUBLE_WIDE).length;
  const asked = askedFor(change, { garage: inside + count(1) + alone.length - doubles, double_garage: count(2) + doubles });
  const rooms = change && { ...change };
  delete rooms?.garage;
  delete rooms?.double_garage;

  const left = asked && { ...asked };
  // A garage that's one of the house's rooms is laid out again with them; those built on are kept as they are.
  const roomStays = left ? Math.min(inside, left.garage) : inside;
  if (left) left.garage -= roomStays;
  const stays = built.filter((g) => {
    if (!left) return true;
    if (left[pickOf(g.cars)] < 1) return false;
    left[pickOf(g.cars)]--;
    return true;
  });
  const goes = built.filter((g) => !stays.includes(g));
  // One standing on its own counts too. Where the other size is wanted it's made that size where it is.
  const apart: PlanCommand[] = [];
  if (left) {
    const sizeOf = (g: Ground) => (g.width >= DOUBLE_WIDE ? 2 : 1) as 1 | 2;
    const over = alone.filter((g) => (left[pickOf(sizeOf(g))] > 0 ? !left[pickOf(sizeOf(g))]-- : true));
    for (const g of over) {
      const other = sizeOf(g) === 2 ? 1 : 2;
      const sizes = left[pickOf(other)] > 0 ? resizeGround(g, other === 2 ? GARAGE_DOUBLE : GROUND_LIMITS.garage.width.default, g.depth) : [];
      const swap = sizes.map((changes): PlanCommand => ({ type: "updateGround", groundId: g.id, changes })).find((c) => applyCommand(document, c).ok);
      if (swap) left[pickOf(other)]--;
      apart.push(swap ?? { type: "deleteGround", groundId: g.id });
    }
  }
  const off: PlanCommand[] = [...goes.map((g) => ({ type: "deleteExtension" as const, extensionId: g.extensionId })), ...apart];
  const taken = off.length ? runAll(document, off, `${idPrefix}garage-`) : null;

  // A new one goes where the one it replaces was.
  const sides = goes.map((g) => g.side);
  const add = left
    ? ([2, 1] as const).flatMap((cars) => Array.from({ length: left[pickOf(cars)] }, (): GarageWish => {
        const side = sides.shift();
        return { cars, name: cars === 2 ? "Double Garage" : "Garage", ...(side ? { side } : {}) };
      }))
    : [];
  const all = [...stays, ...add];
  const has = (cars: 1 | 2) => all.some((g) => g.cars === cars);
  return {
    from: taken?.ok ? taken.document : document,
    picks: { ...picks, garage: roomStays },
    rooms: rooms && Object.keys(rooms).length ? rooms : undefined,
    add,
    outside: { ...(has(1) ? { garage: 1 } : {}), ...(has(2) ? { double_garage: 1 } : {}) },
    area: all.reduce((sum, g) => sum + ROOM_KINDS[pickOf(g.cars)].target, 0),
  };
}
