import { SIDE_NORMAL } from "@/domain/geometry/outline";
import type { Ground, Point2 } from "@/domain/plan/types";
import { groundStyle } from "@/domain/exterior/grounds";

/** The outline each shape of pool has, for the plan, the garden round it and the 3D view alike. No canvas or WebGL. */

export type PoolShape = "rectangle" | "rounded" | "oval" | "freeform" | "l_shaped";

const arc = (cx: number, cy: number, r: number, from: number, to: number, steps: number): Point2[] => Array.from({ length: steps + 1 }, (_, i) => from + ((to - from) * i) / steps).map((a) => ({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r }));

/** A pool's edge, counterclockwise about its middle, `inset` in from the size asked for all round. */
export function poolRing(shape: PoolShape, width: number, depth: number, inset = 0): Point2[] {
  const [a, b] = [width / 2 - inset, depth / 2 - inset];
  if (shape === "oval") return arc(0, 0, 1, 0, Math.PI * 2, 48).slice(0, -1).map((p) => ({ x: p.x * a, y: p.y * b }));
  if (shape === "rounded") {
    const r = Math.min(a, b);
    if (a >= b) return [...arc(a - r, 0, r, -Math.PI / 2, Math.PI / 2, 18), ...arc(r - a, 0, r, Math.PI / 2, (Math.PI * 3) / 2, 18)];
    return [...arc(0, b - r, r, 0, Math.PI, 18), ...arc(0, r - b, r, Math.PI, Math.PI * 2, 18)];
  }
  if (shape === "freeform") {
    // A kidney: an oval with one long side drawn in.
    const raw = arc(0, 0, 1, 0, Math.PI * 2, 64).slice(0, -1).map((p, i) => {
      const t = (i / 64) * Math.PI * 2;
      const dent = Math.exp(-(((t - Math.PI / 2) / 0.62) ** 2)) * 0.5;
      return { x: p.x * (1 + 0.05 * Math.sin(2 * t + 0.6)), y: p.y * (1 - dent) + 0.08 * Math.cos(t) };
    });
    const [xs, ys] = [raw.map((p) => p.x), raw.map((p) => p.y)];
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    return raw.map((p) => ({ x: (((p.x - x0) / (x1 - x0)) * 2 - 1) * a, y: (((p.y - y0) / (y1 - y0)) * 2 - 1) * b }));
  }
  if (shape === "l_shaped") {
    // Its long arm across the back, the short one coming forward on the left. Nothing's left out of the corner but what the inset takes.
    const [cx, cy] = [-width * 0.08 - inset, depth * 0.06 + inset];
    return [{ x: -a, y: -b }, { x: cx, y: -b }, { x: cx, y: cy }, { x: a, y: cy }, { x: a, y: b }, { x: -a, y: b }];
  }
  return [{ x: -a, y: -b }, { x: a, y: -b }, { x: a, y: b }, { x: -a, y: b }];
}

/** A pool's edge where it lies in the plan. */
export function poolOutline(g: Extract<Ground, { kind: "pool" }>, inset = 0): Point2[] {
  const out = SIDE_NORMAL[g.facing];
  const along = { x: -out.y || 0, y: out.x || 0 };
  // A ring's own y runs away from the front.
  return poolRing(groundStyle(g) as PoolShape, g.width, g.depth, inset).map((p) => ({ x: g.position.x + along.x * p.x - out.x * p.y, y: g.position.y + along.y * p.x - out.y * p.y }));
}
