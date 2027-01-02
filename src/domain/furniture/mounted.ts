import type { Furniture, FurnitureKind, Point2, RoomInteriorStyle, RoomType } from "../plan/types";
import { FURNITURE_CATALOG, mountOf } from "./catalog";
import { designsFor, footprintIn, sizeIn, type FurnitureDesign } from "./designs";
import { furnitureRect, rectOverlapArea, toPlan } from "./geometry";
import { best, fits, occupy, wallSpots, type Placement, type RoomContext, type SizeOverride } from "./layout";
import { supportOf } from "./mounts";
import { besideSpot, spotFor } from "./spot";

/**
 * Where pieces that don't stand on the floor go: a rug under what it goes
 * with, a lamp on the table by the bed, a light over the dining table, a
 * picture over the sofa. And dressing a room with them all, in a style.
 */

const DINING: FurnitureKind[] = ["dining_set_10", "dining_set_8", "dining_set_6", "dining_set_round", "dining_set_4", "dining_table"];
const BEDS: FurnitureKind[] = ["bed_king", "bed_double", "bed_single"];
const SOFAS: FurnitureKind[] = ["sofa_3", "sofa_2", "corner_sofa", "daybed"];

/** What each kind goes over, under or on, best first. */
const GOES_WITH: Partial<Record<FurnitureKind, FurnitureKind[]>> = {
  rug: ["coffee_table", ...BEDS, ...SOFAS, ...DINING],
  pendant_light: DINING,
  wall_art: [...SOFAS, ...BEDS, "sideboard", "console_table", "desk", ...DINING],
  mirror: ["double_basin", "basin", "console_table", "chest_of_drawers", "sideboard"],
  wall_light: ["basin", ...BEDS, ...SOFAS],
  wall_shelf: ["desk", "kitchen_run", ...SOFAS],
  wall_clock: ["kitchen_run", ...DINING, "desk"],
  table_lamp: ["bedside_table", "side_table", "sideboard", "console_table", "desk", "chest_of_drawers", "cabinet"],
  vase: [...DINING, "coffee_table", "console_table", "sideboard", "chest_of_drawers", "kitchen_island", "side_table"],
  books: ["coffee_table", "desk", "sideboard", "console_table", "side_table", "chest_of_drawers", "bedside_table"],
  ornament: ["sideboard", "console_table", "coffee_table", "chest_of_drawers", "side_table", "desk", "kitchen_island", "double_basin", "basin"],
  kitchenware: ["kitchen_run", "worktop", "kitchen_island"],
  towel_rail: ["toilet", "basin", "double_basin", "bath", "shower"],
  bathroom_cabinet: ["basin", "double_basin"],
  tabletop_plant: ["desk", "kitchen_island", "kitchen_run", "worktop", "sideboard", "chest_of_drawers", "coffee_table", "console_table", "basin"],
};

/** Along the back of a worktop from its ends, missing the sink and the hob. */
function alongUnits(on: Furniture): Point2[] {
  const [w, y] = [on.width, on.depth * 0.18];
  const whole = on.kind === "kitchen_run";
  const sink = w >= 1.8 ? -w * 0.2 : 0;
  const taken: Array<[number, number]> = !whole ? [] : [[sink - 0.3, sink + 0.3], ...(w >= 1.8 ? [[w * 0.22 - 0.32, w * 0.22 + 0.32] as [number, number]] : [])];
  const half = 0.16;
  const out: Point2[] = [];
  for (let x = w / 2 - half - 0.04; x >= -w / 2 + half; x -= 0.05) if (!taken.some(([a, b]) => x + half > a && x - half < b) && !out.some((p) => Math.abs(p.x - x) < 0.36)) out.push({ x, y });
  // One end, then the other, so what's put there is spread along it.
  return out.flatMap((p, i) => (i < out.length / 2 ? [p, ...(out.length - 1 - i > i ? [out[out.length - 1 - i]] : [])] : []));
}

/** Places on top of a piece, in its own frame, clear of what's already modelled there (a hob, a screen, a tap). */
function places(on: Furniture): Point2[] {
  const [w, d] = [on.width, on.depth];
  if (on.kind === "desk") return [{ x: -w * 0.38, y: d / 2 - 0.18 }, { x: w * 0.38, y: d / 2 - 0.18 }, { x: w * 0.38, y: d / 2 - 0.45 }];
  if (on.kind === "kitchen_run" || on.kind === "worktop") return alongUnits(on);
  if (on.kind === "basin") return [{ x: w * 0.38, y: d * 0.25 }];
  if (on.kind === "double_basin") return [{ x: 0, y: d * 0.1 }, { x: w * 0.44, y: d * 0.2 }];
  if (DINING.includes(on.kind)) return [{ x: 0, y: 0 }, { x: 0.35, y: 0 }];
  return w < 0.7 ? [{ x: 0, y: 0 }] : [{ x: w * 0.34, y: 0 }, { x: -w * 0.34, y: 0 }, { x: 0, y: 0 }];
}

const placement = (kind: FurnitureKind, position: Point2, rotation: Placement["rotation"], size: SizeOverride): Placement => {
  const spec = FURNITURE_CATALOG[kind];
  return { kind, position, rotation, width: size.width ?? spec.width, depth: size.depth ?? spec.depth, height: size.height ?? spec.height };
};

/** How big a rug goes with a piece, and where its middle is in the piece's own frame. */
function rugFor(on: Furniture): { size: SizeOverride; at: Point2 } {
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  const size = (w: number, d: number) => ({ width: clamp(w, 1.7, 3.3), depth: clamp(d, 1.2, 2.35) });
  if (BEDS.includes(on.kind)) return { size: size(on.width + 1.1, 1.8), at: { x: 0, y: -on.depth / 2 + 0.55 } };
  if (SOFAS.includes(on.kind)) return { size: size(on.width + 0.2, 1.7), at: { x: 0, y: -on.depth / 2 - 0.65 } };
  if (on.kind === "coffee_table") return { size: size(on.width + 1.4, on.depth + 1.15), at: { x: 0, y: 0 } };
  return { size: size(on.width + 0.6, on.depth + 0.5), at: { x: 0, y: 0 } };
}

/** The best place for a piece that isn't on the floor, or null when there's none. */
export function mountedSpot(ctx: RoomContext, standing: readonly Furniture[], kind: FurnitureKind, size: SizeOverride = {}): Placement | null {
  const mount = mountOf(kind);
  const with_ = (GOES_WITH[kind] ?? []).flatMap((k) => standing.filter((f) => f.kind === k));
  const b = ctx.bounds;
  const middle = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
  const same = standing.filter((f) => mountOf(f.kind) === mount);
  const clear = (p: Placement) => fits(ctx, p) && !same.some((f) => rectOverlapArea(furnitureRect(f), furnitureRect(p)) > 1e-4);
  if (mount === "rug") {
    for (const on of with_) {
      const { size: usual, at } = rugFor(on);
      for (const k of [1, 0.88, 0.76]) {
        const p = placement(kind, toPlan(on, at), on.rotation, size.width ? size : { width: Math.max(1.7, usual.width! * k), depth: Math.max(1.2, usual.depth! * k) });
        const q = nudged(ctx, p);
        if (clear(q)) return q;
      }
    }
    const p = placement(kind, middle, b.maxX - b.minX >= b.maxY - b.minY ? 0 : 90, size);
    for (const k of [1, 0.85, 0.71]) {
      const q = { ...p, width: p.width * k, depth: p.depth * k };
      if (clear(q)) return q;
    }
    return null;
  }
  if (mount === "ceiling") {
    for (const at of [...with_.map((f) => f.position), middle]) {
      const p = placement(kind, at, 0, size);
      if (clear(p)) return p;
    }
    return null;
  }
  if (mount === "top") {
    const tops = standing.filter((f) => mountOf(f.kind) === "top");
    for (const on of with_) for (const at of places(on)) {
      const p = placement(kind, toPlan(on, at), on.rotation, size);
      if (!tops.some((t) => rectOverlapArea(furnitureRect(t), furnitureRect(p)) > 0) && supportOf(standing, p) === on) return p;
    }
    return null;
  }
  // On a wall: over the first thing it goes with that has clear wall behind it.
  const spots = wallSpots(ctx, kind, size);
  for (const on of with_) {
    const spot = best(spots.filter((s) => s.rotation === on.rotation && Math.hypot(s.position.x - on.position.x, s.position.y - on.position.y) < on.depth / 2 + 0.4), (s) => -Math.hypot(s.position.x - on.position.x, s.position.y - on.position.y));
    if (spot) return spot;
  }
  return best(spots, (s) => -s.offCentre - (s.edge.hasDoor ? 1 : 0));
}

/** Moved in from the walls just enough to lie on the floor. */
function nudged(ctx: RoomContext, p: Placement): Placement {
  const r = furnitureRect(p);
  const b = ctx.bounds;
  const shift = (lo: number, hi: number, min: number, max: number) => (lo < min + 0.02 ? min + 0.02 - lo : hi > max - 0.02 ? max - 0.02 - hi : 0);
  return { ...p, position: { x: p.position.x + shift(r.minX, r.maxX, b.minX, b.maxX), y: p.position.y + shift(r.minY, r.maxY, b.minY, b.maxY) } };
}

const LIVING: FurnitureKind[] = ["rug", "side_table", "floor_lamp", "wall_art", "vase", "books"];
/** What dresses a room of each type, in the order it's found a place. */
const DRESSING: Partial<Record<RoomType, FurnitureKind[]>> = {
  living: [...LIVING, "pendant_light", "table_lamp"],
  kitchen_dining: ["pendant_light", "vase", "kitchenware", "kitchenware", "kitchenware", "tabletop_plant"],
  kitchen: ["pendant_light", "kitchenware", "kitchenware", "kitchenware", "tabletop_plant"],
  dining: ["rug", "pendant_light", "vase", "wall_art", "table_lamp"],
  bedroom: ["rug", "pendant_light", "table_lamp", "table_lamp", "wall_art", "books"],
  primary_bedroom: ["rug", "pendant_light", "table_lamp", "table_lamp", "wall_art", "mirror", "vase"],
  bathroom: ["mirror", "towel_rail", "tabletop_plant"],
  ensuite: ["mirror", "towel_rail"],
  wc: ["mirror"],
  office: ["rug", "pendant_light", "table_lamp", "wall_art", "books"],
  library: ["rug", "floor_lamp", "pendant_light", "table_lamp", "books"],
  playroom: ["rug", "pendant_light", "wall_art"],
  games: ["pendant_light", "wall_art"],
  dressing: ["mirror", "pendant_light"],
};
/** What a style adds on top. */
const EXTRAS: Partial<Record<RoomInteriorStyle, FurnitureKind[]>> = {
  cosy: ["ottoman", "basket", "ornament"],
  traditional: ["ornament", "wall_light"],
  mid_century: ["ottoman", "ornament"],
  farmhouse: ["basket", "ornament"],
  coastal: ["basket", "ornament"],
  industrial: ["ornament"],
};

/** What goes at the end of a sofa or by an armchair, or is left out: not out in the middle of the floor. */
const BY_SEAT: ReadonlySet<FurnitureKind> = new Set(["side_table", "floor_lamp", "basket"]);
function atSeat(ctx: RoomContext, standing: readonly Furniture[], kind: FurnitureKind, size: SizeOverride): Placement | null {
  for (const seat of standing.filter((f) => SOFAS.includes(f.kind) || f.kind === "armchair")) {
    const spot = besideSpot(ctx, seat, kind, size);
    if (spot) return spot;
  }
  return null;
}

/** What's set out along a worktop, first to last: of each sort, the one that goes with the style. */
const WARES = ["kettle", "boards", "utensils", "toaster", "jars"];
const ware = (style: RoomInteriorStyle, n: number): FurnitureDesign | null => designsFor("kitchenware").find((d) => d.id.startsWith(`${WARES[n % WARES.length]}-`) && d.styles.includes(style)) ?? null;

/** Lamps, rugs, pictures and the like for a room laid out already, sized as the style's own designs are. */
export function dressing(ctx: RoomContext, standing: readonly Furniture[], type: RoomType, style: RoomInteriorStyle): Placement[] {
  const seated = standing.some((f) => SOFAS.includes(f.kind));
  const wanted = [...(type === "kitchen_dining" && seated ? LIVING.filter((k) => k !== "vase") : []), ...(DRESSING[type] ?? []), ...(seated ? (EXTRAS[style] ?? []) : [])];
  const out: Placement[] = [];
  const all = [...standing];
  let wares = 0;
  for (const kind of wanted) {
    const design = kind === "kitchenware" ? ware(style, wares++) : null;
    const size = design ? sizeIn(kind, design) : footprintIn(kind, style);
    const spot = mountOf(kind) !== "floor" ? mountedSpot(ctx, all, kind, size) : BY_SEAT.has(kind) ? atSeat(ctx, all, kind, size) : spotFor(ctx, all, kind, { size });
    if (!spot) continue;
    occupy(ctx, spot);
    const placed = design ? { ...spot, design: design.id } : spot;
    out.push(placed);
    all.push({ id: `${kind}${out.length}`, ...placed });
  }
  return out;
}
