import { turn } from "../furniture/geometry";
import type { FurnitureRotation, Level, PlanDocument, Point2 } from "../plan/types";
import { analyzeEnvelope } from "./envelope";
import { roundToPrecision } from "./numeric";

/** Compass sides counterclockwise. */
const TURN = ["north", "west", "south", "east"] as const;

/**
 * A whole house turned a quarter turn on its site, rooms, stairs, furniture
 * and all: 1 is counterclockwise, which brings the west side round to the
 * street, and -1 clockwise, which brings the east side round. Everything on
 * a wall is stored by its distance along it, so it comes round with the
 * wall. The garden side is north again afterwards.
 */
export function quarterTurn(document: PlanDocument, direction: 1 | -1): PlanDocument {
  const xs = document.levels.flatMap((l) => Object.values(l.vertices).map((v) => v.x));
  const ys = document.levels.flatMap((l) => Object.values(l.vertices).map((v) => v.y));
  // Turned about its own box, so the corner nearest the origin stays as far from it.
  const [sumX, sumY] = [Math.min(...xs) + Math.max(...xs), Math.min(...ys) + Math.max(...ys)];
  const move = (p: Point2): Point2 => (direction === 1 ? { x: roundToPrecision(sumY - p.y), y: p.x } : { x: p.y, y: roundToPrecision(sumX - p.x) });
  const rotate = (r: FurnitureRotation) => turn(r, direction);
  const each = <T, U>(record: Record<string, T>, change: (value: T) => U): Record<string, U> => Object.fromEntries(Object.entries(record).map(([id, value]) => [id, change(value)]));
  const level = (l: Level): Level => {
    const turned: Level = {
      ...l,
      vertices: each(l.vertices, move),
      rooms: each(l.rooms, (r) => ({ ...r, seed: move(r.seed) })),
      furniture: each(l.furniture, (f) => ({ ...f, position: move(f.position), rotation: rotate(f.rotation) })),
      ...(l.grounds ? { grounds: each(l.grounds, (g) => ({ ...g, position: move(g.position), facing: TURN[(TURN.indexOf(g.facing) + direction + 4) % 4] })) } : {}),
      rearWallId: null,
    };
    if (l.rearWallId === null) return turned;
    const env = analyzeEnvelope(turned);
    return { ...turned, rearWallId: env.ok ? (env.info.wallsFacing.north[0] ?? null) : null };
  };
  return {
    ...document,
    levels: document.levels.map(level),
    ...(document.basement ? { basement: level(document.basement) } : {}),
    ...(document.staircases ? { staircases: each(document.staircases, (s) => ({ ...s, foot: move(s.foot), rotation: rotate(s.rotation) })) } : {}),
  };
}
