import { shapeOnPlan, streetward, toPlan, type PlotLay } from "@/domain/exterior/plotLay";
import { overlapArea, polygonArea, rectToPolygon, type PolygonWithHoles } from "@/domain/geometry/polygons";
import { dot, rectUnion, type Rect } from "@/domain/geometry/vector";
import type { Point2 } from "@/domain/plan/types";
import { OPPOSITE_SIDE } from "@/domain/geometry/outline";

/**
 * The way from a door or a driveway to the street when the house is turned on
 * its plot: straight there where nothing's in the way, else round the house,
 * whichever way is shorter. On the plan, in metres.
 */

const plus = (p: Point2, d: Point2, by: number): Point2 => ({ x: p.x + d.x * by, y: p.y + d.y * by });

/** The strip along a line, reaching past its start by `before` and its end by `after`. */
export function lane(a: Point2, b: Point2, width: number, before = 0, after = 0): PolygonWithHoles {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const d = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
  const n = { x: -d.y, y: d.x };
  const [s, e] = [plus(a, d, -before), plus(b, d, after)];
  const h = width / 2;
  return { outer: [plus(s, n, -h), plus(e, n, -h), plus(e, n, h), plus(s, n, h)], holes: [] };
}

/** How far a point is from the plot's street edge. */
export function toStreet(lay: PlotLay, p: Point2): number {
  const out = streetward(lay);
  const front = OPPOSITE_SIDE[lay.rear];
  const edge = toPlan(lay, front === "north" || front === "east" ? { x: lay.plot.maxX, y: lay.plot.maxY } : { x: lay.plot.minX, y: lay.plot.minY });
  return dot(edge, out) - dot(p, out);
}

/**
 * What a way goes round: the house, and garages by it that would stand in the
 * way beside it.
 */
export interface InTheWay {
  solid: PolygonWithHoles[];
  bounds: Rect;
}

/** Nearer the house than this, a garage and the house are gone round together, m. */
const TOGETHER = 4;

export function inTheWay(house: PolygonWithHoles, bounds: Rect, garages: readonly Rect[]): InTheWay {
  const near = garages.filter((g) => g.minX < bounds.maxX + TOGETHER && g.maxX > bounds.minX - TOGETHER && g.minY < bounds.maxY + TOGETHER && g.maxY > bounds.minY - TOGETHER);
  return { solid: [house, ...garages.map(rectToPolygon)], bounds: near.reduce(rectUnion, bounds) };
}

/**
 * The points a way goes through, from `start`, just clear of the wall it faces
 * away from (`ahead`), to a little past the street edge. `clear` is how far its
 * middle keeps from the walls. It stays on the plot where it can.
 */
export function wayToStreet(lay: PlotLay, { solid, bounds }: InTheWay, start: Point2, ahead: Point2, width: number, clear: number): Point2[] {
  const out = streetward(lay);
  const drop = (p: Point2): Point2 | null => {
    const far = toStreet(lay, p);
    if (far <= 0.05) return p;
    const end = plus(p, out, far + 0.05);
    const strip = lane(p, end, width + 0.3);
    return solid.every((s) => overlapArea(strip, s) < 0.01) ? end : null;
  };
  const straight = drop(start);
  if (straight) return [start, straight];
  const ring = { minX: bounds.minX - clear, minY: bounds.minY - clear, maxX: bounds.maxX + clear, maxY: bounds.maxY + clear };
  const corners = [{ x: ring.minX, y: ring.minY }, { x: ring.maxX, y: ring.minY }, { x: ring.maxX, y: ring.maxY }, { x: ring.minX, y: ring.maxY }];
  // The side it sets out from comes in to meet it, unless something else stands out further there.
  const side = ahead.y < 0 ? 0 : ahead.x > 0 ? 1 : ahead.y > 0 ? 2 : 3;
  const past = dot(start, ahead);
  const stands = dot(ahead.x + ahead.y > 0 ? { x: bounds.maxX, y: bounds.maxY } : { x: bounds.minX, y: bounds.minY }, ahead);
  const at = past > stands ? past : stands + clear;
  for (const k of [side, (side + 1) % 4]) corners[k] = plus(corners[k], ahead, at - dot(corners[k], ahead));
  const from = plus(start, ahead, at - past);
  const plot = shapeOnPlan(lay, lay.plot);
  const ways = [1, -1].flatMap((step) => {
    const points = at - past > 1e-6 ? [start, from] : [start];
    let far = 0;
    for (let k = -1; k < 4; k++) {
      const last = points[points.length - 1];
      const next = k < 0 ? last : corners[(side + (step > 0 ? 1 + k : -k) + 8) % 4];
      const leg = Math.hypot(next.x - last.x, next.y - last.y);
      far += leg;
      if (leg > 1e-6) points.push(next);
      const end = drop(next);
      if (!end) continue;
      if (end !== next) points.push(end);
      const strips = paved(points, width);
      const off = strips.slice(0, end !== next ? -1 : undefined).reduce((sum, p) => sum + polygonArea(p) - overlapArea(p, plot), 0);
      return [{ points, far: far + Math.hypot(end.x - next.x, end.y - next.y) + off * 100 }];
    }
    return [];
  });
  return ways.sort((a, b) => a.far - b.far)[0]?.points ?? [start];
}

/** The ground a way covers, its corners filled. */
export const paved = (points: readonly Point2[], width: number): PolygonWithHoles[] => points.slice(1).map((p, i) => lane(points[i], p, width, i ? width / 2 : 0, i + 2 < points.length ? width / 2 : 0));
