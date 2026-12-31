import { carryInterior } from "../agent/carryOver";
import { applyCommand } from "../commands/apply";
import type { PlanCommand } from "../commands/types";
import { validateDocument } from "../commands/validate";
import { rectOverlapArea } from "../furniture/geometry";
import { rectInRoom, roomContext } from "../furniture/layout";
import { staircasePlan, staircasesOf } from "../geometry/stairs";
import type { Id, Level, PlanDocument, Room, Staircase } from "../plan/types";
import { roomAtPoint } from "./analysis";
import { climbsTo, fillTopFloor, makeWayBelow, roomList, stairsText, startsInHall, type Climb, type FilledFloor } from "./fillFloor";
import { displacedText } from "./makeWay";
import { reached } from "./moveDoors";
import { centre } from "./stairSpots";

/**
 * Moves stairs that stand in a room people live in to the hall, in a house
 * that already has its upper floor. The rooms upstairs stay when the new
 * stairs come up on the landing as it is; otherwise that floor is laid out
 * again round them, with as many bedrooms, and each room's own name, paint
 * and floor carried over.
 */

export type MovedStairs =
  // `relaid`: the rooms upstairs were laid out again.
  | ({ ok: true; relaid: boolean } & Pick<FilledFloor, "document" | "rooms" | "displaced" | "stairsIn" | "spaceFrom" | "doorsMoved">)
  | { ok: false; reason: string };

/** The stairs to the top floor and the room they stand in, when that's not a hall though the house has one. */
export function stairsOutOfHall(doc: PlanDocument): { staircase: Staircase; room: Room } | null {
  const [below, top] = doc.levels.slice(-2);
  if (!top) return null;
  // Stairs climbing more than one floor belong to the floors between as well.
  const up = staircasesOf(doc).filter((s) => s.toLevelId === top.id);
  if (up.length !== 1 || up[0].fromLevelId !== below.id || staircasesOf(doc).some((s) => s.toLevelId === below.id)) return null;
  const roomId = roomAtPoint(below, centre(staircasePlan(doc, up[0]).departure));
  const room = roomId ? below.rooms[roomId] : undefined;
  if (!room || room.type === "hall" || !Object.values(below.rooms).some((r) => r.type === "hall")) return null;
  return { staircase: up[0], room };
}

const isBedroom = (r: Room) => r.type === "bedroom" || r.type === "primary_bedroom";

export function moveStairsToHall(doc: PlanDocument, idPrefix: string): MovedStairs {
  const found = stairsOutOfHall(doc);
  if (!found) return { ok: false, reason: "The stairs already go up from the hall, or the house has no hall to move them to." };
  const without = applyCommand(doc, { type: "deleteStairs", staircaseId: found.staircase.id });
  if (!without.ok) return { ok: false, reason: without.issues[0].message };
  const start = without.document;
  const top = doc.levels[doc.levels.length - 1];

  for (const climb of climbsTo(start, idPrefix).filter((c) => startsInHall(start, c))) {
    const kept = ontoLanding(start, climb, idPrefix);
    if (kept) return { ok: true, relaid: false, rooms: [], ...kept };
  }

  const pinned = Object.values(top.rooms).find((r) => r.locked);
  if (pinned) return { ok: false, reason: `Moving the stairs means laying the ${top.name.toLowerCase()} out again, and ${pinned.name} is pinned there. Unpin it first.` };
  const bare = strip(start);
  if (!bare) return { ok: false, reason: `The ${top.name.toLowerCase()} can't be laid out again.` };
  const filled = fillTopFloor(bare, idPrefix, { fromHall: true, bedrooms: Object.values(top.rooms).filter(isBedroom).length || undefined });
  if (!filled.filled) return { ok: false, reason: "There's no space for the stairs off the hall with rooms round the top of them." };
  // Doors out to balconies are part of the outside, so they have to go back.
  const doors = Object.values(top.openings).filter((o) => o.kind === "door" && top.walls[o.wallId].role === "external");
  let next = filled.document;
  for (const opening of doors) {
    const put = applyCommand(next, { type: "addOpening", opening });
    if (!put.ok) return { ok: false, reason: `Moving the stairs means laying the ${top.name.toLowerCase()} out again, and its door to the outside no longer fits. Take the balcony off first.` };
    next = put.document;
  }
  const same = next.levels.slice(0, -1).flatMap((l) => Object.keys(l.rooms).map((id) => ({ from: id, to: id })));
  const dressed = carryInterior(doc, next, `${idPrefix}look`, same).document;
  if (validateDocument(dressed).length) return { ok: false, reason: "The stairs can't be moved to the hall." };
  const rooms = Object.values(dressed.levels[dressed.levels.length - 1].rooms).filter((r) => r.type !== "hall").map((r) => r.name);
  return { ...filled, ok: true, relaid: true, document: dressed, rooms };
}

/** The stairs put in with the rooms upstairs as they are, or null when they don't come up clear on the landing. */
function ontoLanding(start: PlanDocument, climb: Climb, idPrefix: string): ReturnType<typeof makeWayBelow> | null {
  const top = start.levels[start.levels.length - 1];
  const landingId = roomAtPoint(top, centre(climb.plan.arrival));
  if (!landingId || top.rooms[landingId].type !== "hall") return null;
  const landing = roomContext(top, landingId, new Set(Object.keys(top.furniture)));
  if (!landing || ![...climb.plan.footprint, climb.plan.arrival].every((r) => rectInRoom(landing, r))) return null;
  if (climb.plan.footprint.some((r) => landing.doorZones.some((z) => rectOverlapArea(r, z) > 0.005))) return null;
  // Furniture on the landing would end up over the stairs.
  if (Object.values(top.furniture).some((f) => roomAtPoint(top, f.position) === landingId)) return null;
  const put = applyCommand(climb.altered?.document ?? start, climb.command(top.id, `${idPrefix}stairs`));
  if (!put.ok || validateDocument(put.document).length) return null;
  const below = put.document.levels[put.document.levels.length - 2];
  if (climb.roomId && reached(below, climb.roomId).size < 2) return null;
  return makeWayBelow(start, put.document, climb, idPrefix);
}

/** The house with nothing inside its top floor, whose outside walls and windows stay. */
function strip(doc: PlanDocument): PlanDocument | null {
  const top = doc.levels[doc.levels.length - 1];
  const inner = (level: Level): Id | undefined => Object.values(level.walls).find((w) => w.role === "internal")?.id;
  let next = doc;
  const run = (command: PlanCommand) => {
    const result = applyCommand(next, command);
    if (result.ok) next = result.document;
    return result.ok;
  };
  if (Object.keys(top.furniture).length && !run({ type: "replaceFurniture", levelId: top.id, remove: Object.keys(top.furniture), add: [] })) return null;
  for (let wallId = inner(top); wallId; wallId = inner(next.levels[next.levels.length - 1])) if (!run({ type: "deleteWall", wallId })) return null;
  return next;
}

/** What moving the stairs changed: "The stairs now go up from Hall, in the place of Utility, which is gone. ..." */
export const movedStairsText = (moved: Extract<MovedStairs, { ok: true }>, floor: string): string =>
  [
    stairsText(moved).replace("The stairs go up", "The stairs now go up"),
    displacedText(moved.displaced),
    moved.relaid ? `The ${floor} is laid out again round them: ${roomList(moved.rooms)}.` : `The rooms on the ${floor} stay as they are.`,
  ]
    .filter(Boolean)
    .join(" ");
