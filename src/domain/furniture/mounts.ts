import type { Furniture, Level } from "../plan/types";
import { FURNITURE_CATALOG, mountOf, takesRoom } from "./catalog";
import { furnitureRect, toLocal, toPlan } from "./geometry";

/**
 * Pieces that don't stand on the floor (catalog.ts, FurnitureMount): how high
 * they are, and which piece one put on top of another goes along with. What a
 * piece rests on isn't recorded; it's whatever is under it.
 */

/** Tall things hang lower, so their tops stay about here, m. */
const EYE_TOP = 2.1;

/** How high the foot of a piece on a wall is, m. */
export const wallFoot = (item: Pick<Furniture, "kind" | "height"> & { elevation?: number }): number => item.elevation ?? Math.max(0.1, Math.min(FURNITURE_CATALOG[item.kind].elevation ?? 0, EYE_TOP - item.height));

/** The stretch of height a piece fills, for one that stands on the floor or hangs on a wall. */
export function heights(item: Pick<Furniture, "kind" | "height"> & { elevation?: number }): [number, number] {
  const foot = mountOf(item.kind) === "wall" ? wallFoot(item) : 0;
  return [foot, foot + item.height];
}

/** The piece something put on top at this point rests on: the tallest that stands there, or null for the floor. */
export function supportOf(items: Iterable<Furniture>, item: Pick<Furniture, "position">): Furniture | null {
  let found: Furniture | null = null;
  for (const f of items) {
    if (!takesRoom(f.kind)) continue;
    const r = furnitureRect(f);
    const { x, y } = item.position;
    if (x < r.minX || x > r.maxX || y < r.minY || y > r.maxY) continue;
    if (!found || f.height > found.height) found = f;
  }
  return found;
}

/** Takes what stands on a piece along when the piece moves or turns, and away when it goes. */
export function carryTops(before: Level, after: Level): Level {
  const furniture = { ...after.furniture };
  let changed = false;
  for (const top of Object.values(before.furniture)) {
    if (mountOf(top.kind) !== "top" || after.furniture[top.id] !== top) continue;
    const under = supportOf(Object.values(before.furniture), top);
    const now = under && after.furniture[under.id];
    if (!under || now === under) continue;
    if (!now) {
      delete furniture[top.id];
      changed = true;
      continue;
    }
    if (now.position.x === under.position.x && now.position.y === under.position.y && now.rotation === under.rotation && now.width === under.width && now.depth === under.depth) continue;
    const at = toLocal(under, top.position);
    const rotation = ((((top.rotation + now.rotation - under.rotation) % 360) + 360) % 360) as Furniture["rotation"];
    furniture[top.id] = { ...top, rotation, position: round(toPlan(now, { x: (at.x * now.width) / under.width, y: (at.y * now.depth) / under.depth })) };
    changed = true;
  }
  return changed ? { ...after, furniture } : after;
}
const round = (p: { x: number; y: number }) => ({ x: Math.round(p.x * 1e4) / 1e4, y: Math.round(p.y * 1e4) / 1e4 });

/** Drawn in this order on the plan: rugs, what stands on them, what stands on that, then walls and ceiling. */
const ORDER = { rug: 0, floor: 1, top: 2, wall: 3, ceiling: 4 } as const;
export const byMount = (a: Pick<Furniture, "kind">, b: Pick<Furniture, "kind">) => ORDER[mountOf(a.kind)] - ORDER[mountOf(b.kind)];
