import type { EnvelopeSide } from "../geometry/envelope";
import type { Furniture, FurnitureKind, FurnitureRotation } from "../plan/types";
import { FURNITURE_CATALOG } from "./catalog";
import { backDirection } from "./geometry";
import { best, freeSpots, wallSpots, type Placement, type RoomContext } from "./layout";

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
  sideboard: ["dining_set_10", "dining_set_6", "dining_set_4"],
};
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
  /** Pieces to keep well clear of. */
  awayFrom?: Furniture[];
}

/** The best place for one piece, or null when it doesn't fit anywhere (on that side, facing that way). */
export function spotFor(ctx: RoomContext, standing: Furniture[], kind: FurnitureKind, { side, facing, width, awayFrom: avoid = [] }: Wish): Placement | null {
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
  const size = width ? { width } : {};
  const faces = (p: Placement) => !facing || frontOf(p.rotation) === facing;
  if (FURNITURE_CATALOG[kind].placement === "wall") {
    const spots = wallSpots(ctx, kind, size).filter((s) => (!side || against(s)) && faces(s));
    const spot = best(spots, (s) => score(s) - (s.edge.hasDoor && !near ? 3 : 0) + (s.flush && !near && !opposite ? 0.5 : 0) - s.offCentre * (near || opposite ? 0 : 0.1));
    if (spot || side || !STANDS_FREE.has(kind)) return spot;
    return best(freeSpots(ctx, kind, TURNS, size, 0.2).filter(faces), score);
  }
  const half = { x: (b.maxX - b.minX) / 2, y: (b.maxY - b.minY) / 2 };
  const spots = freeSpots(ctx, kind, TURNED.has(kind) ? TURNS : [0, 90], size).filter((p) => (!TURNED.has(kind) || faces(p)) && (!side || awayFrom(p) <= (side === "north" || side === "south" ? half.y : half.x)));
  // Plants belong in corners, the rest toward the middle.
  return best(spots, (p) => score(p) + (near ? 0 : (kind === "plant" ? 0.3 : -0.3) * dist(p, middle)));
}
