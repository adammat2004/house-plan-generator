import { groundStyle } from "@/domain/exterior/grounds";
import { SIDE_NORMAL } from "@/domain/geometry/outline";
import type { GardenThing, Point2 } from "@/domain/plan/types";
import type { GardenTree } from "./garden";
import { poolOutline } from "./poolShape";

/**
 * Pools, planting, pergolas and the rest as they're drawn on the plan, from
 * above: filled shapes and lines in world metres, for the canvas and the
 * layout pictures alike. Trees join the garden's own.
 */

/** What a mark is made of, which decides its colour. */
export type GardenInk = "water" | "edge" | "timber" | "metal" | "stone" | "roof" | "glass" | "soil" | "plant" | "flower" | "court" | "green" | "chalk" | "fire";

export interface GardenMark {
  points: Point2[];
  /** Fills it; absent for a line alone. */
  fill?: GardenInk;
  /** Draws round it, or along it. */
  line?: GardenInk;
  /** A line that isn't closed. */
  open?: boolean;
}

const round = (cx: number, cy: number, rx: number, ry = rx, n = 28): Point2[] => Array.from({ length: n }, (_, i) => (i / n) * Math.PI * 2).map((a) => ({ x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry }));
const rect = (x0: number, x1: number, y0: number, y1: number): Point2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

/** Its marks, painted in order: x across the front, y out toward it, from its middle. */
function marks(g: GardenThing): GardenMark[] {
  const [a, b] = [g.width / 2, g.depth / 2];
  const all = rect(-a, a, -b, b);
  const style = groundStyle(g);
  /** Evenly spaced, `gap` or so apart, from one end to the other. */
  const spaced = (lo: number, hi: number, gap: number) => {
    const n = Math.max(1, Math.round((hi - lo) / gap));
    return Array.from({ length: n + 1 }, (_, i) => lo + ((hi - lo) * i) / n);
  };
  switch (g.kind) {
    case "hot_tub": {
      const [tub, water] = style === "square" ? [all, rect(-a + 0.2, a - 0.2, -b + 0.2, b - 0.2)] : [round(0, 0, a, b), round(0, 0, a - 0.2, b - 0.2)];
      return [{ points: tub, fill: "timber", line: "roof" }, { points: water, fill: "water" }];
    }
    case "garden_room": {
      const glass = style === "greenhouse";
      const ridge = g.roof !== "flat" || glass ? [{ points: [{ x: -a, y: 0 }, { x: a, y: 0 }], line: "metal" as const, open: true }] : [];
      return [{ points: all, fill: glass ? "glass" : "roof", line: "metal" }, ...ridge, ...(glass ? spaced(-a, a, 0.7).map((x) => ({ points: [{ x, y: -b }, { x, y: b }], line: "metal" as const, open: true })) : [])];
    }
    case "carport":
      return [{ points: all, fill: "roof", line: "metal" }, ...(g.roof === "flat" ? [] : [{ points: [{ x: 0, y: -b }, { x: 0, y: b }], line: "metal" as const, open: true }])];
    case "pergola": {
      const ink = style === "timber" ? "timber" : "metal";
      return [...spaced(-a + 0.1, a - 0.1, 0.45).map((x) => ({ points: [{ x, y: -b }, { x, y: b }], line: ink, open: true }) as GardenMark), { points: all, line: ink }];
    }
    case "outdoor_kitchen":
      return [{ points: all, fill: "stone", line: "metal" }, { points: rect(-a + 0.4, Math.min(-a + 1.2, a), -b + 0.1, b - 0.1), line: "metal" }, { points: rect(a - 0.8, a - 0.35, -b + 0.15, b - 0.15), line: "metal" }];
    case "fire_pit": {
      const r = style === "benches" ? Math.min(a, b) * 0.38 : Math.min(a, b);
      return [...(style === "benches" ? [{ points: round(0, 0, a, b), fill: "timber" as const, line: "roof" as const }, { points: round(0, 0, a - 0.5, b - 0.5), fill: "stone" as const }] : []), { points: round(0, 0, r), fill: "stone", line: "metal" }, { points: round(0, 0, r * 0.6), fill: "fire" }];
    }
    case "fountain":
      if (style === "reflecting") return [{ points: all, fill: "edge", line: "metal" }, { points: rect(-a + 0.25, a - 0.25, -b + 0.25, b - 0.25), fill: "water" }];
      return [{ points: round(0, 0, a, b), fill: "edge", line: "metal" }, { points: round(0, 0, a - 0.2, b - 0.2), fill: "water" }, { points: round(0, 0, a * 0.42, b * 0.42), fill: "edge", line: "metal" }, { points: round(0, 0, a * 0.3, b * 0.3), fill: "water" }];
    case "court": {
      if (style === "putting") return [{ points: round(0, 0, a, b), fill: "green", line: "plant" }, ...[[-0.45, 0.2], [0.35, -0.3], [0.2, 0.45]].map(([x, y]) => ({ points: round(a * x, b * y, 0.12), fill: "metal" as const }))];
      const [u, v] = [a - 0.5, b - 0.5];
      const line = (points: Point2[], open = true): GardenMark => ({ points, line: "chalk", open });
      if (style === "basketball") return [{ points: all, fill: "court", line: "metal" }, line(rect(-u, u, -v, v), false), line([{ x: 0, y: -v }, { x: 0, y: v }]), line(round(0, 0, Math.min(1.8, v / 2)), false)];
      return [{ points: all, fill: "green", line: "metal" }, { points: rect(-u, u, -v, v), fill: "court", line: "chalk" }, line(rect(-u * 0.75, u * 0.75, -v, v), false), line([{ x: -u, y: 0 }, { x: u, y: 0 }]), line(rect(-u * 0.75, u * 0.75, -v * 0.54, v * 0.54), false), line([{ x: 0, y: -v * 0.54 }, { x: 0, y: v * 0.54 }])];
    }
    case "flower_bed": {
      const r = Math.min(0.24, b * 0.45);
      const spots = spaced(-a + r + 0.05, a - r - 0.05, r * 2.2).flatMap((x, i) => spaced(-b + r + 0.05, Math.max(b - r - 0.05, -b + r + 0.06), r * 2.2).map((y, k) => ({ x, y, plain: (i + k) % 2 === 1 })));
      return [{ points: all, fill: "soil" }, ...spots.map((s): GardenMark => ({ points: round(s.x, s.y, r, r, 10), fill: style === "clipped" || (s.plain && style !== "lavender") ? "plant" : "flower" }))];
    }
    case "garden_wall":
      return [{ points: all, fill: style === "hedge" ? "plant" : style === "fence" ? "timber" : style === "railings" ? "metal" : "stone", line: style === "hedge" ? "plant" : "metal" }];
    case "gates": {
      const post = Math.min(0.45, a / 3);
      return [{ points: rect(-a, -a + post, -b, b), fill: "stone", line: "metal" }, { points: rect(a - post, a, -b, b), fill: "stone", line: "metal" }, { points: [{ x: -a + post, y: 0 }, { x: a - post, y: 0 }], line: style === "timber" ? "timber" : "metal", open: true }];
    }
    default:
      return [];
  }
}

/** Everything in the garden but trees, as marks where they lie on the plan. Shelters come last, over what stands under them. */
export function gardenMarks(things: readonly GardenThing[]): Array<{ id: string; marks: GardenMark[] }> {
  const over = (g: GardenThing) => (g.kind === "pergola" || g.kind === "carport" ? 1 : 0);
  return [...things]
    .filter((g) => g.kind !== "tree")
    .sort((p, q) => over(p) - over(q))
    .map((g) => {
      if (g.kind === "pool") return { id: g.id, marks: [{ points: poolOutline(g), fill: "edge", line: "metal" }, { points: poolOutline(g, 0.32), fill: "water" }] as GardenMark[] };
      const out = SIDE_NORMAL[g.facing];
      const along = { x: -out.y || 0, y: out.x || 0 };
      const at = (p: Point2) => ({ x: g.position.x + along.x * p.x + out.x * p.y, y: g.position.y + along.y * p.x + out.y * p.y });
      return { id: g.id, marks: marks(g).map((m) => ({ ...m, points: m.points.map(at) })) };
    });
}

/** The trees people planted, as the garden draws its own. */
export const plantedTrees = (things: readonly GardenThing[]): GardenTree[] =>
  things.flatMap((g, i) => (g.kind === "tree" ? [{ x: g.position.x, y: g.position.y, r: g.width / 2, shade: i }] : []));
