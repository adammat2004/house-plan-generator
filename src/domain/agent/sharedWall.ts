import type { PlanCommand } from "../commands";
import { neighbourAcross, roomWalls } from "../design/analysis";
import { deriveLevelGeometry } from "../geometry/derive";
import { EPS } from "../geometry/numeric";
import { axialParam } from "../geometry/walls";
import type { Id, Level, Point2 } from "../plan/types";

/** How finely a wall is looked along, m. */
const STEP = 0.05;

/**
 * The commands that take out what divides two rooms and nothing else. A wall
 * between only those two goes whole; one that runs on past other rooms loses
 * just the part between the walls that meet it either side of the pair.
 */
export function sectionBetween(level: Level, roomA: Id, roomB: Id): PlanCommand[] {
  const geometry = deriveLevelGeometry(level);
  const stretches = new Map<Id, [number, number]>();
  for (const wall of roomWalls(level, roomA)) {
    const axis = geometry.axes.get(wall.wallId);
    if (wall.external || !axis) continue;
    const at = (c: number): Point2 => (axis.orientation === "horizontal" ? { x: c, y: axis.line } : { x: axis.line, y: c });
    for (let c = wall.from + STEP; c < wall.to; c += STEP) {
      if (neighbourAcross(level, wall, c) !== roomB) continue;
      const s = axialParam(axis, at(c));
      const [lo, hi] = stretches.get(wall.wallId) ?? [s, s];
      stretches.set(wall.wallId, [Math.min(lo, s), Math.max(hi, s)]);
    }
  }
  return [...stretches].flatMap(([wallId, [lo, hi]]): PlanCommand[] => {
    if (hi - lo < EPS) return [];
    const length = geometry.axes.get(wallId)!.length;
    const meets = [0, ...(geometry.contacts.get(wallId) ?? []).filter((c) => c.perpendicular).map((c) => c.s), length];
    const from = Math.max(...meets.filter((s) => s <= lo + EPS));
    const to = Math.min(...meets.filter((s) => s >= hi - EPS));
    return from <= EPS && to >= length - EPS ? [{ type: "deleteWall", wallId }] : [{ type: "openWall", wallId, from, to }];
  });
}
