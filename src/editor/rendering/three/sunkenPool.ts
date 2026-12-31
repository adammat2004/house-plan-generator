import { furnitureRect } from "@/domain/furniture/geometry";
import type { Rect } from "@/domain/geometry/vector";
import type { Furniture } from "@/domain/plan/types";
import type { FurnitureTone } from "./furnitureModel";
import type { Box } from "./houseModel";

/**
 * A swimming pool on the lowest floor of a house, let into the ground: a
 * tiled basin under the hole its stone edge goes round, steps down at one
 * end, and water just below the brim. On a floor with rooms under it a pool
 * stays the shallow tank its furniture model draws.
 */

/** How deep the basin is, m. */
export const POOL_DEPTH = 1.5;
/** From the pool's outside to the water: its stone edge. */
const EDGE = 0.3;
/** How far under the floor the water stands. */
const BRIM = 0.1;
const STEP_RUN = 0.32;

/** Whether a pool can be cut into the floor: one square to the house. */
export const canSink = (item: Furniture): boolean => item.kind === "swimming_pool" && item.rotation % 90 === 0;

/** The hole in the floor, its rim under the stone edge. */
export function poolHole(item: Furniture): Rect {
  const r = furnitureRect(item);
  const under = EDGE - 0.02;
  return { minX: r.minX + under, maxX: r.maxX - under, minY: r.minY + under, maxY: r.maxY - under };
}

/** What fills the hole; the edge round it and its handrails are the furniture's own boxes. */
export function basin(item: Furniture): Box[] {
  const r = furnitureRect(item);
  const w: Rect = { minX: r.minX + EDGE, maxX: r.maxX - EDGE, minY: r.minY + EDGE, maxY: r.maxY - EDGE };
  const box = (q: Rect, z0: number, z1: number, tone: FurnitureTone): Box => ({
    kind: "furniture",
    tone,
    center: { x: (q.minX + q.maxX) / 2, y: (q.minY + q.maxY) / 2 },
    z0,
    length: q.maxX - q.minX,
    depth: q.maxY - q.minY,
    height: z1 - z0,
    angle: 0,
    furnitureId: item.id,
  });
  const t = 0.1;
  const out = [
    box({ ...w, minY: w.minY - t, maxY: w.minY }, -POOL_DEPTH, 0, "poolTile"),
    box({ ...w, minY: w.maxY, maxY: w.maxY + t }, -POOL_DEPTH, 0, "poolTile"),
    box({ ...w, minX: w.minX - t, maxX: w.minX }, -POOL_DEPTH, 0, "poolTile"),
    box({ ...w, minX: w.maxX, maxX: w.maxX + t }, -POOL_DEPTH, 0, "poolTile"),
    box(w, -POOL_DEPTH - t, -POOL_DEPTH, "poolTile"),
  ];
  // Steps at the end the handrails are: the pool's own right-hand end, turned with it.
  const turn = (((item.rotation % 360) + 360) % 360) / 90;
  for (let i = 0; i < 4; i++) {
    const [near, far] = [i * STEP_RUN, (i + 1) * STEP_RUN];
    const step =
      turn === 0 ? { ...w, maxX: w.maxX - near, minX: w.maxX - far }
      : turn === 1 ? { ...w, maxY: w.maxY - near, minY: w.maxY - far }
      : turn === 2 ? { ...w, minX: w.minX + near, maxX: w.minX + far }
      : { ...w, minY: w.minY + near, maxY: w.minY + far };
    out.push(box(step, -POOL_DEPTH, -0.3 * (i + 1), "poolTile"));
  }
  out.push(box(w, -BRIM - 0.01, -BRIM, "pool"));
  return out;
}
