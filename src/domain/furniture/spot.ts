import type { EnvelopeSide } from "../geometry/envelope";
import type { Furniture, FurnitureKind, FurnitureRotation } from "../plan/types";
import { FURNITURE_CATALOG, mountOf } from "./catalog";
import { backDirection, toPlan } from "./geometry";
import { best, fits, freeSpots, wallSpots, type Placement, type RoomContext, type SizeOverride } from "./layout";
import { mountedSpot } from "./mounted";

/** Where one more piece goes in a room that already holds others: by what it goes with, facing what it looks at. */

/** What a piece goes by: the first of these in the room. */
const NEAR: Partial<Record<FurnitureKind, FurnitureKind[]>> = {
  coffee_table: ["corner_sofa", "sofa_3", "sofa_2"],
  armchair: ["coffee_table", "corner_sofa", "sofa_3", "sofa_2"],
  lounger: ["swimming_pool"],
  weight_bench: ["dumbbell_rack"],
  bedside_table: ["bed_king", "bed_double", "bed_single"],
  fridge: ["kitchen_run"],
  worktop: ["kitchen_run", "washing_machine"],
  kitchen_island: ["kitchen_run"],
  sideboard: ["dining_set_10", "dining_set_8", "dining_set_6", "dining_set_round", "dining_set_4"],
  side_table: ["sofa_3", "sofa_2", "armchair", "daybed"],
  floor_lamp: ["sofa_3", "sofa_2", "armchair", "daybed", "desk"],
  ottoman: ["armchair", "sofa_3", "sofa_2"],
  basket: ["sofa_3", "sofa_2", "armchair", "bed_king", "bed_double"],
  cooker: ["kitchen_run"],
  bar_stool: ["kitchen_island"],
  dining_chair: ["dining_table"],
  bench: ["dining_table", "bed_king", "bed_double"],
  cot: ["bed_king", "bed_double"],
};
/** Pieces that stand at the end of what they go with, level with its back. */
const BESIDE: ReadonlySet<FurnitureKind> = new Set(["side_table", "floor_lamp", "basket"]);
/** What a piece looks across at. */
const FACING: Partial<Record<FurnitureKind, FurnitureKind[]>> = { sofa_3: ["tv_unit"], sofa_2: ["tv_unit", "sofa_3"], tv_unit: ["corner_sofa", "sofa_3", "sofa_2"], corner_sofa: ["tv_unit"], cinema_seats: ["cinema_screen"], cinema_screen: ["cinema_seats"] };
/** Pieces usually against a wall that also stand well in the middle of a large room. */
const STANDS_FREE: ReadonlySet<FurnitureKind> = new Set(["sofa_3", "sofa_2", "corner_sofa"]);
const OUT: Record<EnvelopeSide, { x: number; y: number }> = { north: { x: 0, y: 1 }, south: { x: 0, y: -1 }, east: { x: 1, y: 0 }, west: { x: -1, y: 0 } };
/** The side a piece's front looks to. */
export function frontOf(rotation: FurnitureRotation): EnvelopeSide {
  const back = backDirection(rotation);
  return back.y > 0.5 ? "south" : back.y < -0.5 ? "north" : back.x > 0.5 ? "west" : "east";
}
/** Free-standing pieces with a front that matters. */
const TURNED: ReadonlySet<FurnitureKind> = new Set(["armchair", "cinema_seats", "treadmill", "exercise_bike", "weight_bench", "grand_piano"]);
const TURNS: FurnitureRotation[] = [0, 90, 180, 270];

export interface Wish {
  side?: EnvelopeSide;
  /** The way its front looks. */
  facing?: EnvelopeSide;
  width?: number;
  /** Its exact size, for a design with one of its own. */
  size?: SizeOverride;
  /** Pieces to keep well clear of. */
  awayFrom?: Furniture[];
}

/** At the end of a sofa or the like, level with its back; null when neither end is free. */
export function besideSpot(ctx: RoomContext, near: Furniture, kind: FurnitureKind, size: SizeOverride = {}): Placement | null {
  const spec = FURNITURE_CATALOG[kind];
  const [w, d] = [size.width ?? spec.width, size.depth ?? spec.depth];
  for (const end of [1, -1]) {
    const at = toPlan(near, { x: end * (near.width / 2 + w / 2 + 0.05), y: near.depth / 2 - Math.max(d / 2, 0.2) });
    const p: Placement = { kind, position: { x: Math.round(at.x * 1000) / 1000, y: Math.round(at.y * 1000) / 1000 }, rotation: near.rotation, width: w, depth: d, height: size.height ?? spec.height };
    if (fits(ctx, p)) return p;
  }
  return null;
}

/** The best place for one piece, or null when it doesn't fit anywhere (on that side, facing that way). */
export function spotFor(ctx: RoomContext, standing: Furniture[], kind: FurnitureKind, { side, facing, width, size: exact, awayFrom: avoid = [] }: Wish): Placement | null {
  const size: SizeOverride = { ...exact, ...(width ? { width } : {}) };
  if (mountOf(kind) !== "floor" && !(side && mountOf(kind) === "wall")) return mountedSpot(ctx, standing, kind, size);
  const find = (kinds: FurnitureKind[] | undefined) => kinds?.map((k) => standing.find((f) => f.kind === k)).find(Boolean);
  const near = find(NEAR[kind]);
  const opposite = find(FACING[kind]);
  const b = ctx.bounds;
  const middle = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
  const dist = (p: Placement, q: { x: number; y: number }) => Math.hypot(p.position.x - q.x, p.position.y - q.y);
  const against = (p: Placement) => {
    const back = backDirection(p.rotation);
    return !!side && back.x === OUT[side].x && back.y === OUT[side].y;
  };
  /** How far a piece is from the side asked for. */
  const awayFrom = (p: Placement) => (!side ? 0 : side === "north" ? b.maxY - p.position.y : side === "south" ? p.position.y - b.minY : side === "east" ? b.maxX - p.position.x : p.position.x - b.minX);
  const score = (p: Placement) => {
    const back = backDirection(p.rotation);
    let s = -awayFrom(p) * 2;
    if (avoid.length) s += Math.min(...avoid.map((f) => dist(p, f.position)));
    if (near) s -= dist(p, near.position);
    if (opposite) {
      const theirs = backDirection(opposite.rotation);
      const across = back.x !== 0 ? Math.abs(p.position.y - opposite.position.y) : Math.abs(p.position.x - opposite.position.x);
      // Facing it, and in front of it rather than behind.
      const ahead = (p.position.x - opposite.position.x) * theirs.x + (p.position.y - opposite.position.y) * theirs.y < 0;
      s += (back.x === -theirs.x && back.y === -theirs.y && ahead ? 4 : 0) - across - Math.max(0, dist(p, opposite.position) - 4) * 0.5;
    }
    return s;
  };
  const faces = (p: Placement) => !facing || frontOf(p.rotation) === facing;
  if (FURNITURE_CATALOG[kind].placement === "wall") {
    const spots = wallSpots(ctx, kind, size).filter((s) => (!side || against(s)) && faces(s));
    const spot = best(spots, (s) => score(s) - (s.edge.hasDoor && !near ? 3 : 0) + (s.flush && !near && !opposite ? 0.5 : 0) - s.offCentre * (near || opposite ? 0 : 0.1));
    if (spot || side || !STANDS_FREE.has(kind)) return spot;
    return best(freeSpots(ctx, kind, TURNS, size, 0.2).filter(faces), score);
  }
  const end = near && BESIDE.has(kind) && !side ? besideSpot(ctx, near, kind, size) : null;
  if (end) return end;
  const half = { x: (b.maxX - b.minX) / 2, y: (b.maxY - b.minY) / 2 };
  const spots = freeSpots(ctx, kind, TURNED.has(kind) ? TURNS : [0, 90], size).filter((p) => (!TURNED.has(kind) || faces(p)) && (!side || awayFrom(p) <= (side === "north" || side === "south" ? half.y : half.x)));
  // Plants belong in corners, the rest toward the middle.
  return best(spots, (p) => score(p) + (near ? 0 : (kind === "plant" ? 0.3 : -0.3) * dist(p, middle)));
}
