import type { PlanCommand } from "../commands/types";
import { roomRegion } from "../design/analysis";
import { floorsOf, levelOf } from "../plan/levels";
import type { Id, Level, PlanDocument, Room } from "../plan/types";
import { interiorCommands, interiorKey, roomInterior } from "./roomDesign";

/** Fields are taken out rather than blanked: setting one moves it to the end, and order counts when comparing as text. */
function withoutFinishes(room: Room): Partial<Room> {
  const rest: Partial<Room> = { ...room };
  for (const field of ["wallColour", "floorMaterial", "floorTone", "interiorStyle", "fittings"] as const) delete rest[field];
  return rest;
}

/** A floor without what a change to a room's inside can touch. */
function shell(level: Level) {
  return {
    ...level,
    furniture: null,
    rooms: Object.fromEntries(Object.entries(level.rooms).map(([id, room]) => [id, withoutFinishes(room)])),
  };
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Brings a change made to an older copy of the house into the house as it is
 * now, when the change was only to the insides of rooms the user hasn't
 * touched since: the AI painted the bedroom while they moved a window in the
 * kitchen. Null when it changed anything else, or a room that's different
 * now, so the two can't simply be put together.
 */
export function mergeInteriors(source: PlanDocument, changed: PlanDocument, now: PlanDocument): { commands: PlanCommand[]; roomIds: Id[] } | null {
  const [before, after] = [floorsOf(source), floorsOf(changed)];
  if (before.length !== after.length || !same({ ...source, levels: null, basement: null }, { ...changed, levels: null, basement: null })) return null;
  const commands: PlanCommand[] = [];
  const roomIds: Id[] = [];
  for (const [i, level] of before.entries()) {
    const next = after[i];
    if (level === next) continue;
    if (!same(shell(level), shell(next))) return null;
    const seen = new Set<Id>();
    for (const id of Object.keys(level.rooms)) {
      const [was, is] = [roomInterior(source, id)!, roomInterior(changed, id)!];
      for (const f of [...was.furniture, ...is.furniture]) seen.add(f.id);
      if (interiorKey(was) === interiorKey(is)) continue;
      const here = levelOf(now, id);
      if (!here || interiorKey(roomInterior(now, id)) !== interiorKey(was)) return null;
      // Same inside, but in a room that's another shape: the furniture would stand in the wrong place.
      if (!same(roomRegion(here, id)?.clear, roomRegion(level, id)?.clear)) return null;
      commands.push(...interiorCommands(now, id, is)!);
      roomIds.push(id);
    }
    // Furniture that isn't in any room can't be followed.
    const loose = (l: Level) => Object.values(l.furniture).filter((f) => !seen.has(f.id));
    if (!same(loose(level), loose(next))) return null;
  }
  return roomIds.length ? { commands, roomIds } : null;
}
