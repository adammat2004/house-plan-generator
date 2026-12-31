import { isAngled, slabPartition } from "@/domain/geometry/outline";
import { difference, rectToPolygon, type PolygonWithHoles, type Ring } from "@/domain/geometry/polygons";
import { rectFromPoints, type Rect } from "@/domain/geometry/vector";

/** A flat piece of ceiling, floor or roof: a rectangle, or `shape` with `rect` round it where the house has walls at an angle. */
export interface Plate {
  rect: Rect;
  shape?: PolygonWithHoles;
}

const TINY = 1e-6;

/** The rectangles left of `rects` once every hole is cut out. */
export function subtractRects(rects: readonly Rect[], holes: readonly Rect[]): Rect[] {
  let out = [...rects];
  for (const h of holes) {
    out = out.flatMap((r) => {
      if (h.minX >= r.maxX - TINY || h.maxX <= r.minX + TINY || h.minY >= r.maxY - TINY || h.maxY <= r.minY + TINY) return [r];
      const pieces: Rect[] = [];
      const y0 = Math.max(r.minY, h.minY);
      const y1 = Math.min(r.maxY, h.maxY);
      if (h.minY > r.minY + TINY) pieces.push({ ...r, maxY: h.minY });
      if (h.maxY < r.maxY - TINY) pieces.push({ ...r, minY: h.maxY });
      if (h.minX > r.minX + TINY) pieces.push({ minX: r.minX, maxX: h.minX, minY: y0, maxY: y1 });
      if (h.maxX < r.maxX - TINY) pieces.push({ minX: h.maxX, maxX: r.maxX, minY: y0, maxY: y1 });
      return pieces;
    });
  }
  return out.filter((r) => r.maxX - r.minX > TINY && r.maxY - r.minY > TINY);
}

/** An outline covered with plates, leaving out any holes and the part another outline covers. */
export function platesOver(ring: Ring, holes: readonly Rect[] = [], covered: Ring | null = null): Plate[] {
  if (!ring.length) return [];
  if (!isAngled(ring) && !(covered && isAngled(covered))) return subtractRects(slabPartition(ring), [...holes, ...(covered ? slabPartition(covered) : [])]).map((rect) => ({ rect }));
  const cut = [...holes.map(rectToPolygon), ...(covered ? [{ outer: covered, holes: [] }] : [])];
  const whole = { outer: ring, holes: [] };
  return (cut.length ? difference(whole, cut) : [whole]).map((shape) => ({ rect: rectFromPoints(shape.outer), shape }));
}
